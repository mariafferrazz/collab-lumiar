import { readLocalAdminEnvironment } from "./lib/local-admin-environment";
import {
  LocalFiscalMigrationGuardError,
  type LocalFiscalMigrationMode,
} from "./lib/local-fiscal-migration-guard";
import {
  LocalFiscalMigrationRunnerError,
  planLocalFiscalMigration,
  runLocalFiscalMigration,
} from "./lib/local-fiscal-migration-runner";

function readMode(): LocalFiscalMigrationMode {
  const mode = process.env.COLLAB_LOCAL_FISCAL_MODE;
  if (mode !== "persistent" && mode !== "rehearsal") {
    throw new LocalFiscalMigrationGuardError(
      "TARGET_REJECTED",
      "Modo local de fiscal ausente ou inválido.",
    );
  }
  return mode;
}

async function main() {
  const mode = readMode();
  const databaseUrl =
    mode === "persistent"
      ? (await readLocalAdminEnvironment()).environment.DATABASE_URL
      : process.env.COLLAB_FISCAL_REHEARSAL_DATABASE_URL;
  const options = {
    mode,
    databaseUrl,
    environment: process.env.DATABASE_ENVIRONMENT,
    target: process.env.MIGRATION_TARGET,
    backupEvidencePath: process.env.COLLAB_LOCAL_FISCAL_BACKUP_EVIDENCE_PATH,
    approval: process.env.COLLAB_LOCAL_FISCAL_APPROVAL,
  };
  if (process.argv.includes("--plan")) {
    const plan = await planLocalFiscalMigration(options);
    console.log(
      `[db:local-fiscal:plan] PostgreSQL ${plan.serverVersion}; ledger: ${plan.ledger.join(", ")}; pendentes: ${plan.pending.join(", ") || "nenhuma"}.`,
    );
    return;
  }
  const report = await runLocalFiscalMigration(options);
  console.log(
    `[db:local-fiscal:migrate] PostgreSQL ${report.serverVersion}; ` +
      `aplicadas: ${report.applied.join(", ") || "nenhuma"}; ` +
      `já registradas: ${report.skipped.join(", ") || "nenhuma"}.`,
  );
}

main().catch((error) => {
  console.error(
    error instanceof LocalFiscalMigrationRunnerError ||
      error instanceof LocalFiscalMigrationGuardError
      ? `[db:local-fiscal] ${error.message}`
      : "[db:local-fiscal] Falha segura; detalhes suprimidos.",
  );
  process.exitCode = 1;
});
