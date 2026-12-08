import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";

import * as schema from "@/db/schema";
import { MercadoPagoClient } from "@/lib/payments/mercado-pago-client";
import { prepareMercadoPagoPreference } from "@/lib/payments/mercado-pago-preference";
import { beginPaymentAttempt } from "@/lib/payments/repository";
import { createTikTokShopClient } from "@/lib/server/tiktok-shop/client";
import {
  dispatchTikTokPackage,
  readTikTokDispatchOptions,
  reconcileTikTokDispatch,
} from "@/lib/server/tiktok-shop/dispatch";
import {
  configuredTikTokLogisticsConfirmation,
  readMelhorEnvioTikTokApproval,
  readTikTokFulfillment,
  readTikTokLogisticsConfirmation,
  readTikTokTracking,
  readTikTokShippingLabel as requestLabel,
  quoteTikTokSellerPackage as requestQuote,
} from "@/lib/server/tiktok-shop/fulfillment";

export async function checkChannelRouting(sql: Sql) {
  const env = {
    TIKTOK_SHOP_ENABLED: "true",
    TIKTOK_SHOP_APP_KEY: "MOCK_ROUTING_KEY",
    TIKTOK_SHOP_APP_SECRET: "MOCK_ROUTING_SECRET",
    TIKTOK_SHOP_LOGISTICS_ENABLED: "true",
    TIKTOK_SHOP_ENVIRONMENT: "sandbox",
    TIKTOK_SHOP_SHOP_ID: "99550",
    TIKTOK_SHOP_LOGISTICS_CONFIRMATION: "",
  };
  const previous = Object.keys(env).map(
    (key) => [key, process.env[key]] as const,
  );
  Object.assign(process.env, env);
  try {
    const db = drizzle({ client: sql, schema });
    const website = randomUUID();
    const websiteRetry = randomUUID();
    const marketplace = randomUUID();
    const buyer = randomUUID();
    const artist = randomUUID();
    const product = randomUUID();
    const variation = randomUUID();
    const connectionId = randomUUID();
    const expiresAt = new Date(Date.now() + 60 * 60_000);
    await sql`INSERT INTO "user" (id, name, email, role)
      VALUES (${buyer}, '[MOCK] Comprador', 'route-mock@example.invalid', 'CUSTOMER')`;
    for (const id of [website, websiteRetry]) {
      await sql`INSERT INTO orders (id, customer_user_id, status, recipient_name, postal_code, street, number, neighborhood, city, state_code,
        merchandise_subtotal_in_cents, shipping_amount_in_cents, total_amount_in_cents, reservation_expires_at)
        VALUES (${id}, ${buyer}, 'awaiting_payment', 'Comprador sintético', '28616000', 'Rua teste', '10', 'Centro', 'Lumiar', 'RJ',
          10000, 1500, 11500, ${expiresAt.toISOString()})`;
    }
    await sql`INSERT INTO orders (id, status, merchandise_subtotal_in_cents, shipping_amount_in_cents, total_amount_in_cents, payment_provider)
      VALUES (${marketplace}, 'preparing_shipment', 10000, 1500, 11500, 'tiktok_shop')`;
    await sql`INSERT INTO sales_channel_connections (id, channel_code, environment, external_shop_id, status)
      VALUES (${connectionId}, 'tiktok_shop', 'sandbox', '99550', 'active')`;
    const remoteOrder = "99551";
    const packageId = "99552";
    const lineId = "99554";
    const optionId = "99555";
    const carrierId = "99556";
    const warehouseId = "99557";
    const remoteTime = Math.floor(Date.now() / 1000);
    await sql`INSERT INTO sales_channel_orders (order_id, connection_id, external_order_id, external_status, remote_updated_at)
      VALUES (${marketplace}, ${connectionId}, ${remoteOrder}, 'AWAITING_COLLECTION', to_timestamp(${remoteTime}))`;
    await sql`INSERT INTO artists (id, artistic_name, biography)
      VALUES (${artist}, '[MOCK] Artista Roteamento', 'Dados de teste')`;
    await sql`INSERT INTO products (id, artist_id, name, slug, price_in_cents)
      VALUES (${product}, ${artist}, 'Peça [MOCK]', 'mock-routing-piece', 10000)`;
    await sql`INSERT INTO product_variations (id, product_id, sku, available_quantity)
      VALUES (${variation}, ${product}, 'MOCK-ROUTING', 1)`;
    await sql`INSERT INTO sales_channel_products (connection_id, product_id, external_product_id)
      VALUES (${connectionId}, ${product}, '99558')`;
    await sql`INSERT INTO sales_channel_skus (connection_id, product_id, variation_id, external_sku_id)
      VALUES (${connectionId}, ${product}, ${variation}, '99559')`;
    await sql`INSERT INTO order_items (order_id, product_id, variation_id, artist_id, product_name, artist_name,
      sku, external_line_item_id, variation_snapshot, quantity, unit_price_in_cents, subtotal_in_cents)
      VALUES (${marketplace}, ${product}, ${variation}, ${artist}, 'Peça [MOCK]', 'Artista [MOCK]', 'MOCK-ROUTING',
      ${lineId}, '{"externalSkuId":"99559"}', 1, 10000, 10000)`;
    await sql`INSERT INTO shipping_profiles (product_id, item_weight_grams, item_height_cm, item_width_cm, item_length_cm,
      package_weight_grams, package_height_cm, package_width_cm, package_length_cm)
      VALUES (${product}, 350, 7, 12, 12, 500, 10, 16, 16)`;

    const sitePayment = (orderId: string) => ({
      orderId,
      customerUserId: buyer,
      amountInCents: 11500,
      expiresAt,
      idempotencyKey: randomUUID(),
      environment: "test" as const,
    });
    await assert.rejects(beginPaymentAttempt(db, sitePayment(marketplace)), {
      code: "INVALID_ORDER",
    });
    await assert.rejects(
      sql`INSERT INTO payment_attempts (order_id, idempotency_key, request_sha256, environment, amount_in_cents, expires_at)
      VALUES (${marketplace}, ${randomUUID()}, ${"a".repeat(64)}, 'test', 11500, ${expiresAt.toISOString()})`,
      { code: "23514" },
    );
    const makePayment = async (orderId: string) => {
      const data = sitePayment(orderId);
      const attempt = await beginPaymentAttempt(db, data);
      return {
        orderId,
        paymentAttemptId: attempt.id,
        idempotencyKey: data.idempotencyKey,
        items: [
          {
            id: variation,
            title: "Pedido [MOCK]",
            quantity: 1,
            unitPriceInCents: 10000,
          },
        ],
        shippingAmountInCents: 1500,
        payerEmail: "mock@example.invalid",
        expiresAt,
        returnBaseUrl: "https://example.invalid",
      };
    };
    let lookups = 0;
    let creates = 0;
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const reply = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sending = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const input = await makePayment(website);
    const preference = {
      id: "MOCK-MP-1",
      checkoutUrl:
        "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=MOCK-MP-1",
    };
    const provider = {
      findPreferenceByExternalReference: async () => {
        lookups += 1;
        return null;
      },
      createPreference: async () => {
        creates += 1;
        entered();
        await reply;
        return preference;
      },
    };
    await assert.rejects(
      prepareMercadoPagoPreference(db, provider, {
        ...input,
        orderId: marketplace,
      }),
      { code: "INVALID_ORDER" },
    );
    assert.equal(lookups, 0);
    const first = prepareMercadoPagoPreference(db, provider, input);
    await Promise.race([sending, first]);
    try {
      await assert.rejects(prepareMercadoPagoPreference(db, provider, input), {
        code: "CONFLICT",
      });
    } finally {
      release();
    }
    assert.equal((await first).idempotent, false);
    assert.equal(
      (await prepareMercadoPagoPreference(db, provider, input)).idempotent,
      true,
    );
    assert.equal(creates, 1);
    await assert.rejects(beginPaymentAttempt(db, sitePayment(website)), {
      code: "CONFLICT",
    });

    const retry = await makePayment(websiteRetry);
    const recovered = { ...preference, id: "MOCK-MP-2" };
    let providerHasReceipt = false;
    const interrupted = {
      findPreferenceByExternalReference: async () =>
        providerHasReceipt ? recovered : null,
      createPreference: async () => {
        creates += 1;
        throw new Error("MOCK_PROVIDER_TIMEOUT_AFTER_COMMIT");
      },
    };
    await assert.rejects(
      prepareMercadoPagoPreference(db, interrupted, retry),
      /MOCK_PROVIDER_TIMEOUT/,
    );
    await assert.rejects(prepareMercadoPagoPreference(db, interrupted, retry), {
      code: "CONFLICT",
    });
    assert.equal(creates, 2);
    providerHasReceipt = true;
    assert.deepEqual(
      await prepareMercadoPagoPreference(db, interrupted, retry),
      { ...recovered, idempotent: true },
    );
    const [marketplacePayments] =
      await sql`SELECT count(*)::int AS total FROM payment_attempts WHERE order_id = ${marketplace}`;
    assert.equal(marketplacePayments.total, 0);

    let matches = 0;
    const paymentApi = new MercadoPagoClient(
      "test",
      "MOCK_MP_TOKEN",
      async (url) => {
        const request = new URL(String(url));
        if (request.pathname === "/checkout/preferences/search") {
          assert.equal(request.searchParams.get("external_reference"), website);
          return Response.json({
            elements: Array.from({ length: matches }, () => ({
              id: preference.id,
            })),
            total: matches,
          });
        }
        assert.equal(
          request.pathname,
          `/checkout/preferences/${preference.id}`,
        );
        return Response.json({
          id: preference.id,
          init_point: preference.checkoutUrl,
          external_reference: website,
          metadata: {
            collab_order_id: website,
            collab_payment_attempt_id: input.paymentAttemptId,
          },
        });
      },
    );
    assert.equal(
      await paymentApi.findPreferenceByExternalReference(website),
      null,
    );
    matches = 1;
    assert.deepEqual(
      await paymentApi.findPreferenceByExternalReference(
        website,
        input.paymentAttemptId,
      ),
      preference,
    );
    await assert.rejects(
      paymentApi.findPreferenceByExternalReference(website, randomUUID()),
      { code: "INVALID_RESPONSE" },
    );
    matches = 2;
    await assert.rejects(
      paymentApi.findPreferenceByExternalReference(website),
      { code: "INVALID_RESPONSE" },
    );

    let mode: "TIKTOK" | "SELLER" = "TIKTOK";
    let orderStatus = "AWAITING_COLLECTION";
    let packageStatus = "PROCESSING";
    let packageSubStatus = "RTS";
    let updatedAt = remoteTime;
    let belongsToOrder = true;
    let carrierAllowed = true;
    let labelUrl =
      "https://documents.tiktokglobalshop.com/mock-label?signature=synthetic";
    let loadCount = 0;
    let labelCalls = 0;
    let carrierCalls = 0;
    let melhorEnvioCalls = 0;
    let externalRequests = 0;
    let pendingInvoice = false;
    let activePackage = packageId;
    let remoteTracking: string | undefined;
    let handoverMethod: string | undefined;
    let publishedSlot: { start_time: number; end_time: number } | undefined;
    let loseResponse = false;
    let onShip: () => void = () => {};
    let waitForShip: Promise<void> | undefined;
    const pickupSlot = {
      start_time: remoteTime + 3600,
      end_time: remoteTime + 7200,
    };
    const shipCalls: unknown[] = [];
    const tiktok = createTikTokShopClient(async (url, init) => {
      externalRequests += 1;
      const request = new URL(String(url));
      assert.equal(request.origin, "https://open-api.tiktokglobalshop.com");
      assert.equal(request.searchParams.get("shop_cipher"), "MOCK_CIPHER");
      const success = (data: unknown) => Response.json({ code: 0, data });
      if (
        request.pathname ===
        `/fulfillment/202309/packages/${activePackage}/ship`
      ) {
        assert.equal(init?.method, "POST");
        shipCalls.push(JSON.parse(String(init.body)));
        onShip();
        await waitForShip;
        if (loseResponse) throw new Error("[MOCK] Resposta perdida");
        return success({});
      }
      assert.equal(init?.method, "GET");
      if (request.pathname === "/order/202507/orders") {
        assert.equal(request.searchParams.get("ids"), remoteOrder);
        return success({
          orders: [
            {
              id: remoteOrder,
              shipping_type: mode,
              warehouse_id: warehouseId,
              status: orderStatus,
              update_time: updatedAt,
              need_upload_invoice: pendingInvoice
                ? "NEED_INVOICE"
                : "INVOICE_UPLOADED",
              fulfillment_type: "FULFILLMENT_BY_SELLER",
              packages: [{ id: activePackage }],
            },
          ],
        });
      }
      if (
        request.pathname === `/fulfillment/202309/packages/${activePackage}`
      ) {
        return success({
          package_id: activePackage,
          orders: [{ id: belongsToOrder ? remoteOrder : "99553" }],
          shipping_type: mode,
          package_status: packageStatus,
          package_sub_status: packageSubStatus,
          delivery_option_id: optionId,
          tracking_number: remoteTracking,
          shipping_provider_id: remoteTracking ? carrierId : undefined,
          shipping_provider_name: remoteTracking
            ? "Transportadora [MOCK]"
            : undefined,
          handover_method: handoverMethod,
          pickup_slot: publishedSlot,
          order_line_item_ids: [lineId],
          recipient_address: { region_code: "BR", postal_code: "28616-000" },
        });
      }
      if (
        request.pathname ===
        `/fulfillment/202309/packages/${activePackage}/handover_time_slots`
      ) {
        assert.equal(mode, "TIKTOK");
        return success({
          can_pickup: true,
          can_drop_off: true,
          pickup_slots: [{ ...pickupSlot, avaliable: true }],
        });
      }
      if (
        request.pathname ===
        `/fulfillment/202309/orders/${remoteOrder}/tracking`
      ) {
        return success({
          tracking: [
            {
              description: "Postado [MOCK]",
              update_time_millis: 1750000000000,
            },
            {
              description: "Em trânsito [MOCK]",
              update_time_millis: 1750000060000,
            },
            { description: "Inválido", update_time_millis: -1 },
          ],
        });
      }
      if (
        request.pathname ===
        `/fulfillment/202309/packages/${packageId}/shipping_documents`
      ) {
        assert.equal(
          request.searchParams.get("document_type"),
          "SHIPPING_LABEL",
        );
        labelCalls += 1;
        return success({ doc_url: labelUrl });
      }
      assert.equal(
        request.pathname,
        `/logistics/202309/delivery_options/${optionId}/shipping_providers`,
      );
      assert.equal(request.searchParams.get("warehouse_region"), "BR");
      assert.equal(request.searchParams.get("buyer_region"), "BR");
      carrierCalls += 1;
      return success({
        shipping_providers: carrierAllowed
          ? [{ id: carrierId, name: "Transportadora [MOCK]" }]
          : [],
      });
    });
    const access = async () => {
      loadCount += 1;
      return {
        provider: tiktok,
        connectionId,
        accessToken: "MOCK_ACCESS",
        shopCipher: "MOCK_CIPHER",
      };
    };
    const target = { externalShopId: "99550", environment: "sandbox" as const };
    const confirmation = () => ({ ...target, mode });
    const readTikTokShippingLabel = (
      ...args: Parameters<typeof requestLabel> extends [...infer Input, unknown]
        ? Input
        : never
    ) => requestLabel(...args, confirmation());
    const quoteTikTokSellerPackage = (
      ...args: Parameters<typeof requestQuote> extends [...infer Input, unknown]
        ? Input
        : never
    ) => requestQuote(...args, confirmation());
    const approval = readMelhorEnvioTikTokApproval(
      JSON.stringify({
        shopId: "99550",
        environment: "sandbox",
        warehouseId,
        deliveryOptionId: optionId,
        shippingProviderId: carrierId,
        melhorEnvioServiceId: "2:3",
        originPostalCode: "28680000",
        approvalReference: "[MOCK] Aprovação sintética",
        expiresAt: expiresAt.toISOString(),
      }),
    );
    assert.ok(approval);
    const quote = async (
      request: Parameters<Parameters<typeof quoteTikTokSellerPackage>[5]>[0],
    ) => {
      melhorEnvioCalls += 1;
      assert.equal(request.originPostalCode, "28680000");
      assert.equal(request.destinationPostalCode, "28616000");
      assert.equal(request.volumes.length, 1);
      return [
        {
          id: "2:4",
          carrierName: "Indevida",
          serviceName: "Outro",
          priceInCents: 1000,
          deliveryTimeInDays: 1,
        },
        {
          id: "2:3",
          carrierName: "Autorizada [MOCK]",
          serviceName: "Aprovado",
          priceInCents: 1500,
          deliveryTimeInDays: 3,
        },
      ];
    };
    const confirmationJson = JSON.stringify({
      shopId: "99550",
      environment: "sandbox",
      mode: "TIKTOK",
      confirmationReference: "[MOCK] Seller Center",
    });
    assert.equal(configuredTikTokLogisticsConfirmation(), null);
    assert.equal(
      readTikTokLogisticsConfirmation(confirmationJson, {
        ...target,
        externalShopId: "123",
      }),
      null,
    );
    assert.equal(
      readTikTokLogisticsConfirmation(confirmationJson, {
        ...target,
        environment: "production",
      }),
      null,
    );
    process.env.TIKTOK_SHOP_LOGISTICS_CONFIRMATION = confirmationJson;
    assert.deepEqual(configuredTikTokLogisticsConfirmation(), confirmation());
    process.env.TIKTOK_SHOP_LOGISTICS_ENABLED = "false";
    assert.equal(configuredTikTokLogisticsConfirmation(), null);
    await assert.rejects(
      requestLabel(db, access, marketplace, packageId, null),
      { code: "LOGISTICS_UNCONFIRMED" },
    );
    await assert.rejects(readTikTokTracking(db, access, marketplace, null), {
      code: "LOGISTICS_UNCONFIRMED",
    });
    await assert.rejects(
      readTikTokFulfillment(db, access, marketplace, {
        ...target,
        externalShopId: "123",
        mode,
      }),
      { code: "LOGISTICS_UNCONFIRMED" },
    );
    assert.equal(externalRequests, 0);
    await assert.rejects(
      readTikTokShippingLabel(db, access, website, packageId),
      { code: "WRONG_ORDER_CHANNEL" },
    );
    await assert.rejects(
      quoteTikTokSellerPackage(db, access, website, packageId, approval, quote),
      { code: "WRONG_ORDER_CHANNEL" },
    );
    assert.equal(loadCount, 0);
    assert.equal(
      (await readTikTokFulfillment(db, access, marketplace, confirmation()))
        .mode,
      "platform",
    );
    await assert.rejects(
      quoteTikTokSellerPackage(
        db,
        access,
        marketplace,
        packageId,
        approval,
        quote,
      ),
      { code: "MELHOR_ENVIO_NOT_AUTHORIZED" },
    );
    await assert.rejects(
      readTikTokShippingLabel(db, access, marketplace, "99553"),
      { code: "PACKAGE_UNAVAILABLE" },
    );
    updatedAt = remoteTime - 1;
    await assert.rejects(
      readTikTokShippingLabel(db, access, marketplace, packageId),
      { code: "PACKAGE_UNAVAILABLE" },
    );
    updatedAt = remoteTime;
    belongsToOrder = false;
    await assert.rejects(
      readTikTokShippingLabel(db, access, marketplace, packageId),
      { code: "PACKAGE_UNAVAILABLE" },
    );
    belongsToOrder = true;
    packageSubStatus = "RTSING";
    await assert.rejects(
      readTikTokShippingLabel(db, access, marketplace, packageId),
      { code: "LABEL_NOT_READY" },
    );
    assert.equal(labelCalls, 0);
    packageSubStatus = "RTS";
    assert.equal(
      await readTikTokShippingLabel(db, access, marketplace, packageId),
      labelUrl,
    );
    assert.equal(
      await readTikTokShippingLabel(db, access, marketplace, packageId),
      labelUrl,
    );
    labelUrl = "https://tiktokshop.com.example.invalid/fake";
    await assert.rejects(
      readTikTokShippingLabel(db, access, marketplace, packageId),
      { code: "LABEL_UNAVAILABLE" },
    );
    mode = "SELLER";
    orderStatus = "AWAITING_SHIPMENT";
    packageStatus = "TO_FULFILL";
    await assert.rejects(
      readTikTokShippingLabel(db, access, marketplace, packageId),
      { code: "LABEL_NOT_READY" },
    );
    assert.equal(labelCalls, 3);
    await assert.rejects(
      quoteTikTokSellerPackage(db, access, marketplace, packageId, null, quote),
      { code: "MELHOR_ENVIO_NOT_AUTHORIZED" },
    );
    await assert.rejects(
      quoteTikTokSellerPackage(
        db,
        access,
        marketplace,
        packageId,
        { ...approval, shopId: "123" },
        quote,
      ),
      { code: "MELHOR_ENVIO_NOT_AUTHORIZED" },
    );
    assert.equal(carrierCalls, 0);
    carrierAllowed = false;
    await assert.rejects(
      quoteTikTokSellerPackage(
        db,
        access,
        marketplace,
        packageId,
        approval,
        quote,
      ),
      { code: "MELHOR_ENVIO_NOT_AUTHORIZED" },
    );
    assert.equal(melhorEnvioCalls, 0);
    carrierAllowed = true;
    assert.equal(
      (
        await quoteTikTokSellerPackage(
          db,
          access,
          marketplace,
          packageId,
          approval,
          quote,
        )
      ).id,
      "2:3",
    );
    assert.equal(melhorEnvioCalls, 1);

    const requestFor = () =>
      [db, access, marketplace, activePackage, confirmation()] as const;
    const sellerSelection = {
      actorUserId: buyer,
      handover: null,
      carrierId,
      tracking: "MOCK.TRK-563",
    };
    packageSubStatus = "STOCKING";
    pendingInvoice = true;
    await assert.rejects(
      dispatchTikTokPackage(...requestFor(), sellerSelection),
      { code: "PACKAGE_NOT_DISPATCHABLE" },
    );
    pendingInvoice = false;
    await assert.rejects(
      dispatchTikTokPackage(...requestFor(), {
        ...sellerSelection,
        carrierId: "999",
      }),
      { code: "CARRIER_OR_TRACKING_INVALID" },
    );
    assert.equal(shipCalls.length, 0);
    loseResponse = true;
    assert.equal(
      await dispatchTikTokPackage(...requestFor(), sellerSelection),
      "review",
    );
    assert.deepEqual(shipCalls, [
      {
        self_shipment: {
          tracking_number: "MOCK.TRK-563",
          shipping_provider_id: carrierId,
        },
      },
    ]);
    assert.equal(
      await dispatchTikTokPackage(...requestFor(), sellerSelection),
      "review",
    );
    orderStatus = "IN_TRANSIT";
    packageStatus = "FULFILLING";
    remoteTracking = "DIFFERENT";
    assert.equal(await reconcileTikTokDispatch(...requestFor()), "review");
    remoteTracking = "MOCK.TRK-563";
    assert.equal(await reconcileTikTokDispatch(...requestFor()), "accepted");
    const delivered = await readTikTokFulfillment(
      db,
      access,
      marketplace,
      confirmation(),
    );
    assert.equal(delivered.packages[0]?.status, "FULFILLING");
    assert.equal(delivered.packages[0]?.tracking, remoteTracking);
    assert.equal(delivered.packages[0]?.carrier, "Transportadora [MOCK]");
    assert.equal(delivered.packages[0]?.dispatchable, false);
    assert.deepEqual(
      (await readTikTokTracking(db, access, marketplace, confirmation())).map(
        ({ description }) => description,
      ),
      ["Em trânsito [MOCK]", "Postado [MOCK]"],
    );
    assert.equal(shipCalls.length, 1);

    mode = "TIKTOK";
    activePackage = "99560";
    orderStatus = "AWAITING_SHIPMENT";
    packageStatus = "TO_FULFILL";
    remoteTracking = undefined;
    loseResponse = false;
    assert.deepEqual(await readTikTokDispatchOptions(...requestFor()), {
      mode: "platform",
      dropOff: true,
      slots: [pickupSlot],
    });
    const platformSelection = {
      actorUserId: buyer,
      carrierId: null,
      tracking: null,
      handover: null,
    };
    await assert.rejects(
      dispatchTikTokPackage(...requestFor(), {
        ...platformSelection,
        handover: "123:456",
      }),
      { code: "HANDOVER_UNAVAILABLE" },
    );
    let releaseDispatch: () => void = () => {};
    waitForShip = new Promise<void>((resolve) => {
      releaseDispatch = resolve;
    });
    const dispatched = new Promise<void>((resolve) => {
      onShip = resolve;
    });
    const pickupSelection = {
      ...platformSelection,
      handover: `${pickupSlot.start_time}:${pickupSlot.end_time}`,
    };
    const firstDispatch = dispatchTikTokPackage(
      ...requestFor(),
      pickupSelection,
    );
    try {
      await Promise.race([dispatched, firstDispatch]);
      assert.equal(
        await dispatchTikTokPackage(...requestFor(), pickupSelection),
        "review",
      );
    } finally {
      releaseDispatch();
    }
    assert.equal(await firstDispatch, "accepted");
    assert.deepEqual(shipCalls[1], {
      handover_method: "PICKUP",
      pickup_slot: pickupSlot,
    });
    assert.equal(shipCalls.length, 2);
    activePackage = "99561";
    assert.equal(
      await dispatchTikTokPackage(...requestFor(), {
        ...platformSelection,
        handover: "DROP_OFF",
      }),
      "accepted",
    );
    assert.deepEqual(shipCalls[2], { handover_method: "DROP_OFF" });
    packageStatus = "PROCESSING";
    packageSubStatus = "RTS";
    orderStatus = "AWAITING_COLLECTION";
    handoverMethod = "PICKUP";
    publishedSlot = pickupSlot;
    activePackage = "99560";
    assert.equal(await reconcileTikTokDispatch(...requestFor()), "accepted");
    assert.equal(melhorEnvioCalls, 1);
    assert.equal(labelCalls, 3);
    assert.equal(shipCalls.length, 3);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
