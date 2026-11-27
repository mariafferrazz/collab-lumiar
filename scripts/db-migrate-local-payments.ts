import { readLocalAdminEnvironment } from "./lib/local-admin-environment";
import {
  LocalPaymentsMigrationGuardError,
  type LocalPaymentsMigrationMode,
} from "./lib/local-payments-migration-guard";
import {
  LocalPaymentsMigrationRunnerError,
  planLocalPaymentsMigration,
  runLocalPaymentsMigration,
} from "./lib/local-payments-migration-runner";

function readMode(): LocalPaymentsMigrationMode {
  const mode = process.env.COLLAB_LOCAL_PAYMENTS_MODE;
  if (mode !== "persistent" && mode !== "rehearsal") {
    throw new LocalPaymentsMigrationGuardError(
      "TARGET_REJECTED",
      "Modo local de pagamentos ausente ou inválido.",
    );
  }
  return mode;
}

async function main() {
  const mode = readMode();
  const databaseUrl =
    mode === "persistent"
      ? (await readLocalAdminEnvironment()).environment.DATABASE_URL
      : process.env.COLLAB_PAYMENTS_REHEARSAL_DATABASE_URL;
  const options = {
    mode,
    databaseUrl,
    environment: process.env.DATABASE_ENVIRONMENT,
    target: process.env.MIGRATION_TARGET,
    backupEvidencePath: process.env.COLLAB_LOCAL_PAYMENTS_BACKUP_EVIDENCE_PATH,
    approval: process.env.COLLAB_LOCAL_PAYMENTS_APPROVAL,
  };
  if (process.argv.includes("--plan")) {
    const plan = await planLocalPaymentsMigration(options);
    console.log(
      `[db:local-payments:plan] PostgreSQL ${plan.serverVersion}; ledger: ${plan.ledger.join(", ")}; pendentes: ${plan.pending.join(", ") || "nenhuma"}.`,
    );
    return;
  }
  const report = await runLocalPaymentsMigration(options);
  console.log(
    `[db:local-payments:migrate] PostgreSQL ${report.serverVersion}; ` +
      `aplicadas: ${report.applied.join(", ") || "nenhuma"}; ` +
      `já registradas: ${report.skipped.join(", ") || "nenhuma"}.`,
  );
}

main().catch((error) => {
  console.error(
    error instanceof LocalPaymentsMigrationRunnerError ||
      error instanceof LocalPaymentsMigrationGuardError
      ? `[db:local-payments] ${error.message}`
      : "[db:local-payments] Falha segura; detalhes suprimidos.",
  );
  process.exitCode = 1;
});
