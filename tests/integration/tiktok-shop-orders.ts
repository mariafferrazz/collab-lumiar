import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import * as schema from "@/db/schema";
import {
  listOrderNotificationStates,
  reconcileMissingTransactionalEmails,
} from "@/lib/notifications/repository";
import {
  advanceAdminOrderStatus,
  expireOrderReservation,
  getAdminOrder,
  listAdminOrders,
  listTikTokOrderImportIssues,
} from "@/lib/orders/repository";
import { applyStockChannelCommand } from "@/lib/server/multichannel-stock";
import { createTikTokShopClient } from "@/lib/server/tiktok-shop/client";
import { processTikTokShopOrders } from "@/lib/server/tiktok-shop/order-import";
import { receiveTikTokShopWebhook } from "@/lib/server/tiktok-shop/webhook";
import {
  enqueueTikTokShopWebhook,
  processTikTokShopWebhooks,
} from "@/lib/server/tiktok-shop/webhook-queue";

export async function checkTikTokShopOrdersWithMock(sql: Sql) {
  const env = {
    TIKTOK_SHOP_ENABLED: "true",
    TIKTOK_SHOP_APP_KEY: "MOCK_ORDERS_KEY",
    TIKTOK_SHOP_APP_SECRET: "MOCK_ORDERS_SECRET",
  };
  const previous = Object.keys(env).map(
    (key) => [key, process.env[key]] as const,
  );
  Object.assign(process.env, env);
  try {
    const db = drizzle({ client: sql, schema });
    const actor = randomUUID();
    const artist = randomUUID();
    const product = randomUUID();
    const sku = randomUUID();
    const connectionId = randomUUID();
    const target = { environment: "sandbox", externalShopId: "98000" } as const;
    await sql`INSERT INTO "user" (id, name, email, role) VALUES (${actor}, '[MOCK] Admin pedidos', 'mock-order@example.invalid', 'ADMIN')`;
    await sql`INSERT INTO artists (id, artistic_name, biography) VALUES (${artist}, '[MOCK] Artista pedidos', 'Fixture postgres descartável')`;
    await sql`INSERT INTO products (id, artist_id, name, slug, price_in_cents) VALUES (${product}, ${artist}, '[MOCK] Cerâmica', 'mock-order-ceramica', 9000)`;
    await sql`INSERT INTO product_variations (id, product_id, sku, available_quantity) VALUES (${sku}, ${product}, 'MOCK-TIKTOK-ORDER', 4)`;
    await sql`INSERT INTO sales_channel_connections (id, channel_code, environment, external_shop_id, status)
      VALUES (${connectionId}, 'tiktok_shop', 'sandbox', ${target.externalShopId}, 'active')`;
    await sql`INSERT INTO sales_channel_products (connection_id, product_id, external_product_id)
      VALUES (${connectionId}, ${product}, '98001')`;
    await sql`INSERT INTO sales_channel_skus (connection_id, product_id, variation_id, external_sku_id)
      VALUES (${connectionId}, ${product}, ${sku}, '98002')`;
    await applyStockChannelCommand(
      db,
      actor,
      {
        id: randomUUID(),
        variationId: sku,
        kind: "allocate",
        warehouseId: "201",
        quantity: 3,
        exclusive: false,
      },
      target,
    );
    await sql`UPDATE tiktok_stock_allocations SET state = 'live' WHERE variation_id = ${sku}`;

    const time = Math.floor(Date.now() / 1000) - 60;
    const policyId = randomUUID();
    const costId = randomUUID();
    const pricingScenarioId = randomUUID();
    await sql`INSERT INTO financial_pricing_policies
      (id, code, version, status, effective_from, source, approved_at, approved_by_user_id)
      VALUES (${policyId}, 'MOCK_TIKTOK_PRICING', 1, 'approved', to_timestamp(${time - 3600}),
        '[MOCK] Acordo histórico', to_timestamp(${time - 1800}), ${actor})`;
    await sql`INSERT INTO product_financial_costs
      (id, product_id, policy_id, artist_cost_in_cents, commercial_addition_in_cents, owner_share_in_cents,
        organizer_share_in_cents, rounding_residual_in_cents, commercial_base_in_cents, calculation_version)
      VALUES (${costId}, ${product}, ${policyId}, 5000, 2000, 1000, 1000, 0, 7000, 'collab-pricing-v2')`;
    await sql`INSERT INTO product_pricing_scenarios
      (id, cost_id, payment_method, calculation_residual_in_cents, final_merchandise_price_in_cents, status,
        is_default, calculation_version, validated_by_user_id, validated_at)
      VALUES (${pricingScenarioId}, ${costId}, 'pix', 0, 7000, 'validated', true, 'collab-pricing-v2',
        ${actor}, to_timestamp(${time - 1200}))`;
    const id = "98010";
    const remote = new Map<string, unknown>();
    function detail(
      orderId: string,
      status: string,
      version: number,
      itemStatuses: string[],
      firstLine: number,
      buyerRequestedCancellation = false,
    ) {
      remote.set(orderId, {
        id: orderId,
        status,
        update_time: time + version,
        create_time: time,
        paid_time: version > 1 ? time + 2 : 0,
        fulfillment_type: "FULFILLMENT_BY_SELLER",
        is_buyer_request_cancel: buyerRequestedCancellation,
        rts_sla_time: time + 36 * 3600,
        tts_sla_time: time + 48 * 3600,
        warehouse_id: "201",
        payment: {
          currency: "BRL",
          sub_total: "110.00",
          shipping_fee: "10.50",
          total_amount: "123.15",
        },
        line_items: itemStatuses.map((display_status, index) => ({
          id: String(firstLine + index),
          product_id: "98001",
          sku_id: "98002",
          seller_sku: "MOCK-TIKTOK-ORDER",
          display_status,
          original_price: "70.00",
          sale_price: index ? "60.25" : "49.75",
        })),
        recipient_address: { name: "MOCK_PERSONAL_DATA_EXCLUDED" },
      });
    }
    let reads = 0;
    const provider = createTikTokShopClient(async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://open-api.tiktokglobalshop.com");
      assert.equal(url.pathname, "/order/202507/orders");
      assert.equal(init?.method, "GET");
      assert.equal(url.searchParams.get("shop_cipher"), "MOCK_CIPHER");
      reads += 1;
      return Response.json({
        code: 0,
        data: { orders: [remote.get(url.searchParams.get("ids") ?? "")] },
      });
    });
    const now = () => new Date(Date.now() + 2_000);
    const run = (at = now()) =>
      processTikTokShopOrders(
        db,
        {
          connectionId,
          accessToken: "MOCK_ACCESS",
          shopCipher: "MOCK_CIPHER",
          provider,
        },
        { now: at },
      );
    async function signal(
      delivery: string,
      orderId: string,
      status: string,
      version: number,
      duplicate = false,
    ) {
      const body = JSON.stringify({
        type: 1,
        tts_notification_id: delivery,
        shop_id: target.externalShopId,
        timestamp: time + version,
        data: {
          order_id: orderId,
          order_status: status,
          update_time: time + version,
        },
      });
      const signature = createHmac("sha256", env.TIKTOK_SHOP_APP_SECRET)
        .update(env.TIKTOK_SHOP_APP_KEY + body)
        .digest("hex");
      const send = () =>
        receiveTikTokShopWebhook(
          new Request("https://example.invalid", {
            method: "POST",
            body,
            headers: {
              authorization: signature,
              "content-type": "application/json",
            },
          }),
          {
            appKey: env.TIKTOK_SHOP_APP_KEY,
            appSecret: env.TIKTOK_SHOP_APP_SECRET,
            persist: (event) => enqueueTikTokShopWebhook(db, target, event),
          },
        );
      for (const result of await Promise.all(
        duplicate ? [send(), send()] : [send()],
      ))
        assert.equal(result.status, 200);
      await processTikTokShopWebhooks(db, target, { now: now() });
    }
    async function balance() {
      const [row] =
        await sql`SELECT site_available, site_reserved::int, tiktok_held, tiktok_reserved::int, physical_quantity::int
        FROM stock_balances WHERE variation_id = ${sku}`;
      return row;
    }
    const mapping = async (orderId: string) =>
      (
        await sql`
      SELECT order_id, external_status, import_error FROM sales_channel_orders
      WHERE connection_id = ${connectionId} AND external_order_id = ${orderId}`
      )[0];
    async function reservations(orderId: string) {
      const rows =
        await sql`SELECT i.external_line_item_id, r.status FROM stock_reservations r
        JOIN order_items i ON i.id = r.order_item_id JOIN sales_channel_orders o ON o.order_id = r.order_id
        WHERE o.connection_id = ${connectionId} AND o.external_order_id = ${orderId} ORDER BY i.external_line_item_id`;
      return [...rows];
    }

    detail(id, "UNPAID", 1, ["UNPAID", "UNPAID"], 98101);
    await signal("mock-order-1", id, "UNPAID", 1, true);
    const first = await Promise.all([run(), run()]);
    assert.equal(
      first.reduce((count, report) => count + report.succeeded, 0),
      1,
    );
    assert.equal(reads, 1);
    const linked = await mapping(id);
    assert.ok(linked?.order_id);
    const localId = String(linked.order_id);
    const notifications = () => listOrderNotificationStates(db, localId);
    assert.deepEqual(await notifications(), []);
    const costSnapshots =
      await sql`SELECT pricing_scenario_id, financial_policy_code
      FROM order_items WHERE order_id = ${localId} ORDER BY external_line_item_id`;
    assert.deepEqual(
      [...costSnapshots],
      [
        {
          pricing_scenario_id: pricingScenarioId,
          financial_policy_code: "MOCK_TIKTOK_PRICING",
        },
        {
          pricing_scenario_id: pricingScenarioId,
          financial_policy_code: "MOCK_TIKTOK_PRICING",
        },
      ],
    );
    assert.equal(linked.external_status, "UNPAID");
    assert.deepEqual(await reservations(id), [
      { external_line_item_id: "98101", status: "active" },
      { external_line_item_id: "98102", status: "active" },
    ]);
    assert.deepEqual(await balance(), {
      site_available: 1,
      site_reserved: 0,
      tiktok_held: 3,
      tiktok_reserved: 2,
      physical_quantity: 4,
    });
    const [orderSnapshot] =
      await sql`SELECT customer_user_id, recipient_name, payment_provider, reservation_expires_at,
      merchandise_subtotal_in_cents::int AS merchandise, shipping_amount_in_cents::int AS shipping,
      total_amount_in_cents::int AS total FROM orders WHERE id = ${localId}`;
    assert.deepEqual(orderSnapshot, {
      customer_user_id: null,
      recipient_name: null,
      payment_provider: "tiktok_shop",
      reservation_expires_at: null,
      merchandise: 11000,
      shipping: 1050,
      total: 12315,
    });
    await assert.rejects(expireOrderReservation(db, localId), {
      code: "INVALID_STATUS",
    });
    await assert.rejects(
      sql`INSERT INTO payment_attempts (order_id, idempotency_key, request_sha256, environment, amount_in_cents, expires_at)
      VALUES (${localId}, ${randomUUID()}, ${"a".repeat(64)}, 'test', 12315, now() + interval '1 hour')`,
      {
        code: "23514",
        message: "Marketplace orders cannot use site payment attempts",
      },
    );

    await signal("mock-order-hold", id, "ON_HOLD", 2);
    assert.equal((await run()).failed, 1);
    assert.equal(
      (await mapping(id))?.import_error,
      "ORDER_DETAIL_BEHIND_WEBHOOK",
    );
    detail(id, "ON_HOLD", 2, ["AWAITING_SHIPMENT", "AWAITING_SHIPMENT"], 98101);
    assert.equal((await run(new Date(Date.now() + 6 * 60_000))).succeeded, 1);
    assert.equal((await getAdminOrder(db, localId))?.externalStatus, "ON_HOLD");
    assert.deepEqual(await notifications(), []);
    await assert.rejects(
      advanceAdminOrderStatus(db, localId, "preparing_shipment"),
      { code: "INVALID_STATUS" },
    );
    await signal("mock-order-late-unpaid", id, "UNPAID", 1);
    assert.equal((await run()).processed, 0);

    detail(
      id,
      "PARTIALLY_SHIPPING",
      3,
      ["IN_TRANSIT", "AWAITING_SHIPMENT"],
      98101,
    );
    await signal("mock-order-partial", id, "PARTIALLY_SHIPPING", 3);
    const failAt = now();
    const heldBeforeNotification = await balance();
    await sql.unsafe(`
      CREATE FUNCTION mock_tiktok_outbox_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'MOCK_TIKTOK_OUTBOX_UNAVAILABLE'; END; $$;
      CREATE TRIGGER mock_tiktok_outbox_failure BEFORE INSERT ON transactional_email_outbox
      FOR EACH ROW WHEN (NEW.kind = 'tiktok_order_eligible') EXECUTE FUNCTION mock_tiktok_outbox_failure();
    `);
    try {
      assert.equal((await run(failAt)).failed, 1);
      assert.equal((await mapping(id))?.external_status, "ON_HOLD");
      assert.deepEqual(await balance(), heldBeforeNotification);
      assert.deepEqual(await notifications(), []);
    } finally {
      await sql.unsafe(`
        DROP TRIGGER mock_tiktok_outbox_failure ON transactional_email_outbox;
        DROP FUNCTION mock_tiktok_outbox_failure();
      `);
    }
    assert.equal(
      (await run(new Date(failAt.getTime() + 5 * 60_000))).succeeded,
      1,
    );
    const [dispatch] = await sql`
      SELECT tiktok_deadline_at, next_attempt_at, status FROM transactional_email_outbox
        WHERE tiktok_connection_id = ${connectionId} AND tiktok_external_order_id = ${id}
          AND kind = 'tiktok_dispatch_due'
    `;
    assert.equal(
      Date.parse(dispatch?.tiktok_deadline_at ?? ""),
      (time + 36 * 3600) * 1000,
    );
    assert.equal(
      Date.parse(dispatch?.next_attempt_at ?? ""),
      (time + 12 * 3600) * 1000,
    );
    assert.equal(dispatch?.status, "pending");
    const orderNotice = async () =>
      (await notifications()).find(
        ({ kind }) => kind === "tiktok_order_eligible",
      );
    const pendingNotice = await orderNotice();
    assert.equal(pendingNotice?.status, "pending");
    assert.deepEqual(await balance(), {
      site_available: 1,
      site_reserved: 0,
      tiktok_held: 2,
      tiktok_reserved: 1,
      physical_quantity: 3,
    });
    detail(
      id,
      "PARTIALLY_SHIPPING",
      4,
      ["IN_TRANSIT", "AWAITING_SHIPMENT"],
      98101,
      true,
    );
    await signal("mock-order-buyer-request", id, "PARTIALLY_SHIPPING", 4);
    assert.equal((await run()).succeeded, 1);
    assert.equal((await orderNotice())?.status, "suppressed");

    detail(
      id,
      "AWAITING_COLLECTION",
      5,
      ["IN_TRANSIT", "AWAITING_COLLECTION"],
      98101,
    );
    await signal("mock-order-collection", id, "AWAITING_COLLECTION", 5);
    assert.equal((await run()).succeeded, 1);
    const reactivatedNotice = await orderNotice();
    assert.equal(reactivatedNotice?.id, pendingNotice?.id);
    assert.equal(reactivatedNotice?.status, "pending");
    assert.equal(
      (await notifications()).find(({ kind }) => kind === "tiktok_dispatch_due")
        ?.status,
      "suppressed",
    );
    const [collection] = await sql`
      SELECT tiktok_deadline_at, next_attempt_at FROM transactional_email_outbox
        WHERE tiktok_connection_id = ${connectionId} AND kind = 'tiktok_collection_due'
    `;
    assert.equal(
      Date.parse(collection?.tiktok_deadline_at ?? ""),
      (time + 48 * 3600) * 1000,
    );
    assert.equal(
      Date.parse(collection?.next_attempt_at ?? ""),
      (time + 24 * 3600) * 1000,
    );

    detail(id, "CANCELLED", 6, ["IN_TRANSIT", "CANCELLED"], 98101);
    await signal("mock-order-cancel", id, "CANCELLED", 6, true);
    assert.equal((await run()).succeeded, 1);
    assert.deepEqual(await reservations(id), [
      { external_line_item_id: "98101", status: "consumed" },
      { external_line_item_id: "98102", status: "released" },
    ]);
    assert.deepEqual(await balance(), {
      site_available: 1,
      site_reserved: 0,
      tiktok_held: 2,
      tiktok_reserved: 0,
      physical_quantity: 3,
    });

    detail(
      id,
      "PARTIALLY_SHIPPING",
      6,
      ["IN_TRANSIT", "AWAITING_SHIPMENT"],
      98101,
    );
    await signal("mock-order-replay-other-id", id, "PARTIALLY_SHIPPING", 6);
    assert.equal((await run()).succeeded, 1);
    assert.equal((await mapping(id))?.external_status, "CANCELLED");
    assert.deepEqual(
      Object.fromEntries(
        (await notifications()).map(({ kind, status }) => [kind, status]),
      ),
      {
        tiktok_order_eligible: "suppressed",
        tiktok_dispatch_due: "suppressed",
        tiktok_collection_due: "suppressed",
        tiktok_order_cancelled: "pending",
      },
    );
    assert.equal((await notifications()).length, 4);
    assert.equal(
      (await listAdminOrders(db)).find((order) => order.id === localId)
        ?.channel,
      "tiktok_shop",
    );
    assert.ok(
      (await listAdminOrders(db, "tiktok_shop")).some(
        (order) => order.id === localId,
      ),
    );
    const websiteOrders = await listAdminOrders(db, "site");
    assert.ok(websiteOrders.every((order) => order.channel === "site"));
    assert.ok(!websiteOrders.some((order) => order.id === localId));
    const detailInAdmin = await getAdminOrder(db, localId);
    assert.equal(detailInAdmin?.externalOrderId, id);
    assert.equal(detailInAdmin?.payment, null);
    assert.deepEqual(
      detailInAdmin?.items.map((item) => item.unitPriceInCents).sort(),
      [4975, 6025],
    );
    assert.equal(detailInAdmin?.history.length, 4);

    const last = "98020";
    detail(
      last,
      "COMPLETED",
      5,
      ["DELIVERED", "DELIVERED", "DELIVERED"],
      98201,
    );
    await signal("mock-order-atomic", last, "COMPLETED", 5);
    assert.equal((await run()).failed, 1);
    assert.deepEqual(await mapping(last), {
      order_id: null,
      external_status: null,
      import_error: "ORDER_ALLOCATION_UNAVAILABLE",
    });
    assert.deepEqual(await reservations(last), []);
    assert.ok(
      (await listTikTokOrderImportIssues(db)).some(
        (issue) =>
          issue.external_order_id === last &&
          issue.import_error === "ORDER_ALLOCATION_UNAVAILABLE",
      ),
    );
    assert.deepEqual(await balance(), {
      site_available: 1,
      site_reserved: 0,
      tiktok_held: 2,
      tiktok_reserved: 0,
      physical_quantity: 3,
    });

    detail(last, "COMPLETED", 6, ["DELIVERED", "DELIVERED"], 98201);
    await signal("mock-order-completed", last, "COMPLETED", 6);
    assert.equal((await run()).succeeded, 1);
    assert.deepEqual(await balance(), {
      site_available: 1,
      site_reserved: 0,
      tiktok_held: 0,
      tiktok_reserved: 0,
      physical_quantity: 1,
    });
    const [counts] = await sql`
      SELECT (SELECT count(*)::int FROM order_items WHERE order_id = ${localId}) AS lines,
      (SELECT count(*)::int FROM transactional_email_outbox WHERE order_id = ${localId}) AS notifications,
      (SELECT count(*)::int FROM payment_attempts WHERE order_id = ${localId}) AS payments,
      (SELECT sum(tiktok_held_delta)::int FROM stock_movements WHERE variation_id = ${sku}) AS held_ledger,
      (SELECT sum(tiktok_reserved_delta)::int FROM stock_movements WHERE variation_id = ${sku}) AS reserved_ledger
    `;
    assert.deepEqual(counts, {
      lines: 2,
      notifications: 0,
      payments: 0,
      held_ledger: 0,
      reserved_ledger: 0,
    });
    await reconcileMissingTransactionalEmails(db);
    const [outbox] =
      await sql`SELECT count(*)::int AS total FROM transactional_email_outbox WHERE order_id = ${localId}`;
    assert.equal(outbox?.total, 0);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
