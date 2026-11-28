CREATE TYPE "financial_reconciliation_status" AS ENUM (
  'pending', 'reconciled', 'review_required', 'blocked', 'reversed'
);

CREATE TYPE "financial_operational_event_kind" AS ENUM (
  'payment_approved', 'funds_received', 'funds_available', 'payment_fee',
  'tax', 'refund', 'chargeback', 'cancellation', 'adjustment',
  'reconciliation', 'payout'
);

CREATE TYPE "financial_operational_event_source" AS ENUM (
  'provider_webhook', 'provider_query', 'admin'
);

CREATE TYPE "financial_beneficiary_kind" AS ENUM (
  'artist', 'owner', 'organizer'
);

CREATE TYPE "financial_payable_status" AS ENUM (
  'forecast', 'pending_reconciliation', 'eligible', 'partially_paid',
  'paid', 'blocked', 'reversed'
);

CREATE TABLE "financial_order_snapshots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "payment_attempt_id" uuid NOT NULL,
  "provider_payment_id" varchar(160) NOT NULL,
  "provider_status" varchar(60) NOT NULL,
  "currency" varchar(3) DEFAULT 'BRL' NOT NULL,
  "merchandise_amount_in_cents" bigint NOT NULL,
  "shipping_amount_in_cents" bigint NOT NULL,
  "transaction_amount_in_cents" bigint NOT NULL,
  "artist_cost_in_cents" bigint NOT NULL,
  "commercial_addition_in_cents" bigint NOT NULL,
  "owner_share_in_cents" bigint NOT NULL,
  "organizer_share_in_cents" bigint NOT NULL,
  "rounding_residual_in_cents" bigint NOT NULL,
  "expected_payment_fee_in_cents" bigint,
  "expected_tax_in_cents" bigint,
  "actual_payment_fee_in_cents" bigint,
  "actual_tax_in_cents" bigint,
  "net_received_in_cents" bigint,
  "refunded_amount_in_cents" bigint DEFAULT 0 NOT NULL,
  "funds_received_at" timestamp with time zone,
  "funds_available_at" timestamp with time zone,
  "reconciliation_status" "financial_reconciliation_status" DEFAULT 'pending' NOT NULL,
  "calculation_version" varchar(60) NOT NULL,
  "payment_payload_sha256" varchar(64) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "financial_order_snapshots_order_unique" UNIQUE ("order_id"),
  CONSTRAINT "financial_order_snapshots_attempt_unique" UNIQUE ("payment_attempt_id"),
  CONSTRAINT "financial_order_snapshots_provider_payment_unique" UNIQUE ("provider_payment_id"),
  CONSTRAINT "financial_order_snapshots_order_id_orders_id_fk"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT,
  CONSTRAINT "financial_order_snapshots_attempt_id_payment_attempts_id_fk"
    FOREIGN KEY ("payment_attempt_id") REFERENCES "payment_attempts"("id") ON DELETE RESTRICT,
  CONSTRAINT "financial_order_snapshots_amounts_valid" CHECK (
    "merchandise_amount_in_cents" > 0
    AND "shipping_amount_in_cents" >= 0
    AND "transaction_amount_in_cents" = "merchandise_amount_in_cents" + "shipping_amount_in_cents"
    AND "artist_cost_in_cents" > 0
    AND "commercial_addition_in_cents" >= 0
    AND "owner_share_in_cents" >= 0
    AND "organizer_share_in_cents" >= 0
    AND "rounding_residual_in_cents" >= 0
  ),
  CONSTRAINT "financial_order_snapshots_commercial_split" CHECK (
    "commercial_addition_in_cents" = "owner_share_in_cents" + "organizer_share_in_cents" + "rounding_residual_in_cents"
  ),
  CONSTRAINT "financial_order_snapshots_actuals_nonnegative" CHECK (
    coalesce("expected_payment_fee_in_cents", 0) >= 0
    AND coalesce("expected_tax_in_cents", 0) >= 0
    AND coalesce("actual_payment_fee_in_cents", 0) >= 0
    AND coalesce("actual_tax_in_cents", 0) >= 0
    AND coalesce("net_received_in_cents", 0) >= 0
    AND "refunded_amount_in_cents" BETWEEN 0 AND "transaction_amount_in_cents"
  ),
  CONSTRAINT "financial_order_snapshots_integrity" CHECK (
    "currency" = 'BRL'
    AND "payment_payload_sha256" ~ '^[a-f0-9]{64}$'
    AND char_length(btrim("provider_payment_id")) > 0
    AND char_length(btrim("provider_status")) > 0
  )
);

CREATE TABLE "financial_operational_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "snapshot_id" uuid NOT NULL,
  "webhook_event_id" uuid,
  "actor_user_id" uuid,
  "kind" "financial_operational_event_kind" NOT NULL,
  "source" "financial_operational_event_source" NOT NULL,
  "amount_in_cents" bigint NOT NULL,
  "currency" varchar(3) DEFAULT 'BRL' NOT NULL,
  "idempotency_key" varchar(200) NOT NULL,
  "reference" varchar(200) NOT NULL,
  "payload_sha256" varchar(64) NOT NULL,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "effective_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "financial_operational_events_idempotency_unique" UNIQUE ("idempotency_key"),
  CONSTRAINT "financial_operational_events_snapshot_id_snapshots_id_fk"
    FOREIGN KEY ("snapshot_id") REFERENCES "financial_order_snapshots"("id") ON DELETE RESTRICT,
  CONSTRAINT "financial_operational_events_webhook_id_webhooks_id_fk"
    FOREIGN KEY ("webhook_event_id") REFERENCES "payment_webhook_events"("id") ON DELETE RESTRICT,
  CONSTRAINT "financial_operational_events_actor_id_user_id_fk"
    FOREIGN KEY ("actor_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "financial_operational_events_values_valid" CHECK (
    "currency" = 'BRL'
    AND "payload_sha256" ~ '^[a-f0-9]{64}$'
    AND char_length(btrim("reference")) > 0
    AND jsonb_typeof("details") = 'object'
  ),
  CONSTRAINT "financial_operational_events_source_actor_valid" CHECK (
    ("source" = 'admin' AND "actor_user_id" IS NOT NULL)
    OR ("source" <> 'admin' AND "actor_user_id" IS NULL)
  )
);

CREATE TABLE "financial_payables" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "snapshot_id" uuid NOT NULL,
  "beneficiary_kind" "financial_beneficiary_kind" NOT NULL,
  "artist_id" uuid,
  "amount_in_cents" bigint NOT NULL,
  "status" "financial_payable_status" DEFAULT 'pending_reconciliation' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "financial_payables_snapshot_id_snapshots_id_fk"
    FOREIGN KEY ("snapshot_id") REFERENCES "financial_order_snapshots"("id") ON DELETE RESTRICT,
  CONSTRAINT "financial_payables_artist_id_artists_id_fk"
    FOREIGN KEY ("artist_id") REFERENCES "artists"("id") ON DELETE RESTRICT,
  CONSTRAINT "financial_payables_amount_positive" CHECK ("amount_in_cents" > 0),
  CONSTRAINT "financial_payables_beneficiary_valid" CHECK (
    ("beneficiary_kind" = 'artist' AND "artist_id" IS NOT NULL)
    OR ("beneficiary_kind" IN ('owner', 'organizer') AND "artist_id" IS NULL)
  )
);

CREATE TABLE "financial_payouts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payable_id" uuid NOT NULL,
  "actor_user_id" uuid NOT NULL,
  "idempotency_key" uuid NOT NULL,
  "amount_in_cents" bigint NOT NULL,
  "paid_at" timestamp with time zone NOT NULL,
  "reference" varchar(200) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "financial_payouts_idempotency_unique" UNIQUE ("idempotency_key"),
  CONSTRAINT "financial_payouts_payable_id_payables_id_fk"
    FOREIGN KEY ("payable_id") REFERENCES "financial_payables"("id") ON DELETE RESTRICT,
  CONSTRAINT "financial_payouts_actor_id_user_id_fk"
    FOREIGN KEY ("actor_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "financial_payouts_amount_positive" CHECK ("amount_in_cents" > 0),
  CONSTRAINT "financial_payouts_reference_not_blank"
    CHECK (char_length(btrim("reference")) > 0)
);

CREATE INDEX "financial_order_snapshots_status_created_idx"
  ON "financial_order_snapshots" ("reconciliation_status", "created_at" DESC);
CREATE INDEX "financial_operational_events_snapshot_created_idx"
  ON "financial_operational_events" ("snapshot_id", "created_at" DESC);
CREATE INDEX "financial_operational_events_kind_effective_idx"
  ON "financial_operational_events" ("kind", "effective_at" DESC);
CREATE UNIQUE INDEX "financial_payables_artist_unique"
  ON "financial_payables" ("snapshot_id", "artist_id")
  WHERE "beneficiary_kind" = 'artist';
CREATE UNIQUE INDEX "financial_payables_party_unique"
  ON "financial_payables" ("snapshot_id", "beneficiary_kind")
  WHERE "beneficiary_kind" IN ('owner', 'organizer');
CREATE INDEX "financial_payables_status_created_idx"
  ON "financial_payables" ("status", "created_at" DESC);
CREATE INDEX "financial_payouts_payable_paid_idx"
  ON "financial_payouts" ("payable_id", "paid_at" DESC);

CREATE FUNCTION "collab_validate_financial_snapshot_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'financial snapshots cannot be deleted';
  END IF;
  IF ROW(
    NEW."order_id", NEW."payment_attempt_id", NEW."provider_payment_id",
    NEW."currency", NEW."merchandise_amount_in_cents",
    NEW."shipping_amount_in_cents", NEW."transaction_amount_in_cents",
    NEW."artist_cost_in_cents", NEW."commercial_addition_in_cents",
    NEW."owner_share_in_cents", NEW."organizer_share_in_cents",
    NEW."rounding_residual_in_cents", NEW."expected_payment_fee_in_cents",
    NEW."expected_tax_in_cents", NEW."calculation_version", NEW."created_at"
  ) IS DISTINCT FROM ROW(
    OLD."order_id", OLD."payment_attempt_id", OLD."provider_payment_id",
    OLD."currency", OLD."merchandise_amount_in_cents",
    OLD."shipping_amount_in_cents", OLD."transaction_amount_in_cents",
    OLD."artist_cost_in_cents", OLD."commercial_addition_in_cents",
    OLD."owner_share_in_cents", OLD."organizer_share_in_cents",
    OLD."rounding_residual_in_cents", OLD."expected_payment_fee_in_cents",
    OLD."expected_tax_in_cents", OLD."calculation_version", OLD."created_at"
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'financial snapshot immutable fields cannot change';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION "collab_prevent_financial_event_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'financial events are append-only';
END;
$$;

CREATE FUNCTION "collab_validate_financial_payable_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'financial payables cannot be deleted';
  END IF;
  IF ROW(NEW."snapshot_id", NEW."beneficiary_kind", NEW."artist_id", NEW."amount_in_cents", NEW."created_at")
    IS DISTINCT FROM
    ROW(OLD."snapshot_id", OLD."beneficiary_kind", OLD."artist_id", OLD."amount_in_cents", OLD."created_at") THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'financial payable immutable fields cannot change';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
    (OLD."status" IN ('forecast', 'pending_reconciliation') AND NEW."status" IN ('eligible', 'blocked', 'reversed'))
    OR (OLD."status" = 'eligible' AND NEW."status" IN ('partially_paid', 'paid', 'blocked', 'reversed'))
    OR (OLD."status" = 'partially_paid' AND NEW."status" IN ('partially_paid', 'paid', 'blocked'))
    OR (OLD."status" = 'blocked' AND NEW."status" IN ('eligible', 'reversed'))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid financial payable transition';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION "collab_validate_financial_payout"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  payable_amount bigint;
  payable_status "financial_payable_status";
  paid_amount bigint;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'financial payouts are append-only';
  END IF;
  SELECT "amount_in_cents", "status"
    INTO payable_amount, payable_status
    FROM "financial_payables"
    WHERE "id" = NEW."payable_id"
    FOR UPDATE;
  IF payable_amount IS NULL OR payable_status NOT IN ('eligible', 'partially_paid') THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'financial payable is not eligible';
  END IF;
  SELECT coalesce(sum("amount_in_cents"), 0)
    INTO paid_amount
    FROM "financial_payouts"
    WHERE "payable_id" = NEW."payable_id";
  IF paid_amount + NEW."amount_in_cents" > payable_amount THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'financial payout exceeds payable amount';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "financial_order_snapshots_validate_mutation"
  BEFORE UPDATE OR DELETE ON "financial_order_snapshots"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_financial_snapshot_mutation"();
CREATE TRIGGER "financial_order_snapshots_set_updated_at"
  BEFORE UPDATE ON "financial_order_snapshots"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
CREATE TRIGGER "financial_operational_events_append_only"
  BEFORE UPDATE OR DELETE ON "financial_operational_events"
  FOR EACH ROW EXECUTE FUNCTION "collab_prevent_financial_event_mutation"();
CREATE TRIGGER "financial_payables_validate_mutation"
  BEFORE UPDATE OR DELETE ON "financial_payables"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_financial_payable_mutation"();
CREATE TRIGGER "financial_payables_set_updated_at"
  BEFORE UPDATE ON "financial_payables"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
CREATE TRIGGER "financial_payouts_validate"
  BEFORE INSERT OR UPDATE OR DELETE ON "financial_payouts"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_financial_payout"();

COMMENT ON TABLE "financial_order_snapshots" IS
  'Server-only immutable commercial snapshot plus auditable operational projection for each verified payment.';
COMMENT ON TABLE "financial_operational_events" IS
  'Append-only events from authenticated provider observations or identified administrators.';
COMMENT ON TABLE "financial_payables" IS
  'Artist and commercial obligations; eligibility requires explicit reconciliation.';
COMMENT ON TABLE "financial_payouts" IS
  'Manual payout records only; this table never initiates a money transfer.';
