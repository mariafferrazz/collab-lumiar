import "server-only";

import type { OrderStatus } from "@/db/schema/enums";
import type { createTikTokShopClient } from "./client";

export const tiktokOrderStatuses = {
  UNPAID: { local: "awaiting_payment", rank: 0 },
  ON_HOLD: { local: "paid", rank: 1 },
  AWAITING_SHIPMENT: { local: "preparing_shipment", rank: 2 },
  PARTIALLY_SHIPPING: { local: "preparing_shipment", rank: 3 },
  AWAITING_COLLECTION: { local: "preparing_shipment", rank: 4 },
  IN_TRANSIT: { local: "shipped", rank: 5 },
  DELIVERED: { local: "delivered", rank: 6 },
  COMPLETED: { local: "delivered", rank: 7 },
  CANCELLED: { local: "cancelled", rank: 8 },
} as const satisfies Record<string, { local: OrderStatus; rank: number }>;

export type TikTokOrderStatus = keyof typeof tiktokOrderStatuses;
export type OrderImportAccess = {
  connectionId: string;
  accessToken: string;
  shopCipher: string;
  provider: ReturnType<typeof createTikTokShopClient>;
};

export class TikTokOrderImportError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TikTokOrderImportError("INVALID_ORDER_DETAIL");
  }
  return value as Record<string, unknown>;
}

function identifier(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,160}$/.test(value)) {
    throw new TikTokOrderImportError("INVALID_ORDER_IDENTIFIER");
  }
  return value;
}

function optionalTimestamp(value: unknown) {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > 253402300799
  ) {
    return null;
  }
  return new Date(value * 1000).toISOString();
}

function timestamp(value: unknown) {
  const parsed = optionalTimestamp(value);
  if (!parsed) throw new TikTokOrderImportError("INVALID_ORDER_TIMESTAMP");
  return parsed;
}

function cents(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) {
    throw new TikTokOrderImportError("INVALID_ORDER_AMOUNT");
  }
  const [integer, fraction = ""] = value.split(".");
  return Number(integer) * 100 + Number(fraction.padEnd(2, "0"));
}

function lineDisposition(
  order: TikTokOrderStatus,
  line: Record<string, unknown>,
) {
  if (
    line.display_status === "IN_TRANSIT" ||
    line.display_status === "DELIVERED" ||
    line.display_status === "COMPLETED" ||
    line.package_status === "FULFILLING" ||
    line.package_status === "COMPLETED"
  )
    return "consumed";
  if (order === "CANCELLED" || line.display_status === "CANCELLED")
    return "released";
  if (order === "IN_TRANSIT" || order === "DELIVERED" || order === "COMPLETED")
    return "consumed";
  return "active";
}

export async function readTikTokOrderSnapshot(
  access: OrderImportAccess,
  orderId: string,
) {
  const { data } = await access.provider.request("getOrders", {
    accessToken: access.accessToken,
    query: { shop_cipher: access.shopCipher, ids: identifier(orderId) },
  });
  const { orders } = object(data);
  if (!Array.isArray(orders) || orders.length !== 1) {
    throw new TikTokOrderImportError("ORDER_DETAIL_NOT_AVAILABLE");
  }
  const order = object(orders[0]);
  if (
    order.id !== orderId ||
    typeof order.status !== "string" ||
    !Object.hasOwn(tiktokOrderStatuses, order.status)
  ) {
    throw new TikTokOrderImportError("INVALID_ORDER_DETAIL");
  }
  return order;
}

export async function getTikTokOrderDetail(
  access: OrderImportAccess,
  orderId: string,
) {
  const order = await readTikTokOrderSnapshot(access, orderId);
  const status = order.status as TikTokOrderStatus;
  const payment = object(order.payment);
  if (payment.currency !== "BRL")
    throw new TikTokOrderImportError("UNSUPPORTED_CURRENCY");
  if (
    order.fulfillment_type &&
    order.fulfillment_type !== "FULFILLMENT_BY_SELLER"
  ) {
    throw new TikTokOrderImportError("UNSUPPORTED_FULFILLMENT");
  }
  if (!Array.isArray(order.line_items) || !order.line_items.length) {
    throw new TikTokOrderImportError("ORDER_LINES_NOT_AVAILABLE");
  }
  const lines = order.line_items.map((value) => {
    const line = object(value);
    if (
      Array.isArray(line.combined_listing_skus) &&
      line.combined_listing_skus.length
    ) {
      throw new TikTokOrderImportError("UNSUPPORTED_BUNDLE");
    }
    return {
      id: identifier(line.id),
      skuId: identifier(line.sku_id),
      productId: identifier(line.product_id),
      unitPrice: cents(line.sale_price),
      originalPrice: cents(line.original_price),
      sellerDiscount:
        line.seller_discount === undefined ? null : cents(line.seller_discount),
      platformDiscount:
        line.platform_discount === undefined
          ? null
          : cents(line.platform_discount),
      stock: lineDisposition(status, line),
    };
  });
  if (new Set(lines.map(({ id }) => id)).size !== lines.length) {
    throw new TikTokOrderImportError("DUPLICATE_ORDER_LINE");
  }
  const createdAt = timestamp(order.create_time);
  const updatedAt = timestamp(order.update_time);
  if (createdAt > updatedAt)
    throw new TikTokOrderImportError("INVALID_ORDER_TIMESTAMP");
  return {
    status,
    lines,
    createdAt,
    updatedAt,
    notificationFulfillmentEligible:
      order.fulfillment_type === "FULFILLMENT_BY_SELLER" &&
      order.is_buyer_request_cancel !== true,
    dispatchSlaAt: optionalTimestamp(order.rts_sla_time),
    collectionSlaAt: optionalTimestamp(order.tts_sla_time),
    warehouseId: order.warehouse_id ? identifier(order.warehouse_id) : null,
    paidAt: order.paid_time ? timestamp(order.paid_time) : null,
    merchandise: cents(payment.sub_total),
    shipping: cents(payment.shipping_fee),
    total: cents(payment.total_amount),
  };
}

export type TikTokOrderDetail = Awaited<
  ReturnType<typeof getTikTokOrderDetail>
>;
