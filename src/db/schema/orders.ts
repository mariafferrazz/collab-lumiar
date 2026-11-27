import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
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
import { products } from "@/db/schema/catalog";
import { customerAddresses } from "@/db/schema/customers";
import {
  orderIdempotencyOperation,
  orderStatus,
  stockReservationStatus,
} from "@/db/schema/enums";
import { productPricingScenarios } from "@/db/schema/financial";
import { productVariations } from "@/db/schema/inventory";

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerUserId: uuid("customer_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    addressId: uuid("address_id").references(() => customerAddresses.id, {
      onDelete: "set null",
    }),
    status: orderStatus("status").default("initiated").notNull(),
    recipientName: varchar("recipient_name", { length: 160 }).notNull(),
    postalCode: varchar("postal_code", { length: 8 }).notNull(),
    street: varchar("street", { length: 200 }).notNull(),
    number: varchar("number", { length: 30 }).notNull(),
    complement: varchar("complement", { length: 120 }),
    neighborhood: varchar("neighborhood", { length: 120 }).notNull(),
    city: varchar("city", { length: 120 }).notNull(),
    stateCode: varchar("state_code", { length: 2 }).notNull(),
    countryCode: varchar("country_code", { length: 2 }).default("BR").notNull(),
    merchandiseSubtotalInCents: bigint("merchandise_subtotal_in_cents", {
      mode: "number",
    }).notNull(),
    shippingAmountInCents: bigint("shipping_amount_in_cents", {
      mode: "number",
    }),
    totalAmountInCents: bigint("total_amount_in_cents", { mode: "number" }),
    reservationExpiresAt: timestamp("reservation_expires_at", {
      withTimezone: true,
    }),
    paymentProvider: varchar("payment_provider", { length: 60 }),
    paymentReference: varchar("payment_reference", { length: 160 }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "orders_address_snapshot_complete",
      sql`char_length(btrim(${table.recipientName})) > 0 AND char_length(btrim(${table.street})) > 0 AND char_length(btrim(${table.number})) > 0 AND char_length(btrim(${table.neighborhood})) > 0 AND char_length(btrim(${table.city})) > 0`,
    ),
    check(
      "orders_address_snapshot_format",
      sql`${table.postalCode} ~ '^[0-9]{8}$' AND ${table.stateCode} ~ '^[A-Z]{2}$' AND ${table.countryCode} = 'BR'`,
    ),
    check(
      "orders_amounts_valid",
      sql`${table.merchandiseSubtotalInCents} > 0 AND (${table.shippingAmountInCents} IS NULL OR ${table.shippingAmountInCents} >= 0) AND (${table.totalAmountInCents} IS NULL OR (${table.shippingAmountInCents} IS NOT NULL AND ${table.totalAmountInCents} = ${table.merchandiseSubtotalInCents} + ${table.shippingAmountInCents}))`,
    ),
    check(
      "orders_reservation_required_while_waiting",
      sql`${table.status} <> 'awaiting_payment' OR ${table.reservationExpiresAt} IS NOT NULL`,
    ),
    check(
      "orders_payment_confirmation_complete",
      sql`${table.status} NOT IN ('paid', 'preparing_shipment', 'shipped', 'delivered') OR (${table.totalAmountInCents} IS NOT NULL AND ${table.paymentProvider} IS NOT NULL AND char_length(btrim(${table.paymentProvider})) > 0 AND ${table.paymentReference} IS NOT NULL AND char_length(btrim(${table.paymentReference})) > 0 AND ${table.paidAt} IS NOT NULL)`,
    ),
    index("orders_customer_created_idx").on(
      table.customerUserId,
      table.createdAt,
    ),
    index("orders_status_created_idx").on(table.status, table.createdAt),
    uniqueIndex("orders_payment_reference_unique")
      .on(table.paymentProvider, table.paymentReference)
      .where(sql`${table.paymentReference} IS NOT NULL`),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    variationId: uuid("variation_id")
      .notNull()
      .references(() => productVariations.id, { onDelete: "restrict" }),
    artistId: uuid("artist_id")
      .notNull()
      .references(() => artists.id, { onDelete: "restrict" }),
    pricingScenarioId: uuid("pricing_scenario_id")
      .notNull()
      .references(() => productPricingScenarios.id, { onDelete: "restrict" }),
    productName: varchar("product_name", { length: 180 }).notNull(),
    artistName: varchar("artist_name", { length: 160 }).notNull(),
    sku: varchar("sku", { length: 80 }).notNull(),
    variationSnapshot: jsonb("variation_snapshot")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    financialPolicyCode: varchar("financial_policy_code", {
      length: 80,
    }).notNull(),
    financialPolicyVersion: integer("financial_policy_version").notNull(),
    financialCalculationVersion: varchar("financial_calculation_version", {
      length: 60,
    }).notNull(),
    quantity: integer("quantity").notNull(),
    unitPriceInCents: bigint("unit_price_in_cents", {
      mode: "number",
    }).notNull(),
    subtotalInCents: bigint("subtotal_in_cents", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("order_items_order_variation_unique").on(
      table.orderId,
      table.variationId,
    ),
    check(
      "order_items_snapshot_not_blank",
      sql`char_length(btrim(${table.productName})) > 0 AND char_length(btrim(${table.artistName})) > 0 AND char_length(btrim(${table.sku})) > 0 AND char_length(btrim(${table.financialPolicyCode})) > 0 AND char_length(btrim(${table.financialCalculationVersion})) > 0`,
    ),
    check(
      "order_items_variation_snapshot_object",
      sql`jsonb_typeof(${table.variationSnapshot}) = 'object'`,
    ),
    check(
      "order_items_amounts_match",
      sql`${table.quantity} > 0 AND ${table.unitPriceInCents} > 0 AND ${table.subtotalInCents} = ${table.unitPriceInCents} * ${table.quantity}`,
    ),
    index("order_items_order_idx").on(table.orderId),
    index("order_items_product_idx").on(table.productId),
  ],
);

export const stockReservations = pgTable(
  "stock_reservations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "restrict" }),
    variationId: uuid("variation_id")
      .notNull()
      .references(() => productVariations.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
    status: stockReservationStatus("status").default("active").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("stock_reservations_order_item_unique").on(table.orderItemId),
    check("stock_reservations_quantity_positive", sql`${table.quantity} > 0`),
    check(
      "stock_reservations_resolution_consistent",
      sql`(${table.status} = 'active' AND ${table.resolvedAt} IS NULL) OR (${table.status} <> 'active' AND ${table.resolvedAt} IS NOT NULL)`,
    ),
    check(
      "stock_reservations_expiry_after_creation",
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    index("stock_reservations_order_status_idx").on(
      table.orderId,
      table.status,
    ),
    index("stock_reservations_expiry_idx").on(table.status, table.expiresAt),
  ],
);

export const orderStatusHistory = pgTable(
  "order_status_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    previousStatus: orderStatus("previous_status"),
    nextStatus: orderStatus("next_status").notNull(),
    source: varchar("source", { length: 30 }).default("system").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "order_status_history_source_allowed",
      sql`${table.source} IN ('system', 'customer', 'admin', 'payment_provider')`,
    ),
    index("order_status_history_order_created_idx").on(
      table.orderId,
      table.createdAt,
    ),
  ],
);

export const orderIdempotencyKeys = pgTable(
  "order_idempotency_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerUserId: uuid("customer_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    operation: orderIdempotencyOperation("operation").notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    requestSha256: varchar("request_sha256", { length: 64 }).notNull(),
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("order_idempotency_keys_scope_unique").on(
      table.customerUserId,
      table.operation,
      table.idempotencyKey,
    ),
    check(
      "order_idempotency_keys_sha256_format",
      sql`${table.requestSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    index("order_idempotency_keys_order_idx").on(table.orderId),
  ],
);
