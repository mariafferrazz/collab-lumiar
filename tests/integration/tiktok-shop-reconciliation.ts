import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import * as schema from "@/db/schema";
import { listStock } from "@/lib/admin/catalog-repository";
import { applyStockChannelCommand } from "@/lib/server/multichannel-stock";
import {
  listTikTokAdminListings,
  readTikTokAdminOverview,
  requestTikTokAdminReconciliation,
  retryTikTokAdminOrder,
} from "@/lib/server/tiktok-shop/admin-dashboard";
import { createTikTokShopClient } from "@/lib/server/tiktok-shop/client";
import { processTikTokShopOrders } from "@/lib/server/tiktok-shop/order-import";
import { processTikTokReconciliation } from "@/lib/server/tiktok-shop/reconciliation";
import { processTikTokStock } from "@/lib/server/tiktok-shop/stock-sync";

export async function checkTikTokReconciliation(sql: Sql) {
  const env = {
    TIKTOK_SHOP_ENABLED: "true",
    TIKTOK_SHOP_APP_KEY: "[MOCK]-RECONCILIATION",
    TIKTOK_SHOP_APP_SECRET: "[MOCK]-SECRET",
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
    const variation = randomUUID();
    const connectionId = randomUUID();
    const target = { environment: "sandbox", externalShopId: "99200" } as const;
    await sql`INSERT INTO "user" (id,name,email,role) VALUES
      (${actor}, '[MOCK] Reconciliação', 'reconciliation@example.invalid', 'ADMIN')`;
    await sql`INSERT INTO artists (id,artistic_name,biography) VALUES
      (${artist}, '[MOCK] Artista Reconciliação', 'Fixture descartável')`;
    await sql`INSERT INTO products (id,artist_id,name,slug,price_in_cents) VALUES
      (${product}, ${artist}, '[MOCK] Cerâmica Reconciliação', 'mock-reconciliation', 6000)`;
    await sql`INSERT INTO product_variations (id,product_id,sku,available_quantity) VALUES
      (${variation}, ${product}, 'MOCK-RECONCILIATION', 2)`;
    await sql`INSERT INTO sales_channel_connections (id,channel_code,environment,external_shop_id,status)
      VALUES (${connectionId},'tiktok_shop','sandbox',${target.externalShopId},'active')`;
    await sql`INSERT INTO sales_channel_products (connection_id,product_id,external_product_id)
      VALUES (${connectionId},${product},'99201')`;
    await sql`INSERT INTO sales_channel_skus (connection_id,product_id,variation_id,external_sku_id)
      VALUES (${connectionId},${product},${variation},'99202')`;
    await applyStockChannelCommand(
      db,
      actor,
      {
        id: randomUUID(),
        variationId: variation,
        kind: "allocate",
        warehouseId: "201",
        quantity: 2,
        exclusive: false,
      },
      target,
    );
    await sql`UPDATE tiktok_stock_allocations SET state = 'live' WHERE variation_id = ${variation}`;
    const base = Math.floor(Date.now() / 1000);
    const at = (offset: number) => new Date((base + offset) * 1000);
    await sql`INSERT INTO sales_channel_sync_state (connection_id,resource,watermark_at,next_attempt_at)
      VALUES (${connectionId},'orders',${at(-600).toISOString()},${at(-60).toISOString()}),
        (${connectionId},'finance',${at(-3600).toISOString()},${at(-60).toISOString()})`;

    const first = {
      id: "99211",
      status: "AWAITING_SHIPMENT",
      update_time: base - 300,
    };
    const second = {
      id: "99212",
      status: "AWAITING_SHIPMENT",
      update_time: base - 240,
    };
    let laterStatus = false;
    let failSecond = true;
    let paid = false;
    let catalogCorrect = false;
    let authorizationCalls = 0;
    let authUnavailable = true;
    let listCalls = 0;
    let orderCalls = 0;
    let productCalls = 0;
    let packageCalls = 0;
    let inventoryCalls = 0;
    let financeCalls = 0;
    let detailCalls = 0;
    type Window = { update_time_ge: number; update_time_lt: number };
    let pinned: Window | undefined;
    const packageId = "99299";
    const statementAt = base - 7200;
    const provider = createTikTokShopClient(async (url, init) => {
      const request = new URL(String(url));
      const { pathname } = request;
      assert.equal(request.origin, "https://open-api.tiktokglobalshop.com");
      assert.equal(request.searchParams.get("shop_cipher"), "[MOCK]-CIPHER");
      const ok = (data: unknown) => Response.json({ code: 0, data });
      if (pathname === "/order/202309/orders/search") {
        listCalls++;
        assert.equal(init?.method, "POST");
        const body = JSON.parse(String(init.body)) as Window;
        const token = request.searchParams.get("page_token");
        assert.equal(request.searchParams.get("sort_field"), "update_time");
        if (token) {
          assert.equal(token, "opaque-next");
          assert.deepEqual(body, pinned);
          if (failSecond)
            return Response.json({ code: 36009003 }, { status: 503 });
          return ok({ orders: [first, second] });
        }
        if (laterStatus)
          return ok({
            orders: [
              { ...first, status: "IN_TRANSIT", update_time: base + 720 },
            ],
          });
        pinned = body;
        return ok({ orders: [first], next_page_token: "opaque-next" });
      }
      if (pathname === "/order/202507/orders") {
        orderCalls++;
        const id = request.searchParams.get("ids");
        const source = id === first.id ? first : second;
        const shipping = laterStatus && id === first.id;
        return ok({
          orders: [
            {
              ...source,
              status: shipping ? "IN_TRANSIT" : source.status,
              update_time: shipping ? base + 720 : source.update_time,
              create_time: base - 360,
              fulfillment_type: "FULFILLMENT_BY_SELLER",
              warehouse_id: "201",
              payment: {
                currency: "BRL",
                sub_total: "60",
                shipping_fee: "0",
                total_amount: "60",
              },
              line_items: [
                {
                  id: id === first.id ? "99221" : "99222",
                  sku_id: "99202",
                  product_id: "99201",
                  sale_price: "60",
                  original_price: "60",
                },
              ],
            },
          ],
        });
      }
      if (pathname === "/product/202309/products/99201") {
        productCalls++;
        assert.equal(init?.method, "GET");
        return ok({
          id: "99201",
          status: "ACTIVATE",
          title: "[MOCK] Cerâmica Reconciliação",
          skus: [
            {
              id: "99202",
              seller_sku: catalogCorrect ? "MOCK-RECONCILIATION" : "STALE-SKU",
              price: { currency: "BRL", sale_price: "60.00" },
            },
          ],
        });
      }
      if (pathname === "/product/202309/inventory/search") {
        inventoryCalls++;
        return ok({
          inventory: [
            {
              product_id: "99201",
              skus: [
                {
                  id: "99202",
                  total_available_quantity: 3,
                  total_committed_quantity: 0,
                  warehouse_inventory: [
                    {
                      warehouse_id: "201",
                      available_quantity: 3,
                      committed_quantity: 0,
                    },
                  ],
                },
              ],
            },
          ],
        });
      }
      if (pathname === `/fulfillment/202309/packages/${packageId}`) {
        packageCalls++;
        assert.equal(init?.method, "GET");
        return ok({
          package_id: packageId,
          orders: [{ id: first.id }],
          shipping_type: "TIKTOK",
          package_status: "COMPLETED",
          package_sub_status: "DELIVERED",
          handover_method: "DROP_OFF",
        });
      }
      if (pathname === "/finance/202309/statements") {
        financeCalls++;
        const from = Number(request.searchParams.get("statement_time_ge"));
        const to = Number(request.searchParams.get("statement_time_lt"));
        const statements =
          from <= statementAt && statementAt < to
            ? [
                {
                  id: "99231",
                  statement_time: statementAt,
                  currency: "BRL",
                  settlement_amount: "50",
                  payment_status: paid ? "PAID" : "PROCESSING",
                  payment_id: paid ? "99233" : "",
                },
              ]
            : [];
        return ok({ statements });
      }
      assert.equal(
        pathname,
        "/finance/202501/statements/99231/statement_transactions",
      );
      detailCalls++;
      return ok({
        id: "99231",
        create_time: statementAt,
        currency: "BRL",
        status: "SETTLED",
        total_count: 1,
        total_settlement_amount: "50",
        payable_amount: "50",
        total_settlement_breakdown: {
          total_revenue_amount: "60",
          total_shipping_cost_amount: "-5",
          total_fee_tax_amount: "-5",
          total_adjustment_amount: "0",
        },
        transactions: [
          {
            id: "99232",
            type: "ORDER",
            order_id: first.id,
            settlement_amount: "50",
            revenue_amount: "60",
            shipping_cost_amount: "-5",
            fee_tax_amount: "-5",
          },
        ],
      });
    });
    const access = {
      connectionId,
      provider,
      accessToken: "[MOCK]-TOKEN",
      shopCipher: "[MOCK]-CIPHER",
    };
    const getAccess = async () => access;
    let logistics: {
      mode: "TIKTOK";
      externalShopId: string;
      environment: "sandbox";
    } | null = null;
    const run = (offset: number) =>
      processTikTokReconciliation(db, target, {
        getAccess,
        orders: true,
        finance: true,
        logistics,
        now: at(offset),
        checkAuthorization: async () => {
          authorizationCalls++;
          return authUnavailable ? "unavailable" : "checked";
        },
      });
    const orderState = async () =>
      (
        await sql`SELECT cursor, watermark_at::text, window_end_at::text, last_error_code, attempts
        FROM sales_channel_sync_state WHERE connection_id = ${connectionId} AND resource = 'orders'`
      )[0];
    const imported =
      () => sql`SELECT external_order_id, external_status, import_requested_at::text
      FROM sales_channel_orders WHERE connection_id = ${connectionId} ORDER BY external_order_id`;
    await Promise.all([run(5), run(5)]);
    assert.equal(listCalls, 1);
    assert.equal(authorizationCalls, 1);
    assert.equal((await orderState()).cursor, "opaque-next");
    assert.equal(productCalls, 1);
    assert.equal(detailCalls, 1);
    assert.equal(packageCalls, 0);
    assert.equal(
      (await processTikTokShopOrders(db, access, { now: at(10) })).succeeded,
      1,
    );
    const firstRequest = (await imported())[0].import_requested_at;
    const pinnedEnd = (await orderState()).window_end_at;
    await run(20);
    const failedCount = listCalls;
    assert.ok(failedCount >= 2);
    assert.equal((await orderState()).last_error_code, "TIKTOK_UNAVAILABLE");
    assert.equal((await orderState()).cursor, "opaque-next");
    assert.equal((await orderState()).window_end_at, pinnedEnd);
    await run(21);
    assert.equal(listCalls, failedCount);
    assert.equal(authorizationCalls, 1);
    authUnavailable = false;
    failSecond = false;
    await run(321);
    assert.equal(listCalls, failedCount + 1);
    assert.equal(authorizationCalls, 2);
    assert.equal((await orderState()).cursor, null);
    assert.equal((await orderState()).watermark_at, pinnedEnd);
    assert.equal((await orderState()).last_error_code, null);
    await processTikTokShopOrders(db, access, { now: at(322) });
    assert.equal(orderCalls, 2);
    assert.equal((await imported()).length, 2);
    assert.equal((await imported())[0].import_requested_at, firstRequest);
    assert.equal(
      (
        await sql`SELECT 1 FROM stock_reservations r JOIN order_items i ON i.id = r.order_item_id WHERE i.variation_id = ${variation}`
      ).length,
      2,
    );
    assert.equal(
      (
        await sql`SELECT reconciliation_issue FROM sales_channel_products WHERE connection_id = ${connectionId}`
      )[0].reconciliation_issue,
      "SKU_MISMATCH",
    );
    await sql`INSERT INTO tiktok_package_dispatches
      (connection_id, external_order_id, external_package_id, request_hash, actor_user_id, status, created_at)
      VALUES (${connectionId}, ${first.id}, ${packageId},
        ${createHash("sha256")
          .update(JSON.stringify({ handover_method: "DROP_OFF" }))
          .digest("hex")},
        ${actor}, 'review', ${at(-301).toISOString()})`;
    laterStatus = true;
    await run(980);
    assert.equal(packageCalls, 0);
    assert.equal(productCalls, 1);
    await processTikTokShopOrders(db, access, { now: at(981) });
    assert.equal((await imported())[0].external_status, "IN_TRANSIT");
    logistics = { ...target, mode: "TIKTOK" };
    catalogCorrect = true;
    await sql`UPDATE sales_channel_sync_state SET reconcile_requested_at = ${at(981).toISOString()},
      claim_id = ${randomUUID()}, claimed_at = ${at(60).toISOString()}
      WHERE connection_id = ${connectionId} AND resource = 'catalog'`;
    const recovered = await run(982);
    assert.ok("reconciled" in recovered);
    assert.equal(recovered.reconciled, 1);
    assert.equal(packageCalls, 1);
    const [packageState] =
      await sql`SELECT status, remote_package_status FROM tiktok_package_dispatches WHERE connection_id = ${connectionId}`;
    assert.deepEqual(packageState, {
      status: "accepted",
      remote_package_status: "COMPLETED",
    });
    assert.equal(productCalls, 2);
    assert.equal(
      (
        await sql`SELECT reconciliation_issue FROM sales_channel_products WHERE connection_id = ${connectionId}`
      )[0].reconciliation_issue,
      null,
    );
    await processTikTokStock(db, access, { now: at(40), pollEveryMinutes: 15 });
    const [stock] =
      await sql`SELECT state, divergence FROM tiktok_stock_allocations WHERE variation_id = ${variation}`;
    assert.deepEqual(stock, {
      state: "review",
      divergence: "EXCEEDS_ALLOCATION",
    });
    assert.equal(inventoryCalls, 1);
    await sql`UPDATE tiktok_stock_allocations SET divergence = divergence WHERE variation_id = ${variation}`;
    const notices = await sql`
      SELECT tiktok_reason FROM transactional_email_outbox
      WHERE tiktok_connection_id = ${connectionId} AND tiktok_reference = ${variation}
        AND kind = 'tiktok_inventory_divergence'
    `;
    assert.deepEqual([...notices], [{ tiktok_reason: "EXCEEDS_ALLOCATION" }]);
    await processTikTokStock(db, access, { now: at(50), pollEveryMinutes: 15 });
    assert.equal(inventoryCalls, 1);

    await run(6 * 3600 + 20);
    assert.equal(detailCalls, 1);
    assert.equal(
      (
        await sql`SELECT payment_status FROM tiktok_financial_statements WHERE connection_id = ${connectionId}`
      )[0].payment_status,
      "PROCESSING",
    );
    paid = true;
    await run(12 * 3600 + 30);
    assert.equal(
      (
        await sql`SELECT payment_status FROM tiktok_financial_statements WHERE connection_id = ${connectionId}`
      )[0].payment_status,
      "PAID",
    );
    assert.equal(detailCalls, 1);
    assert.equal(financeCalls, 3);
    assert.equal(packageCalls, 1);

    const stockList = await listStock(db, {
      query: "MOCK-RECONCILIATION",
      status: "divergent",
      page: 1,
      pageSize: 20,
    });
    assert.equal(stockList.total, 1);
    assert.equal(
      stockList.positions.get(variation)?.divergence,
      "EXCEEDS_ALLOCATION",
    );
    assert.equal(stockList.positions.get(variation)?.observed_available, 3);
    assert.equal(stockList.positions.get(variation)?.tiktok_reserved, 1);

    const listing = await listTikTokAdminListings(db, target, {
      query: "99201",
      status: "linked",
      page: 1,
      pageSize: 20,
    });
    assert.equal(listing.state, "ready");
    assert.ok(listing.state === "ready" && listing.rows.length === 1);
    assert.equal(listing.rows[0].id, product);
    assert.equal(listing.rows[0].remote_listing_status, "ACTIVATE");
    const pending = await listTikTokAdminListings(db, target, {
      query: "99201",
      status: "pending",
      page: 1,
      pageSize: 20,
    });
    assert.ok(pending.state === "ready" && pending.total === 0);
    const admin = await readTikTokAdminOverview(db, target);
    assert.ok(admin.state === "ready");
    assert.equal(admin.metrics.inventory, 1);
    assert.equal(admin.metrics.catalog, 0);

    const previousCursor = await orderState();
    assert.equal(
      await requestTikTokAdminReconciliation(db, target, "orders"),
      "queued",
    );
    assert.equal((await orderState()).cursor, previousCursor.cursor);
    assert.equal(
      (await orderState()).watermark_at,
      previousCursor.watermark_at,
    );
    const claim = randomUUID();
    await sql`UPDATE sales_channel_sync_state SET claim_id = ${claim}, claimed_at = now() WHERE connection_id = ${connectionId} AND resource = 'orders'`;
    assert.equal(
      await requestTikTokAdminReconciliation(db, target, "orders"),
      "busy",
    );
    const [stillClaimed] =
      await sql`SELECT claim_id FROM sales_channel_sync_state WHERE connection_id = ${connectionId} AND resource = 'orders'`;
    assert.equal(stillClaimed.claim_id, claim);
    await sql`UPDATE sales_channel_sync_state SET claim_id = NULL, claimed_at = NULL WHERE connection_id = ${connectionId} AND resource = 'orders'`;
    await sql`UPDATE sales_channel_orders SET import_error = 'ORDER_SKU_NOT_MAPPED', import_attempts = 5
      WHERE connection_id = ${connectionId} AND external_order_id = ${second.id}`;
    assert.equal(
      await retryTikTokAdminOrder(
        db,
        { ...target, externalShopId: "99999" },
        second.id,
      ),
      false,
    );
    assert.equal(await retryTikTokAdminOrder(db, target, second.id), true);
    assert.equal(await retryTikTokAdminOrder(db, target, second.id), false);
    const [retried] =
      await sql`SELECT import_error, import_attempts FROM sales_channel_orders
      WHERE connection_id = ${connectionId} AND external_order_id = ${second.id}`;
    assert.deepEqual(retried, { import_error: null, import_attempts: 0 });
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
