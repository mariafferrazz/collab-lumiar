import path from "node:path";

import postgres, { type TransactionSql } from "postgres";

import {
  assertLocalOrdersApproval,
  assertLocalOrdersTarget,
  LOCAL_ORDERS_MIGRATION_ID,
  LOCAL_ORDERS_MIGRATION_SHA256,
  LOCAL_ORDERS_PERSISTENT_MARKER,
  LOCAL_ORDERS_REHEARSAL_MARKER,
  LocalOrdersMigrationGuardError,
  type LocalOrdersMigrationMode,
  localOrdersDatabaseFingerprint,
  verifyLocalOrdersBackupEvidence,
} from "./local-orders-migration-guard";
import {
  executeVerifiedMigrations,
  type MigrationExecutionReport,
  type VerifiedMigration,
} from "./migration-executor";
import { loadVerifiedMigrations } from "./migration-manifest.mjs";

const EXPECTED_MIGRATIONS = [
  "0000_collab_catalog",
  "0001_collab_auth",
  "0002_collab_financial_pricing",
  "0003_collab_media_storage",
  LOCAL_ORDERS_MIGRATION_ID,
] as const;

interface LocalOrdersDatabaseIdentity {
  database_name: string;
  database_user: string;
  database_marker: string | null;
  server_address: string | null;
  server_version: string;
  server_version_number: number;
  system_identifier: string;
}

interface LedgerRow {
  migration_id: string;
  checksum_sha256: string;
}

export interface LocalOrdersMigrationOptions {
  mode: LocalOrdersMigrationMode;
  databaseUrl: string | undefined;
  environment: string | undefined;
  target: string | undefined;
  backupEvidencePath: string | undefined;
  approval?: string | undefined;
  projectRoot?: string;
  migrationsDirectory?: string;
}

export interface LocalOrdersMigrationPlan {
  mode: LocalOrdersMigrationMode;
  serverVersion: string;
  ledger: string[];
  pending: string[];
}

export interface LocalOrdersMigrationReport extends MigrationExecutionReport {
  mode: LocalOrdersMigrationMode;
  serverVersion: string;
}

export class LocalOrdersMigrationRunnerError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "LocalOrdersMigrationRunnerError";
  }
}

function runnerError(code: string, message: string, cause?: unknown): never {
  throw new LocalOrdersMigrationRunnerError(
    code,
    message,
    cause === undefined ? undefined : { cause },
  );
}

function isPrivateAddress(address: string | null): boolean {
  if (!address) return false;
  if (address === "::1" || address.startsWith("127.")) return true;
  if (address.startsWith("10.") || address.startsWith("192.168.")) return true;
  const match = /^172\.(\d{1,2})\./u.exec(address);
  return Boolean(match && Number(match[1]) >= 16 && Number(match[1]) <= 31);
}

async function loadMigrations(directory: string): Promise<VerifiedMigration[]> {
  let migrations: VerifiedMigration[];
  try {
    const verified = (await loadVerifiedMigrations(
      directory,
    )) as VerifiedMigration[];
    migrations = verified.slice(0, EXPECTED_MIGRATIONS.length);
  } catch (error) {
    return runnerError(
      "MANIFEST_INVALID",
      "Manifesto ou migration inválida; nenhuma conexão foi aberta.",
      error,
    );
  }
  if (
    migrations.length !== EXPECTED_MIGRATIONS.length ||
    migrations.some(
      (migration, index) => migration.id !== EXPECTED_MIGRATIONS[index],
    ) ||
    migrations.at(-1)?.sha256 !== LOCAL_ORDERS_MIGRATION_SHA256
  ) {
    return runnerError(
      "MANIFEST_INVALID",
      "O runner local de pedidos aceita exclusivamente o manifesto 0000–0004 aprovado.",
    );
  }
  return migrations;
}

async function readAndValidateState(
  transaction: TransactionSql,
  parsedUrl: URL,
  mode: LocalOrdersMigrationMode,
  migrations: VerifiedMigration[],
  expectedSourceFingerprint: string,
): Promise<{ identity: LocalOrdersDatabaseIdentity; ledger: LedgerRow[] }> {
  const rows = await transaction<LocalOrdersDatabaseIdentity[]>`
    SELECT
      current_database() AS database_name,
      current_user AS database_user,
      shobj_description(pg_database.oid, 'pg_database') AS database_marker,
      inet_server_addr()::text AS server_address,
      current_setting('server_version') AS server_version,
      current_setting('server_version_num')::integer AS server_version_number,
      pg_control_system.system_identifier::text AS system_identifier
    FROM pg_database, pg_control_system()
    WHERE datname = current_database()
  `;
  const identity = rows[0];
  const expectedMarker =
    mode === "persistent"
      ? LOCAL_ORDERS_PERSISTENT_MARKER
      : LOCAL_ORDERS_REHEARSAL_MARKER;
  if (
    !identity ||
    identity.database_name !==
      decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, "")) ||
    identity.database_user !== decodeURIComponent(parsedUrl.username) ||
    identity.database_marker !== expectedMarker ||
    !isPrivateAddress(identity.server_address) ||
    Math.trunc(identity.server_version_number / 10000) !== 18 ||
    (mode === "persistent" &&
      localOrdersDatabaseFingerprint({
        systemIdentifier: identity.system_identifier,
        databaseName: identity.database_name,
        databaseUser: identity.database_user,
        serverVersionNumber: identity.server_version_number,
      }) !== expectedSourceFingerprint)
  ) {
    return runnerError(
      "TARGET_REJECTED",
      "A identidade real não corresponde ao PostgreSQL local autorizado.",
    );
  }

  const ledger = await transaction<LedgerRow[]>`
    SELECT migration_id, btrim(checksum_sha256) AS checksum_sha256
    FROM collab_schema_migrations
    ORDER BY migration_id
  `;
  const allowed = new Map(
    migrations.map((migration) => [migration.id, migration.sha256]),
  );
  if (
    ledger.length < 4 ||
    ledger.length > 5 ||
    ledger.some(
      (row, index) =>
        row.migration_id !== EXPECTED_MIGRATIONS[index] ||
        row.checksum_sha256 !== allowed.get(row.migration_id),
    )
  ) {
    return runnerError(
      "LEDGER_DIVERGED",
      "O ledger local não corresponde ao baseline 0000–0003 ou ao estado 0000–0004.",
    );
  }
  return { identity, ledger };
}

async function prepare(options: LocalOrdersMigrationOptions) {
  const parsedUrl = assertLocalOrdersTarget(options);
  const projectRoot = options.projectRoot ?? process.cwd();
  const migrations = await loadMigrations(
    options.migrationsDirectory ?? path.resolve(projectRoot, "drizzle"),
  );
  const evidence = await verifyLocalOrdersBackupEvidence({
    evidencePath: options.backupEvidencePath,
    projectRoot,
    migrations,
    requirePassedRehearsal: options.mode === "persistent",
  });
  return { evidence, migrations, parsedUrl };
}

export async function planLocalOrdersMigration(
  options: LocalOrdersMigrationOptions,
): Promise<LocalOrdersMigrationPlan> {
  const { evidence, migrations, parsedUrl } = await prepare(options);
  const client = postgres(parsedUrl.toString(), {
    max: 1,
    prepare: false,
    connect_timeout: 10,
    idle_timeout: 5,
    onnotice: () => undefined,
  });
  try {
    return await client.begin(async (transaction) => {
      await transaction.unsafe("SET TRANSACTION READ ONLY");
      const { identity, ledger } = await readAndValidateState(
        transaction,
        parsedUrl,
        options.mode,
        migrations,
        evidence.sourceFingerprintSha256,
      );
      return {
        mode: options.mode,
        serverVersion: identity.server_version,
        ledger: ledger.map((row) => row.migration_id),
        pending: migrations
          .filter(
            (migration) =>
              !ledger.some((row) => row.migration_id === migration.id),
          )
          .map((migration) => migration.id),
      };
    });
  } finally {
    await client.end({ timeout: 5 }).catch(() => undefined);
  }
}

export async function runLocalOrdersMigration(
  options: LocalOrdersMigrationOptions,
): Promise<LocalOrdersMigrationReport> {
  const { evidence, migrations, parsedUrl } = await prepare(options);
  assertLocalOrdersApproval(options.mode, options.approval);
  const client = postgres(parsedUrl.toString(), {
    max: 1,
    prepare: false,
    connect_timeout: 10,
    idle_timeout: 5,
    onnotice: () => undefined,
  });
  try {
    return await client.begin(async (transaction) => {
      const { identity } = await readAndValidateState(
        transaction,
        parsedUrl,
        options.mode,
        migrations,
        evidence.sourceFingerprintSha256,
      );
      const report = await executeVerifiedMigrations(transaction, migrations, {
        raise: runnerError,
      });
      return {
        ...report,
        mode: options.mode,
        serverVersion: identity.server_version,
      };
    });
  } catch (error) {
    if (
      error instanceof LocalOrdersMigrationRunnerError ||
      error instanceof LocalOrdersMigrationGuardError
    ) {
      throw error;
    }
    return runnerError(
      "RUNNER_FAILED",
      "O runner local de pedidos falhou e reverteu a transação.",
      error,
    );
  } finally {
    await client.end({ timeout: 5 }).catch(() => undefined);
  }
}
