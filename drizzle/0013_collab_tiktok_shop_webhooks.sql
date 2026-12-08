ALTER TABLE "sales_channel_orders" ADD COLUMN "webhook_updated_at" timestamptz;
ALTER TABLE "sales_channel_sync_state" ADD COLUMN "reconcile_requested_at" timestamptz;
ALTER TABLE "tiktok_shop_authorizations" ADD COLUMN "authorized_at" timestamptz;

CREATE TABLE "tiktok_shop_webhook_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "environment" varchar(16) NOT NULL,
  "external_shop_id" varchar(160),
  "delivery_key" varchar(180) NOT NULL,
  "event_type" integer NOT NULL,
  "event_at" timestamptz NOT NULL,
  "resource_id" varchar(160),
  "resource_updated_at" timestamptz,
  "payload_sha256" varchar(64) NOT NULL,
  "status" varchar(20) NOT NULL DEFAULT 'pending',
  "attempts_count" integer NOT NULL DEFAULT 0,
  "next_attempt_at" timestamptz NOT NULL DEFAULT now(),
  "processing_started_at" timestamptz,
  "completed_at" timestamptz,
  "last_error_code" varchar(64),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "tiktok_webhook_environment" CHECK ("environment" IN ('sandbox', 'production')),
  CONSTRAINT "tiktok_webhook_event_type" CHECK ("event_type" > 0),
  CONSTRAINT "tiktok_webhook_payload_sha256" CHECK ("payload_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "tiktok_webhook_attempts_nonnegative" CHECK ("attempts_count" >= 0),
  CONSTRAINT "tiktok_webhook_status" CHECK ("status" IN ('pending', 'processing', 'retry_scheduled', 'processed', 'ignored', 'failed')),
  CONSTRAINT "tiktok_webhook_processing_lease" CHECK (("status" = 'processing') = ("processing_started_at" IS NOT NULL)),
  CONSTRAINT "tiktok_webhook_completion" CHECK (("status" IN ('processed', 'ignored', 'failed')) = ("completed_at" IS NOT NULL))
);

CREATE UNIQUE INDEX "tiktok_webhook_delivery_unique"
  ON "tiktok_shop_webhook_events" ("environment", COALESCE("external_shop_id", ''), "delivery_key");

CREATE INDEX "tiktok_webhook_ready_idx"
  ON "tiktok_shop_webhook_events" ("environment", "external_shop_id", "next_attempt_at", "created_at", "id")
  WHERE "status" IN ('pending', 'retry_scheduled');

CREATE INDEX "tiktok_webhook_interrupted_idx"
  ON "tiktok_shop_webhook_events" ("environment", "external_shop_id", "processing_started_at")
  WHERE "status" = 'processing';
