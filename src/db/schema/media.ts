import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  integer,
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
  artistImageRole,
  mediaAssetStatus,
  mediaVariantKind,
} from "@/db/schema/enums";

export const productImages = pgTable(
  "product_images",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    filePath: text("file_path").notNull(),
    altText: varchar("alt_text", { length: 300 }).notNull(),
    displayOrder: integer("display_order").default(0).notNull(),
    isPrimary: boolean("is_primary").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("product_images_product_order_unique").on(
      table.productId,
      table.displayOrder,
    ),
    check(
      "product_images_file_path_not_blank",
      sql`char_length(btrim(${table.filePath})) > 0`,
    ),
    check(
      "product_images_alt_text_not_blank",
      sql`char_length(btrim(${table.altText})) > 0`,
    ),
    check(
      "product_images_display_order_nonnegative",
      sql`${table.displayOrder} >= 0`,
    ),
    uniqueIndex("product_images_primary_product_unique")
      .on(table.productId)
      .where(sql`${table.isPrimary} = true`),
  ],
);

export const mediaAssets = pgTable(
  "media_assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "restrict",
    }),
    artistId: uuid("artist_id").references(() => artists.id, {
      onDelete: "restrict",
    }),
    status: mediaAssetStatus("status").default("pending").notNull(),
    originalObjectKey: text("original_object_key").notNull(),
    originalContentType: varchar("original_content_type", {
      length: 40,
    }).notNull(),
    originalSizeBytes: integer("original_size_bytes").notNull(),
    originalWidth: integer("original_width").notNull(),
    originalHeight: integer("original_height").notNull(),
    originalSha256: char("original_sha256", { length: 64 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 100 }).notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    failureCode: varchar("failure_code", { length: 80 }),
    retentionUntil: timestamp("retention_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "media_assets_exactly_one_owner",
      sql`(${table.productId} IS NULL) <> (${table.artistId} IS NULL)`,
    ),
    check(
      "media_assets_original_content_type",
      sql`${table.originalContentType} IN ('image/jpeg', 'image/png', 'image/webp')`,
    ),
    check(
      "media_assets_original_dimensions_positive",
      sql`${table.originalSizeBytes} > 0 AND ${table.originalWidth} > 0 AND ${table.originalHeight} > 0`,
    ),
    check(
      "media_assets_original_sha256_format",
      sql`${table.originalSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "media_assets_object_key_not_blank",
      sql`char_length(btrim(${table.originalObjectKey})) > 0`,
    ),
    unique("media_assets_actor_idempotency_unique").on(
      table.createdByUserId,
      table.idempotencyKey,
    ),
    unique("media_assets_original_object_key_unique").on(
      table.originalObjectKey,
    ),
    index("media_assets_product_status_idx").on(table.productId, table.status),
    index("media_assets_artist_status_idx").on(table.artistId, table.status),
  ],
);

export const mediaVariants = pgTable(
  "media_variants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mediaAssetId: uuid("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    kind: mediaVariantKind("kind").notNull(),
    objectKey: text("object_key").notNull(),
    contentType: varchar("content_type", { length: 40 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    sha256: char("sha256", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("media_variants_asset_kind_unique").on(
      table.mediaAssetId,
      table.kind,
    ),
    unique("media_variants_object_key_unique").on(table.objectKey),
    check(
      "media_variants_content_type",
      sql`${table.contentType} IN ('image/webp')`,
    ),
    check(
      "media_variants_dimensions_positive",
      sql`${table.sizeBytes} > 0 AND ${table.width} > 0 AND ${table.height} > 0`,
    ),
    check(
      "media_variants_sha256_format",
      sql`${table.sha256} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const productMediaLinks = pgTable(
  "product_media_links",
  {
    productImageId: uuid("product_image_id")
      .primaryKey()
      .references(() => productImages.id, { onDelete: "cascade" }),
    mediaAssetId: uuid("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("product_media_links_asset_unique").on(table.mediaAssetId),
  ],
);

export const artistImages = pgTable(
  "artist_images",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    artistId: uuid("artist_id")
      .notNull()
      .references(() => artists.id, { onDelete: "restrict" }),
    mediaAssetId: uuid("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "restrict" }),
    role: artistImageRole("role").notNull(),
    altText: varchar("alt_text", { length: 300 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("artist_images_artist_role_unique").on(table.artistId, table.role),
    unique("artist_images_asset_unique").on(table.mediaAssetId),
    check(
      "artist_images_alt_text_not_blank",
      sql`char_length(btrim(${table.altText})) > 0`,
    ),
  ],
);
