ALTER TABLE orders
  ALTER COLUMN customer_user_id DROP NOT NULL,
  ALTER COLUMN recipient_name DROP NOT NULL,
  ALTER COLUMN postal_code DROP NOT NULL,
  ALTER COLUMN street DROP NOT NULL,
  ALTER COLUMN number DROP NOT NULL,
  ALTER COLUMN neighborhood DROP NOT NULL,
  ALTER COLUMN city DROP NOT NULL,
  ALTER COLUMN state_code DROP NOT NULL,
  DROP CONSTRAINT orders_address_snapshot_complete,
  DROP CONSTRAINT orders_amounts_valid,
  DROP CONSTRAINT orders_reservation_required_while_waiting,
  DROP CONSTRAINT orders_payment_confirmation_complete,
  ADD CONSTRAINT orders_address_snapshot_complete CHECK (
    customer_user_id IS NULL OR (
      num_nonnulls(recipient_name, postal_code, street, number, neighborhood, city, state_code) = 7
      AND least(char_length(btrim(recipient_name)), char_length(btrim(street)),
        char_length(btrim(number)), char_length(btrim(neighborhood)), char_length(btrim(city))) > 0
    )
  ),
  ADD CONSTRAINT orders_amounts_valid CHECK (
    (customer_user_id IS NOT NULL AND merchandise_subtotal_in_cents > 0
      AND (shipping_amount_in_cents IS NULL OR shipping_amount_in_cents >= 0)
      AND (total_amount_in_cents IS NULL OR (
        shipping_amount_in_cents IS NOT NULL AND total_amount_in_cents = merchandise_subtotal_in_cents + shipping_amount_in_cents
      )))
    OR (customer_user_id IS NULL AND merchandise_subtotal_in_cents >= 0
      AND shipping_amount_in_cents IS NOT NULL AND shipping_amount_in_cents >= 0
      AND total_amount_in_cents IS NOT NULL AND total_amount_in_cents >= 0)
  ),
  ADD CONSTRAINT orders_reservation_required_while_waiting CHECK (
    customer_user_id IS NULL OR status <> 'awaiting_payment' OR reservation_expires_at IS NOT NULL
  ),
  ADD CONSTRAINT orders_payment_confirmation_complete CHECK (
    customer_user_id IS NULL OR status NOT IN ('paid', 'preparing_shipment', 'shipped', 'delivered') OR (
      total_amount_in_cents IS NOT NULL AND payment_provider IS NOT NULL AND btrim(payment_provider) <> ''
      AND payment_reference IS NOT NULL AND btrim(payment_reference) <> '' AND paid_at IS NOT NULL
    )
  ),
  ADD CONSTRAINT orders_marketplace_ownership CHECK (
    (customer_user_id IS NOT NULL AND payment_provider IS DISTINCT FROM 'tiktok_shop')
    OR (customer_user_id IS NULL AND payment_provider IS NOT DISTINCT FROM 'tiktok_shop'
      AND address_id IS NULL AND payment_reference IS NULL AND reservation_expires_at IS NULL
      AND country_code = 'BR')
  );

ALTER TABLE order_items
  ADD COLUMN external_line_item_id varchar(160),
  ALTER COLUMN pricing_scenario_id DROP NOT NULL,
  ALTER COLUMN financial_policy_code DROP NOT NULL,
  ALTER COLUMN financial_policy_version DROP NOT NULL,
  ALTER COLUMN financial_calculation_version DROP NOT NULL,
  DROP CONSTRAINT order_items_order_variation_unique,
  DROP CONSTRAINT order_items_snapshot_not_blank,
  DROP CONSTRAINT order_items_amounts_match,
  ADD CONSTRAINT order_items_snapshot_not_blank CHECK (
    least(char_length(btrim(product_name)), char_length(btrim(artist_name)), char_length(btrim(sku))) > 0
    AND (external_line_item_id IS NOT NULL OR (
      num_nonnulls(pricing_scenario_id, financial_policy_code, financial_policy_version, financial_calculation_version) = 4
      AND btrim(financial_policy_code) <> '' AND btrim(financial_calculation_version) <> ''
    ))
  ),
  ADD CONSTRAINT order_items_amounts_match CHECK (
    quantity > 0 AND (unit_price_in_cents > 0 OR (unit_price_in_cents = 0 AND external_line_item_id IS NOT NULL))
    AND subtotal_in_cents = unit_price_in_cents * quantity
  );
CREATE UNIQUE INDEX order_items_order_variation_unique ON order_items (order_id, variation_id)
  WHERE external_line_item_id IS NULL;
CREATE UNIQUE INDEX order_items_order_external_line_unique ON order_items (order_id, external_line_item_id)
  WHERE external_line_item_id IS NOT NULL;

ALTER TABLE order_status_history DROP CONSTRAINT order_status_history_source_allowed,
  ADD CONSTRAINT order_status_history_source_allowed CHECK (source IN ('system', 'customer', 'admin', 'payment_provider', 'tiktok_shop'));

ALTER TABLE sales_channel_orders
  ADD COLUMN external_status varchar(32) CHECK (
    external_status IN ('UNPAID', 'ON_HOLD', 'AWAITING_SHIPMENT', 'PARTIALLY_SHIPPING', 'AWAITING_COLLECTION',
      'IN_TRANSIT', 'DELIVERED', 'COMPLETED', 'CANCELLED')
  ),
  ADD COLUMN import_requested_at timestamptz,
  ADD COLUMN imported_request_at timestamptz,
  ADD COLUMN import_next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN import_attempts integer NOT NULL DEFAULT 0 CHECK (import_attempts >= 0),
  ADD COLUMN import_claim_id uuid,
  ADD COLUMN import_claimed_at timestamptz,
  ADD COLUMN import_error varchar(64),
  ADD CONSTRAINT sales_channel_orders_import_lease CHECK ((import_claim_id IS NULL) = (import_claimed_at IS NULL));
UPDATE sales_channel_orders SET import_requested_at = now() WHERE webhook_updated_at IS NOT NULL AND order_id IS NULL;
CREATE INDEX sales_channel_orders_import_idx ON sales_channel_orders (connection_id, import_next_attempt_at, external_order_id)
  WHERE import_requested_at IS NOT NULL;

CREATE FUNCTION collab_queue_tiktok_order_import() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.webhook_updated_at IS NOT NULL AND EXISTS (
    SELECT 1 FROM sales_channel_connections WHERE id = NEW.connection_id AND channel_code = 'tiktok_shop'
  ) THEN
    NEW.import_requested_at := clock_timestamp();
    NEW.import_next_attempt_at := NEW.import_requested_at;
    NEW.import_attempts := 0;
    NEW.import_error := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sales_channel_orders_request_import BEFORE INSERT OR UPDATE OF webhook_updated_at ON sales_channel_orders
  FOR EACH ROW EXECUTE FUNCTION collab_queue_tiktok_order_import();

CREATE FUNCTION collab_require_site_payment_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE id = NEW.order_id AND customer_user_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Marketplace orders cannot use site payment attempts';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER payment_attempts_require_site_order BEFORE INSERT OR UPDATE OF order_id ON payment_attempts
  FOR EACH ROW EXECUTE FUNCTION collab_require_site_payment_attempt();

CREATE OR REPLACE FUNCTION "collab_validate_order_transition"()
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

  IF OLD.customer_user_id IS NULL THEN
    IF current_setting('collab.tiktok_order_import', true) IS DISTINCT FROM 'verified'
      OR NEW.payment_provider IS DISTINCT FROM OLD.payment_provider
      OR NEW.shipping_amount_in_cents IS DISTINCT FROM OLD.shipping_amount_in_cents
      OR NEW.total_amount_in_cents IS DISTINCT FROM OLD.total_amount_in_cents THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Marketplace order requires a verified import and an immutable amount snapshot';
    END IF;
    RETURN NEW;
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

CREATE OR REPLACE FUNCTION "collab_validate_order_item_snapshot"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE id = NEW.order_id AND customer_user_id IS NULL) THEN
    IF NEW.external_line_item_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM sales_channel_orders o
      JOIN sales_channel_skus s ON s.connection_id = o.connection_id AND s.variation_id = NEW.variation_id
      JOIN products p ON p.id = s.product_id AND p.artist_id = NEW.artist_id
      WHERE o.order_id = NEW.order_id AND s.product_id = NEW.product_id
        AND s.external_sku_id = NEW.variation_snapshot->>'externalSkuId'
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'TikTok order item requires a mapped SKU';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.external_line_item_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Site order cannot contain external line items';
  END IF;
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

CREATE OR REPLACE FUNCTION "collab_record_order_status"()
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
    CASE WHEN NEW.customer_user_id IS NULL THEN 'tiktok_shop' ELSE 'system' END
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "collab_enqueue_transactional_email_event"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  order_history_id uuid;
  payment_history_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'order_status_history' THEN
    IF NEW.source = 'tiktok_shop' THEN RETURN NEW; END IF;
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

ALTER TABLE stock_movements ADD COLUMN tiktok_reserved_delta bigint NOT NULL DEFAULT 0,
  DROP CONSTRAINT stock_movements_kind_check,
  DROP CONSTRAINT stock_movements_nonzero,
  ADD CONSTRAINT stock_movements_kind_check CHECK (kind IN (
    'opening', 'site_available', 'site_reserved', 'site_released', 'site_expired', 'site_consumed',
    'tiktok_allocated', 'tiktok_settled', 'tiktok_reserved', 'tiktok_released', 'tiktok_order_consumed'
  )),
  ADD CONSTRAINT stock_movements_nonzero CHECK (kind = 'opening' OR num_nonnulls(
    NULLIF(site_available_delta, 0), NULLIF(site_reserved_delta, 0),
    NULLIF(tiktok_held_delta, 0), NULLIF(tiktok_reserved_delta, 0)
  ) > 0);

CREATE OR REPLACE VIEW stock_balances AS
SELECT v.id AS variation_id, v.available_quantity AS site_available,
  COALESCE(r.site, 0) AS site_reserved, COALESCE(a.held_quantity, 0) AS tiktok_held,
  v.available_quantity + COALESCE(r.site, 0) + COALESCE(a.held_quantity, 0) AS physical_quantity,
  p.exclusive_channel, COALESCE(r.tiktok, 0) AS tiktok_reserved,
  COALESCE(a.held_quantity, 0) - COALESCE(r.tiktok, 0) AS tiktok_available
FROM product_variations v
LEFT JOIN LATERAL (
  SELECT sum(r.quantity) FILTER (WHERE o.customer_user_id IS NOT NULL) AS site,
         sum(r.quantity) FILTER (WHERE o.customer_user_id IS NULL) AS tiktok
  FROM stock_reservations r JOIN orders o ON o.id = r.order_id
  WHERE r.variation_id = v.id AND r.status = 'active'
) r ON true
LEFT JOIN tiktok_stock_allocations a ON a.variation_id = v.id
LEFT JOIN stock_channel_policies p ON p.variation_id = v.id;

CREATE OR REPLACE FUNCTION "collab_assert_stock_exclusivity"(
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
  SELECT COALESCE(sum(quantity), 0) INTO active_site FROM stock_reservations r JOIN orders o ON o.id = r.order_id
    WHERE r.variation_id = sku AND r.status = 'active' AND o.customer_user_id IS NOT NULL;
  held := COALESCE(held_override, (SELECT held_quantity FROM tiktok_stock_allocations WHERE variation_id = sku), 0);
  IF site_free + active_site + held > 1
    OR (channel = 'site' AND held > 0)
    OR (channel = 'tiktok_shop' AND site_free + active_site > 0) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_exclusivity', MESSAGE = 'Exclusive stock must have at most one unit in its assigned channel.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION collab_log_site_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  site_free integer;
  delta integer;
  movement_kind varchar;
  marketplace boolean;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN
    delta := NEW.quantity;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status <> 'active' THEN
    delta := -NEW.quantity;
  ELSE
    RETURN NEW;
  END IF;
  SELECT available_quantity INTO site_free FROM product_variations WHERE id = NEW.variation_id FOR NO KEY UPDATE;
  SELECT customer_user_id IS NULL INTO marketplace FROM orders WHERE id = NEW.order_id;
  IF marketplace THEN
    IF delta > 0 AND NOT EXISTS (
      SELECT 1 FROM tiktok_stock_allocations a
      JOIN sales_channel_orders o ON o.connection_id = a.connection_id
      JOIN stock_balances b ON b.variation_id = a.variation_id
      WHERE a.variation_id = NEW.variation_id AND o.order_id = NEW.order_id
        AND b.tiktok_available >= 0
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'TikTok reservation requires sufficient allocated stock';
    END IF;
    INSERT INTO stock_movements (variation_id, reservation_id, kind, tiktok_reserved_delta)
    VALUES (NEW.variation_id, NEW.id,
      CASE WHEN delta > 0 THEN 'tiktok_reserved'
        WHEN NEW.status = 'consumed' THEN 'tiktok_order_consumed' ELSE 'tiktok_released' END, delta);
  ELSE
    movement_kind := CASE WHEN delta > 0 THEN 'site_reserved' ELSE 'site_' || NEW.status::text END;
    PERFORM collab_assert_stock_exclusivity(NEW.variation_id, site_free);
    INSERT INTO stock_movements (variation_id, reservation_id, kind, site_reserved_delta)
    VALUES (NEW.variation_id, NEW.id, movement_kind, delta);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "collab_log_tiktok_allocation"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  site_free integer;
  delta integer;
BEGIN
  delta := CASE WHEN TG_OP = 'INSERT' THEN NEW.held_quantity ELSE NEW.held_quantity - OLD.held_quantity END;
  IF delta <> 0 THEN
    IF NEW.held_quantity < (
      SELECT COALESCE(sum(r.quantity), 0) FROM stock_reservations r JOIN orders o ON o.id = r.order_id
      WHERE r.variation_id = NEW.variation_id AND r.status = 'active' AND o.customer_user_id IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'TikTok allocation must cover active marketplace reservations';
    END IF;
    SELECT available_quantity INTO site_free FROM product_variations WHERE id = NEW.variation_id FOR NO KEY UPDATE;
    PERFORM collab_assert_stock_exclusivity(NEW.variation_id, site_free, NEW.held_quantity);
    INSERT INTO stock_movements (variation_id, command_id, reservation_id, kind, tiktok_held_delta)
    VALUES (NEW.variation_id, NULLIF(current_setting('collab.stock_command_id', true), '')::uuid,
      NULLIF(current_setting('collab.tiktok_stock_reservation_id', true), '')::uuid,
      CASE WHEN delta > 0 THEN 'tiktok_allocated'
        WHEN NULLIF(current_setting('collab.tiktok_stock_reservation_id', true), '') IS NOT NULL THEN 'tiktok_order_consumed'
        ELSE 'tiktok_settled' END, delta);
  END IF;
  RETURN NEW;
END;
$$;
