import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "@/db/schema";
import { getRequiredServerEnvironmentVariable } from "@/lib/server/env";
import {
  railwayCatalogTarget,
  verifyRailwayCatalogDatabase,
} from "@/lib/server/railway-catalog-database";

const databaseUrl = getRequiredServerEnvironmentVariable("DATABASE_URL");
const railwayTarget =
  process.env.CATALOG_DATA_SOURCE?.trim() === "persisted-railway"
    ? railwayCatalogTarget(
        databaseUrl,
        getRequiredServerEnvironmentVariable("COLLAB_RAILWAY_DATABASE_MARKER"),
      )
    : undefined;

function createPostgresClient() {
  return postgres(railwayTarget?.dsn ?? databaseUrl, {
    max: 5,
    connect_timeout: 10,
    idle_timeout: 20,
    prepare: false,
  });
}

const globalForDatabase = globalThis as typeof globalThis & {
  collabPostgresClient?: ReturnType<typeof createPostgresClient>;
};

const postgresClient =
  (!railwayTarget && globalForDatabase.collabPostgresClient) ||
  createPostgresClient();

if (!railwayTarget && process.env.NODE_ENV !== "production") {
  globalForDatabase.collabPostgresClient = postgresClient;
}

export const database = drizzle({ client: postgresClient, schema });

let railwayValidation: Promise<void> | undefined;

export async function assertConfiguredRailwayDatabase() {
  if (!railwayTarget) return;
  railwayValidation ??= verifyRailwayCatalogDatabase(
    database,
    railwayTarget,
  ).catch((error: unknown) => {
    railwayValidation = undefined;
    throw error;
  });
  await railwayValidation;
}
