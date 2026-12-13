import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import postgres from "postgres";
import {
  applyRetention,
  captureDatabase,
  captureMedia,
  listStatus,
  readProductionConfiguration,
  restoreMedia,
  saveSnapshot,
  verifyRestored,
} from "../scripts/backup-production";
import { PRODUCTION } from "../scripts/lib/production-identifiers";

const exec = promisify(execFile);
const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

test("exige ambiente, papel privado e repositório independente", () => {
  const env = {
    RAILWAY_PROJECT_ID: PRODUCTION.projectId,
    RAILWAY_ENVIRONMENT_ID: PRODUCTION.environmentId,
    RAILWAY_ENVIRONMENT_NAME: "production",
    COLLAB_RAILWAY_DATABASE_MARKER: PRODUCTION.marker,
    COLLAB_BACKUP_DATABASE_URL: `postgresql://collab_backup_production:fixture@${PRODUCTION.host}:5432/railway?sslmode=require`,
    MEDIA_S3_ENDPOINT: PRODUCTION.mediaEndpoint,
    MEDIA_S3_BUCKET: PRODUCTION.mediaBucket,
    MEDIA_S3_REGION: "auto",
    MEDIA_S3_FORCE_PATH_STYLE: "true",
    MEDIA_S3_ACCESS_KEY_ID: "source-fixture",
    MEDIA_S3_SECRET_ACCESS_KEY: "source-fixture-secret",
    COLLAB_BACKUP_REPOSITORY: `s3:https://${"0".repeat(32)}.r2.cloudflarestorage.com/collab-production-backup`,
    COLLAB_BACKUP_PASSWORD: "fixture".repeat(6),
    COLLAB_BACKUP_S3_ACCESS_KEY_ID: "destination-fixture",
    COLLAB_BACKUP_S3_SECRET_ACCESS_KEY: "destination-fixture-secret",
  };
  assert.equal(readProductionConfiguration(env).source.region, "auto");
  assert.throws(() =>
    readProductionConfiguration({
      ...env,
      RAILWAY_ENVIRONMENT_NAME: "homologacao",
    }),
  );
  assert.throws(() =>
    readProductionConfiguration({
      ...env,
      COLLAB_BACKUP_DATABASE_URL: env.COLLAB_BACKUP_DATABASE_URL.replace(
        "require",
        "disable",
      ),
    }),
  );
  assert.throws(() =>
    readProductionConfiguration({
      ...env,
      COLLAB_BACKUP_REPOSITORY: `s3:${env.MEDIA_S3_ENDPOINT}/${env.MEDIA_S3_BUCKET}`,
    }),
  );
  assert.throws(() =>
    readProductionConfiguration({
      ...env,
      COLLAB_BACKUP_S3_ACCESS_KEY_ID: env.MEDIA_S3_ACCESS_KEY_ID,
    }),
  );
});

test("restaura PostgreSQL e S3, mantém o histórico incremental e aplica retenção", {
  skip: process.env.COLLAB_BACKUP_SMOKE !== "isolated-docker",
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "collab-backup-smoke-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const connection = new URL(
    "postgresql://postgres@fixture-db:5432/collab_backup_fixture",
  );
  const db = postgres(connection.toString(), { max: 1, onnotice() {} });
  const target = postgres(
    "postgresql://postgres@fixture-db:5432/collab_restore_fixture",
    { max: 1, onnotice() {} },
  );
  const s3 = new S3Client({
    endpoint: "http://fixture-s3:9090",
    region: "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: "fixture", secretAccessKey: "fixture" },
  });
  t.after(async () => {
    s3.destroy();
    await Promise.all([db.end({ timeout: 3 }), target.end({ timeout: 3 })]);
  });
  await db.unsafe(
    "COMMENT ON DATABASE collab_backup_fixture IS 'COLLAB_DISPOSABLE_BACKUP'",
  );
  await db.unsafe(`
    CREATE TABLE catalog_fixture(kind text PRIMARY KEY, amount int NOT NULL);
    INSERT INTO catalog_fixture VALUES
      ('artists',2),('products',4),('variations',14),('users',1),
      ('orders',3),('stock',6),('settings',8),('ledger',25);
    CREATE TABLE media_assets (
      id integer PRIMARY KEY, original_object_key text, original_sha256 text, status text
    );
    CREATE TABLE media_variants (media_asset_id int REFERENCES media_assets, object_key text, sha256 text);
  `);
  const original = randomBytes(2 * 1024 * 1024);
  const derivative = Buffer.from("mídia sintética");
  const key = "private/sintetico/original.png";
  const preview = "private/sintetico/gallery.webp";
  const recording = "private/artist/fixture/presentation.mp4";
  const video = Buffer.from("fixture de bytes MP4");
  await db`INSERT INTO media_assets VALUES (1, ${key}, ${sha256(original)}, 'ready')`;
  await db`INSERT INTO media_variants VALUES (1, ${preview}, ${sha256(derivative)})`;
  const source = "collab-backup-fixture";
  const isolatedBucket = "collab-restore-fixtures3";
  for (const [name, bytes, mime] of [
    [key, original, "image/png"],
    [preview, derivative, "image/webp"],
    [recording, video, "video/mp4"],
  ] as const) {
    await s3.send(
      new PutObjectCommand({
        Bucket: source,
        Key: name,
        Body: bytes,
        ContentType: mime,
        CacheControl: "private, no-store",
        Metadata: { sha256: sha256(bytes) },
      }),
    );
  }

  const repository = join(root, "repository");
  const env = {
    ...process.env,
    RESTIC_REPOSITORY: repository,
    RESTIC_PASSWORD: randomBytes(32).toString("hex"),
  };
  const restic = (...args: string[]) => exec("restic", args, { env });
  await restic("init");
  const makeSnapshot = async (mode: "daily" | "pre-change") => {
    const stage = await mkdtemp(join(root, "stage-"));
    const dump = await captureDatabase(db, connection, stage, (identity) => {
      assert.equal(identity.database, "collab_backup_fixture");
      assert.equal(identity.marker, "COLLAB_DISPOSABLE_BACKUP");
      assert.ok(identity.version >= 180000);
    });
    const assets = await captureMedia(s3, source, stage, dump.references);
    assert.equal(assets.length, 3);
    assert.equal(
      assets.find(({ key }) => key === recording)?.sha256,
      sha256(video),
    );
    return saveSnapshot(
      stage,
      {
        version: 1,
        createdAt: new Date().toISOString(),
        mode,
        database: dump.archive,
        media: assets,
      },
      env,
    );
  };
  const invalid = await mkdtemp(join(root, "invalid-"));
  await assert.rejects(
    captureMedia(s3, source, invalid, new Map([["missing.png", "invalid"]])),
    /mídias prontas/u,
  );
  const first = await makeSnapshot("daily");
  const packSize = async () => {
    const packs = await readdir(join(repository, "data"), {
      recursive: true,
      withFileTypes: true,
    });
    const sizes = await Promise.all(
      packs
        .filter((file) => file.isFile())
        .map((file) => stat(join(file.parentPath, file.name))),
    );
    return sizes.reduce((sum, file) => sum + file.size, 0);
  };
  const initialSize = await packSize();
  await db`UPDATE catalog_fixture SET amount=7 WHERE kind='stock'`;
  const second = await makeSnapshot("pre-change");
  assert.notEqual(first, second);
  assert.ok(
    (await packSize()) - initialSize < 100_000,
    "mídias idênticas não ocupam uma segunda cópia",
  );
  assert.equal((await listStatus(env)).stale, false);
  const older = await restic(
    "backup",
    "--json",
    "--host",
    "collab-production",
    "--tag",
    "collab-production",
    "--time",
    "2020-01-01 00:00:00",
    join(invalid, "media"),
  );
  assert.ok(older.stdout);
  await applyRetention(env);
  const { stdout: catalog } = await restic("snapshots", "--json");
  assert.equal(JSON.parse(catalog).length, 2);

  const extracted = join(root, "extracted");
  await restic("restore", second, "--target", extracted, "--verify");
  const files = await readdir(extracted, {
    recursive: true,
    withFileTypes: true,
  });
  const metadata = files.find((file) => file.name === "backup.json");
  assert.ok(metadata);
  const staging = metadata.parentPath;
  const manifest = await verifyRestored(staging);
  assert.equal(manifest.mode, "pre-change");
  await exec(
    "pg_restore",
    [
      "--exit-on-error",
      "--single-transaction",
      "--no-owner",
      "--no-privileges",
      "--host",
      "fixture-db",
      "--username",
      "postgres",
      "--dbname",
      "collab_restore_fixture",
      join(staging, "database.dump"),
    ],
    { env },
  );
  assert.deepEqual(
    [...(await target`SELECT * FROM catalog_fixture ORDER BY kind`)],
    [...(await db`SELECT * FROM catalog_fixture ORDER BY kind`)],
  );
  assert.deepEqual(await readFile(join(staging, "media", key)), original);
  assert.equal(await restoreMedia(staging, s3, isolatedBucket), 3);
  const restoredVideo = await s3.send(
    new GetObjectCommand({ Bucket: isolatedBucket, Key: recording }),
  );
  assert.equal(restoredVideo.ContentType, "video/mp4");
  assert.deepEqual(
    Buffer.from((await restoredVideo.Body?.transformToByteArray()) ?? []),
    video,
  );
  const restored = await s3.send(
    new GetObjectCommand({ Bucket: isolatedBucket, Key: key }),
  );
  assert.equal(restored.Metadata?.sha256, sha256(original));
  assert.equal(
    sha256((await restored.Body?.transformToByteArray()) ?? new Uint8Array()),
    sha256(original),
  );
  await assert.rejects(
    restoreMedia(staging, s3, isolatedBucket),
    /precisa estar vazio/u,
  );
  await assert.rejects(
    restoreMedia(staging, s3, PRODUCTION.mediaBucket),
    /bucket novo e isolado/u,
  );
});
