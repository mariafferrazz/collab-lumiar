CREATE TYPE "payment_attempt_status" AS ENUM (
  'creating_preference',
  'preference_created',
  'pending',
  'approved',
  'rejected',
  'cancelled',
  'refunded',
  'disputed',
  'failed',
  'reconciliation_required'
);

CREATE TYPE "payment_webhook_processing_status" AS ENUM (
  'received',
  'processed',
  'ignored',
  'failed',
  'reconciliation_required'
);

CREATE TYPE "payment_status_source" AS ENUM (
  'preference',
  'webhook',
  'reconciliation'
);

CREATE TABLE "payment_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "idempotency_key" uuid NOT NULL,
  "request_sha256" varchar(64) NOT NULL,
  "provider" varchar(40) DEFAULT 'mercado_pago' NOT NULL,
  "environment" varchar(20) NOT NULL,
  "status" "payment_attempt_status" DEFAULT 'creating_preference' NOT NULL,
  "preference_id" varchar(160),
  "checkout_url" varchar(2048),
  "provider_payment_id" varchar(160),
  "provider_status" varchar(60),
  "provider_status_detail" varchar(120),
  "payment_method_id" varchar(80),
  "payment_type_id" varchar(80),
  "amount_in_cents" bigint NOT NULL,
  "currency" varchar(3) DEFAULT 'BRL' NOT NULL,
  "collector_id" varchar(80),
  "failure_code" varchar(80),
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payment_attempts_idempotency_unique" UNIQUE ("idempotency_key"),
  CONSTRAINT "payment_attempts_order_id_orders_id_fk"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT,
  CONSTRAINT "payment_attempts_request_sha256_format"
    CHECK ("request_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "payment_attempts_provider_environment_allowed"
    CHECK ("provider" = 'mercado_pago' AND "environment" IN ('test', 'production')),
  CONSTRAINT "payment_attempts_amount_currency_valid"
    CHECK ("amount_in_cents" > 0 AND "currency" = 'BRL'),
  CONSTRAINT "payment_attempts_preference_fields_consistent" CHECK (
    "status" NOT IN (
      'preference_created', 'pending', 'approved', 'rejected', 'cancelled',
      'refunded', 'disputed'
    )
    OR (
      "preference_id" IS NOT NULL
      AND char_length(btrim("preference_id")) > 0
      AND "checkout_url" IS NOT NULL
      AND char_length(btrim("checkout_url")) > 0
    )
  )
);

CREATE TABLE "payment_webhook_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "provider" varchar(40) DEFAULT 'mercado_pago' NOT NULL,
  "provider_event_id" varchar(160) NOT NULL,
  "provider_resource_id" varchar(160) NOT NULL,
  "request_id" varchar(160) NOT NULL,
  "event_type" varchar(60) NOT NULL,
  "action" varchar(80) NOT NULL,
  "live_mode" boolean NOT NULL,
  "signature_sha256" varchar(64) NOT NULL,
  "payload_sha256" varchar(64) NOT NULL,
  "processing_status" "payment_webhook_processing_status" DEFAULT 'received' NOT NULL,
  "payment_attempt_id" uuid,
  "failure_code" varchar(80),
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone,
  CONSTRAINT "payment_webhook_events_provider_event_unique"
    UNIQUE ("provider", "provider_event_id"),
  CONSTRAINT "payment_webhook_events_payment_attempt_id_payment_attempts_id_fk"
    FOREIGN KEY ("payment_attempt_id") REFERENCES "payment_attempts"("id") ON DELETE RESTRICT,
  CONSTRAINT "payment_webhook_events_hashes_format" CHECK (
    "signature_sha256" ~ '^[a-f0-9]{64}$'
    AND "payload_sha256" ~ '^[a-f0-9]{64}$'
  ),
  CONSTRAINT "payment_webhook_events_provider_type_allowed"
    CHECK ("provider" = 'mercado_pago' AND "event_type" = 'payment'),
  CONSTRAINT "payment_webhook_events_processed_consistent" CHECK (
    ("processing_status" = 'received' AND "processed_at" IS NULL)
    OR ("processing_status" <> 'received' AND "processed_at" IS NOT NULL)
  )
);

CREATE TABLE "payment_status_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_attempt_id" uuid NOT NULL,
  "webhook_event_id" uuid,
  "source" "payment_status_source" NOT NULL,
  "provider_status" varchar(60) NOT NULL,
  "provider_status_detail" varchar(120),
  "normalized_status" "payment_attempt_status" NOT NULL,
  "amount_in_cents" bigint NOT NULL,
  "currency" varchar(3) NOT NULL,
  "collector_id" varchar(80),
  "payment_method_id" varchar(80),
  "payment_type_id" varchar(80),
  "payload_sha256" varchar(64) NOT NULL,
  "observed_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payment_status_events_payment_attempt_id_payment_attempts_id_fk"
    FOREIGN KEY ("payment_attempt_id") REFERENCES "payment_attempts"("id") ON DELETE RESTRICT,
  CONSTRAINT "payment_status_events_webhook_event_id_payment_webhook_events_id_fk"
    FOREIGN KEY ("webhook_event_id") REFERENCES "payment_webhook_events"("id") ON DELETE RESTRICT,
  CONSTRAINT "payment_status_events_values_valid" CHECK (
    "amount_in_cents" > 0
    AND "currency" = 'BRL'
    AND "payload_sha256" ~ '^[a-f0-9]{64}$'
  )
);

CREATE UNIQUE INDEX "payment_attempts_preference_unique"
  ON "payment_attempts" ("preference_id")
  WHERE "preference_id" IS NOT NULL;
CREATE UNIQUE INDEX "payment_attempts_provider_payment_unique"
  ON "payment_attempts" ("provider", "provider_payment_id")
  WHERE "provider_payment_id" IS NOT NULL;
CREATE UNIQUE INDEX "payment_attempts_active_order_unique"
  ON "payment_attempts" ("order_id")
  WHERE "status" IN ('creating_preference', 'preference_created', 'pending', 'approved');
CREATE INDEX "payment_attempts_order_created_idx"
  ON "payment_attempts" ("order_id", "created_at" DESC);
CREATE INDEX "payment_attempts_status_updated_idx"
  ON "payment_attempts" ("status", "updated_at");
CREATE INDEX "payment_webhook_events_resource_idx"
  ON "payment_webhook_events" ("provider", "provider_resource_id");
CREATE INDEX "payment_webhook_events_status_received_idx"
  ON "payment_webhook_events" ("processing_status", "received_at");
CREATE INDEX "payment_status_events_attempt_created_idx"
  ON "payment_status_events" ("payment_attempt_id", "created_at");
CREATE INDEX "payment_status_events_webhook_idx"
  ON "payment_status_events" ("webhook_event_id");

CREATE FUNCTION "collab_validate_payment_attempt_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'payment attempts cannot be deleted';
  END IF;
  IF ROW(
    NEW."order_id", NEW."idempotency_key", NEW."request_sha256",
    NEW."provider", NEW."environment", NEW."amount_in_cents",
    NEW."currency", NEW."expires_at", NEW."created_at"
  ) IS DISTINCT FROM ROW(
    OLD."order_id", OLD."idempotency_key", OLD."request_sha256",
    OLD."provider", OLD."environment", OLD."amount_in_cents",
    OLD."currency", OLD."expires_at", OLD."created_at"
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'payment attempt immutable fields cannot change';
  END IF;

  IF OLD."preference_id" IS NOT NULL
    AND ROW(NEW."preference_id", NEW."checkout_url") IS DISTINCT FROM
      ROW(OLD."preference_id", OLD."checkout_url") THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'payment preference identity cannot change';
  END IF;

  IF OLD."provider_payment_id" IS NOT NULL
    AND NEW."provider_payment_id" IS DISTINCT FROM OLD."provider_payment_id" THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'provider payment identity cannot change';
  END IF;

  IF NEW."status" <> OLD."status" AND NOT (
    (OLD."status" = 'creating_preference' AND NEW."status" IN (
      'preference_created', 'failed', 'reconciliation_required'
    ))
    OR (OLD."status" = 'failed' AND NEW."status" = 'creating_preference')
    OR (OLD."status" IN ('preference_created', 'pending') AND NEW."status" IN (
      'pending', 'approved', 'rejected', 'cancelled', 'refunded', 'disputed',
      'failed', 'reconciliation_required'
    ))
    OR (OLD."status" = 'approved' AND NEW."status" IN (
      'refunded', 'disputed', 'reconciliation_required'
    ))
    OR (OLD."status" IN ('rejected', 'cancelled') AND NEW."status" IN (
      'pending', 'approved', 'reconciliation_required'
    ))
    OR (OLD."status" IN ('refunded', 'disputed', 'reconciliation_required')
      AND NEW."status" = OLD."status")
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'invalid payment attempt transition';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION "collab_validate_payment_webhook_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'payment webhooks cannot be deleted';
  END IF;
  IF ROW(
    NEW."provider", NEW."provider_event_id", NEW."provider_resource_id",
    NEW."request_id", NEW."event_type", NEW."action", NEW."live_mode",
    NEW."signature_sha256", NEW."payload_sha256", NEW."received_at"
  ) IS DISTINCT FROM ROW(
    OLD."provider", OLD."provider_event_id", OLD."provider_resource_id",
    OLD."request_id", OLD."event_type", OLD."action", OLD."live_mode",
    OLD."signature_sha256", OLD."payload_sha256", OLD."received_at"
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'payment webhook identity cannot change';
  END IF;
  IF OLD."processing_status" <> 'received'
    AND NOT (
      OLD."processing_status" = 'failed'
      AND NEW."processing_status" = 'received'
      AND NEW."processed_at" IS NULL
    )
    AND NEW."processing_status" IS DISTINCT FROM OLD."processing_status" THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'processed payment webhook cannot change state';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION "collab_prevent_payment_event_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = '23514',
    MESSAGE = 'payment status events are append-only';
END;
$$;

CREATE TRIGGER "payment_attempts_validate_mutation"
  BEFORE UPDATE OR DELETE ON "payment_attempts"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_payment_attempt_mutation"();
CREATE TRIGGER "payment_attempts_set_updated_at"
  BEFORE UPDATE ON "payment_attempts"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
CREATE TRIGGER "payment_webhook_events_validate_mutation"
  BEFORE UPDATE OR DELETE ON "payment_webhook_events"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_payment_webhook_mutation"();
CREATE TRIGGER "payment_status_events_append_only"
  BEFORE UPDATE OR DELETE ON "payment_status_events"
  FOR EACH ROW EXECUTE FUNCTION "collab_prevent_payment_event_mutation"();

COMMENT ON TABLE "payment_attempts" IS
  'Server-only Mercado Pago preference and verified payment state; no card data.';
COMMENT ON TABLE "payment_webhook_events" IS
  'Webhook idempotency ledger containing hashes and operational metadata only.';
COMMENT ON TABLE "payment_status_events" IS
  'Append-only history of payment states verified directly with the provider.';
