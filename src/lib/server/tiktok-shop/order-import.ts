import "server-only";

import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { tiktokNotificationSchemaAvailable } from "@/lib/notifications/tiktok";
import type { OrderDatabase, OrderTransaction } from "@/lib/orders/repository";
import {
  drainPersistentQueue,
  MAX_QUEUE_ATTEMPTS,
  nextQueueAttemptAt,
  QUEUE_LEASE_MS,
} from "@/lib/queues/processor";
import {
  getTikTokOrderDetail,
  type OrderImportAccess,
  type TikTokOrderDetail,
  TikTokOrderImportError,
  type TikTokOrderStatus,
  tiktokOrderStatuses,
} from "./order-detail";

type Job = {
  external_order_id: string;
  connection_id: string;
  import_claim_id: string;
  import_attempts: number;
};
type QueueRow = {
  order_id: string | null;
  external_status: TikTokOrderStatus | null;
  remote_updated: string | null;
  webhook_updated: string;
  import_requested: string;
};
type Item = {
  id: string;
  variation_id: string;
  external_line_item_id: string;
  external_sku_id: string;
  reservation_id: string | null;
  reservation_status: "active" | "released" | "consumed" | null;
};
type Mapping = {
  external_sku_id: string;
  external_product_id: string;
  product_id: string;
  variation_id: string;
  artist_id: string;
  product_name: string;
  artistic_name: string;
  sku: string;
  description: Record<string, unknown>;
  pricing_scenario_id: string | null;
  policy_code: string | null;
  policy_version: number | null;
  calculation_version: string | null;
};

const claimOwner = (
  job: Job,
) => sql`connection_id = ${job.connection_id} AND external_order_id = ${job.external_order_id}
  AND import_claim_id = ${job.import_claim_id}`;

async function claim(db: OrderDatabase, connectionId: string, now: Date) {
  const [job] = await db.execute<Job>(sql`
    WITH candidate AS (
      SELECT external_order_id FROM sales_channel_orders
      WHERE connection_id = ${connectionId} AND import_claim_id IS NULL AND import_requested_at IS NOT NULL
        AND (imported_request_at IS NULL OR imported_request_at < import_requested_at)
        AND import_attempts < ${MAX_QUEUE_ATTEMPTS} AND import_next_attempt_at <= ${now.toISOString()}
      ORDER BY import_next_attempt_at, external_order_id FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE sales_channel_orders o SET import_claim_id = ${randomUUID()}, import_claimed_at = clock_timestamp(),
      import_attempts = o.import_attempts + 1
    FROM candidate WHERE o.connection_id = ${connectionId} AND o.external_order_id = candidate.external_order_id
    RETURNING o.external_order_id, o.connection_id, o.import_claim_id, o.import_attempts
  `);
  return job ?? null;
}

async function recover(db: OrderDatabase, connectionId: string, now: Date) {
  const rows = await db.execute(sql`UPDATE sales_channel_orders
    SET import_claim_id = NULL, import_claimed_at = NULL, import_error = 'ORDER_IMPORT_INTERRUPTED'
    WHERE connection_id = ${connectionId}
      AND import_claimed_at < ${new Date(now.getTime() - QUEUE_LEASE_MS).toISOString()} RETURNING external_order_id`);
  return rows.length;
}

function advances(row: QueueRow, order: TikTokOrderDetail) {
  if (!row.external_status || !row.remote_updated) return true;
  if (Date.parse(order.updatedAt) < Date.parse(row.remote_updated))
    return false;
  if (
    row.external_status === "CANCELLED" ||
    row.external_status === "COMPLETED"
  )
    return false;
  return (
    tiktokOrderStatuses[order.status].rank >=
    tiktokOrderStatuses[row.external_status].rank
  );
}

async function createOrder(
  tx: OrderTransaction,
  job: Job,
  order: TikTokOrderDetail,
) {
  const skus = Array.from(new Set(order.lines.map(({ skuId }) => skuId)));
  const mappings = await tx.execute<Mapping>(sql`
    SELECT s.external_sku_id, link.external_product_id, s.product_id, s.variation_id,
      p.artist_id, p.name AS product_name, a.artistic_name, v.sku,
      pricing.pricing_scenario_id, pricing.policy_code, pricing.policy_version, pricing.calculation_version,
      jsonb_build_object('color', v.color, 'size', v.size, 'characteristics', v.characteristics) AS description
    FROM sales_channel_skus s JOIN sales_channel_products link ON link.connection_id = s.connection_id AND link.product_id = s.product_id
    JOIN product_variations v ON v.id = s.variation_id JOIN products p ON p.id = s.product_id JOIN artists a ON a.id = p.artist_id
    LEFT JOIN LATERAL (
      SELECT sc.id AS pricing_scenario_id, policy.code AS policy_code, policy.version AS policy_version, sc.calculation_version
      FROM product_financial_costs cost JOIN product_pricing_scenarios sc ON sc.cost_id = cost.id
      JOIN financial_pricing_policies policy ON policy.id = cost.policy_id
      WHERE ((v.specific_price_in_cents IS NOT NULL AND cost.variation_id = v.id)
          OR (v.specific_price_in_cents IS NULL AND cost.product_id = p.id))
        AND sc.status = 'validated' AND sc.is_default AND sc.validated_at <= ${order.createdAt}
        AND policy.status = 'approved'
        AND (policy.effective_from IS NULL OR policy.effective_from <= ${order.createdAt})
        AND (policy.effective_until IS NULL OR policy.effective_until > ${order.createdAt})
      ORDER BY sc.validated_at DESC, sc.id LIMIT 1
    ) pricing ON true
    WHERE s.connection_id = ${job.connection_id} AND s.external_sku_id IN (${sql.join(
      skus.map((sku) => sql`${sku}`),
      sql`, `,
    )})
  `);
  const bySku = new Map(
    mappings.map((mapping) => [mapping.external_sku_id, mapping]),
  );
  const mappedLines = order.lines.map((line) => {
    const mapping = bySku.get(line.skuId);
    if (!mapping || mapping.external_product_id !== line.productId) {
      throw new TikTokOrderImportError("ORDER_SKU_NOT_MAPPED");
    }
    return { line, mapping };
  });
  const orderId = randomUUID();
  await tx.execute(sql`
    INSERT INTO orders (id, status, merchandise_subtotal_in_cents, shipping_amount_in_cents,
      total_amount_in_cents, payment_provider, paid_at, created_at)
    VALUES (${orderId}, ${tiktokOrderStatuses[order.status].local}, ${order.merchandise},
      ${order.shipping}, ${order.total}, 'tiktok_shop', ${order.paidAt}, ${order.createdAt})
  `);
  await tx.execute(
    sql`UPDATE sales_channel_orders SET order_id = ${orderId} WHERE ${claimOwner(job)}`,
  );
  const values = mappedLines.map(
    ({ line, mapping }) => sql`(
    ${orderId}, ${mapping.product_id}, ${mapping.variation_id}, ${mapping.artist_id}, ${mapping.product_name},
    ${mapping.artistic_name}, ${mapping.sku}, ${JSON.stringify({
      ...mapping.description,
      externalSkuId: line.skuId,
      externalProductId: line.productId,
      originalPriceInCents: line.originalPrice,
      sellerDiscountInCents: line.sellerDiscount,
      platformDiscountInCents: line.platformDiscount,
    })}::jsonb,
    ${line.id}, 1, ${line.unitPrice}, ${line.unitPrice},
    ${mapping.pricing_scenario_id}, ${mapping.policy_code}, ${mapping.policy_version}, ${mapping.calculation_version}
  )`,
  );
  await tx.execute(sql`
    INSERT INTO order_items (order_id, product_id, variation_id, artist_id, product_name, artist_name, sku,
      variation_snapshot, external_line_item_id, quantity, unit_price_in_cents, subtotal_in_cents,
      pricing_scenario_id, financial_policy_code, financial_policy_version, financial_calculation_version)
    VALUES ${sql.join(values, sql`, `)}
  `);
  return orderId;
}

async function reserve(
  tx: OrderTransaction,
  job: Job,
  order: TikTokOrderDetail,
  orderId: string,
  item: Item,
) {
  const [allocation] = await tx.execute<{
    can_reserve: boolean;
    claim_id: string | null;
  }>(sql`
    SELECT a.claim_id, (b.tiktok_available > 0 AND a.state NOT IN ('closed', 'pending_publish')
      AND (${order.warehouseId}::varchar IS NULL OR a.warehouse_id = ${order.warehouseId})) AS can_reserve
    FROM tiktok_stock_allocations a JOIN stock_balances b USING (variation_id)
    WHERE a.variation_id = ${item.variation_id} AND a.connection_id = ${job.connection_id} FOR UPDATE OF a
  `);
  if (allocation?.claim_id)
    throw new TikTokOrderImportError("ORDER_STOCK_SYNC_IN_PROGRESS");
  if (!allocation?.can_reserve)
    throw new TikTokOrderImportError("ORDER_ALLOCATION_UNAVAILABLE");
  const id = randomUUID();
  await tx.execute(sql`
    INSERT INTO stock_reservations (id, order_id, order_item_id, variation_id, quantity, expires_at)
    VALUES (${id}, ${orderId}, ${item.id}, ${item.variation_id}, 1, 'infinity')
  `);
  return id;
}

async function applyStock(
  tx: OrderTransaction,
  job: Job,
  orderId: string,
  order: TikTokOrderDetail,
  deferCancellationStock: boolean,
) {
  const items = await tx.execute<Item>(sql`
    SELECT i.id, i.variation_id, i.external_line_item_id, i.variation_snapshot->>'externalSkuId' AS external_sku_id,
      r.id AS reservation_id, r.status AS reservation_status
    FROM order_items i LEFT JOIN stock_reservations r ON r.order_item_id = i.id
    WHERE i.order_id = ${orderId} ORDER BY i.variation_id, i.external_line_item_id
  `);
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  if (
    items.length !== byId.size ||
    items.some(
      (item) =>
        byId.get(item.external_line_item_id)?.skuId !== item.external_sku_id,
    )
  ) {
    throw new TikTokOrderImportError("ORDER_LINES_CHANGED");
  }
  await tx.execute(sql`
    SELECT v.id FROM product_variations v WHERE EXISTS (
      SELECT 1 FROM order_items i WHERE i.order_id = ${orderId} AND i.variation_id = v.id
    ) ORDER BY v.id FOR NO KEY UPDATE
  `);
  for (const item of items) {
    const next = byId.get(item.external_line_item_id)?.stock;
    if (
      !next ||
      item.reservation_status === "consumed" ||
      item.reservation_status === "released"
    )
      continue;
    if (next === "released" && (deferCancellationStock || !item.reservation_id))
      continue;
    const id =
      item.reservation_id ?? (await reserve(tx, job, order, orderId, item));
    if (next === "active") continue;
    if (next === "consumed") {
      // Never change the pool while the stock worker has a request in flight.
      const [allocation] = await tx.execute<{ claim_id: string | null }>(sql`
        SELECT claim_id FROM tiktok_stock_allocations
        WHERE variation_id = ${item.variation_id} AND connection_id = ${job.connection_id} FOR UPDATE
      `);
      if (!allocation || allocation.claim_id)
        throw new TikTokOrderImportError("ORDER_STOCK_SYNC_IN_PROGRESS");
    }
    await tx.execute(
      sql`UPDATE stock_reservations SET status = ${next}, resolved_at = now() WHERE id = ${id}`,
    );
    if (next === "consumed") {
      await tx.execute(
        sql`SELECT set_config('collab.tiktok_stock_reservation_id', ${id}, true)`,
      );
      const [debited] = await tx.execute(sql`
        UPDATE tiktok_stock_allocations SET held_quantity = held_quantity - 1,
          state = CASE WHEN held_quantity = 1 THEN 'closed' ELSE state END
        WHERE variation_id = ${item.variation_id} AND connection_id = ${job.connection_id} AND held_quantity >= 1
        RETURNING variation_id
      `);
      if (!debited)
        throw new TikTokOrderImportError("ORDER_ALLOCATION_UNAVAILABLE");
    }
  }
}

async function apply(
  db: OrderDatabase,
  job: Job,
  order: TikTokOrderDetail,
  deferCancellationStock: boolean,
  notificationsAvailable: boolean,
) {
  return db.transaction(async (tx) => {
    const [connection] = await tx.execute(sql`
      SELECT id FROM sales_channel_connections WHERE id = ${job.connection_id} AND status = 'active' FOR SHARE
    `);
    if (!connection)
      throw new TikTokOrderImportError("ORDER_CONNECTION_UNAVAILABLE");
    const [row] = await tx.execute<QueueRow>(sql`
      SELECT order_id, external_status, remote_updated_at::text AS remote_updated,
        webhook_updated_at::text AS webhook_updated, import_requested_at::text AS import_requested
      FROM sales_channel_orders WHERE ${claimOwner(job)} FOR UPDATE
    `);
    if (!row) return false;
    if (Date.parse(order.updatedAt) < Date.parse(row.webhook_updated)) {
      throw new TikTokOrderImportError("ORDER_DETAIL_BEHIND_WEBHOOK");
    }
    const changed = advances(row, order);
    if (changed) {
      await tx.execute(
        sql`SELECT set_config('collab.tiktok_order_import', 'verified', true)`,
      );
      const orderId = row.order_id ?? (await createOrder(tx, job, order));
      const unpaidCancellation =
        row.external_status === "UNPAID" &&
        order.status === "CANCELLED" &&
        !order.paidAt;
      await applyStock(
        tx,
        job,
        orderId,
        order,
        deferCancellationStock && !unpaidCancellation,
      );
      if (row.order_id)
        await tx.execute(sql`
        UPDATE orders SET status = ${tiktokOrderStatuses[order.status].local}, paid_at = COALESCE(paid_at, ${order.paidAt}::timestamptz)
        WHERE id = ${orderId} AND customer_user_id IS NULL
      `);
    }
    await tx.execute(sql`UPDATE sales_channel_orders SET
      remote_updated_at = CASE WHEN ${changed} THEN ${order.updatedAt}::timestamptz ELSE remote_updated_at END,
      external_status = CASE WHEN ${changed} THEN ${order.status} ELSE external_status END,
      ${
        changed && notificationsAvailable
          ? sql`
        notification_fulfillment_eligible = ${order.notificationFulfillmentEligible},
        dispatch_sla_at = ${order.dispatchSlaAt}::timestamptz,
        collection_sla_at = ${order.collectionSlaAt}::timestamptz,
      `
          : sql.empty()
      }
      imported_request_at = ${row.import_requested}, import_claim_id = NULL, import_claimed_at = NULL, import_error = NULL
      WHERE ${claimOwner(job)}`);
    return true;
  });
}

async function handle(
  db: OrderDatabase,
  access: OrderImportAccess,
  job: Job,
  now: Date,
  deferCancellationStock: boolean,
  notificationsAvailable: boolean,
) {
  try {
    return await apply(
      db,
      job,
      await getTikTokOrderDetail(access, job.external_order_id),
      deferCancellationStock,
      notificationsAvailable,
    );
  } catch (error) {
    const code =
      error instanceof TikTokOrderImportError
        ? error.code
        : "ORDER_IMPORT_FAILED";
    await db.execute(sql`UPDATE sales_channel_orders SET import_claim_id = NULL, import_claimed_at = NULL,
      import_error = ${code}, import_next_attempt_at = CASE WHEN import_attempts = 0 THEN import_next_attempt_at
        ELSE ${nextQueueAttemptAt(job.import_attempts, now).toISOString()}::timestamptz END
      WHERE ${claimOwner(job)}`);
    return false;
  }
}

export async function processTikTokShopOrders(
  db: OrderDatabase,
  access: OrderImportAccess,
  options: {
    now?: Date;
    limit?: number;
    deferCancellationStock?: boolean;
  } = {},
) {
  const notificationsAvailable = await tiktokNotificationSchemaAvailable(db);
  return drainPersistentQueue({
    ...options,
    reconcileStale: (now) => recover(db, access.connectionId, now),
    claim: (now) => claim(db, access.connectionId, now),
    handle: (job, now) =>
      handle(
        db,
        access,
        job,
        now,
        options.deferCancellationStock ?? false,
        notificationsAvailable,
      ),
  });
}
