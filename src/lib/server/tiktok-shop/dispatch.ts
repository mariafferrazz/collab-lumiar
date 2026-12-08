import "server-only";

import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { OrderDatabase } from "@/lib/orders/repository";
import {
  canDispatchPackage,
  isMarketplacePackageId,
  readMarketplacePackage,
  readTikTokPickupSlot,
  readTikTokShippingProviders,
  fulfillmentRecord as record,
  TikTokFulfillmentError,
} from "./fulfillment";

type PackageContext = Awaited<ReturnType<typeof readMarketplacePackage>>;
type Link = PackageContext["link"];
type Status = "claimed" | "accepted" | "review";
type PickupSlot = NonNullable<ReturnType<typeof readTikTokPickupSlot>>;
type DispatchBody =
  | { handover_method: "DROP_OFF" }
  | { handover_method: "PICKUP"; pickup_slot: PickupSlot }
  | {
      self_shipment: { tracking_number: string; shipping_provider_id: string };
    };

function trackingNumber(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_./-]{4,50}$/.test(value);
}

async function dispatchOptions(context: PackageContext, packageId: string) {
  if (!canDispatchPackage(context, context.pack)) {
    throw new TikTokFulfillmentError("PACKAGE_NOT_DISPATCHABLE");
  }
  const { access, pack } = context;
  if (pack.shipping_type === "SELLER") {
    if (
      !isMarketplacePackageId(pack.delivery_option_id) ||
      record(pack.recipient_address).region_code !== "BR"
    ) {
      throw new TikTokFulfillmentError("HANDOVER_UNAVAILABLE");
    }
    const carriers = await readTikTokShippingProviders(
      access,
      pack.delivery_option_id,
    );
    return {
      mode: "seller" as const,
      carriers: carriers.filter(
        ({ id }) =>
          !pack.shipping_provider_id || pack.shipping_provider_id === id,
      ),
    };
  }
  const { data } = await access.provider.request(
    "getPackageHandoverTimeSlots",
    {
      params: { package_id: packageId },
      accessToken: access.accessToken,
      query: { shop_cipher: access.shopCipher },
    },
  );
  const availability = record(data);
  const now = Date.now() / 1000;
  const slots =
    availability.can_pickup === true &&
    pack.handover_method !== "DROP_OFF" &&
    Array.isArray(availability.pickup_slots)
      ? availability.pickup_slots.flatMap((item) => {
          const raw = record(item);
          const slot = readTikTokPickupSlot(raw);
          // The API spells this response property "avaliable".
          return raw.avaliable === true && slot && slot.start_time > now
            ? [slot]
            : [];
        })
      : [];
  return {
    mode: "platform" as const,
    dropOff:
      availability.can_drop_off === true && pack.handover_method !== "PICKUP",
    slots,
  };
}

export async function readTikTokDispatchOptions(
  ...args: Parameters<typeof readMarketplacePackage>
) {
  return dispatchOptions(await readMarketplacePackage(...args), args[3]);
}

export async function readTikTokDispatchStates(db: OrderDatabase, link: Link) {
  const rows = await db.execute<{
    external_package_id: string;
    status: Status;
  }>(sql`
    SELECT external_package_id, status FROM tiktok_package_dispatches
    WHERE connection_id = ${link.connection_id}
      AND external_order_id = ${link.external_order_id}
  `);
  return new Map(rows.map((row) => [row.external_package_id, row.status]));
}

function hash(body: DispatchBody) {
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

function observedDispatch(pack: Record<string, unknown>): DispatchBody | null {
  const dispatched =
    (pack.package_status === "PROCESSING" &&
      pack.package_sub_status === "RTS") ||
    pack.package_status === "FULFILLING" ||
    pack.package_status === "COMPLETED";
  if (!dispatched) return null;
  if (pack.shipping_type === "TIKTOK") {
    if (pack.handover_method === "DROP_OFF")
      return { handover_method: "DROP_OFF" };
    const slot = readTikTokPickupSlot(pack.pickup_slot);
    if (pack.handover_method === "PICKUP" && slot)
      return { handover_method: "PICKUP", pickup_slot: slot };
  } else if (
    trackingNumber(pack.tracking_number) &&
    isMarketplacePackageId(pack.shipping_provider_id)
  ) {
    return {
      self_shipment: {
        tracking_number: pack.tracking_number,
        shipping_provider_id: pack.shipping_provider_id,
      },
    };
  }
  return null;
}

export async function reconcileTikTokDispatch(
  ...args: Parameters<typeof readMarketplacePackage>
): Promise<"accepted" | "review"> {
  const { pack, link } = await readMarketplacePackage(...args);
  const [db, , , packageId] = args;
  const status = await applyTikTokDispatchObservation(
    db,
    link.connection_id,
    link.external_order_id,
    packageId,
    pack,
  );
  if (!status) throw new TikTokFulfillmentError("PACKAGE_UNAVAILABLE");
  return status === "accepted" ? "accepted" : "review";
}

export async function applyTikTokDispatchObservation(
  db: Pick<OrderDatabase, "execute">,
  connectionId: string,
  externalOrderId: string,
  packageId: string,
  pack: Record<string, unknown>,
  observedAt?: string,
) {
  const observed = observedDispatch(pack);
  const observedHash = observed ? hash(observed) : null;
  const status = (value: unknown) =>
    typeof value === "string" && /^[A-Z_]{1,40}$/.test(value) ? value : null;
  const observation = observedAt
    ? sql`
    , remote_package_status = ${status(pack.package_status)},
      remote_package_sub_status = ${status(pack.package_sub_status)}, last_reconciled_at = ${observedAt}
  `
    : sql.empty();
  const [row] = await db.execute<{ status: Status }>(sql`
    UPDATE tiktok_package_dispatches SET
      status = CASE WHEN status = 'accepted' OR request_hash = ${observedHash} THEN 'accepted' ELSE status END,
      updated_at = now() ${observation}
    WHERE connection_id = ${connectionId} AND external_order_id = ${externalOrderId}
      AND external_package_id = ${packageId}
    RETURNING status
  `);
  return row?.status;
}

type DispatchSelection = {
  actorUserId: string;
  handover: FormDataEntryValue | null;
  carrierId: FormDataEntryValue | null;
  tracking: FormDataEntryValue | null;
};

function dispatchBody(
  options: Awaited<ReturnType<typeof dispatchOptions>>,
  selection: DispatchSelection,
): DispatchBody {
  if (options.mode === "seller") {
    if (
      !trackingNumber(selection.tracking) ||
      !isMarketplacePackageId(selection.carrierId) ||
      !options.carriers.some(({ id }) => id === selection.carrierId)
    ) {
      throw new TikTokFulfillmentError("CARRIER_OR_TRACKING_INVALID");
    }
    return {
      self_shipment: {
        tracking_number: selection.tracking,
        shipping_provider_id: selection.carrierId,
      },
    };
  }
  if (selection.handover === "DROP_OFF" && options.dropOff)
    return { handover_method: "DROP_OFF" };
  const slot = options.slots.find(
    ({ start_time, end_time }) =>
      selection.handover === `${start_time}:${end_time}`,
  );
  if (slot) return { handover_method: "PICKUP", pickup_slot: slot };
  throw new TikTokFulfillmentError("HANDOVER_UNAVAILABLE");
}

export async function dispatchTikTokPackage(
  ...args: [...Parameters<typeof readMarketplacePackage>, DispatchSelection]
): Promise<"accepted" | "review"> {
  const [db, loadAccess, orderId, packageId, confirmation, selection] = args;
  const context = await readMarketplacePackage(
    db,
    loadAccess,
    orderId,
    packageId,
    confirmation,
  );
  const { access, link } = context;
  const states = await readTikTokDispatchStates(db, link);
  if (states.has(packageId))
    return reconcileTikTokDispatch(
      db,
      loadAccess,
      orderId,
      packageId,
      confirmation,
    );
  const body = dispatchBody(
    await dispatchOptions(context, packageId),
    selection,
  );
  const claimed = await db.execute(sql`
    INSERT INTO tiktok_package_dispatches (
      connection_id, external_order_id, external_package_id, request_hash, actor_user_id, status
    )
    SELECT c.id, m.external_order_id, ${packageId}, ${hash(body)}, ${selection.actorUserId}, 'claimed'
    FROM sales_channel_orders m
    JOIN sales_channel_connections c ON c.id = m.connection_id
    JOIN orders o ON o.id = m.order_id
    WHERE c.id = ${link.connection_id} AND m.external_order_id = ${link.external_order_id}
      AND c.status = 'active' AND o.id = ${orderId} AND o.status <> 'cancelled'
      AND o.payment_provider = 'tiktok_shop' AND o.customer_user_id IS NULL
      AND (m.remote_updated_at IS NULL OR m.remote_updated_at <= to_timestamp(${Number(context.remote.update_time)}))
    ON CONFLICT (connection_id, external_package_id) DO NOTHING
    RETURNING external_package_id
  `);
  if (!claimed.length) return "review";

  let status: Status = "accepted";
  try {
    await access.provider.request("shipPackage", {
      params: { package_id: packageId },
      accessToken: access.accessToken,
      query: { shop_cipher: access.shopCipher },
      body,
    });
  } catch {
    // A lost response can follow an accepted command. Never send it again.
    status = "review";
  }
  const [result] = await db.execute<{ status: Status }>(sql`
    UPDATE tiktok_package_dispatches
    SET status = CASE WHEN status = 'accepted' THEN status ELSE ${status} END,
      updated_at = now()
    WHERE connection_id = ${link.connection_id} AND external_package_id = ${packageId}
      AND external_order_id = ${link.external_order_id}
    RETURNING status
  `);
  return result?.status === "accepted" ? "accepted" : "review";
}
