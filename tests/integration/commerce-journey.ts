import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  financialOrderSnapshots,
  financialPayables,
} from "@/db/schema/financial-operations";
import { fiscalSettings } from "@/db/schema/fiscal";
import { orders } from "@/db/schema/orders";
import { AdminOperationError } from "@/lib/admin/types";
import { reconcileFinancialSnapshot } from "@/lib/financial/operations";
import {
  getFiscalDashboard,
  recordFiscalSettingsReview,
} from "@/lib/fiscal/repository";
import {
  advanceAdminOrderStatus,
  cancelCustomerOrder,
  getCustomerOrder,
  listCustomerOrders,
} from "@/lib/orders/repository";
import { OrderOperationError } from "@/lib/orders/types";
import { MercadoPagoClient } from "@/lib/payments/mercado-pago-client";
import {
  beginPaymentAttempt,
  completePaymentPreference,
  findPaymentAttemptForOrder,
} from "@/lib/payments/repository";
import { MelhorEnvioClient } from "@/lib/shipping/melhor-envio-client";
import { normalizeBrazilianPostalCode } from "@/lib/shipping/validation";

export async function mockShippingQuote() {
  const token = randomBytes(24).toString("base64url");
  let price = "12.45";
  let unavailable = false;
  const client = new MelhorEnvioClient(
    {
      environment: "sandbox",
      clientId: "e2e-only",
      clientSecret: token,
      appName: "COLLAB E2E",
      technicalEmail: "e2e@example.invalid",
    },
    {
      load: async () => ({ accessToken: token, refreshToken: token }),
      save: async () => undefined,
    },
    async (url, init) => {
      assert.equal(
        String(url),
        "https://sandbox.melhorenvio.com.br/api/v2/me/shipment/calculate",
      );
      const request = JSON.parse(String(init?.body));
      assert.equal(request.to.postal_code, "28616000");
      return unavailable
        ? new Response(null, { status: 503 })
        : Response.json([
            {
              id: 2,
              name: "Frete sintético",
              custom_price: price,
              custom_delivery_time: 4,
              company: { id: 1, name: "Transportadora sintética" },
            },
          ]);
    },
  );
  const quote = (postalCode: string) =>
    client.quote({
      originPostalCode: "28680000",
      destinationPostalCode: normalizeBrazilianPostalCode(postalCode),
      volumes: [
        { width: 15, height: 10, length: 20, weight: 1, insurance_value: 150 },
      ],
    });
  assert.throws(() => quote("CEP inválido"));
  const [initial] = await quote("28616-000");
  assert.equal(initial?.priceInCents, 1245);
  unavailable = true;
  await assert.rejects(quote("28616-000"), { code: "PROVIDER_ERROR" });
  unavailable = false;
  price = "14.75";
  const [updated] = await quote("28616-000");
  assert.equal(updated?.priceInCents, 1475);
  const quotedAt = new Date();
  return {
    amountInCents: updated.priceInCents,
    serviceId: updated.id,
    quotedAt,
    expiresAt: new Date(quotedAt.getTime() + 60 * 60_000),
  };
}

export async function verifyPaymentJourney(
  database: Parameters<typeof beginPaymentAttempt>[0],
  input: {
    orderId: string;
    adminId: string;
    buyerId: string;
    otherId: string;
    unitPrice: number;
    shipping: number;
  },
) {
  assert.equal(process.env.DATABASE_ENVIRONMENT, "test");
  assert.equal(process.env.MIGRATION_TARGET, "isolated-postgres");
  assert.equal(process.env.DATABASE_URL, process.env.COLLAB_TEST_DATABASE_URL);
  assert.ok(process.env.DATABASE_URL);
  const order = await getCustomerOrder(database, input.buyerId, input.orderId);
  assert.ok(order?.reservationExpiresAt);
  assert.equal(order.status, "awaiting_payment");
  assert.equal(order.merchandiseSubtotalInCents, input.unitPrice);
  assert.equal(order.shippingAmountInCents, input.shipping);
  const total = input.unitPrice + input.shipping;
  assert.equal(order.totalAmountInCents, total);
  const attemptInput = {
    orderId: input.orderId,
    customerUserId: input.buyerId,
    idempotencyKey: randomUUID(),
    environment: "test" as const,
    amountInCents: total,
    expiresAt: order.reservationExpiresAt,
  };
  const attempt = await beginPaymentAttempt(database, attemptInput);
  assert.equal(
    (await beginPaymentAttempt(database, attemptInput)).id,
    attempt.id,
  );

  const secret = randomBytes(32).toString("base64url");
  const collector = "e2e-collector";
  const resourceId = "synthetic-payment";
  const env = {
    MERCADO_PAGO_ENVIRONMENT: "test",
    MERCADO_PAGO_CHECKOUT_ENABLED: "false",
    MERCADO_PAGO_ACCESS_TOKEN: randomBytes(24).toString("base64url"),
    MERCADO_PAGO_WEBHOOK_SECRET: secret,
    MERCADO_PAGO_COLLECTOR_ID: collector,
    MERCADO_PAGO_RETURN_BASE_URL: "https://collab-e2e.invalid",
  };
  const originalEnv = Object.keys(env).map(
    (key) => [key, process.env[key]] as const,
  );
  Object.assign(process.env, env);
  let status = "pending";
  let failure: "network" | "invalid" | null = null;
  let consulted = 0;
  const fee = 500;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (target, init) => {
    const url = new URL(String(target));
    if (url.origin === "https://api.mercadolibre.com") {
      assert.equal(url.pathname, "/users/me");
      return Response.json({ id: collector, tags: ["test_user"] });
    }
    assert.equal(url.origin, "https://api.mercadopago.com");
    if (url.pathname === "/checkout/preferences" && init?.method === "POST") {
      const payload = JSON.parse(String(init.body));
      assert.equal(payload.external_reference, input.orderId);
      assert.equal(payload.shipments.cost, input.shipping / 100);
      return Response.json({
        id: "synthetic-preference",
        init_point: "https://www.mercadopago.com.br/checkout/fixture",
      });
    }
    assert.equal(url.pathname, `/v1/payments/${resourceId}`);
    consulted += 1;
    if (failure === "network")
      throw new Error("Conexão simulada indisponível.");
    if (failure === "invalid") return Response.json({ status });
    return Response.json({
      id: resourceId,
      status,
      external_reference: input.orderId,
      metadata: { collab_payment_attempt_id: attempt.id },
      transaction_amount: total / 100,
      currency_id: "BRL",
      collector_id: collector,
      live_mode: false,
      fee_details: [
        { type: "mercadopago_fee", fee_payer: "collector", amount: fee / 100 },
      ],
      money_release_status: status === "approved" ? "released" : "pending",
      charges_details: [
        {
          id: "retention-fixture",
          type: "tax",
          accounts: { from: "collector" },
          amounts: { original: 0.3, refunded: 0 },
        },
      ],
      transaction_details: { net_received_amount: (total - fee - 30) / 100 },
      transaction_amount_refunded: status === "refunded" ? total / 100 : 0,
      date_last_updated: new Date().toISOString(),
    });
  };
  const { database: routeDatabase } = await import("@/lib/server/database");
  try {
    const provider = new MercadoPagoClient(
      "test",
      env.MERCADO_PAGO_ACCESS_TOKEN,
    );
    const preference = await provider.createPreference({
      orderId: input.orderId,
      paymentAttemptId: attempt.id,
      idempotencyKey: attemptInput.idempotencyKey,
      payerEmail: "buyer@example.invalid",
      items: order.items.map((item) => ({
        id: item.variationId,
        title: item.productName,
        unitPriceInCents: item.unitPriceInCents,
        quantity: item.quantity,
      })),
      shippingAmountInCents: input.shipping,
      expiresAt: order.reservationExpiresAt,
      returnBaseUrl: env.MERCADO_PAGO_RETURN_BASE_URL,
    });
    await completePaymentPreference(database, attempt.id, preference);
    assert.equal(
      (await findPaymentAttemptForOrder(database, input.orderId))?.preferenceId,
      preference.id,
    );
    const { POST } = await import("@/app/api/webhooks/mercado-pago/route");
    async function observe(event: string = randomUUID(), authenticated = true) {
      const requestId = randomUUID(),
        ts = String(Date.now());
      const signature = createHmac("sha256", secret)
        .update(`id:${resourceId};request-id:${requestId};ts:${ts};`)
        .digest("hex");
      return POST(
        new Request(
          `http://127.0.0.1/api/webhooks/mercado-pago?type=payment&data.id=${resourceId}`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-request-id": requestId,
              "x-signature": `ts=${ts},v1=${authenticated ? signature : "0".repeat(64)}`,
            },
            body: JSON.stringify({
              id: event,
              type: "payment",
              action: "payment.updated",
              live_mode: false,
              data: { id: resourceId },
            }),
          },
        ),
      );
    }
    const accepted = async (event?: string) => {
      const response = await observe(event);
      assert.equal(
        response.status,
        200,
        `O webhook simulado de ${status} deveria ser aceito.`,
      );
    };
    assert.equal((await observe(randomUUID(), false)).status, 401);
    assert.equal(consulted, 0);
    const retryEvent = randomUUID();
    for (const mode of ["network", "invalid"] as const) {
      failure = mode;
      assert.equal((await observe(retryEvent)).status, 500);
      assert.equal(
        (await getCustomerOrder(database, input.buyerId, input.orderId))
          ?.status,
        "awaiting_payment",
      );
    }
    failure = null;
    await accepted(retryEvent);
    for (const next of ["rejected", "pending", "cancelled"] as const) {
      status = next;
      await accepted();
      assert.equal(
        (await findPaymentAttemptForOrder(database, input.orderId))?.status,
        next,
      );
      assert.equal(
        (await getCustomerOrder(database, input.buyerId, input.orderId))
          ?.status,
        "awaiting_payment",
      );
    }
    status = "approved";
    const approvalEvent = randomUUID();
    await accepted(approvalEvent);
    const beforeDuplicate = consulted;
    await accepted(approvalEvent);
    assert.equal(consulted, beforeDuplicate);
    assert.equal(
      (await getCustomerOrder(database, input.buyerId, input.orderId))?.status,
      "paid",
    );
    assert.equal(
      await getCustomerOrder(database, input.otherId, input.orderId),
      null,
    );
    assert.ok(
      (await listCustomerOrders(database, input.buyerId)).some(
        ({ id }) => id === input.orderId,
      ),
    );
    await assert.rejects(
      cancelCustomerOrder(database, input.buyerId, input.orderId),
      (error) =>
        error instanceof OrderOperationError && error.code === "INVALID_STATUS",
    );

    const snapshots = await database
      .select()
      .from(financialOrderSnapshots)
      .where(eq(financialOrderSnapshots.orderId, input.orderId));
    assert.equal(snapshots.length, 1);
    const [snapshot] = snapshots;
    assert.equal(snapshot?.artistCostInCents, 9_600);
    assert.equal(snapshot.commercialAdditionInCents, 6_400);
    assert.equal(snapshot.ownerShareInCents, 3_200);
    assert.equal(snapshot.organizerShareInCents, 3_200);
    assert.equal(snapshot.shippingAmountInCents, input.shipping);
    assert.equal(snapshot.actualTaxInCents, null);
    assert.equal(snapshot.calculationVersion, "collab-pricing-v3");
    assert.equal(snapshot.actualPaymentFeeInCents, fee);
    assert.deepEqual(
      (
        await database
          .select()
          .from(financialPayables)
          .where(eq(financialPayables.snapshotId, snapshot.id))
      ).map(({ status }) => status),
      ["pending_reconciliation"],
    );
    const reconcile = {
      snapshotId: snapshot.id,
      idempotencyKey: randomUUID(),
      actualPaymentFeeInCents: fee,
      actualTaxInCents: 70,
      netReceivedInCents: total - fee - 30,
      confirmedAt: new Date(),
      reference: "somente-fixture-e2e",
      netMargin: {
        withholdingInCents: 30,
        operatingExpenseInCents: 50,
        fiscalReference: "apuracao-fixture",
      },
    };
    await assert.rejects(
      reconcileFinancialSnapshot(database, reconcile, input.adminId),
      /configuração fiscal precisa estar validada/u,
    );
    await database.insert(fiscalSettings).values({
      legalName: "Emitente sintético da suíte",
      cnpj: "00000000000000",
      postalCode: "28616000",
      street: "Rua sintética",
      number: "1",
      neighborhood: "Bairro sintético",
      city: "Nova Friburgo",
      stateCode: "RJ",
      taxRegimeCode: "fixture",
      taxRegimeDescription: "Regime sintético de teste",
      defaultOperationNature: "Operação simulada",
      issuerProvider: "fixture",
      issuerEnvironment: "homologation",
      status: "pending_accounting_validation",
      updatedByUserId: input.adminId,
    });
    const { settingsRevision } = await getFiscalDashboard(database);
    assert.ok(settingsRevision);
    await recordFiscalSettingsReview(
      database,
      {
        revision: settingsRevision,
        decision: "approved",
        accountant: "Contabilidade sintética",
        reviewedOn: "2000-01-01",
        reference: "parecer sintético da suíte",
      },
      input.adminId,
    );
    await assert.rejects(
      reconcileFinancialSnapshot(
        database,
        { ...reconcile, netMargin: undefined },
        input.adminId,
      ),
      (error) =>
        error instanceof AdminOperationError && error.code === "INVALID_INPUT",
    );
    assert.equal(
      (
        await reconcileFinancialSnapshot(
          database,
          {
            ...reconcile,
            idempotencyKey: randomUUID(),
            netMargin: {
              ...reconcile.netMargin,
              operatingExpenseInCents: 6_401,
            },
          },
          input.adminId,
        )
      ).reviewReason,
      "INSUFFICIENT_MARGIN",
    );
    const [negative] = await database
      .select()
      .from(financialOrderSnapshots)
      .where(eq(financialOrderSnapshots.id, snapshot.id));
    assert.equal(negative.reconciliationStatus, "review_required");
    assert.equal(negative.settledMarginInCents, null);
    const pending = await database
      .select({
        status: financialPayables.status,
        amount: financialPayables.amountInCents,
      })
      .from(financialPayables)
      .where(eq(financialPayables.snapshotId, snapshot.id));
    assert.deepEqual(pending, [
      { status: "pending_reconciliation", amount: 9_600 },
    ]);
    assert.deepEqual(
      await reconcileFinancialSnapshot(database, reconcile, input.adminId),
      { idempotent: false },
    );
    assert.deepEqual(
      await reconcileFinancialSnapshot(database, reconcile, input.adminId),
      { idempotent: true },
    );
    const payables = () =>
      database
        .select()
        .from(financialPayables)
        .where(eq(financialPayables.snapshotId, snapshot.id));
    assert.deepEqual(
      (await payables()).map(({ status }) => status),
      ["eligible", "eligible", "eligible"],
    );
    const [artist, owner, organizer] = [
      (await payables()).find((item) => item.beneficiaryKind === "artist"),
      (await payables()).find((item) => item.beneficiaryKind === "owner"),
      (await payables()).find((item) => item.beneficiaryKind === "organizer"),
    ];
    assert.equal(artist?.amountInCents, 9_600);
    assert.equal(
      owner?.amountInCents,
      Math.floor((6_400 - fee - 30 - 70 - 50) / 2),
    );
    assert.equal(organizer?.amountInCents, owner?.amountInCents);
    for (const next of [
      "preparing_shipment",
      "shipped",
      "delivered",
    ] as const) {
      assert.deepEqual(
        await advanceAdminOrderStatus(database, input.orderId, next),
        { changed: true },
      );
    }
    status = "refunded";
    await accepted();
    const [refunded] = await database
      .select()
      .from(financialOrderSnapshots)
      .where(eq(financialOrderSnapshots.id, snapshot.id));
    assert.equal(refunded?.refundedAmountInCents, total);
    assert.equal(refunded.reconciliationStatus, "review_required");
    assert.deepEqual(
      (await payables()).map(({ status }) => status),
      ["blocked", "blocked", "blocked"],
    );
    const [delivered] = await database
      .select({ status: orders.status })
      .from(orders)
      .where(eq(orders.id, input.orderId));
    assert.equal(delivered?.status, "delivered");
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await routeDatabase.$client.end({ timeout: 5 });
  }
}
