import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import postgres, { type Sql } from "postgres";
import { migrationManifestSha256 } from "./lib/development-migration-guard";
import {
  resolveDockerExecutable,
  withDockerBinaryPath,
} from "./lib/docker-executable.mjs";
import {
  buildLocalAdminProcessEnvironment,
  readLocalAdminEnvironment,
} from "./lib/local-admin-environment";
import { assertLocalAdminDatabaseIdentity } from "./lib/local-admin-migration-runner";
import {
  localFinancialOperationsCatalogSha256,
  readLocalFinancialOperationsCatalog,
  writeLocalFinancialOperationsCatalog,
} from "./lib/local-financial-operations-catalog";
import {
  LOCAL_FINANCIAL_OPERATIONS_MIGRATION_ID,
  LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256,
  LOCAL_FINANCIAL_OPERATIONS_PERSISTENT_MARKER,
  LOCAL_FINANCIAL_OPERATIONS_REHEARSAL_MARKER,
  type LocalFinancialOperationsBackupEvidence,
  localFinancialOperationsDatabaseFingerprint,
  requiredLocalFinancialOperationsApproval,
} from "./lib/local-financial-operations-migration-guard";
import { runLocalFinancialOperationsMigration } from "./lib/local-financial-operations-migration-runner";
import type { VerifiedMigration } from "./lib/migration-executor";
import { loadVerifiedMigrations } from "./lib/migration-manifest.mjs";

const projectRoot = process.cwd();
const localCompose = path.resolve(
  projectRoot,
  "compose.postgres-local-admin.yml",
);
const restoreCompose = path.resolve(
  projectRoot,
  "compose.postgres-restore.yml",
);
const localComposeProject = "collab-local-admin";
const restoreComposeProject = "collab-financial-operations-restore";
const sourceVolume = "collab-local-admin-reconciled-data" as const;
const dockerExecutable = resolveDockerExecutable();

class PreparationError extends Error {}

function fail(message: string): never {
  throw new PreparationError(message);
}

function run(
  executable: string,
  arguments_: string[],
  environment: NodeJS.ProcessEnv,
  capture = false,
) {
  const result = spawnSync(executable, arguments_, {
    cwd: projectRoot,
    env: environment,
    encoding: "utf8",
    stdio: capture ? "pipe" : "inherit",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) fail("Uma ferramenta local recusou a operação.");
  return String(result.stdout ?? "").trim();
}

function compose(
  file: string,
  project: string,
  arguments_: string[],
  environment: NodeJS.ProcessEnv,
  capture = false,
) {
  return run(
    dockerExecutable,
    ["compose", "-f", file, "-p", project, ...arguments_],
    withDockerBinaryPath(environment, dockerExecutable),
    capture,
  );
}

function timestamp(): string {
  const value = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(value);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  return `${read("year")}${read("month")}${read("day")}-${read("hour")}${read("minute")}${read("second")}`;
}

async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function databaseIdentity(database: Sql) {
  const rows = await database<
    {
      system_identifier: string;
      server_version: string;
      server_version_number: number;
      database_name: string;
      database_user: string;
      marker: string | null;
    }[]
  >`
    SELECT
      pg_control_system.system_identifier::text AS system_identifier,
      current_setting('server_version') AS server_version,
      current_setting('server_version_num')::integer AS server_version_number,
      current_database() AS database_name,
      current_user AS database_user,
      shobj_description(pg_database.oid, 'pg_database') AS marker
    FROM pg_database, pg_control_system()
    WHERE datname = current_database()
  `;
  const identity = rows[0];
  if (!identity) fail("A identidade do PostgreSQL local não foi obtida.");
  return identity;
}

async function assertLedger(
  database: Sql,
  migrations: VerifiedMigration[],
  expectedLength: number,
) {
  const ledger = await database<
    { migration_id: string; checksum_sha256: string }[]
  >`
    SELECT migration_id, btrim(checksum_sha256) AS checksum_sha256
    FROM collab_schema_migrations
    ORDER BY migration_id
  `;
  assert.equal(ledger.length, expectedLength);
  for (const [index, row] of ledger.entries()) {
    assert.equal(row.migration_id, migrations[index]?.id);
    assert.equal(row.checksum_sha256, migrations[index]?.sha256);
  }
  return ledger;
}

async function validatePreservedState(database: Sql) {
  const rows = await database<
    {
      admins: number;
      credentials: number;
      sessions: number;
      orders: number;
      payment_attempts: number;
      products: number;
      stock: number;
    }[]
  >`
    SELECT
      (SELECT count(*)::integer FROM "user" WHERE role = 'ADMIN' AND email_verified AND NOT banned) AS admins,
      (SELECT count(*)::integer FROM account a INNER JOIN "user" u ON u.id = a.user_id WHERE u.role = 'ADMIN' AND a.provider_id = 'credential' AND a.password IS NOT NULL) AS credentials,
      (SELECT count(*)::integer FROM session) AS sessions,
      (SELECT count(*)::integer FROM orders) AS orders,
      (SELECT count(*)::integer FROM payment_attempts) AS payment_attempts,
      (SELECT count(*)::integer FROM products) AS products,
      (SELECT coalesce(sum(available_quantity), 0)::integer FROM product_variations) AS stock
  `;
  assert.equal(rows[0]?.admins, 1);
  assert.equal(rows[0]?.credentials, 1);
  return rows[0];
}

async function validateFinancialObjects(database: Sql) {
  const objects = await database<
    { tables: number; constraints: number; triggers: number }[]
  >`
    SELECT
      (SELECT count(*)::integer FROM pg_tables WHERE schemaname = 'public' AND tablename IN (
        'financial_order_snapshots', 'financial_operational_events',
        'financial_payables', 'financial_payouts'
      )) AS tables,
      (SELECT count(*)::integer FROM pg_constraint c INNER JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE n.nspname = 'public' AND c.conrelid IN (
          'financial_order_snapshots'::regclass, 'financial_operational_events'::regclass,
          'financial_payables'::regclass, 'financial_payouts'::regclass
        )) AS constraints,
      (SELECT count(*)::integer FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid IN (
        'financial_order_snapshots'::regclass, 'financial_operational_events'::regclass,
        'financial_payables'::regclass, 'financial_payouts'::regclass
      )) AS triggers
  `;
  assert.equal(objects[0]?.tables, 4);
  assert.ok((objects[0]?.constraints ?? 0) >= 20);
  assert.equal(objects[0]?.triggers, 6);
}

async function validateSyntheticOperations(database: Sql) {
  const actor = await database<{ id: string }[]>`
    SELECT id FROM "user" WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1
  `;
  assert.ok(actor[0]?.id);
  const rollbackMarker = new Error("ROLLBACK_SYNTHETIC_FINANCIAL_TEST");
  await assert.rejects(
    database.begin(async (transaction) => {
      const customerId = randomUUID();
      const orderId = randomUUID();
      const attemptId = randomUUID();
      const snapshotId = randomUUID();
      const payableId = randomUUID();
      await transaction`
        INSERT INTO "user" (id, name, email, email_verified, role)
        VALUES (${customerId}, 'Cliente Sintético 0006', ${`financial-${customerId}@example.invalid`}, true, 'CUSTOMER')
      `;
      await transaction`
        INSERT INTO orders (
          id, customer_user_id, status, recipient_name, postal_code, street,
          number, neighborhood, city, state_code, merchandise_subtotal_in_cents,
          shipping_amount_in_cents, total_amount_in_cents, reservation_expires_at
        ) VALUES (
          ${orderId}, ${customerId}, 'awaiting_payment', 'Cliente Sintético',
          '28616000', 'Rua Sintética', '10', 'Centro', 'Lumiar', 'RJ',
          14000, 1000, 15000, now() + interval '30 minutes'
        )
      `;
      await transaction`
        INSERT INTO payment_attempts (
          id, order_id, idempotency_key, request_sha256, environment,
          amount_in_cents, expires_at
        ) VALUES (
          ${attemptId}, ${orderId}, ${randomUUID()}, ${"c".repeat(64)}, 'test',
          15000, now() + interval '30 minutes'
        )
      `;
      await transaction`
        INSERT INTO financial_order_snapshots (
          id, order_id, payment_attempt_id, provider_payment_id,
          provider_status, merchandise_amount_in_cents,
          shipping_amount_in_cents, transaction_amount_in_cents,
          artist_cost_in_cents, commercial_addition_in_cents,
          owner_share_in_cents, organizer_share_in_cents,
          rounding_residual_in_cents, expected_payment_fee_in_cents,
          expected_tax_in_cents, calculation_version, payment_payload_sha256
        ) VALUES (
          ${snapshotId}, ${orderId}, ${attemptId}, ${`provider-${snapshotId}`},
          'approved', 14000, 1000, 15000, 10000, 4000, 2000, 2000, 0,
          300, 0, 'collab-pricing-v1', ${"d".repeat(64)}
        )
      `;
      await transaction`
        INSERT INTO financial_payables (
          id, snapshot_id, beneficiary_kind, amount_in_cents
        ) VALUES (${payableId}, ${snapshotId}, 'owner', 2000)
      `;
      await transaction`
        UPDATE financial_payables SET status = 'eligible' WHERE id = ${payableId}
      `;
      await transaction`
        INSERT INTO financial_payouts (
          payable_id, actor_user_id, idempotency_key, amount_in_cents,
          paid_at, reference
        ) VALUES (${payableId}, ${actor[0]?.id}, ${randomUUID()}, 2000, now(), 'ensaio-0006')
      `;
      throw rollbackMarker;
    }),
    (error: unknown) => error === rollbackMarker,
  );
}

async function main() {
  const postMigration = process.argv.includes("--post");
  const localConfiguration = await readLocalAdminEnvironment();
  const localEnvironment = buildLocalAdminProcessEnvironment(
    localConfiguration.environment,
  );
  const databaseUrl = new URL(localConfiguration.environment.DATABASE_URL);
  const migrations = (await loadVerifiedMigrations(
    path.resolve(projectRoot, "drizzle"),
  )) as VerifiedMigration[];
  assert.equal(migrations.at(-1)?.id, LOCAL_FINANCIAL_OPERATIONS_MIGRATION_ID);
  assert.equal(
    migrations.at(-1)?.sha256,
    LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256,
  );

  const containerId = compose(
    localCompose,
    localComposeProject,
    ["ps", "-q", "postgres-local-admin"],
    localEnvironment,
    true,
  );
  if (!containerId) fail("O PostgreSQL local autorizado não está ativo.");
  const mounts = run(
    dockerExecutable,
    ["inspect", containerId, "--format", "{{json .Mounts}}"],
    withDockerBinaryPath(localEnvironment, dockerExecutable),
    true,
  );
  const parsedMounts = JSON.parse(mounts) as {
    Name?: string;
    Destination?: string;
  }[];
  if (
    !parsedMounts.some(
      (mount) =>
        mount.Name === sourceVolume &&
        mount.Destination === "/var/lib/postgresql",
    )
  ) {
    fail("O volume PostgreSQL autorizado não está montado.");
  }

  const source = postgres(databaseUrl.toString(), {
    max: 1,
    prepare: false,
    onnotice: () => undefined,
  });
  const evidenceDirectory = path.join(
    process.env.LOCALAPPDATA ?? fail("LOCALAPPDATA ausente."),
    "COLLAB",
    "migration-evidence",
  );
  await mkdir(evidenceDirectory, { recursive: true });
  const label = postMigration ? "post-0006" : "pre-0006";
  const basename = `collab-local-financial-${label}-${timestamp()}`;
  const backupPath = path.join(evidenceDirectory, `${basename}.backup`);
  const sourceCatalogPath = path.join(
    evidenceDirectory,
    `${basename}.source-catalog.json`,
  );
  const sourcePostCatalogPath = path.join(
    evidenceDirectory,
    `${basename}.source-post-catalog.json`,
  );
  const restoredCatalogPath = path.join(
    evidenceDirectory,
    `${basename}.restored-catalog.json`,
  );
  const rehearsalCatalogPath = path.join(
    evidenceDirectory,
    `${basename}.rehearsal-catalog.json`,
  );
  const evidencePath = path.join(
    evidenceDirectory,
    `${basename}.${postMigration ? "backup" : "migration"}-evidence.json`,
  );
  const temporaryDump = `/tmp/${basename}.backup`;
  const restorePassword = randomBytes(32).toString("base64url");
  const restoreEnvironment = withDockerBinaryPath(
    {
      ...localEnvironment,
      COLLAB_RESTORE_DB_PASSWORD: restorePassword,
      COLLAB_RESTORE_BACKUP_DIRECTORY: evidenceDirectory,
    },
    dockerExecutable,
  );

  let restoreStarted = false;
  try {
    await assertLocalAdminDatabaseIdentity(source, databaseUrl);
    const identity = await databaseIdentity(source);
    assert.equal(identity.marker, LOCAL_FINANCIAL_OPERATIONS_PERSISTENT_MARKER);
    await assertLedger(source, migrations, postMigration ? 7 : 6);
    const preservedBefore = await validatePreservedState(source);
    if (!postMigration) {
      const pending = await source<{ ready: boolean }[]>`
        SELECT to_regclass('public.financial_order_snapshots') IS NULL AS ready
      `;
      assert.equal(pending[0]?.ready, true);
    }
    const sourceCatalog = await readLocalFinancialOperationsCatalog(source);
    const sourceCatalogSha256 =
      localFinancialOperationsCatalogSha256(sourceCatalog);
    await writeLocalFinancialOperationsCatalog(
      sourceCatalogPath,
      sourceCatalog,
    );

    run(
      dockerExecutable,
      [
        "exec",
        containerId,
        "pg_dump",
        "--username=collab_local_admin",
        "--dbname=collab_local_admin",
        "--format=custom",
        "--no-owner",
        "--no-acl",
        `--file=${temporaryDump}`,
      ],
      withDockerBinaryPath(localEnvironment, dockerExecutable),
    );
    run(
      dockerExecutable,
      ["cp", `${containerId}:${temporaryDump}`, backupPath],
      withDockerBinaryPath(localEnvironment, dockerExecutable),
    );
    const restoreList = run(
      dockerExecutable,
      ["exec", containerId, "pg_restore", "--list", temporaryDump],
      withDockerBinaryPath(localEnvironment, dockerExecutable),
      true,
    );
    run(
      dockerExecutable,
      ["exec", containerId, "rm", "--", temporaryDump],
      withDockerBinaryPath(localEnvironment, dockerExecutable),
    );
    const backupStats = await stat(backupPath);
    const backupSha256 = await sha256File(backupPath);

    const sourcePostCatalog = await readLocalFinancialOperationsCatalog(source);
    const sourcePostCatalogSha256 =
      localFinancialOperationsCatalogSha256(sourcePostCatalog);
    assert.equal(sourcePostCatalogSha256, sourceCatalogSha256);
    await writeLocalFinancialOperationsCatalog(
      sourcePostCatalogPath,
      sourcePostCatalog,
    );

    compose(
      restoreCompose,
      restoreComposeProject,
      ["up", "--detach", "--wait", "--wait-timeout", "60"],
      restoreEnvironment,
    );
    restoreStarted = true;
    compose(
      restoreCompose,
      restoreComposeProject,
      [
        "exec",
        "-T",
        "postgres-restore",
        "pg_restore",
        "--username=collab_restore_runner",
        "--dbname=collab_restore_validation",
        "--exit-on-error",
        "--single-transaction",
        "--no-owner",
        "--no-acl",
        `/backup/${path.basename(backupPath)}`,
      ],
      restoreEnvironment,
    );
    compose(
      restoreCompose,
      restoreComposeProject,
      [
        "exec",
        "-T",
        "postgres-restore",
        "psql",
        "--username=collab_restore_runner",
        "--dbname=collab_restore_validation",
        "--set=ON_ERROR_STOP=1",
        "--command",
        `COMMENT ON DATABASE collab_restore_validation IS '${LOCAL_FINANCIAL_OPERATIONS_REHEARSAL_MARKER}'`,
      ],
      restoreEnvironment,
    );
    const published = compose(
      restoreCompose,
      restoreComposeProject,
      ["port", "postgres-restore", "5432"],
      restoreEnvironment,
      true,
    );
    const port = /:(\d+)$/u.exec(published)?.[1];
    if (!port) fail("A porta do PostgreSQL restaurado não foi descoberta.");
    const rehearsalUrl =
      `postgresql://collab_restore_runner:${encodeURIComponent(restorePassword)}` +
      `@127.0.0.1:${port}/collab_restore_validation`;
    const restored = postgres(rehearsalUrl, {
      max: 1,
      prepare: false,
      onnotice: () => undefined,
    });
    try {
      const restoredCatalog =
        await readLocalFinancialOperationsCatalog(restored);
      const restoredCatalogSha256 =
        localFinancialOperationsCatalogSha256(restoredCatalog);
      await writeLocalFinancialOperationsCatalog(
        restoredCatalogPath,
        restoredCatalog,
      );
      assert.equal(restoredCatalogSha256, sourceCatalogSha256);
      const preservedRestored = await validatePreservedState(restored);
      assert.deepEqual(preservedRestored, preservedBefore);

      if (postMigration) {
        await assertLedger(restored, migrations, 7);
        await validateFinancialObjects(restored);
        const postEvidence = {
          formatVersion: 1,
          project: "collab",
          environment: "local-post-0006",
          backupPath,
          backupSha256,
          backupSizeBytes: backupStats.size,
          pgRestoreListSha256: sha256Text(restoreList),
          sourceCatalogSha256,
          restoredCatalogSha256,
          createdAt: new Date().toISOString(),
          restoreVerifiedAt: new Date().toISOString(),
        };
        await writeFile(
          evidencePath,
          `${JSON.stringify(postEvidence, null, 2)}\n`,
          {
            encoding: "utf8",
            mode: 0o600,
          },
        );
        console.log(
          `[db:local-financial-operations:post-backup] Backup ${path.basename(backupPath)}; SHA-256 ${backupSha256}; restauração aprovada.`,
        );
        return;
      }

      const now = new Date().toISOString();
      const evidence: LocalFinancialOperationsBackupEvidence = {
        formatVersion: 1,
        project: "collab",
        environment: "local",
        databaseName: "collab_local_admin",
        databaseUser: "collab_local_admin",
        databaseMarker: LOCAL_FINANCIAL_OPERATIONS_PERSISTENT_MARKER,
        postgresMajor: 18,
        serverVersion: identity.server_version,
        sourceVolume,
        sourceFingerprintSha256: localFinancialOperationsDatabaseFingerprint({
          systemIdentifier: identity.system_identifier,
          databaseName: identity.database_name,
          databaseUser: identity.database_user,
          serverVersionNumber: identity.server_version_number,
        }),
        backupPath,
        backupSha256,
        backupSizeBytes: backupStats.size,
        pgRestoreListSha256: sha256Text(restoreList),
        sourceCatalogSha256,
        sourcePostCatalogSha256,
        restoredCatalogSha256,
        sourceObjectCount: sourceCatalog.objects.length,
        restoredObjectCount: restoredCatalog.objects.length,
        migrationManifestSha256: migrationManifestSha256(migrations),
        migrationId: LOCAL_FINANCIAL_OPERATIONS_MIGRATION_ID,
        migrationSha256: LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256,
        createdAt: now,
        verifiedAt: now,
        restoreVerifiedAt: now,
        rehearsalValidatedAt: null,
        rehearsalStatus: "pending",
        rehearsalCatalogSha256: null,
        rehearsalObjectCount: null,
      };
      await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      const report = await runLocalFinancialOperationsMigration({
        mode: "rehearsal",
        databaseUrl: rehearsalUrl,
        environment: "test",
        target: "local-financial-operations-rehearsal",
        backupEvidencePath: evidencePath,
        approval: requiredLocalFinancialOperationsApproval("rehearsal"),
      });
      assert.deepEqual(report.applied, [
        LOCAL_FINANCIAL_OPERATIONS_MIGRATION_ID,
      ]);
      await assertLedger(restored, migrations, 7);
      await validateFinancialObjects(restored);
      await validateSyntheticOperations(restored);
      const rehearsalCatalog =
        await readLocalFinancialOperationsCatalog(restored);
      evidence.rehearsalCatalogSha256 =
        localFinancialOperationsCatalogSha256(rehearsalCatalog);
      evidence.rehearsalObjectCount = rehearsalCatalog.objects.length;
      evidence.rehearsalValidatedAt = new Date().toISOString();
      evidence.rehearsalStatus = "passed";
      await writeLocalFinancialOperationsCatalog(
        rehearsalCatalogPath,
        rehearsalCatalog,
      );
      await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      console.log(
        `[db:local-financial-operations:prepare] Backup ${path.basename(backupPath)}; SHA-256 ${backupSha256}; restauração e ensaio aprovados; evidência ${path.basename(evidencePath)}.`,
      );
    } finally {
      await restored.end({ timeout: 5 }).catch(() => undefined);
    }
  } finally {
    await source.end({ timeout: 5 }).catch(() => undefined);
    if (restoreStarted) {
      compose(
        restoreCompose,
        restoreComposeProject,
        ["down", "--remove-orphans", "--timeout", "5"],
        restoreEnvironment,
      );
    }
  }
}

main().catch((error) => {
  console.error(
    error instanceof PreparationError || error instanceof assert.AssertionError
      ? `[db:local-financial-operations:prepare] ${error.message}`
      : "[db:local-financial-operations:prepare] Falha segura; detalhes suprimidos.",
  );
  process.exitCode = 1;
});
