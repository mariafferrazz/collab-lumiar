import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const tiktokShopWebhookEvents = pgTable(
  "tiktok_shop_webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    environment: varchar("environment", {
      length: 16,
      enum: ["sandbox", "production"],
    }).notNull(),
    externalShopId: varchar("external_shop_id", { length: 160 }),
    deliveryKey: varchar("delivery_key", { length: 180 }).notNull(),
    eventType: integer("event_type").notNull(),
    eventAt: timestamp("event_at", { withTimezone: true }).notNull(),
    resourceId: varchar("resource_id", { length: 160 }),
    resourceUpdatedAt: timestamp("resource_updated_at", { withTimezone: true }),
    payloadSha256: varchar("payload_sha256", { length: 64 }).notNull(),
    status: varchar("status", {
      length: 20,
      enum: [
        "pending",
        "processing",
        "retry_scheduled",
        "processed",
        "ignored",
        "failed",
      ],
    })
      .default("pending")
      .notNull(),
    attemptsCount: integer("attempts_count").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    processingStartedAt: timestamp("processing_started_at", {
      withTimezone: true,
    }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    lastErrorCode: varchar("last_error_code", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "tiktok_webhook_environment",
      sql`${table.environment} IN ('sandbox', 'production')`,
    ),
    check("tiktok_webhook_event_type", sql`${table.eventType} > 0`),
    check(
      "tiktok_webhook_payload_sha256",
      sql`${table.payloadSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "tiktok_webhook_attempts_nonnegative",
      sql`${table.attemptsCount} >= 0`,
    ),
    check(
      "tiktok_webhook_status",
      sql`${table.status} IN ('pending', 'processing', 'retry_scheduled', 'processed', 'ignored', 'failed')`,
    ),
    check(
      "tiktok_webhook_processing_lease",
      sql`(${table.status} = 'processing') = (${table.processingStartedAt} IS NOT NULL)`,
    ),
    check(
      "tiktok_webhook_completion",
      sql`(${table.status} IN ('processed', 'ignored', 'failed')) = (${table.completedAt} IS NOT NULL)`,
    ),
    uniqueIndex("tiktok_webhook_delivery_unique").on(
      table.environment,
      sql`COALESCE(${table.externalShopId}, '')`,
      table.deliveryKey,
    ),
    index("tiktok_webhook_ready_idx")
      .on(
        table.environment,
        table.externalShopId,
        table.nextAttemptAt,
        table.createdAt,
        table.id,
      )
      .where(sql`${table.status} IN ('pending', 'retry_scheduled')`),
    index("tiktok_webhook_interrupted_idx")
      .on(table.environment, table.externalShopId, table.processingStartedAt)
      .where(sql`${table.status} = 'processing'`),
  ],
);
