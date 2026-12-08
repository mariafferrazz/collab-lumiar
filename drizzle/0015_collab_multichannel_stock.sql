CREATE TABLE "stock_channel_policies" (
  "variation_id" uuid PRIMARY KEY REFERENCES "product_variations" ("id") ON DELETE RESTRICT,
  "exclusive_channel" varchar(16) NOT NULL CHECK ("exclusive_channel" IN ('site', 'tiktok_shop'))
);

CREATE TABLE "stock_channel_commands" (
  "id" uuid PRIMARY KEY,
  "variation_id" uuid NOT NULL REFERENCES "product_variations" ("id") ON DELETE RESTRICT,
  "actor_id" uuid NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "kind" varchar(16) NOT NULL CHECK ("kind" IN ('policy', 'allocate', 'drain', 'settle')),
  "request_sha256" varchar(64) NOT NULL CHECK ("request_sha256" ~ '^[a-f0-9]{64}$'),
  "evidence" varchar(200),
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "stock_channel_commands_variation_idx" ON "stock_channel_commands" ("variation_id");

CREATE TABLE "tiktok_stock_allocations" (
  "variation_id" uuid PRIMARY KEY REFERENCES "product_variations" ("id") ON DELETE RESTRICT,
  "allocation_id" uuid NOT NULL UNIQUE REFERENCES "stock_channel_commands" ("id") ON DELETE RESTRICT,
  "connection_id" uuid NOT NULL,
  "warehouse_id" varchar(160) NOT NULL CHECK ("warehouse_id" ~ '^[0-9]+$'),
  "held_quantity" integer NOT NULL CHECK ("held_quantity" BETWEEN 0 AND 999999),
  "state" varchar(20) NOT NULL CHECK ("state" IN ('pending_publish', 'live', 'pending_drain', 'drained', 'review', 'closed')),
  "claim_id" uuid,
  "claimed_at" timestamptz,
  "positive_write_started" boolean NOT NULL DEFAULT false,
  "attempts" integer NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  "next_attempt_at" timestamptz NOT NULL DEFAULT now(),
  "observed_available" bigint CHECK ("observed_available" >= 0),
  "observed_committed" bigint CHECK ("observed_committed" >= 0),
  "observed_at" timestamptz,
  "divergence" varchar(48),
  CONSTRAINT "tiktok_stock_allocation_sku_fk" FOREIGN KEY ("connection_id", "variation_id")
    REFERENCES "sales_channel_skus" ("connection_id", "variation_id") ON DELETE RESTRICT,
  CONSTRAINT "tiktok_stock_allocation_hold" CHECK (("state" = 'closed') = ("held_quantity" = 0)),
  CONSTRAINT "tiktok_stock_allocation_claim" CHECK (
    ("claim_id" IS NULL) = ("claimed_at" IS NULL)
    AND (NOT "positive_write_started" OR ("claim_id" IS NOT NULL AND "state" = 'pending_publish'))
  ),
  CONSTRAINT "tiktok_stock_allocation_observation" CHECK (
    num_nonnulls("observed_available", "observed_committed", "observed_at") IN (0, 3)
  )
);
CREATE INDEX "tiktok_stock_allocations_work_idx" ON "tiktok_stock_allocations" ("connection_id", "next_attempt_at", "variation_id")
  WHERE "state" <> 'closed';

CREATE TABLE "stock_movements" (
  "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "variation_id" uuid NOT NULL REFERENCES "product_variations" ("id") ON DELETE RESTRICT,
  "command_id" uuid REFERENCES "stock_channel_commands" ("id") ON DELETE RESTRICT,
  "reservation_id" uuid REFERENCES "stock_reservations" ("id") ON DELETE RESTRICT,
  "kind" varchar(24) NOT NULL CHECK ("kind" IN ('opening', 'site_available', 'site_reserved', 'site_released', 'site_expired', 'site_consumed', 'tiktok_allocated', 'tiktok_settled')),
  "site_available_delta" bigint NOT NULL DEFAULT 0,
  "site_reserved_delta" bigint NOT NULL DEFAULT 0,
  "tiktok_held_delta" bigint NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "stock_movements_nonzero" CHECK ("kind" = 'opening' OR num_nonnulls(
    NULLIF("site_available_delta", 0), NULLIF("site_reserved_delta", 0), NULLIF("tiktok_held_delta", 0)
  ) > 0)
);
CREATE INDEX "stock_movements_variation_idx" ON "stock_movements" ("variation_id", "id");

INSERT INTO "stock_movements" ("variation_id", "kind", "site_available_delta", "site_reserved_delta")
SELECT v.id, 'opening', v.available_quantity, COALESCE(
  (SELECT sum(r.quantity) FROM stock_reservations r WHERE r.variation_id = v.id AND r.status = 'active'), 0)
FROM product_variations v;

CREATE VIEW "stock_balances" AS
SELECT v.id AS variation_id, v.available_quantity AS site_available,
  COALESCE(r.quantity, 0) AS site_reserved, COALESCE(a.held_quantity, 0) AS tiktok_held,
  v.available_quantity + COALESCE(r.quantity, 0) + COALESCE(a.held_quantity, 0) AS physical_quantity,
  p.exclusive_channel
FROM product_variations v
LEFT JOIN LATERAL (
  SELECT sum(quantity) AS quantity FROM stock_reservations
  WHERE variation_id = v.id AND status = 'active'
) r ON true
LEFT JOIN tiktok_stock_allocations a ON a.variation_id = v.id
LEFT JOIN stock_channel_policies p ON p.variation_id = v.id;

CREATE INDEX "stock_reservations_active_variation_idx"
  ON "stock_reservations" ("variation_id") WHERE "status" = 'active';

CREATE FUNCTION "collab_assert_stock_exclusivity"(
  sku uuid, site_free integer, held_override integer DEFAULT NULL, channel_override varchar DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  channel varchar;
  active_site bigint;
  held integer;
BEGIN
  SELECT COALESCE(channel_override, (SELECT exclusive_channel FROM stock_channel_policies WHERE variation_id = sku))
    INTO channel;
  IF channel IS NULL THEN RETURN; END IF;
  SELECT COALESCE(sum(quantity), 0) INTO active_site FROM stock_reservations
    WHERE variation_id = sku AND status = 'active';
  held := COALESCE(held_override, (SELECT held_quantity FROM tiktok_stock_allocations WHERE variation_id = sku), 0);
  IF site_free + active_site + held > 1
    OR (channel = 'site' AND held > 0)
    OR (channel = 'tiktok_shop' AND site_free + active_site > 0) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_exclusivity', MESSAGE = 'Exclusive stock must have at most one unit in its assigned channel.';
  END IF;
END;
$$;

CREATE FUNCTION "collab_log_site_available"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE delta integer;
BEGIN
  delta := CASE WHEN TG_OP = 'INSERT' THEN NEW.available_quantity ELSE NEW.available_quantity - OLD.available_quantity END;
  IF delta <> 0 THEN
    PERFORM collab_assert_stock_exclusivity(NEW.id, NEW.available_quantity);
    INSERT INTO stock_movements (variation_id, command_id, kind, site_available_delta)
    VALUES (NEW.id, NULLIF(current_setting('collab.stock_command_id', true), '')::uuid, 'site_available', delta);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "product_variations_log_stock" AFTER INSERT OR UPDATE OF available_quantity ON "product_variations"
  FOR EACH ROW EXECUTE FUNCTION "collab_log_site_available"();

CREATE FUNCTION "collab_log_site_reservation"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  site_free integer;
  delta integer;
  movement_kind varchar;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN
    delta := NEW.quantity;
    movement_kind := 'site_reserved';
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status <> 'active' THEN
    delta := -NEW.quantity;
    movement_kind := 'site_' || NEW.status::text;
  ELSE
    RETURN NEW;
  END IF;
  SELECT available_quantity INTO site_free FROM product_variations WHERE id = NEW.variation_id FOR NO KEY UPDATE;
  PERFORM collab_assert_stock_exclusivity(NEW.variation_id, site_free);
  INSERT INTO stock_movements (variation_id, reservation_id, kind, site_reserved_delta)
  VALUES (NEW.variation_id, NEW.id, movement_kind, delta);
  RETURN NEW;
END;
$$;
CREATE TRIGGER "stock_reservations_log_stock" AFTER INSERT OR UPDATE OF status ON "stock_reservations"
  FOR EACH ROW EXECUTE FUNCTION "collab_log_site_reservation"();

CREATE FUNCTION "collab_log_tiktok_allocation"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  site_free integer;
  delta integer;
BEGIN
  delta := CASE WHEN TG_OP = 'INSERT' THEN NEW.held_quantity ELSE NEW.held_quantity - OLD.held_quantity END;
  IF delta <> 0 THEN
    SELECT available_quantity INTO site_free FROM product_variations WHERE id = NEW.variation_id FOR NO KEY UPDATE;
    PERFORM collab_assert_stock_exclusivity(NEW.variation_id, site_free, NEW.held_quantity);
    INSERT INTO stock_movements (variation_id, command_id, kind, tiktok_held_delta)
    VALUES (NEW.variation_id, NULLIF(current_setting('collab.stock_command_id', true), '')::uuid,
      CASE WHEN delta > 0 THEN 'tiktok_allocated' ELSE 'tiktok_settled' END, delta);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "tiktok_stock_allocations_log_stock" AFTER INSERT OR UPDATE OF held_quantity ON "tiktok_stock_allocations"
  FOR EACH ROW EXECUTE FUNCTION "collab_log_tiktok_allocation"();

CREATE FUNCTION "collab_validate_stock_policy"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE site_free integer;
BEGIN
  SELECT available_quantity INTO site_free FROM product_variations WHERE id = NEW.variation_id FOR NO KEY UPDATE;
  PERFORM collab_assert_stock_exclusivity(NEW.variation_id, site_free, NULL, NEW.exclusive_channel);
  RETURN NEW;
END;
$$;
CREATE TRIGGER "stock_channel_policies_validate" BEFORE INSERT OR UPDATE ON "stock_channel_policies"
  FOR EACH ROW EXECUTE FUNCTION "collab_validate_stock_policy"();

CREATE TRIGGER "stock_movements_append_only" BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION "collab_prevent_order_append_only_mutation"();
