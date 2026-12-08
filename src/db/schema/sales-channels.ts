import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { products } from "@/db/schema/catalog";
import { productVariations } from "@/db/schema/inventory";
import { orders } from "@/db/schema/orders";

export const salesChannels = pgTable(
  "sales_channels",
  {
    code: varchar("code", { length: 32 }).primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
  },
  (table) => [
    check(
      "sales_channels_code_format",
      sql`${table.code} ~ '^[a-z][a-z0-9_]*$'`,
    ),
    check("sales_channels_name_non_blank", sql`btrim(${table.name}) <> ''`),
  ],
);

export const salesChannelConnections = pgTable(
  "sales_channel_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    channelCode: varchar("channel_code", { length: 32 })
      .notNull()
      .references(() => salesChannels.code, { onDelete: "restrict" }),
    environment: varchar("environment", {
      length: 16,
      enum: ["sandbox", "production"],
    }).notNull(),
    externalShopId: varchar("external_shop_id", { length: 160 }).notNull(),
    status: varchar("status", {
      length: 16,
      enum: ["disabled", "active", "revoked"],
    })
      .default("disabled")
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
      "sales_channel_connections_external_channel",
      sql`${table.channelCode} <> 'site'`,
    ),
    check(
      "sales_channel_connections_environment_allowed",
      sql`${table.environment} IN ('sandbox', 'production')`,
    ),
    check(
      "sales_channel_connections_status_allowed",
      sql`${table.status} IN ('disabled', 'active', 'revoked')`,
    ),
    check(
      "sales_channel_connections_shop_id_format",
      sql`${table.externalShopId} ~ '^[^[:space:]]+$'`,
    ),
    unique("sales_channel_connections_shop_unique").on(
      table.channelCode,
      table.environment,
      table.externalShopId,
    ),
  ],
);

export const salesChannelProducts = pgTable(
  "sales_channel_products",
  {
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => salesChannelConnections.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    externalProductId: varchar("external_product_id", {
      length: 160,
    }).notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    remoteListingStatus: varchar("remote_listing_status", { length: 40 }),
    lastReconciledAt: timestamp("last_reconciled_at", { withTimezone: true }),
    reconciliationIssue: varchar("reconciliation_issue", { length: 48 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "sales_channel_products_pkey",
      columns: [table.connectionId, table.productId],
    }),
    check(
      "sales_channel_products_external_id_format",
      sql`${table.externalProductId} ~ '^[^[:space:]]+$'`,
    ),
    unique("sales_channel_products_external_id_unique").on(
      table.connectionId,
      table.externalProductId,
    ),
    index("sales_channel_products_product_idx").on(table.productId),
  ],
);

export const salesChannelSkus = pgTable(
  "sales_channel_skus",
  {
    connectionId: uuid("connection_id").notNull(),
    productId: uuid("product_id").notNull(),
    variationId: uuid("variation_id").notNull(),
    externalSkuId: varchar("external_sku_id", { length: 160 }).notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "sales_channel_skus_pkey",
      columns: [table.connectionId, table.variationId],
    }),
    foreignKey({
      name: "sales_channel_skus_product_mapping_fk",
      columns: [table.connectionId, table.productId],
      foreignColumns: [
        salesChannelProducts.connectionId,
        salesChannelProducts.productId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "sales_channel_skus_product_variation_fk",
      columns: [table.productId, table.variationId],
      foreignColumns: [productVariations.productId, productVariations.id],
    }).onDelete("restrict"),
    check(
      "sales_channel_skus_external_id_format",
      sql`${table.externalSkuId} ~ '^[^[:space:]]+$'`,
    ),
    unique("sales_channel_skus_external_id_unique").on(
      table.connectionId,
      table.externalSkuId,
    ),
    index("sales_channel_skus_product_mapping_idx").on(
      table.connectionId,
      table.productId,
    ),
    index("sales_channel_skus_product_variation_idx").on(
      table.productId,
      table.variationId,
    ),
  ],
);

export const salesChannelOrders = pgTable(
  "sales_channel_orders",
  {
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => salesChannelConnections.id, { onDelete: "restrict" }),
    externalOrderId: varchar("external_order_id", { length: 160 }).notNull(),
    // The marketplace identifier can be registered before creating a local order.
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "restrict",
    }),
    remoteUpdatedAt: timestamp("remote_updated_at", { withTimezone: true }),
    notificationFulfillmentEligible: boolean(
      "notification_fulfillment_eligible",
    )
      .default(false)
      .notNull(),
    dispatchSlaAt: timestamp("dispatch_sla_at", { withTimezone: true }),
    collectionSlaAt: timestamp("collection_sla_at", { withTimezone: true }),
    webhookUpdatedAt: timestamp("webhook_updated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "sales_channel_orders_pkey",
      columns: [table.connectionId, table.externalOrderId],
    }),
    check(
      "sales_channel_orders_external_id_format",
      sql`${table.externalOrderId} ~ '^[^[:space:]]+$'`,
    ),
    unique("sales_channel_orders_order_id_unique").on(table.orderId),
  ],
);

export const salesChannelSyncState = pgTable(
  "sales_channel_sync_state",
  {
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => salesChannelConnections.id, { onDelete: "restrict" }),
    resource: varchar("resource", {
      length: 24,
      enum: [
        "catalog",
        "inventory",
        "orders",
        "logistics",
        "finance",
        "finance_payments",
        "authorization",
      ],
    }).notNull(),
    cursor: varchar("cursor", { length: 2048 }),
    watermarkAt: timestamp("watermark_at", { withTimezone: true }),
    reconcileRequestedAt: timestamp("reconcile_requested_at", {
      withTimezone: true,
    }),
    lastSucceededAt: timestamp("last_succeeded_at", { withTimezone: true }),
    lastErrorCode: varchar("last_error_code", { length: 80 }),
    windowStartAt: timestamp("window_start_at", { withTimezone: true }),
    windowEndAt: timestamp("window_end_at", { withTimezone: true }),
    claimId: uuid("claim_id"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    attempts: integer("attempts").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "sales_channel_sync_state_pkey",
      columns: [table.connectionId, table.resource],
    }),
    check(
      "sales_channel_sync_state_resource_allowed",
      sql`${table.resource} IN ('catalog', 'inventory', 'orders', 'logistics', 'finance', 'finance_payments', 'authorization')`,
    ),
    check(
      "sales_channel_sync_state_cursor_non_blank",
      sql`btrim(${table.cursor}) <> ''`,
    ),
    check(
      "sales_channel_sync_state_error_code_format",
      sql`${table.lastErrorCode} ~ '^[A-Za-z0-9_.:-]+$'`,
    ),
    check(
      "sales_channel_sync_state_attempts_check",
      sql`${table.attempts} >= 0`,
    ),
    check(
      "sales_channel_sync_state_lease",
      sql`(${table.claimId} IS NULL) = (${table.claimedAt} IS NULL)`,
    ),
    check(
      "sales_channel_sync_state_window",
      sql`(${table.windowStartAt} IS NULL) = (${table.windowEndAt} IS NULL) AND ${table.windowStartAt} < ${table.windowEndAt}`,
    ),
  ],
);
