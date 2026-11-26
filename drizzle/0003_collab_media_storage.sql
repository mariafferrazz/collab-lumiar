CREATE TYPE "media_asset_status" AS ENUM ('pending', 'ready', 'failed', 'delete_pending', 'orphaned');
CREATE TYPE "media_variant_kind" AS ENUM ('admin_thumbnail', 'card', 'gallery', 'large', 'artist_profile', 'presentation');
CREATE TYPE "artist_image_role" AS ENUM ('profile', 'presentation');
--> statement-breakpoint

CREATE TABLE "media_assets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid,
  "artist_id" uuid,
  "status" "media_asset_status" DEFAULT 'pending' NOT NULL,
  "original_object_key" text NOT NULL,
  "original_content_type" varchar(40) NOT NULL,
  "original_size_bytes" integer NOT NULL,
  "original_width" integer NOT NULL,
  "original_height" integer NOT NULL,
  "original_sha256" char(64) NOT NULL,
  "idempotency_key" varchar(100) NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "failure_code" varchar(80),
  "retention_until" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "media_assets_product_id_products_id_fk"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT,
  CONSTRAINT "media_assets_artist_id_artists_id_fk"
    FOREIGN KEY ("artist_id") REFERENCES "artists"("id") ON DELETE RESTRICT,
  CONSTRAINT "media_assets_created_by_user_id_user_id_fk"
    FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "media_assets_exactly_one_owner" CHECK (("product_id" IS NULL) <> ("artist_id" IS NULL)),
  CONSTRAINT "media_assets_original_content_type" CHECK ("original_content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT "media_assets_original_dimensions_positive" CHECK ("original_size_bytes" > 0 AND "original_width" > 0 AND "original_height" > 0),
  CONSTRAINT "media_assets_original_sha256_format" CHECK ("original_sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "media_assets_object_key_not_blank" CHECK (char_length(btrim("original_object_key")) > 0),
  CONSTRAINT "media_assets_actor_idempotency_unique" UNIQUE ("created_by_user_id", "idempotency_key"),
  CONSTRAINT "media_assets_original_object_key_unique" UNIQUE ("original_object_key")
);
--> statement-breakpoint

CREATE TABLE "media_variants" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "media_asset_id" uuid NOT NULL,
  "kind" "media_variant_kind" NOT NULL,
  "object_key" text NOT NULL,
  "content_type" varchar(40) NOT NULL,
  "size_bytes" integer NOT NULL,
  "width" integer NOT NULL,
  "height" integer NOT NULL,
  "sha256" char(64) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "media_variants_media_asset_id_media_assets_id_fk"
    FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE,
  CONSTRAINT "media_variants_asset_kind_unique" UNIQUE ("media_asset_id", "kind"),
  CONSTRAINT "media_variants_object_key_unique" UNIQUE ("object_key"),
  CONSTRAINT "media_variants_content_type" CHECK ("content_type" = 'image/webp'),
  CONSTRAINT "media_variants_dimensions_positive" CHECK ("size_bytes" > 0 AND "width" > 0 AND "height" > 0),
  CONSTRAINT "media_variants_sha256_format" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint

CREATE TABLE "product_media_links" (
  "product_image_id" uuid PRIMARY KEY NOT NULL,
  "media_asset_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "product_media_links_product_image_id_product_images_id_fk"
    FOREIGN KEY ("product_image_id") REFERENCES "product_images"("id") ON DELETE CASCADE,
  CONSTRAINT "product_media_links_media_asset_id_media_assets_id_fk"
    FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT,
  CONSTRAINT "product_media_links_asset_unique" UNIQUE ("media_asset_id")
);
--> statement-breakpoint

CREATE TABLE "artist_images" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "artist_id" uuid NOT NULL,
  "media_asset_id" uuid NOT NULL,
  "role" "artist_image_role" NOT NULL,
  "alt_text" varchar(300) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "artist_images_artist_id_artists_id_fk"
    FOREIGN KEY ("artist_id") REFERENCES "artists"("id") ON DELETE RESTRICT,
  CONSTRAINT "artist_images_media_asset_id_media_assets_id_fk"
    FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT,
  CONSTRAINT "artist_images_artist_role_unique" UNIQUE ("artist_id", "role"),
  CONSTRAINT "artist_images_asset_unique" UNIQUE ("media_asset_id"),
  CONSTRAINT "artist_images_alt_text_not_blank" CHECK (char_length(btrim("alt_text")) > 0)
);
--> statement-breakpoint

CREATE INDEX "media_assets_product_status_idx" ON "media_assets" ("product_id", "status");
CREATE INDEX "media_assets_artist_status_idx" ON "media_assets" ("artist_id", "status");
CREATE INDEX "media_variants_asset_idx" ON "media_variants" ("media_asset_id");
--> statement-breakpoint

CREATE FUNCTION "collab_assert_product_media_publishable"(target_product_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF target_product_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM "products"
    WHERE "id" = target_product_id AND "publication_status" = 'published'
  ) THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM "product_images" image
    JOIN "product_media_links" link ON link."product_image_id" = image."id"
    JOIN "media_assets" asset ON asset."id" = link."media_asset_id"
    WHERE image."product_id" = target_product_id
      AND image."is_primary" = true
      AND asset."product_id" = target_product_id
      AND asset."status" = 'ready'
      AND EXISTS (
        SELECT 1 FROM "media_variants" variant
        WHERE variant."media_asset_id" = asset."id"
          AND variant."kind" IN ('card', 'gallery', 'large')
        GROUP BY variant."media_asset_id"
        HAVING count(DISTINCT variant."kind") = 3
      )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'published product requires a ready primary media asset';
  END IF;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION "collab_validate_product_media_dependencies"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_product_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    target_product_id := COALESCE(NEW."id", OLD."id");
  ELSIF TG_TABLE_NAME = 'product_images' THEN
    target_product_id := COALESCE(NEW."product_id", OLD."product_id");
  ELSIF TG_TABLE_NAME = 'product_media_links' THEN
    SELECT image."product_id" INTO target_product_id
    FROM "product_images" image
    WHERE image."id" = COALESCE(NEW."product_image_id", OLD."product_image_id");
    IF TG_OP <> 'DELETE' AND EXISTS (
      SELECT 1
      FROM "media_assets" asset
      WHERE asset."id" = NEW."media_asset_id"
        AND asset."product_id" IS DISTINCT FROM target_product_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'product media ownership mismatch';
    END IF;
  ELSIF TG_TABLE_NAME = 'media_assets' THEN
    target_product_id := COALESCE(NEW."product_id", OLD."product_id");
  ELSE
    SELECT asset."product_id" INTO target_product_id
    FROM "media_assets" asset
    WHERE asset."id" = COALESCE(NEW."media_asset_id", OLD."media_asset_id");
  END IF;
  PERFORM "collab_assert_product_media_publishable"(target_product_id);
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION "collab_validate_artist_media_ownership"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP <> 'DELETE' AND EXISTS (
    SELECT 1
    FROM "media_assets" asset
    WHERE asset."id" = NEW."media_asset_id"
      AND asset."artist_id" IS DISTINCT FROM NEW."artist_id"
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'artist media ownership mismatch';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "media_assets_set_updated_at"
  BEFORE UPDATE ON "media_assets"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
CREATE TRIGGER "artist_images_set_updated_at"
  BEFORE UPDATE ON "artist_images"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
CREATE CONSTRAINT TRIGGER "products_validate_media"
  AFTER INSERT OR UPDATE ON "products"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_product_media_dependencies"();
CREATE CONSTRAINT TRIGGER "product_images_validate_media"
  AFTER INSERT OR UPDATE OR DELETE ON "product_images"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_product_media_dependencies"();
CREATE CONSTRAINT TRIGGER "product_media_links_validate_media"
  AFTER INSERT OR UPDATE OR DELETE ON "product_media_links"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_product_media_dependencies"();
CREATE CONSTRAINT TRIGGER "media_assets_validate_product"
  AFTER INSERT OR UPDATE OR DELETE ON "media_assets"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_product_media_dependencies"();
CREATE CONSTRAINT TRIGGER "media_variants_validate_product"
  AFTER INSERT OR UPDATE OR DELETE ON "media_variants"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_product_media_dependencies"();
CREATE CONSTRAINT TRIGGER "artist_images_validate_ownership"
  AFTER INSERT OR UPDATE ON "artist_images"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_artist_media_ownership"();
