import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  MercadoPagoConfigurationError,
  resolveMercadoPagoConfiguration,
} from "@/lib/payments/config";
import { MercadoPagoClient } from "@/lib/payments/mercado-pago-client";
import {
  isLatePayment,
  validateCheckoutPreparation,
  verifiedPaymentMatchesExpectations,
} from "@/lib/payments/validation";
import {
  parseMercadoPagoWebhook,
  validateMercadoPagoSignature,
} from "@/lib/payments/webhook";

const orderId = "ae62be84-2aa1-4cc8-9f29-232462b70545";
const productId = "cc55cf64-3782-444a-8b44-4a751f70c665";
const variationId = "316f12ad-e4d5-4576-9e2f-3ba387135dea";
const addressId = "112d5bb0-8356-4f06-9747-7c927b285fab";
const idempotencyKey = "00000000-0000-4000-8000-000000000002";

function checkoutInput() {
  return {
    orderId,
    paymentAttemptId: idempotencyKey,
    idempotencyKey,
    payerEmail: "cliente@example.invalid",
    items: [
      {
        id: variationId,
        title: "Peça autoral",
        quantity: 2,
        unitPriceInCents: 14_001,
      },
    ],
    shippingAmountInCents: 1_990,
    expiresAt: new Date("2030-01-01T12:00:00.000Z"),
    returnBaseUrl: "https://loja.example.invalid/",
  };
}

test("configuração mantém checkout desativado e separa teste de produção", () => {
  const base = {
    NODE_ENV: "development",
    MERCADO_PAGO_ENVIRONMENT: "test",
    MERCADO_PAGO_ACCESS_TOKEN: "test-token",
    MERCADO_PAGO_WEBHOOK_SECRET: "webhook-secret",
    MERCADO_PAGO_COLLECTOR_ID: "collector-1",
    MERCADO_PAGO_RETURN_BASE_URL: "https://loja.example.invalid",
  };
  assert.equal(resolveMercadoPagoConfiguration(base).checkoutEnabled, false);
  assert.equal(
    resolveMercadoPagoConfiguration({
      ...base,
      MERCADO_PAGO_CHECKOUT_ENABLED: "true",
    }).checkoutEnabled,
    true,
  );
  assert.throws(
    () =>
      resolveMercadoPagoConfiguration({
        ...base,
        MERCADO_PAGO_ENVIRONMENT: "production",
      }),
    MercadoPagoConfigurationError,
  );
  assert.throws(
    () =>
      resolveMercadoPagoConfiguration({
        ...base,
        MERCADO_PAGO_ACCESS_TOKEN: "",
      }),
    MercadoPagoConfigurationError,
  );
  assert.throws(
    () =>
      resolveMercadoPagoConfiguration({
        ...base,
        MERCADO_PAGO_RETURN_BASE_URL: "http://localhost:3000",
      }),
    MercadoPagoConfigurationError,
  );
});

test("runtime otimizado permite apenas o modo comercial do ambiente Railway verificado", () => {
  const homologation = {
    NODE_ENV: "production",
    RAILWAY_ENVIRONMENT_NAME: "homologacao",
    CATALOG_DATA_SOURCE: "persisted-railway",
    COLLAB_RAILWAY_DATABASE_MARKER: "COLLAB_RAILWAY_HOMOLOGACAO_FIXTURE",
    BETTER_AUTH_URL: "https://homolog.example.invalid",
    MERCADO_PAGO_ENVIRONMENT: "test",
    MERCADO_PAGO_ACCESS_TOKEN: "APP_USR-fixture",
    MERCADO_PAGO_WEBHOOK_SECRET: "fixture-secret",
    MERCADO_PAGO_COLLECTOR_ID: "12345",
    MERCADO_PAGO_RETURN_BASE_URL: "https://homolog.example.invalid",
  };
  assert.equal(
    resolveMercadoPagoConfiguration(homologation).environment,
    "test",
  );
  for (const invalid of [
    { RAILWAY_ENVIRONMENT_NAME: "production" },
    { COLLAB_RAILWAY_DATABASE_MARKER: "COLLAB_RAILWAY_PRODUCTION" },
    { CATALOG_DATA_SOURCE: "demo" },
    { MERCADO_PAGO_ENVIRONMENT: "production" },
    { MERCADO_PAGO_RETURN_BASE_URL: "https://producao.example.invalid" },
  ]) {
    assert.throws(
      () => resolveMercadoPagoConfiguration({ ...homologation, ...invalid }),
      MercadoPagoConfigurationError,
    );
  }
  const live = {
    ...homologation,
    RAILWAY_ENVIRONMENT_NAME: "production",
    COLLAB_RAILWAY_DATABASE_MARKER: "COLLAB_RAILWAY_PRODUCTION",
    MERCADO_PAGO_ENVIRONMENT: "production",
  };
  assert.equal(resolveMercadoPagoConfiguration(live).environment, "production");
  assert.throws(
    () =>
      resolveMercadoPagoConfiguration({
        ...live,
        MERCADO_PAGO_ACCESS_TOKEN: "TEST-fixture",
      }),
    MercadoPagoConfigurationError,
  );
});

test("entrada pública ignora preço, frete e total enviados pelo navegador", () => {
  const parsed = validateCheckoutPreparation({
    addressId,
    idempotencyKey,
    shippingOptionId: "1:2",
    items: [
      {
        productId,
        variationId,
        quantity: 1,
        unitPriceInCents: 1,
      },
    ],
    shippingAmountInCents: 1,
    totalAmountInCents: 2,
  });
  assert.deepEqual(parsed, {
    success: true,
    data: {
      addressId,
      idempotencyKey,
      shippingOptionId: "1:2",
      items: [{ productId, variationId, quantity: 1 }],
    },
  });
  assert.equal(
    validateCheckoutPreparation({
      addressId,
      idempotencyKey,
      items: [{ productId, variationId, quantity: 1 }],
    }).success,
    false,
  );
});

test("criação da preferência envia itens, frete e URLs validados sem dados de cartão", async () => {
  let observedUrl = "";
  let observedHeaders: Headers | undefined;
  let observedBody: Record<string, unknown> | undefined;
  const client = new MercadoPagoClient(
    "test",
    "private-token",
    async (input, init) => {
      observedUrl = String(input);
      observedHeaders = new Headers(init?.headers);
      observedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({
        id: "preference-1",
        init_point:
          "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=preference-1",
      });
    },
  );
  const preference = await client.createPreference(checkoutInput());
  assert.equal(observedUrl, "https://api.mercadopago.com/checkout/preferences");
  assert.equal(observedHeaders?.get("authorization"), "Bearer private-token");
  assert.equal(observedHeaders?.get("x-idempotency-key"), idempotencyKey);
  assert.equal(observedBody?.external_reference, orderId);
  assert.deepEqual(observedBody?.shipments, {
    cost: 19.9,
    mode: "not_specified",
  });
  assert.equal(
    ((observedBody?.back_urls ?? {}) as Record<string, string>).success,
    "https://loja.example.invalid/pagamento/retorno/sucesso",
  );
  assert.equal(
    observedBody?.notification_url,
    "https://loja.example.invalid/api/webhooks/mercado-pago",
  );
  assert.equal("card" in (observedBody ?? {}), false);
  assert.equal("payer" in (observedBody ?? {}), false);
  assert.equal(preference.id, "preference-1");
});

test("adaptador rejeita link legado, domínio externo e recebedor divergente", async () => {
  const official = "https://www.mercadopago.com.br/checkout/fixture";
  for (const payload of [
    {
      sandbox_init_point: "https://sandbox.mercadopago.com.br/checkout/fixture",
      collector_id: 12345,
    },
    { init_point: "https://malicious.example/checkout", collector_id: 12345 },
    { init_point: official, collector_id: 67890 },
  ]) {
    const client = new MercadoPagoClient(
      "test",
      "private-token",
      async () => Response.json({ id: "preference-1", ...payload }),
      "12345",
    );
    await assert.rejects(client.createPreference(checkoutInput()), {
      code: "INVALID_RESPONSE",
    });
  }
});

test("confere ID e tipo da conta antes de operar com token APP_USR", async () => {
  let body: { id: number; tags?: string[] } = {
    id: 12345,
    tags: ["test_user"],
  };
  const identify: typeof fetch = async (input, init) => {
    assert.equal(String(input), "https://api.mercadolibre.com/users/me");
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      "Bearer APP_USR-fixture",
    );
    assert.equal(init?.redirect, "error");
    return Response.json(body);
  };
  const testSeller = new MercadoPagoClient(
    "test",
    "APP_USR-fixture",
    identify,
    "12345",
  );
  const liveSeller = new MercadoPagoClient(
    "production",
    "APP_USR-fixture",
    identify,
    "12345",
  );
  await testSeller.assertSeller();
  await assert.rejects(liveSeller.assertSeller(), {
    code: "AUTHENTICATION_ERROR",
  });
  body = { id: 12345, tags: ["normal"] };
  await liveSeller.assertSeller();
  await assert.rejects(testSeller.assertSeller(), {
    code: "AUTHENTICATION_ERROR",
  });
  body = { id: 67890, tags: ["test_user"] };
  await assert.rejects(testSeller.assertSeller(), {
    code: "AUTHENTICATION_ERROR",
  });
  body = { id: 12345 };
  await assert.rejects(liveSeller.assertSeller(), {
    code: "AUTHENTICATION_ERROR",
  });
});

test("consulta normaliza estados oficiais sem confiar no webhook", async () => {
  const cases = [
    ["pending", "pending"],
    ["approved", "approved"],
    ["rejected", "rejected"],
    ["cancelled", "cancelled"],
    ["refunded", "refunded"],
    ["charged_back", "disputed"],
  ] as const;
  for (const [providerStatus, expected] of cases) {
    const client = new MercadoPagoClient("test", "private-token", async () =>
      Response.json({
        id: 123456,
        external_reference: orderId,
        metadata: { collab_payment_attempt_id: idempotencyKey },
        status: providerStatus,
        status_detail: "detail",
        transaction_amount: 299.92,
        currency_id: "BRL",
        collector_id: 98765,
        live_mode: false,
        payment_method_id: "pix",
        payment_type_id: "bank_transfer",
        date_last_updated: "2026-11-26T12:00:00.000Z",
      }),
    );
    assert.equal(
      (await client.getPayment("123456")).normalizedStatus,
      expected,
    );
  }
});

test("consulta preserva taxa, líquido, reembolso e liberação verificados", async () => {
  const client = new MercadoPagoClient("test", "private-token", async () =>
    Response.json({
      id: 123456,
      external_reference: orderId,
      metadata: { collab_payment_attempt_id: idempotencyKey },
      status: "approved",
      status_detail: "accredited",
      transaction_amount: 150,
      currency_id: "BRL",
      collector_id: 98765,
      live_mode: false,
      fee_details: [{ type: "mercadopago_fee", amount: 3.2 }],
      transaction_details: { net_received_amount: 146.8 },
      amount_refunded: 0,
      money_release_status: "released",
      money_release_date: "2026-11-27T12:00:00.000Z",
      date_last_updated: "2026-11-27T12:00:00.000Z",
    }),
  );
  const payment = await client.getPayment("123456");
  assert.equal(payment.actualPaymentFeeInCents, 320);
  assert.equal(payment.netReceivedInCents, 14_680);
  assert.equal(payment.refundedAmountInCents, 0);
  assert.equal(payment.moneyReleaseStatus, "released");
  assert.equal(
    payment.moneyReleaseDate?.toISOString(),
    "2026-11-27T12:00:00.000Z",
  );
});

test("assinatura oficial HMAC é validada com proteção contra replay", () => {
  const now = new Date("2026-11-26T12:00:00.000Z");
  const timestamp = String(now.getTime());
  const requestId = "request-123";
  const dataId = "payment-456";
  const secret = "webhook-secret";
  const manifest = `id:${dataId};request-id:${requestId};ts:${timestamp};`;
  const digest = createHmac("sha256", secret).update(manifest).digest("hex");
  const signature = `ts=${timestamp},v1=${digest}`;
  assert.match(
    validateMercadoPagoSignature({
      signature,
      requestId,
      dataId,
      secret,
      now,
    }).signatureSha256,
    /^[a-f0-9]{64}$/u,
  );
  assert.throws(() =>
    validateMercadoPagoSignature({
      signature: `ts=${timestamp},v1=${"0".repeat(64)}`,
      requestId,
      dataId,
      secret,
      now,
    }),
  );
  assert.throws(() =>
    validateMercadoPagoSignature({
      signature,
      requestId,
      dataId,
      secret,
      now: new Date(now.getTime() + 11 * 60_000),
    }),
  );
});

test("notificação exige payment, IDs correspondentes e estrutura conhecida", () => {
  const raw = JSON.stringify({
    id: 12345,
    live_mode: false,
    type: "payment",
    action: "payment.updated",
    data: { id: "999999999" },
  });
  assert.equal(
    parseMercadoPagoWebhook(raw, "999999999").notification.resourceId,
    "999999999",
  );
  assert.throws(() => parseMercadoPagoWebhook(raw, "outro"));
  assert.throws(() =>
    parseMercadoPagoWebhook(
      JSON.stringify({
        id: 1,
        live_mode: false,
        type: "merchant_order",
        action: "payment.updated",
        data: { id: "999999999" },
      }),
      "999999999",
    ),
  );
});

test("valor, moeda, conta e ambiente divergentes exigem reconciliação", () => {
  const payment = {
    id: "payment-1",
    externalReference: orderId,
    paymentAttemptReference: idempotencyKey,
    status: "approved",
    statusDetail: "accredited",
    normalizedStatus: "approved" as const,
    amountInCents: 29_992,
    currency: "BRL",
    collectorId: "collector-1",
    liveMode: false,
    paymentMethodId: "pix",
    paymentTypeId: "bank_transfer",
    actualPaymentFeeInCents: 300,
    netReceivedInCents: 29_692,
    refundedAmountInCents: 0,
    moneyReleaseStatus: "pending",
    moneyReleaseDate: null,
    observedAt: new Date("2026-11-26T12:00:00.000Z"),
    payloadSha256: "a".repeat(64),
  };
  const notification = {
    providerEventId: "event-1",
    resourceId: payment.id,
    type: "payment" as const,
    action: "payment.updated",
    liveMode: false,
  };
  const expected = {
    payment,
    notification,
    expectedLiveMode: false,
    expectedCollectorId: "collector-1",
    expectedAmountInCents: 29_992,
  };
  assert.equal(verifiedPaymentMatchesExpectations(expected), true);
  assert.equal(
    verifiedPaymentMatchesExpectations({
      ...expected,
      expectedAmountInCents: 1,
    }),
    false,
  );
  assert.equal(
    verifiedPaymentMatchesExpectations({
      ...expected,
      expectedCollectorId: "outra-conta",
    }),
    false,
  );
  assert.equal(
    isLatePayment(new Date("2026-11-26T11:59:59.000Z"), payment.observedAt),
    true,
  );
});

test("checkout permanece bloqueado antes de banco, frete ou provedor", async () => {
  const [service, checkoutRoute, webhookRoute, returnPage] = await Promise.all([
    readFile("src/lib/server/payments.ts", "utf8"),
    readFile("src/app/api/storefront/checkout/mercado-pago/route.ts", "utf8"),
    readFile("src/app/api/webhooks/mercado-pago/route.ts", "utf8"),
    readFile("src/app/pagamento/retorno/[status]/page.tsx", "utf8"),
  ]);
  assert.match(
    service,
    /MERCADO_PAGO_CHECKOUT_ENABLED\?\.trim\(\) !== "true"/u,
  );
  assert.match(service, /quoteShipping/u);
  assert.match(service, /confirmPayment/u);
  assert.match(checkoutRoute, /readSession/u);
  assert.match(webhookRoute, /validateMercadoPagoSignature/u);
  assert.match(webhookRoute, /processMercadoPagoWebhook/u);
  assert.doesNotMatch(
    returnPage,
    /confirmPayment|update\(orders\)|ACCESS_TOKEN/u,
  );
  assert.doesNotMatch(
    `${checkoutRoute}\n${returnPage}`,
    /MERCADO_PAGO_ACCESS_TOKEN|MERCADO_PAGO_WEBHOOK_SECRET/u,
  );
});
