import "server-only";

import type { OrderImportAccess } from "./order-detail";

export type AfterSaleKind = "cancellation" | "return";
export type AfterSaleLine = {
  id: string;
  orderLineId: string;
  skuId: string;
  refund: number | null;
};
export type AfterSale = {
  id: string;
  orderId: string;
  kind: AfterSaleKind;
  type: string;
  status: string;
  updatedAt: string;
  nextReturnId: string | null;
  replenish: boolean | null;
  refund: number | null;
  items: AfterSaleLine[];
};

export class TikTokAfterSaleError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TikTokAfterSaleError("INVALID_AFTER_SALE_DETAIL");
  }
  return value as Record<string, unknown>;
}

function identifier(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9]{1,19}$/.test(value) ||
    /^0+$/.test(value) ||
    BigInt(value) > BigInt("9223372036854775807")
  ) {
    throw new TikTokAfterSaleError("INVALID_AFTER_SALE_ID");
  }
  return value;
}

function code(value: unknown, max: number): string {
  if (
    typeof value !== "string" ||
    !/^[A-Z][A-Z0-9_]*$/.test(value) ||
    value.length > max
  ) {
    throw new TikTokAfterSaleError("INVALID_AFTER_SALE_DETAIL");
  }
  return value;
}

function refundCents(value: unknown) {
  if (value == null) return null;
  const { currency, refund_total } = record(value);
  if (
    currency !== "BRL" ||
    typeof refund_total !== "string" ||
    !/^\d{1,12}(?:\.\d{1,2})?$/.test(refund_total)
  ) {
    throw new TikTokAfterSaleError("INVALID_AFTER_SALE_AMOUNT");
  }
  const [integer, fraction = ""] = refund_total.split(".");
  return Number(integer) * 100 + Number(fraction.padEnd(2, "0"));
}

export function cancellationConfirmed(status: string) {
  return (
    status === "CANCELLATION_REQUEST_SUCCESS" ||
    status === "CANCELLATION_REQUEST_COMPLETE"
  );
}

export function refundCompleted(
  kind: AfterSaleKind,
  status: string,
  type: string,
) {
  return kind === "cancellation"
    ? status === "CANCELLATION_REQUEST_COMPLETE"
    : status === "RETURN_OR_REFUND_REQUEST_COMPLETE" &&
        (type === "REFUND" || type === "RETURN_AND_REFUND");
}

export function stockInspectionAllowed(
  kind: AfterSaleKind,
  type: string,
  status: string,
) {
  return kind === "cancellation"
    ? cancellationConfirmed(status)
    : type === "RETURN_AND_REFUND" &&
        [
          "BUYER_SHIPPED_ITEM",
          "RETURN_OR_REFUND_REQUEST_SUCCESS",
          "RETURN_OR_REFUND_REQUEST_COMPLETE",
          "REJECT_RECEIVE_PACKAGE",
        ].includes(status);
}

function parseCase(kind: AfterSaleKind, value: unknown): AfterSale {
  const row = record(value);
  const prefix = kind === "cancellation" ? "cancel" : "return";
  const rawItems = row[`${prefix}_line_items`] ?? [];
  if (!Array.isArray(rawItems))
    throw new TikTokAfterSaleError("INVALID_AFTER_SALE_ITEMS");
  const items = rawItems.map((value): AfterSaleLine => {
    const line = record(value);
    const nested = line[`${prefix}_sub_line_items`];
    if (Array.isArray(nested) && nested.length)
      throw new TikTokAfterSaleError("UNSUPPORTED_AFTER_SALE_BUNDLE");
    return {
      id: identifier(line[`${prefix}_line_item_id`]),
      orderLineId: identifier(line.order_line_item_id),
      skuId: identifier(line.sku_id),
      refund: refundCents(line.refund_amount),
    };
  });
  if (
    new Set(items.map((item) => item.id)).size !== items.length ||
    new Set(items.map((item) => item.orderLineId)).size !== items.length
  )
    throw new TikTokAfterSaleError("INVALID_AFTER_SALE_ITEMS");
  if (
    typeof row.update_time !== "number" ||
    !Number.isSafeInteger(row.update_time) ||
    row.update_time <= 0 ||
    row.update_time > 253402300799
  )
    throw new TikTokAfterSaleError("INVALID_AFTER_SALE_TIMESTAMP");
  return {
    id: identifier(row[`${prefix}_id`]),
    orderId: identifier(row.order_id),
    kind,
    type: code(row[`${prefix}_type`], 32),
    status: code(row[`${prefix}_status`], 80),
    updatedAt: new Date(row.update_time * 1000).toISOString(),
    nextReturnId:
      row.next_return_id && row.next_return_id !== "0"
        ? identifier(row.next_return_id)
        : null,
    replenish:
      typeof row.should_replenish_stock === "boolean"
        ? row.should_replenish_stock
        : null,
    refund: refundCents(row.refund_amount),
    items,
  };
}

export async function searchTikTokAfterSales(
  access: OrderImportAccess,
  kind: AfterSaleKind,
  filter: { caseId: string } | { orderId: string },
) {
  const cancellation = kind === "cancellation";
  const body =
    "caseId" in filter
      ? {
          [cancellation ? "cancel_ids" : "return_ids"]: [
            identifier(filter.caseId),
          ],
        }
      : { order_ids: [identifier(filter.orderId)] };
  const cases: AfterSale[] = [];
  for await (const { data } of access.provider.paginate(
    cancellation ? "searchCancellations" : "searchReturns",
    {
      accessToken: access.accessToken,
      query: {
        shop_cipher: access.shopCipher,
        page_size: 50,
        sort_field: "update_time",
        sort_order: "ASC",
      },
      body,
      maxPages: 20,
    },
  )) {
    const items =
      record(data)[cancellation ? "cancellations" : "return_orders"] ?? [];
    if (!Array.isArray(items))
      throw new TikTokAfterSaleError("INVALID_AFTER_SALE_DETAIL");
    for (const raw of items) {
      const row = parseCase(kind, raw);
      if (
        "caseId" in filter
          ? row.id !== filter.caseId
          : row.orderId !== filter.orderId
      ) {
        throw new TikTokAfterSaleError("UNMATCHED_AFTER_SALE_DETAIL");
      }
      cases.push(row);
    }
  }
  return cases;
}
