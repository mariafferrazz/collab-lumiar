import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import * as schema from "@/db/schema";
import {
  applyStockChannelCommand,
  StockChannelError,
} from "@/lib/server/multichannel-stock";
import { createTikTokShopClient } from "@/lib/server/tiktok-shop/client";
import { processTikTokStock } from "@/lib/server/tiktok-shop/stock-sync";

export async function mapStockFixture(
  sql: Sql,
  productId: string,
  variationId: string,
) {
  const connectionId = randomUUID();
  const target = { environment: "sandbox", externalShopId: "96000" } as const;
  await sql`
    INSERT INTO sales_channel_connections (id, channel_code, environment, external_shop_id, status)
    VALUES (${connectionId}, 'tiktok_shop', ${target.environment}, ${target.externalShopId}, 'active')
  `;
  await sql`
    INSERT INTO sales_channel_products (connection_id, product_id, external_product_id)
    VALUES (${connectionId}, ${productId}, '96001')
  `;
  await sql`
    INSERT INTO sales_channel_skus (connection_id, product_id, variation_id, external_sku_id)
    VALUES (${connectionId}, ${productId}, ${variationId}, '96002')
  `;
  return { connectionId, target };
}

export async function checkMultichannelStock(sql: Sql) {
  const env = {
    TIKTOK_SHOP_ENABLED: "true",
    TIKTOK_SHOP_APP_KEY: "MOCK_STOCK_KEY",
    TIKTOK_SHOP_APP_SECRET: "MOCK_STOCK_SECRET",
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
    const variationId = randomUUID();
    await sql`INSERT INTO "user" (id, name, email, role)
      VALUES (${actor}, 'Admin de estoque simulado', 'tiktok-stock@example.invalid', 'ADMIN')`;
    await sql`INSERT INTO artists (id, artistic_name, biography) VALUES (${artist}, '[MOCK] Estoque', 'Teste isolado')`;
    await sql`INSERT INTO products (id, artist_id, name, slug, price_in_cents)
      VALUES (${product}, ${artist}, '[MOCK] Peça única', 'tiktok-stock-mock', 10000)`;
    await sql`INSERT INTO product_variations (id, product_id, sku, available_quantity)
      VALUES (${variationId}, ${product}, 'STOCK-MOCK-1', 1)`;
    const { connectionId, target } = await mapStockFixture(
      sql,
      product,
      variationId,
    );
    const request = {
      id: randomUUID(),
      variationId,
      kind: "allocate",
      quantity: 1,
      exclusive: true,
      warehouseId: "201",
    } as const;
    const apply = (command: Parameters<typeof applyStockChannelCommand>[2]) =>
      applyStockChannelCommand(db, actor, command, target);
    const concurrentAllocation = await Promise.all([
      apply(request),
      apply(request),
    ]);
    assert.deepEqual(concurrentAllocation.sort(), ["applied", "duplicate"]);
    await assert.rejects(
      apply({ ...request, warehouseId: "202" }),
      StockChannelError,
    );
    await assert.rejects(
      apply({ ...request, id: randomUUID() }),
      StockChannelError,
    );
    await assert.rejects(
      sql`UPDATE product_variations SET available_quantity = -1 WHERE id = ${variationId}`,
      { code: "23514" },
    );
    await assert.rejects(
      sql`UPDATE product_variations SET available_quantity = 1 WHERE id = ${variationId}`,
      { code: "23514", constraint_name: "stock_exclusivity" },
    );
    async function balance() {
      const [row] =
        await sql`SELECT site_available, site_reserved::int, tiktok_held, physical_quantity::int
        FROM stock_balances WHERE variation_id = ${variationId}`;
      return row;
    }
    assert.deepEqual(await balance(), {
      site_available: 0,
      site_reserved: 0,
      tiktok_held: 1,
      physical_quantity: 1,
    });
    let available = 0;
    let committed = 0;
    let loseResponse = true;
    const writes: number[] = [];
    const provider = createTikTokShopClient(async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://open-api.tiktokglobalshop.com");
      assert.equal(url.searchParams.get("shop_cipher"), "MOCK_CIPHER");
      const success = (data: unknown) => Response.json({ code: 0, data });
      switch (url.pathname) {
        case "/product/202309/inventory/search":
          assert.deepEqual(JSON.parse(String(init?.body)), {
            sku_ids: ["96002"],
          });
          return success({
            inventory: [
              {
                product_id: "96001",
                skus: [
                  {
                    id: "96002",
                    total_available_quantity: available,
                    total_committed_quantity: committed,
                    warehouse_inventory: [
                      {
                        warehouse_id: "201",
                        available_quantity: available,
                        committed_quantity: committed,
                      },
                    ],
                  },
                ],
              },
            ],
          });
        case "/logistics/202309/warehouses":
          return success({
            warehouses: [
              {
                id: "201",
                type: "SALES_WAREHOUSE",
                sub_type: "DOMESTIC_WAREHOUSE",
                effect_status: "ENABLED",
              },
            ],
          });
        case "/product/202309/products/96001/inventory/update": {
          const body = JSON.parse(String(init?.body));
          const quantity = body.skus[0].inventory[0].quantity;
          assert.deepEqual(body, {
            sku_warehouse_stock_update_mode: "INCREMENTAL",
            skus: [
              { id: "96002", inventory: [{ warehouse_id: "201", quantity }] },
            ],
          });
          writes.push(quantity);
          available = quantity;
          if (loseResponse) {
            loseResponse = false;
            throw new Error(
              "[MOCK] Timeout após confirmar a atualização remota",
            );
          }
          return success({ errors: [] });
        }
        default:
          throw new Error("Requisição inesperada no mock de estoque.");
      }
    });
    const run = () =>
      processTikTokStock(db, {
        accessToken: "MOCK_TOKEN",
        shopCipher: "MOCK_CIPHER",
        connectionId,
        provider,
      });
    const report = await Promise.all([run(), run()]);
    assert.equal(
      report.reduce((sum, item) => sum + item.failed, 0),
      1,
    );
    assert.deepEqual(writes, [1]);
    const [uncertain] = await sql`
      SELECT state, divergence FROM tiktok_stock_allocations WHERE variation_id = ${variationId}`;
    assert.deepEqual(uncertain, {
      state: "review",
      divergence: "UNCERTAIN_PUBLISH",
    });
    const retryNow =
      () => sql`UPDATE tiktok_stock_allocations SET next_attempt_at = now() - interval '1 second'
      WHERE variation_id = ${variationId}`;
    await retryNow();
    await run();
    assert.deepEqual(writes, [1]);
    committed = 1;
    await apply({
      id: randomUUID(),
      variationId,
      kind: "drain",
      allocationId: request.id,
    });
    await retryNow();
    assert.equal((await run()).succeeded, 1);
    assert.deepEqual(writes, [1, 0]);
    const settle = {
      id: randomUUID(),
      variationId,
      kind: "settle",
      allocationId: request.id,
      sold: 1,
      evidence: "Relatório sintético MOCK-9600",
    } as const;
    await assert.rejects(apply(settle), StockChannelError);
    committed = 0;
    await retryNow();
    await run();
    await sql`UPDATE tiktok_stock_allocations SET observed_at = now() - interval '3 minutes' WHERE variation_id = ${variationId}`;
    await assert.rejects(apply(settle), StockChannelError);
    await retryNow();
    await run();
    await sql`INSERT INTO sales_channel_sync_state (connection_id, resource, reconcile_requested_at)
      VALUES (${connectionId}, 'inventory', clock_timestamp())`;
    await assert.rejects(apply(settle), StockChannelError);
    assert.equal((await run()).succeeded, 1);
    assert.equal(await apply(settle), "applied");
    assert.equal(await apply(settle), "duplicate");
    assert.deepEqual(await balance(), {
      site_available: 0,
      site_reserved: 0,
      tiktok_held: 0,
      physical_quantity: 0,
    });
    const [ledger] = await sql`
      SELECT sum(site_available_delta)::int AS site, sum(tiktok_held_delta)::int AS tiktok
      FROM stock_movements WHERE variation_id = ${variationId}`;
    assert.deepEqual(ledger, { site: 0, tiktok: 0 });
    await assert.rejects(
      sql`DELETE FROM stock_movements WHERE variation_id = ${variationId}`,
    );

    await apply({
      id: randomUUID(),
      variationId,
      kind: "policy",
      exclusive: "shared",
    });
    await sql`UPDATE product_variations SET available_quantity = 3 WHERE id = ${variationId}`;
    const shared = {
      ...request,
      id: randomUUID(),
      exclusive: false,
      quantity: 2,
    };
    await apply(shared);
    await retryNow();
    assert.equal((await run()).succeeded, 1);
    assert.deepEqual(writes, [1, 0, 2]);
    available = 1;
    await retryNow();
    await run();
    const [decreased] =
      await sql`SELECT divergence FROM tiktok_stock_allocations WHERE variation_id = ${variationId}`;
    assert.deepEqual(decreased, { divergence: "SALE_OR_EXTERNAL_CHANGE" });
    assert.deepEqual(writes, [1, 0, 2]);
    await assert.rejects(
      apply({ ...settle, id: randomUUID() }),
      StockChannelError,
    );
    await apply({
      id: randomUUID(),
      variationId,
      kind: "drain",
      allocationId: shared.id,
    });
    await retryNow();
    await run();
    assert.deepEqual(writes, [1, 0, 2, 0]);
    await apply({ ...settle, id: randomUUID(), allocationId: shared.id });
    assert.deepEqual(await balance(), {
      site_available: 2,
      site_reserved: 0,
      tiktok_held: 0,
      physical_quantity: 2,
    });
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
