import "server-only";

import { sql } from "drizzle-orm";
import type { OrderDatabase } from "@/lib/orders/repository";
import {
  isTikTokFinanceEnabled,
  type TikTokShopTarget,
} from "./authorization-settings";
import {
  getTikTokStatementDetail,
  getTikTokStatements,
  TikTokFinanceError,
  type TikTokFinancialEntry,
  type TikTokStatementAmounts,
  type TikTokStatementDetail,
} from "./finance-api";
import type { OrderImportAccess } from "./order-detail";

type Reader = Pick<OrderDatabase, "execute">;

export async function financeSchemaReady(db: Reader) {
  const [row] = await db.execute<{ ready: boolean }>(sql`
    SELECT to_regclass('public.tiktok_financial_statements') IS NOT NULL
      AND to_regclass('public.tiktok_financial_entries') IS NOT NULL
      AND to_regclass('public.tiktok_financial_reviews') IS NOT NULL AS ready
  `);
  return row?.ready === true;
}

export async function lockTikTokFinance(db: Reader, connectionId: string) {
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`tiktok-finance:${connectionId}`}, 0))`,
  );
}

export async function storeTikTokFinancialStatement(
  db: OrderDatabase,
  connectionId: string,
  detail: TikTokStatementDetail,
  observedAt: string,
  actorId: string,
  periodic = false,
) {
  return db.transaction(async (tx) => {
    await lockTikTokFinance(tx, connectionId);
    const [active] = await tx.execute(sql`
      SELECT 1 FROM sales_channel_connections
      WHERE id = ${connectionId} AND channel_code = 'tiktok_shop' AND status = 'active'
      FOR SHARE
    `);
    if (!active) throw new TikTokFinanceError("TIKTOK_CONNECTION_INACTIVE");
    const { statement, entries, amounts, hash, issue } = detail;
    const [existing] = await tx.execute<{ hash: string; newer: boolean }>(sql`
      SELECT content_hash AS hash, observed_at > ${observedAt}::timestamptz AS newer
      FROM tiktok_financial_statements
      WHERE connection_id = ${connectionId} AND external_statement_id = ${statement.id}
    `);
    if (existing?.newer) return "unchanged";
    if (existing && existing.hash !== hash) {
      await tx.execute(sql`
        UPDATE tiktok_financial_statements SET issue = 'STATEMENT_CONTENT_CHANGED',
          conflicting_snapshot = ${JSON.stringify(detail)}::jsonb,
          observed_at = ${observedAt}, actor_user_id = ${actorId}
          ${periodic ? sql`, details_observed_at = ${observedAt}` : sql.empty()}
        WHERE connection_id = ${connectionId} AND external_statement_id = ${statement.id}
      `);
      return "review";
    }
    await tx.execute(sql`
      INSERT INTO tiktok_financial_statements (
        connection_id, external_statement_id, statement_at, payment_status, external_payment_id,
        paid_at, amounts, content_hash, issue, observed_at, actor_user_id
      )
      VALUES (${connectionId}, ${statement.id}, ${statement.statementAt}, ${statement.paymentStatus},
        ${statement.paymentId}, ${statement.paidAt}, ${JSON.stringify(amounts)}::jsonb, ${hash}, ${issue}, ${observedAt}, ${actorId})
      ON CONFLICT (connection_id, external_statement_id) DO UPDATE SET
        payment_status = excluded.payment_status, external_payment_id = excluded.external_payment_id, paid_at = excluded.paid_at,
        issue = CASE WHEN tiktok_financial_statements.conflicting_snapshot IS NULL THEN excluded.issue
          ELSE tiktok_financial_statements.issue END,
        observed_at = excluded.observed_at, actor_user_id = excluded.actor_user_id
    `);
    if (!existing && entries.length) {
      await tx.execute(sql`
        INSERT INTO tiktok_financial_entries (
          connection_id, external_statement_id, external_transaction_id, external_order_id, external_reference, kind, reported_type, amounts
        )
        SELECT ${connectionId}, ${statement.id}, row.id, row."orderId", row.reference, row.kind, row.type, row.amounts
        FROM jsonb_to_recordset(${JSON.stringify(entries)}::jsonb)
          AS row(id text, "orderId" text, reference text, kind text, type text, amounts jsonb)
      `);
    }
    if (periodic) {
      await tx.execute(sql`
        UPDATE tiktok_financial_statements SET details_observed_at = ${observedAt}
        WHERE connection_id = ${connectionId} AND external_statement_id = ${statement.id}
      `);
    }
    return issue ? "review" : existing ? "unchanged" : "imported";
  });
}

const FIRST_STATEMENT_DATE = Date.UTC(2023, 6, 1) / 1000;
const SECONDS_PER_DAY = 86_400;

export function parseTikTokStatementInterval(start: unknown, end: unknown) {
  const parseDay = (value: unknown) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      return NaN;
    const date = new Date(`${value}T00:00:00.000Z`);
    const time = date.getTime();
    return Number.isFinite(time) && date.toISOString().startsWith(value)
      ? time / 1000
      : NaN;
  };
  const from = parseDay(start);
  const to = parseDay(end) + SECONDS_PER_DAY;
  if (
    !(
      from >= FIRST_STATEMENT_DATE &&
      to > from &&
      to - from <= 7 * SECONDS_PER_DAY
    )
  )
    throw new TikTokFinanceError("INVALID_STATEMENT_INTERVAL");
  return { from, to };
}

export async function synchronizeTikTokFinance(
  db: OrderDatabase,
  loadAccess: () => Promise<OrderImportAccess>,
  input: { start: unknown; end: unknown; actorId: string },
) {
  if (!isTikTokFinanceEnabled())
    throw new TikTokFinanceError("TIKTOK_FINANCE_DISABLED");
  const { from, to } = parseTikTokStatementInterval(input.start, input.end);
  if (!(await financeSchemaReady(db)))
    throw new TikTokFinanceError("TIKTOK_FINANCE_SCHEMA_MISSING");
  const [clock] = await db.execute<{ observed_at: string }>(
    sql`SELECT clock_timestamp()::text AS observed_at`,
  );
  const access = await loadAccess();
  const statements = await getTikTokStatements(access, from, to);
  const result = { imported: 0, unchanged: 0, review: 0, failed: 0 };
  for (const statement of statements) {
    try {
      const detail = await getTikTokStatementDetail(access, statement);
      const outcome = await storeTikTokFinancialStatement(
        db,
        access.connectionId,
        detail,
        clock.observed_at,
        input.actorId,
      );
      result[outcome]++;
    } catch {
      result.failed++;
    }
  }
  return result;
}

export async function getTikTokFinanceConnection(
  db: Reader,
  target: TikTokShopTarget,
) {
  const [connection] = await db.execute<{ id: string }>(sql`
    SELECT id FROM sales_channel_connections WHERE channel_code = 'tiktok_shop'
      AND external_shop_id = ${target.externalShopId} AND environment = ${target.environment}
  `);
  return connection?.id ?? null;
}

type StatementRow = {
  id: string;
  statement_at: string;
  payment_status: string;
  external_payment_id: string | null;
  paid_at: string | null;
  issue: string | null;
  content_hash: string;
  amounts: TikTokStatementAmounts;
};

type EntryRow = {
  id: string;
  kind: TikTokFinancialEntry["kind"];
  reported_type: string;
  external_order_id: string | null;
  order_id: string | null;
  external_reference: string | null;
  amounts: TikTokFinancialEntry["amounts"];
};

export async function readTikTokFinancialStatements(
  db: Reader,
  connectionId: string,
  filters: { statementId?: string; from: Date | null; to: Date | null },
) {
  const from = filters.from?.toISOString() ?? null;
  const to = filters.to?.toISOString() ?? null;
  return db.execute<StatementRow>(sql`
    SELECT external_statement_id AS id, statement_at::text, payment_status, external_payment_id, paid_at::text,
      issue, content_hash, amounts FROM tiktok_financial_statements WHERE connection_id = ${connectionId}
      AND (external_statement_id = ${filters.statementId ?? null} OR
        ((${from}::timestamptz IS NULL OR statement_at >= ${from})
         AND (${to}::timestamptz IS NULL OR statement_at < ${to})))
    ORDER BY (external_statement_id = ${filters.statementId ?? null}) DESC, statement_at DESC, external_statement_id DESC LIMIT 30
  `);
}

export async function readTikTokFinancialEntries(
  db: Reader,
  connectionId: string,
  statementId: string,
  cursor?: string,
) {
  return db.execute<EntryRow>(sql`
    SELECT e.external_transaction_id AS id, e.kind, e.reported_type, e.external_order_id, o.order_id, e.external_reference, e.amounts
    FROM tiktok_financial_entries e LEFT JOIN sales_channel_orders o USING (connection_id, external_order_id)
    WHERE e.connection_id = ${connectionId} AND e.external_statement_id = ${statementId}
      AND e.external_transaction_id > ${cursor ?? ""}
    ORDER BY e.external_transaction_id LIMIT 101
  `);
}
