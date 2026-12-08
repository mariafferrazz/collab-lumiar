import "server-only";

import { sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import migrationManifest from "../../../drizzle/manifest.json";

export function railwayCatalogTarget(dsn: string, marker: string) {
  try {
    const url = new URL(dsn);
    const databaseName = decodeURIComponent(url.pathname.slice(1));
    const user = decodeURIComponent(url.username);
    const options = [...url.searchParams];
    if (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.railway\.internal$/u.test(
        url.hostname,
      ) &&
      /^[A-Za-z0-9_.-]+$/u.test(databaseName) &&
      /^[A-Za-z0-9_.-]+$/u.test(user) &&
      decodeURIComponent(url.password) &&
      !url.hash &&
      options.length <= 1 &&
      options.every(
        ([key, value]) =>
          key === "sslmode" && ["require", "verify-full"].includes(value),
      ) &&
      /^COLLAB_RAILWAY_[A-Z0-9_]{3,64}$/u.test(marker)
    ) {
      url.port ||= "5432";
      return { dsn: url.toString(), databaseName, user, marker };
    }
  } catch {
    // A configuração pode conter credenciais. Nunca inclua a causa no erro.
  }
  throw new Error(
    "Destino privado ou marcador do PostgreSQL Railway inválido.",
  );
}

export async function verifyRailwayCatalogDatabase(
  database: Pick<PostgresJsDatabase, "execute">,
  target: ReturnType<typeof railwayCatalogTarget>,
) {
  try {
    const [observed] = await database.execute<{
      name: string;
      user: string;
      marker: string | null;
      version: number;
      writable: boolean;
      stockReady: boolean;
      ledgerReady: boolean;
    }>(sql`
      SELECT current_database() AS name, current_user AS "user",
        shobj_description(oid, 'pg_database') AS marker,
        current_setting('server_version_num')::integer AS version,
        NOT pg_is_in_recovery() AND current_setting('transaction_read_only') = 'off' AS writable,
        to_regclass('public.stock_balances') IS NOT NULL AND EXISTS (
          SELECT 1 FROM pg_trigger
          WHERE tgrelid = to_regclass('public.stock_reservations')
            AND tgname = 'stock_reservations_log_stock' AND tgenabled IN ('O', 'A')
        ) AS "stockReady",
        to_regclass('public.collab_schema_migrations') IS NOT NULL AS "ledgerReady"
      FROM pg_database WHERE datname = current_database()
    `);

    if (
      observed?.name === target.databaseName &&
      observed.user === target.user &&
      observed.marker === target.marker &&
      observed.version >= 180_000 &&
      observed.version < 190_000 &&
      observed.writable &&
      observed.stockReady &&
      observed.ledgerReady
    ) {
      const rows = await database.execute<{ id: string; checksum: string }>(sql`
        SELECT migration_id AS id, btrim(checksum_sha256) AS checksum
        FROM public.collab_schema_migrations
      `);
      const ledger = new Map(rows.map(({ id, checksum }) => [id, checksum]));
      if (
        rows.length === migrationManifest.migrations.length &&
        migrationManifest.migrations.every(
          ({ id, sha256 }) => ledger.get(id) === sha256,
        )
      ) {
        return;
      }
    }
  } catch {
    throw new Error(
      "Não foi possível verificar o PostgreSQL privado da COLLAB.",
    );
  }
  throw new Error(
    "O PostgreSQL Railway não tem a identidade ou o schema aprovados.",
  );
}
