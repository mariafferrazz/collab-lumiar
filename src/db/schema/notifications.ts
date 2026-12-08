import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { user } from "@/db/schema/auth";
import {
  emailNotificationKinds,
  transactionalEmailAttemptResult,
  transactionalEmailKind,
  transactionalEmailStatus,
  WHATSAPP_PAYMENT_NOTIFICATION_KINDS,
} from "@/db/schema/enums";
import { orderStatusHistory, orders } from "@/db/schema/orders";
import { paymentStatusEvents } from "@/db/schema/payments";
import {
  salesChannelConnections,
  salesChannelOrders,
} from "@/db/schema/sales-channels";

export const transactionalEmailOutbox = pgTable(
  "transactional_email_outbox",
  {
    id: uuid("id").primaryKey(),
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "restrict",
    }),
    customerUserId: uuid("customer_user_id").references(() => user.id, {
      onDelete: "restrict",
    }),
    tiktokConnectionId: uuid("tiktok_connection_id").references(
      () => salesChannelConnections.id,
      { onDelete: "restrict" },
    ),
    tiktokExternalOrderId: varchar("tiktok_external_order_id", { length: 160 }),
    tiktokEventKey: varchar("tiktok_event_key", { length: 180 }),
    tiktokReference: varchar("tiktok_reference", { length: 160 }),
    tiktokReason: varchar("tiktok_reason", { length: 80 }),
    tiktokDeadlineAt: timestamp("tiktok_deadline_at", { withTimezone: true }),
    orderStatusHistoryId: uuid("order_status_history_id").references(
      () => orderStatusHistory.id,
      { onDelete: "restrict" },
    ),
    paymentStatusEventId: uuid("payment_status_event_id").references(
      () => paymentStatusEvents.id,
      { onDelete: "restrict" },
    ),
    kind: transactionalEmailKind("kind").notNull(),
    status: transactionalEmailStatus("status").default("pending").notNull(),
    attemptsCount: integer("attempts_count").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    processingStartedAt: timestamp("processing_started_at", {
      withTimezone: true,
    }),
    providerMessageId: varchar("provider_message_id", { length: 160 }),
    lastErrorCode: varchar("last_error_code", { length: 80 }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("transactional_email_outbox_order_kind_unique").on(
      table.orderId,
      table.kind,
    ),
    uniqueIndex("transactional_email_outbox_order_history_unique")
      .on(table.orderStatusHistoryId)
      .where(
        sql`${table.kind} IN (${sql.raw(emailNotificationKinds.map((kind) => `'${kind}'`).join(", "))})`,
      ),
    unique("transactional_email_outbox_payment_event_unique").on(
      table.paymentStatusEventId,
    ),
    uniqueIndex("transactional_email_outbox_provider_message_unique")
      .on(table.providerMessageId)
      .where(sql`${table.providerMessageId} IS NOT NULL`),
    check(
      "transactional_email_outbox_single_source",
      sql`(
        ${table.tiktokConnectionId} IS NULL AND ${table.tiktokExternalOrderId} IS NULL
        AND ${table.tiktokEventKey} IS NULL AND ${table.tiktokReference} IS NULL
        AND ${table.tiktokReason} IS NULL AND ${table.tiktokDeadlineAt} IS NULL
        AND left(${table.kind}::text, 7) <> 'tiktok_'
        AND ${table.orderId} IS NOT NULL AND ${table.customerUserId} IS NOT NULL
        AND (${table.orderStatusHistoryId} IS NOT NULL)::integer + (${table.paymentStatusEventId} IS NOT NULL)::integer = 1
      ) OR (
        ${table.tiktokConnectionId} IS NOT NULL AND ${table.tiktokEventKey} IS NOT NULL
        AND ${table.tiktokEventKey} ~ '^[A-Za-z0-9:_-]+$'
        AND left(${table.kind}::text, 7) = 'tiktok_'
        AND ${table.orderId} IS NULL AND ${table.customerUserId} IS NULL
        AND ${table.orderStatusHistoryId} IS NULL AND ${table.paymentStatusEventId} IS NULL
        AND (${table.tiktokReason} IS NULL OR ${table.tiktokReason} ~ '^[A-Z0-9_]+$')
      )`,
    ),
    unique("transactional_email_outbox_tiktok_event_unique").on(
      table.tiktokConnectionId,
      table.kind,
      table.tiktokEventKey,
    ),
    foreignKey({
      name: "transactional_email_outbox_tiktok_order_fk",
      columns: [table.tiktokConnectionId, table.tiktokExternalOrderId],
      foreignColumns: [
        salesChannelOrders.connectionId,
        salesChannelOrders.externalOrderId,
      ],
    }).onDelete("restrict"),
    index("transactional_email_outbox_tiktok_order_idx")
      .on(table.tiktokConnectionId, table.tiktokExternalOrderId)
      .where(sql`${table.tiktokExternalOrderId} IS NOT NULL`),
    check(
      "transactional_email_outbox_whatsapp_source",
      sql`${table.kind}::text NOT IN (${sql.raw(WHATSAPP_PAYMENT_NOTIFICATION_KINDS.map((kind) => `'${kind}'`).join(", "))}) OR ${table.orderStatusHistoryId} IS NOT NULL`,
    ),
    check(
      "transactional_email_outbox_attempts_valid",
      sql`${table.attemptsCount} BETWEEN 0 AND 8`,
    ),
    check(
      "transactional_email_outbox_processing_consistent",
      sql`${table.status} <> 'processing' OR ${table.processingStartedAt} IS NOT NULL`,
    ),
    check(
      "transactional_email_outbox_acceptance_consistent",
      sql`(${table.status} = 'accepted' AND ${table.providerMessageId} IS NOT NULL AND ${table.acceptedAt} IS NOT NULL) OR (${table.status} <> 'accepted' AND ${table.acceptedAt} IS NULL)`,
    ),
    check(
      "transactional_email_outbox_error_code_format",
      sql`${table.lastErrorCode} IS NULL OR ${table.lastErrorCode} ~ '^[A-Z0-9_]{1,80}$'`,
    ),
    index("transactional_email_outbox_pending_idx").on(
      table.status,
      table.nextAttemptAt,
      table.createdAt,
    ),
    index("transactional_email_outbox_order_idx").on(
      table.orderId,
      table.createdAt,
    ),
  ],
);

export const transactionalEmailAttempts = pgTable(
  "transactional_email_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    outboxId: uuid("outbox_id")
      .notNull()
      .references(() => transactionalEmailOutbox.id, { onDelete: "restrict" }),
    attemptNumber: integer("attempt_number").notNull(),
    result: transactionalEmailAttemptResult("result").notNull(),
    providerMessageId: varchar("provider_message_id", { length: 160 }),
    errorCode: varchar("error_code", { length: 80 }),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("transactional_email_attempts_number_unique").on(
      table.outboxId,
      table.attemptNumber,
    ),
    check(
      "transactional_email_attempts_number_valid",
      sql`${table.attemptNumber} BETWEEN 1 AND 8`,
    ),
    check(
      "transactional_email_attempts_result_consistent",
      sql`(${table.result} = 'accepted' AND ${table.providerMessageId} IS NOT NULL AND ${table.errorCode} IS NULL) OR (${table.result} <> 'accepted' AND ${table.providerMessageId} IS NULL AND ${table.errorCode} IS NOT NULL)`,
    ),
    check(
      "transactional_email_attempts_error_code_format",
      sql`${table.errorCode} IS NULL OR ${table.errorCode} ~ '^[A-Z0-9_]{1,80}$'`,
    ),
    index("transactional_email_attempts_outbox_idx").on(
      table.outboxId,
      table.attemptedAt,
    ),
  ],
);
