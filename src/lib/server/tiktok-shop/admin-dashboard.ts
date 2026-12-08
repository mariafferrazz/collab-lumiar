import "server-only";

import { sql } from "drizzle-orm";
import type { OrderDatabase } from "@/lib/orders/repository";
import {
  isTikTokFinanceEnabled,
  isTikTokOrderImportEnabled,
  isTikTokReconciliationEnabled,
  isTikTokStockSyncEnabled,
  readTikTokShopTarget,
  type TikTokShopTarget,
} from "./authorization-settings";
import { configuredTikTokLogisticsConfirmation } from "./fulfillment";

export const reconciliationLabels = {
  orders: "Pedidos",
  inventory: "Estoque",
  catalog: "Catálogo",
  logistics: "Logística",
  finance: "Extratos",
  finance_payments: "Pagamentos pendentes",
  authorization: "Autorização",
} as const;

type SyncResource = keyof typeof reconciliationLabels;
type RequestableResource = Exclude<SyncResource, "authorization">;

export function isRequestableReconciliation(
  value: unknown,
): value is RequestableResource {
  return (
    typeof value === "string" &&
    value !== "authorization" &&
    Object.hasOwn(reconciliationLabels, value)
  );
}

export function configuredAdminTikTokTarget() {
  try {
    return readTikTokShopTarget();
  } catch {
    return null;
  }
}

export function canRequestTikTokReconciliation(resource: RequestableResource) {
  if (!isTikTokReconciliationEnabled()) return false;
  switch (resource) {
    case "orders":
      return isTikTokOrderImportEnabled();
    case "inventory":
      return isTikTokStockSyncEnabled();
    case "logistics":
      return configuredTikTokLogisticsConfirmation() !== null;
    case "finance":
    case "finance_payments":
      return isTikTokFinanceEnabled();
    case "catalog":
      return true;
  }
}

export const catalogIssueLabels = {
  LISTING_UNAVAILABLE: "Anúncio indisponível",
  LISTING_NOT_ACTIVE: "Anúncio inativo ou pendente no TikTok",
  SKU_MISMATCH: "SKUs divergentes",
  TITLE_MISMATCH: "Título divergente",
  CATEGORY_MISMATCH: "Categoria divergente",
  PRICE_MISMATCH: "Preço divergente",
} as const;

type Connection = { id: string; status: string };
type SyncState = {
  resource: SyncResource;
  last_succeeded_at: string | null;
  last_error_code: string | null;
  reconcile_requested_at: string | null;
  next_attempt_at: string;
  claimed_at: string | null;
};

async function reconciliationSchemaReady(db: OrderDatabase) {
  const [schema] = await db.execute<{ ready: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.sales_channel_sync_state')
      AND attname = 'claim_id' AND NOT attisdropped) AS ready
  `);
  return schema?.ready === true;
}

async function findConnection(db: OrderDatabase, target: TikTokShopTarget) {
  const [connection] = await db.execute<Connection>(sql`
    SELECT id, status FROM sales_channel_connections
    WHERE channel_code = 'tiktok_shop' AND environment = ${target.environment} AND external_shop_id = ${target.externalShopId}
  `);
  return connection ?? null;
}

export async function readTikTokAdminOverview(
  db: OrderDatabase,
  target: TikTokShopTarget,
) {
  if (!(await reconciliationSchemaReady(db)))
    return { state: "migration_pending" } as const;
  const connection = await findConnection(db, target);
  if (!connection) return { state: "disconnected" } as const;
  const [resources, [metrics], webhooks] = await Promise.all([
    db.execute<SyncState>(sql`
      SELECT resource, last_succeeded_at::text, last_error_code, reconcile_requested_at::text,
        next_attempt_at::text, claimed_at::text
      FROM sales_channel_sync_state WHERE connection_id = ${connection.id}
    `),
    db.execute<{
      catalog: number;
      inventory: number;
      orders: number;
      webhooks: number;
      finance: number;
      inventory_at: string | null;
    }>(sql`
      SELECT
        (SELECT count(*)::int FROM sales_channel_products WHERE connection_id = ${connection.id} AND reconciliation_issue IS NOT NULL) AS catalog,
        (SELECT count(*)::int FROM tiktok_stock_allocations WHERE connection_id = ${connection.id} AND state <> 'closed' AND divergence IS NOT NULL) AS inventory,
        (SELECT count(*)::int FROM sales_channel_orders WHERE connection_id = ${connection.id} AND import_error IS NOT NULL) AS orders,
        (SELECT count(*)::int FROM tiktok_shop_webhook_events WHERE environment = ${target.environment}
          AND external_shop_id = ${target.externalShopId} AND status IN ('retry_scheduled', 'failed')) AS webhooks,
        (SELECT count(*)::int FROM tiktok_financial_statements WHERE connection_id = ${connection.id} AND issue IS NOT NULL) AS finance,
        (SELECT max(observed_at)::text FROM tiktok_stock_allocations WHERE connection_id = ${connection.id}) AS inventory_at
    `),
    db.execute<{
      id: string;
      event_type: number;
      status: string;
      last_error_code: string | null;
      event_at: string;
    }>(sql`
      SELECT id, event_type, status, last_error_code, event_at::text FROM tiktok_shop_webhook_events
      WHERE environment = ${target.environment} AND external_shop_id = ${target.externalShopId}
        AND status IN ('retry_scheduled', 'failed')
      ORDER BY event_at DESC LIMIT 5
    `),
  ]);
  return { state: "ready", connection, resources, metrics, webhooks } as const;
}

export async function requestTikTokAdminReconciliation(
  db: OrderDatabase,
  target: TikTokShopTarget,
  resource: RequestableResource,
) {
  if (!(await reconciliationSchemaReady(db))) return "migration_pending";
  return db.transaction(async (tx) => {
    const [connection] = await tx.execute<{ id: string }>(sql`
      SELECT id FROM sales_channel_connections WHERE channel_code = 'tiktok_shop' AND status = 'active'
        AND environment = ${target.environment} AND external_shop_id = ${target.externalShopId} FOR SHARE
    `);
    if (!connection) return "disconnected";
    const [row] = await tx.execute(sql`
      INSERT INTO sales_channel_sync_state AS state (connection_id, resource, reconcile_requested_at, next_attempt_at)
      VALUES (${connection.id}, ${resource}, clock_timestamp(), clock_timestamp())
      ON CONFLICT (connection_id, resource) DO UPDATE SET
        reconcile_requested_at = excluded.reconcile_requested_at,
        next_attempt_at = LEAST(state.next_attempt_at, excluded.next_attempt_at)
      WHERE state.claim_id IS NULL
      RETURNING resource
    `);
    return row ? "queued" : "busy";
  });
}

export async function retryTikTokAdminOrder(
  db: OrderDatabase,
  target: TikTokShopTarget,
  orderId: string,
) {
  const [row] = await db.execute(sql`
    UPDATE sales_channel_orders AS o SET import_requested_at = clock_timestamp(),
      import_next_attempt_at = clock_timestamp(), import_attempts = 0, import_error = NULL
    FROM sales_channel_connections c
    WHERE c.id = o.connection_id AND c.channel_code = 'tiktok_shop' AND c.status = 'active'
      AND c.environment = ${target.environment} AND c.external_shop_id = ${target.externalShopId}
      AND o.external_order_id = ${orderId} AND o.webhook_updated_at IS NOT NULL
      AND o.import_claim_id IS NULL AND o.import_error IS NOT NULL
    RETURNING o.external_order_id
  `);
  return Boolean(row);
}

type Listing = {
  id: string;
  name: string;
  external_product_id: string | null;
  submitted_product_id: string | null;
  submission_phase: string | null;
  has_draft: boolean;
  remote_listing_status: string | null;
  reconciliation_issue: string | null;
};

export async function listTikTokAdminListings(
  db: OrderDatabase,
  target: TikTokShopTarget,
  input: {
    query: string;
    status: string | null;
    page: number;
    pageSize: number;
  },
) {
  if (!(await reconciliationSchemaReady(db)))
    return { state: "migration_pending" } as const;
  const connection = await findConnection(db, target);
  if (!connection) return { state: "disconnected" } as const;
  const scope = sql`
    FROM products p LEFT JOIN sales_channel_products m ON m.product_id = p.id AND m.connection_id = ${connection.id}
    LEFT JOIN tiktok_shop_listing_drafts d ON d.product_id = p.id AND d.connection_id = ${connection.id}
    WHERE (p.publication_status <> 'archived' OR m.product_id IS NOT NULL OR d.product_id IS NOT NULL)
      AND CASE ${input.status}
        WHEN 'linked' THEN m.product_id IS NOT NULL
        WHEN 'pending' THEN m.product_id IS NULL AND d.submission_phase IS NOT NULL
        WHEN 'draft' THEN m.product_id IS NULL AND d.product_id IS NOT NULL AND d.submission_phase IS NULL
        WHEN 'review' THEN m.reconciliation_issue IS NOT NULL
        WHEN 'unlinked' THEN m.product_id IS NULL AND d.product_id IS NULL
        ELSE true
      END
      AND (${input.query} = '' OR strpos(lower(p.name), lower(${input.query})) > 0
        OR strpos(lower(p.slug), lower(${input.query})) > 0 OR m.external_product_id = ${input.query}
        OR d.submitted_product_id = ${input.query}
        OR EXISTS (SELECT 1 FROM product_variations v WHERE v.product_id = p.id
          AND strpos(lower(v.sku), lower(${input.query})) > 0))
  `;
  const [[amount], rows] = await Promise.all([
    db.execute<{ total: number }>(sql`SELECT count(*)::int AS total ${scope}`),
    db.execute<Listing>(sql`
      SELECT p.id, p.name, m.external_product_id, m.remote_listing_status, m.reconciliation_issue,
        d.submitted_product_id, d.submission_phase, d.product_id IS NOT NULL AS has_draft
      ${scope}
      ORDER BY p.name, p.id LIMIT ${input.pageSize} OFFSET ${(input.page - 1) * input.pageSize}
    `),
  ]);
  return {
    state: "ready",
    rows,
    total: amount?.total ?? 0,
    connection,
  } as const;
}
