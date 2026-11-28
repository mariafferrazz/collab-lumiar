CREATE TYPE "transactional_email_kind" AS ENUM (
  'order_awaiting_payment',
  'payment_confirmed',
  'payment_not_completed',
  'order_preparing',
  'order_shipped',
  'order_delivered',
  'order_cancelled',
  'refund_confirmed'
);

CREATE TYPE "transactional_email_status" AS ENUM (
  'pending',
  'processing',
  'retry_scheduled',
  'accepted',
  'failed',
  'reconciliation_required'
);

CREATE TYPE "transactional_email_attempt_result" AS ENUM (
  'accepted',
  'temporary_failure',
  'permanent_failure',
  'ambiguous'
);

CREATE TABLE "transactional_email_outbox" (
  "id" uuid PRIMARY KEY NOT NULL,
  "order_id" uuid NOT NULL,
  "customer_user_id" uuid NOT NULL,
  "order_status_history_id" uuid,
  "payment_status_event_id" uuid,
  "kind" "transactional_email_kind" NOT NULL,
  "status" "transactional_email_status" DEFAULT 'pending' NOT NULL,
  "attempts_count" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processing_started_at" timestamp with time zone,
  "provider_message_id" varchar(160),
  "last_error_code" varchar(80),
  "accepted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "transactional_email_outbox_order_kind_unique"
    UNIQUE ("order_id", "kind"),
  CONSTRAINT "transactional_email_outbox_order_history_unique"
    UNIQUE ("order_status_history_id"),
  CONSTRAINT "transactional_email_outbox_payment_event_unique"
    UNIQUE ("payment_status_event_id"),
  CONSTRAINT "transactional_email_outbox_order_id_orders_id_fk"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT,
  CONSTRAINT "transactional_email_outbox_customer_user_id_user_id_fk"
    FOREIGN KEY ("customer_user_id") REFERENCES "user"("id") ON DELETE RESTRICT,
  CONSTRAINT "transactional_email_outbox_order_history_id_history_id_fk"
    FOREIGN KEY ("order_status_history_id") REFERENCES "order_status_history"("id") ON DELETE RESTRICT,
  CONSTRAINT "transactional_email_outbox_payment_event_id_events_id_fk"
    FOREIGN KEY ("payment_status_event_id") REFERENCES "payment_status_events"("id") ON DELETE RESTRICT,
  CONSTRAINT "transactional_email_outbox_single_source" CHECK (
    ("order_status_history_id" IS NOT NULL)::integer
      + ("payment_status_event_id" IS NOT NULL)::integer = 1
  ),
  CONSTRAINT "transactional_email_outbox_attempts_valid" CHECK (
    "attempts_count" BETWEEN 0 AND 8
  ),
  CONSTRAINT "transactional_email_outbox_processing_consistent" CHECK (
    "status" <> 'processing' OR "processing_started_at" IS NOT NULL
  ),
  CONSTRAINT "transactional_email_outbox_acceptance_consistent" CHECK (
    ("status" = 'accepted' AND "provider_message_id" IS NOT NULL
      AND "accepted_at" IS NOT NULL)
    OR ("status" <> 'accepted' AND "accepted_at" IS NULL)
  ),
  CONSTRAINT "transactional_email_outbox_error_code_format" CHECK (
    "last_error_code" IS NULL OR "last_error_code" ~ '^[A-Z0-9_]{1,80}$'
  )
);

CREATE TABLE "transactional_email_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "outbox_id" uuid NOT NULL,
  "attempt_number" integer NOT NULL,
  "result" "transactional_email_attempt_result" NOT NULL,
  "provider_message_id" varchar(160),
  "error_code" varchar(80),
  "attempted_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "transactional_email_attempts_number_unique"
    UNIQUE ("outbox_id", "attempt_number"),
  CONSTRAINT "transactional_email_attempts_outbox_id_outbox_id_fk"
    FOREIGN KEY ("outbox_id") REFERENCES "transactional_email_outbox"("id") ON DELETE RESTRICT,
  CONSTRAINT "transactional_email_attempts_number_valid" CHECK (
    "attempt_number" BETWEEN 1 AND 8
  ),
  CONSTRAINT "transactional_email_attempts_result_consistent" CHECK (
    ("result" = 'accepted' AND "provider_message_id" IS NOT NULL
      AND "error_code" IS NULL)
    OR ("result" <> 'accepted' AND "provider_message_id" IS NULL
      AND "error_code" IS NOT NULL)
  ),
  CONSTRAINT "transactional_email_attempts_error_code_format" CHECK (
    "error_code" IS NULL OR "error_code" ~ '^[A-Z0-9_]{1,80}$'
  )
);

CREATE UNIQUE INDEX "transactional_email_outbox_provider_message_unique"
  ON "transactional_email_outbox" ("provider_message_id")
  WHERE "provider_message_id" IS NOT NULL;
CREATE INDEX "transactional_email_outbox_pending_idx"
  ON "transactional_email_outbox" ("status", "next_attempt_at", "created_at");
CREATE INDEX "transactional_email_outbox_order_idx"
  ON "transactional_email_outbox" ("order_id", "created_at");
CREATE INDEX "transactional_email_attempts_outbox_idx"
  ON "transactional_email_attempts" ("outbox_id", "attempted_at");

CREATE VIEW public."collab_transactional_email_events"
WITH (security_invoker = true) AS
SELECT
  md5('collab-transactional:' || event."order_id"::text || ':' || event."kind")::uuid AS "id",
  event."order_id", event."customer_user_id", event."order_status_history_id",
  event."payment_status_event_id", event."kind"::public."transactional_email_kind" AS "kind",
  event."event_at"
FROM (
  SELECT
    orders."id" AS "order_id", orders."customer_user_id",
    history."id" AS "order_status_history_id", NULL::uuid AS "payment_status_event_id",
    history."created_at" AS "event_at",
    CASE
      WHEN history."next_status" = 'awaiting_payment'
        AND (history."previous_status" IS NULL OR history."previous_status" = 'initiated')
        THEN 'order_awaiting_payment'
      WHEN history."next_status" = 'paid' AND history."previous_status" = 'awaiting_payment'
        AND orders."paid_at" IS NOT NULL THEN 'payment_confirmed'
      WHEN history."next_status" = 'cancelled'
        AND history."previous_status" IN ('initiated', 'awaiting_payment')
        THEN 'order_cancelled'
      WHEN history."next_status" = 'preparing_shipment' AND history."previous_status" = 'paid'
        THEN 'order_preparing'
      WHEN history."next_status" = 'shipped' AND history."previous_status" = 'preparing_shipment'
        THEN 'order_shipped'
      WHEN history."next_status" = 'delivered' AND history."previous_status" = 'shipped'
        THEN 'order_delivered'
    END AS "kind"
  FROM public."order_status_history" history
  JOIN public."orders" orders ON orders."id" = history."order_id"
  UNION ALL
  SELECT
    orders."id", orders."customer_user_id", NULL::uuid, history."id", history."created_at",
    CASE
      WHEN history."normalized_status" IN ('rejected', 'cancelled') THEN 'payment_not_completed'
      WHEN history."normalized_status" = 'refunded' THEN 'refund_confirmed'
    END
  FROM public."payment_status_events" history
  JOIN public."payment_attempts" attempt ON attempt."id" = history."payment_attempt_id"
  JOIN public."orders" orders ON orders."id" = attempt."order_id"
  JOIN public."payment_webhook_events" webhook ON webhook."id" = history."webhook_event_id"
    AND webhook."payment_attempt_id" = history."payment_attempt_id"
  WHERE history."source" = 'webhook'
    AND webhook."event_type" = 'payment'
    AND webhook."processing_status" = 'processed'
    AND webhook."processed_at" IS NOT NULL
) event
WHERE event."kind" IS NOT NULL;

CREATE FUNCTION "collab_enqueue_transactional_email_event"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  order_history_id uuid;
  payment_history_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'order_status_history' THEN
    order_history_id := NEW."id";
  ELSE
    payment_history_id := NEW."id";
  END IF;

  INSERT INTO public."transactional_email_outbox" (
    "id", "order_id", "customer_user_id", "order_status_history_id",
    "payment_status_event_id", "kind"
  )
  SELECT "id", "order_id", "customer_user_id", "order_status_history_id",
    "payment_status_event_id", "kind"
  FROM public."collab_transactional_email_events"
  WHERE "order_status_history_id" = order_history_id
    OR "payment_status_event_id" = payment_history_id
  ON CONFLICT ("order_id", "kind") DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "order_status_history_enqueue_transactional_email"
  AFTER INSERT ON "order_status_history"
  FOR EACH ROW EXECUTE FUNCTION "collab_enqueue_transactional_email_event"();

-- Payments write the status event before marking its webhook processed.
CREATE CONSTRAINT TRIGGER "payment_status_events_enqueue_transactional_email"
  AFTER INSERT ON "payment_status_events"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW."source" = 'webhook' AND NEW."normalized_status" IN ('rejected', 'cancelled', 'refunded'))
  EXECUTE FUNCTION "collab_enqueue_transactional_email_event"();

CREATE FUNCTION "collab_validate_transactional_email_outbox"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'transactional email outbox records cannot be deleted';
  END IF;

  IF ROW(
    NEW."id", NEW."order_id", NEW."customer_user_id", NEW."order_status_history_id",
    NEW."payment_status_event_id", NEW."kind", NEW."created_at"
  ) IS DISTINCT FROM ROW(
    OLD."id", OLD."order_id", OLD."customer_user_id", OLD."order_status_history_id",
    OLD."payment_status_event_id", OLD."kind", OLD."created_at"
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'transactional email event identity is immutable';
  END IF;

  IF OLD."status" IN ('accepted', 'failed', 'reconciliation_required') THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'terminal transactional email state is immutable';
  END IF;

  IF NEW."status" <> OLD."status" AND NOT (
    (OLD."status" IN ('pending', 'retry_scheduled') AND NEW."status" = 'processing')
    OR (OLD."status" = 'processing' AND NEW."status" IN (
      'accepted', 'retry_scheduled', 'failed', 'reconciliation_required'
    ))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'invalid transactional email status transition';
  END IF;

  IF NEW."status" = 'processing' AND (
    NEW."attempts_count" <> OLD."attempts_count" + 1
    OR NEW."processing_started_at" IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'transactional email claim must advance one attempt';
  END IF;

  IF NEW."status" <> 'processing'
    AND NEW."attempts_count" <> OLD."attempts_count"
  THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'transactional email attempts can change only when claimed';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION "collab_prevent_transactional_email_attempt_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514',
    MESSAGE = 'transactional email attempts are append-only';
END;
$$;

CREATE TRIGGER "transactional_email_outbox_validate_mutation"
  BEFORE UPDATE OR DELETE ON "transactional_email_outbox"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_transactional_email_outbox"();
CREATE TRIGGER "transactional_email_outbox_set_updated_at"
  BEFORE UPDATE ON "transactional_email_outbox"
  FOR EACH ROW EXECUTE FUNCTION "collab_set_updated_at"();
CREATE TRIGGER "transactional_email_attempts_append_only"
  BEFORE UPDATE OR DELETE ON "transactional_email_attempts"
  FOR EACH ROW EXECUTE FUNCTION "collab_prevent_transactional_email_attempt_mutation"();

COMMENT ON TABLE "transactional_email_outbox" IS
  'Private transactional notification outbox; accepted by a provider does not mean delivered.';
COMMENT ON TABLE "transactional_email_attempts" IS
  'Append-only provider attempt audit without message bodies or recipient addresses.';
