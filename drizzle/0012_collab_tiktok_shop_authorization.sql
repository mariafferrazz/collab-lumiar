CREATE TABLE "tiktok_shop_authorization_states" (
  "state_hash" varchar(64) PRIMARY KEY,
  "session_id" uuid NOT NULL REFERENCES "session" ("id") ON DELETE CASCADE,
  "environment" varchar(16) NOT NULL,
  "external_shop_id" varchar(160) NOT NULL,
  "expires_at" timestamptz NOT NULL,
  CONSTRAINT "tiktok_shop_state_hash_format" CHECK ("state_hash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "tiktok_shop_state_environment" CHECK ("environment" IN ('sandbox', 'production')),
  CONSTRAINT "tiktok_shop_state_shop_id_format" CHECK ("external_shop_id" ~ '^[0-9]+$')
);

CREATE INDEX "tiktok_shop_states_session_idx" ON "tiktok_shop_authorization_states" ("session_id");
CREATE INDEX "tiktok_shop_states_expires_idx" ON "tiktok_shop_authorization_states" ("expires_at");

CREATE TABLE "tiktok_shop_authorizations" (
  "connection_id" uuid PRIMARY KEY REFERENCES "sales_channel_connections" ("id") ON DELETE RESTRICT,
  "sealed_credentials" text,
  "shop_name" varchar(160),
  "access_expires_at" timestamptz,
  "refresh_expires_at" timestamptz,
  "checked_at" timestamptz,
  "operation_id" uuid,
  "operation_until" timestamptz,
  "operation_kind" varchar(16),
  CONSTRAINT "tiktok_shop_credentials_complete" CHECK (
    num_nonnulls("sealed_credentials", "shop_name", "access_expires_at", "refresh_expires_at") IN (0, 4)
  ),
  CONSTRAINT "tiktok_shop_operation_complete" CHECK (
    num_nonnulls("operation_id", "operation_until", "operation_kind") IN (0, 3)
  ),
  CONSTRAINT "tiktok_shop_operation_kind" CHECK ("operation_kind" IN ('authorize', 'verify', 'refresh'))
);
