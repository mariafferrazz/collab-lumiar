import { readLocalAdminEnvironment } from "./lib/local-admin-environment";
import {
  LocalOrdersMigrationGuardError,
  type LocalOrdersMigrationMode,
} from "./lib/local-orders-migration-guard";
import {
  LocalOrdersMigrationRunnerError,
  planLocalOrdersMigration,
  runLocalOrdersMigration,
} from "./lib/local-orders-migration-runner";

function readMode(): LocalOrdersMigrationMode {
  const mode = process.env.COLLAB_LOCAL_ORDERS_MODE;
  if (mode !== "persistent" && mode !== "rehearsal") {
    throw new LocalOrdersMigrationGuardError(
      "TARGET_REJECTED",
      "Modo local de pedidos ausente ou inválido.",
    );
  }
  return mode;
}

async function main() {
  const mode = readMode();
  const databaseUrl =
    mode === "persistent"
      ? (await readLocalAdminEnvironment()).environment.DATABASE_URL
      : process.env.COLLAB_ORDERS_REHEARSAL_DATABASE_URL;
  const options = {
    mode,
    databaseUrl,
    environment: process.env.DATABASE_ENVIRONMENT,
    target: process.env.MIGRATION_TARGET,
    backupEvidencePath: process.env.COLLAB_LOCAL_ORDERS_BACKUP_EVIDENCE_PATH,
    approval: process.env.COLLAB_LOCAL_ORDERS_APPROVAL,
  };
  if (process.argv.includes("--plan")) {
    const plan = await planLocalOrdersMigration(options);
    console.log(
      `[db:local-orders:plan] PostgreSQL ${plan.serverVersion}; ledger: ${plan.ledger.join(", ")}; pendentes: ${plan.pending.join(", ") || "nenhuma"}.`,
    );
    return;
  }
  const report = await runLocalOrdersMigration(options);
  console.log(
    `[db:local-orders:migrate] PostgreSQL ${report.serverVersion}; ` +
      `aplicadas: ${report.applied.join(", ") || "nenhuma"}; ` +
      `já registradas: ${report.skipped.join(", ") || "nenhuma"}.`,
  );
}

main().catch((error) => {
  console.error(
    error instanceof LocalOrdersMigrationRunnerError ||
      error instanceof LocalOrdersMigrationGuardError
      ? `[db:local-orders] ${error.message}`
      : "[db:local-orders] Falha segura; detalhes suprimidos.",
  );
  process.exitCode = 1;
});
