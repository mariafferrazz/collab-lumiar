import "server-only";

import { recordOperationalPaymentState } from "@/lib/financial/operations";
import { OrderOperationError } from "@/lib/orders/types";
import { isOrderId } from "@/lib/orders/validation";
import {
  MercadoPagoConfigurationError,
  resolveMercadoPagoConfiguration,
} from "@/lib/payments/config";
import {
  MercadoPagoClient,
  mercadoPagoCheckoutUrl,
} from "@/lib/payments/mercado-pago-client";
import { prepareMercadoPagoPreference } from "@/lib/payments/mercado-pago-preference";
import {
  beginPaymentAttempt,
  beginWebhookEvent,
  failWebhookEvent,
  finalizeWebhookWithoutAttempt,
  findPaymentAttemptByReference,
  paymentsSchemaAvailable,
  recordVerifiedPaymentState,
  recordVerifiedPaymentWithoutOrderConfirmation,
} from "@/lib/payments/repository";
import type {
  MercadoPagoWebhookNotification,
  VerifiedMercadoPagoPayment,
} from "@/lib/payments/types";
import {
  isLatePayment,
  validateCheckoutPreparation,
  verifiedPaymentMatchesExpectations,
} from "@/lib/payments/validation";
import { customerAccount } from "@/lib/server/customer-account";
import {
  assertConfiguredRailwayDatabase,
  database,
} from "@/lib/server/database";
import { orderService } from "@/lib/server/orders";
import { quoteShipping } from "@/lib/server/shipping";

export class CheckoutOperationError extends Error {
  constructor(
    public readonly code:
      | "CHECKOUT_DISABLED"
      | "CONFIGURATION_ERROR"
      | "INVALID_INPUT"
      | "PAYMENT_UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "CheckoutOperationError";
  }
}

function configuration() {
  try {
    return resolveMercadoPagoConfiguration(process.env);
  } catch (error) {
    throw new CheckoutOperationError(
      "CONFIGURATION_ERROR",
      error instanceof MercadoPagoConfigurationError
        ? error.message
        : "O Mercado Pago ainda não foi configurado.",
    );
  }
}

function client() {
  const config = configuration();
  return {
    config,
    provider: new MercadoPagoClient(
      config.environment,
      config.accessToken,
      fetch,
      config.expectedCollectorId,
    ),
  };
}

export async function createMercadoPagoCheckout(input: {
  customerUserId: string;
  customerEmail: string;
  untrustedInput: unknown;
}) {
  if (process.env.MERCADO_PAGO_CHECKOUT_ENABLED?.trim() !== "true") {
    throw new CheckoutOperationError(
      "CHECKOUT_DISABLED",
      "O checkout público permanece desativado.",
    );
  }
  const { config, provider } = client();
  if (!config.checkoutEnabled) {
    throw new CheckoutOperationError(
      "CHECKOUT_DISABLED",
      "O checkout público permanece desativado.",
    );
  }
  await assertConfiguredRailwayDatabase();
  if (!(await paymentsSchemaAvailable(database))) {
    throw new CheckoutOperationError(
      "CONFIGURATION_ERROR",
      "A migration de pagamentos ainda não foi aplicada.",
    );
  }
  const parsed = validateCheckoutPreparation(input.untrustedInput);
  if (!parsed.success) {
    throw new CheckoutOperationError("INVALID_INPUT", parsed.message);
  }
  const addresses = await customerAccount.addresses(input.customerUserId);
  const address = addresses.find(({ id }) => id === parsed.data.addressId);
  if (!address) {
    throw new CheckoutOperationError(
      "INVALID_INPUT",
      "Endereço de entrega não encontrado.",
    );
  }
  const quote = await quoteShipping({
    postalCode: address.postalCode,
    items: parsed.data.items,
  });
  const shipping = quote.options.find(
    ({ id }) => id === parsed.data.shippingOptionId,
  );
  if (!shipping) {
    throw new CheckoutOperationError(
      "INVALID_INPUT",
      "A modalidade de entrega precisa ser cotada novamente.",
    );
  }
  const quoteExpiresAt = new Date(quote.expiresAt);
  const quotedAt = new Date(quote.quotedAt);
  const reservationMinutes = 8;
  if (
    Number.isNaN(quoteExpiresAt.getTime()) ||
    quoteExpiresAt.getTime() <= Date.now() + reservationMinutes * 60_000
  ) {
    throw new CheckoutOperationError(
      "INVALID_INPUT",
      "A cotação de frete está vencida ou próxima do vencimento.",
    );
  }
  try {
    await provider.assertSeller();
  } catch {
    throw new CheckoutOperationError(
      "PAYMENT_UNAVAILABLE",
      "Não foi possível verificar a conta do Mercado Pago para este checkout.",
    );
  }
  const orderInput = {
    addressId: parsed.data.addressId,
    idempotencyKey: parsed.data.idempotencyKey,
    items: parsed.data.items,
  };
  const orderCreation = await orderService.preparePaymentAttempt(
    input.customerUserId,
    orderInput,
    {
      reservationMinutes,
      trustedShipping: {
        amountInCents: shipping.priceInCents,
        quotedAt,
        expiresAt: quoteExpiresAt,
        serviceId: shipping.id,
      },
    },
  );
  const orderResult = await orderService.customerOrder(
    input.customerUserId,
    orderCreation.orderId,
  );
  const order = orderResult.order;
  if (
    !orderResult.available ||
    !order ||
    order.totalAmountInCents === null ||
    !order.reservationExpiresAt
  ) {
    throw new CheckoutOperationError(
      "PAYMENT_UNAVAILABLE",
      "O pedido não ficou pronto para pagamento.",
    );
  }
  const attempt = await beginPaymentAttempt(database, {
    orderId: order.id,
    customerUserId: input.customerUserId,
    idempotencyKey: parsed.data.idempotencyKey,
    environment: config.environment,
    amountInCents: order.totalAmountInCents,
    expiresAt: order.reservationExpiresAt,
  });
  try {
    const preference =
      attempt.preferenceId && attempt.checkoutUrl
        ? {
            id: attempt.preferenceId,
            checkoutUrl: attempt.checkoutUrl,
            idempotent: true,
          }
        : await prepareMercadoPagoPreference(database, provider, {
            orderId: order.id,
            paymentAttemptId: attempt.id,
            idempotencyKey: parsed.data.idempotencyKey,
            payerEmail: input.customerEmail,
            items: order.items.map((item) => ({
              id: item.variationId,
              title: item.productName,
              quantity: item.quantity,
              unitPriceInCents: item.unitPriceInCents,
            })),
            shippingAmountInCents: order.shippingAmountInCents ?? 0,
            expiresAt: order.reservationExpiresAt,
            returnBaseUrl: config.returnBaseUrl,
          });
    const confirmed =
      config.environment === "test" && preference.idempotent
        ? await provider.findPreferenceByExternalReference(order.id, attempt.id)
        : preference;
    const checkoutUrl = mercadoPagoCheckoutUrl(confirmed?.checkoutUrl);
    if (!checkoutUrl || confirmed?.id !== preference.id) {
      throw new CheckoutOperationError(
        "PAYMENT_UNAVAILABLE",
        "O link do checkout diverge do ambiente configurado.",
      );
    }
    return {
      orderId: order.id,
      preferenceId: preference.id,
      checkoutUrl,
      idempotent: preference.idempotent,
    };
  } catch {
    throw new CheckoutOperationError(
      "PAYMENT_UNAVAILABLE",
      "Não foi possível preparar o checkout agora.",
    );
  }
}

export async function processMercadoPagoWebhook(input: {
  notification: MercadoPagoWebhookNotification;
  requestId: string;
  signatureSha256: string;
  payloadSha256: string;
}) {
  const { config, provider } = client();
  await assertConfiguredRailwayDatabase();
  const event = await beginWebhookEvent(database, input);
  if (
    event.duplicate &&
    new Set(["processed", "ignored", "reconciliation_required"]).has(
      event.processingStatus,
    )
  ) {
    return { duplicate: true };
  }
  let observedPayment: VerifiedMercadoPagoPayment | undefined;
  let observedAttempt:
    | Awaited<ReturnType<typeof findPaymentAttemptByReference>>
    | undefined;
  const recordWithoutConfirmation = async (
    values: Parameters<typeof recordVerifiedPaymentWithoutOrderConfirmation>[1],
  ) => {
    await recordVerifiedPaymentWithoutOrderConfirmation(database, values, {
      afterRecord: (transaction) =>
        recordOperationalPaymentState(transaction, {
          attemptId: values.attemptId,
          webhookEventId: values.webhookEventId,
          payment: values.payment,
          status: values.status,
        }),
    });
  };
  try {
    await provider.assertSeller();
    const payment = await provider.getPayment(input.notification.resourceId);
    observedPayment = payment;
    if (!isOrderId(payment.externalReference)) {
      await finalizeWebhookWithoutAttempt(
        database,
        event.id,
        "ignored",
        "INVALID_EXTERNAL_REFERENCE",
      );
      return { duplicate: false };
    }
    const attempt = payment.paymentAttemptReference
      ? await findPaymentAttemptByReference(
          database,
          payment.externalReference,
          payment.paymentAttemptReference,
        )
      : null;
    observedAttempt = attempt;
    if (!attempt) {
      await finalizeWebhookWithoutAttempt(
        database,
        event.id,
        "reconciliation_required",
        "PAYMENT_ATTEMPT_NOT_FOUND",
      );
      return { duplicate: false };
    }
    if (
      attempt.environment !== config.environment ||
      !verifiedPaymentMatchesExpectations({
        payment,
        notification: input.notification,
        expectedLiveMode: config.environment === "production",
        expectedCollectorId: config.expectedCollectorId,
        expectedAmountInCents: attempt.amountInCents,
      })
    ) {
      await recordWithoutConfirmation({
        attemptId: attempt.id,
        webhookEventId: event.id,
        payment,
        status: "reconciliation_required",
      });
      return { duplicate: false };
    }
    if (payment.normalizedStatus !== "approved") {
      await recordWithoutConfirmation({
        attemptId: attempt.id,
        webhookEventId: event.id,
        payment,
      });
      return { duplicate: false };
    }
    if (
      isLatePayment(attempt.expiresAt, payment.observedAt) ||
      attempt.status === "reconciliation_required"
    ) {
      await recordWithoutConfirmation({
        attemptId: attempt.id,
        webhookEventId: event.id,
        payment,
        status: "reconciliation_required",
      });
      return { duplicate: false };
    }
    if (attempt.status === "approved") {
      await recordWithoutConfirmation({
        attemptId: attempt.id,
        webhookEventId: event.id,
        payment,
      });
      return { duplicate: false };
    }
    await orderService.confirmPayment(
      payment.externalReference,
      {
        provider: "mercado_pago",
        providerPaymentId: payment.id,
        providerVerified: true,
        amountInCents: payment.amountInCents,
        idempotencyKey: attempt.id,
        verifiedAt: payment.observedAt,
      },
      {
        afterConfirm: async (transaction) => {
          await recordVerifiedPaymentState(transaction, {
            attemptId: attempt.id,
            webhookEventId: event.id,
            payment,
          });
          await recordOperationalPaymentState(transaction, {
            attemptId: attempt.id,
            webhookEventId: event.id,
            payment,
          });
        },
      },
    );
    return { duplicate: false };
  } catch (error) {
    if (
      error instanceof OrderOperationError &&
      error.code === "INVALID_STATUS" &&
      observedPayment &&
      observedAttempt
    ) {
      await recordWithoutConfirmation({
        attemptId: observedAttempt.id,
        webhookEventId: event.id,
        payment: observedPayment,
        status: "reconciliation_required",
      });
      return { duplicate: false };
    }
    await failWebhookEvent(database, event.id, "PROCESSING_FAILED");
    throw error;
  }
}

export const paymentService = {
  schemaAvailable: () => paymentsSchemaAvailable(database),
};
