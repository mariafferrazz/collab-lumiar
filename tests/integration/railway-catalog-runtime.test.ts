import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import dns from "node:dns";
import test from "node:test";

import { assertIsolatedTestTarget } from "../../scripts/lib/migration-runner";

const fixtureJson = process.env.COLLAB_RAILWAY_TEST_FIXTURE;

test("catálogo Railway, falha de conexão, frete e checkout em PostgreSQL descartável [MOCK provedores]", {
  skip: !fixtureJson,
}, async (t) => {
  assert.ok(fixtureJson);
  const fixture: {
    slug: string;
    productId: string;
    variationId: string;
    connectionId: string;
    checkoutSkuId: string;
    incompatibleSkuId: string;
    customerId: string;
    addressId: string;
  } = JSON.parse(fixtureJson);
  const isolatedDsn = process.env.COLLAB_TEST_DATABASE_URL;
  assert.ok(isolatedDsn);
  assertIsolatedTestTarget(
    process.env.DATABASE_ENVIRONMENT,
    process.env.MIGRATION_TARGET,
    isolatedDsn,
  );
  const url = new URL(isolatedDsn);
  const address = url.hostname.replace(/^\[|\]$/gu, "");
  url.hostname = "checkout-test.railway.internal";
  const marker = "COLLAB_RAILWAY_HOMOLOGACAO_FIXTURE";
  Object.assign(process.env, {
    NODE_ENV: "production",
    RAILWAY_ENVIRONMENT_NAME: "homologacao",
    CATALOG_DATA_SOURCE: "persisted-railway",
    DATABASE_URL: url.toString(),
    COLLAB_RAILWAY_DATABASE_MARKER: marker,
    BETTER_AUTH_URL: "https://collab.example.invalid",
    MELHOR_ENVIO_ENVIRONMENT: "sandbox",
    MELHOR_ENVIO_ORIGIN_POSTAL_CODE: "28616000",
    MELHOR_ENVIO_CLIENT_ID: "fixture",
    MELHOR_ENVIO_CLIENT_SECRET: "fixture",
    MELHOR_ENVIO_APP_NAME: "COLLAB Fixture",
    MELHOR_ENVIO_TECHNICAL_EMAIL: "fixture@example.invalid",
    MELHOR_ENVIO_ACCESS_TOKEN: "fixture",
    MELHOR_ENVIO_REFRESH_TOKEN: "fixture",
    MERCADO_PAGO_CHECKOUT_ENABLED: "true",
    MERCADO_PAGO_ENVIRONMENT: "test",
    MERCADO_PAGO_COLLECTOR_ID: "12345",
    MERCADO_PAGO_RETURN_BASE_URL: "https://collab.example.invalid",
    MERCADO_PAGO_ACCESS_TOKEN: "fixture",
    MERCADO_PAGO_WEBHOOK_SECRET: "fixture",
  });

  // O processo de teste simula somente o DNS privado e o limite de requisição Next.
  let available = false;
  t.mock.method(
    dns,
    "lookup",
    (
      hostname: string,
      options: { all?: boolean },
      callback: (
        error: Error | null,
        target?: string | { address: string; family: number }[],
        family?: number,
      ) => void,
    ) => {
      assert.equal(hostname, url.hostname);
      const family = address.includes(":") ? 6 : 4;
      queueMicrotask(() => {
        if (available)
          callback(null, options.all ? [{ address, family }] : address, family);
        else
          callback(
            Object.assign(new Error("DNS indisponível [MOCK]"), {
              code: "ENOTFOUND",
            }),
          );
      });
    },
  );
  t.mock.module("next/server", {
    namedExports: { connection: async () => {} },
  });

  const { railwayCatalogTarget, verifyRailwayCatalogDatabase } = await import(
    "@/lib/server/railway-catalog-database"
  );
  assert.throws(
    () => railwayCatalogTarget(isolatedDsn, marker),
    /Destino privado/,
  );
  assert.throws(
    () => railwayCatalogTarget(`${url}?host=127.0.0.1`, marker),
    /Destino privado/,
  );
  const { database } = await import("@/lib/server/database");
  const { adminCatalogPreview, publicCatalog } = await import(
    "@/lib/server/catalog"
  );
  try {
    assert.equal(publicCatalog.source(), "persisted-railway");
    await assert.rejects(
      publicCatalog.listProducts(),
      /verificar o PostgreSQL privado/,
    );
    available = true;
    await assert.rejects(
      verifyRailwayCatalogDatabase(
        database,
        railwayCatalogTarget(url.toString(), "COLLAB_RAILWAY_WRONG"),
      ),
      /identidade ou o schema/,
    );

    const sql = database.$client;
    const migrationId = "0022_collab_site_pricing_v3";
    const [original] =
      await sql`SELECT checksum_sha256 FROM collab_schema_migrations WHERE migration_id = ${migrationId}`;
    assert.ok(original);
    await sql`UPDATE collab_schema_migrations SET checksum_sha256 = repeat('0', 64) WHERE migration_id = ${migrationId}`;
    try {
      await assert.rejects(
        publicCatalog.listProducts(),
        /identidade ou o schema/,
      );
    } finally {
      await sql`UPDATE collab_schema_migrations SET checksum_sha256 = ${original.checksum_sha256} WHERE migration_id = ${migrationId}`;
    }

    const detail = await publicCatalog.productBySlug(fixture.slug);
    assert.equal(detail?.id, fixture.productId);
    assert.equal(detail.priceInCents, 16_000);
    assert.equal(detail.availableQuantity, 2);
    assert.equal(
      detail.variations.find(({ id }) => id === fixture.incompatibleSkuId)
        ?.priceInCents,
      null,
    );
    await assert.rejects(
      adminCatalogPreview.byId(fixture.productId),
      /ambiente local explícito/,
    );
    const { adminCatalog } = await import("@/lib/server/admin/catalog");
    const { createTikTokCatalogStore } = await import(
      "@/lib/server/tiktok-shop/catalog-store"
    );
    const tiktok = createTikTokCatalogStore(database, fixture.connectionId);
    assert.equal(
      (await adminCatalog.product(fixture.productId))?.product.id,
      detail.id,
    );
    const mapping = await tiktok.state(detail.id);
    assert.equal(mapping.link?.productId, detail.id);
    assert.equal(mapping.mappedSkus[0]?.variationId, fixture.variationId);

    let isTestSeller = false;
    let preferencesCreated = 0;
    t.mock.method(
      globalThis,
      "fetch",
      async (input: URL | Request | string, init?: RequestInit) => {
        const endpoint = new URL(
          input instanceof Request ? input.url : input.toString(),
        );
        if (endpoint.hostname === "sandbox.melhorenvio.com.br") {
          assert.equal(endpoint.pathname, "/api/v2/me/shipment/calculate");
          assert.equal(init?.method, "POST");
          assert.equal(init?.redirect, "error");
          return Response.json([
            {
              id: 2,
              name: "Entrega simulada",
              custom_price: "12.45",
              custom_delivery_time: 4,
              company: { id: 1, name: "Transportadora simulada" },
            },
          ]);
        }
        if (endpoint.hostname === "api.mercadolibre.com") {
          assert.equal(endpoint.pathname, "/users/me");
          return Response.json({
            id: 12345,
            tags: [isTestSeller ? "test_user" : "normal"],
          });
        }
        assert.equal(endpoint.hostname, "api.mercadopago.com");
        if (endpoint.pathname === "/checkout/preferences/search") {
          return Response.json({ elements: [], total: 0 });
        }
        assert.equal(endpoint.pathname, "/checkout/preferences");
        assert.equal(init?.method, "POST");
        preferencesCreated += 1;
        return Response.json({
          id: "fixture-railway",
          collector_id: 12345,
          init_point:
            "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=fixture-railway",
        });
      },
    );
    const { quoteShipping } = await import("@/lib/server/shipping");
    const items = [
      { productId: detail.id, variationId: fixture.checkoutSkuId, quantity: 1 },
    ];
    process.env.MELHOR_ENVIO_ENVIRONMENT = "production";
    await assert.rejects(quoteShipping({ postalCode: "28616000", items }), {
      code: "CONFIGURATION_ERROR",
    });
    process.env.MELHOR_ENVIO_ENVIRONMENT = "sandbox";
    const [option] = (await quoteShipping({ postalCode: "28616000", items }))
      .options;
    assert.equal(option?.priceInCents, 1245);
    await assert.rejects(
      quoteShipping({
        postalCode: "28616000",
        items: [
          {
            ...items[0],
            productId: detail.id,
            variationId: fixture.incompatibleSkuId,
            quantity: 1,
          },
        ],
      }),
      { code: "ITEM_UNAVAILABLE" },
    );
    const { createMercadoPagoCheckout } = await import("@/lib/server/payments");
    const request = {
      customerUserId: fixture.customerId,
      customerEmail: "fixture@example.invalid",
      untrustedInput: {
        addressId: fixture.addressId,
        idempotencyKey: randomUUID(),
        items,
        shippingOptionId: option.id,
      },
    };
    await assert.rejects(createMercadoPagoCheckout(request), {
      code: "PAYMENT_UNAVAILABLE",
    });
    assert.equal(preferencesCreated, 0);
    const [stock] = await sql`
      SELECT available_quantity FROM product_variations WHERE id = ${fixture.checkoutSkuId}
    `;
    assert.equal(stock?.available_quantity, 1);
    isTestSeller = true;
    const payment = await createMercadoPagoCheckout(request);
    const [order] = await sql`
      SELECT o.total_amount_in_cents, i.financial_calculation_version, r.status
      FROM orders o JOIN order_items i ON i.order_id = o.id
      JOIN stock_reservations r ON r.order_id = o.id WHERE o.id = ${payment.orderId}
    `;
    assert.equal(payment.preferenceId, "fixture-railway");
    assert.equal(preferencesCreated, 1);
    assert.match(
      payment.checkoutUrl,
      /^https:\/\/www\.mercadopago\.com\.br\//u,
    );
    assert.deepEqual(
      { ...order },
      {
        total_amount_in_cents: "17245",
        financial_calculation_version: "collab-pricing-v3",
        status: "active",
      },
    );
  } finally {
    await database.$client.end({ timeout: 5 });
  }
});
