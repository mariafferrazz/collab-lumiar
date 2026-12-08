import "server-only";

import { sql } from "drizzle-orm";
import type { OrderDatabase, OrderTransaction } from "@/lib/orders/repository";
import { isRecord, remoteId } from "./catalog-model";
import { TikTokShopError } from "./client";
import { applyTikTokDispatchObservation } from "./dispatch";
import {
  getTikTokStatementDetail,
  getTikTokStatements,
  type ListedTikTokStatement,
} from "./finance-api";
import {
  lockTikTokFinance,
  storeTikTokFinancialStatement,
} from "./finance-store";
import {
  isMarketplacePackageId,
  readTikTokPackageObservation,
  TikTokFulfillmentError,
  type TikTokLogisticsConfirmation,
} from "./fulfillment";
import { type OrderImportAccess, tiktokOrderStatuses } from "./order-detail";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

export type TimeWindow = { from: number; to: number };

export type ReconciliationStep = {
  next: string | null;
  issue?: string;
  apply?: (tx: OrderTransaction) => Promise<number>;
};

function validatedData(value: unknown) {
  if (!isRecord(value)) throw new TikTokShopError("invalid_response");
  return value;
}

export async function readOrderSweep(
  access: OrderImportAccess,
  window: TimeWindow,
  cursor: string | null,
): Promise<ReconciliationStep> {
  const { data: raw } = await access.provider.request("searchOrders", {
    accessToken: access.accessToken,
    query: {
      shop_cipher: access.shopCipher,
      page_size: 100,
      page_token: cursor ?? undefined,
      sort_field: "update_time",
      sort_order: "ASC",
    },
    body: { update_time_ge: window.from, update_time_lt: window.to },
  });
  const data = validatedData(raw);
  if (!Array.isArray(data.orders))
    throw new TikTokShopError("invalid_response");
  const next = data.next_page_token || null;
  if (
    next !== null &&
    (typeof next !== "string" ||
      !next.trim() ||
      next.length > 2048 ||
      next === cursor)
  )
    throw new TikTokShopError("pagination");
  const rankedStatuses = Object.keys(tiktokOrderStatuses);
  const hints = new Map<
    string,
    { id: string; updatedAt: number; rank: number }
  >();
  for (const value of data.orders) {
    const order = validatedData(value);
    const { id, update_time } = order;
    if (
      !remoteId(id) ||
      typeof update_time !== "number" ||
      !Number.isSafeInteger(update_time) ||
      update_time <= 0 ||
      update_time > 253402300799
    )
      throw new TikTokShopError("invalid_response");
    // A live order can advance beyond the selected range while the list is assembled.
    if (update_time < window.from) continue;
    const rank =
      typeof order.status === "string"
        ? rankedStatuses.indexOf(order.status) + 1
        : 0;
    const previous = hints.get(id);
    if (
      !previous ||
      update_time > previous.updatedAt ||
      (update_time === previous.updatedAt && rank > previous.rank)
    ) {
      hints.set(id, { id, updatedAt: update_time, rank });
    }
  }
  return {
    next,
    apply: async (tx) => {
      if (!hints.size) return 0;
      const orderRanks = sql`ARRAY[${sql.join(
        rankedStatuses.map((status) => sql`${status}`),
        sql`, `,
      )}]::text[]`;
      const changed = await tx.execute(sql`
        WITH hint AS (
          SELECT id, to_timestamp(entry."updatedAt"::double precision) AS remote_at, rank
          FROM jsonb_to_recordset(${JSON.stringify([...hints.values()])}::jsonb)
            AS entry(id text, "updatedAt" bigint, rank integer)
        )
        INSERT INTO sales_channel_orders AS local (connection_id, external_order_id, webhook_updated_at)
        SELECT ${access.connectionId}, id, remote_at FROM hint ORDER BY id
        ON CONFLICT (connection_id, external_order_id) DO UPDATE SET webhook_updated_at = excluded.webhook_updated_at
        WHERE (
          (local.webhook_updated_at IS NULL OR local.webhook_updated_at < excluded.webhook_updated_at)
          AND (local.remote_updated_at IS NULL OR local.remote_updated_at < excluded.webhook_updated_at)
        ) OR (
          local.remote_updated_at = excluded.webhook_updated_at
          AND excluded.webhook_updated_at >= COALESCE(local.webhook_updated_at, local.remote_updated_at)
          AND local.external_status NOT IN ('CANCELLED', 'COMPLETED')
          AND (local.import_requested_at IS NULL OR local.imported_request_at >= local.import_requested_at)
          AND (SELECT rank FROM hint WHERE hint.id = local.external_order_id) > array_position(${orderRanks}, local.external_status::text)
        )
        RETURNING external_order_id
      `);
      return changed.length;
    },
  };
}

type CatalogRow = {
  product_id: string;
  external_product_id: string;
  title: string;
  category_id: string | null;
  skus: { id: string; sku: string; price: number }[];
};

function catalogIssue(row: CatalogRow, data: Record<string, unknown>) {
  const skus = data.skus;
  if (!Array.isArray(skus)) throw new TikTokShopError("invalid_response");
  const remote = new Map(
    skus.map((value) => {
      const sku = validatedData(value);
      return [sku.id, sku];
    }),
  );
  if (data.status !== "ACTIVATE") return "LISTING_NOT_ACTIVE";
  if (
    remote.size !== skus.length ||
    row.skus.length !== remote.size ||
    row.skus.some(({ id, sku }) => remote.get(id)?.seller_sku !== sku)
  )
    return "SKU_MISMATCH";
  if (typeof data.title !== "string" || data.title.trim() !== row.title.trim())
    return "TITLE_MISMATCH";
  if (
    row.category_id &&
    Array.isArray(data.category_chains) &&
    !data.category_chains.some(
      (value) =>
        isRecord(value) &&
        value.id === row.category_id &&
        value.is_leaf !== false,
    )
  )
    return "CATEGORY_MISMATCH";
  if (
    row.skus.some(({ id, price }) => {
      const value = remote.get(id)?.price;
      if (
        !isRecord(value) ||
        value.currency !== "BRL" ||
        typeof value.sale_price !== "string" ||
        !/^\d{1,10}(?:\.\d{1,2})?$/.test(value.sale_price)
      )
        return true;
      const [reais, cents = ""] = value.sale_price.split(".");
      return Number(reais) * 100 + Number(cents.padEnd(2, "0")) !== price;
    })
  )
    return "PRICE_MISMATCH";
  return null;
}

export async function readCatalogSweep(
  db: OrderDatabase,
  loadAccess: () => Promise<OrderImportAccess>,
  connectionId: string,
  cursor: string | null,
  now: string,
): Promise<ReconciliationStep> {
  const [row, more] = await db.execute<CatalogRow>(sql`
    SELECT m.product_id, m.external_product_id, p.name AS title, d.external_category_id AS category_id,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.external_sku_id, 'sku', v.sku,
        'price', COALESCE(price.amount, v.specific_price_in_cents, p.price_in_cents)))
        FROM sales_channel_skus s JOIN product_variations v ON v.id = s.variation_id
        LEFT JOIN LATERAL (
          SELECT (item->>'priceInCents')::int AS amount
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.settings->'variations') = 'array'
            THEN d.settings->'variations' ELSE '[]'::jsonb END) item
          WHERE item->>'variationId' = v.id::text AND item->>'priceInCents' ~ '^[0-9]{1,9}$' LIMIT 1
        ) price ON true
        WHERE s.connection_id = m.connection_id AND s.product_id = m.product_id), '[]'::jsonb) AS skus
    FROM sales_channel_products m JOIN products p ON p.id = m.product_id
    LEFT JOIN tiktok_shop_listing_drafts d ON d.connection_id = m.connection_id AND d.product_id = m.product_id
    WHERE m.connection_id = ${connectionId} AND m.external_product_id > ${cursor ?? ""}
    ORDER BY m.external_product_id LIMIT 2
  `);
  if (!row) return { next: null };
  const access = await loadAccess();
  let status: string | null = null;
  let issue: string | null;
  try {
    const { data: raw } = await access.provider.request("getProduct", {
      params: { product_id: row.external_product_id },
      accessToken: access.accessToken,
      query: { shop_cipher: access.shopCipher },
    });
    const data = validatedData(raw);
    if (
      data.id !== row.external_product_id ||
      typeof data.status !== "string" ||
      !/^[A-Z_]{1,40}$/.test(data.status)
    )
      throw new TikTokShopError("invalid_response");
    status = data.status;
    issue = catalogIssue(row, data);
  } catch (error) {
    if (!(error instanceof TikTokShopError) || error.kind !== "rejected")
      throw error;
    issue = "LISTING_UNAVAILABLE";
  }
  return {
    next: more ? row.external_product_id : null,
    apply: async (tx) =>
      (
        await tx.execute(sql`
      UPDATE sales_channel_products SET remote_listing_status = ${status},
        reconciliation_issue = ${issue}, last_reconciled_at = ${now}
      WHERE connection_id = ${connectionId} AND product_id = ${row.product_id}
        AND external_product_id = ${row.external_product_id}
      RETURNING product_id
    `)
      ).length,
  };
}

export async function readLogisticsSweep(
  db: OrderDatabase,
  loadAccess: () => Promise<OrderImportAccess>,
  connectionId: string,
  confirmation: TikTokLogisticsConfirmation,
  cursor: string | null,
  now: Date,
): Promise<ReconciliationStep> {
  const [row, more] = await db.execute<{
    external_order_id: string;
    external_package_id: string;
  }>(sql`
    SELECT d.external_order_id, d.external_package_id
    FROM tiktok_package_dispatches d
    JOIN sales_channel_orders m USING (connection_id, external_order_id)
    JOIN orders o ON o.id = m.order_id
    WHERE d.connection_id = ${connectionId}
      AND d.external_package_id > ${cursor ?? ""}
      AND o.payment_provider = 'tiktok_shop' AND o.customer_user_id IS NULL
      AND COALESCE(d.remote_package_status, '') NOT IN ('COMPLETED', 'CANCELLED')
      AND (d.last_reconciled_at IS NULL OR d.last_reconciled_at <= ${new Date(now.getTime() - HOUR_MS / 2).toISOString()})
      AND d.created_at < ${new Date(now.getTime() - 60_000).toISOString()}
    ORDER BY d.external_package_id LIMIT 2
  `);
  if (!row) return { next: null };
  const next = more ? row.external_package_id : null;
  if (!isMarketplacePackageId(row.external_package_id))
    throw new TikTokShopError("invalid_response");
  const access = await loadAccess();
  let pack: Record<string, unknown>;
  try {
    pack = await readTikTokPackageObservation(
      access,
      row.external_order_id,
      row.external_package_id,
      confirmation.mode,
    );
  } catch (error) {
    if (
      !(error instanceof TikTokFulfillmentError) &&
      !(error instanceof TikTokShopError && error.kind === "rejected")
    )
      throw error;
    return {
      next,
      issue: "PACKAGE_REVIEW_REQUIRED",
      apply: async (tx) =>
        (
          await tx.execute(sql`
        UPDATE tiktok_package_dispatches SET last_reconciled_at = ${now.toISOString()}
        WHERE connection_id = ${connectionId} AND external_package_id = ${row.external_package_id}
        RETURNING external_package_id
      `)
        ).length,
    };
  }
  return {
    next,
    apply: async (tx) =>
      Number(
        Boolean(
          await applyTikTokDispatchObservation(
            tx,
            connectionId,
            row.external_order_id,
            row.external_package_id,
            pack,
            now.toISOString(),
          ),
        ),
      ),
  };
}

async function refreshFinancialStatements(
  db: OrderDatabase,
  access: OrderImportAccess,
  statements: ListedTikTokStatement[],
  now: Date,
  auditDetails: boolean,
) {
  if (!statements.length) return;
  const known = await db.execute<{
    id: string;
    list_amount: string;
    details_at: string | null;
  }>(sql`
    SELECT external_statement_id AS id, (amounts->>'settlement')::bigint::text AS list_amount,
      details_observed_at::text AS details_at
    FROM tiktok_financial_statements WHERE connection_id = ${access.connectionId}
      AND external_statement_id IN (${sql.join(
        statements.map(({ id }) => sql`${id}`),
        sql`, `,
      )})
  `);
  const byId = new Map(known.map((row) => [row.id, row]));
  const observedAt = now.toISOString();
  for (const statement of statements) {
    const previous = byId.get(statement.id);
    if (
      !previous ||
      Number(previous.list_amount) !== statement.listedSettlement ||
      (auditDetails &&
        (!previous.details_at ||
          Date.parse(previous.details_at) <= now.getTime() - DAY_MS))
    ) {
      const detail = await getTikTokStatementDetail(access, statement);
      await storeTikTokFinancialStatement(
        db,
        access.connectionId,
        detail,
        observedAt,
        "tiktok-reconciliation-worker",
        true,
      );
    } else {
      await db.transaction(async (tx) => {
        await lockTikTokFinance(tx, access.connectionId);
        await tx.execute(sql`
          UPDATE tiktok_financial_statements s SET payment_status = ${statement.paymentStatus},
            external_payment_id = ${statement.paymentId}, paid_at = ${statement.paidAt}, observed_at = ${observedAt}
          WHERE s.connection_id = ${access.connectionId} AND s.external_statement_id = ${statement.id}
            AND s.observed_at <= ${observedAt} AND (s.amounts->>'settlement')::bigint = ${statement.listedSettlement}
            AND EXISTS (SELECT 1 FROM sales_channel_connections c WHERE c.id = s.connection_id AND c.status = 'active')
        `);
      });
    }
  }
}

export async function runFinanceSweep(
  db: OrderDatabase,
  access: OrderImportAccess,
  window: TimeWindow,
  now: Date,
) {
  await refreshFinancialStatements(
    db,
    access,
    await getTikTokStatements(access, window.from, window.to),
    now,
    true,
  );
  return { next: null };
}

export async function runPendingPaymentsSweep(
  db: OrderDatabase,
  loadAccess: () => Promise<OrderImportAccess>,
  connectionId: string,
  cursor: string | null,
  now: Date,
): Promise<ReconciliationStep> {
  const [day, more] = await db.execute<{ utc_day: string }>(sql`
    SELECT DISTINCT (statement_at AT TIME ZONE 'UTC')::date::text AS utc_day
    FROM tiktok_financial_statements
    WHERE connection_id = ${connectionId} AND payment_status <> 'PAID'
      AND statement_at < ${new Date(now.getTime() - 3 * DAY_MS).toISOString()}
      AND (${cursor}::date IS NULL OR (statement_at AT TIME ZONE 'UTC')::date > ${cursor}::date)
    ORDER BY utc_day LIMIT 2
  `);
  if (!day) return { next: null };
  const access = await loadAccess();
  const start = Date.parse(`${day.utc_day}T00:00:00Z`) / 1000;
  const statements = await getTikTokStatements(
    access,
    start,
    start + DAY_MS / 1000,
  );
  const pending = await db.execute<{ id: string }>(sql`
    SELECT external_statement_id AS id FROM tiktok_financial_statements
    WHERE connection_id = ${connectionId} AND payment_status <> 'PAID'
      AND (statement_at AT TIME ZONE 'UTC')::date = ${day.utc_day}::date
  `);
  const wanted = new Set(pending.map(({ id }) => id));
  const found = statements.filter(({ id }) => wanted.has(id));
  await refreshFinancialStatements(db, access, found, now, false);
  return {
    next: more ? day.utc_day : null,
    ...(found.length < wanted.size && {
      issue: "PAYMENT_NOT_IN_STATEMENT_LIST",
    }),
  };
}
