import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { session } from "@/db/schema/auth";
import {
  salesChannelConnections,
  salesChannelOrders,
} from "@/db/schema/sales-channels";

export const tiktokPackageDispatches = pgTable(
  "tiktok_package_dispatches",
  {
    connectionId: uuid("connection_id").notNull(),
    externalOrderId: varchar("external_order_id", { length: 160 }).notNull(),
    externalPackageId: varchar("external_package_id", {
      length: 160,
    }).notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    actorUserId: text("actor_user_id").notNull(),
    status: varchar("status", {
      length: 16,
      enum: ["claimed", "accepted", "review"],
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.connectionId, table.externalPackageId] }),
    foreignKey({
      columns: [table.connectionId, table.externalOrderId],
      foreignColumns: [
        salesChannelOrders.connectionId,
        salesChannelOrders.externalOrderId,
      ],
    }).onDelete("restrict"),
    index("tiktok_package_dispatches_order_idx").on(
      table.connectionId,
      table.externalOrderId,
    ),
    check(
      "tiktok_package_dispatches_external_package_id_check",
      sql`${table.externalPackageId} ~ '^[0-9]+$'`,
    ),
    check(
      "tiktok_package_dispatches_request_hash_check",
      sql`${table.requestHash} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "tiktok_package_dispatches_actor_user_id_check",
      sql`length(${table.actorUserId}) > 0`,
    ),
    check(
      "tiktok_package_dispatches_status_check",
      sql`${table.status} IN ('claimed', 'accepted', 'review')`,
    ),
  ],
);

export const tiktokShopAuthorizationStates = pgTable(
  "tiktok_shop_authorization_states",
  {
    stateHash: varchar("state_hash", { length: 64 }).primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    environment: varchar("environment", {
      length: 16,
      enum: ["sandbox", "production"],
    }).notNull(),
    externalShopId: varchar("external_shop_id", { length: 160 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check(
      "tiktok_shop_state_hash_format",
      sql`${table.stateHash} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "tiktok_shop_state_environment",
      sql`${table.environment} IN ('sandbox', 'production')`,
    ),
    check(
      "tiktok_shop_state_shop_id_format",
      sql`${table.externalShopId} ~ '^[0-9]+$'`,
    ),
    index("tiktok_shop_states_session_idx").on(table.sessionId),
    index("tiktok_shop_states_expires_idx").on(table.expiresAt),
  ],
);

export const tiktokShopAuthorizations = pgTable(
  "tiktok_shop_authorizations",
  {
    connectionId: uuid("connection_id")
      .primaryKey()
      .references(() => salesChannelConnections.id, { onDelete: "restrict" }),
    sealedCredentials: text("sealed_credentials"),
    shopName: varchar("shop_name", { length: 160 }),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }),
    operationId: uuid("operation_id"),
    operationUntil: timestamp("operation_until", { withTimezone: true }),
    operationKind: varchar("operation_kind", {
      length: 16,
      enum: ["authorize", "verify", "refresh"],
    }),
  },
  (table) => [
    check(
      "tiktok_shop_credentials_complete",
      sql`
      num_nonnulls(${table.sealedCredentials}, ${table.shopName}, ${table.accessExpiresAt}, ${table.refreshExpiresAt}) IN (0, 4)
    `,
    ),
    check(
      "tiktok_shop_operation_complete",
      sql`
      num_nonnulls(${table.operationId}, ${table.operationUntil}, ${table.operationKind}) IN (0, 3)
    `,
    ),
    check(
      "tiktok_shop_operation_kind",
      sql`${table.operationKind} IN ('authorize', 'verify', 'refresh')`,
    ),
  ],
);
