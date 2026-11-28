import "server-only";

import { createHash } from "node:crypto";

import { and, desc, eq, inArray, sql, sum } from "drizzle-orm";

import type {
  FinancialPayableStatus,
  PaymentAttemptStatus,
} from "@/db/schema/enums";
import {
  productFinancialCosts,
  productPricingScenarios,
} from "@/db/schema/financial";
import {
  financialOperationalEvents,
  financialOrderSnapshots,
  financialPayables,
  financialPayouts,
} from "@/db/schema/financial-operations";
import { orderItems, orders } from "@/db/schema/orders";
import { paymentAttempts } from "@/db/schema/payments";
import { AdminOperationError } from "@/lib/admin/types";
import { FINANCIAL_CALCULATION_VERSION } from "@/lib/financial/calculation";
import { reconciliationStatusForPayment } from "@/lib/financial/operations-calculation";
import type {
  FinancialPayoutInput,
  FinancialReconciliationInput,
  OperationalFinancialFilters,
} from "@/lib/financial/operations-validation";
import type { FinancialDatabase } from "@/lib/financial/repository";
import type { PaymentTransaction } from "@/lib/payments/repository";
import type { VerifiedMercadoPagoPayment } from "@/lib/payments/types";

type OperationalTransaction = PaymentTransaction;

export async function operationalFinanceSchemaAvailable(
  database: Pick<FinancialDatabase, "execute">,
): Promise<boolean> {
  const rows = await database.execute<{ ready: boolean }>(sql`
    SELECT
      to_regclass('public.financial_order_snapshots') IS NOT NULL
      AND to_regclass('public.financial_operational_events') IS NOT NULL
      AND to_regclass('public.financial_payables') IS NOT NULL
      AND to_regclass('public.financial_payouts') IS NOT NULL AS ready
  `);
  return rows[0]?.ready === true;
}

function eventKind(payment: VerifiedMercadoPagoPayment) {
  switch (payment.normalizedStatus) {
    case "approved":
      return "payment_approved" as const;
    case "refunded":
      return "refund" as const;
    case "disputed":
      return "chargeback" as const;
    case "cancelled":
    case "rejected":
      return "cancellation" as const;
    default:
      return "adjustment" as const;
  }
}

function eventAmount(payment: VerifiedMercadoPagoPayment): number {
  if (payment.normalizedStatus === "refunded") {
    return -(payment.refundedAmountInCents ?? payment.amountInCents);
  }
  if (
    payment.normalizedStatus === "disputed" ||
    payment.normalizedStatus === "cancelled" ||
    payment.normalizedStatus === "rejected"
  ) {
    return -payment.amountInCents;
  }
  return payment.amountInCents;
}

async function snapshotSource(
  transaction: OperationalTransaction,
  attemptId: string,
) {
  const orderRows = await transaction
    .select({
      orderId: orders.id,
      merchandiseAmountInCents: orders.merchandiseSubtotalInCents,
      shippingAmountInCents: orders.shippingAmountInCents,
      transactionAmountInCents: orders.totalAmountInCents,
    })
    .from(paymentAttempts)
    .innerJoin(orders, eq(paymentAttempts.orderId, orders.id))
    .where(eq(paymentAttempts.id, attemptId))
    .limit(1);
  const order = orderRows[0];
  if (
    !order ||
    order.shippingAmountInCents === null ||
    order.transactionAmountInCents === null
  ) {
    throw new AdminOperationError(
      "INVALID_INPUT",
      "O pedido não possui valores financeiros completos.",
    );
  }
  const completeOrder = {
    ...order,
    shippingAmountInCents: order.shippingAmountInCents,
    transactionAmountInCents: order.transactionAmountInCents,
  } as typeof order & {
    shippingAmountInCents: number;
    transactionAmountInCents: number;
  };
  const items = await transaction
    .select({
      artistId: orderItems.artistId,
      quantity: orderItems.quantity,
      calculationVersion: orderItems.financialCalculationVersion,
      artistCostInCents: productFinancialCosts.artistCostInCents,
      commercialAdditionInCents:
        productFinancialCosts.commercialAdditionInCents,
      ownerShareInCents: productFinancialCosts.ownerShareInCents,
      organizerShareInCents: productFinancialCosts.organizerShareInCents,
      roundingResidualInCents: productFinancialCosts.roundingResidualInCents,
      expectedPaymentFeeInCents:
        productPricingScenarios.expectedPaymentFeeInCents,
      expectedTaxInCents: productPricingScenarios.expectedTaxInCents,
    })
    .from(orderItems)
    .innerJoin(
      productPricingScenarios,
      eq(orderItems.pricingScenarioId, productPricingScenarios.id),
    )
    .innerJoin(
      productFinancialCosts,
      eq(productPricingScenarios.costId, productFinancialCosts.id),
    )
    .where(eq(orderItems.orderId, order.orderId));
  if (!items.length) {
    throw new AdminOperationError(
      "INVALID_INPUT",
      "O pedido não possui snapshot financeiro de itens.",
    );
  }
  const totals = items.reduce(
    (result, item) => {
      const quantity = item.quantity;
      result.artistCostInCents += item.artistCostInCents * quantity;
      result.commercialAdditionInCents +=
        item.commercialAdditionInCents * quantity;
      result.ownerShareInCents += item.ownerShareInCents * quantity;
      result.organizerShareInCents += item.organizerShareInCents * quantity;
      result.roundingResidualInCents += item.roundingResidualInCents * quantity;
      if (item.expectedPaymentFeeInCents === null) result.feeKnown = false;
      else
        result.expectedPaymentFeeInCents +=
          item.expectedPaymentFeeInCents * quantity;
      if (item.expectedTaxInCents === null) result.taxKnown = false;
      else result.expectedTaxInCents += item.expectedTaxInCents * quantity;
      result.artistAmounts.set(
        item.artistId,
        (result.artistAmounts.get(item.artistId) ?? 0) +
          item.artistCostInCents * quantity,
      );
      return result;
    },
    {
      artistCostInCents: 0,
      commercialAdditionInCents: 0,
      ownerShareInCents: 0,
      organizerShareInCents: 0,
      roundingResidualInCents: 0,
      expectedPaymentFeeInCents: 0,
      expectedTaxInCents: 0,
      feeKnown: true,
      taxKnown: true,
      artistAmounts: new Map<string, number>(),
    },
  );
  return { order: completeOrder, items, totals };
}

async function insertProviderEvent(
  transaction: OperationalTransaction,
  values: typeof financialOperationalEvents.$inferInsert,
): Promise<void> {
  await transaction
    .insert(financialOperationalEvents)
    .values(values)
    .onConflictDoNothing({
      target: financialOperationalEvents.idempotencyKey,
    });
}

export async function recordOperationalPaymentState(
  transaction: OperationalTransaction,
  input: {
    attemptId: string;
    webhookEventId: string;
    payment: VerifiedMercadoPagoPayment;
    status?: PaymentAttemptStatus;
  },
): Promise<void> {
  if (!(await operationalFinanceSchemaAvailable(transaction))) return;
  const effectivePayment = {
    ...input.payment,
    normalizedStatus: input.status ?? input.payment.normalizedStatus,
  };
  const existingRows = await transaction
    .select()
    .from(financialOrderSnapshots)
    .where(eq(financialOrderSnapshots.paymentAttemptId, input.attemptId))
    .limit(1);
  const existing = existingRows[0];
  if (!existing && effectivePayment.normalizedStatus !== "approved") return;
  const { order, items, totals } = await snapshotSource(
    transaction,
    input.attemptId,
  );
  const actualPaymentFeeInCents =
    input.payment.actualPaymentFeeInCents ??
    existing?.actualPaymentFeeInCents ??
    null;
  const netReceivedInCents =
    input.payment.netReceivedInCents ?? existing?.netReceivedInCents ?? null;
  const refundedAmountInCents =
    input.payment.refundedAmountInCents ?? existing?.refundedAmountInCents ?? 0;
  const actualTaxInCents = existing?.actualTaxInCents ?? null;
  const status = reconciliationStatusForPayment({
    ...effectivePayment,
    actualPaymentFeeInCents,
    actualTaxInCents,
    netReceivedInCents,
    refundedAmountInCents,
    transactionAmountInCents: order.transactionAmountInCents,
  });
  let snapshotId: string;
  if (existing) {
    if (
      existing.orderId !== order.orderId ||
      existing.transactionAmountInCents !== order.transactionAmountInCents ||
      existing.artistCostInCents !== totals.artistCostInCents
    ) {
      throw new AdminOperationError(
        "CONFLICT",
        "O snapshot financeiro diverge do pedido original.",
      );
    }
    await transaction
      .update(financialOrderSnapshots)
      .set({
        providerStatus: input.payment.status,
        paymentPayloadSha256: input.payment.payloadSha256,
        actualPaymentFeeInCents,
        netReceivedInCents,
        refundedAmountInCents,
        fundsAvailableAt:
          input.payment.moneyReleaseStatus === "released"
            ? (input.payment.moneyReleaseDate ?? input.payment.observedAt)
            : existing.fundsAvailableAt,
        reconciliationStatus: status,
      })
      .where(eq(financialOrderSnapshots.id, existing.id));
    snapshotId = existing.id;
  } else {
    const rows = await transaction
      .insert(financialOrderSnapshots)
      .values({
        orderId: order.orderId,
        paymentAttemptId: input.attemptId,
        providerPaymentId: input.payment.id,
        providerStatus: input.payment.status,
        merchandiseAmountInCents: order.merchandiseAmountInCents,
        shippingAmountInCents: order.shippingAmountInCents,
        transactionAmountInCents: order.transactionAmountInCents,
        artistCostInCents: totals.artistCostInCents,
        commercialAdditionInCents: totals.commercialAdditionInCents,
        ownerShareInCents: totals.ownerShareInCents,
        organizerShareInCents: totals.organizerShareInCents,
        roundingResidualInCents: totals.roundingResidualInCents,
        expectedPaymentFeeInCents: totals.feeKnown
          ? totals.expectedPaymentFeeInCents
          : null,
        expectedTaxInCents: totals.taxKnown ? totals.expectedTaxInCents : null,
        actualPaymentFeeInCents,
        actualTaxInCents,
        netReceivedInCents,
        refundedAmountInCents,
        fundsAvailableAt:
          input.payment.moneyReleaseStatus === "released"
            ? (input.payment.moneyReleaseDate ?? input.payment.observedAt)
            : null,
        reconciliationStatus: status,
        calculationVersion:
          items[0]?.calculationVersion ?? FINANCIAL_CALCULATION_VERSION,
        paymentPayloadSha256: input.payment.payloadSha256,
      })
      .returning({ id: financialOrderSnapshots.id });
    if (!rows[0]) {
      throw new AdminOperationError(
        "CONFLICT",
        "Não foi possível registrar o snapshot financeiro.",
      );
    }
    snapshotId = rows[0].id;
    const payableStatus: FinancialPayableStatus =
      status === "reconciled"
        ? "eligible"
        : status === "blocked"
          ? "blocked"
          : status === "reversed"
            ? "reversed"
            : "pending_reconciliation";
    const payables = [
      ...Array.from(totals.artistAmounts, ([artistId, amountInCents]) => ({
        snapshotId,
        beneficiaryKind: "artist" as const,
        artistId,
        amountInCents,
        status: payableStatus,
      })),
      ...(totals.ownerShareInCents > 0
        ? [
            {
              snapshotId,
              beneficiaryKind: "owner" as const,
              artistId: null,
              amountInCents: totals.ownerShareInCents,
              status: payableStatus,
            },
          ]
        : []),
      ...(totals.organizerShareInCents > 0
        ? [
            {
              snapshotId,
              beneficiaryKind: "organizer" as const,
              artistId: null,
              amountInCents: totals.organizerShareInCents,
              status: payableStatus,
            },
          ]
        : []),
    ];
    if (payables.length)
      await transaction.insert(financialPayables).values(payables);
  }

  const baseKey = `${input.webhookEventId}:${input.payment.payloadSha256}`;
  await insertProviderEvent(transaction, {
    snapshotId,
    webhookEventId: input.webhookEventId,
    kind: eventKind(effectivePayment),
    source: "provider_webhook",
    amountInCents: eventAmount(effectivePayment),
    idempotencyKey: `${baseKey}:status`,
    reference: input.payment.id,
    payloadSha256: input.payment.payloadSha256,
    details: {
      providerStatus: input.payment.status,
      providerStatusDetail: input.payment.statusDetail,
    },
    effectiveAt: input.payment.observedAt,
  });
  if (input.payment.actualPaymentFeeInCents !== null) {
    await insertProviderEvent(transaction, {
      snapshotId,
      webhookEventId: input.webhookEventId,
      kind: "payment_fee",
      source: "provider_webhook",
      amountInCents: -input.payment.actualPaymentFeeInCents,
      idempotencyKey: `${baseKey}:fee`,
      reference: input.payment.id,
      payloadSha256: input.payment.payloadSha256,
      details: {},
      effectiveAt: input.payment.observedAt,
    });
  }
  if (input.payment.moneyReleaseStatus === "released") {
    await insertProviderEvent(transaction, {
      snapshotId,
      webhookEventId: input.webhookEventId,
      kind: "funds_available",
      source: "provider_webhook",
      amountInCents: input.payment.netReceivedInCents ?? 0,
      idempotencyKey: `${baseKey}:available`,
      reference: input.payment.id,
      payloadSha256: input.payment.payloadSha256,
      details: { releaseStatus: input.payment.moneyReleaseStatus },
      effectiveAt: input.payment.moneyReleaseDate ?? input.payment.observedAt,
    });
  }
  if (status === "blocked" || status === "reversed") {
    await transaction
      .update(financialPayables)
      .set({ status: status === "blocked" ? "blocked" : "reversed" })
      .where(
        and(
          eq(financialPayables.snapshotId, snapshotId),
          inArray(financialPayables.status, [
            "forecast",
            "pending_reconciliation",
            "eligible",
          ]),
        ),
      );
  }
}

export async function getOperationalFinancialDashboard(
  database: FinancialDatabase,
  filters: OperationalFinancialFilters,
) {
  if (!(await operationalFinanceSchemaAvailable(database))) {
    return {
      available: false as const,
      snapshots: [],
      events: [],
      payables: [],
      payouts: [],
      metrics: null,
    };
  }
  const allSnapshots = await database
    .select()
    .from(financialOrderSnapshots)
    .orderBy(desc(financialOrderSnapshots.createdAt))
    .limit(500);
  const snapshots = allSnapshots.filter((snapshot) => {
    if (filters.from && snapshot.createdAt < filters.from) return false;
    if (filters.to && snapshot.createdAt >= filters.to) return false;
    if (filters.status && snapshot.reconciliationStatus !== filters.status)
      return false;
    if (filters.orderId && snapshot.orderId !== filters.orderId) return false;
    return true;
  });
  const snapshotIds = snapshots.map(({ id }) => id);
  const [allEvents, payables, payouts] = snapshotIds.length
    ? await Promise.all([
        database
          .select()
          .from(financialOperationalEvents)
          .where(inArray(financialOperationalEvents.snapshotId, snapshotIds))
          .orderBy(desc(financialOperationalEvents.effectiveAt)),
        database
          .select()
          .from(financialPayables)
          .where(inArray(financialPayables.snapshotId, snapshotIds))
          .orderBy(desc(financialPayables.createdAt)),
        database
          .select({
            payout: financialPayouts,
            snapshotId: financialPayables.snapshotId,
          })
          .from(financialPayouts)
          .innerJoin(
            financialPayables,
            eq(financialPayouts.payableId, financialPayables.id),
          )
          .where(inArray(financialPayables.snapshotId, snapshotIds))
          .orderBy(desc(financialPayouts.paidAt)),
      ])
    : [[], [], []];
  const events = filters.movement
    ? allEvents.filter(({ kind }) => kind === filters.movement)
    : allEvents;
  const payoutTotal = payouts.reduce(
    (total, { payout }) => total + payout.amountInCents,
    0,
  );
  return {
    available: true as const,
    snapshots,
    events,
    payables,
    payouts: payouts.map(({ payout }) => payout),
    metrics: {
      paidOrders: snapshots.filter(
        ({ providerStatus }) => providerStatus === "approved",
      ).length,
      pending: snapshots.filter(({ reconciliationStatus }) =>
        new Set(["pending", "review_required"]).has(reconciliationStatus),
      ).length,
      merchandiseInCents: snapshots.reduce(
        (total, value) => total + value.merchandiseAmountInCents,
        0,
      ),
      shippingInCents: snapshots.reduce(
        (total, value) => total + value.shippingAmountInCents,
        0,
      ),
      netReceivedInCents: snapshots.reduce(
        (total, value) => total + (value.netReceivedInCents ?? 0),
        0,
      ),
      actualPaymentFeeInCents: snapshots.reduce(
        (total, value) => total + (value.actualPaymentFeeInCents ?? 0),
        0,
      ),
      actualTaxInCents: snapshots.reduce(
        (total, value) => total + (value.actualTaxInCents ?? 0),
        0,
      ),
      obligationsInCents: payables.reduce(
        (total, value) => total + value.amountInCents,
        0,
      ),
      refundsInCents: snapshots.reduce(
        (total, value) => total + value.refundedAmountInCents,
        0,
      ),
      payoutsInCents: payoutTotal,
      unknownFeeCount: snapshots.filter(
        ({ actualPaymentFeeInCents }) => actualPaymentFeeInCents === null,
      ).length,
      unknownTaxCount: snapshots.filter(
        ({ actualTaxInCents }) => actualTaxInCents === null,
      ).length,
    },
  };
}

function sha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function reconcileFinancialSnapshot(
  database: FinancialDatabase,
  input: FinancialReconciliationInput,
  actorUserId: string,
) {
  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`financial-reconciliation:${input.snapshotId}`}, 0))`,
    );
    const inputSha256 = sha256(input);
    const duplicate = await transaction
      .select({
        id: financialOperationalEvents.id,
        payloadSha256: financialOperationalEvents.payloadSha256,
      })
      .from(financialOperationalEvents)
      .where(
        eq(
          financialOperationalEvents.idempotencyKey,
          `${input.idempotencyKey}:reconciliation`,
        ),
      )
      .limit(1);
    if (duplicate[0]) {
      if (duplicate[0].payloadSha256 !== inputSha256) {
        throw new AdminOperationError(
          "CONFLICT",
          "A chave de conciliação já foi usada com outros valores.",
        );
      }
      return { idempotent: true };
    }
    const rows = await transaction
      .select()
      .from(financialOrderSnapshots)
      .where(eq(financialOrderSnapshots.id, input.snapshotId))
      .limit(1);
    const snapshot = rows[0];
    if (!snapshot)
      throw new AdminOperationError(
        "NOT_FOUND",
        "Venda financeira não encontrada.",
      );
    if (new Set(["blocked", "reversed"]).has(snapshot.reconciliationStatus)) {
      throw new AdminOperationError(
        "INVALID_INPUT",
        "Uma venda bloqueada ou revertida não pode liberar repasses.",
      );
    }
    if (
      input.actualPaymentFeeInCents + snapshot.refundedAmountInCents >
        snapshot.transactionAmountInCents ||
      input.netReceivedInCents > snapshot.transactionAmountInCents
    ) {
      throw new AdminOperationError(
        "INVALID_INPUT",
        "Os valores conciliados excedem o total da transação.",
      );
    }
    const payload = inputSha256;
    const isAdjustment = snapshot.reconciliationStatus === "reconciled";
    const common = {
      snapshotId: snapshot.id,
      actorUserId,
      source: "admin" as const,
      reference: input.reference,
      payloadSha256: payload,
      details: isAdjustment
        ? {
            previousPaymentFeeInCents: snapshot.actualPaymentFeeInCents,
            previousTaxInCents: snapshot.actualTaxInCents,
            previousNetReceivedInCents: snapshot.netReceivedInCents,
          }
        : {},
      effectiveAt: input.confirmedAt,
    };
    const events: (typeof financialOperationalEvents.$inferInsert)[] = [
      {
        ...common,
        kind: isAdjustment ? "adjustment" : "reconciliation",
        amountInCents: isAdjustment
          ? input.netReceivedInCents - (snapshot.netReceivedInCents ?? 0)
          : input.netReceivedInCents,
        idempotencyKey: `${input.idempotencyKey}:reconciliation`,
      },
      {
        ...common,
        kind: "payment_fee",
        amountInCents: isAdjustment
          ? -(
              input.actualPaymentFeeInCents -
              (snapshot.actualPaymentFeeInCents ?? 0)
            )
          : -input.actualPaymentFeeInCents,
        idempotencyKey: `${input.idempotencyKey}:fee`,
      },
      {
        ...common,
        kind: "tax",
        amountInCents: isAdjustment
          ? -(input.actualTaxInCents - (snapshot.actualTaxInCents ?? 0))
          : -input.actualTaxInCents,
        idempotencyKey: `${input.idempotencyKey}:tax`,
      },
    ];
    if (!snapshot.fundsReceivedAt) {
      events.push({
        ...common,
        kind: "funds_received",
        amountInCents: input.netReceivedInCents,
        idempotencyKey: `${input.idempotencyKey}:received`,
      });
    }
    if (!snapshot.fundsAvailableAt) {
      events.push({
        ...common,
        kind: "funds_available",
        amountInCents: input.netReceivedInCents,
        idempotencyKey: `${input.idempotencyKey}:available`,
      });
    }
    await transaction.insert(financialOperationalEvents).values(events);
    await transaction
      .update(financialOrderSnapshots)
      .set({
        actualPaymentFeeInCents: input.actualPaymentFeeInCents,
        actualTaxInCents: input.actualTaxInCents,
        netReceivedInCents: input.netReceivedInCents,
        fundsReceivedAt: input.confirmedAt,
        fundsAvailableAt: input.confirmedAt,
        reconciliationStatus: "reconciled",
      })
      .where(eq(financialOrderSnapshots.id, snapshot.id));
    await transaction
      .update(financialPayables)
      .set({ status: "eligible" })
      .where(
        and(
          eq(financialPayables.snapshotId, snapshot.id),
          inArray(financialPayables.status, [
            "forecast",
            "pending_reconciliation",
          ]),
        ),
      );
    return { idempotent: false };
  });
}

export async function recordFinancialPayout(
  database: FinancialDatabase,
  input: FinancialPayoutInput,
  actorUserId: string,
) {
  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`financial-payout:${input.payableId}`}, 0))`,
    );
    const duplicate = await transaction
      .select({
        id: financialPayouts.id,
        payableId: financialPayouts.payableId,
        amountInCents: financialPayouts.amountInCents,
        paidAt: financialPayouts.paidAt,
        reference: financialPayouts.reference,
      })
      .from(financialPayouts)
      .where(eq(financialPayouts.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (duplicate[0]) {
      if (
        duplicate[0].payableId !== input.payableId ||
        duplicate[0].amountInCents !== input.amountInCents ||
        duplicate[0].paidAt.getTime() !== input.paidAt.getTime() ||
        duplicate[0].reference !== input.reference
      ) {
        throw new AdminOperationError(
          "CONFLICT",
          "A chave de repasse já foi usada com outros valores.",
        );
      }
      return { idempotent: true };
    }
    const payableRows = await transaction
      .select()
      .from(financialPayables)
      .where(eq(financialPayables.id, input.payableId))
      .limit(1);
    const payable = payableRows[0];
    if (
      !payable ||
      !new Set(["eligible", "partially_paid"]).has(payable.status)
    ) {
      throw new AdminOperationError(
        "INVALID_INPUT",
        "O repasse ainda não está elegível.",
      );
    }
    const paidRows = await transaction
      .select({ total: sum(financialPayouts.amountInCents).mapWith(Number) })
      .from(financialPayouts)
      .where(eq(financialPayouts.payableId, payable.id));
    const alreadyPaid = paidRows[0]?.total ?? 0;
    const remaining = payable.amountInCents - alreadyPaid;
    if (input.amountInCents > remaining) {
      throw new AdminOperationError(
        "INVALID_INPUT",
        "O valor excede o saldo elegível do repasse.",
      );
    }
    await transaction.insert(financialPayouts).values({
      payableId: payable.id,
      actorUserId,
      idempotencyKey: input.idempotencyKey,
      amountInCents: input.amountInCents,
      paidAt: input.paidAt,
      reference: input.reference,
    });
    await transaction
      .update(financialPayables)
      .set({
        status:
          alreadyPaid + input.amountInCents === payable.amountInCents
            ? "paid"
            : "partially_paid",
      })
      .where(eq(financialPayables.id, payable.id));
    await transaction.insert(financialOperationalEvents).values({
      snapshotId: payable.snapshotId,
      actorUserId,
      kind: "payout",
      source: "admin",
      amountInCents: -input.amountInCents,
      idempotencyKey: `${input.idempotencyKey}:payout`,
      reference: input.reference,
      payloadSha256: sha256(input),
      details: { payableId: payable.id },
      effectiveAt: input.paidAt,
    });
    return { idempotent: false };
  });
}
