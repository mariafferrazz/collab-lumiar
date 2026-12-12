import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Sql } from "postgres";
import { executeVerifiedMigrations } from "../../scripts/lib/migration-executor";
import { loadVerifiedMigrations } from "../../scripts/lib/migration-manifest.mjs";
import {
  type MigrationRunnerOptions,
  runMigrations,
} from "../../scripts/lib/migration-runner";

export async function checkSalesChannelMigration(
  sql: Sql,
  options: MigrationRunnerOptions,
) {
  const migrationId = "0011_collab_sales_channels";
  const migrations = await loadVerifiedMigrations(path.resolve("drizzle"));
  const previousMigrations = migrations
    .filter((migration) => migration.id < migrationId)
    .map((migration) => migration.id);
  const baseline = await sql.begin((transaction) =>
    executeVerifiedMigrations(transaction, migrations, {
      allowedMigrationIds: new Set(previousMigrations),
      raise(code, message, cause) {
        throw new Error(`${code}: ${message}`, { cause });
      },
    }),
  );
  assert.deepEqual(baseline.applied, previousMigrations);

  const artistId = randomUUID();
  const productId = randomUUID();
  const otherProductId = randomUUID();
  const variationId = randomUUID();
  const otherVariationId = randomUUID();
  const customerId = randomUUID();
  const orderId = randomUUID();
  const paymentId = randomUUID();

  await sql`
    INSERT INTO artists (id, artistic_name, biography)
    VALUES (${artistId}, 'Artista de teste', 'Biografia de teste')
  `;
  await sql`
    INSERT INTO products (id, artist_id, name, slug, price_in_cents)
    VALUES (${productId}, ${artistId}, 'Cerâmica', 'ceramica', 14000),
           (${otherProductId}, ${artistId}, 'Papel', 'papel', 7000)
  `;
  await sql`
    INSERT INTO product_variations (id, product_id, sku, available_quantity)
    VALUES (${variationId}, ${productId}, 'CERAMICA', 7),
           (${otherVariationId}, ${otherProductId}, 'PAPEL', 1)
  `;
  await sql`
    INSERT INTO "user" (id, name, email, role)
    VALUES (${customerId}, 'Cliente de teste', 'canal@example.invalid', 'CUSTOMER')
  `;
  await sql`
    INSERT INTO orders (
      id, customer_user_id, status, recipient_name, postal_code,
      street, number, neighborhood, city, state_code, country_code,
      merchandise_subtotal_in_cents, shipping_amount_in_cents,
      total_amount_in_cents, reservation_expires_at
    ) VALUES (
      ${orderId}, ${customerId}, 'awaiting_payment', 'Cliente de teste',
      '28680000', 'Rua de Teste', '1', 'Centro', 'Nova Friburgo', 'RJ', 'BR',
      14000, 1000, 15000, now() + interval '15 minutes'
    )
  `;
  await sql`
    INSERT INTO payment_attempts (
      id, order_id, idempotency_key, request_sha256, environment,
      amount_in_cents, expires_at
    ) VALUES (
      ${paymentId}, ${orderId}, ${randomUUID()}, ${"a".repeat(64)},
      'test', 15000, now() + interval '15 minutes'
    )
  `;

  const upgrade = await runMigrations(options);
  assert.deepEqual(upgrade.applied, [
    migrationId,
    "0012_collab_tiktok_shop_authorization",
    "0013_collab_tiktok_shop_webhooks",
    "0014_collab_tiktok_shop_catalog",
    "0015_collab_multichannel_stock",
    "0016_collab_tiktok_shop_orders",
    "0017_collab_tiktok_shop_after_sales",
    "0018_collab_tiktok_shop_dispatches",
    "0019_collab_tiktok_shop_finance",
    "0020_collab_tiktok_shop_reconciliation",
    "0021_collab_tiktok_shop_notifications",
    "0022_collab_site_pricing_v3",
    "0023_collab_storefront_publication",
    "0024_collab_artist_logo",
  ]);
  assert.deepEqual(upgrade.skipped, previousMigrations);
  const retry = await runMigrations(options);
  assert.deepEqual(retry.applied, []);
  assert.ok(retry.skipped.includes(migrationId));

  const channels = await sql<{ code: string }[]>`
    SELECT code FROM sales_channels ORDER BY code
  `;
  assert.deepEqual(
    channels.map(({ code }) => code),
    ["site", "tiktok_shop"],
  );
  const [legacy] = await sql`
    SELECT available_quantity, orders.status, payment_attempts.amount_in_cents::int AS payment_amount
    FROM product_variations
    CROSS JOIN orders
    JOIN payment_attempts ON payment_attempts.order_id = orders.id
    WHERE product_variations.id = ${variationId}
      AND orders.id = ${orderId}
      AND payment_attempts.id = ${paymentId}
  `;
  assert.deepEqual(legacy, {
    available_quantity: 7,
    status: "awaiting_payment",
    payment_amount: 15000,
  });
  const [orderMapping] =
    await sql`SELECT count(*)::int AS total FROM sales_channel_orders`;
  assert.equal(orderMapping?.total, 0);

  const connectionId = randomUUID();
  const otherConnectionId = randomUUID();
  await sql`
    INSERT INTO sales_channel_connections (id, channel_code, environment, external_shop_id)
    VALUES (${connectionId}, 'tiktok_shop', 'sandbox', 'shop-1'),
           (${otherConnectionId}, 'tiktok_shop', 'production', 'shop-1')
  `;
  await assert.rejects(
    sql`
    INSERT INTO sales_channel_connections (channel_code, environment, external_shop_id)
    VALUES ('tiktok_shop', 'sandbox', 'shop-1')
  `,
    { code: "23505" },
  );
  await assert.rejects(
    sql`
    INSERT INTO sales_channel_connections (channel_code, environment, external_shop_id)
    VALUES ('site', 'sandbox', 'shop-1')
  `,
    { code: "23514" },
  );

  await sql`
    INSERT INTO sales_channel_products (connection_id, product_id, external_product_id)
    VALUES (${connectionId}, ${productId}, 'product-1'),
           (${otherConnectionId}, ${productId}, 'product-1')
  `;
  await assert.rejects(
    sql`
    INSERT INTO sales_channel_products (connection_id, product_id, external_product_id)
    VALUES (${connectionId}, ${otherProductId}, 'product-1')
  `,
    { code: "23505" },
  );
  await sql`
    INSERT INTO sales_channel_skus (connection_id, product_id, variation_id, external_sku_id)
    VALUES (${connectionId}, ${productId}, ${variationId}, 'sku-1')
  `;
  await assert.rejects(
    sql`
    INSERT INTO sales_channel_skus (connection_id, product_id, variation_id, external_sku_id)
    VALUES (${connectionId}, ${productId}, ${otherVariationId}, 'sku-2')
  `,
    {
      code: "23503",
      constraint_name: "sales_channel_skus_product_variation_fk",
    },
  );
  await assert.rejects(
    sql`
    INSERT INTO sales_channel_skus (connection_id, product_id, variation_id, external_sku_id)
    VALUES (${otherConnectionId}, ${otherProductId}, ${otherVariationId}, 'sku-2')
  `,
    { code: "23503", constraint_name: "sales_channel_skus_product_mapping_fk" },
  );

  const registerOrder = () => sql`
    INSERT INTO sales_channel_orders (connection_id, external_order_id)
    VALUES (${connectionId}, 'order-1')
    ON CONFLICT (connection_id, external_order_id) DO NOTHING
    RETURNING order_id
  `;
  const imports = await Promise.all([registerOrder(), registerOrder()]);
  assert.deepEqual(imports.flat(), [{ order_id: null }]);
  await sql`
    INSERT INTO sales_channel_orders (connection_id, external_order_id)
    VALUES (${otherConnectionId}, 'order-1')
  `;
  const [linked] = await sql`
    UPDATE sales_channel_orders SET order_id = ${orderId}
    WHERE connection_id = ${connectionId} AND external_order_id = 'order-1'
    RETURNING order_id
  `;
  assert.equal(linked?.order_id, orderId);
  await assert.rejects(
    sql`
    UPDATE sales_channel_orders SET order_id = ${orderId}
    WHERE connection_id = ${otherConnectionId} AND external_order_id = 'order-1'
  `,
    { code: "23505" },
  );

  await sql`
    INSERT INTO sales_channel_sync_state (connection_id, resource, updated_at)
    VALUES (${connectionId}, 'orders', '2000-01-01T00:00:00Z'),
           (${connectionId}, 'inventory', '2000-01-01T00:00:00Z')
  `;
  const [sync] = await sql`
    UPDATE sales_channel_sync_state
    SET cursor = 'next-page', watermark_at = now(), last_succeeded_at = now()
    WHERE connection_id = ${connectionId} AND resource = 'orders'
    RETURNING cursor, updated_at > '2000-01-01T00:00:00Z' AS touched
  `;
  assert.deepEqual(sync, { cursor: "next-page", touched: true });
  await assert.rejects(
    sql`
    INSERT INTO sales_channel_sync_state (connection_id, resource, cursor)
    VALUES (${connectionId}, 'catalog', ' ')
  `,
    { code: "23514" },
  );
}
