import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import * as schema from "@/db/schema";
import { applyStockChannelCommand } from "@/lib/server/multichannel-stock";
import {
  inspectTikTokAfterSaleItem,
  readTikTokAfterSales,
  refreshTikTokAfterSales,
} from "@/lib/server/tiktok-shop/after-sales";
import { createTikTokShopClient } from "@/lib/server/tiktok-shop/client";
import { processTikTokShopOrders } from "@/lib/server/tiktok-shop/order-import";
import { receiveTikTokShopWebhook } from "@/lib/server/tiktok-shop/webhook";
import {
  enqueueTikTokShopWebhook,
  processTikTokShopWebhooks,
} from "@/lib/server/tiktok-shop/webhook-queue";

export async function checkTikTokAfterSalesWithMock(sql: Sql) {
  const env = {
    TIKTOK_SHOP_ENABLED: "true",
    TIKTOK_SHOP_APP_KEY: "MOCK_AFTER_SALES_KEY",
    TIKTOK_SHOP_APP_SECRET: "MOCK_AFTER_SALES_SECRET",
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
    const target = { environment: "sandbox", externalShopId: "99000" } as const;
    const order = "99010";
    const sku = "99002";
    const externalProduct = "99001";
    const start = Math.floor(Date.now() / 1000) - 120;
    const lineIds = ["99101", "99102", "99103", "99104"];
    await sql`INSERT INTO "user" (id, name, email, role)
      VALUES (${actor}, '[MOCK] Pós-venda', 'mock-after-sales@example.invalid', 'ADMIN')`;
    await sql`INSERT INTO artists (id, artistic_name, biography) VALUES (${artist}, '[MOCK] Artista pós-venda', 'Fixture descartável')`;
    await sql`INSERT INTO products (id, artist_id, name, slug, price_in_cents)
      VALUES (${product}, ${artist}, '[MOCK] Peça', 'mock-after-sales', 10000)`;
    await sql`INSERT INTO product_variations (id, product_id, sku, available_quantity)
      VALUES (${variation}, ${product}, 'MOCK-AFTER-SALES', 5)`;
    await sql`INSERT INTO sales_channel_connections (id, channel_code, environment, external_shop_id, status)
      VALUES (${connectionId}, 'tiktok_shop', 'sandbox', ${target.externalShopId}, 'active')`;
    await sql`INSERT INTO sales_channel_products (connection_id, product_id, external_product_id)
      VALUES (${connectionId}, ${product}, ${externalProduct})`;
    await sql`INSERT INTO sales_channel_skus (connection_id, product_id, variation_id, external_sku_id)
      VALUES (${connectionId}, ${product}, ${variation}, ${sku})`;
    await applyStockChannelCommand(
      db,
      actor,
      {
        id: randomUUID(),
        variationId: variation,
        kind: "allocate",
        warehouseId: "201",
        quantity: 4,
        exclusive: false,
      },
      target,
    );
    await sql`UPDATE tiktok_stock_allocations SET state = 'live' WHERE variation_id = ${variation}`;

    const cancellations = new Map<string, Record<string, unknown>>();
    const returns = new Map<string, Record<string, unknown>>();
    const amount = (refund_total: string) => ({
      currency: "BRL",
      refund_total,
    });
    const provider = createTikTokShopClient(async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://open-api.tiktokglobalshop.com");
      assert.equal(url.searchParams.get("shop_cipher"), "MOCK_CIPHER");
      if (url.pathname === "/order/202507/orders") {
        assert.equal(url.searchParams.get("ids"), order);
        return Response.json({
          code: 0,
          data: {
            orders: [
              {
                id: order,
                status: "PARTIALLY_SHIPPING",
                update_time: start,
                create_time: start - 10,
                paid_time: start - 5,
                fulfillment_type: "FULFILLMENT_BY_SELLER",
                warehouse_id: "201",
                payment: {
                  currency: "BRL",
                  sub_total: "400",
                  shipping_fee: "0",
                  total_amount: "400",
                },
                line_items: lineIds.map((id, index) => ({
                  id,
                  sku_id: sku,
                  product_id: externalProduct,
                  sale_price: "100",
                  original_price: "100",
                  display_status:
                    index < 2 ? "IN_TRANSIT" : "AWAITING_SHIPMENT",
                })),
              },
            ],
          },
        });
      }
      const cancellation =
        url.pathname === "/return_refund/202602/cancellations/search";
      if (!cancellation)
        assert.equal(url.pathname, "/return_refund/202602/returns/search");
      assert.equal(init?.method, "POST");
      assert.equal(url.searchParams.get("sort_field"), "update_time");
      const body = JSON.parse(String(init?.body));
      const dataKey = cancellation ? "cancellations" : "return_orders";
      const idKey = cancellation ? "cancel_ids" : "return_ids";
      const cases = cancellation ? cancellations : returns;
      if (body.order_ids) {
        assert.deepEqual(body.order_ids, [order]);
        const all = [...cases.values()];
        const next = url.searchParams.get("page_token");
        return Response.json({
          code: 0,
          data: {
            [dataKey]: next ? all.slice(1) : all.slice(0, 1),
            next_page_token: !next && all.length > 1 ? "MOCK_PAGE_2" : "",
          },
        });
      }
      assert.equal(body[idKey].length, 1);
      const row = cases.get(body[idKey][0]);
      return Response.json({ code: 0, data: row ? { [dataKey]: [row] } : {} });
    });
    const access = {
      provider,
      connectionId,
      accessToken: "MOCK_ACCESS",
      shopCipher: "MOCK_CIPHER",
    };
    const now = () => new Date(Date.now() + 2_000);
    const process = (enabled = true, at = now()) =>
      processTikTokShopWebhooks(db, target, {
        now: at,
        getAfterSalesAccess: enabled ? async () => access : undefined,
      });
    const send = async (
      eventType: number,
      data: Record<string, unknown>,
      delivery = randomUUID(),
    ) => {
      const body = JSON.stringify({
        type: eventType,
        tts_notification_id: delivery,
        shop_id: target.externalShopId,
        timestamp: start + 30,
        data: { order_id: order, ...data },
      });
      const signature = createHmac("sha256", env.TIKTOK_SHOP_APP_SECRET)
        .update(env.TIKTOK_SHOP_APP_KEY + body)
        .digest("hex");
      const posted = await receiveTikTokShopWebhook(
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
      assert.equal(posted.status, 200);
    };
    function cancel(
      caseId: string,
      index: number,
      status: string,
      version: number,
      replenishes: boolean,
      value: string,
    ) {
      cancellations.set(caseId, {
        cancel_id: caseId,
        order_id: order,
        cancel_type: "BUYER_CANCEL",
        cancel_status: status,
        update_time: start + version,
        should_replenish_stock: replenishes,
        refund_amount: amount(value),
        cancel_line_items: [
          {
            cancel_line_item_id: `${caseId}1`,
            order_line_item_id: lineIds[index],
            sku_id: sku,
            refund_amount: amount(value),
          },
        ],
      });
    }
    function refund(
      caseId: string,
      index: number,
      type: string,
      status: string,
      version: number,
      value: string,
    ) {
      returns.set(caseId, {
        return_id: caseId,
        order_id: order,
        return_type: type,
        return_status: status,
        update_time: start + version,
        refund_amount: amount(value),
        return_line_items: [
          {
            return_line_item_id: `${caseId}1`,
            order_line_item_id: lineIds[index],
            sku_id: sku,
            refund_amount: amount(value),
          },
        ],
      });
    }
    const balance = async () =>
      (
        await sql`SELECT site_available, tiktok_held, tiktok_reserved::int, physical_quantity::int
      FROM stock_balances WHERE variation_id = ${variation}`
      )[0];
    await send(1, { order_status: "PARTIALLY_SHIPPING", update_time: start });
    await process();
    assert.equal(
      (
        await processTikTokShopOrders(db, access, {
          now: now(),
          deferCancellationStock: true,
        })
      ).succeeded,
      1,
    );
    const [linked] =
      await sql`SELECT order_id FROM sales_channel_orders WHERE connection_id = ${connectionId} AND external_order_id = ${order}`;
    const localOrder = String(linked.order_id);
    const [first, second, third, fourth] = await sql<{ id: string }[]>`
      SELECT id FROM order_items WHERE order_id = ${localOrder} ORDER BY external_line_item_id`;
    const state = () => readTikTokAfterSales(db, localOrder);
    const cancellationNotices = () => sql`
      SELECT tiktok_reference, tiktok_reason FROM transactional_email_outbox
      WHERE tiktok_connection_id = ${connectionId} AND tiktok_external_order_id = ${order}
        AND kind = 'tiktok_order_cancelled'
    `;
    assert.deepEqual(await balance(), {
      site_available: 1,
      tiktok_held: 2,
      tiktok_reserved: 2,
      physical_quantity: 3,
    });

    cancel("99301", 2, "CANCELLATION_REQUEST_PENDING", 1, true, "25");
    await send(11, {
      cancel_id: "99301",
      cancel_status: "CANCELLATION_REQUEST_PENDING",
    });
    assert.equal((await process(false)).processed, 0);
    assert.equal((await process()).succeeded, 1);
    assert.equal((await balance()).tiktok_reserved, 2);
    assert.equal((await cancellationNotices()).length, 0);
    cancel("99301", 2, "CANCELLATION_REQUEST_SUCCESS", 2, true, "25");
    await send(11, {
      cancel_id: "99301",
      cancel_status: "CANCELLATION_REQUEST_SUCCESS",
    });
    assert.equal((await process()).succeeded, 1);
    assert.equal((await balance()).tiktok_reserved, 1);
    assert.equal((await state())?.refunded, 0);

    cancel("99301", 2, "CANCELLATION_REQUEST_COMPLETE", 3, true, "25");
    const duplicate = randomUUID();
    await Promise.all([
      send(11, { cancel_id: "99301" }, duplicate),
      send(11, { cancel_id: "99301" }, duplicate),
    ]);
    const concurrent = await Promise.all([process(), process()]);
    assert.equal(
      concurrent.reduce((count, report) => count + report.succeeded, 0),
      1,
    );
    cancel("99301", 2, "CANCELLATION_REQUEST_PENDING", 1, true, "25");
    await send(11, {
      cancel_id: "99301",
      cancel_status: "CANCELLATION_REQUEST_PENDING",
    });
    await process();
    assert.equal((await state())?.refunded, 2500);
    assert.deepEqual(
      [...(await cancellationNotices())],
      [{ tiktok_reference: "99301", tiktok_reason: "PARTIAL_CANCELLATION" }],
    );
    assert.equal(
      (await state())?.cases[0]?.external_status,
      "CANCELLATION_REQUEST_COMPLETE",
    );

    refund("99401", 0, "REFUND", "RETURN_OR_REFUND_REQUEST_COMPLETE", 4, "10");
    await send(12, { return_id: "99401", update_time: start + 4 });
    assert.equal((await process()).succeeded, 1);
    const refundOnly = (await state())?.cases.find(
      (item) => item.external_case_id === "99401",
    );
    assert.ok(refundOnly);
    await assert.rejects(
      inspectTikTokAfterSaleItem(db, {
        orderId: localOrder,
        afterSaleId: refundOnly.id,
        itemId: first.id,
        actorId: actor,
        sellable: true,
        evidence: "Vistoria [MOCK] reembolso sem devolução",
      }),
      { code: "AFTER_SALE_INSPECTION_UNAVAILABLE" },
    );
    assert.equal((await balance()).tiktok_held, 2);

    refund("99404", 0, "RETURN_AND_REFUND", "REJECT_RECEIVE_PACKAGE", 5, "15");
    await send(12, { return_id: "99404", update_time: start + 5 });
    await process();
    const rejected = (await state())?.cases.find(
      (item) => item.external_case_id === "99404",
    );
    assert.ok(rejected);
    await assert.rejects(
      inspectTikTokAfterSaleItem(db, {
        orderId: localOrder,
        afterSaleId: rejected.id,
        itemId: first.id,
        actorId: actor,
        sellable: true,
        evidence: "Vistoria [MOCK] devolução rejeitada",
      }),
      { code: "AFTER_SALE_INSPECTION_UNAVAILABLE" },
    );

    refund("99402", 1, "RETURN_AND_REFUND", "BUYER_SHIPPED_ITEM", 5, "35");
    await send(12, { return_id: "99402", update_time: start + 5 });
    await process();
    const received = (await state())?.cases.find(
      (item) => item.external_case_id === "99402",
    );
    assert.ok(received);
    const inspect = {
      orderId: localOrder,
      afterSaleId: received.id,
      itemId: second.id,
      actorId: actor,
      sellable: true,
      evidence: "Vistoria [MOCK] lote-2",
    };
    const receipts = await Promise.all([
      inspectTikTokAfterSaleItem(db, inspect),
      inspectTikTokAfterSaleItem(db, inspect),
    ]);
    assert.deepEqual(receipts.sort(), ["applied", "duplicate"]);
    assert.deepEqual(await balance(), {
      site_available: 1,
      tiktok_held: 3,
      tiktok_reserved: 1,
      physical_quantity: 4,
    });
    assert.equal((await state())?.refunded, 3500);
    refund(
      "99402",
      1,
      "RETURN_AND_REFUND",
      "RETURN_OR_REFUND_REQUEST_COMPLETE",
      6,
      "40",
    );
    await send(12, { return_id: "99402", update_time: start + 7 });
    assert.equal((await process()).failed, 1);
    refund(
      "99402",
      1,
      "RETURN_AND_REFUND",
      "RETURN_OR_REFUND_REQUEST_COMPLETE",
      7,
      "40",
    );
    assert.equal(
      (await process(true, new Date(Date.now() + 6 * 60_000))).succeeded,
      1,
    );
    assert.equal((await state())?.refunded, 7500);

    refund(
      "99403",
      1,
      "RETURN_AND_REFUND",
      "RETURN_OR_REFUND_REQUEST_COMPLETE",
      8,
      "15",
    );
    cancel("99302", 3, "CANCELLATION_REQUEST_COMPLETE", 9, false, "30");
    // Recover two changes by order and exercise pagination without a webhook.
    await refreshTikTokAfterSales(db, access, localOrder);
    await refreshTikTokAfterSales(db, access, localOrder);
    const finalCases = (await state())?.cases ?? [];
    assert.equal(
      finalCases.find((item) => item.external_case_id === "99403")
        ?.refund_issue,
      "OVERLAPPING_REFUND",
    );
    const otherReturn = finalCases.find(
      (item) => item.external_case_id === "99403",
    );
    assert.ok(otherReturn);
    assert.equal(
      await inspectTikTokAfterSaleItem(db, {
        ...inspect,
        afterSaleId: otherReturn.id,
      }),
      "duplicate",
    );
    const missing = finalCases.find(
      (item) => item.external_case_id === "99302",
    );
    assert.ok(missing);
    assert.equal((await balance()).tiktok_reserved, 1);
    assert.equal(
      await inspectTikTokAfterSaleItem(db, {
        ...inspect,
        afterSaleId: missing.id,
        itemId: fourth.id,
        sellable: false,
        evidence: "Vistoria [MOCK] item avariado",
      }),
      "applied",
    );
    assert.deepEqual(await balance(), {
      site_available: 1,
      tiktok_held: 2,
      tiktok_reserved: 0,
      physical_quantity: 3,
    });
    assert.equal((await state())?.refunded, 10500);
    const [proof] = await sql`SELECT
      (SELECT count(*)::int FROM stock_movements WHERE variation_id = ${variation} AND kind = 'tiktok_return_restocked') AS restocked,
      (SELECT count(*)::int FROM stock_movements WHERE variation_id = ${variation} AND kind = 'tiktok_after_sale_unfit') AS unfit,
      (SELECT count(*)::int FROM tiktok_after_sale_stock_decisions WHERE order_item_id = ${third.id}) AS released,
      (SELECT count(*)::int FROM payment_attempts WHERE order_id = ${localOrder}) AS site_payments`;
    assert.deepEqual(proof, {
      restocked: 1,
      unfit: 1,
      released: 1,
      site_payments: 0,
    });
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
