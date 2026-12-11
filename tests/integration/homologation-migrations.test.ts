import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import dns from "node:dns";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import postgres, { type Sql } from "postgres";

import { resolveDockerExecutable } from "../../scripts/lib/docker-executable.mjs";
import { runHomologationMigrations } from "../../scripts/lib/homologation-migration-runner";
import {
  executeVerifiedMigrations,
  tryAcquireMigrationLock,
} from "../../scripts/lib/migration-executor";
import { loadVerifiedMigrations } from "../../scripts/lib/migration-manifest.mjs";
import { assertIsolatedTestTarget } from "../../scripts/lib/migration-runner";

const marker = "COLLAB_RAILWAY_HOMOLOGACAO_TTS240";
const pricingMigration = "0022_collab_site_pricing_v3";
const storefrontMigration = "0023_collab_storefront_publication";
const artistLogoMigration = "0024_collab_artist_logo";
const cloneName = "collab_test_homologation_restore";
const digest = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");

function ledger(sql: Sql) {
  return sql`
    SELECT migration_id, checksum_sha256, runner_version, applied_at::text
    FROM public.collab_schema_migrations ORDER BY migration_id
  `;
}

function inventory(sql: Sql) {
  return sql`
    SELECT c.relname, c.relkind
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' ORDER BY c.relname, c.relkind
  `;
}

test("runner de homologação com PostgreSQL 18 descartável", async (t) => {
  const container = process.env.COLLAB_TEST_POSTGRES_CONTAINER_ID;
  assert.ok(container);
  assert.match(container, /^[0-9a-f]{64}$/u);
  const local = assertIsolatedTestTarget(
    process.env.DATABASE_ENVIRONMENT,
    process.env.MIGRATION_TARGET,
    process.env.COLLAB_TEST_DATABASE_URL,
  );
  assert.equal(local.pathname, "/collab_test_catalog");
  assert.equal(local.username, "collab_test_runner");
  const database = postgres(local.toString(), {
    max: 2,
    prepare: false,
    onnotice: () => undefined,
  });
  t.after(() => database.end({ timeout: 5 }));
  const docker = resolveDockerExecutable();
  const pgTool = (args: string[], input?: Buffer) =>
    execFileSync(docker, ["exec", "-i", container, ...args], {
      input,
      maxBuffer: 4 * 1024 * 1024,
      timeout: 30_000,
    });

  const [identity] = await database`
    SELECT shobj_description(d.oid, 'pg_database') AS marker,
      p.system_identifier::text AS cluster
    FROM pg_database d CROSS JOIN pg_control_system() p
    WHERE d.datname = current_database()
  `;
  assert.equal(identity?.marker, "COLLAB_ISOLATED_TEST_DATABASE");
  const containerCluster = pgTool([
    "psql",
    "-XAt",
    "-U",
    "collab_test_runner",
    "-d",
    "collab_test_catalog",
    "-c",
    "SELECT system_identifier::text FROM pg_control_system()",
  ])
    .toString()
    .trim();
  assert.equal(containerCluster, identity.cluster);

  // Simula apenas o DNS privado. O runner recebe sua configuração normal.
  const hostname = "tts240-fixture.railway.internal";
  const address = local.hostname.replace(/^\[|\]$/gu, "");
  const family = address.includes(":") ? 6 : 4;
  t.mock.method(
    dns,
    "lookup",
    (
      host: string,
      options: { all?: boolean },
      callback: (
        error: null,
        result: string | { address: string; family: number }[],
        family?: number,
      ) => void,
    ) => {
      assert.equal(host, hostname);
      queueMicrotask(() =>
        callback(null, options.all ? [{ address, family }] : address, family),
      );
    },
  );
  const privateTarget = new URL(local);
  privateTarget.hostname = hostname;
  const base = {
    mode: "dry-run",
    target: "railway-homologation",
    environmentName: "homologacao",
    environmentId: randomUUID(),
    projectId: randomUUID(),
    marker,
    databaseUrl: privateTarget.toString(),
  } as const;
  const directory = await mkdtemp(path.join(tmpdir(), "collab-tts240-backup-"));
  let clone: Sql | undefined;
  try {
    await t.test(
      "rejeita produção, endereço não privado e o banco com marcador incorreto",
      async () => {
        await assert.rejects(
          runHomologationMigrations({ ...base, environmentName: "production" }),
          { code: "TARGET_REJECTED" },
        );
        await assert.rejects(
          runHomologationMigrations({ ...base, databaseUrl: local.toString() }),
          { code: "TARGET_REJECTED" },
        );
        await assert.rejects(runHomologationMigrations(base), {
          code: "TARGET_REJECTED",
        });
        const [row] =
          await database`SELECT to_regclass('public.collab_schema_migrations') IS NULL AS empty`;
        assert.equal(row?.empty, true);
      },
    );

    await database`COMMENT ON DATABASE collab_test_catalog IS 'COLLAB_RAILWAY_HOMOLOGACAO_TTS240'`;
    await t.test(
      "dry-run lista 25 pendências, não cria ledger e rejeita schema sem histórico",
      async () => {
        const plan = await runHomologationMigrations(base);
        assert.equal(plan.pending.length, 25);
        assert.equal(plan.applied.length, 0);
        await assert.rejects(
          runHomologationMigrations({
            ...base,
            expectedFingerprint: "0".repeat(64),
          }),
          { code: "TARGET_REJECTED" },
        );
        await assert.rejects(
          runHomologationMigrations({
            ...base,
            mode: "apply",
            expectedFingerprint: plan.fingerprint,
          }),
          { code: "BACKUP_EVIDENCE_REJECTED" },
        );
        const [row] =
          await database`SELECT to_regclass('public.collab_schema_migrations') IS NULL AS empty`;
        assert.equal(row?.empty, true);
        await database`CREATE TABLE public.tts240_orphan (id integer)`;
        try {
          await assert.rejects(runHomologationMigrations(base), {
            code: "LEDGER_DIVERGED",
          });
        } finally {
          await database`DROP TABLE public.tts240_orphan`;
        }
      },
    );

    const migrations = await loadVerifiedMigrations(path.resolve("drizzle"));
    assert.deepEqual(
      migrations.slice(-3).map(({ id }) => id),
      [pricingMigration, storefrontMigration, artistLogoMigration],
    );
    await database.begin((tx) =>
      executeVerifiedMigrations(tx, migrations.slice(0, -3), {
        raise: (code, message) => {
          throw new Error(`${code}: ${message}`);
        },
      }),
    );
    const customer = randomUUID();
    const order = randomUUID();
    await database`INSERT INTO public."user" (id, name, email) VALUES (${customer}, 'Cliente TTS 24.0', 'tts240@example.invalid')`;
    await database`
      INSERT INTO public.orders (
        id, customer_user_id, recipient_name, postal_code, street, number, neighborhood, city,
        state_code, merchandise_subtotal_in_cents, shipping_amount_in_cents, total_amount_in_cents
      ) VALUES (${order}, ${customer}, 'Cliente TTS 24.0', '28616000', 'Rua de teste',
        '10', 'Centro', 'Lumiar', 'RJ', 14000, 1500, 15500)
    `;
    const historicalOrder = (sql: Sql) =>
      sql`SELECT to_jsonb(o)::text AS snapshot FROM public.orders o WHERE id = ${order}`;
    const history = await historicalOrder(database);
    const originalLedger = await ledger(database);

    await t.test(
      "recusa lacuna, ID desconhecido e checksum divergente no ledger",
      async () => {
        const row = originalLedger[19];
        assert.ok(row);
        await database`UPDATE public.collab_schema_migrations SET migration_id = '9999_fixture' WHERE migration_id = ${row.migration_id}`;
        try {
          await assert.rejects(runHomologationMigrations(base), {
            code: "LEDGER_DIVERGED",
          });
        } finally {
          await database`UPDATE public.collab_schema_migrations SET migration_id = ${row.migration_id} WHERE migration_id = '9999_fixture'`;
        }
        await database`UPDATE public.collab_schema_migrations SET checksum_sha256 = repeat('0', 64) WHERE migration_id = ${row.migration_id}`;
        try {
          await assert.rejects(runHomologationMigrations(base), {
            code: "CHECKSUM_MISMATCH",
          });
        } finally {
          await database`UPDATE public.collab_schema_migrations SET checksum_sha256 = ${row.checksum_sha256} WHERE migration_id = ${row.migration_id}`;
        }
        assert.deepEqual(await ledger(database), originalLedger);
      },
    );

    const plan = await runHomologationMigrations(base);
    assert.deepEqual(plan.pending, [
      pricingMigration,
      storefrontMigration,
      artistLogoMigration,
    ]);
    const createdAt = new Date().toISOString();
    const dump = pgTool([
      "pg_dump",
      "-Fc",
      "-U",
      "collab_test_runner",
      "-d",
      "collab_test_catalog",
    ]);
    const toc = pgTool(["pg_restore", "--list"], dump);
    const verifiedAt = new Date().toISOString();
    pgTool(["createdb", "-U", "collab_test_runner", cloneName]);
    pgTool(
      [
        "pg_restore",
        "--exit-on-error",
        "--single-transaction",
        "-U",
        "collab_test_runner",
        "-d",
        cloneName,
      ],
      dump,
    );
    const cloneUrl = new URL(local);
    cloneUrl.pathname = `/${cloneName}`;
    clone = postgres(cloneUrl.toString(), { max: 1 });
    const sourceInventory = await inventory(database);
    const restoredInventory = await inventory(clone);
    assert.deepEqual(restoredInventory, sourceInventory);
    assert.deepEqual(await ledger(clone), originalLedger);
    assert.deepEqual(await historicalOrder(clone), history);

    const backupPath = path.join(directory, "homologacao.backup");
    const backupEvidencePath = path.join(directory, "evidence.json");
    await writeFile(backupPath, dump);
    await writeFile(
      backupEvidencePath,
      JSON.stringify({
        formatVersion: 1,
        project: base.projectId,
        environment: base.environmentName,
        sourceFingerprintSha256: plan.fingerprint,
        postgresMajor: 18,
        backupPath,
        backupSha256: digest(dump),
        backupSizeBytes: dump.length,
        pgRestoreListSha256: digest(toc),
        sourceCatalogSha256: digest(JSON.stringify(sourceInventory)),
        restoredCatalogSha256: digest(JSON.stringify(restoredInventory)),
        sourceObjectCount: sourceInventory.length,
        restoredObjectCount: restoredInventory.length,
        migrationManifestSha256: plan.manifestSha256,
        createdAt,
        verifiedAt,
        restoreVerifiedAt: new Date().toISOString(),
      }),
    );
    const prepared = await runHomologationMigrations({
      ...base,
      backupEvidencePath,
    });
    assert.ok("approval" in prepared && prepared.approval);
    const apply = {
      ...base,
      mode: "apply",
      expectedFingerprint: plan.fingerprint,
      backupEvidencePath,
      approval: prepared.approval,
    } as const;

    await t.test(
      "exige aprovação explícita e recusa concorrência pelo lock compartilhado",
      async () => {
        await assert.rejects(
          runHomologationMigrations({ ...apply, approval: "inválida" }),
          { code: "AUTHORIZATION_REJECTED" },
        );
        await database.begin(async (tx) => {
          assert.equal(await tryAcquireMigrationLock(tx), true);
          await assert.rejects(runHomologationMigrations(apply), {
            code: "MIGRATION_LOCK_BUSY",
          });
          await assert.rejects(runHomologationMigrations(base), {
            code: "MIGRATION_LOCK_BUSY",
          });
        });
        assert.deepEqual(await ledger(database), originalLedger);
      },
    );

    await t.test(
      "reverte o DDL parcial da 0022 e conserva ledger e pedido na falha",
      async () => {
        const pricingConstraint = () => database`
        SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'public.product_pricing_scenarios'::regclass
          AND conname = 'product_pricing_scenarios_validation_complete'
      `;
        const before = await pricingConstraint();
        assert.equal(before.length, 1);
        await database`ALTER TABLE public.financial_order_snapshots RENAME CONSTRAINT financial_order_snapshots_net_margin TO tts240_unavailable`;
        try {
          await assert.rejects(runHomologationMigrations(apply), {
            code: "MIGRATION_FAILED",
          });
          assert.deepEqual(await pricingConstraint(), before);
          assert.deepEqual(await ledger(database), originalLedger);
          assert.deepEqual(await historicalOrder(database), history);
        } finally {
          await database`ALTER TABLE public.financial_order_snapshots RENAME CONSTRAINT tts240_unavailable TO financial_order_snapshots_net_margin`;
        }
      },
    );

    await t.test(
      "aplica as pendentes 0022 a 0024 e reexecuta sem reescrever o ledger nem o pedido",
      async () => {
        const report = await runHomologationMigrations(apply);
        assert.deepEqual(report.applied, [
          pricingMigration,
          storefrontMigration,
          artistLogoMigration,
        ]);
        assert.equal(report.skipped.length, 22);
        const finalLedger = await ledger(database);
        assert.equal(finalLedger.length, 25);
        assert.deepEqual(finalLedger.slice(0, originalLedger.length), [
          ...originalLedger,
        ]);
        assert.deepEqual(await historicalOrder(database), history);
        const preload = `
          import dns from "node:dns";
          dns.lookup = (host, options, callback) => {
            if (host !== ${JSON.stringify(hostname)}) throw new Error("DNS fora da fixture");
            const address = ${JSON.stringify(address)};
            const family = ${family};
            queueMicrotask(() => callback(null, options.all ? [{ address, family }] : address, family));
          };
        `;
        const replay = execFileSync(
          process.execPath,
          [
            "--conditions=react-server",
            "--import",
            "tsx",
            "--import",
            `data:text/javascript,${encodeURIComponent(preload)}`,
            "scripts/db-migrate-homologacao.ts",
            "--apply",
          ],
          {
            encoding: "utf8",
            timeout: 20_000,
            env: {
              ...process.env,
              COLLAB_HOMOLOGATION_DATABASE_URL: base.databaseUrl,
              COLLAB_HOMOLOGATION_DB_FINGERPRINT: plan.fingerprint,
              COLLAB_HOMOLOGATION_BACKUP_EVIDENCE_PATH: backupEvidencePath,
              COLLAB_HOMOLOGATION_MIGRATION_APPROVAL: prepared.approval,
              COLLAB_RAILWAY_DATABASE_MARKER: marker,
              RAILWAY_PROJECT_ID: base.projectId,
              RAILWAY_ENVIRONMENT_ID: base.environmentId,
              RAILWAY_ENVIRONMENT_NAME: base.environmentName,
              MIGRATION_TARGET: base.target,
            },
          },
        );
        assert.match(replay, /25 já registrada\(s\); 0 aplicada\(s\)/u);
        assert.match(replay, /Pendentes: nenhuma/u);
        assert.deepEqual(await ledger(database), finalLedger);
      },
    );
  } finally {
    if (clone) await clone.end({ timeout: 5 });
    await database`COMMENT ON DATABASE collab_test_catalog IS 'COLLAB_ISOLATED_TEST_DATABASE'`;
    await rm(directory, { recursive: true, force: true });
  }
});
