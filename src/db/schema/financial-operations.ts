import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  jsonb,
  pgTable,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { artists } from "@/db/schema/artists";
import { user } from "@/db/schema/auth";
import {
  financialBeneficiaryKind,
  financialOperationalEventKind,
  financialOperationalEventSource,
  financialPayableStatus,
  financialReconciliationStatus,
} from "@/db/schema/enums";
import { orders } from "@/db/schema/orders";
import { paymentAttempts, paymentWebhookEvents } from "@/db/schema/payments";

export const financialOrderSnapshots = pgTable(
  "financial_order_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    paymentAttemptId: uuid("payment_attempt_id")
      .notNull()
      .references(() => paymentAttempts.id, { onDelete: "restrict" }),
    providerPaymentId: varchar("provider_payment_id", {
      length: 160,
    }).notNull(),
    providerStatus: varchar("provider_status", { length: 60 }).notNull(),
    currency: varchar("currency", { length: 3 }).default("BRL").notNull(),
    merchandiseAmountInCents: bigint("merchandise_amount_in_cents", {
      mode: "number",
    }).notNull(),
    shippingAmountInCents: bigint("shipping_amount_in_cents", {
      mode: "number",
    }).notNull(),
    transactionAmountInCents: bigint("transaction_amount_in_cents", {
      mode: "number",
    }).notNull(),
    artistCostInCents: bigint("artist_cost_in_cents", {
      mode: "number",
    }).notNull(),
    commercialAdditionInCents: bigint("commercial_addition_in_cents", {
      mode: "number",
    }).notNull(),
    ownerShareInCents: bigint("owner_share_in_cents", {
      mode: "number",
    }).notNull(),
    organizerShareInCents: bigint("organizer_share_in_cents", {
      mode: "number",
    }).notNull(),
    roundingResidualInCents: bigint("rounding_residual_in_cents", {
      mode: "number",
    }).notNull(),
    expectedPaymentFeeInCents: bigint("expected_payment_fee_in_cents", {
      mode: "number",
    }),
    expectedTaxInCents: bigint("expected_tax_in_cents", { mode: "number" }),
    actualPaymentFeeInCents: bigint("actual_payment_fee_in_cents", {
      mode: "number",
    }),
    actualTaxInCents: bigint("actual_tax_in_cents", { mode: "number" }),
    netReceivedInCents: bigint("net_received_in_cents", { mode: "number" }),
    providerWithholdingInCents: bigint("provider_withholding_in_cents", {
      mode: "number",
    }),
    operatingExpenseInCents: bigint("operating_expense_in_cents", {
      mode: "number",
    }),
    settledMarginInCents: bigint("settled_margin_in_cents", { mode: "number" }),
    providerChargesNeedReview: boolean("provider_charges_need_review")
      .default(false)
      .notNull(),
    refundedAmountInCents: bigint("refunded_amount_in_cents", {
      mode: "number",
    })
      .default(0)
      .notNull(),
    fundsReceivedAt: timestamp("funds_received_at", { withTimezone: true }),
    fundsAvailableAt: timestamp("funds_available_at", { withTimezone: true }),
    reconciliationStatus: financialReconciliationStatus("reconciliation_status")
      .default("pending")
      .notNull(),
    calculationVersion: varchar("calculation_version", {
      length: 60,
    }).notNull(),
    paymentPayloadSha256: varchar("payment_payload_sha256", {
      length: 64,
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("financial_order_snapshots_order_unique").on(table.orderId),
    unique("financial_order_snapshots_attempt_unique").on(
      table.paymentAttemptId,
    ),
    unique("financial_order_snapshots_provider_payment_unique").on(
      table.providerPaymentId,
    ),
    check(
      "financial_order_snapshots_amounts_valid",
      sql`${table.merchandiseAmountInCents} > 0 AND ${table.shippingAmountInCents} >= 0 AND ${table.transactionAmountInCents} = ${table.merchandiseAmountInCents} + ${table.shippingAmountInCents} AND ${table.artistCostInCents} > 0 AND ${table.commercialAdditionInCents} >= 0 AND ${table.ownerShareInCents} >= 0 AND ${table.organizerShareInCents} >= 0 AND ${table.roundingResidualInCents} >= 0`,
    ),
    check(
      "financial_order_snapshots_commercial_split",
      sql`${table.commercialAdditionInCents} = ${table.ownerShareInCents} + ${table.organizerShareInCents} + ${table.roundingResidualInCents}`,
    ),
    check(
      "financial_order_snapshots_actuals_nonnegative",
      sql`coalesce(${table.expectedPaymentFeeInCents}, 0) >= 0 AND coalesce(${table.expectedTaxInCents}, 0) >= 0 AND coalesce(${table.actualPaymentFeeInCents}, 0) >= 0 AND coalesce(${table.actualTaxInCents}, 0) >= 0 AND coalesce(${table.netReceivedInCents}, 0) >= 0 AND ${table.refundedAmountInCents} BETWEEN 0 AND ${table.transactionAmountInCents}`,
    ),
    check(
      "financial_order_snapshots_net_margin",
      sql`coalesce(${table.providerWithholdingInCents}, 0) >= 0
        AND coalesce(${table.operatingExpenseInCents}, 0) >= 0
        AND (${table.calculationVersion} <> 'collab-pricing-v3' OR (
          ${table.artistCostInCents} = round(${table.merchandiseAmountInCents}::numeric * 0.60)
          AND ${table.commercialAdditionInCents} = ${table.merchandiseAmountInCents} - ${table.artistCostInCents}
          AND ${table.ownerShareInCents} = ${table.commercialAdditionInCents} / 2
          AND ${table.organizerShareInCents} = ${table.commercialAdditionInCents} / 2
        ))
        AND (${table.calculationVersion} NOT IN ('collab-pricing-v2', 'collab-pricing-v3') OR ${table.reconciliationStatus} <> 'reconciled' OR (
          ${table.actualPaymentFeeInCents} IS NOT NULL AND ${table.actualTaxInCents} IS NOT NULL
          AND ${table.providerWithholdingInCents} IS NOT NULL AND ${table.operatingExpenseInCents} IS NOT NULL
          AND ${table.settledMarginInCents} IS NOT NULL AND ${table.settledMarginInCents} >= 0
          AND ${table.settledMarginInCents} = ${table.commercialAdditionInCents}
            - ${table.actualPaymentFeeInCents} - ${table.actualTaxInCents} - ${table.operatingExpenseInCents}
          AND ${table.actualTaxInCents} >= ${table.providerWithholdingInCents}
          AND ${table.netReceivedInCents} IS NOT NULL
          AND ${table.netReceivedInCents} = ${table.transactionAmountInCents}
            - ${table.actualPaymentFeeInCents} - ${table.providerWithholdingInCents}
          AND ${table.refundedAmountInCents} = 0 AND NOT ${table.providerChargesNeedReview}
        ))`,
    ),
    check(
      "financial_order_snapshots_integrity",
      sql`${table.currency} = 'BRL' AND ${table.paymentPayloadSha256} ~ '^[a-f0-9]{64}$' AND char_length(btrim(${table.providerPaymentId})) > 0 AND char_length(btrim(${table.providerStatus})) > 0`,
    ),
    index("financial_order_snapshots_status_created_idx").on(
      table.reconciliationStatus,
      table.createdAt,
    ),
  ],
);

export const financialOperationalEvents = pgTable(
  "financial_operational_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    snapshotId: uuid("snapshot_id")
      .notNull()
      .references(() => financialOrderSnapshots.id, { onDelete: "restrict" }),
    webhookEventId: uuid("webhook_event_id").references(
      () => paymentWebhookEvents.id,
      { onDelete: "restrict" },
    ),
    actorUserId: uuid("actor_user_id").references(() => user.id, {
      onDelete: "restrict",
    }),
    kind: financialOperationalEventKind("kind").notNull(),
    source: financialOperationalEventSource("source").notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 200 }).notNull(),
    amountInCents: bigint("amount_in_cents", { mode: "number" }).notNull(),
    currency: varchar("currency", { length: 3 }).default("BRL").notNull(),
    reference: varchar("reference", { length: 200 }).notNull(),
    payloadSha256: varchar("payload_sha256", { length: 64 }).notNull(),
    details: jsonb("details")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("financial_operational_events_idempotency_unique").on(
      table.idempotencyKey,
    ),
    check(
      "financial_operational_events_values_valid",
      sql`${table.currency} = 'BRL' AND ${table.payloadSha256} ~ '^[a-f0-9]{64}$' AND char_length(btrim(${table.reference})) > 0 AND jsonb_typeof(${table.details}) = 'object'`,
    ),
    check(
      "financial_operational_events_source_actor_valid",
      sql`(${table.source} = 'admin' AND ${table.actorUserId} IS NOT NULL) OR (${table.source} <> 'admin' AND ${table.actorUserId} IS NULL)`,
    ),
    index("financial_operational_events_snapshot_created_idx").on(
      table.snapshotId,
      table.createdAt,
    ),
    index("financial_operational_events_kind_effective_idx").on(
      table.kind,
      table.effectiveAt,
    ),
  ],
);

export const financialPayables = pgTable(
  "financial_payables",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    snapshotId: uuid("snapshot_id")
      .notNull()
      .references(() => financialOrderSnapshots.id, { onDelete: "restrict" }),
    beneficiaryKind: financialBeneficiaryKind("beneficiary_kind").notNull(),
    artistId: uuid("artist_id").references(() => artists.id, {
      onDelete: "restrict",
    }),
    amountInCents: bigint("amount_in_cents", { mode: "number" }).notNull(),
    status: financialPayableStatus("status")
      .default("pending_reconciliation")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "financial_payables_amount_positive",
      sql`${table.amountInCents} > 0`,
    ),
    check(
      "financial_payables_beneficiary_valid",
      sql`(${table.beneficiaryKind} = 'artist' AND ${table.artistId} IS NOT NULL) OR (${table.beneficiaryKind} IN ('owner', 'organizer') AND ${table.artistId} IS NULL)`,
    ),
    uniqueIndex("financial_payables_artist_unique")
      .on(table.snapshotId, table.artistId)
      .where(sql`${table.beneficiaryKind} = 'artist'`),
    uniqueIndex("financial_payables_party_unique")
      .on(table.snapshotId, table.beneficiaryKind)
      .where(sql`${table.beneficiaryKind} IN ('owner', 'organizer')`),
    index("financial_payables_status_created_idx").on(
      table.status,
      table.createdAt,
    ),
  ],
);

export const financialPayouts = pgTable(
  "financial_payouts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    payableId: uuid("payable_id")
      .notNull()
      .references(() => financialPayables.id, { onDelete: "restrict" }),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    amountInCents: bigint("amount_in_cents", { mode: "number" }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
    reference: varchar("reference", { length: 200 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("financial_payouts_idempotency_unique").on(table.idempotencyKey),
    check("financial_payouts_amount_positive", sql`${table.amountInCents} > 0`),
    check(
      "financial_payouts_reference_not_blank",
      sql`char_length(btrim(${table.reference})) > 0`,
    ),
    index("financial_payouts_payable_paid_idx").on(
      table.payableId,
      table.paidAt,
    ),
  ],
);
