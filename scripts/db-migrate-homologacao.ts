import { DevelopmentMigrationGuardError } from "./lib/development-migration-guard";
import {
  HomologationMigrationError,
  runHomologationMigrations,
} from "./lib/homologation-migration-runner";

async function main() {
  const [argument, ...rest] = process.argv.slice(2);
  if (
    rest.length ||
    (argument !== undefined &&
      argument !== "--dry-run" &&
      argument !== "--apply")
  ) {
    throw new HomologationMigrationError(
      "INVALID_ARGUMENTS",
      "Use npm run db:migrate:homologacao -- --dry-run ou --apply.",
    );
  }
  const mode = argument === "--apply" ? "apply" : "dry-run";
  const result = await runHomologationMigrations({
    mode,
    databaseUrl: process.env.COLLAB_HOMOLOGATION_DATABASE_URL,
    projectId: process.env.RAILWAY_PROJECT_ID,
    environmentId: process.env.RAILWAY_ENVIRONMENT_ID,
    environmentName: process.env.RAILWAY_ENVIRONMENT_NAME,
    target: process.env.MIGRATION_TARGET,
    marker: process.env.COLLAB_RAILWAY_DATABASE_MARKER,
    expectedFingerprint:
      process.env.COLLAB_HOMOLOGATION_DB_FINGERPRINT || undefined,
    backupEvidencePath:
      process.env.COLLAB_HOMOLOGATION_BACKUP_EVIDENCE_PATH || undefined,
    approval: process.env.COLLAB_HOMOLOGATION_MIGRATION_APPROVAL,
  });

  console.log(
    `[db:migrate:homologacao] ${mode}; fingerprint SHA-256 ${result.fingerprint}.`,
  );
  console.log(
    `[db:migrate:homologacao] Manifesto SHA-256 ${result.manifestSha256}.`,
  );
  console.log(
    `[db:migrate:homologacao] ${result.skipped.length} já registrada(s); ${result.applied.length} aplicada(s).`,
  );
  console.log(
    `[db:migrate:homologacao] Pendentes: ${result.pending.join(", ") || "nenhuma"}.`,
  );
  if ("approval" in result) {
    console.log(
      `[db:migrate:homologacao] Confirmação para a janela aprovada: ${result.approval}`,
    );
  }
}

main().catch((error) => {
  console.error(
    "[db:migrate:homologacao]",
    error instanceof HomologationMigrationError ||
      error instanceof DevelopmentMigrationGuardError
      ? `${error.code}: ${error.message}`
      : "Falha segura; detalhes da conexão suprimidos.",
  );
  process.exitCode = 1;
});
