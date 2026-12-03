import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";

import postgres, { type Sql, type TransactionSql } from "postgres";
import {
  assertBackupStorageLocation,
  migrationManifestSha256,
} from "./lib/development-migration-guard";
import {
  resolveDockerExecutable,
  withDockerBinaryPath,
} from "./lib/docker-executable.mjs";
import {
  assertLocalAdminEnvironment,
  LOCAL_ADMIN_DATABASE_MARKER,
  resolveLocalAdminEnvironmentPath,
} from "./lib/local-admin-environment";
import {
  localFinancialOperationsCatalogSha256 as catalogHash,
  readLocalFinancialOperationsCatalog as readCatalog,
} from "./lib/local-financial-operations-catalog";
import {
  executeVerifiedMigrations,
  type VerifiedMigration,
} from "./lib/migration-executor";
import { loadVerifiedMigrations } from "./lib/migration-manifest.mjs";

const migrationId = "0008_collab_transactional_notifications";
const migrationSha =
  "ea330d00c1d4ca40f4fb4b6cc18bf4489b99215fdc212b3533f04a532079126c";
const volume = "collab-local-admin-reconciled-data";
const container = "collab-local-admin-postgres-local-admin-1";
const image = "postgres:18-alpine";
const databaseMarker = "COLLAB_NOTIFICATIONS_REHEARSAL_DATABASE";
const fileNamePattern = /^collab-notifications-(pre|post)-[0-9a-f-]+\.backup$/u;
const digestPattern = /^[0-9a-f]{64}$/u;
const projectRoot = process.cwd();
const dockerExecutable = resolveDockerExecutable();

type Db = Sql | TransactionSql;
type Catalog = Awaited<ReturnType<typeof readCatalog>>;
type Evidence = {
  formatVersion: 1;
  sourceIdentity: string;
  manifestSha256: string;
  backup: string;
  backupSha256: string;
  sourceSha256: string;
  rehearsalSha256: string;
  restoredAt: string;
};

class OperationError extends Error {}

function requireCondition(value: unknown, message: string): asserts value {
  if (!value) throw new OperationError(message);
}

function docker(args: string[], env = process.env, outputFd?: number): string {
  const result = spawnSync(
    dockerExecutable,
    ["--context", "desktop-linux", ...args],
    {
      cwd: projectRoot,
      encoding: "utf8",
      env: withDockerBinaryPath(env, dockerExecutable),
      stdio: ["ignore", outputFd ?? "pipe", "pipe"],
      timeout: 120_000,
    },
  );
  requireCondition(result.status === 0, `Docker local falhou em ${args[0]}.`);
  return (result.stdout ?? "").trim();
}

const pgSocket = ["--host=/var/run/postgresql", "--port=5432"];
const sourceAuth = [
  "--username=collab_local_admin",
  "--dbname=collab_local_admin",
  ...pgSocket,
];
const restoreAuth = [
  "--username=collab_restore_runner",
  "--dbname=collab_restore_validation",
  ...pgSocket,
];

function verifySourceContainer() {
  requireCondition(
    docker([
      "context",
      "inspect",
      "desktop-linux",
      "--format",
      "{{.Endpoints.docker.Host}}",
    ]) === "npipe:////./pipe/dockerDesktopLinuxEngine",
    "O contexto Docker não aponta ao engine local.",
  );
  const metadata = docker([
    "inspect",
    container,
    "--format",
    '{{.State.Status}} {{.State.Health.Status}} {{index .Config.Labels "com.docker.compose.project"}} {{range .Mounts}}{{if eq .Destination "/var/lib/postgresql"}}{{.Type}} {{.Name}}{{end}}{{end}} {{range (index .NetworkSettings.Ports "5432/tcp")}}{{.HostIp}}:{{.HostPort}}{{end}}',
  ]);
  requireCondition(
    metadata ===
      `running healthy collab-local-admin volume ${volume} 127.0.0.1:55432`,
    "Contêiner, volume ou porta do PostgreSQL não conferem.",
  );
  requireCondition(
    docker(["inspect", container, "--format", "{{.Image}}"]) ===
      docker(["image", "inspect", image, "--format", "{{.Id}}"]),
    "A imagem local de restauração difere da imagem do banco autorizado.",
  );
  const identity = docker([
    "exec",
    container,
    "psql",
    ...sourceAuth,
    "-XAt",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    "SELECT system_identifier FROM pg_catalog.pg_control_system()",
  ]);
  requireCondition(
    /^\d+$/u.test(identity),
    "Identidade do contêiner indisponível.",
  );
  return identity;
}

function connect(url: URL) {
  return postgres(url.toString(), {
    max: 1,
    connect_timeout: 8,
    prepare: false,
    onnotice: () => undefined,
  });
}

async function assertDatabase(
  db: Db,
  target: "source" | "clone",
  sourceIdentity: string,
) {
  const [identity] = await db<
    {
      name: string;
      role: string;
      marker: string;
      version: number;
      system_id: string;
    }[]
  >`
    SELECT current_database() AS name, current_user AS role,
      shobj_description(oid, 'pg_database') AS marker,
      current_setting('server_version_num')::integer AS version,
      (SELECT system_identifier::text FROM pg_catalog.pg_control_system()) AS system_id
    FROM pg_catalog.pg_database WHERE datname = current_database()
  `;
  const source = target === "source";
  requireCondition(
    identity?.version === 180007 &&
      identity.name ===
        (source ? "collab_local_admin" : "collab_restore_validation") &&
      identity.role ===
        (source ? "collab_local_admin" : "collab_restore_runner") &&
      identity.marker ===
        (source ? LOCAL_ADMIN_DATABASE_MARKER : databaseMarker) &&
      (source
        ? identity.system_id === sourceIdentity
        : identity.system_id !== sourceIdentity),
    "Nome, função, versão, marcador ou identidade do banco não conferem.",
  );
}

function assertLedger(
  catalog: Catalog,
  migrations: VerifiedMigration[],
  applied: boolean,
) {
  const expected = migrations
    .slice(0, applied ? 9 : 8)
    .map(({ id, sha256 }) => ({ migrationId: id, checksumSha256: sha256 }));
  assert.deepEqual(catalog.ledger, expected, "Ledger ou checksum divergente.");
}

function comparableHash(catalog: Catalog) {
  // A data de aplicação no ledger difere entre o ensaio e a aplicação.
  return catalogHash({
    ...catalog,
    rowCounts: catalog.rowCounts.filter(
      ({ table }) => table !== "collab_schema_migrations",
    ),
  });
}

async function snapshot(client: Sql) {
  return client.begin(async (tx) => {
    await tx.unsafe(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    await tx.unsafe("SET LOCAL TIME ZONE 'UTC'");
    return readCatalog(tx);
  });
}

async function assertAdmin(db: Db) {
  const [row] = await db<{ admins: number; credentials: number }[]>`
    SELECT
      (SELECT count(*)::int FROM "user" WHERE role = 'ADMIN' AND email_verified AND NOT banned) AS admins,
      (SELECT count(*)::int FROM account JOIN "user" ON "user".id = account.user_id
        WHERE "user".role = 'ADMIN' AND account.provider_id = 'credential'
          AND account.password IS NOT NULL) AS credentials
  `;
  requireCondition(
    row?.admins === 1 && row.credentials === 1,
    "ADMIN e conta Better Auth não conferem.",
  );
}

async function validateQueue(db: Db, catalog: Catalog) {
  const [row] = await db<
    { view_ok: boolean; triggers_ok: boolean; unique_keys: number }[]
  >`
    SELECT
      (SELECT reloptions @> ARRAY['security_invoker=true']
        FROM pg_class WHERE oid = 'public.collab_transactional_email_events'::regclass) AS view_ok,
      (SELECT count(*) = 5 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O' AND (
        tgrelid IN ('public.transactional_email_outbox'::regclass, 'public.transactional_email_attempts'::regclass)
        OR (tgrelid = 'public.order_status_history'::regclass AND tgname = 'order_status_history_enqueue_transactional_email')
        OR (tgrelid = 'public.payment_status_events'::regclass AND tgname = 'payment_status_events_enqueue_transactional_email'
          AND tgdeferrable AND tginitdeferred)
      )) AS triggers_ok,
      (SELECT count(*)::integer FROM pg_constraint WHERE contype = 'u' AND conrelid IN (
        'public.transactional_email_outbox'::regclass, 'public.transactional_email_attempts'::regclass
      )) AS unique_keys
  `;
  requireCondition(
    row?.view_ok &&
      row.triggers_ok &&
      row.unique_keys === 4 &&
      ["transactional_email_outbox", "transactional_email_attempts"].every(
        (table) =>
          catalog.rowCounts.find((entry) => entry.table === table)?.total === 0,
      ),
    "O catálogo da fila ou seu estado vazio não conferem.",
  );
}

async function verifyAtomicEvents(clone: Sql) {
  const rollback = new OperationError("Rollback da sonda descartável.");
  const actor = randomUUID();
  const order = randomUUID();
  const attempt = randomUUID();
  await assert.rejects(
    clone.begin(async (tx) => {
      await tx`
      INSERT INTO "user" (id, name, email, email_verified, role)
      VALUES (${actor}, 'Sonda descartável', ${`sonda-${actor}@example.invalid`}, true, 'CUSTOMER')
    `;
      await tx`
      INSERT INTO orders (id, customer_user_id, status, recipient_name,
        postal_code, street, number, neighborhood, city, state_code,
        merchandise_subtotal_in_cents, shipping_amount_in_cents, total_amount_in_cents, reservation_expires_at)
      VALUES (${order}, ${actor}, 'awaiting_payment', 'Sonda', '28680000', 'Sonda',
        '1', 'Centro', 'Lumiar', 'RJ', 1000, 0, 1000, now() + interval '15 minutes')
    `;
      await tx`
      INSERT INTO payment_attempts (id, order_id, idempotency_key, request_sha256,
        environment, amount_in_cents, expires_at)
      VALUES (${attempt}, ${order}, ${randomUUID()}, ${"a".repeat(64)},
        'test', 1000, now() + interval '15 minutes')
    `;
      for (let index = 0; index < 2; index++) {
        const webhook = randomUUID();
        await tx`
        INSERT INTO payment_webhook_events (id, provider_event_id, provider_resource_id, request_id,
          event_type, action, live_mode, signature_sha256, payload_sha256)
        VALUES (${webhook}, ${webhook}, 'synthetic', ${webhook}, 'payment',
          'payment.updated', false, ${"b".repeat(64)}, ${"c".repeat(64)})
      `;
        await tx`
        INSERT INTO payment_status_events (payment_attempt_id, webhook_event_id, source,
          provider_status, normalized_status, amount_in_cents, currency, payload_sha256, observed_at)
        VALUES (${attempt}, ${webhook}, 'webhook', 'rejected', 'rejected',
          1000, 'BRL', ${"d".repeat(64)}, now())
      `;
        await tx`
        UPDATE payment_webhook_events SET processing_status = 'processed',
          payment_attempt_id = ${attempt}, processed_at = now() WHERE id = ${webhook}
      `;
      }
      await tx.unsafe(
        'SET CONSTRAINTS "payment_status_events_enqueue_transactional_email" IMMEDIATE',
      );
      const entries = await tx<{ kind: string; deterministic: boolean }[]>`
      SELECT kind, id = md5('collab-transactional:' || order_id::text || ':' || kind::text)::uuid AS deterministic
      FROM transactional_email_outbox WHERE order_id = ${order} ORDER BY kind
    `;
      assert.deepEqual(Array.from(entries), [
        { kind: "order_awaiting_payment", deterministic: true },
        { kind: "payment_not_completed", deterministic: true },
      ]);
      throw rollback;
    }),
    (error: unknown) => error === rollback,
  );
}

async function safeStorage() {
  requireCondition(process.env.LOCALAPPDATA, "LOCALAPPDATA ausente.");
  const directory = assertBackupStorageLocation(
    path.join(process.env.LOCALAPPDATA, "COLLAB", "migration-evidence"),
    projectRoot,
  );
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const resolved = assertBackupStorageLocation(
    await realpath(directory),
    await realpath(projectRoot),
  );
  requireCondition(
    !/(^|[\\/])OneDrive(?:[ -][^\\/]*)?([\\/]|$)/iu.test(resolved),
    "Diretório sincronizado recusado.",
  );
  for (const root of [
    process.env.OneDrive,
    process.env.OneDriveCommercial,
    process.env.OneDriveConsumer,
  ]) {
    if (!root) continue;
    const relative = path.relative(root, resolved);
    requireCondition(
      relative === ".." ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative),
      "Diretório sincronizado recusado.",
    );
  }
  const git = spawnSync(
    "git",
    ["-C", resolved, "rev-parse", "--is-inside-work-tree"],
    { encoding: "utf8", stdio: "pipe" },
  );
  requireCondition(
    git.status === 128 && /not a git repository/iu.test(git.stderr),
    "Não foi possível confirmar que o backup está fora do Git.",
  );
  return resolved;
}

async function backupHash(file: string) {
  const handle = await open(file, "r");
  try {
    const magic = Buffer.alloc(5);
    await handle.read(magic, 0, 5, 0);
    requireCondition(
      magic.toString("ascii") === "PGDMP",
      "Backup não está no formato custom do PostgreSQL.",
    );
  } finally {
    await handle.close();
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function backupAndRestore(
  client: Sql,
  directory: string,
  label: "pre" | "post",
  sourceIdentity: string,
  checkRestored: (clone: Sql, original: Catalog) => Promise<string>,
) {
  const suffix = randomBytes(8).toString("hex");
  const file = `collab-notifications-${label}-${suffix}.backup`;
  const location = path.join(directory, file);
  const source = await snapshot(client);
  const handle = await open(location, "wx", 0o600);
  try {
    requireCondition(
      verifySourceContainer() === sourceIdentity,
      "O contêiner de origem mudou.",
    );
    docker(
      ["exec", container, "pg_dump", ...sourceAuth, "--format=custom"],
      process.env,
      handle.fd,
    );
  } finally {
    await handle.close();
  }
  const checksum = await backupHash(location);
  requireCondition(
    catalogHash(await snapshot(client)) === catalogHash(source),
    "O banco mudou durante o backup.",
  );
  const password = randomBytes(32).toString("base64url");
  const env = {
    ...process.env,
    COLLAB_RESTORE_DB_PASSWORD: password,
    COLLAB_RESTORE_BACKUP_DIRECTORY: directory,
    COLLAB_RESTORE_POSTGRES_IMAGE: image,
  };
  const compose = (...args: string[]) =>
    docker(
      [
        "compose",
        "-f",
        "compose.postgres-restore.yml",
        "-p",
        `collab-notify-${suffix}`,
        ...args,
      ],
      env,
    );
  try {
    compose(
      "up",
      "--detach",
      "--wait",
      "--wait-timeout",
      "60",
      "--pull",
      "never",
    );
    const port = /^127\.0\.0\.1:(\d+)$/u.exec(
      compose("port", "postgres-restore", "5432"),
    )?.[1];
    requireCondition(
      port && port !== "55432",
      "Porta do clone descartável recusada.",
    );
    compose(
      "exec",
      "-T",
      "postgres-restore",
      "pg_restore",
      ...restoreAuth,
      "--single-transaction",
      "--exit-on-error",
      "--no-owner",
      "--no-acl",
      `/backup/${file}`,
    );
    compose(
      "exec",
      "-T",
      "postgres-restore",
      "psql",
      ...restoreAuth,
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      `COMMENT ON DATABASE collab_restore_validation IS '${databaseMarker}'`,
    );
    const clone = connect(
      new URL(
        `postgresql://collab_restore_runner:${password}@127.0.0.1:${port}/collab_restore_validation`,
      ),
    );
    try {
      await assertDatabase(clone, "clone", sourceIdentity);
      await assertAdmin(clone);
      requireCondition(
        catalogHash(await snapshot(clone)) === catalogHash(source),
        "A restauração diverge da origem.",
      );
      const validation = await checkRestored(clone, source);
      return { file, location, checksum, source, validation };
    } finally {
      await clone.end({ timeout: 5 });
    }
  } finally {
    compose("down", "--timeout", "5");
  }
}

async function execute(
  client: Sql,
  migrations: VerifiedMigration[],
  baselineSha: string,
  target: "source" | "clone",
  sourceIdentity: string,
  expectedResult?: string,
) {
  return client.begin(async (tx) => {
    await tx.unsafe("SET LOCAL lock_timeout = '5s'; SET LOCAL TIME ZONE 'UTC'");
    let baseline: Catalog | undefined;
    const execution = await executeVerifiedMigrations(tx, migrations, {
      allowedMigrationIds: new Set([migrationId]),
      raise: (_code, message) => {
        throw new OperationError(message);
      },
      async onLockAcquired() {
        await assertDatabase(tx, target, sourceIdentity);
        const tables = await tx<{ name: string }[]>`
          SELECT quote_ident(schemaname) || '.' || quote_ident(tablename) AS name
          FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
        `;
        requireCondition(
          tables.length > 0,
          "Tabelas da origem não encontradas.",
        );
        await tx.unsafe(
          `LOCK TABLE ${tables.map(({ name }) => name).join(", ")} IN SHARE ROW EXCLUSIVE MODE NOWAIT`,
        );
        baseline = await readCatalog(tx);
        assertLedger(baseline, migrations, false);
        requireCondition(
          catalogHash(baseline) === baselineSha,
          "O banco mudou após o backup validado.",
        );
      },
    });
    requireCondition(
      baseline &&
        execution.applied.join() === migrationId &&
        !execution.pending.length,
      "A 0008 não é a única pendência.",
    );
    const updated = await readCatalog(tx);
    assertLedger(updated, migrations, true);
    await assertAdmin(tx);
    await validateQueue(tx, updated);
    assert.deepEqual(
      updated.rowCounts.filter(
        ({ table }) =>
          baseline?.rowCounts.some((entry) => entry.table === table) &&
          table !== "collab_schema_migrations",
      ),
      baseline.rowCounts.filter(
        ({ table }) => table !== "collab_schema_migrations",
      ),
      "Dados comerciais ou de autenticação divergiram.",
    );
    const updatedObjects = new Set(
      updated.objects.map((entry) => JSON.stringify(entry)),
    );
    requireCondition(
      baseline.objects.every((entry) =>
        updatedObjects.has(JSON.stringify(entry)),
      ),
      "A estrutura pré-existente divergiu.",
    );
    const resultHash = comparableHash(updated);
    requireCondition(
      !expectedResult || expectedResult === resultHash,
      "Resultado diferente do ensaio; transação revertida.",
    );
    return resultHash;
  });
}

async function main() {
  const [mode, evidenceFile, extra] = process.argv.slice(2);
  requireCondition(
    !extra &&
      (mode === "--prepare"
        ? !evidenceFile
        : mode === "--apply" && evidenceFile),
    "Use --prepare ou --apply <evidência>.",
  );
  if (mode === "--apply") {
    requireCondition(
      process.env.COLLAB_LOCAL_NOTIFICATIONS_APPROVAL ===
        `APPLY_COLLAB_LOCAL_NOTIFICATIONS:${migrationSha}`,
      "Autorização técnica da 0008 ausente ou incompatível.",
    );
  }
  const migrations: VerifiedMigration[] = (
    await loadVerifiedMigrations(path.join(projectRoot, "drizzle"))
  ).slice(0, 9);
  requireCondition(
    migrations.length === 9 &&
      migrations.every(({ id }, index) =>
        id.startsWith(`${String(index).padStart(4, "0")}_`),
      ) &&
      migrations[8]?.id === migrationId &&
      migrations[8].sha256 === migrationSha,
    "Manifesto não corresponde à sequência aprovada 0000–0008.",
  );
  const manifestSha256 = migrationManifestSha256(migrations);
  const url = assertLocalAdminEnvironment(
    parseEnv(await readFile(resolveLocalAdminEnvironmentPath(), "utf8")),
  );
  requireCondition(!url.search && !url.hash, "Opções de conexão inesperadas.");
  const sourceIdentity = verifySourceContainer();
  const client = connect(url);
  try {
    await assertDatabase(client, "source", sourceIdentity);
    const pre = await snapshot(client);
    assertLedger(pre, migrations, false);
    await assertAdmin(client);
    requireCondition(
      !pre.objects.some(
        ({ name }) =>
          name.startsWith("transactional_email") ||
          name === "collab_transactional_email_events",
      ),
      "Já existem objetos da 0008 fora do ledger.",
    );
    const directory = await safeStorage();
    if (mode === "--prepare") {
      const backup = await backupAndRestore(
        client,
        directory,
        "pre",
        sourceIdentity,
        async (clone, source) => {
          requireCondition(
            catalogHash(source) === catalogHash(pre),
            "O banco mudou desde o preflight.",
          );
          const result = await execute(
            clone,
            migrations,
            catalogHash(source),
            "clone",
            sourceIdentity,
          );
          await verifyAtomicEvents(clone);
          requireCondition(
            comparableHash(await snapshot(clone)) === result,
            "A sonda do clone não foi revertida.",
          );
          return result;
        },
      );
      const evidence: Evidence = {
        formatVersion: 1,
        sourceIdentity,
        manifestSha256,
        backup: backup.file,
        backupSha256: backup.checksum,
        sourceSha256: catalogHash(backup.source),
        rehearsalSha256: backup.validation,
        restoredAt: new Date().toISOString(),
      };
      const destination = `${backup.location}.evidence.json`;
      await writeFile(destination, `${JSON.stringify(evidence, null, 2)}\n`, {
        flag: "wx",
        mode: 0o600,
      });
      console.log(
        JSON.stringify({
          backup: backup.location,
          sha256: backup.checksum,
          evidence: destination,
          rehearsal: "approved",
        }),
      );
      return;
    }
    requireCondition(
      evidenceFile && path.isAbsolute(evidenceFile),
      "Caminho absoluto da evidência obrigatório.",
    );
    const evidencePath = await realpath(evidenceFile);
    requireCondition(
      path.dirname(evidencePath) === directory,
      "Evidência fora do diretório privado.",
    );
    const evidence = JSON.parse(
      await readFile(evidencePath, "utf8"),
    ) as Evidence;
    const age = Date.now() - Date.parse(evidence.restoredAt);
    requireCondition(
      evidence.formatVersion === 1 &&
        evidence.sourceIdentity === sourceIdentity &&
        evidence.manifestSha256 === manifestSha256 &&
        evidence.sourceSha256 === catalogHash(pre) &&
        digestPattern.test(evidence.rehearsalSha256) &&
        age >= 0 &&
        age < 24 * 60 * 60 * 1000 &&
        fileNamePattern.test(evidence.backup) &&
        evidence.backup.startsWith("collab-notifications-pre-"),
      "Evidência incompatível com o banco, o manifesto ou o prazo.",
    );
    const verifiedBackup = await realpath(
      path.join(directory, evidence.backup),
    );
    requireCondition(
      path.dirname(verifiedBackup) === directory &&
        (await backupHash(verifiedBackup)) === evidence.backupSha256,
      "Backup de origem não confere.",
    );
    const result = await execute(
      client,
      migrations,
      evidence.sourceSha256,
      "source",
      sourceIdentity,
      evidence.rehearsalSha256,
    );
    console.log(
      "Migration 0008 aplicada. Ledger 0000–0008 confirmado, fila vazia e dados preservados.",
    );
    const post = await backupAndRestore(
      client,
      directory,
      "post",
      sourceIdentity,
      async (clone, source) => {
        assertLedger(source, migrations, true);
        await validateQueue(clone, source);
        requireCondition(
          comparableHash(source) === result,
          "Backup posterior diverge do estado após a migration.",
        );
        return result;
      },
    );
    console.log(
      JSON.stringify({
        backup: post.location,
        sha256: post.checksum,
        restore: "approved",
      }),
    );
  } finally {
    await client.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof OperationError
      ? `[db:local:notifications] ${error.message}`
      : error instanceof assert.AssertionError
        ? "[db:local:notifications] Uma verificação de integridade divergente interrompeu a operação."
        : "[db:local:notifications] Falha local; detalhes privados suprimidos.",
  );
  process.exitCode = 1;
});
