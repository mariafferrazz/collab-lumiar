CREATE TABLE "tiktok_shop_listing_drafts" (
  "connection_id" uuid NOT NULL REFERENCES "sales_channel_connections" ("id") ON DELETE RESTRICT,
  "product_id" uuid NOT NULL REFERENCES "products" ("id") ON DELETE RESTRICT,
  "external_category_id" varchar(160) NOT NULL,
  "settings" jsonb NOT NULL,
  "revision" integer NOT NULL DEFAULT 1,
  "submission_key" uuid,
  "submission_phase" varchar(16),
  "submission_started_at" timestamptz,
  "submitted_product_id" varchar(160),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "tiktok_listing_drafts_pkey" PRIMARY KEY ("connection_id", "product_id"),
  CONSTRAINT "tiktok_listing_drafts_category" CHECK ("external_category_id" ~ '^[0-9]+$'),
  CONSTRAINT "tiktok_listing_drafts_settings" CHECK (jsonb_typeof("settings") = 'object'),
  CONSTRAINT "tiktok_listing_drafts_revision" CHECK ("revision" > 0),
  CONSTRAINT "tiktok_listing_drafts_submission" CHECK (
    num_nonnulls("submission_key", "submission_phase", "submission_started_at") IN (0, 3)
    AND ("submission_phase" IS NULL OR "submission_phase" IN ('preparing', 'submitted'))
    AND ("submitted_product_id" IS NULL OR ("submission_phase" IS NOT NULL AND "submission_phase" = 'submitted'))
  )
);

CREATE INDEX "tiktok_listing_drafts_product_idx" ON "tiktok_shop_listing_drafts" ("product_id");
