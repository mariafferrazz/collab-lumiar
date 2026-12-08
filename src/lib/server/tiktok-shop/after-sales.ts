import "server-only";

import { sql } from "drizzle-orm";
import { enqueueTikTokNotification } from "@/lib/notifications/tiktok";
import type { OrderDatabase, OrderTransaction } from "@/lib/orders/repository";
import {
  type AfterSale,
  type AfterSaleKind,
  cancellationConfirmed,
  refundCompleted,
  searchTikTokAfterSales,
  stockInspectionAllowed,
  TikTokAfterSaleError,
} from "./after-sales-api";
import type { OrderImportAccess } from "./order-detail";

type CaseRow = {
  id: string;
  order_id: string;
  connection_id: string;
  kind: AfterSaleKind;
  external_case_id: string;
  external_status: string;
  external_type: string;
  external_updated_at: string;
  next_return_id: string | null;
  posted: string | null;
};
type OrderRow = {
  order_id: string;
  total: string;
  external_status: string | null;
};
type Item = {
  id: string;
  external_line_item_id: string;
  external_sku_id: string;
  variation_id: string;
  reservation_id: string | null;
  reservation_status: string | null;
  quantity: number;
};

async function lockOrder(
  tx: OrderTransaction,
  connectionId: string,
  externalOrderId: string,
) {
  const [order] = await tx.execute<OrderRow>(sql`
    SELECT o.id AS order_id, o.total_amount_in_cents::text AS total, m.external_status
    FROM sales_channel_orders m JOIN orders o ON o.id = m.order_id AND o.customer_user_id IS NULL
    JOIN sales_channel_connections c ON c.id = m.connection_id AND c.channel_code = 'tiktok_shop' AND c.status = 'active'
    WHERE m.connection_id = ${connectionId} AND m.external_order_id = ${externalOrderId} FOR UPDATE OF m
  `);
  if (!order) throw new TikTokAfterSaleError("AFTER_SALE_ORDER_UNAVAILABLE");
  return order;
}

function canReplace(previous: CaseRow, incoming: AfterSale) {
  const previousTime = Date.parse(previous.external_updated_at);
  const incomingTime = Date.parse(incoming.updatedAt);
  if (previousTime > incomingTime) return false;
  if (
    refundCompleted(
      previous.kind,
      previous.external_status,
      previous.external_type,
    )
  ) {
    return refundCompleted(incoming.kind, incoming.status, incoming.type);
  }
  if (
    previousTime === incomingTime &&
    stockInspectionAllowed(
      previous.kind,
      previous.external_type,
      previous.external_status,
    )
  ) {
    return stockInspectionAllowed(
      incoming.kind,
      incoming.type,
      incoming.status,
    );
  }
  return true;
}

async function postRefund(
  tx: OrderTransaction,
  id: string,
  order: OrderRow,
  afterSale: AfterSale,
  posted: string | null,
) {
  if (posted !== null) {
    return afterSale.nextReturnId || afterSale.refund !== Number(posted)
      ? "REFUND_CHANGED"
      : null;
  }
  if (
    afterSale.nextReturnId ||
    !refundCompleted(afterSale.kind, afterSale.status, afterSale.type)
  )
    return null;
  if (afterSale.refund === null) return "REFUND_AMOUNT_MISSING";
  if (afterSale.refund === 0) return null;
  const [history] = await tx.execute<{ total: string; overlaps: boolean }>(sql`
    SELECT COALESCE(sum(r.amount_in_cents), 0)::text AS total, COALESCE(bool_or(
      NOT EXISTS (SELECT 1 FROM tiktok_after_sale_items WHERE after_sale_id = c.id)
      OR NOT EXISTS (SELECT 1 FROM tiktok_after_sale_items WHERE after_sale_id = ${id})
      OR EXISTS (
        SELECT 1 FROM tiktok_after_sale_items old_line JOIN tiktok_after_sale_items new_line USING (order_item_id)
        WHERE old_line.after_sale_id = c.id AND new_line.after_sale_id = ${id}
      )
    ), false) AS overlaps
    FROM tiktok_after_sale_refunds r JOIN tiktok_after_sales c ON c.id = r.after_sale_id
    WHERE c.order_id = ${order.order_id} AND c.id <> ${id}
  `);
  if (history.overlaps) return "OVERLAPPING_REFUND";
  if (Number(history.total) + afterSale.refund > Number(order.total))
    return "REFUND_EXCEEDS_ORDER";
  await tx.execute(sql`
    INSERT INTO tiktok_after_sale_refunds (after_sale_id, amount_in_cents, confirmed_at)
    VALUES (${id}, ${afterSale.refund}, ${afterSale.updatedAt})
  `);
  return null;
}

async function automaticRelease(
  tx: OrderTransaction,
  id: string,
  orderId: string,
) {
  await tx.execute(sql`
    SELECT v.id FROM product_variations v
    WHERE EXISTS (SELECT 1 FROM tiktok_after_sale_items a JOIN order_items i ON i.id = a.order_item_id
      WHERE a.after_sale_id = ${id} AND i.variation_id = v.id)
    ORDER BY v.id FOR NO KEY UPDATE
  `);
  await tx.execute(sql`
    WITH decided AS (
      INSERT INTO tiktok_after_sale_stock_decisions (after_sale_id, order_item_id, disposition)
      SELECT a.after_sale_id, a.order_item_id, 'released' FROM tiktok_after_sale_items a
      JOIN stock_reservations r ON r.order_item_id = a.order_item_id AND r.order_id = ${orderId} AND r.status = 'active'
      WHERE a.after_sale_id = ${id}
      ON CONFLICT (order_item_id) DO NOTHING RETURNING order_item_id
    )
    UPDATE stock_reservations SET status = 'released', resolved_at = now()
    WHERE status = 'active' AND order_item_id IN (SELECT order_item_id FROM decided)
  `);
}

export async function applyTikTokAfterSale(
  tx: OrderTransaction,
  connectionId: string,
  afterSale: AfterSale,
) {
  const order = await lockOrder(tx, connectionId, afterSale.orderId);
  const [previous] = await tx.execute<CaseRow>(sql`
    SELECT c.*, c.external_updated_at::text, r.amount_in_cents::text AS posted
    FROM tiktok_after_sales c LEFT JOIN tiktok_after_sale_refunds r ON r.after_sale_id = c.id
    WHERE c.connection_id = ${connectionId} AND c.kind = ${afterSale.kind} AND c.external_case_id = ${afterSale.id}
  `);
  if (previous && previous.order_id !== order.order_id)
    throw new TikTokAfterSaleError("UNMATCHED_AFTER_SALE_DETAIL");
  if (previous && !canReplace(previous, afterSale)) return;
  const fullCancellation =
    afterSale.kind === "cancellation" &&
    cancellationConfirmed(afterSale.status) &&
    order.external_status === "CANCELLED" &&
    afterSale.items.length === 0;
  const orderItems = await tx.execute<Item>(sql`
    SELECT id, external_line_item_id, variation_snapshot->>'externalSkuId' AS external_sku_id, quantity
    FROM order_items WHERE order_id = ${order.order_id}
  `);
  const byExternalId = new Map(
    orderItems.map((item) => [item.external_line_item_id, item]),
  );
  const items = fullCancellation
    ? orderItems.map((item) => ({ item, lineId: null, refund: null }))
    : afterSale.items.map((line) => {
        const item = byExternalId.get(line.orderLineId);
        if (!item || item.external_sku_id !== line.skuId)
          throw new TikTokAfterSaleError("AFTER_SALE_ITEM_NOT_MAPPED");
        return { item, lineId: line.id, refund: line.refund };
      });
  const [stored] = await tx.execute<{ id: string }>(sql`
    INSERT INTO tiktok_after_sales (connection_id, external_order_id, order_id, kind, external_case_id,
      external_status, external_type, external_updated_at, next_return_id, refund_total_in_cents, should_replenish_stock)
    VALUES (${connectionId}, ${afterSale.orderId}, ${order.order_id}, ${afterSale.kind}, ${afterSale.id},
      ${afterSale.status}, ${afterSale.type}, ${afterSale.updatedAt}, ${afterSale.nextReturnId}, ${afterSale.refund}, ${afterSale.replenish})
    ON CONFLICT (connection_id, kind, external_case_id) DO UPDATE SET
      external_status = excluded.external_status, external_type = excluded.external_type,
      external_updated_at = excluded.external_updated_at, next_return_id = excluded.next_return_id,
      refund_total_in_cents = excluded.refund_total_in_cents, should_replenish_stock = excluded.should_replenish_stock
    WHERE tiktok_after_sales.order_id = excluded.order_id RETURNING id
  `);
  if (!stored) throw new TikTokAfterSaleError("UNMATCHED_AFTER_SALE_DETAIL");
  const { id } = stored;
  const registered = await tx.execute<{
    order_item_id: string;
    external_line_id: string | null;
    refund_in_cents: string | null;
  }>(sql`
    SELECT order_item_id, external_line_id, refund_in_cents::text FROM tiktok_after_sale_items WHERE after_sale_id = ${id}
  `);
  const hasStockDecision =
    (
      await tx.execute(
        sql`SELECT 1 FROM tiktok_after_sale_stock_decisions WHERE after_sale_id = ${id} LIMIT 1`,
      )
    ).length > 0;
  const snapshotLocked =
    (previous?.posted != null || hasStockDecision) &&
    !(fullCancellation && !registered.length);
  if (snapshotLocked) {
    const matches =
      registered.length === items.length &&
      items.every(({ item, lineId, refund }) =>
        registered.some(
          (line) =>
            line.order_item_id === item.id &&
            (line.external_line_id === null ||
              line.external_line_id === lineId) &&
            (previous?.posted == null ||
              line.refund_in_cents === null ||
              Number(line.refund_in_cents) === refund),
        ),
      );
    if (!matches) {
      await tx.execute(
        sql`UPDATE tiktok_after_sales SET refund_issue = 'AFTER_SALE_ITEMS_CHANGED' WHERE id = ${id}`,
      );
      return;
    }
  }
  if (!snapshotLocked) {
    await tx.execute(
      sql`DELETE FROM tiktok_after_sale_items WHERE after_sale_id = ${id}`,
    );
    if (items.length)
      await tx.execute(sql`
      INSERT INTO tiktok_after_sale_items (after_sale_id, order_item_id, external_line_id, refund_in_cents)
      VALUES ${sql.join(
        items.map(
          ({ item, lineId, refund }) =>
            sql`(${id}, ${item.id}, ${lineId}, ${refund})`,
        ),
        sql`, `,
      )}
    `);
  } else if (previous?.posted == null) {
    for (const { item, refund } of items) {
      await tx.execute(sql`UPDATE tiktok_after_sale_items SET refund_in_cents = ${refund}
        WHERE after_sale_id = ${id} AND order_item_id = ${item.id}`);
    }
  }
  const issue = await postRefund(
    tx,
    id,
    order,
    afterSale,
    previous?.posted ?? null,
  );
  await tx.execute(
    sql`UPDATE tiktok_after_sales SET refund_issue = ${issue} WHERE id = ${id}`,
  );
  if (
    afterSale.kind === "cancellation" &&
    cancellationConfirmed(afterSale.status)
  ) {
    if (afterSale.replenish === true)
      await automaticRelease(tx, id, order.order_id);
    const cancelsOrder =
      order.external_status === "CANCELLED" ||
      (items.length > 0 && items.length === orderItems.length);
    if (cancelsOrder || items.length > 0) {
      await enqueueTikTokNotification(tx, {
        connectionId,
        kind: "tiktok_order_cancelled",
        key: cancelsOrder
          ? `order:${afterSale.orderId}`
          : `case:${afterSale.id}`,
        externalOrderId: afterSale.orderId,
        reference: cancelsOrder ? undefined : afterSale.id,
        reason: cancelsOrder ? undefined : "PARTIAL_CANCELLATION",
      });
    }
  }
}

export async function inspectTikTokAfterSaleItem(
  db: OrderDatabase,
  input: {
    orderId: string;
    afterSaleId: string;
    itemId: string;
    actorId: string;
    sellable: boolean;
    evidence: string;
  },
) {
  const evidence = input.evidence.trim();
  if (evidence.length < 5 || evidence.length > 200)
    throw new TikTokAfterSaleError("INVALID_AFTER_SALE_EVIDENCE");
  return db.transaction(async (tx) => {
    const [afterSale] = await tx.execute<
      CaseRow & { external_order_id: string }
    >(sql`
      SELECT id, connection_id, external_order_id, external_status, external_type, kind, next_return_id
      FROM tiktok_after_sales WHERE id = ${input.afterSaleId} AND order_id = ${input.orderId}
    `);
    if (!afterSale)
      throw new TikTokAfterSaleError("AFTER_SALE_ORDER_UNAVAILABLE");
    await lockOrder(tx, afterSale.connection_id, afterSale.external_order_id);
    const [current] = await tx.execute<
      CaseRow & { refund_issue: string | null }
    >(sql`
      SELECT kind, external_status, external_type, next_return_id, refund_issue FROM tiktok_after_sales WHERE id = ${afterSale.id}
    `);
    if (
      !current ||
      current.next_return_id ||
      current.refund_issue === "AFTER_SALE_ITEMS_CHANGED" ||
      (input.sellable &&
        current.external_status === "REJECT_RECEIVE_PACKAGE") ||
      !stockInspectionAllowed(
        current.kind,
        current.external_type,
        current.external_status,
      )
    ) {
      throw new TikTokAfterSaleError("AFTER_SALE_INSPECTION_UNAVAILABLE");
    }
    const [item] = await tx.execute<Item>(sql`
      SELECT i.id, i.variation_id, i.quantity, r.id AS reservation_id, r.status AS reservation_status
      FROM tiktok_after_sale_items a JOIN order_items i ON i.id = a.order_item_id
      JOIN stock_reservations r ON r.order_item_id = i.id AND r.order_id = i.order_id
      WHERE a.after_sale_id = ${afterSale.id} AND i.id = ${input.itemId} AND i.order_id = ${input.orderId}
    `);
    if (!item)
      throw new TikTokAfterSaleError("AFTER_SALE_RESERVATION_UNAVAILABLE");
    const [previous] = await tx.execute<{ disposition: string }>(sql`
      SELECT disposition FROM tiktok_after_sale_stock_decisions WHERE order_item_id = ${item.id}
    `);
    if (previous) {
      if (input.sellable === (previous.disposition !== "unfit"))
        return "duplicate";
      throw new TikTokAfterSaleError("AFTER_SALE_ALREADY_INSPECTED");
    }
    if (
      item.reservation_status !== "active" &&
      item.reservation_status !== "consumed"
    ) {
      throw new TikTokAfterSaleError("AFTER_SALE_RESERVATION_UNAVAILABLE");
    }
    await tx.execute(
      sql`SELECT id FROM product_variations WHERE id = ${item.variation_id} FOR NO KEY UPDATE`,
    );
    const disposition = input.sellable
      ? item.reservation_status === "active"
        ? "released"
        : "restocked"
      : "unfit";
    const [decision] = await tx.execute<{ id: string }>(sql`
      INSERT INTO tiktok_after_sale_stock_decisions (after_sale_id, order_item_id, actor_id, disposition, evidence)
      VALUES (${afterSale.id}, ${item.id}, ${input.actorId}, ${disposition}, ${evidence}) RETURNING id
    `);
    if (item.reservation_status === "active") {
      await tx.execute(sql`UPDATE stock_reservations SET status = ${input.sellable ? "released" : "consumed"},
        resolved_at = now() WHERE id = ${item.reservation_id}`);
    }
    const delta =
      disposition === "restocked"
        ? item.quantity
        : disposition === "unfit" && item.reservation_status === "active"
          ? -item.quantity
          : 0;
    if (delta !== 0) {
      await tx.execute(sql`SELECT set_config('collab.tiktok_after_sale_stock_decision', ${decision.id}, true),
        set_config('collab.tiktok_stock_reservation_id', ${item.reservation_id}, true)`);
      const [changed] = await tx.execute(sql`
        UPDATE tiktok_stock_allocations SET held_quantity = held_quantity + ${delta},
          state = CASE WHEN held_quantity + ${delta} = 0 THEN 'closed' ELSE 'review' END,
          divergence = 'AFTER_SALE_REVIEW', observed_available = NULL, observed_committed = NULL, observed_at = NULL,
          next_attempt_at = now(), attempts = 0
        WHERE variation_id = ${item.variation_id} AND connection_id = ${afterSale.connection_id}
          AND claim_id IS NULL AND state <> 'pending_publish'
          AND held_quantity + ${delta} BETWEEN 0 AND 999999 RETURNING variation_id
      `);
      if (!changed)
        throw new TikTokAfterSaleError("AFTER_SALE_ALLOCATION_UNAVAILABLE");
    }
    return "applied";
  });
}

export async function refreshTikTokAfterSales(
  db: OrderDatabase,
  access: OrderImportAccess,
  orderId: string,
) {
  const [link] = await db.execute<{ external_order_id: string }>(sql`
    SELECT external_order_id FROM sales_channel_orders
    WHERE order_id = ${orderId} AND connection_id = ${access.connectionId}
  `);
  if (!link) throw new TikTokAfterSaleError("AFTER_SALE_ORDER_UNAVAILABLE");
  const [cancellations, returns] = await Promise.all([
    searchTikTokAfterSales(access, "cancellation", {
      orderId: link.external_order_id,
    }),
    searchTikTokAfterSales(access, "return", {
      orderId: link.external_order_id,
    }),
  ]);
  await db.transaction(async (tx) => {
    const [active] = await tx.execute(sql`
      SELECT id FROM sales_channel_connections WHERE id = ${access.connectionId} AND status = 'active' FOR SHARE
    `);
    if (!active) throw new TikTokAfterSaleError("AFTER_SALE_ORDER_UNAVAILABLE");
    for (const afterSale of [...cancellations, ...returns].sort((left, right) =>
      left.updatedAt.localeCompare(right.updatedAt),
    )) {
      await applyTikTokAfterSale(tx, access.connectionId, afterSale);
    }
  });
}

export async function readTikTokAfterSales(db: OrderDatabase, orderId: string) {
  const [schema] = await db.execute<{ available: boolean }>(sql`
    SELECT to_regclass('public.tiktok_after_sales') IS NOT NULL AS available
  `);
  if (!schema.available) return null;
  const [cases, items] = await Promise.all([
    db.execute<{
      id: string;
      kind: AfterSaleKind;
      external_case_id: string;
      external_type: string;
      external_status: string;
      next_return_id: string | null;
      refund_issue: string | null;
      posted: string | null;
    }>(sql`
      SELECT c.id, c.kind, c.external_case_id, c.external_type, c.external_status, c.next_return_id,
        c.refund_issue, r.amount_in_cents::text AS posted
      FROM tiktok_after_sales c LEFT JOIN tiktok_after_sale_refunds r ON r.after_sale_id = c.id
      WHERE c.order_id = ${orderId} ORDER BY c.external_updated_at DESC, c.id
    `),
    db.execute<{
      case_id: string;
      item_id: string;
      product_name: string;
      sku: string;
      stock: string | null;
      refund: string | null;
      decision: string | null;
      evidence: string | null;
    }>(sql`
      SELECT c.id AS case_id, i.id AS item_id, i.product_name, i.sku, r.status AS stock,
        a.refund_in_cents::text AS refund, d.disposition AS decision, d.evidence
      FROM tiktok_after_sales c JOIN tiktok_after_sale_items a ON a.after_sale_id = c.id
      JOIN order_items i ON i.id = a.order_item_id
      LEFT JOIN stock_reservations r ON r.order_item_id = i.id
      LEFT JOIN tiktok_after_sale_stock_decisions d ON d.order_item_id = i.id
      WHERE c.order_id = ${orderId} ORDER BY i.sku, i.id
    `),
  ]);
  return {
    cases,
    items,
    refunded: cases.reduce(
      (total, value) => total + Number(value.posted ?? 0),
      0,
    ),
  };
}
