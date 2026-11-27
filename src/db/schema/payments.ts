import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  pgTable,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import {
  paymentAttemptStatus,
  paymentStatusSource,
  paymentWebhookProcessingStatus,
} from "@/db/schema/enums";
import { orders } from "@/db/schema/orders";

export const paymentAttempts = pgTable(
  "payment_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    requestSha256: varchar("request_sha256", { length: 64 }).notNull(),
    provider: varchar("provider", { length: 40 })
      .default("mercado_pago")
      .notNull(),
    environment: varchar("environment", { length: 20 }).notNull(),
    status: paymentAttemptStatus("status")
      .default("creating_preference")
      .notNull(),
    preferenceId: varchar("preference_id", { length: 160 }),
    checkoutUrl: varchar("checkout_url", { length: 2048 }),
    providerPaymentId: varchar("provider_payment_id", { length: 160 }),
    providerStatus: varchar("provider_status", { length: 60 }),
    providerStatusDetail: varchar("provider_status_detail", { length: 120 }),
    paymentMethodId: varchar("payment_method_id", { length: 80 }),
    paymentTypeId: varchar("payment_type_id", { length: 80 }),
    amountInCents: bigint("amount_in_cents", { mode: "number" }).notNull(),
    currency: varchar("currency", { length: 3 }).default("BRL").notNull(),
    collectorId: varchar("collector_id", { length: 80 }),
    failureCode: varchar("failure_code", { length: 80 }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("payment_attempts_idempotency_unique").on(table.idempotencyKey),
    check(
      "payment_attempts_request_sha256_format",
      sql`${table.requestSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "payment_attempts_provider_environment_allowed",
      sql`${table.provider} = 'mercado_pago' AND ${table.environment} IN ('test', 'production')`,
    ),
    check(
      "payment_attempts_amount_currency_valid",
      sql`${table.amountInCents} > 0 AND ${table.currency} = 'BRL'`,
    ),
    check(
      "payment_attempts_preference_fields_consistent",
      sql`${table.status} NOT IN ('preference_created', 'pending', 'approved', 'rejected', 'cancelled', 'refunded', 'disputed') OR (${table.preferenceId} IS NOT NULL AND char_length(btrim(${table.preferenceId})) > 0 AND ${table.checkoutUrl} IS NOT NULL AND char_length(btrim(${table.checkoutUrl})) > 0)`,
    ),
    uniqueIndex("payment_attempts_preference_unique")
      .on(table.preferenceId)
      .where(sql`${table.preferenceId} IS NOT NULL`),
    uniqueIndex("payment_attempts_provider_payment_unique")
      .on(table.provider, table.providerPaymentId)
      .where(sql`${table.providerPaymentId} IS NOT NULL`),
    uniqueIndex("payment_attempts_active_order_unique")
      .on(table.orderId)
      .where(
        sql`${table.status} IN ('creating_preference', 'preference_created', 'pending', 'approved')`,
      ),
    index("payment_attempts_order_created_idx").on(
      table.orderId,
      table.createdAt,
    ),
    index("payment_attempts_status_updated_idx").on(
      table.status,
      table.updatedAt,
    ),
  ],
);

export const paymentWebhookEvents = pgTable(
  "payment_webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: varchar("provider", { length: 40 })
      .default("mercado_pago")
      .notNull(),
    providerEventId: varchar("provider_event_id", { length: 160 }).notNull(),
    providerResourceId: varchar("provider_resource_id", {
      length: 160,
    }).notNull(),
    requestId: varchar("request_id", { length: 160 }).notNull(),
    eventType: varchar("event_type", { length: 60 }).notNull(),
    action: varchar("action", { length: 80 }).notNull(),
    liveMode: boolean("live_mode").notNull(),
    signatureSha256: varchar("signature_sha256", { length: 64 }).notNull(),
    payloadSha256: varchar("payload_sha256", { length: 64 }).notNull(),
    processingStatus: paymentWebhookProcessingStatus("processing_status")
      .default("received")
      .notNull(),
    paymentAttemptId: uuid("payment_attempt_id").references(
      () => paymentAttempts.id,
      { onDelete: "restrict" },
    ),
    failureCode: varchar("failure_code", { length: 80 }),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    unique("payment_webhook_events_provider_event_unique").on(
      table.provider,
      table.providerEventId,
    ),
    check(
      "payment_webhook_events_hashes_format",
      sql`${table.signatureSha256} ~ '^[a-f0-9]{64}$' AND ${table.payloadSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "payment_webhook_events_provider_type_allowed",
      sql`${table.provider} = 'mercado_pago' AND ${table.eventType} = 'payment'`,
    ),
    check(
      "payment_webhook_events_processed_consistent",
      sql`(${table.processingStatus} = 'received' AND ${table.processedAt} IS NULL) OR (${table.processingStatus} <> 'received' AND ${table.processedAt} IS NOT NULL)`,
    ),
    index("payment_webhook_events_resource_idx").on(
      table.provider,
      table.providerResourceId,
    ),
    index("payment_webhook_events_status_received_idx").on(
      table.processingStatus,
      table.receivedAt,
    ),
  ],
);

export const paymentStatusEvents = pgTable(
  "payment_status_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    paymentAttemptId: uuid("payment_attempt_id")
      .notNull()
      .references(() => paymentAttempts.id, { onDelete: "restrict" }),
    webhookEventId: uuid("webhook_event_id").references(
      () => paymentWebhookEvents.id,
      { onDelete: "restrict" },
    ),
    source: paymentStatusSource("source").notNull(),
    providerStatus: varchar("provider_status", { length: 60 }).notNull(),
    providerStatusDetail: varchar("provider_status_detail", { length: 120 }),
    normalizedStatus: paymentAttemptStatus("normalized_status").notNull(),
    amountInCents: bigint("amount_in_cents", { mode: "number" }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    collectorId: varchar("collector_id", { length: 80 }),
    paymentMethodId: varchar("payment_method_id", { length: 80 }),
    paymentTypeId: varchar("payment_type_id", { length: 80 }),
    payloadSha256: varchar("payload_sha256", { length: 64 }).notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "payment_status_events_values_valid",
      sql`${table.amountInCents} > 0 AND ${table.currency} = 'BRL' AND ${table.payloadSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    index("payment_status_events_attempt_created_idx").on(
      table.paymentAttemptId,
      table.createdAt,
    ),
    index("payment_status_events_webhook_idx").on(table.webhookEventId),
  ],
);
