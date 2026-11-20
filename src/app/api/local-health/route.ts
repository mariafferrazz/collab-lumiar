import "server-only";

import { sql } from "drizzle-orm";

import { database } from "@/lib/server/database";

const LOCAL_APPLICATION = "collab-local-admin";
const LOCAL_DATABASE_MARKER = "COLLAB_LOCAL_DEVELOPMENT_DATABASE";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function unavailable() {
  return Response.json(
    { application: LOCAL_APPLICATION, status: "unavailable" },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}

export async function GET(request: Request) {
  const instanceId = process.env.COLLAB_LOCAL_SERVER_INSTANCE_ID;
  const startedAt = process.env.COLLAB_LOCAL_SERVER_STARTED_AT;
  const hostname = new URL(request.url).hostname;

  if (
    !instanceId ||
    !startedAt ||
    process.env.DATABASE_ENVIRONMENT !== "local" ||
    process.env.CATALOG_DATA_SOURCE !== "persisted-local" ||
    !LOCAL_HOSTS.has(hostname)
  ) {
    return new Response(null, { status: 404 });
  }

  try {
    const rows = await database.execute<{
      marker: string | null;
      versionNumber: number;
    }>(sql`
      select
        shobj_description(oid, 'pg_database') as marker,
        current_setting('server_version_num')::integer as "versionNumber"
      from pg_database
      where datname = current_database()
    `);
    const identity = rows[0];
    if (
      identity?.marker !== LOCAL_DATABASE_MARKER ||
      identity.versionNumber < 180_000 ||
      identity.versionNumber >= 190_000
    ) {
      return unavailable();
    }

    return Response.json(
      {
        application: LOCAL_APPLICATION,
        instanceId,
        pid: process.pid,
        startedAt,
        status: "ready",
      },
      {
        headers: {
          "cache-control": "no-store",
          "x-collab-local-instance": instanceId,
        },
      },
    );
  } catch {
    return unavailable();
  }
}
