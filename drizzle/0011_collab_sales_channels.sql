CREATE TABLE "sales_channels" (
  "code" varchar(32) PRIMARY KEY,
  "name" varchar(80) NOT NULL,
  CONSTRAINT "sales_channels_code_format" CHECK ("code" ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT "sales_channels_name_non_blank" CHECK (btrim("name") <> '')
);

INSERT INTO "sales_channels" ("code", "name")
VALUES ('site', 'Site COLLAB'), ('tiktok_shop', 'TikTok Shop');

CREATE TABLE "sales_channel_connections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "channel_code" varchar(32) NOT NULL REFERENCES "sales_channels" ("code") ON DELETE RESTRICT,
  "environment" varchar(16) NOT NULL,
  "external_shop_id" varchar(160) NOT NULL,
  "status" varchar(16) DEFAULT 'disabled' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "sales_channel_connections_external_channel" CHECK ("channel_code" <> 'site'),
  CONSTRAINT "sales_channel_connections_environment_allowed" CHECK ("environment" IN ('sandbox', 'production')),
  CONSTRAINT "sales_channel_connections_status_allowed" CHECK ("status" IN ('disabled', 'active', 'revoked')),
  CONSTRAINT "sales_channel_connections_shop_id_format" CHECK ("external_shop_id" ~ '^[^[:space:]]+$'),
  CONSTRAINT "sales_channel_connections_shop_unique" UNIQUE ("channel_code", "environment", "external_shop_id")
);

CREATE TABLE "sales_channel_products" (
  "connection_id" uuid NOT NULL REFERENCES "sales_channel_connections" ("id") ON DELETE RESTRICT,
  "product_id" uuid NOT NULL REFERENCES "products" ("id") ON DELETE RESTRICT,
  "external_product_id" varchar(160) NOT NULL,
  "last_synced_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "sales_channel_products_pkey" PRIMARY KEY ("connection_id", "product_id"),
  CONSTRAINT "sales_channel_products_external_id_format" CHECK ("external_product_id" ~ '^[^[:space:]]+$'),
  CONSTRAINT "sales_channel_products_external_id_unique" UNIQUE ("connection_id", "external_product_id")
);

CREATE INDEX "sales_channel_products_product_idx" ON "sales_channel_products" ("product_id");

ALTER TABLE "product_variations"
  ADD CONSTRAINT "product_variations_product_id_id_unique" UNIQUE ("product_id", "id");

CREATE TABLE "sales_channel_skus" (
  "connection_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "variation_id" uuid NOT NULL,
  "external_sku_id" varchar(160) NOT NULL,
  "last_synced_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "sales_channel_skus_pkey" PRIMARY KEY ("connection_id", "variation_id"),
  CONSTRAINT "sales_channel_skus_product_mapping_fk"
    FOREIGN KEY ("connection_id", "product_id")
    REFERENCES "sales_channel_products" ("connection_id", "product_id") ON DELETE RESTRICT,
  CONSTRAINT "sales_channel_skus_product_variation_fk"
    FOREIGN KEY ("product_id", "variation_id")
    REFERENCES "product_variations" ("product_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "sales_channel_skus_external_id_format" CHECK ("external_sku_id" ~ '^[^[:space:]]+$'),
  CONSTRAINT "sales_channel_skus_external_id_unique" UNIQUE ("connection_id", "external_sku_id")
);

CREATE INDEX "sales_channel_skus_product_mapping_idx" ON "sales_channel_skus" ("connection_id", "product_id");
CREATE INDEX "sales_channel_skus_product_variation_idx" ON "sales_channel_skus" ("product_id", "variation_id");

CREATE TABLE "sales_channel_orders" (
  "connection_id" uuid NOT NULL REFERENCES "sales_channel_connections" ("id") ON DELETE RESTRICT,
  "external_order_id" varchar(160) NOT NULL,
  "order_id" uuid REFERENCES "orders" ("id") ON DELETE RESTRICT,
  "remote_updated_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "sales_channel_orders_pkey" PRIMARY KEY ("connection_id", "external_order_id"),
  CONSTRAINT "sales_channel_orders_external_id_format" CHECK ("external_order_id" ~ '^[^[:space:]]+$'),
  CONSTRAINT "sales_channel_orders_order_id_unique" UNIQUE ("order_id")
);

CREATE TABLE "sales_channel_sync_state" (
  "connection_id" uuid NOT NULL REFERENCES "sales_channel_connections" ("id") ON DELETE RESTRICT,
  "resource" varchar(24) NOT NULL,
  "cursor" varchar(2048),
  "watermark_at" timestamptz,
  "last_succeeded_at" timestamptz,
  "last_error_code" varchar(80),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "sales_channel_sync_state_pkey" PRIMARY KEY ("connection_id", "resource"),
  CONSTRAINT "sales_channel_sync_state_resource_allowed" CHECK ("resource" IN ('catalog', 'inventory', 'orders')),
  CONSTRAINT "sales_channel_sync_state_cursor_non_blank" CHECK (btrim("cursor") <> ''),
  CONSTRAINT "sales_channel_sync_state_error_code_format" CHECK ("last_error_code" ~ '^[A-Za-z0-9_.:-]+$')
);

CREATE TRIGGER "sales_channel_connections_set_updated_at"
  BEFORE UPDATE ON "sales_channel_connections"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();

CREATE TRIGGER "sales_channel_products_set_updated_at"
  BEFORE UPDATE ON "sales_channel_products"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();

CREATE TRIGGER "sales_channel_skus_set_updated_at"
  BEFORE UPDATE ON "sales_channel_skus"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();

CREATE TRIGGER "sales_channel_orders_set_updated_at"
  BEFORE UPDATE ON "sales_channel_orders"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();

CREATE TRIGGER "sales_channel_sync_state_set_updated_at"
  BEFORE UPDATE ON "sales_channel_sync_state"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
