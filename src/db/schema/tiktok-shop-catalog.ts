import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { products } from "@/db/schema/catalog";
import { salesChannelConnections } from "@/db/schema/sales-channels";

export type TikTokAttributeSelections = Record<string, string[]>;

export interface TikTokListingSettings {
  warehouseId: string;
  productAttributes: TikTokAttributeSelections;
  variations: {
    variationId: string;
    priceInCents: number | null;
    attributes: TikTokAttributeSelections;
  }[];
}

export const tiktokShopListingDrafts = pgTable(
  "tiktok_shop_listing_drafts",
  {
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => salesChannelConnections.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    externalCategoryId: varchar("external_category_id", {
      length: 160,
    }).notNull(),
    settings: jsonb("settings").$type<TikTokListingSettings>().notNull(),
    revision: integer("revision").default(1).notNull(),
    submissionKey: uuid("submission_key"),
    submissionPhase: varchar("submission_phase", {
      length: 16,
      enum: ["preparing", "submitted"],
    }),
    submissionStartedAt: timestamp("submission_started_at", {
      withTimezone: true,
    }),
    submittedProductId: varchar("submitted_product_id", { length: 160 }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "tiktok_listing_drafts_pkey",
      columns: [table.connectionId, table.productId],
    }),
    check(
      "tiktok_listing_drafts_category",
      sql`${table.externalCategoryId} ~ '^[0-9]+$'`,
    ),
    check(
      "tiktok_listing_drafts_settings",
      sql`jsonb_typeof(${table.settings}) = 'object'`,
    ),
    check("tiktok_listing_drafts_revision", sql`${table.revision} > 0`),
    check(
      "tiktok_listing_drafts_submission",
      sql`
      num_nonnulls(${table.submissionKey}, ${table.submissionPhase}, ${table.submissionStartedAt}) IN (0, 3)
      AND (${table.submissionPhase} IS NULL OR ${table.submissionPhase} IN ('preparing', 'submitted'))
      AND (${table.submittedProductId} IS NULL OR (${table.submissionPhase} IS NOT NULL AND ${table.submissionPhase} = 'submitted'))
    `,
    ),
    index("tiktok_listing_drafts_product_idx").on(table.productId),
  ],
);
