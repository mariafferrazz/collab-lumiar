import { getRequiredServerEnvironmentVariable } from "@/lib/server/env";
import {
  provisionFirstRailwayAdmin,
  RailwayAdminError,
} from "./lib/first-railway-admin";
import { productionAdminSocket } from "./lib/production-admin-socket";
import { PRODUCTION, productionTarget } from "./lib/production-target";
import { readRailwayAdminInput } from "./lib/railway-admin-prompt";

async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== "--apply") {
    throw new RailwayAdminError(
      "Use npm run production:admin:create -- --apply após a autorização individual.",
    );
  }
  const target = productionTarget(process.env);
  const approvedEmail = process.env.COLLAB_PRODUCTION_ADMIN_APPROVED_EMAIL;
  if (!approvedEmail)
    throw new RailwayAdminError(
      "Falta o e-mail autorizado para o primeiro ADMIN de produção.",
    );
  await provisionFirstRailwayAdmin(
    {
      projectId: PRODUCTION.projectId,
      environmentId: PRODUCTION.environmentId,
      environmentName: "production",
      marker: PRODUCTION.marker,
      databaseUrl: target.dsn,
      authOrigin: PRODUCTION.origin,
      authSecret: getRequiredServerEnvironmentVariable("BETTER_AUTH_SECRET"),
      approvedEmail: approvedEmail,
    },
    () => readRailwayAdminInput("produção"),
    PRODUCTION,
    "produção",
    productionAdminSocket(process.env.COLLAB_PRODUCTION_ADMIN_SSH_PORT),
  );
  console.log("Primeiro ADMIN de produção criado. Nenhuma sessão iniciada.");
}

main().catch((error) => {
  console.error(
    error instanceof RailwayAdminError
      ? error.message
      : "Provisionamento de produção interrompido. Confira alvo, permissões e credenciais protegidas.",
  );
  process.exitCode = 1;
});
