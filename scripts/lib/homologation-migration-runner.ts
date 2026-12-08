import { createHash } from "node:crypto";
import path from "node:path";
import postgres, { type TransactionSql } from "postgres";

import {
  RAILWAY_HOMOLOGATION_ENVIRONMENT,
  RAILWAY_HOMOLOGATION_MARKER,
} from "../../src/lib/catalog/source-config";
import { railwayCatalogTarget } from "../../src/lib/server/railway-catalog-database";
import {
  DevelopmentMigrationGuardError,
  migrationManifestSha256,
  verifyBackupEvidence,
} from "./development-migration-guard";
import {
  executeVerifiedMigrations,
  readMigrationLedger,
  tryAcquireMigrationLock,
  type VerifiedMigration,
} from "./migration-executor";
import { loadVerifiedMigrations } from "./migration-manifest.mjs";

const POSTGRES_MAJOR = 18;
const RAILWAY_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const SHA256 = /^[a-f0-9]{64}$/u;

interface HomologationMigrationOptions {
  mode: "dry-run" | "apply";
  databaseUrl?: string;
  projectId?: string;
  environmentId?: string;
  environmentName?: string;
  target?: string;
  marker?: string;
  expectedFingerprint?: string;
  backupEvidencePath?: string;
  approval?: string;
}

export class HomologationMigrationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HomologationMigrationError";
  }
}

function abort(code: string, message: string): never {
  throw new HomologationMigrationError(code, message);
}

function sha256(parts: string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

async function readLedgerPrefix(
  transaction: TransactionSql,
  migrations: VerifiedMigration[],
) {
  const [schema] = await transaction<
    {
      public_exists: boolean;
      ledger_kind: string | null;
    }[]
  >`
    SELECT to_regnamespace('public') IS NOT NULL AS public_exists,
      (SELECT relkind FROM pg_class
       WHERE oid = to_regclass('public.collab_schema_migrations')) AS ledger_kind
  `;
  if (
    !schema?.public_exists ||
    (schema.ledger_kind && schema.ledger_kind !== "r")
  ) {
    abort("LEDGER_DIVERGED", "Schema public ou tabela do ledger inválida.");
  }

  const rows = schema.ledger_kind ? await readMigrationLedger(transaction) : [];
  if (!rows.length) {
    const [state] = await transaction<{ populated: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM pg_class
        WHERE relnamespace = 'public'::regnamespace
          AND relkind IN ('r', 'p', 'v', 'm', 'S', 'f', 'c')
          AND relname <> 'collab_schema_migrations'
        UNION ALL
        SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        UNION ALL
        SELECT 1 FROM pg_type WHERE typnamespace = 'public'::regnamespace
          AND typrelid = 0 AND typelem = 0
      ) AS populated
    `;
    if (state?.populated) {
      abort(
        "LEDGER_DIVERGED",
        "O schema tem objetos sem histórico de migração no ledger.",
      );
    }
  }

  for (const [index, row] of rows.entries()) {
    const expected = migrations[index];
    if (row.migration_id !== expected?.id) {
      abort(
        "LEDGER_DIVERGED",
        "O ledger não é um prefixo contínuo do manifesto aprovado.",
      );
    }
    if (row.checksum_sha256 !== expected.sha256) {
      abort(
        "CHECKSUM_MISMATCH",
        `Checksum divergente no ledger: ${expected.id}.`,
      );
    }
  }

  return {
    skipped: rows.map(({ migration_id }) => migration_id),
    pending: migrations.slice(rows.length),
  };
}

export async function runHomologationMigrations(
  options: HomologationMigrationOptions,
) {
  if (options.mode !== "dry-run" && options.mode !== "apply") {
    abort("INVALID_ARGUMENTS", "O modo de execução precisa ser explícito.");
  }
  const { projectId, environmentId, marker, expectedFingerprint } = options;
  if (
    options.environmentName !== RAILWAY_HOMOLOGATION_ENVIRONMENT ||
    options.target !== "railway-homologation" ||
    !projectId ||
    !RAILWAY_ID.test(projectId) ||
    !environmentId ||
    !RAILWAY_ID.test(environmentId) ||
    !marker ||
    !RAILWAY_HOMOLOGATION_MARKER.test(marker)
  ) {
    abort(
      "TARGET_REJECTED",
      "Somente o ambiente Railway homologacao com identificação própria é aceito.",
    );
  }
  if (
    (expectedFingerprint !== undefined && !SHA256.test(expectedFingerprint)) ||
    (options.mode === "apply" && !expectedFingerprint)
  ) {
    abort(
      "TARGET_REJECTED",
      "Informe o fingerprint do preflight aprovado para a aplicação.",
    );
  }

  let target: ReturnType<typeof railwayCatalogTarget>;
  try {
    target = railwayCatalogTarget(options.databaseUrl ?? "", marker);
  } catch {
    abort(
      "TARGET_REJECTED",
      "A URL do operador precisa usar o PostgreSQL privado da Railway.",
    );
  }

  let migrations: VerifiedMigration[];
  try {
    migrations = await loadVerifiedMigrations(path.resolve("drizzle"));
  } catch {
    abort(
      "MANIFEST_INVALID",
      "Manifesto de homologação inválido; nenhuma conexão foi aberta.",
    );
  }
  if (migrations.some(({ id }, index) => Number(id.slice(0, 4)) !== index)) {
    abort(
      "MANIFEST_INVALID",
      "O manifesto contém lacuna na sequência de migrações.",
    );
  }

  const manifestSha256 = migrationManifestSha256(migrations);
  const targetUrl = new URL(target.dsn);
  const client = postgres(target.dsn, {
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => undefined,
  });

  try {
    return await client.begin(async (transaction) => {
      if (options.mode === "dry-run")
        await transaction`SET TRANSACTION READ ONLY`;
      await transaction`SET LOCAL search_path TO public, pg_temp`;
      if (!(await tryAcquireMigrationLock(transaction))) {
        abort(
          "MIGRATION_LOCK_BUSY",
          "Outro processo já detém o lock das migrações.",
        );
      }

      const [identity] = await transaction<
        {
          database_name: string;
          database_user: string;
          marker: string | null;
          server_version_number: number;
          system_identifier: string;
          writable: boolean;
        }[]
      >`
        SELECT current_database() AS database_name, current_user AS database_user,
          shobj_description(d.oid, 'pg_database') AS marker,
          current_setting('server_version_num')::integer AS server_version_number,
          control.system_identifier::text AS system_identifier,
          NOT pg_is_in_recovery() AND inet_server_addr() IS NOT NULL
            AND current_setting('default_transaction_read_only') = 'off' AS writable
        FROM pg_database d CROSS JOIN pg_control_system() control
        WHERE d.datname = current_database()
      `;
      if (
        identity?.database_name !== target.databaseName ||
        identity.database_user !== target.user ||
        identity.marker !== marker ||
        Math.trunc(identity.server_version_number / 10_000) !==
          POSTGRES_MAJOR ||
        !identity.system_identifier ||
        !identity.writable
      ) {
        abort(
          "TARGET_REJECTED",
          "A identidade observada não corresponde ao PostgreSQL 18 de homologação.",
        );
      }

      const fingerprint = sha256([
        projectId.toLowerCase(),
        environmentId.toLowerCase(),
        RAILWAY_HOMOLOGATION_ENVIRONMENT,
        targetUrl.hostname,
        targetUrl.port,
        identity.system_identifier,
        identity.database_name,
        identity.database_user,
        marker,
        String(identity.server_version_number),
      ]);
      if (expectedFingerprint && expectedFingerprint !== fingerprint) {
        abort(
          "TARGET_REJECTED",
          "O fingerprint observado diverge do preflight aprovado.",
        );
      }

      const { skipped, pending } = await readLedgerPrefix(
        transaction,
        migrations,
      );
      const report = {
        fingerprint,
        manifestSha256,
        skipped,
        pending: pending.map(({ id }) => id),
        applied: [] as string[],
      };
      if (!pending.length) return report;
      if (options.mode === "dry-run" && !options.backupEvidencePath)
        return report;

      const evidence = await verifyBackupEvidence({
        evidencePath: options.backupEvidencePath,
        projectRoot: process.cwd(),
        expectedFingerprint: fingerprint,
        expectedManifestSha256: manifestSha256,
        expectedScope: {
          project: projectId.toLowerCase(),
          environment: RAILWAY_HOMOLOGATION_ENVIRONMENT,
        },
      });
      const approval = `APPLY_COLLAB_HOMOLOGACAO:${sha256([
        fingerprint,
        manifestSha256,
        migrationManifestSha256(pending),
        evidence.backupSha256,
      ])}`;

      if (options.mode === "dry-run") return { ...report, approval };
      if (options.approval !== approval) {
        abort(
          "AUTHORIZATION_REJECTED",
          "A aprovação precisa corresponder ao banco, backup, manifesto e pendências atuais.",
        );
      }

      // O executor adquire o mesmo lock novamente na transação já bloqueada.
      const applied = await executeVerifiedMigrations(transaction, migrations, {
        raise: abort,
      });
      return { ...report, ...applied };
    });
  } catch (error) {
    if (
      error instanceof HomologationMigrationError ||
      error instanceof DevelopmentMigrationGuardError
    )
      throw error;
    abort(
      "RUNNER_FAILED",
      "A execução falhou. Confira o ledger em um novo dry-run antes de repetir.",
    );
  } finally {
    await client.end({ timeout: 5 }).catch(() => undefined);
  }
}
