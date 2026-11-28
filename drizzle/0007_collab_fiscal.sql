CREATE TYPE "fiscal_configuration_status" AS ENUM (
  'incomplete', 'pending_accounting_validation', 'validated'
);

CREATE TYPE "fiscal_issuer_environment" AS ENUM (
  'disabled', 'homologation', 'production'
);

CREATE TYPE "fiscal_document_type" AS ENUM (
  'nfe', 'nfce', 'nfse', 'other'
);

CREATE TYPE "fiscal_document_status" AS ENUM (
  'draft', 'pending_submission', 'submitted', 'authorized', 'rejected',
  'cancellation_pending', 'cancelled', 'error'
);

CREATE TYPE "fiscal_document_event_kind" AS ENUM (
  'draft_created', 'submission_requested', 'submitted', 'authorized',
  'rejected', 'cancellation_requested', 'cancelled', 'error',
  'file_registered'
);

CREATE TYPE "fiscal_document_event_source" AS ENUM ('admin', 'issuer');

CREATE TABLE "fiscal_settings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "scope" varchar(20) DEFAULT 'primary' NOT NULL,
  "legal_name" varchar(200),
  "trade_name" varchar(200),
  "cnpj" varchar(14),
  "state_registration" varchar(40),
  "municipal_registration" varchar(40),
  "postal_code" varchar(8),
  "street" varchar(200),
  "number" varchar(30),
  "complement" varchar(120),
  "neighborhood" varchar(120),
  "city" varchar(120),
  "state_code" varchar(2),
  "country_code" varchar(2) DEFAULT 'BR' NOT NULL,
  "tax_regime_code" varchar(40),
  "tax_regime_description" varchar(200),
  "default_operation_nature" varchar(200),
  "issuer_provider" varchar(80),
  "issuer_environment" "fiscal_issuer_environment" DEFAULT 'disabled' NOT NULL,
  "status" "fiscal_configuration_status" DEFAULT 'incomplete' NOT NULL,
  "updated_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "fiscal_settings_scope_unique" UNIQUE ("scope"),
  CONSTRAINT "fiscal_settings_updated_by_user_id_user_id_fk"
    FOREIGN KEY ("updated_by_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_settings_single_scope" CHECK ("scope" = 'primary'),
  CONSTRAINT "fiscal_settings_cnpj_format" CHECK (
    "cnpj" IS NULL OR "cnpj" ~ '^[0-9]{14}$'
  ),
  CONSTRAINT "fiscal_settings_address_format" CHECK (
    ("postal_code" IS NULL OR "postal_code" ~ '^[0-9]{8}$')
    AND ("state_code" IS NULL OR "state_code" ~ '^[A-Z]{2}$')
    AND "country_code" = 'BR'
  ),
  CONSTRAINT "fiscal_settings_validated_complete" CHECK (
    "status" <> 'validated' OR (
      "legal_name" IS NOT NULL AND char_length(btrim("legal_name")) > 0
      AND "cnpj" IS NOT NULL
      AND "postal_code" IS NOT NULL
      AND "street" IS NOT NULL AND char_length(btrim("street")) > 0
      AND "number" IS NOT NULL AND char_length(btrim("number")) > 0
      AND "neighborhood" IS NOT NULL AND char_length(btrim("neighborhood")) > 0
      AND "city" IS NOT NULL AND char_length(btrim("city")) > 0
      AND "state_code" IS NOT NULL
      AND "tax_regime_code" IS NOT NULL AND char_length(btrim("tax_regime_code")) > 0
      AND "tax_regime_description" IS NOT NULL AND char_length(btrim("tax_regime_description")) > 0
      AND "default_operation_nature" IS NOT NULL AND char_length(btrim("default_operation_nature")) > 0
      AND "issuer_provider" IS NOT NULL AND char_length(btrim("issuer_provider")) > 0
      AND "issuer_environment" IN ('homologation', 'production')
    )
  )
);

CREATE TABLE "product_fiscal_profiles" (
  "product_id" uuid PRIMARY KEY NOT NULL,
  "status" "fiscal_configuration_status" DEFAULT 'incomplete' NOT NULL,
  "ncm" varchar(8),
  "cest" varchar(7),
  "origin_code" varchar(2),
  "default_cfop" varchar(4),
  "commercial_unit" varchar(10),
  "additional_information" text,
  "updated_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "product_fiscal_profiles_product_id_products_id_fk"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT,
  CONSTRAINT "product_fiscal_profiles_updated_by_user_id_user_id_fk"
    FOREIGN KEY ("updated_by_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "product_fiscal_profiles_codes_format" CHECK (
    ("ncm" IS NULL OR "ncm" ~ '^[0-9]{8}$')
    AND ("cest" IS NULL OR "cest" ~ '^[0-9]{7}$')
    AND ("origin_code" IS NULL OR "origin_code" ~ '^[A-Za-z0-9]{1,2}$')
    AND ("default_cfop" IS NULL OR "default_cfop" ~ '^[0-9]{4}$')
    AND ("commercial_unit" IS NULL OR "commercial_unit" ~ '^[A-Z0-9]{1,10}$')
  ),
  CONSTRAINT "product_fiscal_profiles_validated_complete" CHECK (
    "status" <> 'validated' OR (
      "ncm" IS NOT NULL
      AND "origin_code" IS NOT NULL
      AND "default_cfop" IS NOT NULL
      AND "commercial_unit" IS NOT NULL
    )
  )
);

CREATE TABLE "fiscal_documents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "fiscal_setting_id" uuid NOT NULL,
  "payment_attempt_id" uuid,
  "document_type" "fiscal_document_type" NOT NULL,
  "status" "fiscal_document_status" DEFAULT 'draft' NOT NULL,
  "idempotency_key" uuid NOT NULL,
  "issuer_provider" varchar(80),
  "issuer_external_id" varchar(160),
  "document_number" varchar(80),
  "series" varchar(40),
  "access_key" varchar(80),
  "authorization_protocol" varchar(160),
  "issued_at" timestamp with time zone,
  "xml_storage_key" varchar(500),
  "auxiliary_storage_key" varchar(500),
  "cancellation_reason" text,
  "cancelled_at" timestamp with time zone,
  "created_by_user_id" uuid NOT NULL,
  "updated_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "fiscal_documents_idempotency_unique" UNIQUE ("idempotency_key"),
  CONSTRAINT "fiscal_documents_order_id_orders_id_fk"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_documents_setting_id_settings_id_fk"
    FOREIGN KEY ("fiscal_setting_id") REFERENCES "fiscal_settings"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_documents_payment_attempt_id_attempts_id_fk"
    FOREIGN KEY ("payment_attempt_id") REFERENCES "payment_attempts"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_documents_created_by_user_id_user_id_fk"
    FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_documents_updated_by_user_id_user_id_fk"
    FOREIGN KEY ("updated_by_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_documents_identifiers_not_blank" CHECK (
    ("issuer_provider" IS NULL OR char_length(btrim("issuer_provider")) > 0)
    AND ("issuer_external_id" IS NULL OR char_length(btrim("issuer_external_id")) > 0)
    AND ("document_number" IS NULL OR char_length(btrim("document_number")) > 0)
    AND ("series" IS NULL OR char_length(btrim("series")) > 0)
    AND ("access_key" IS NULL OR char_length(btrim("access_key")) > 0)
    AND ("authorization_protocol" IS NULL OR char_length(btrim("authorization_protocol")) > 0)
  ),
  CONSTRAINT "fiscal_documents_authorization_complete" CHECK (
    "status" NOT IN ('authorized', 'cancellation_pending', 'cancelled') OR (
      "issuer_provider" IS NOT NULL
      AND "issuer_external_id" IS NOT NULL
      AND "authorization_protocol" IS NOT NULL
      AND "issued_at" IS NOT NULL
    )
  ),
  CONSTRAINT "fiscal_documents_cancellation_consistent" CHECK (
    ("status" = 'cancelled' AND "cancelled_at" IS NOT NULL
      AND "cancellation_reason" IS NOT NULL
      AND char_length(btrim("cancellation_reason")) > 0)
    OR ("status" <> 'cancelled' AND "cancelled_at" IS NULL)
  ),
  CONSTRAINT "fiscal_documents_private_file_keys" CHECK (
    ("xml_storage_key" IS NULL OR (
      "xml_storage_key" ~ '^private/fiscal/' AND position('..' in "xml_storage_key") = 0
    ))
    AND ("auxiliary_storage_key" IS NULL OR (
      "auxiliary_storage_key" ~ '^private/fiscal/' AND position('..' in "auxiliary_storage_key") = 0
    ))
  )
);

CREATE TABLE "fiscal_document_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "fiscal_document_id" uuid NOT NULL,
  "order_item_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "artist_id" uuid NOT NULL,
  "product_name" varchar(180) NOT NULL,
  "artist_name" varchar(160) NOT NULL,
  "sku" varchar(80) NOT NULL,
  "quantity" integer NOT NULL,
  "unit_amount_in_cents" bigint NOT NULL,
  "total_amount_in_cents" bigint NOT NULL,
  "artist_cost_in_cents" bigint NOT NULL,
  "ncm" varchar(8),
  "cest" varchar(7),
  "origin_code" varchar(2),
  "cfop" varchar(4),
  "commercial_unit" varchar(10),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "fiscal_document_items_document_order_item_unique"
    UNIQUE ("fiscal_document_id", "order_item_id"),
  CONSTRAINT "fiscal_document_items_document_id_documents_id_fk"
    FOREIGN KEY ("fiscal_document_id") REFERENCES "fiscal_documents"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_document_items_order_item_id_order_items_id_fk"
    FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_document_items_product_id_products_id_fk"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_document_items_artist_id_artists_id_fk"
    FOREIGN KEY ("artist_id") REFERENCES "artists"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_document_items_snapshot_not_blank" CHECK (
    char_length(btrim("product_name")) > 0
    AND char_length(btrim("artist_name")) > 0
    AND char_length(btrim("sku")) > 0
  ),
  CONSTRAINT "fiscal_document_items_amounts_match" CHECK (
    "quantity" > 0
    AND "unit_amount_in_cents" > 0
    AND "total_amount_in_cents" = "unit_amount_in_cents" * "quantity"
    AND "artist_cost_in_cents" > 0
  ),
  CONSTRAINT "fiscal_document_items_codes_format" CHECK (
    ("ncm" IS NULL OR "ncm" ~ '^[0-9]{8}$')
    AND ("cest" IS NULL OR "cest" ~ '^[0-9]{7}$')
    AND ("origin_code" IS NULL OR "origin_code" ~ '^[A-Za-z0-9]{1,2}$')
    AND ("cfop" IS NULL OR "cfop" ~ '^[0-9]{4}$')
    AND ("commercial_unit" IS NULL OR "commercial_unit" ~ '^[A-Z0-9]{1,10}$')
  )
);

CREATE TABLE "fiscal_document_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "fiscal_document_id" uuid NOT NULL,
  "kind" "fiscal_document_event_kind" NOT NULL,
  "source" "fiscal_document_event_source" NOT NULL,
  "previous_status" "fiscal_document_status",
  "next_status" "fiscal_document_status",
  "actor_user_id" uuid,
  "issuer_event_id" varchar(160),
  "idempotency_key" varchar(200) NOT NULL,
  "payload_sha256" varchar(64) NOT NULL,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "fiscal_document_events_idempotency_unique" UNIQUE ("idempotency_key"),
  CONSTRAINT "fiscal_document_events_document_id_documents_id_fk"
    FOREIGN KEY ("fiscal_document_id") REFERENCES "fiscal_documents"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_document_events_actor_user_id_user_id_fk"
    FOREIGN KEY ("actor_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "fiscal_document_events_values_valid" CHECK (
    "payload_sha256" ~ '^[a-f0-9]{64}$'
    AND char_length(btrim("idempotency_key")) > 0
    AND jsonb_typeof("details") = 'object'
  ),
  CONSTRAINT "fiscal_document_events_source_valid" CHECK (
    ("source" = 'admin' AND "actor_user_id" IS NOT NULL AND "issuer_event_id" IS NULL)
    OR ("source" = 'issuer' AND "actor_user_id" IS NULL
      AND "issuer_event_id" IS NOT NULL
      AND char_length(btrim("issuer_event_id")) > 0)
  ),
  CONSTRAINT "fiscal_document_events_status_consistent" CHECK (
    ("kind" = 'draft_created' AND "previous_status" IS NULL AND "next_status" = 'draft')
    OR ("kind" <> 'draft_created' AND "next_status" IS NOT NULL)
  )
);

CREATE INDEX "fiscal_settings_status_idx" ON "fiscal_settings" ("status");
CREATE INDEX "product_fiscal_profiles_status_idx"
  ON "product_fiscal_profiles" ("status", "updated_at" DESC);
CREATE UNIQUE INDEX "fiscal_documents_active_order_type_unique"
  ON "fiscal_documents" ("order_id", "document_type")
  WHERE "status" NOT IN ('rejected', 'cancelled', 'error');
CREATE UNIQUE INDEX "fiscal_documents_access_key_unique"
  ON "fiscal_documents" ("access_key") WHERE "access_key" IS NOT NULL;
CREATE UNIQUE INDEX "fiscal_documents_issuer_external_unique"
  ON "fiscal_documents" ("issuer_provider", "issuer_external_id")
  WHERE "issuer_provider" IS NOT NULL AND "issuer_external_id" IS NOT NULL;
CREATE INDEX "fiscal_documents_status_created_idx"
  ON "fiscal_documents" ("status", "created_at" DESC);
CREATE INDEX "fiscal_documents_order_created_idx"
  ON "fiscal_documents" ("order_id", "created_at" DESC);
CREATE INDEX "fiscal_document_items_product_idx"
  ON "fiscal_document_items" ("product_id");
CREATE INDEX "fiscal_document_items_artist_idx"
  ON "fiscal_document_items" ("artist_id");
CREATE INDEX "fiscal_document_events_document_created_idx"
  ON "fiscal_document_events" ("fiscal_document_id", "created_at" DESC);

CREATE FUNCTION "collab_validate_fiscal_settings_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."status" = 'validated' AND NEW."status" = 'validated' AND ROW(
    NEW."legal_name", NEW."trade_name", NEW."cnpj",
    NEW."state_registration", NEW."municipal_registration",
    NEW."postal_code", NEW."street", NEW."number", NEW."complement",
    NEW."neighborhood", NEW."city", NEW."state_code",
    NEW."tax_regime_code", NEW."tax_regime_description",
    NEW."default_operation_nature", NEW."issuer_provider",
    NEW."issuer_environment"
  ) IS DISTINCT FROM ROW(
    OLD."legal_name", OLD."trade_name", OLD."cnpj",
    OLD."state_registration", OLD."municipal_registration",
    OLD."postal_code", OLD."street", OLD."number", OLD."complement",
    OLD."neighborhood", OLD."city", OLD."state_code",
    OLD."tax_regime_code", OLD."tax_regime_description",
    OLD."default_operation_nature", OLD."issuer_provider",
    OLD."issuer_environment"
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'validated fiscal settings must return to pending validation before changes';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION "collab_validate_fiscal_document_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'fiscal documents cannot be deleted';
  END IF;
  IF NEW."payment_attempt_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "payment_attempts"
    WHERE "id" = NEW."payment_attempt_id" AND "order_id" = NEW."order_id"
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'fiscal document payment must belong to its order';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF ROW(
      NEW."order_id", NEW."fiscal_setting_id", NEW."payment_attempt_id",
      NEW."document_type", NEW."idempotency_key", NEW."created_by_user_id",
      NEW."created_at"
    ) IS DISTINCT FROM ROW(
      OLD."order_id", OLD."fiscal_setting_id", OLD."payment_attempt_id",
      OLD."document_type", OLD."idempotency_key", OLD."created_by_user_id",
      OLD."created_at"
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514',
        MESSAGE = 'fiscal document identity cannot change';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
      (OLD."status" = 'draft' AND NEW."status" IN ('pending_submission', 'error'))
      OR (OLD."status" = 'pending_submission' AND NEW."status" IN ('submitted', 'error'))
      OR (OLD."status" = 'submitted' AND NEW."status" IN ('authorized', 'rejected', 'error'))
      OR (OLD."status" = 'authorized' AND NEW."status" = 'cancellation_pending')
      OR (OLD."status" = 'cancellation_pending' AND NEW."status" IN ('authorized', 'cancelled'))
      OR (OLD."status" = 'error' AND NEW."status" = 'pending_submission')
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514',
        MESSAGE = 'invalid fiscal document status transition';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION "collab_prevent_fiscal_audit_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514',
    MESSAGE = 'fiscal snapshots and events are append-only';
END;
$$;

CREATE TRIGGER "fiscal_settings_validate_mutation"
  BEFORE UPDATE ON "fiscal_settings"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_fiscal_settings_mutation"();
CREATE TRIGGER "fiscal_settings_set_updated_at"
  BEFORE UPDATE ON "fiscal_settings"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
CREATE TRIGGER "product_fiscal_profiles_set_updated_at"
  BEFORE UPDATE ON "product_fiscal_profiles"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
CREATE TRIGGER "fiscal_documents_validate_mutation"
  BEFORE INSERT OR UPDATE OR DELETE ON "fiscal_documents"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_fiscal_document_mutation"();
CREATE TRIGGER "fiscal_documents_set_updated_at"
  BEFORE UPDATE ON "fiscal_documents"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
CREATE TRIGGER "fiscal_document_items_append_only"
  BEFORE UPDATE OR DELETE ON "fiscal_document_items"
  FOR EACH ROW EXECUTE FUNCTION "collab_prevent_fiscal_audit_mutation"();
CREATE TRIGGER "fiscal_document_events_append_only"
  BEFORE UPDATE OR DELETE ON "fiscal_document_events"
  FOR EACH ROW EXECUTE FUNCTION "collab_prevent_fiscal_audit_mutation"();

COMMENT ON TABLE "fiscal_settings" IS
  'Private issuer configuration; incomplete until professional accounting validation.';
COMMENT ON TABLE "product_fiscal_profiles" IS
  'Optional product tax classification; no code is inferred automatically.';
COMMENT ON TABLE "fiscal_documents" IS
  'Fiscal document lifecycle linked to an order; creation does not issue a document.';
COMMENT ON TABLE "fiscal_document_items" IS
  'Append-only commercial and fiscal snapshots for document preparation.';
COMMENT ON TABLE "fiscal_document_events" IS
  'Append-only administrative or trusted issuer events with idempotency.';
