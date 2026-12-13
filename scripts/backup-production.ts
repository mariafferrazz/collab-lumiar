import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  GetObjectCommand,
  type GetObjectCommandOutput,
  ListObjectsV2Command,
  PutObjectCommand,
  paginateListObjectsV2,
  S3Client,
} from "@aws-sdk/client-s3";
import postgres from "postgres";
import { PRODUCTION } from "./lib/production-identifiers";

const command = promisify(execFile);
const host = "collab-production";
const tag = "collab-production";
const dumpFile = "database.dump";
const manifestFile = "backup.json";
const localEnvironment = {
  NODE_ENV: "production" as const,
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
};
const maximumBackupAgeMs = 27 * 60 * 60_000;

type Mode = "daily" | "pre-change";
type MediaEntry = {
  key: string;
  bytes: number;
  sha256: string;
  contentType?: string;
  cacheControl?: string;
  metadata?: Record<string, string>;
};

type Manifest = {
  version: 1;
  createdAt: string;
  mode: Mode;
  database: { bytes: number; sha256: string };
  media: MediaEntry[];
};

type ProductionConfiguration = ReturnType<typeof readProductionConfiguration>;

class BackupFailure extends Error {}

function required(env: Record<string, string | undefined>, name: string) {
  const value = env[name];
  if (!value) throw new BackupFailure(`Configuração ausente: ${name}`);
  return value;
}

export function readProductionConfiguration(
  env: Record<string, string | undefined>,
) {
  if (
    env.RAILWAY_PROJECT_ID !== PRODUCTION.projectId ||
    env.RAILWAY_ENVIRONMENT_ID !== PRODUCTION.environmentId ||
    env.RAILWAY_ENVIRONMENT_NAME !== "production" ||
    env.COLLAB_RAILWAY_DATABASE_MARKER !== PRODUCTION.marker ||
    env.MEDIA_S3_ENDPOINT !== PRODUCTION.mediaEndpoint ||
    env.MEDIA_S3_BUCKET !== PRODUCTION.mediaBucket ||
    env.MEDIA_S3_REGION !== "auto" ||
    !["true", "false"].includes(env.MEDIA_S3_FORCE_PATH_STYLE ?? "")
  )
    throw new BackupFailure(
      "Projeto, ambiente, marcador ou bucket de origem divergente.",
    );

  const dsn = new URL(required(env, "COLLAB_BACKUP_DATABASE_URL"));
  if (
    dsn.protocol !== "postgresql:" ||
    dsn.hostname !== PRODUCTION.host ||
    dsn.port !== PRODUCTION.port ||
    dsn.pathname !== `/${PRODUCTION.database}` ||
    dsn.username !== "collab_backup_production" ||
    !dsn.password ||
    !["require", "verify-full"].includes(dsn.searchParams.get("sslmode") ?? "")
  )
    throw new BackupFailure(
      "O backup exige a conexão TLS privada com o papel dedicado.",
    );

  const restic = readRepository(env);
  const sourceId = required(env, "MEDIA_S3_ACCESS_KEY_ID");
  const sourceSecret = required(env, "MEDIA_S3_SECRET_ACCESS_KEY");
  if (
    sourceId === restic.AWS_ACCESS_KEY_ID ||
    sourceSecret === restic.AWS_SECRET_ACCESS_KEY
  )
    throw new BackupFailure(
      "Use credenciais de backup diferentes das credenciais de mídia.",
    );

  return {
    dsn,
    restic,
    source: {
      endpoint: PRODUCTION.mediaEndpoint,
      region: "auto",
      forcePathStyle: env.MEDIA_S3_FORCE_PATH_STYLE === "true",
      credentials: { accessKeyId: sourceId, secretAccessKey: sourceSecret },
      maxAttempts: 3,
    },
  };
}

function readRepository(env: Record<string, string | undefined>) {
  const repository = required(env, "COLLAB_BACKUP_REPOSITORY");
  if (
    !/^s3:https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com\/collab-production-backup$/u.test(
      repository,
    )
  )
    throw new BackupFailure(
      "Configure o repositório R2 privado e independente da produção.",
    );
  const password = required(env, "COLLAB_BACKUP_PASSWORD");
  if (password.length < 32)
    throw new BackupFailure(
      "A senha do repositório deve ter ao menos 32 caracteres.",
    );
  return {
    RESTIC_REPOSITORY: repository,
    RESTIC_PASSWORD: password,
    AWS_ACCESS_KEY_ID: required(env, "COLLAB_BACKUP_S3_ACCESS_KEY_ID"),
    AWS_SECRET_ACCESS_KEY: required(env, "COLLAB_BACKUP_S3_SECRET_ACCESS_KEY"),
    AWS_DEFAULT_REGION: "auto",
  };
}

function pgEnvironment(dsn: URL) {
  return {
    PGHOST: dsn.hostname,
    PGPORT: dsn.port || "5432",
    PGUSER: decodeURIComponent(dsn.username),
    PGPASSWORD: decodeURIComponent(dsn.password),
    PGDATABASE: decodeURIComponent(dsn.pathname.slice(1)),
    PGSSLMODE: dsn.searchParams.get("sslmode") ?? "disable",
    PGCONNECT_TIMEOUT: "10",
  };
}

async function run(
  binary: "pg_dump" | "pg_restore" | "restic",
  args: string[],
  env: Record<string, string | undefined>,
  cwd?: string,
) {
  try {
    return await command(binary, args, {
      cwd,
      env: { ...localEnvironment, ...env },
      maxBuffer: 3 * 1024 * 1024,
      timeout: 20 * 60_000,
      windowsHide: true,
    });
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code;
    const status =
      typeof reason === "number" || reason === "ENOENT" ? ` (${reason})` : "";
    throw new BackupFailure(`${binary} falhou em ${args[0]}${status}.`);
  }
}

async function fileSha256(path: string) {
  const ctx = createHash("sha256");
  for await (const part of createReadStream(path)) ctx.update(part);
  return ctx.digest("hex");
}

function mediaFile(root: string, key: string) {
  // Inventory keys are data. Keep their original names without allowing traversal.
  const parts = key.split("/");
  if (
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        /[\\:]/u.test(part) ||
        Array.from(part).some((character) => character.charCodeAt(0) < 32),
    )
  )
    throw new BackupFailure(
      "Nome de objeto incompatível com recuperação segura.",
    );
  return join(root, "media", ...parts);
}

async function copyObject(body: GetObjectCommandOutput, destination: string) {
  if (!(body.Body instanceof Readable))
    throw new BackupFailure("O armazenamento devolveu um objeto sem conteúdo.");
  const hash = createHash("sha256");
  let bytes = 0;
  const checksum = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  await pipeline(
    body.Body,
    checksum,
    createWriteStream(destination, { flags: "wx", mode: 0o600 }),
    {
      signal: AbortSignal.timeout(120_000),
    },
  );
  return { bytes, sha256: hash.digest("hex") };
}

export async function captureMedia(
  client: S3Client,
  bucket: string,
  directory: string,
  references: Map<string, string>,
) {
  const entries: MediaEntry[] = [];
  const remaining = new Map(references);
  await mkdir(join(directory, "media"), { mode: 0o700 });
  for await (const page of paginateListObjectsV2(
    { client },
    { Bucket: bucket },
  )) {
    for (const item of page.Contents ?? []) {
      if (!item.Key || !item.ETag || item.Size === undefined)
        throw new BackupFailure("O inventário S3 está incompleto.");
      const key = item.Key;
      const object = await client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          IfMatch: item.ETag,
        }),
        { abortSignal: AbortSignal.timeout(120_000) },
      );
      const captured = await copyObject(object, mediaFile(directory, key));
      const expected = remaining.get(key) ?? object.Metadata?.sha256;
      if (
        captured.bytes !== item.Size ||
        (expected && captured.sha256 !== expected)
      )
        throw new BackupFailure("Checksum ou tamanho de mídia divergente.");
      entries.push({
        key,
        ...captured,
        contentType: object.ContentType,
        cacheControl: object.CacheControl,
        metadata: object.Metadata,
      });
      remaining.delete(key);
    }
  }
  if (remaining.size)
    throw new BackupFailure(
      "O bucket não contém todas as mídias prontas registradas no banco.",
    );
  return entries;
}

export async function captureDatabase(
  db: ReturnType<typeof postgres>,
  dsn: URL,
  directory: string,
  verify: (identity: {
    database: string;
    role: string;
    marker: string;
    tls: boolean;
    version: number;
  }) => void,
) {
  const dump = join(directory, dumpFile);
  const references = await db.begin(
    "isolation level repeatable read read only",
    async (tx) => {
      const [state] = await tx<
        {
          database: string;
          role: string;
          marker: string;
          tls: boolean;
          version: number;
          snapshot: string;
        }[]
      >`
      SELECT current_database() AS database, current_user AS role,
        shobj_description(oid, 'pg_database') AS marker,
        (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS tls,
        current_setting('server_version_num')::int AS version,
        pg_export_snapshot() AS snapshot
      FROM pg_database WHERE datname = current_database()
    `;
      verify(state);
      const objects = await tx<{ key: string; sha256: string }[]>`
      SELECT original_object_key AS key, btrim(original_sha256) AS sha256
      FROM public.media_assets WHERE status = 'ready'
      UNION ALL
      SELECT v.object_key, btrim(v.sha256) FROM public.media_variants v
      JOIN public.media_assets a ON a.id = v.media_asset_id WHERE a.status = 'ready'
    `;
      await run(
        "pg_dump",
        ["--format=custom", `--snapshot=${state.snapshot}`, "--file", dump],
        pgEnvironment(dsn),
      );
      return new Map(objects.map(({ key, sha256 }) => [key, sha256]));
    },
  );
  await run("pg_restore", ["--list", dump], {});
  return {
    references,
    archive: { bytes: (await stat(dump)).size, sha256: await fileSha256(dump) },
  };
}

export async function saveSnapshot(
  directory: string,
  manifest: Manifest,
  restic: Record<string, string | undefined>,
) {
  await writeFile(join(directory, manifestFile), JSON.stringify(manifest), {
    flag: "wx",
    mode: 0o600,
  });
  // Back up one stable relative root so the same restore path works in each run.
  const { stdout } = await run(
    "restic",
    [
      "backup",
      "--json",
      "--quiet",
      "--host",
      host,
      "--tag",
      tag,
      "--tag",
      manifest.mode,
      ".",
    ],
    restic,
    directory,
  );
  const records = stdout
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const summary = records.find((item) => item.message_type === "summary");
  if (typeof summary?.snapshot_id !== "string")
    throw new BackupFailure("O repositório não confirmou o snapshot.");
  return summary.snapshot_id as string;
}

export async function verifyRestored(directory: string) {
  const manifest = JSON.parse(
    await readFile(join(directory, manifestFile), "utf8"),
  ) as Manifest;
  if (manifest.version !== 1 || !Array.isArray(manifest.media))
    throw new BackupFailure("Manifesto incompatível.");
  const dump = join(directory, dumpFile);
  if (
    (await stat(dump)).size !== manifest.database.bytes ||
    (await fileSha256(dump)) !== manifest.database.sha256
  )
    throw new BackupFailure("O dump restaurado diverge do manifesto.");
  await run("pg_restore", ["--list", dump], {});
  for (const file of manifest.media) {
    const path = mediaFile(directory, file.key);
    if (
      (await stat(path)).size !== file.bytes ||
      (await fileSha256(path)) !== file.sha256
    )
      throw new BackupFailure("Uma mídia restaurada diverge do manifesto.");
  }
  return manifest;
}

export async function restoreMedia(
  directory: string,
  client: S3Client,
  bucket: string,
) {
  if (!/^collab-restore-[a-z0-9]{8,40}$/u.test(bucket))
    throw new BackupFailure(
      "A restauração exige um bucket novo e isolado, com prefixo collab-restore-.",
    );
  const current = await client.send(
    new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }),
  );
  if (current.Contents?.length)
    throw new BackupFailure("O bucket de restauração precisa estar vazio.");
  const manifest = await verifyRestored(directory);
  for (const file of manifest.media) {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: file.key,
        Body: createReadStream(mediaFile(directory, file.key)),
        ContentLength: file.bytes,
        ContentType: file.contentType,
        CacheControl: file.cacheControl,
        Metadata: file.metadata,
        IfNoneMatch: "*",
      }),
      { abortSignal: AbortSignal.timeout(120_000) },
    );
  }
  return manifest.media.length;
}

export async function listStatus(restic: Record<string, string | undefined>) {
  const { stdout } = await run(
    "restic",
    [
      "snapshots",
      "--json",
      "--host",
      host,
      "--tag",
      tag,
      "--latest",
      "1",
      "--group-by",
      "host",
    ],
    restic,
  );
  const entries = JSON.parse(stdout) as { id: string; time: string }[];
  const last = entries[0];
  return {
    lastBackup: last?.time ?? null,
    snapshot: last?.id ?? null,
    stale: !last || Date.now() - Date.parse(last.time) > maximumBackupAgeMs,
  };
}

export async function applyRetention(
  restic: Record<string, string | undefined>,
) {
  await run(
    "restic",
    [
      "forget",
      "--host",
      host,
      "--tag",
      tag,
      "--group-by",
      "host",
      "--keep-within",
      "30d",
      "--prune",
    ],
    restic,
  );
}

async function backup(mode: Mode, config: ProductionConfiguration) {
  const staging = await mkdtemp(join(tmpdir(), "collab-backup-"));
  const db = postgres(config.dsn.toString(), {
    max: 1,
    connect_timeout: 10,
    onnotice() {},
  });
  const client = new S3Client(config.source);
  try {
    const [lock] = await db<
      { acquired: boolean }[]
    >`SELECT pg_try_advisory_lock(194747, 1060) AS acquired`;
    if (!lock.acquired)
      throw new BackupFailure("Já há execução de backup em andamento.");
    const captured = await captureDatabase(
      db,
      config.dsn,
      staging,
      (identity) => {
        if (
          identity.database !== PRODUCTION.database ||
          identity.marker !== PRODUCTION.marker ||
          identity.role !== "collab_backup_production" ||
          !identity.tls ||
          identity.version < 180000 ||
          identity.version >= 190000
        )
          throw new BackupFailure(
            "Identidade ou versão PostgreSQL de produção divergente.",
          );
      },
    );
    const media = await captureMedia(
      client,
      PRODUCTION.mediaBucket,
      staging,
      captured.references,
    );
    const snapshot = await saveSnapshot(
      staging,
      {
        version: 1,
        createdAt: new Date().toISOString(),
        mode,
        database: captured.archive,
        media,
      },
      config.restic,
    );
    report("snapshot-saved", {
      mode,
      snapshot,
      objects: media.length,
      databaseBytes: captured.archive.bytes,
    });
    if (mode === "daily") await applyRetention(config.restic);
    report("success", { mode, snapshot });
  } finally {
    client.destroy();
    await db.end({ timeout: 5 });
    await rm(staging, { recursive: true, force: true });
  }
}

function report(event: string, detail: Record<string, unknown> = {}) {
  console.log(
    JSON.stringify({ event, at: new Date().toISOString(), ...detail }),
  );
}

async function main(args: string[]) {
  const [operation, directory] = args;
  if (operation === "verify" && directory && args.length === 2) {
    const manifest = await verifyRestored(directory);
    report("restore-verified", {
      createdAt: manifest.createdAt,
      objects: manifest.media.length,
    });
    return;
  }
  if (operation === "restore-media" && directory && args.length === 2) {
    const endpoint = new URL(
      required(process.env, "COLLAB_RESTORE_S3_ENDPOINT"),
    );
    if (
      endpoint.protocol !== "https:" ||
      endpoint.href !== `${endpoint.origin}/`
    )
      throw new BackupFailure(
        "A recuperação exige o endpoint HTTPS do bucket isolado.",
      );
    const bucket = required(process.env, "COLLAB_RESTORE_S3_BUCKET");
    const client = new S3Client({
      endpoint: endpoint.origin,
      region: required(process.env, "COLLAB_RESTORE_S3_REGION"),
      forcePathStyle: true,
      credentials: {
        accessKeyId: required(process.env, "COLLAB_RESTORE_S3_ACCESS_KEY_ID"),
        secretAccessKey: required(
          process.env,
          "COLLAB_RESTORE_S3_SECRET_ACCESS_KEY",
        ),
      },
    });
    try {
      const objects = await restoreMedia(directory, client, bucket);
      report("media-restored", { objects });
    } finally {
      client.destroy();
    }
    return;
  }
  if (operation === "status" && args.length === 1) {
    const status = await listStatus(readRepository(process.env));
    report("status", status);
    if (status.stale) process.exitCode = 1;
    return;
  }
  if (
    (operation !== "daily" && operation !== "pre-change") ||
    args.length !== 1
  )
    throw new BackupFailure(
      "Use daily, pre-change, status, verify <diretório> ou restore-media <diretório>.",
    );
  report("started", { mode: operation });
  await backup(operation, readProductionConfiguration(process.env));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    report("failure", {
      reason:
        error instanceof BackupFailure
          ? error.message
          : "Falha ao acessar a origem ou validar o backup.",
    });
    process.exitCode = 1;
  });
}
