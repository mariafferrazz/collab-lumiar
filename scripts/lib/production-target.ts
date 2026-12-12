import "server-only";

import { sql } from "drizzle-orm";
import type { AdminDatabase } from "@/lib/admin/catalog-repository";
import { normalizeAuthOrigin } from "@/lib/auth/auth-url";
import {
  railwayCatalogTarget,
  verifyRailwayCatalogDatabase,
} from "@/lib/server/railway-catalog-database";

import { PRODUCTION } from "./production-identifiers";

export { PRODUCTION } from "./production-identifiers";

export function productionTarget(
  environment: Record<string, string | undefined>,
) {
  if (
    environment.RAILWAY_PROJECT_ID !== PRODUCTION.projectId ||
    environment.RAILWAY_ENVIRONMENT_ID !== PRODUCTION.environmentId ||
    environment.RAILWAY_ENVIRONMENT_NAME !== "production" ||
    environment.CATALOG_DATA_SOURCE !== "persisted-railway" ||
    environment.COLLAB_RAILWAY_DATABASE_MARKER !== PRODUCTION.marker ||
    environment.AUTH_PUBLIC_SIGNUP_ENABLED !== "false" ||
    environment.MERCADO_PAGO_CHECKOUT_ENABLED !== "false"
  ) {
    throw new Error("Ambiente de produção ou bloqueios da Web divergentes.");
  }
  const target = railwayCatalogTarget(
    environment.DATABASE_URL ?? "",
    PRODUCTION.marker,
  );
  const address = new URL(target.dsn);
  if (
    address.hostname !== PRODUCTION.host ||
    address.port !== PRODUCTION.port ||
    target.databaseName !== PRODUCTION.database ||
    target.user !== PRODUCTION.role ||
    !["require", "verify-full"].includes(
      address.searchParams.get("sslmode") ?? "",
    ) ||
    normalizeAuthOrigin(environment.BETTER_AUTH_URL ?? "", {
      allowLocalHttp: false,
    }) !== PRODUCTION.origin
  ) {
    throw new Error("Destino privado, papel, TLS ou origem HTTPS divergentes.");
  }
  return target;
}

export async function verifyProductionDatabase(
  database: Pick<AdminDatabase, "execute">,
  target: ReturnType<typeof productionTarget>,
) {
  await verifyRailwayCatalogDatabase(database, target);
  const [connection] = await database.execute<{
    ssl: boolean;
    ddl: boolean;
    ledgerWrite: boolean;
  }>(sql`
    SELECT (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS ssl,
      has_schema_privilege(current_user, 'public', 'CREATE') AS ddl,
      has_table_privilege(current_user, 'public.collab_schema_migrations', 'INSERT,UPDATE,DELETE,TRUNCATE') AS "ledgerWrite"
  `);
  if (connection?.ssl !== true || connection.ddl || connection.ledgerWrite) {
    throw new Error(
      "TLS e permissões do papel da aplicação precisam ser conferidos.",
    );
  }
}
