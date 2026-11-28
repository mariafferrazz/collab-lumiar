import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { artists } from "@/db/schema/artists";
import { user } from "@/db/schema/auth";
import { products } from "@/db/schema/catalog";
import {
  fiscalConfigurationStatus,
  fiscalDocumentEventKind,
  fiscalDocumentEventSource,
  fiscalDocumentStatus,
  fiscalDocumentType,
  fiscalIssuerEnvironment,
} from "@/db/schema/enums";
import { orderItems, orders } from "@/db/schema/orders";
import { paymentAttempts } from "@/db/schema/payments";

export const fiscalSettings = pgTable(
  "fiscal_settings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scope: varchar("scope", { length: 20 }).default("primary").notNull(),
    legalName: varchar("legal_name", { length: 200 }),
    tradeName: varchar("trade_name", { length: 200 }),
    cnpj: varchar("cnpj", { length: 14 }),
    stateRegistration: varchar("state_registration", { length: 40 }),
    municipalRegistration: varchar("municipal_registration", { length: 40 }),
    postalCode: varchar("postal_code", { length: 8 }),
    street: varchar("street", { length: 200 }),
    number: varchar("number", { length: 30 }),
    complement: varchar("complement", { length: 120 }),
    neighborhood: varchar("neighborhood", { length: 120 }),
    city: varchar("city", { length: 120 }),
    stateCode: varchar("state_code", { length: 2 }),
    countryCode: varchar("country_code", { length: 2 }).default("BR").notNull(),
    taxRegimeCode: varchar("tax_regime_code", { length: 40 }),
    taxRegimeDescription: varchar("tax_regime_description", { length: 200 }),
    defaultOperationNature: varchar("default_operation_nature", {
      length: 200,
    }),
    issuerProvider: varchar("issuer_provider", { length: 80 }),
    issuerEnvironment: fiscalIssuerEnvironment("issuer_environment")
      .default("disabled")
      .notNull(),
    status: fiscalConfigurationStatus("status").default("incomplete").notNull(),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("fiscal_settings_scope_unique").on(table.scope),
    check("fiscal_settings_single_scope", sql`${table.scope} = 'primary'`),
    check(
      "fiscal_settings_cnpj_format",
      sql`${table.cnpj} IS NULL OR ${table.cnpj} ~ '^[0-9]{14}$'`,
    ),
    check(
      "fiscal_settings_address_format",
      sql`(${table.postalCode} IS NULL OR ${table.postalCode} ~ '^[0-9]{8}$') AND (${table.stateCode} IS NULL OR ${table.stateCode} ~ '^[A-Z]{2}$') AND ${table.countryCode} = 'BR'`,
    ),
    check(
      "fiscal_settings_validated_complete",
      sql`${table.status} <> 'validated' OR (${table.legalName} IS NOT NULL AND char_length(btrim(${table.legalName})) > 0 AND ${table.cnpj} IS NOT NULL AND ${table.postalCode} IS NOT NULL AND ${table.street} IS NOT NULL AND char_length(btrim(${table.street})) > 0 AND ${table.number} IS NOT NULL AND char_length(btrim(${table.number})) > 0 AND ${table.neighborhood} IS NOT NULL AND char_length(btrim(${table.neighborhood})) > 0 AND ${table.city} IS NOT NULL AND char_length(btrim(${table.city})) > 0 AND ${table.stateCode} IS NOT NULL AND ${table.taxRegimeCode} IS NOT NULL AND char_length(btrim(${table.taxRegimeCode})) > 0 AND ${table.taxRegimeDescription} IS NOT NULL AND char_length(btrim(${table.taxRegimeDescription})) > 0 AND ${table.defaultOperationNature} IS NOT NULL AND char_length(btrim(${table.defaultOperationNature})) > 0 AND ${table.issuerProvider} IS NOT NULL AND char_length(btrim(${table.issuerProvider})) > 0 AND ${table.issuerEnvironment} IN ('homologation', 'production'))`,
    ),
    index("fiscal_settings_status_idx").on(table.status),
  ],
);

export const productFiscalProfiles = pgTable(
  "product_fiscal_profiles",
  {
    productId: uuid("product_id")
      .primaryKey()
      .references(() => products.id, { onDelete: "restrict" }),
    status: fiscalConfigurationStatus("status").default("incomplete").notNull(),
    ncm: varchar("ncm", { length: 8 }),
    cest: varchar("cest", { length: 7 }),
    originCode: varchar("origin_code", { length: 2 }),
    defaultCfop: varchar("default_cfop", { length: 4 }),
    commercialUnit: varchar("commercial_unit", { length: 10 }),
    additionalInformation: text("additional_information"),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "product_fiscal_profiles_codes_format",
      sql`(${table.ncm} IS NULL OR ${table.ncm} ~ '^[0-9]{8}$') AND (${table.cest} IS NULL OR ${table.cest} ~ '^[0-9]{7}$') AND (${table.originCode} IS NULL OR ${table.originCode} ~ '^[A-Za-z0-9]{1,2}$') AND (${table.defaultCfop} IS NULL OR ${table.defaultCfop} ~ '^[0-9]{4}$') AND (${table.commercialUnit} IS NULL OR ${table.commercialUnit} ~ '^[A-Z0-9]{1,10}$')`,
    ),
    check(
      "product_fiscal_profiles_validated_complete",
      sql`${table.status} <> 'validated' OR (${table.ncm} IS NOT NULL AND ${table.originCode} IS NOT NULL AND ${table.defaultCfop} IS NOT NULL AND ${table.commercialUnit} IS NOT NULL)`,
    ),
    index("product_fiscal_profiles_status_idx").on(
      table.status,
      table.updatedAt,
    ),
  ],
);

export const fiscalDocuments = pgTable(
  "fiscal_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    fiscalSettingId: uuid("fiscal_setting_id")
      .notNull()
      .references(() => fiscalSettings.id, { onDelete: "restrict" }),
    paymentAttemptId: uuid("payment_attempt_id").references(
      () => paymentAttempts.id,
      { onDelete: "restrict" },
    ),
    documentType: fiscalDocumentType("document_type").notNull(),
    status: fiscalDocumentStatus("status").default("draft").notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    issuerProvider: varchar("issuer_provider", { length: 80 }),
    issuerExternalId: varchar("issuer_external_id", { length: 160 }),
    documentNumber: varchar("document_number", { length: 80 }),
    series: varchar("series", { length: 40 }),
    accessKey: varchar("access_key", { length: 80 }),
    authorizationProtocol: varchar("authorization_protocol", { length: 160 }),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    xmlStorageKey: varchar("xml_storage_key", { length: 500 }),
    auxiliaryStorageKey: varchar("auxiliary_storage_key", { length: 500 }),
    cancellationReason: text("cancellation_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("fiscal_documents_idempotency_unique").on(table.idempotencyKey),
    check(
      "fiscal_documents_identifiers_not_blank",
      sql`(${table.issuerProvider} IS NULL OR char_length(btrim(${table.issuerProvider})) > 0) AND (${table.issuerExternalId} IS NULL OR char_length(btrim(${table.issuerExternalId})) > 0) AND (${table.documentNumber} IS NULL OR char_length(btrim(${table.documentNumber})) > 0) AND (${table.series} IS NULL OR char_length(btrim(${table.series})) > 0) AND (${table.accessKey} IS NULL OR char_length(btrim(${table.accessKey})) > 0) AND (${table.authorizationProtocol} IS NULL OR char_length(btrim(${table.authorizationProtocol})) > 0)`,
    ),
    check(
      "fiscal_documents_authorization_complete",
      sql`${table.status} NOT IN ('authorized', 'cancellation_pending', 'cancelled') OR (${table.issuerProvider} IS NOT NULL AND ${table.issuerExternalId} IS NOT NULL AND ${table.authorizationProtocol} IS NOT NULL AND ${table.issuedAt} IS NOT NULL)`,
    ),
    check(
      "fiscal_documents_cancellation_consistent",
      sql`(${table.status} = 'cancelled' AND ${table.cancelledAt} IS NOT NULL AND ${table.cancellationReason} IS NOT NULL AND char_length(btrim(${table.cancellationReason})) > 0) OR (${table.status} <> 'cancelled' AND ${table.cancelledAt} IS NULL)`,
    ),
    check(
      "fiscal_documents_private_file_keys",
      sql`(${table.xmlStorageKey} IS NULL OR (${table.xmlStorageKey} ~ '^private/fiscal/' AND position('..' in ${table.xmlStorageKey}) = 0)) AND (${table.auxiliaryStorageKey} IS NULL OR (${table.auxiliaryStorageKey} ~ '^private/fiscal/' AND position('..' in ${table.auxiliaryStorageKey}) = 0))`,
    ),
    uniqueIndex("fiscal_documents_active_order_type_unique")
      .on(table.orderId, table.documentType)
      .where(sql`${table.status} NOT IN ('rejected', 'cancelled', 'error')`),
    uniqueIndex("fiscal_documents_access_key_unique")
      .on(table.accessKey)
      .where(sql`${table.accessKey} IS NOT NULL`),
    uniqueIndex("fiscal_documents_issuer_external_unique")
      .on(table.issuerProvider, table.issuerExternalId)
      .where(
        sql`${table.issuerProvider} IS NOT NULL AND ${table.issuerExternalId} IS NOT NULL`,
      ),
    index("fiscal_documents_status_created_idx").on(
      table.status,
      table.createdAt,
    ),
    index("fiscal_documents_order_created_idx").on(
      table.orderId,
      table.createdAt,
    ),
  ],
);

export const fiscalDocumentItems = pgTable(
  "fiscal_document_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fiscalDocumentId: uuid("fiscal_document_id")
      .notNull()
      .references(() => fiscalDocuments.id, { onDelete: "restrict" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    artistId: uuid("artist_id")
      .notNull()
      .references(() => artists.id, { onDelete: "restrict" }),
    productName: varchar("product_name", { length: 180 }).notNull(),
    artistName: varchar("artist_name", { length: 160 }).notNull(),
    sku: varchar("sku", { length: 80 }).notNull(),
    quantity: integer("quantity").notNull(),
    unitAmountInCents: bigint("unit_amount_in_cents", {
      mode: "number",
    }).notNull(),
    totalAmountInCents: bigint("total_amount_in_cents", {
      mode: "number",
    }).notNull(),
    artistCostInCents: bigint("artist_cost_in_cents", {
      mode: "number",
    }).notNull(),
    ncm: varchar("ncm", { length: 8 }),
    cest: varchar("cest", { length: 7 }),
    originCode: varchar("origin_code", { length: 2 }),
    cfop: varchar("cfop", { length: 4 }),
    commercialUnit: varchar("commercial_unit", { length: 10 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("fiscal_document_items_document_order_item_unique").on(
      table.fiscalDocumentId,
      table.orderItemId,
    ),
    check(
      "fiscal_document_items_snapshot_not_blank",
      sql`char_length(btrim(${table.productName})) > 0 AND char_length(btrim(${table.artistName})) > 0 AND char_length(btrim(${table.sku})) > 0`,
    ),
    check(
      "fiscal_document_items_amounts_match",
      sql`${table.quantity} > 0 AND ${table.unitAmountInCents} > 0 AND ${table.totalAmountInCents} = ${table.unitAmountInCents} * ${table.quantity} AND ${table.artistCostInCents} > 0`,
    ),
    check(
      "fiscal_document_items_codes_format",
      sql`(${table.ncm} IS NULL OR ${table.ncm} ~ '^[0-9]{8}$') AND (${table.cest} IS NULL OR ${table.cest} ~ '^[0-9]{7}$') AND (${table.originCode} IS NULL OR ${table.originCode} ~ '^[A-Za-z0-9]{1,2}$') AND (${table.cfop} IS NULL OR ${table.cfop} ~ '^[0-9]{4}$') AND (${table.commercialUnit} IS NULL OR ${table.commercialUnit} ~ '^[A-Z0-9]{1,10}$')`,
    ),
    index("fiscal_document_items_product_idx").on(table.productId),
    index("fiscal_document_items_artist_idx").on(table.artistId),
  ],
);

export const fiscalDocumentEvents = pgTable(
  "fiscal_document_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fiscalDocumentId: uuid("fiscal_document_id")
      .notNull()
      .references(() => fiscalDocuments.id, { onDelete: "restrict" }),
    kind: fiscalDocumentEventKind("kind").notNull(),
    source: fiscalDocumentEventSource("source").notNull(),
    previousStatus: fiscalDocumentStatus("previous_status"),
    nextStatus: fiscalDocumentStatus("next_status"),
    actorUserId: uuid("actor_user_id").references(() => user.id, {
      onDelete: "restrict",
    }),
    issuerEventId: varchar("issuer_event_id", { length: 160 }),
    idempotencyKey: varchar("idempotency_key", { length: 200 }).notNull(),
    payloadSha256: varchar("payload_sha256", { length: 64 }).notNull(),
    details: jsonb("details")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("fiscal_document_events_idempotency_unique").on(
      table.idempotencyKey,
    ),
    check(
      "fiscal_document_events_values_valid",
      sql`${table.payloadSha256} ~ '^[a-f0-9]{64}$' AND char_length(btrim(${table.idempotencyKey})) > 0 AND jsonb_typeof(${table.details}) = 'object'`,
    ),
    check(
      "fiscal_document_events_source_valid",
      sql`(${table.source} = 'admin' AND ${table.actorUserId} IS NOT NULL AND ${table.issuerEventId} IS NULL) OR (${table.source} = 'issuer' AND ${table.actorUserId} IS NULL AND ${table.issuerEventId} IS NOT NULL AND char_length(btrim(${table.issuerEventId})) > 0)`,
    ),
    check(
      "fiscal_document_events_status_consistent",
      sql`(${table.kind} = 'draft_created' AND ${table.previousStatus} IS NULL AND ${table.nextStatus} = 'draft') OR (${table.kind} <> 'draft_created' AND ${table.nextStatus} IS NOT NULL)`,
    ),
    index("fiscal_document_events_document_created_idx").on(
      table.fiscalDocumentId,
      table.createdAt,
    ),
  ],
);
