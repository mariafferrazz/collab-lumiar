CREATE TYPE "order_status" AS ENUM (
  'initiated',
  'awaiting_payment',
  'paid',
  'cancelled',
  'expired',
  'preparing_shipment',
  'shipped',
  'delivered'
);
--> statement-breakpoint

CREATE TYPE "stock_reservation_status" AS ENUM (
  'active',
  'consumed',
  'released',
  'expired'
);
--> statement-breakpoint

CREATE TYPE "order_idempotency_operation" AS ENUM (
  'create_order',
  'cancel_order',
  'expire_order',
  'confirm_payment'
);
--> statement-breakpoint

CREATE TABLE "orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "customer_user_id" uuid NOT NULL,
  "address_id" uuid,
  "status" "order_status" DEFAULT 'initiated' NOT NULL,
  "recipient_name" varchar(160) NOT NULL,
  "postal_code" varchar(8) NOT NULL,
  "street" varchar(200) NOT NULL,
  "number" varchar(30) NOT NULL,
  "complement" varchar(120),
  "neighborhood" varchar(120) NOT NULL,
  "city" varchar(120) NOT NULL,
  "state_code" varchar(2) NOT NULL,
  "country_code" varchar(2) DEFAULT 'BR' NOT NULL,
  "merchandise_subtotal_in_cents" bigint NOT NULL,
  "shipping_amount_in_cents" bigint,
  "total_amount_in_cents" bigint,
  "reservation_expires_at" timestamp with time zone,
  "payment_provider" varchar(60),
  "payment_reference" varchar(160),
  "paid_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "orders_address_snapshot_complete" CHECK (
    char_length(btrim("recipient_name")) > 0
    AND char_length(btrim("street")) > 0
    AND char_length(btrim("number")) > 0
    AND char_length(btrim("neighborhood")) > 0
    AND char_length(btrim("city")) > 0
  ),
  CONSTRAINT "orders_address_snapshot_format" CHECK (
    "postal_code" ~ '^[0-9]{8}$'
    AND "state_code" ~ '^[A-Z]{2}$'
    AND "country_code" = 'BR'
  ),
  CONSTRAINT "orders_amounts_valid" CHECK (
    "merchandise_subtotal_in_cents" > 0
    AND ("shipping_amount_in_cents" IS NULL OR "shipping_amount_in_cents" >= 0)
    AND (
      "total_amount_in_cents" IS NULL
      OR (
        "shipping_amount_in_cents" IS NOT NULL
        AND "total_amount_in_cents" = "merchandise_subtotal_in_cents" + "shipping_amount_in_cents"
      )
    )
  ),
  CONSTRAINT "orders_reservation_required_while_waiting" CHECK (
    "status" <> 'awaiting_payment' OR "reservation_expires_at" IS NOT NULL
  ),
  CONSTRAINT "orders_payment_confirmation_complete" CHECK (
    "status" NOT IN ('paid', 'preparing_shipment', 'shipped', 'delivered')
    OR (
      "total_amount_in_cents" IS NOT NULL
      AND "payment_provider" IS NOT NULL
      AND char_length(btrim("payment_provider")) > 0
      AND "payment_reference" IS NOT NULL
      AND char_length(btrim("payment_reference")) > 0
      AND "paid_at" IS NOT NULL
    )
  ),
  CONSTRAINT "orders_customer_user_id_user_id_fk"
    FOREIGN KEY ("customer_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "orders_address_id_customer_addresses_id_fk"
    FOREIGN KEY ("address_id") REFERENCES "customer_addresses"("id") ON DELETE SET NULL
);
--> statement-breakpoint

CREATE TABLE "order_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "variation_id" uuid NOT NULL,
  "artist_id" uuid NOT NULL,
  "pricing_scenario_id" uuid NOT NULL,
  "product_name" varchar(180) NOT NULL,
  "artist_name" varchar(160) NOT NULL,
  "sku" varchar(80) NOT NULL,
  "variation_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "financial_policy_code" varchar(80) NOT NULL,
  "financial_policy_version" integer NOT NULL,
  "financial_calculation_version" varchar(60) NOT NULL,
  "quantity" integer NOT NULL,
  "unit_price_in_cents" bigint NOT NULL,
  "subtotal_in_cents" bigint NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "order_items_order_variation_unique" UNIQUE ("order_id", "variation_id"),
  CONSTRAINT "order_items_snapshot_not_blank" CHECK (
    char_length(btrim("product_name")) > 0
    AND char_length(btrim("artist_name")) > 0
    AND char_length(btrim("sku")) > 0
    AND char_length(btrim("financial_policy_code")) > 0
    AND char_length(btrim("financial_calculation_version")) > 0
  ),
  CONSTRAINT "order_items_variation_snapshot_object" CHECK (
    jsonb_typeof("variation_snapshot") = 'object'
  ),
  CONSTRAINT "order_items_amounts_match" CHECK (
    "quantity" > 0
    AND "unit_price_in_cents" > 0
    AND "subtotal_in_cents" = "unit_price_in_cents" * "quantity"
  ),
  CONSTRAINT "order_items_order_id_orders_id_fk"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT,
  CONSTRAINT "order_items_product_id_products_id_fk"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT,
  CONSTRAINT "order_items_variation_id_product_variations_id_fk"
    FOREIGN KEY ("variation_id") REFERENCES "product_variations"("id") ON DELETE RESTRICT,
  CONSTRAINT "order_items_artist_id_artists_id_fk"
    FOREIGN KEY ("artist_id") REFERENCES "artists"("id") ON DELETE RESTRICT,
  CONSTRAINT "order_items_pricing_scenario_id_product_pricing_scenarios_id_fk"
    FOREIGN KEY ("pricing_scenario_id") REFERENCES "product_pricing_scenarios"("id") ON DELETE RESTRICT
);
--> statement-breakpoint

CREATE TABLE "stock_reservations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "order_item_id" uuid NOT NULL,
  "variation_id" uuid NOT NULL,
  "quantity" integer NOT NULL,
  "status" "stock_reservation_status" DEFAULT 'active' NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "stock_reservations_order_item_unique" UNIQUE ("order_item_id"),
  CONSTRAINT "stock_reservations_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "stock_reservations_resolution_consistent" CHECK (
    ("status" = 'active' AND "resolved_at" IS NULL)
    OR ("status" <> 'active' AND "resolved_at" IS NOT NULL)
  ),
  CONSTRAINT "stock_reservations_expiry_after_creation" CHECK (
    "expires_at" > "created_at"
  ),
  CONSTRAINT "stock_reservations_order_id_orders_id_fk"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT,
  CONSTRAINT "stock_reservations_order_item_id_order_items_id_fk"
    FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT,
  CONSTRAINT "stock_reservations_variation_id_product_variations_id_fk"
    FOREIGN KEY ("variation_id") REFERENCES "product_variations"("id") ON DELETE RESTRICT
);
--> statement-breakpoint

CREATE TABLE "order_status_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "previous_status" "order_status",
  "next_status" "order_status" NOT NULL,
  "source" varchar(30) DEFAULT 'system' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "order_status_history_source_allowed" CHECK (
    "source" IN ('system', 'customer', 'admin', 'payment_provider')
  ),
  CONSTRAINT "order_status_history_order_id_orders_id_fk"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT
);
--> statement-breakpoint

CREATE TABLE "order_idempotency_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "customer_user_id" uuid NOT NULL,
  "operation" "order_idempotency_operation" NOT NULL,
  "idempotency_key" uuid NOT NULL,
  "request_sha256" varchar(64) NOT NULL,
  "order_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "order_idempotency_keys_scope_unique"
    UNIQUE ("customer_user_id", "operation", "idempotency_key"),
  CONSTRAINT "order_idempotency_keys_sha256_format" CHECK (
    "request_sha256" ~ '^[a-f0-9]{64}$'
  ),
  CONSTRAINT "order_idempotency_keys_customer_user_id_user_id_fk"
    FOREIGN KEY ("customer_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "order_idempotency_keys_order_id_orders_id_fk"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT
);
--> statement-breakpoint

CREATE INDEX "orders_customer_created_idx"
  ON "orders" ("customer_user_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "orders_status_created_idx"
  ON "orders" ("status", "created_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX "orders_payment_reference_unique"
  ON "orders" ("payment_provider", "payment_reference")
  WHERE "payment_reference" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "order_items_order_idx" ON "order_items" ("order_id");
--> statement-breakpoint
CREATE INDEX "order_items_product_idx" ON "order_items" ("product_id");
--> statement-breakpoint
CREATE INDEX "stock_reservations_order_status_idx"
  ON "stock_reservations" ("order_id", "status");
--> statement-breakpoint
CREATE INDEX "stock_reservations_expiry_idx"
  ON "stock_reservations" ("status", "expires_at");
--> statement-breakpoint
CREATE INDEX "order_status_history_order_created_idx"
  ON "order_status_history" ("order_id", "created_at");
--> statement-breakpoint
CREATE INDEX "order_idempotency_keys_order_idx"
  ON "order_idempotency_keys" ("order_id");
--> statement-breakpoint

CREATE FUNCTION "collab_validate_order_item_snapshot"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "product_variations" variation
    INNER JOIN "products" product ON product."id" = variation."product_id"
    INNER JOIN "artists" artist ON artist."id" = product."artist_id"
    INNER JOIN "product_financial_costs" cost ON (
      (variation."specific_price_in_cents" IS NOT NULL AND cost."variation_id" = variation."id")
      OR (variation."specific_price_in_cents" IS NULL AND cost."product_id" = product."id")
    )
    INNER JOIN "product_pricing_scenarios" scenario ON scenario."cost_id" = cost."id"
    INNER JOIN "financial_pricing_policies" policy ON policy."id" = cost."policy_id"
    WHERE product."id" = NEW."product_id"
      AND variation."id" = NEW."variation_id"
      AND artist."id" = NEW."artist_id"
      AND scenario."id" = NEW."pricing_scenario_id"
      AND product."publication_status" = 'published'
      AND artist."is_active" = true
      AND variation."is_active" = true
      AND scenario."status" = 'validated'
      AND scenario."is_default" = true
      AND scenario."final_merchandise_price_in_cents" = NEW."unit_price_in_cents"
      AND coalesce(variation."specific_price_in_cents", product."price_in_cents") = NEW."unit_price_in_cents"
      AND product."name" = NEW."product_name"
      AND artist."artistic_name" = NEW."artist_name"
      AND variation."sku" = NEW."sku"
      AND jsonb_build_object(
        'color', variation."color",
        'size', variation."size",
        'characteristics', variation."characteristics"
      ) = NEW."variation_snapshot"
      AND policy."code" = NEW."financial_policy_code"
      AND policy."version" = NEW."financial_policy_version"
      AND scenario."calculation_version" = NEW."financial_calculation_version"
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'order item requires a published product and validated price snapshot';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION "collab_protect_order_item_snapshot"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = '23514',
    MESSAGE = 'order item snapshots are append-only';
END;
$$;
--> statement-breakpoint

CREATE FUNCTION "collab_validate_order_transition"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF ROW(
    NEW."customer_user_id", NEW."recipient_name", NEW."postal_code",
    NEW."street", NEW."number", NEW."complement", NEW."neighborhood",
    NEW."city", NEW."state_code", NEW."country_code",
    NEW."merchandise_subtotal_in_cents", NEW."reservation_expires_at"
  ) IS DISTINCT FROM ROW(
    OLD."customer_user_id", OLD."recipient_name", OLD."postal_code",
    OLD."street", OLD."number", OLD."complement", OLD."neighborhood",
    OLD."city", OLD."state_code", OLD."country_code",
    OLD."merchandise_subtotal_in_cents", OLD."reservation_expires_at"
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'order ownership and historical snapshots are immutable';
  END IF;

  IF NEW."status" = OLD."status" THEN
    RETURN NEW;
  END IF;

  IF NOT (
    (OLD."status" = 'initiated' AND NEW."status" IN ('awaiting_payment', 'cancelled', 'expired'))
    OR (OLD."status" = 'awaiting_payment' AND NEW."status" IN ('paid', 'cancelled', 'expired'))
    OR (OLD."status" = 'paid' AND NEW."status" = 'preparing_shipment')
    OR (OLD."status" = 'preparing_shipment' AND NEW."status" = 'shipped')
    OR (OLD."status" = 'shipped' AND NEW."status" = 'delivered')
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'invalid order status transition';
  END IF;

  IF NEW."status" = 'paid'
    AND current_setting('collab.payment_confirmation', true) IS DISTINCT FROM 'verified'
  THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'paid status requires verified server-side confirmation';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION "collab_record_order_status"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO "order_status_history" (
    "order_id", "previous_status", "next_status", "source"
  ) VALUES (
    NEW."id",
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD."status" END,
    NEW."status",
    'system'
  );
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION "collab_validate_stock_reservation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "order_items" item
    WHERE item."id" = NEW."order_item_id"
      AND item."order_id" = NEW."order_id"
      AND item."variation_id" = NEW."variation_id"
      AND item."quantity" = NEW."quantity"
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'stock reservation must match its order item';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION "collab_validate_stock_reservation_transition"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF ROW(
    NEW."order_id", NEW."order_item_id", NEW."variation_id",
    NEW."quantity", NEW."expires_at"
  ) IS DISTINCT FROM ROW(
    OLD."order_id", OLD."order_item_id", OLD."variation_id",
    OLD."quantity", OLD."expires_at"
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'stock reservation snapshot is immutable';
  END IF;

  IF NEW."status" <> OLD."status" AND NOT (
    OLD."status" = 'active'
    AND NEW."status" IN ('consumed', 'released', 'expired')
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'invalid stock reservation transition';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION "collab_prevent_order_append_only_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = '23514',
    MESSAGE = 'order audit records are append-only';
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "order_items_validate_snapshot"
  BEFORE INSERT ON "order_items"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_order_item_snapshot"();
--> statement-breakpoint
CREATE TRIGGER "order_items_protect_snapshot"
  BEFORE UPDATE OR DELETE ON "order_items"
  FOR EACH ROW EXECUTE FUNCTION "collab_protect_order_item_snapshot"();
--> statement-breakpoint
CREATE TRIGGER "orders_validate_transition"
  BEFORE UPDATE ON "orders"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_order_transition"();
--> statement-breakpoint
CREATE TRIGGER "orders_record_initial_status"
  AFTER INSERT ON "orders"
  FOR EACH ROW EXECUTE FUNCTION "collab_record_order_status"();
--> statement-breakpoint
CREATE TRIGGER "orders_record_status_change"
  AFTER UPDATE OF "status" ON "orders"
  FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status")
  EXECUTE FUNCTION "collab_record_order_status"();
--> statement-breakpoint
CREATE TRIGGER "orders_set_updated_at"
  BEFORE UPDATE ON "orders"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "stock_reservations_validate_insert"
  BEFORE INSERT ON "stock_reservations"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_stock_reservation"();
--> statement-breakpoint
CREATE TRIGGER "stock_reservations_validate_transition"
  BEFORE UPDATE ON "stock_reservations"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_stock_reservation_transition"();
--> statement-breakpoint
CREATE TRIGGER "stock_reservations_set_updated_at"
  BEFORE UPDATE ON "stock_reservations"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "order_status_history_append_only"
  BEFORE UPDATE OR DELETE ON "order_status_history"
  FOR EACH ROW EXECUTE FUNCTION "collab_prevent_order_append_only_mutation"();
--> statement-breakpoint
CREATE TRIGGER "order_idempotency_keys_append_only"
  BEFORE UPDATE OR DELETE ON "order_idempotency_keys"
  FOR EACH ROW EXECUTE FUNCTION "collab_prevent_order_append_only_mutation"();
--> statement-breakpoint

COMMENT ON TABLE "orders" IS
  'Pedidos persistentes; criação pública permanece desabilitada até checkout e pagamento oficiais.';
COMMENT ON COLUMN "orders"."shipping_amount_in_cents" IS
  'Permanece NULL até existir uma cotação de frete válida.';
COMMENT ON COLUMN "orders"."payment_reference" IS
  'Somente uma confirmação consultada no provedor pode preencher este campo.';
