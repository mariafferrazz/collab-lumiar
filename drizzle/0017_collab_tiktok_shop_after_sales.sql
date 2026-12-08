CREATE TABLE tiktok_after_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL,
  external_order_id varchar(160) NOT NULL,
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  kind varchar(16) NOT NULL CHECK (kind IN ('cancellation', 'return')),
  external_case_id varchar(160) NOT NULL CHECK (external_case_id ~ '^[0-9]+$'),
  external_status varchar(80) NOT NULL,
  external_type varchar(32) NOT NULL,
  external_updated_at timestamptz NOT NULL,
  next_return_id varchar(160),
  refund_total_in_cents bigint CHECK (refund_total_in_cents >= 0),
  refund_issue varchar(40),
  should_replenish_stock boolean,
  FOREIGN KEY (connection_id, external_order_id)
    REFERENCES sales_channel_orders (connection_id, external_order_id) ON DELETE RESTRICT,
  UNIQUE (connection_id, kind, external_case_id)
);
CREATE INDEX tiktok_after_sales_order_idx ON tiktok_after_sales (order_id, external_updated_at DESC);

CREATE TABLE tiktok_after_sale_items (
  after_sale_id uuid NOT NULL REFERENCES tiktok_after_sales (id) ON DELETE RESTRICT,
  order_item_id uuid NOT NULL REFERENCES order_items (id) ON DELETE RESTRICT,
  external_line_id varchar(160) CHECK (external_line_id ~ '^[0-9]+$'),
  refund_in_cents bigint CHECK (refund_in_cents >= 0),
  PRIMARY KEY (after_sale_id, order_item_id),
  UNIQUE (after_sale_id, external_line_id)
);
CREATE INDEX tiktok_after_sale_items_order_item_idx ON tiktok_after_sale_items (order_item_id);

CREATE TABLE tiktok_after_sale_refunds (
  after_sale_id uuid PRIMARY KEY REFERENCES tiktok_after_sales (id) ON DELETE RESTRICT,
  amount_in_cents bigint NOT NULL CHECK (amount_in_cents > 0),
  confirmed_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER tiktok_after_sale_refunds_append_only BEFORE UPDATE OR DELETE ON tiktok_after_sale_refunds
  FOR EACH ROW EXECUTE FUNCTION collab_prevent_order_append_only_mutation();

CREATE TABLE tiktok_after_sale_stock_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  after_sale_id uuid NOT NULL,
  order_item_id uuid NOT NULL UNIQUE,
  actor_id uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  disposition varchar(20) NOT NULL CHECK (disposition IN ('released', 'restocked', 'unfit')),
  evidence varchar(200),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (after_sale_id, order_item_id) REFERENCES tiktok_after_sale_items ON DELETE RESTRICT,
  CHECK ((actor_id IS NULL AND evidence IS NULL AND disposition = 'released')
    OR (actor_id IS NOT NULL AND evidence IS NOT NULL AND length(btrim(evidence)) >= 5))
);
CREATE TRIGGER tiktok_after_sale_stock_decisions_append_only BEFORE UPDATE OR DELETE ON tiktok_after_sale_stock_decisions
  FOR EACH ROW EXECUTE FUNCTION collab_prevent_order_append_only_mutation();

ALTER TABLE stock_movements
  ADD COLUMN after_sale_stock_decision_id uuid REFERENCES tiktok_after_sale_stock_decisions (id) ON DELETE RESTRICT,
  DROP CONSTRAINT stock_movements_kind_check,
  ADD CONSTRAINT stock_movements_kind_check CHECK (kind IN (
    'opening', 'site_available', 'site_reserved', 'site_released', 'site_expired', 'site_consumed',
    'tiktok_allocated', 'tiktok_settled', 'tiktok_reserved', 'tiktok_released', 'tiktok_order_consumed',
    'tiktok_return_restocked', 'tiktok_after_sale_unfit'
  ));
CREATE UNIQUE INDEX stock_movements_after_sale_stock_decision_unique ON stock_movements (after_sale_stock_decision_id)
  WHERE after_sale_stock_decision_id IS NOT NULL;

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
    INSERT INTO stock_movements (variation_id, command_id, reservation_id, after_sale_stock_decision_id, kind, tiktok_held_delta)
    VALUES (NEW.variation_id, NULLIF(current_setting('collab.stock_command_id', true), '')::uuid,
      NULLIF(current_setting('collab.tiktok_stock_reservation_id', true), '')::uuid,
      NULLIF(current_setting('collab.tiktok_after_sale_stock_decision', true), '')::uuid,
      CASE WHEN NULLIF(current_setting('collab.tiktok_after_sale_stock_decision', true), '') IS NOT NULL
        THEN CASE WHEN delta > 0 THEN 'tiktok_return_restocked' ELSE 'tiktok_after_sale_unfit' END
        WHEN delta > 0 THEN 'tiktok_allocated'
        WHEN NULLIF(current_setting('collab.tiktok_stock_reservation_id', true), '') IS NOT NULL THEN 'tiktok_order_consumed'
        ELSE 'tiktok_settled' END, delta);
  END IF;
  RETURN NEW;
END;
$$;
