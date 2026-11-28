import { readLocalAdminEnvironment } from "./lib/local-admin-environment";
import {
  LocalFinancialOperationsMigrationGuardError,
  type LocalFinancialOperationsMigrationMode,
} from "./lib/local-financial-operations-migration-guard";
import {
  LocalFinancialOperationsMigrationRunnerError,
  planLocalFinancialOperationsMigration,
  runLocalFinancialOperationsMigration,
} from "./lib/local-financial-operations-migration-runner";

function readMode(): LocalFinancialOperationsMigrationMode {
  const mode = process.env.COLLAB_LOCAL_FINANCIAL_OPERATIONS_MODE;
  if (mode !== "persistent" && mode !== "rehearsal") {
    throw new LocalFinancialOperationsMigrationGuardError(
      "TARGET_REJECTED",
      "Modo local de operações financeiras ausente ou inválido.",
    );
  }
  return mode;
}

async function main() {
  const mode = readMode();
  const databaseUrl =
    mode === "persistent"
      ? (await readLocalAdminEnvironment()).environment.DATABASE_URL
      : process.env.COLLAB_FINANCIAL_OPERATIONS_REHEARSAL_DATABASE_URL;
  const options = {
    mode,
    databaseUrl,
    environment: process.env.DATABASE_ENVIRONMENT,
    target: process.env.MIGRATION_TARGET,
    backupEvidencePath:
      process.env.COLLAB_LOCAL_FINANCIAL_OPERATIONS_BACKUP_EVIDENCE_PATH,
    approval: process.env.COLLAB_LOCAL_FINANCIAL_OPERATIONS_APPROVAL,
  };
  if (process.argv.includes("--plan")) {
    const plan = await planLocalFinancialOperationsMigration(options);
    console.log(
      `[db:local-financial-operations:plan] PostgreSQL ${plan.serverVersion}; ledger: ${plan.ledger.join(", ")}; pendentes: ${plan.pending.join(", ") || "nenhuma"}.`,
    );
    return;
  }
  const report = await runLocalFinancialOperationsMigration(options);
  console.log(
    `[db:local-financial-operations:migrate] PostgreSQL ${report.serverVersion}; ` +
      `aplicadas: ${report.applied.join(", ") || "nenhuma"}; ` +
      `já registradas: ${report.skipped.join(", ") || "nenhuma"}.`,
  );
}

main().catch((error) => {
  console.error(
    error instanceof LocalFinancialOperationsMigrationRunnerError ||
      error instanceof LocalFinancialOperationsMigrationGuardError
      ? `[db:local-financial-operations] ${error.message}`
      : "[db:local-financial-operations] Falha segura; detalhes suprimidos.",
  );
  process.exitCode = 1;
});
