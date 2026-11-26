import { readLocalAdminEnvironment } from "./lib/local-admin-environment";
import {
  LocalMediaMigrationGuardError,
  type LocalMediaMigrationMode,
} from "./lib/local-media-migration-guard";
import {
  LocalMediaMigrationRunnerError,
  planLocalMediaMigration,
  runLocalMediaMigration,
} from "./lib/local-media-migration-runner";

function readMode(): LocalMediaMigrationMode {
  const mode = process.env.COLLAB_LOCAL_MEDIA_MODE;
  if (mode !== "persistent" && mode !== "rehearsal") {
    throw new LocalMediaMigrationGuardError(
      "TARGET_REJECTED",
      "Modo local de mídia ausente ou inválido.",
    );
  }
  return mode;
}

async function main() {
  const mode = readMode();
  const databaseUrl =
    mode === "persistent"
      ? (await readLocalAdminEnvironment()).environment.DATABASE_URL
      : process.env.COLLAB_REHEARSAL_DATABASE_URL;
  const options = {
    mode,
    databaseUrl,
    environment: process.env.DATABASE_ENVIRONMENT,
    target: process.env.MIGRATION_TARGET,
    backupEvidencePath: process.env.COLLAB_LOCAL_MEDIA_BACKUP_EVIDENCE_PATH,
    approval: process.env.COLLAB_LOCAL_MEDIA_APPROVAL,
  };
  if (process.argv.includes("--plan")) {
    const plan = await planLocalMediaMigration(options);
    console.log(
      `[db:local-media:plan] PostgreSQL ${plan.serverVersion}; ledger: ${plan.ledger.join(", ")}; pendentes: ${plan.pending.join(", ") || "nenhuma"}.`,
    );
    return;
  }
  const report = await runLocalMediaMigration(options);
  console.log(
    `[db:local-media:migrate] PostgreSQL ${report.serverVersion}; ` +
      `aplicadas: ${report.applied.join(", ") || "nenhuma"}; ` +
      `já registradas: ${report.skipped.join(", ") || "nenhuma"}.`,
  );
}

main().catch((error) => {
  console.error(
    error instanceof LocalMediaMigrationRunnerError ||
      error instanceof LocalMediaMigrationGuardError
      ? `[db:local-media] ${error.message}`
      : "[db:local-media] Falha segura; detalhes suprimidos.",
  );
  process.exitCode = 1;
});
