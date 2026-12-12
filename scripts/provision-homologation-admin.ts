import { getRequiredServerEnvironmentVariable } from "@/lib/server/env";
import {
  HomologationAdminError,
  provisionHomologationAdmin,
} from "./lib/homologation-admin";
import { readRailwayAdminInput } from "./lib/railway-admin-prompt";

async function main() {
  if (process.argv.slice(2).join(" ") !== "--apply") {
    throw new HomologationAdminError(
      "Use npm run homologacao:admin:create -- --apply.",
    );
  }
  await provisionHomologationAdmin(
    {
      projectId: process.env.RAILWAY_PROJECT_ID,
      environmentId: process.env.RAILWAY_ENVIRONMENT_ID,
      environmentName: process.env.RAILWAY_ENVIRONMENT_NAME,
      databaseUrl: getRequiredServerEnvironmentVariable("DATABASE_URL"),
      marker: getRequiredServerEnvironmentVariable(
        "COLLAB_RAILWAY_DATABASE_MARKER",
      ),
      authOrigin: getRequiredServerEnvironmentVariable("BETTER_AUTH_URL"),
      authSecret: getRequiredServerEnvironmentVariable("BETTER_AUTH_SECRET"),
      approvedEmail: getRequiredServerEnvironmentVariable(
        "COLLAB_HOMOLOGATION_ADMIN_APPROVED_EMAIL",
      ),
    },
    () => readRailwayAdminInput("homologação"),
  );
  console.log(
    "[homologacao-admin] Conta ADMIN criada. Nenhuma sessão iniciada.",
  );
}

main().catch((error) => {
  console.error(
    "[homologacao-admin]",
    error instanceof HomologationAdminError
      ? error.message
      : "Provisionamento interrompido. Confira as variáveis e permissões de homologação.",
  );
  process.exitCode = 1;
});
