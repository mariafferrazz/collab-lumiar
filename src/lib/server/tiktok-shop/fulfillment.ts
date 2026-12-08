import "server-only";

import { sql } from "drizzle-orm";
import {
  ORDER_CHANNEL_ROUTING,
  orderChannelForBuyer,
} from "@/lib/orders/channel-routing";
import type { OrderDatabase } from "@/lib/orders/repository";
import { getOptionalServerEnvironmentVariable } from "@/lib/server/env";
import {
  attachShippingProfiles,
  type quoteKnownMelhorEnvioPackage,
} from "@/lib/server/shipping";
import { buildShippingVolumes } from "@/lib/shipping/packing";
import { normalizeBrazilianPostalCode } from "@/lib/shipping/validation";
import {
  isTikTokLogisticsEnabled,
  isTikTokShopAuthorizationEnabled,
  readTikTokShopTarget,
  type TikTokShopTarget,
} from "./authorization-settings";
import {
  type OrderImportAccess,
  readTikTokOrderSnapshot,
} from "./order-detail";

type LoadAccess = () => Promise<OrderImportAccess>;
export type TikTokLogisticsConfirmation = TikTokShopTarget & {
  mode: "TIKTOK" | "SELLER";
};
type Link = {
  connection_id: string;
  external_order_id: string;
  shop_id: string;
  environment: string;
  last_seen: string | null;
};
type Approval = {
  shopId: string;
  environment: "production" | "sandbox";
  warehouseId: string;
  deliveryOptionId: string;
  shippingProviderId: string;
  melhorEnvioServiceId: string;
  originPostalCode: string;
  approvalReference: string;
  expiresAt: string;
};

export class TikTokFulfillmentError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export function fulfillmentRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}
const record = fulfillmentRecord;

export function isMarketplacePackageId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{1,160}$/.test(value);
}

export function readTikTokLogisticsConfirmation(
  raw: string | undefined,
  target: TikTokShopTarget,
): TikTokLogisticsConfirmation | null {
  try {
    const { shopId, environment, mode, confirmationReference } = record(
      JSON.parse(raw ?? "null"),
    );
    if (
      !isMarketplacePackageId(shopId) ||
      shopId !== target.externalShopId ||
      environment !== target.environment ||
      (mode !== "TIKTOK" && mode !== "SELLER") ||
      typeof confirmationReference !== "string" ||
      confirmationReference.trim().length < 5 ||
      confirmationReference.length > 500
    ) {
      return null;
    }
    return { ...target, mode };
  } catch {
    return null;
  }
}

export function configuredTikTokLogisticsConfirmation() {
  if (!isTikTokShopAuthorizationEnabled() || !isTikTokLogisticsEnabled()) {
    return null;
  }
  try {
    return readTikTokLogisticsConfirmation(
      getOptionalServerEnvironmentVariable(
        "TIKTOK_SHOP_LOGISTICS_CONFIRMATION",
      ),
      readTikTokShopTarget(),
    );
  } catch {
    return null;
  }
}

export function readMelhorEnvioTikTokApproval(
  raw: string | undefined,
): Approval | null {
  let value: Record<string, unknown>;
  try {
    value = record(JSON.parse(raw ?? "{}"));
  } catch {
    return null;
  }
  const {
    shopId,
    environment,
    warehouseId,
    deliveryOptionId,
    shippingProviderId,
    melhorEnvioServiceId,
    originPostalCode,
    approvalReference,
    expiresAt,
  } = value;
  if (
    !isMarketplacePackageId(shopId) ||
    (environment !== "production" && environment !== "sandbox") ||
    !isMarketplacePackageId(warehouseId) ||
    !isMarketplacePackageId(deliveryOptionId) ||
    !isMarketplacePackageId(shippingProviderId) ||
    typeof melhorEnvioServiceId !== "string" ||
    !/^\d+:\d+$/.test(melhorEnvioServiceId) ||
    typeof originPostalCode !== "string" ||
    !/^\d{8}$/.test(originPostalCode) ||
    typeof approvalReference !== "string" ||
    approvalReference.trim().length < 5 ||
    typeof expiresAt !== "string" ||
    !Number.isFinite(Date.parse(expiresAt)) ||
    Date.parse(expiresAt) <= Date.now()
  )
    return null;
  return {
    shopId,
    environment,
    warehouseId,
    deliveryOptionId,
    shippingProviderId,
    melhorEnvioServiceId,
    originPostalCode,
    approvalReference,
    expiresAt,
  };
}

export function configuredMelhorEnvioTikTokApproval() {
  const approval = readMelhorEnvioTikTokApproval(
    getOptionalServerEnvironmentVariable(
      "TIKTOK_SHOP_MELHOR_ENVIO_AUTHORIZATION",
    ),
  );
  return approval?.environment ===
    getOptionalServerEnvironmentVariable("MELHOR_ENVIO_ENVIRONMENT")
    ? approval
    : null;
}

async function readMarketplaceOrder(
  db: OrderDatabase,
  loadAccess: LoadAccess,
  orderId: string,
  confirmation: TikTokLogisticsConfirmation | null,
) {
  if (!confirmation) throw new TikTokFulfillmentError("LOGISTICS_UNCONFIRMED");
  const [order] = await db.execute<{
    customer_user_id: string | null;
    payment_provider: string | null;
    status: string;
  }>(sql`
    SELECT customer_user_id, payment_provider, status FROM orders WHERE id = ${orderId}
  `);
  if (
    !order ||
    ORDER_CHANNEL_ROUTING[orderChannelForBuyer(order.customer_user_id)]
      .payment !== "tiktok_shop" ||
    order.payment_provider !== "tiktok_shop"
  )
    throw new TikTokFulfillmentError("WRONG_ORDER_CHANNEL");
  const [link] = await db.execute<Link>(sql`
    SELECT c.id AS connection_id, c.external_shop_id AS shop_id, c.environment, m.external_order_id, m.remote_updated_at::text AS last_seen
    FROM sales_channel_orders m JOIN sales_channel_connections c ON c.id = m.connection_id
    WHERE m.order_id = ${orderId} AND c.channel_code = 'tiktok_shop' AND c.status = 'active'
  `);
  if (!link)
    throw new TikTokFulfillmentError("MARKETPLACE_CONNECTION_UNAVAILABLE");
  if (
    link.shop_id !== confirmation.externalShopId ||
    link.environment !== confirmation.environment
  )
    throw new TikTokFulfillmentError("LOGISTICS_UNCONFIRMED");
  const access = await loadAccess();
  if (access.connectionId !== link.connection_id)
    throw new TikTokFulfillmentError("WRONG_MARKETPLACE_SHOP");
  const remote = await readTikTokOrderSnapshot(access, link.external_order_id);
  if (remote.shipping_type !== confirmation.mode)
    throw new TikTokFulfillmentError("SHIPPING_MODE_MISMATCH");
  const ids = Array.isArray(remote.packages)
    ? remote.packages
        .map((value) => record(value).id)
        .filter(isMarketplacePackageId)
    : [];
  const actionable =
    order.status !== "cancelled" &&
    canProcessOrder(remote) &&
    typeof remote.update_time === "number" &&
    Number.isSafeInteger(remote.update_time) &&
    remote.update_time > 0 &&
    remote.update_time <= 253402300799 &&
    (!link.last_seen ||
      remote.update_time * 1000 >= Date.parse(link.last_seen));
  return { access, link, remote, ids: [...new Set(ids)], actionable };
}

function canProcessOrder(remote: Record<string, unknown>) {
  const status = remote.status;
  return (
    remote.fulfillment_type === "FULFILLMENT_BY_SELLER" &&
    remote.is_buyer_request_cancel !== true &&
    (status === "AWAITING_SHIPMENT" ||
      status === "PARTIALLY_SHIPPING" ||
      status === "AWAITING_COLLECTION")
  );
}

export async function readTikTokFulfillment(
  db: OrderDatabase,
  loadAccess: LoadAccess,
  orderId: string,
  confirmation: TikTokLogisticsConfirmation | null,
) {
  const context = await readMarketplaceOrder(
    db,
    loadAccess,
    orderId,
    confirmation,
  );
  const { remote, ids, actionable } = context;
  const mode = remote.shipping_type === "TIKTOK" ? "platform" : "seller";
  const packages = await Promise.allSettled(
    ids.map(async (id) => {
      const pack = await fetchMarketplacePackage(context, id);
      return {
        id,
        status: displayField(pack.package_status, 40),
        subStatus: displayField(pack.package_sub_status, 40),
        carrier: displayField(pack.shipping_provider_name, 120),
        tracking: displayField(pack.tracking_number, 80),
        handover: displayField(pack.handover_method, 20),
        pickupSlot: readTikTokPickupSlot(pack.pickup_slot),
        dispatchable: canDispatchPackage(context, pack),
        labelReady: actionable && canReadLabel(mode === "platform", pack),
        quotable:
          actionable &&
          pack.package_status === "TO_FULFILL" &&
          !pack.tracking_number,
      };
    }),
  );
  return {
    mode,
    packages: packages.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    ),
    unavailablePackages: packages.filter(
      (result) => result.status === "rejected",
    ).length,
    invoiceReady: canDispatchInvoice(remote),
    link: context.link,
  };
}

function displayField(value: unknown, length: number) {
  return typeof value === "string" ? value.trim().slice(0, length) : "";
}

export function readTikTokPickupSlot(value: unknown) {
  const { start_time, end_time } = record(value);
  if (
    typeof start_time !== "number" ||
    typeof end_time !== "number" ||
    !Number.isSafeInteger(start_time) ||
    !Number.isSafeInteger(end_time) ||
    start_time <= 0 ||
    end_time <= start_time ||
    end_time > 253402300799
  )
    return null;
  return { start_time, end_time };
}

type FulfillmentContext = Awaited<ReturnType<typeof readMarketplaceOrder>>;

function canDispatchInvoice(remote: Record<string, unknown>) {
  return (
    remote.need_upload_invoice === "NO_NEED" ||
    remote.need_upload_invoice === "INVOICE_UPLOADED"
  );
}

export function canDispatchPackage(
  context: FulfillmentContext,
  pack: Record<string, unknown>,
) {
  return (
    context.actionable &&
    canDispatchInvoice(context.remote) &&
    pack.package_status === "TO_FULFILL" &&
    pack.package_sub_status === "STOCKING" &&
    (pack.shipping_type === "TIKTOK" || !pack.tracking_number)
  );
}

export async function readMarketplacePackage(
  db: OrderDatabase,
  loadAccess: LoadAccess,
  orderId: string,
  packageId: string,
  confirmation: TikTokLogisticsConfirmation | null,
) {
  if (!isMarketplacePackageId(packageId))
    throw new TikTokFulfillmentError("PACKAGE_UNAVAILABLE");
  const context = await readMarketplaceOrder(
    db,
    loadAccess,
    orderId,
    confirmation,
  );
  const pack = await fetchMarketplacePackage(context, packageId);
  return { ...context, pack };
}

async function fetchMarketplacePackage(
  context: FulfillmentContext,
  packageId: string,
) {
  if (!context.ids.includes(packageId)) {
    throw new TikTokFulfillmentError("PACKAGE_UNAVAILABLE");
  }
  return readTikTokPackageObservation(
    context.access,
    context.link.external_order_id,
    packageId,
    context.remote.shipping_type,
  );
}

export async function readTikTokPackageObservation(
  access: OrderImportAccess,
  externalOrderId: string,
  packageId: string,
  expectedMode: unknown,
) {
  const { data } = await access.provider.request("getPackageDetail", {
    params: { package_id: packageId },
    accessToken: access.accessToken,
    query: { shop_cipher: access.shopCipher },
  });
  const pack = record(data);
  if (
    pack.package_id !== packageId ||
    !Array.isArray(pack.orders) ||
    pack.orders.length !== 1 ||
    record(pack.orders[0]).id !== externalOrderId ||
    expectedMode !== pack.shipping_type
  ) {
    throw new TikTokFulfillmentError("PACKAGE_UNAVAILABLE");
  }
  return pack;
}

export async function readTikTokTracking(
  db: OrderDatabase,
  loadAccess: LoadAccess,
  orderId: string,
  confirmation: TikTokLogisticsConfirmation | null,
) {
  const { access, link } = await readMarketplaceOrder(
    db,
    loadAccess,
    orderId,
    confirmation,
  );
  const { data } = await access.provider.request("getOrderTracking", {
    params: { order_id: link.external_order_id },
    accessToken: access.accessToken,
    query: { shop_cipher: access.shopCipher },
  });
  const tracking = record(data).tracking;
  if (!Array.isArray(tracking)) return [];
  const events = new Map<
    string,
    { id: string; description: string; time: number }
  >();
  for (const value of tracking) {
    const event = record(value);
    const description = displayField(event.description, 240);
    const time = event.update_time_millis;
    if (
      description &&
      typeof time === "number" &&
      Number.isSafeInteger(time) &&
      time > 0 &&
      time < 253402300800000
    ) {
      const id = `${time}:${description}`;
      events.set(id, { id, description, time });
    }
  }
  return [...events.values()].sort((a, b) => b.time - a.time).slice(0, 15);
}

const labelDomains = [
  "tiktokglobalshop.com",
  "tiktokshop.com",
  "tiktok.com",
  "bytedance.net",
  "ibytedtos.com",
  "tiktokcdn.com",
];

function officialLabelUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 8_192)
    throw new TikTokFulfillmentError("LABEL_UNAVAILABLE");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TikTokFulfillmentError("LABEL_UNAVAILABLE");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !labelDomains.some(
      (domain) =>
        url.hostname === domain || url.hostname.endsWith(`.${domain}`),
    )
  ) {
    throw new TikTokFulfillmentError("LABEL_UNAVAILABLE");
  }
  return url.href;
}

export async function readTikTokShippingLabel(
  db: OrderDatabase,
  loadAccess: LoadAccess,
  orderId: string,
  packageId: string,
  confirmation: TikTokLogisticsConfirmation | null,
) {
  const { access, pack, actionable } = await readMarketplacePackage(
    db,
    loadAccess,
    orderId,
    packageId,
    confirmation,
  );
  if (!actionable) throw new TikTokFulfillmentError("PACKAGE_UNAVAILABLE");
  if (!canReadLabel(pack.shipping_type === "TIKTOK", pack)) {
    throw new TikTokFulfillmentError("LABEL_NOT_READY");
  }
  const { data } = await access.provider.request("getShippingDocuments", {
    params: { package_id: packageId },
    accessToken: access.accessToken,
    query: { shop_cipher: access.shopCipher, document_type: "SHIPPING_LABEL" },
  });
  return officialLabelUrl(record(data).doc_url);
}

function canReadLabel(tiktokShipping: boolean, pack: Record<string, unknown>) {
  return (
    tiktokShipping &&
    pack.package_status === "PROCESSING" &&
    pack.package_sub_status === "RTS"
  );
}

export async function readTikTokShippingProviders(
  access: OrderImportAccess,
  deliveryOptionId: string,
) {
  const { data } = await access.provider.request("getShippingProviders", {
    params: { delivery_option_id: deliveryOptionId },
    accessToken: access.accessToken,
    query: {
      shop_cipher: access.shopCipher,
      warehouse_region: "BR",
      buyer_region: "BR",
    },
  });
  const carriers = record(data).shipping_providers;
  if (!Array.isArray(carriers)) return [];
  return carriers.flatMap((value) => {
    const { id, name } = record(value);
    return isMarketplacePackageId(id)
      ? [{ id, name: displayField(name, 120) }]
      : [];
  });
}

export async function quoteTikTokSellerPackage(
  db: OrderDatabase,
  loadAccess: LoadAccess,
  orderId: string,
  packageId: string,
  approval: Approval | null,
  quote: typeof quoteKnownMelhorEnvioPackage,
  confirmation: TikTokLogisticsConfirmation | null,
) {
  if (!approval || Date.parse(approval.expiresAt) <= Date.now())
    throw new TikTokFulfillmentError("MELHOR_ENVIO_NOT_AUTHORIZED");
  const { access, remote, pack, link, actionable } =
    await readMarketplacePackage(
      db,
      loadAccess,
      orderId,
      packageId,
      confirmation,
    );
  if (!actionable) throw new TikTokFulfillmentError("PACKAGE_UNAVAILABLE");
  if (
    pack.shipping_type !== "SELLER" ||
    pack.package_status !== "TO_FULFILL" ||
    pack.tracking_number ||
    link.shop_id !== approval.shopId ||
    link.environment !== approval.environment ||
    remote.warehouse_id !== approval.warehouseId ||
    pack.delivery_option_id !== approval.deliveryOptionId ||
    (pack.shipping_provider_id &&
      pack.shipping_provider_id !== approval.shippingProviderId)
  ) {
    throw new TikTokFulfillmentError("MELHOR_ENVIO_NOT_AUTHORIZED");
  }
  const destination = record(pack.recipient_address);
  if (
    destination.region_code !== "BR" ||
    typeof destination.postal_code !== "string"
  ) {
    throw new TikTokFulfillmentError("MELHOR_ENVIO_PACKAGE_INCOMPATIBLE");
  }
  const postalCode = normalizeBrazilianPostalCode(destination.postal_code);
  const carriers = await readTikTokShippingProviders(
    access,
    approval.deliveryOptionId,
  );
  if (!carriers.some(({ id }) => id === approval.shippingProviderId)) {
    throw new TikTokFulfillmentError("MELHOR_ENVIO_NOT_AUTHORIZED");
  }
  const lineIds = pack.order_line_item_ids;
  if (
    !Array.isArray(lineIds) ||
    !lineIds.length ||
    lineIds.length > 100 ||
    !lineIds.every(isMarketplacePackageId) ||
    new Set(lineIds).size !== lineIds.length
  )
    throw new TikTokFulfillmentError("MELHOR_ENVIO_PACKAGE_INCOMPATIBLE");
  const items = await db.execute<{
    productId: string;
    variationId: string;
    quantity: number;
    unitPrice: string;
  }>(sql`
    SELECT product_id AS "productId", variation_id AS "variationId", quantity, unit_price_in_cents::text AS "unitPrice"
    FROM order_items WHERE order_id = ${orderId}
      AND external_line_item_id IN (${sql.join(
        lineIds.map((line) => sql`${line}`),
        sql`, `,
      )})
  `);
  if (items.length !== lineIds.length)
    throw new TikTokFulfillmentError("MELHOR_ENVIO_PACKAGE_INCOMPATIBLE");
  const profiles = await attachShippingProfiles(
    db,
    items.map(({ unitPrice, ...item }) => ({
      ...item,
      unitPriceInCents: Number(unitPrice),
    })),
  );
  const volumes = buildShippingVolumes(profiles);
  if (volumes.length !== 1)
    throw new TikTokFulfillmentError("MELHOR_ENVIO_PACKAGE_INCOMPATIBLE");
  const options = await quote({
    volumes,
    originPostalCode: approval.originPostalCode,
    destinationPostalCode: postalCode,
  });
  const approved = options.find(
    ({ id }) => id === approval.melhorEnvioServiceId,
  );
  if (!approved)
    throw new TikTokFulfillmentError("MELHOR_ENVIO_PACKAGE_INCOMPATIBLE");
  return approved;
}
