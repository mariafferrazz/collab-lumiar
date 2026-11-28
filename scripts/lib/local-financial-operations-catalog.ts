import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";

import type { Sql, TransactionSql } from "postgres";

export interface LocalFinancialOperationsCatalog {
  formatVersion: 1;
  ledger: { migrationId: string; checksumSha256: string }[];
  objects: {
    type: string;
    schema: string;
    name: string;
    definition: string;
  }[];
  rowCounts: { table: string; total: number; contentChecksum: string }[];
}

type DatabaseClient = Sql | TransactionSql;

function normalizeCatalogDefinition(definition: string): string {
  // pg_dump/pg_restore can move the same implicit text-array coercion from the
  // array to each varchar element. Normalize only that redundant rendering so
  // equivalent CHECK constraints retain the same structural fingerprint.
  return definition
    .replaceAll("::character varying::text", "::character varying")
    .replaceAll("]::text[]", "]")
    .replace(/\s+/g, " ")
    .trim();
}

export async function readLocalFinancialOperationsCatalog(
  database: DatabaseClient,
): Promise<LocalFinancialOperationsCatalog> {
  const ledger = await database<
    { migration_id: string; checksum_sha256: string }[]
  >`
    SELECT migration_id, btrim(checksum_sha256) AS checksum_sha256
    FROM collab_schema_migrations
    ORDER BY migration_id
  `;
  const objects = await database<
    { type: string; schema: string; name: string; definition: string }[]
  >`
    SELECT type, schema, name, definition
    FROM (
      SELECT
        'relation'::text AS type,
        namespace.nspname::text AS schema,
        relation.relname::text AS name,
        relation.relkind::text AS definition
      FROM pg_class relation
      INNER JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND relation.relkind IN ('r', 'p', 'S', 'v', 'm')
      UNION ALL
      SELECT
        'column', columns.table_schema, columns.table_name || '.' || columns.column_name,
        concat_ws('|', columns.data_type, columns.udt_name, columns.is_nullable,
          coalesce(columns.column_default, ''))
      FROM information_schema.columns columns
      WHERE columns.table_schema = 'public'
      UNION ALL
      SELECT
        'constraint', namespace.nspname, constraint_record.conname,
        pg_get_constraintdef(constraint_record.oid, true)
      FROM pg_constraint constraint_record
      INNER JOIN pg_namespace namespace ON namespace.oid = constraint_record.connamespace
      WHERE namespace.nspname = 'public'
      UNION ALL
      SELECT
        'index', schemaname, indexname, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
      UNION ALL
      SELECT
        'function', namespace.nspname, procedure.proname,
        pg_get_functiondef(procedure.oid)
      FROM pg_proc procedure
      INNER JOIN pg_namespace namespace ON namespace.oid = procedure.pronamespace
      WHERE namespace.nspname = 'public'
      UNION ALL
      SELECT
        'trigger', namespace.nspname, trigger.tgname,
        pg_get_triggerdef(trigger.oid, true)
      FROM pg_trigger trigger
      INNER JOIN pg_class relation ON relation.oid = trigger.tgrelid
      INNER JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public' AND NOT trigger.tgisinternal
      UNION ALL
      SELECT
        'enum', namespace.nspname, type_record.typname || '.' || enum_record.enumsortorder,
        enum_record.enumlabel
      FROM pg_enum enum_record
      INNER JOIN pg_type type_record ON type_record.oid = enum_record.enumtypid
      INNER JOIN pg_namespace namespace ON namespace.oid = type_record.typnamespace
      WHERE namespace.nspname = 'public'
    ) inventory
    ORDER BY type, schema, name, definition
  `;
  const tables = await database<{ table_name: string }[]>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `;
  const rowCounts: LocalFinancialOperationsCatalog["rowCounts"] = [];
  for (const { table_name: table } of tables) {
    const quoted = `"${table.replaceAll('"', '""')}"`;
    const rows = await database.unsafe<
      { total: number; content_checksum: string }[]
    >(
      `SELECT count(*)::integer AS total, ` +
        `md5(coalesce(string_agg(row_to_json(source_row)::text, E'\\n' ` +
        `ORDER BY row_to_json(source_row)::text), '')) AS content_checksum ` +
        `FROM public.${quoted} source_row`,
    );
    rowCounts.push({
      table,
      total: rows[0]?.total ?? 0,
      contentChecksum: rows[0]?.content_checksum ?? "",
    });
  }
  return {
    formatVersion: 1,
    ledger: ledger.map((row) => ({
      migrationId: row.migration_id,
      checksumSha256: row.checksum_sha256,
    })),
    objects: Array.from(objects, (object) => ({
      ...object,
      definition: normalizeCatalogDefinition(object.definition),
    })),
    rowCounts,
  };
}

export function localFinancialOperationsCatalogSha256(
  catalog: LocalFinancialOperationsCatalog,
): string {
  return createHash("sha256")
    .update(JSON.stringify(catalog), "utf8")
    .digest("hex");
}

export async function writeLocalFinancialOperationsCatalog(
  filePath: string,
  catalog: LocalFinancialOperationsCatalog,
): Promise<void> {
  await writeFile(filePath, `${JSON.stringify(catalog, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}
