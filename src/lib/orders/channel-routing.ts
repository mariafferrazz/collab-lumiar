export const ORDER_CHANNEL_ROUTING = {
  site: { payment: "mercado_pago", logistics: "melhor_envio" },
  tiktok_shop: { payment: "tiktok_shop", logistics: "tiktok_authorized" },
} as const;

export type SalesChannel = keyof typeof ORDER_CHANNEL_ROUTING;

export function readSalesChannelFilter(value: unknown): SalesChannel | null {
  return value === "site" || value === "tiktok_shop" ? value : null;
}

export function orderChannelForBuyer(customerUserId: string | null) {
  return customerUserId === null ? "tiktok_shop" : "site";
}
