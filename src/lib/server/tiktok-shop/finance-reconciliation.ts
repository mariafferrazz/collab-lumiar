import "server-only";

import { sql } from "drizzle-orm";
import { parsePriceInCents } from "@/lib/admin/validation";
import { calculateCollabArtistShare } from "@/lib/financial/calculation";
import { calculateTikTokNetMargin } from "@/lib/financial/operations-calculation";
import { hasApprovedFiscalSettings } from "@/lib/fiscal/repository";
import type { OrderDatabase } from "@/lib/orders/repository";
import {
  financialFingerprint,
  sumFinanceAmounts,
  TikTokFinanceError,
  type TikTokFinancialEntry,
} from "./finance-api";
import { lockTikTokFinance } from "./finance-store";

type Reader = Pick<OrderDatabase, "execute">;
const TIKTOK_REVIEW_VERSION = 2;
type Share = Extract<
  ReturnType<typeof calculateTikTokNetMargin>,
  { marginInCents: number }
>;

type ReviewEvidence = {
  version: typeof TIKTOK_REVIEW_VERSION;
  reference: string;
  additionalTaxInCents: number;
  outsideExpensesInCents: number;
  settlementInCents: number;
  merchandiseInCents: number;
  share: Share;
};

export async function readTikTokOrderReconciliation(
  db: Reader,
  connectionId: string,
  orderId: string,
) {
  const [order] = await db.execute<{
    external_order_id: string;
    merchandise: string;
    confirmed_refund: string;
  }>(sql`
    SELECT m.external_order_id, o.merchandise_subtotal_in_cents::text AS merchandise,
      (SELECT coalesce(sum(f.amount_in_cents), 0)::text FROM tiktok_after_sale_refunds f
        JOIN tiktok_after_sales a ON a.id = f.after_sale_id WHERE a.order_id = o.id) AS confirmed_refund
    FROM sales_channel_orders m JOIN orders o ON o.id = m.order_id
    WHERE m.connection_id = ${connectionId} AND o.id = ${orderId}
      AND o.payment_provider = 'tiktok_shop' AND o.customer_user_id IS NULL
  `);
  if (!order) return null;
  const entries = await db.execute<{
    id: string;
    statement_id: string;
    content_hash: string;
    issue: string | null;
    payment_status: string;
    unallocated_reserve: boolean;
    kind: TikTokFinancialEntry["kind"];
    amounts: TikTokFinancialEntry["amounts"];
  }>(sql`
    SELECT e.external_transaction_id AS id, s.external_statement_id AS statement_id, s.content_hash,
      s.issue, s.payment_status, e.kind, e.amounts,
      EXISTS (
        SELECT 1 FROM tiktok_financial_entries r
        WHERE r.connection_id = s.connection_id AND r.external_statement_id = s.external_statement_id
          AND r.kind = 'reserve' AND r.external_order_id IS NULL
        HAVING sum((r.amounts->>'reserve')::bigint) <> 0
      ) AS unallocated_reserve
    FROM tiktok_financial_entries e JOIN tiktok_financial_statements s USING (connection_id, external_statement_id)
    WHERE e.connection_id = ${connectionId} AND e.external_order_id = ${order.external_order_id}
    ORDER BY e.external_transaction_id
  `);
  const merchandiseInCents = Number(order.merchandise);
  const artistShareInCents = calculateCollabArtistShare(merchandiseInCents);
  const confirmedRefundInCents = Number(order.confirmed_refund);
  const marketplaceRefundInCents = Math.abs(
    sumFinanceAmounts(
      entries,
      ({ amounts }) => amounts.supplementary.customer_refund_amount ?? 0,
    ),
  );
  const refundNeedsStatement =
    confirmedRefundInCents > 0 &&
    (marketplaceRefundInCents > 0
      ? confirmedRefundInCents !== marketplaceRefundInCents
      : !entries.some(({ amounts }) =>
          Boolean(
            amounts.revenueBreakdown.refund_subtotal_before_discount_amount,
          ),
        ));
  const settlementInCents = sumFinanceAmounts(
    entries,
    ({ amounts }) => amounts.settlement,
  );
  const outstandingReserve = sumFinanceAmounts(
    entries,
    ({ amounts }) => amounts.reserve,
  );
  const issue = !entries.some(({ kind }) => kind === "order")
    ? "ORDER_WITHOUT_STATEMENT"
    : entries.some((entry) => entry.issue)
      ? "STATEMENT_REVIEW_REQUIRED"
      : entries.some(
            ({ payment_status }) =>
              !["PAID", "SETTLED"].includes(payment_status),
          )
        ? "STATEMENT_UNPAID"
        : refundNeedsStatement
          ? "REFUND_NOT_RECONCILED"
          : outstandingReserve !== 0
            ? "ORDER_RESERVE_OPEN"
            : entries.some(({ unallocated_reserve }) => unallocated_reserve)
              ? "STATEMENT_RESERVE_UNALLOCATED"
              : null;
  const evidenceHash = financialFingerprint({
    version: TIKTOK_REVIEW_VERSION,
    merchandiseInCents,
    confirmedRefundInCents,
    entries: entries.map(
      ({
        id,
        statement_id,
        content_hash,
        issue,
        payment_status,
        unallocated_reserve,
      }) => [
        id,
        statement_id,
        content_hash,
        issue,
        payment_status,
        unallocated_reserve,
      ],
    ),
  });
  const [review] = await db.execute<{
    evidence_hash: string;
    evidence: ReviewEvidence;
    recorded_at: string;
  }>(sql`
    SELECT evidence_hash, evidence, recorded_at::text FROM tiktok_financial_reviews
    WHERE connection_id = ${connectionId} AND external_order_id = ${order.external_order_id}
    ORDER BY id DESC LIMIT 1
  `);
  return {
    externalOrderId: order.external_order_id,
    evidenceHash,
    statementIds: [...new Set(entries.map(({ statement_id }) => statement_id))],
    settlementInCents,
    merchandiseInCents,
    artistShareInCents,
    confirmedRefundInCents,
    marketplaceRefundInCents,
    issue,
    review: review?.evidence_hash === evidenceHash && !issue ? review : null,
    hasOutdatedReview: Boolean(
      review && (review.evidence_hash !== evidenceHash || issue),
    ),
  };
}

function reference(value: unknown) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= 5 && trimmed.length <= 180 ? trimmed : null;
}

export async function reconcileTikTokFinancialOrder(
  db: OrderDatabase,
  input: {
    connectionId: string;
    orderId: string;
    evidenceHash: unknown;
    additionalTax: unknown;
    outsideExpenses: unknown;
    fiscalReference: unknown;
    confirmed: boolean;
    actorId: string;
  },
) {
  const tax = parsePriceInCents(input.additionalTax);
  const expenses = parsePriceInCents(input.outsideExpenses);
  const fiscalReference = reference(input.fiscalReference);
  if (tax === null || expenses === null || !fiscalReference || !input.confirmed)
    throw new TikTokFinanceError("MANUAL_EVIDENCE_REQUIRED");
  return db.transaction(async (tx) => {
    await lockTikTokFinance(tx, input.connectionId);
    const [linked] = await tx.execute(sql`
      SELECT 1 FROM sales_channel_orders WHERE connection_id = ${input.connectionId} AND order_id = ${input.orderId} FOR SHARE
    `);
    const current = linked
      ? await readTikTokOrderReconciliation(
          tx,
          input.connectionId,
          input.orderId,
        )
      : null;
    if (!current || current.evidenceHash !== input.evidenceHash)
      throw new TikTokFinanceError("FINANCIAL_EVIDENCE_CHANGED");
    if (current.issue) throw new TikTokFinanceError(current.issue);
    if (!(await hasApprovedFiscalSettings(tx)))
      throw new TikTokFinanceError("FISCAL_APPROVAL_REQUIRED");
    const result = calculateTikTokNetMargin({
      merchandiseInCents: current.merchandiseInCents,
      settlementInCents: current.settlementInCents,
      additionalTaxInCents: tax,
      outsideExpensesInCents: expenses,
    });
    if (result.reason) throw new TikTokFinanceError(result.reason);
    const evidence: ReviewEvidence = {
      version: TIKTOK_REVIEW_VERSION,
      reference: fiscalReference,
      additionalTaxInCents: tax,
      outsideExpensesInCents: expenses,
      settlementInCents: current.settlementInCents,
      merchandiseInCents: current.merchandiseInCents,
      share: result,
    };
    const commandHash = financialFingerprint([current.evidenceHash, evidence]);
    const [saved] = await tx.execute(sql`
      INSERT INTO tiktok_financial_reviews (
        connection_id, external_order_id, evidence_hash, command_hash, actor_user_id, evidence
      )
      VALUES (${input.connectionId}, ${current.externalOrderId}, ${current.evidenceHash}, ${commandHash},
        ${input.actorId}, ${JSON.stringify(evidence)}::jsonb)
      ON CONFLICT (connection_id, external_order_id, command_hash) DO NOTHING
      RETURNING id
    `);
    return { inserted: Boolean(saved), share: result };
  });
}
