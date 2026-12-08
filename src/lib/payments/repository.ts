import { createHash } from "node:crypto";

import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import type * as schema from "@/db/schema";
import type {
  PaymentAttemptStatus,
  PaymentWebhookProcessingStatus,
} from "@/db/schema/enums";
import { orders } from "@/db/schema/orders";
import {
  paymentAttempts,
  paymentStatusEvents,
  paymentWebhookEvents,
} from "@/db/schema/payments";
import { orderChannelForBuyer } from "@/lib/orders/channel-routing";
import type {
  MercadoPagoEnvironment,
  MercadoPagoPreference,
  MercadoPagoWebhookNotification,
  PaymentDisplay,
  VerifiedMercadoPagoPayment,
} from "@/lib/payments/types";

export type PaymentDatabase = PostgresJsDatabase<typeof schema>;
export type PaymentTransaction = Parameters<
  Parameters<PaymentDatabase["transaction"]>[0]
>[0];

export class PaymentOperationError extends Error {
  constructor(
    public readonly code:
      | "CONFLICT"
      | "INVALID_ORDER"
      | "PAYMENTS_SCHEMA_PENDING",
    message: string,
  ) {
    super(message);
    this.name = "PaymentOperationError";
  }
}

export type PaymentAttemptRecord = {
  id: string;
  orderId: string;
  status: PaymentAttemptStatus;
  preferenceId: string | null;
  checkoutUrl: string | null;
  amountInCents: number;
  expiresAt: Date;
};

const preferenceRequestStarted = "PREFERENCE_REQUEST_STARTED";

export async function paymentsSchemaAvailable(
  database: PaymentDatabase,
): Promise<boolean> {
  const rows = await database.execute<{ ready: boolean }>(sql`
    SELECT
      to_regclass('public.payment_attempts') IS NOT NULL
      AND to_regclass('public.payment_webhook_events') IS NOT NULL
      AND to_regclass('public.payment_status_events') IS NOT NULL AS ready
  `);
  return rows[0]?.ready === true;
}

function requestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function beginPaymentAttempt(
  database: PaymentDatabase,
  input: {
    orderId: string;
    customerUserId: string;
    idempotencyKey: string;
    environment: MercadoPagoEnvironment;
    amountInCents: number;
    expiresAt: Date;
  },
): Promise<PaymentAttemptRecord> {
  if (!(await paymentsSchemaAvailable(database))) {
    throw new PaymentOperationError(
      "PAYMENTS_SCHEMA_PENDING",
      "A migration de pagamentos ainda não foi aplicada.",
    );
  }
  const hash = requestHash(input);
  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payment:${input.orderId}`}, 0))`,
    );
    const orderRows = await transaction
      .select({
        status: orders.status,
        customerUserId: orders.customerUserId,
        totalAmountInCents: orders.totalAmountInCents,
        reservationExpiresAt: orders.reservationExpiresAt,
      })
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .limit(1);
    const order = orderRows[0];
    if (
      !order ||
      orderChannelForBuyer(order.customerUserId) !== "site" ||
      order.customerUserId !== input.customerUserId ||
      order.status !== "awaiting_payment" ||
      order.totalAmountInCents !== input.amountInCents ||
      !order.reservationExpiresAt ||
      order.reservationExpiresAt <= new Date() ||
      order.reservationExpiresAt.getTime() !== input.expiresAt.getTime()
    ) {
      throw new PaymentOperationError(
        "INVALID_ORDER",
        "O pedido não está pronto para pagamento.",
      );
    }
    const existingRows = await transaction
      .select({
        id: paymentAttempts.id,
        orderId: paymentAttempts.orderId,
        status: paymentAttempts.status,
        preferenceId: paymentAttempts.preferenceId,
        checkoutUrl: paymentAttempts.checkoutUrl,
        amountInCents: paymentAttempts.amountInCents,
        expiresAt: paymentAttempts.expiresAt,
        requestSha256: paymentAttempts.requestSha256,
        failureCode: paymentAttempts.failureCode,
      })
      .from(paymentAttempts)
      .where(eq(paymentAttempts.idempotencyKey, input.idempotencyKey))
      .limit(1);
    const existing = existingRows[0];
    if (existing) {
      if (
        existing.requestSha256 !== hash ||
        existing.orderId !== input.orderId
      ) {
        throw new PaymentOperationError(
          "CONFLICT",
          "A chave de pagamento já foi utilizada com outro pedido.",
        );
      }
      if (existing.status === "failed") {
        await transaction
          .update(paymentAttempts)
          .set({
            status: "creating_preference",
            failureCode:
              existing.failureCode === "PROVIDER_UNAVAILABLE"
                ? preferenceRequestStarted
                : null,
          })
          .where(eq(paymentAttempts.id, existing.id));
        return { ...existing, status: "creating_preference" };
      }
      return existing;
    }
    const [previous] = await transaction.execute(sql`
      SELECT id FROM payment_attempts WHERE order_id = ${input.orderId}
        AND (preference_id IS NOT NULL OR failure_code IN (${preferenceRequestStarted}, 'PROVIDER_UNAVAILABLE'))
      LIMIT 1
    `);
    if (previous) {
      throw new PaymentOperationError(
        "CONFLICT",
        "O pedido já tem uma preferência ou uma tentativa em conciliação.",
      );
    }
    const created = await transaction
      .insert(paymentAttempts)
      .values({
        orderId: input.orderId,
        idempotencyKey: input.idempotencyKey,
        requestSha256: hash,
        environment: input.environment,
        amountInCents: input.amountInCents,
        expiresAt: input.expiresAt,
      })
      .returning({
        id: paymentAttempts.id,
        orderId: paymentAttempts.orderId,
        status: paymentAttempts.status,
        preferenceId: paymentAttempts.preferenceId,
        checkoutUrl: paymentAttempts.checkoutUrl,
        amountInCents: paymentAttempts.amountInCents,
        expiresAt: paymentAttempts.expiresAt,
      });
    if (!created[0]) {
      throw new PaymentOperationError(
        "CONFLICT",
        "Não foi possível iniciar o pagamento.",
      );
    }
    return created[0];
  });
}

export async function claimMercadoPagoPreference(
  database: PaymentDatabase,
  orderId: string,
  attemptId: string,
): Promise<boolean> {
  // Commit the marker before the provider call so a worker crash cannot
  // authorize a second POST. A retry can still recover by external reference.
  const [claimed] = await database
    .update(paymentAttempts)
    .set({ failureCode: preferenceRequestStarted })
    .where(
      and(
        eq(paymentAttempts.id, attemptId),
        eq(paymentAttempts.orderId, orderId),
        eq(paymentAttempts.status, "creating_preference"),
        isNull(paymentAttempts.failureCode),
        sql`EXISTS (
        SELECT 1 FROM orders o WHERE o.id = ${orderId} AND o.customer_user_id IS NOT NULL
          AND o.status = 'awaiting_payment' AND o.reservation_expires_at > clock_timestamp()
      )`,
      ),
    )
    .returning({ id: paymentAttempts.id });
  return Boolean(claimed);
}

export async function completePaymentPreference(
  database: PaymentDatabase,
  attemptId: string,
  preference: MercadoPagoPreference,
): Promise<void> {
  const updated = await database
    .update(paymentAttempts)
    .set({
      status: "preference_created",
      preferenceId: preference.id,
      checkoutUrl: preference.checkoutUrl,
      failureCode: null,
    })
    .where(
      and(
        eq(paymentAttempts.id, attemptId),
        eq(paymentAttempts.status, "creating_preference"),
      ),
    )
    .returning({ id: paymentAttempts.id });
  if (!updated[0]) {
    const [existing] = await database
      .select({ preferenceId: paymentAttempts.preferenceId })
      .from(paymentAttempts)
      .where(eq(paymentAttempts.id, attemptId))
      .limit(1);
    if (existing?.preferenceId === preference.id) return;
    throw new PaymentOperationError(
      "CONFLICT",
      "A tentativa de pagamento foi alterada por outra operação.",
    );
  }
}

export async function failPaymentPreference(
  database: PaymentDatabase,
  attemptId: string,
  failureCode: string,
): Promise<void> {
  await database
    .update(paymentAttempts)
    .set({ status: "failed", failureCode })
    .where(
      and(
        eq(paymentAttempts.id, attemptId),
        eq(paymentAttempts.status, "creating_preference"),
      ),
    );
}

export async function beginWebhookEvent(
  database: PaymentDatabase,
  input: {
    notification: MercadoPagoWebhookNotification;
    requestId: string;
    signatureSha256: string;
    payloadSha256: string;
  },
): Promise<{
  id: string;
  processingStatus: PaymentWebhookProcessingStatus;
  duplicate: boolean;
}> {
  if (!(await paymentsSchemaAvailable(database))) {
    throw new PaymentOperationError(
      "PAYMENTS_SCHEMA_PENDING",
      "A migration de pagamentos ainda não foi aplicada.",
    );
  }
  const inserted = await database
    .insert(paymentWebhookEvents)
    .values({
      providerEventId: input.notification.providerEventId,
      providerResourceId: input.notification.resourceId,
      requestId: input.requestId,
      eventType: input.notification.type,
      action: input.notification.action,
      liveMode: input.notification.liveMode,
      signatureSha256: input.signatureSha256,
      payloadSha256: input.payloadSha256,
    })
    .onConflictDoNothing()
    .returning({
      id: paymentWebhookEvents.id,
      processingStatus: paymentWebhookEvents.processingStatus,
    });
  if (inserted[0]) return { ...inserted[0], duplicate: false };
  const existing = await database
    .select({
      id: paymentWebhookEvents.id,
      processingStatus: paymentWebhookEvents.processingStatus,
      requestId: paymentWebhookEvents.requestId,
      resourceId: paymentWebhookEvents.providerResourceId,
      payloadSha256: paymentWebhookEvents.payloadSha256,
    })
    .from(paymentWebhookEvents)
    .where(
      and(
        eq(paymentWebhookEvents.provider, "mercado_pago"),
        eq(
          paymentWebhookEvents.providerEventId,
          input.notification.providerEventId,
        ),
      ),
    )
    .limit(1);
  const event = existing[0];
  if (
    !event ||
    event.resourceId !== input.notification.resourceId ||
    event.payloadSha256 !== input.payloadSha256
  ) {
    throw new PaymentOperationError(
      "CONFLICT",
      "A notificação duplicada não corresponde ao evento original.",
    );
  }
  if (event.processingStatus === "failed") {
    const reset = await database
      .update(paymentWebhookEvents)
      .set({
        processingStatus: "received",
        failureCode: null,
        processedAt: null,
      })
      .where(eq(paymentWebhookEvents.id, event.id))
      .returning({
        id: paymentWebhookEvents.id,
        processingStatus: paymentWebhookEvents.processingStatus,
      });
    if (reset[0]) return { ...reset[0], duplicate: true };
  }
  return { ...event, duplicate: true };
}

export async function findPaymentAttemptForOrder(
  database: PaymentDatabase,
  orderId: string,
): Promise<PaymentAttemptRecord | null> {
  const rows = await database
    .select({
      id: paymentAttempts.id,
      orderId: paymentAttempts.orderId,
      status: paymentAttempts.status,
      preferenceId: paymentAttempts.preferenceId,
      checkoutUrl: paymentAttempts.checkoutUrl,
      amountInCents: paymentAttempts.amountInCents,
      expiresAt: paymentAttempts.expiresAt,
    })
    .from(paymentAttempts)
    .innerJoin(orders, eq(orders.id, paymentAttempts.orderId))
    .where(
      and(
        eq(paymentAttempts.orderId, orderId),
        isNotNull(orders.customerUserId),
      ),
    )
    .orderBy(desc(paymentAttempts.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function findPaymentAttemptByReference(
  database: PaymentDatabase,
  orderId: string,
  attemptId: string,
): Promise<(PaymentAttemptRecord & { environment: string }) | null> {
  const rows = await database
    .select({
      id: paymentAttempts.id,
      orderId: paymentAttempts.orderId,
      status: paymentAttempts.status,
      preferenceId: paymentAttempts.preferenceId,
      checkoutUrl: paymentAttempts.checkoutUrl,
      environment: paymentAttempts.environment,
      amountInCents: paymentAttempts.amountInCents,
      expiresAt: paymentAttempts.expiresAt,
    })
    .from(paymentAttempts)
    .innerJoin(orders, eq(orders.id, paymentAttempts.orderId))
    .where(
      and(
        eq(paymentAttempts.id, attemptId),
        eq(paymentAttempts.orderId, orderId),
        isNotNull(orders.customerUserId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

async function updatePaymentState(
  transaction: PaymentTransaction,
  input: {
    attemptId: string;
    webhookEventId: string;
    payment: VerifiedMercadoPagoPayment;
    status: PaymentAttemptStatus;
  },
) {
  await transaction
    .update(paymentAttempts)
    .set({
      status: input.status,
      providerPaymentId: input.payment.id,
      providerStatus: input.payment.status,
      providerStatusDetail: input.payment.statusDetail,
      paymentMethodId: input.payment.paymentMethodId,
      paymentTypeId: input.payment.paymentTypeId,
      collectorId: input.payment.collectorId,
      failureCode:
        input.status === "reconciliation_required"
          ? "RECONCILIATION_REQUIRED"
          : null,
    })
    .where(eq(paymentAttempts.id, input.attemptId));
  await transaction.insert(paymentStatusEvents).values({
    paymentAttemptId: input.attemptId,
    webhookEventId: input.webhookEventId,
    source: "webhook",
    providerStatus: input.payment.status,
    providerStatusDetail: input.payment.statusDetail,
    normalizedStatus: input.status,
    amountInCents: input.payment.amountInCents,
    currency: input.payment.currency,
    collectorId: input.payment.collectorId,
    paymentMethodId: input.payment.paymentMethodId,
    paymentTypeId: input.payment.paymentTypeId,
    payloadSha256: input.payment.payloadSha256,
    observedAt: input.payment.observedAt,
  });
  await transaction
    .update(paymentWebhookEvents)
    .set({
      processingStatus:
        input.status === "reconciliation_required"
          ? "reconciliation_required"
          : "processed",
      paymentAttemptId: input.attemptId,
      failureCode:
        input.status === "reconciliation_required"
          ? "RECONCILIATION_REQUIRED"
          : null,
      processedAt: new Date(),
    })
    .where(eq(paymentWebhookEvents.id, input.webhookEventId));
}

export function recordVerifiedPaymentState(
  transaction: PaymentTransaction,
  input: {
    attemptId: string;
    webhookEventId: string;
    payment: VerifiedMercadoPagoPayment;
    status?: PaymentAttemptStatus;
  },
) {
  return updatePaymentState(transaction, {
    ...input,
    status: input.status ?? input.payment.normalizedStatus,
  });
}

export async function recordVerifiedPaymentWithoutOrderConfirmation(
  database: PaymentDatabase,
  input: {
    attemptId: string;
    webhookEventId: string;
    payment: VerifiedMercadoPagoPayment;
    status?: PaymentAttemptStatus;
  },
  options: {
    afterRecord?: (transaction: PaymentTransaction) => Promise<void>;
  } = {},
): Promise<void> {
  await database.transaction(async (transaction) => {
    await recordVerifiedPaymentState(transaction, input);
    await options.afterRecord?.(transaction);
  });
}

export async function failWebhookEvent(
  database: PaymentDatabase,
  eventId: string,
  failureCode: string,
): Promise<void> {
  await database
    .update(paymentWebhookEvents)
    .set({
      processingStatus: "failed",
      failureCode,
      processedAt: new Date(),
    })
    .where(
      and(
        eq(paymentWebhookEvents.id, eventId),
        eq(paymentWebhookEvents.processingStatus, "received"),
      ),
    );
}

export async function finalizeWebhookWithoutAttempt(
  database: PaymentDatabase,
  eventId: string,
  processingStatus: Extract<
    PaymentWebhookProcessingStatus,
    "ignored" | "reconciliation_required"
  >,
  failureCode: string,
): Promise<void> {
  await database
    .update(paymentWebhookEvents)
    .set({ processingStatus, failureCode, processedAt: new Date() })
    .where(
      and(
        eq(paymentWebhookEvents.id, eventId),
        eq(paymentWebhookEvents.processingStatus, "received"),
      ),
    );
}

export async function paymentDisplaysByOrderIds(
  database: PaymentDatabase,
  orderIds: string[],
): Promise<Map<string, PaymentDisplay>> {
  if (!orderIds.length || !(await paymentsSchemaAvailable(database))) {
    return new Map();
  }
  const rows = await database
    .select({
      orderId: paymentAttempts.orderId,
      status: paymentAttempts.status,
      providerStatus: paymentAttempts.providerStatus,
      providerStatusDetail: paymentAttempts.providerStatusDetail,
      paymentMethodId: paymentAttempts.paymentMethodId,
      paymentTypeId: paymentAttempts.paymentTypeId,
      providerPaymentId: paymentAttempts.providerPaymentId,
      updatedAt: paymentAttempts.updatedAt,
    })
    .from(paymentAttempts)
    .where(inArray(paymentAttempts.orderId, orderIds))
    .orderBy(desc(paymentAttempts.createdAt));
  const byOrder = new Map<string, PaymentDisplay>();
  for (const { orderId, ...payment } of rows) {
    if (!byOrder.has(orderId)) byOrder.set(orderId, payment);
  }
  return byOrder;
}
