ALTER TYPE transactional_email_kind ADD VALUE 'tiktok_order_eligible';
ALTER TYPE transactional_email_kind ADD VALUE 'tiktok_order_cancelled';
ALTER TYPE transactional_email_kind ADD VALUE 'tiktok_dispatch_due';
ALTER TYPE transactional_email_kind ADD VALUE 'tiktok_collection_due';
ALTER TYPE transactional_email_kind ADD VALUE 'tiktok_inventory_divergence';
ALTER TYPE transactional_email_kind ADD VALUE 'tiktok_sync_failure';
ALTER TYPE transactional_email_kind ADD VALUE 'tiktok_authorization_expiring';
ALTER TYPE transactional_email_status ADD VALUE 'suppressed';

ALTER TABLE transactional_email_outbox
  ALTER COLUMN order_id DROP NOT NULL,
  ALTER COLUMN customer_user_id DROP NOT NULL,
  ADD COLUMN tiktok_connection_id uuid REFERENCES sales_channel_connections (id) ON DELETE RESTRICT,
  ADD COLUMN tiktok_external_order_id varchar(160),
  ADD COLUMN tiktok_event_key varchar(180),
  ADD COLUMN tiktok_reference varchar(160),
  ADD COLUMN tiktok_reason varchar(80),
  ADD COLUMN tiktok_deadline_at timestamptz,
  DROP CONSTRAINT transactional_email_outbox_single_source,
  ADD CONSTRAINT transactional_email_outbox_single_source CHECK (
    (
      tiktok_connection_id IS NULL AND tiktok_external_order_id IS NULL AND tiktok_event_key IS NULL
      AND tiktok_reference IS NULL AND tiktok_reason IS NULL AND tiktok_deadline_at IS NULL
      AND left(kind::text, 7) <> 'tiktok_'
      AND order_id IS NOT NULL AND customer_user_id IS NOT NULL
      AND (order_status_history_id IS NOT NULL)::integer + (payment_status_event_id IS NOT NULL)::integer = 1
    )
    OR (
      tiktok_connection_id IS NOT NULL AND tiktok_event_key IS NOT NULL
      AND tiktok_event_key ~ '^[A-Za-z0-9:_-]+$'
      AND left(kind::text, 7) = 'tiktok_'
      AND order_id IS NULL AND customer_user_id IS NULL
      AND order_status_history_id IS NULL AND payment_status_event_id IS NULL
      AND (tiktok_reason IS NULL OR tiktok_reason ~ '^[A-Z0-9_]+$')
    )
  ),
  ADD CONSTRAINT transactional_email_outbox_tiktok_event_unique UNIQUE (tiktok_connection_id, kind, tiktok_event_key),
  ADD CONSTRAINT transactional_email_outbox_tiktok_order_fk FOREIGN KEY (tiktok_connection_id, tiktok_external_order_id)
    REFERENCES sales_channel_orders (connection_id, external_order_id) ON DELETE RESTRICT;

CREATE INDEX transactional_email_outbox_tiktok_order_idx
  ON transactional_email_outbox (tiktok_connection_id, tiktok_external_order_id)
  WHERE tiktok_external_order_id IS NOT NULL;

CREATE OR REPLACE FUNCTION collab_validate_transactional_email_outbox()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'transactional email outbox records cannot be deleted';
  END IF;

  IF ROW(NEW.id, NEW.order_id, NEW.customer_user_id, NEW.order_status_history_id,
      NEW.payment_status_event_id, NEW.kind, NEW.created_at, NEW.tiktok_connection_id,
      NEW.tiktok_external_order_id, NEW.tiktok_event_key, NEW.tiktok_reference, NEW.tiktok_reason)
    IS DISTINCT FROM ROW(OLD.id, OLD.order_id, OLD.customer_user_id, OLD.order_status_history_id,
      OLD.payment_status_event_id, OLD.kind, OLD.created_at, OLD.tiktok_connection_id,
      OLD.tiktok_external_order_id, OLD.tiktok_event_key, OLD.tiktok_reference, OLD.tiktok_reason) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'transactional email event identity is immutable';
  END IF;

  IF OLD.status IN ('accepted', 'failed', 'reconciliation_required') THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'terminal transactional email state is immutable';
  END IF;

  IF NEW.status <> OLD.status AND NOT (
    (OLD.status IN ('pending', 'retry_scheduled') AND NEW.status = 'processing')
    OR (OLD.status = 'processing' AND NEW.status IN (
      'accepted', 'retry_scheduled', 'failed', 'reconciliation_required'
    ))
    OR (OLD.tiktok_connection_id IS NOT NULL AND OLD.status IN ('pending', 'retry_scheduled')
      AND NEW.status = 'suppressed')
    OR (OLD.kind IN ('tiktok_order_eligible', 'tiktok_dispatch_due', 'tiktok_collection_due')
      AND OLD.status = 'suppressed' AND NEW.status = 'pending')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'invalid transactional email status transition';
  END IF;

  IF NEW.tiktok_deadline_at IS DISTINCT FROM OLD.tiktok_deadline_at
    AND NOT (OLD.kind IN ('tiktok_dispatch_due', 'tiktok_collection_due')
      AND OLD.status IN ('pending', 'retry_scheduled', 'suppressed')
      AND NEW.status IN ('pending', 'retry_scheduled')) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'transactional email deadline cannot change in this state';
  END IF;

  IF NEW.status = 'processing' AND (
    NEW.attempts_count <> OLD.attempts_count + 1 OR NEW.processing_started_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'transactional email claim must advance one attempt';
  END IF;

  IF NEW.status <> 'processing' AND NEW.attempts_count <> OLD.attempts_count THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'transactional email attempts can change only when claimed';
  END IF;

  RETURN NEW;
END;
$$;

ALTER TABLE sales_channel_orders
  ADD COLUMN notification_fulfillment_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN dispatch_sla_at timestamptz,
  ADD COLUMN collection_sla_at timestamptz;

CREATE FUNCTION collab_enqueue_tiktok_notification(
  connection uuid, event_kind text, event_key text, external_order text,
  reference text, reason text, deadline timestamptz, due timestamptz
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO transactional_email_outbox (
    id, kind, tiktok_connection_id, tiktok_external_order_id, tiktok_event_key,
    tiktok_reference, tiktok_reason, tiktok_deadline_at, next_attempt_at
  )
  SELECT
    md5('collab-tiktok:' || connection::text || ':' || event_kind || ':' || event_key)::uuid,
    event_kind::transactional_email_kind, connection, external_order, event_key,
    reference, reason, deadline, COALESCE(due, clock_timestamp())
  FROM sales_channel_connections
  WHERE id = connection AND channel_code = 'tiktok_shop'
  ON CONFLICT (tiktok_connection_id, kind, tiktok_event_key) DO UPDATE SET
    status = CASE WHEN transactional_email_outbox.status = 'suppressed'
      THEN 'pending'::transactional_email_status ELSE transactional_email_outbox.status END,
    next_attempt_at = CASE WHEN transactional_email_outbox.status = 'retry_scheduled'
        OR (transactional_email_outbox.status = 'suppressed' AND transactional_email_outbox.attempts_count > 0)
      THEN GREATEST(transactional_email_outbox.next_attempt_at, excluded.next_attempt_at)
      ELSE excluded.next_attempt_at END,
    tiktok_deadline_at = excluded.tiktok_deadline_at,
    last_error_code = CASE WHEN transactional_email_outbox.status = 'suppressed'
      THEN NULL ELSE transactional_email_outbox.last_error_code END
  WHERE (event_kind IN ('tiktok_order_eligible', 'tiktok_dispatch_due', 'tiktok_collection_due')
      AND transactional_email_outbox.status = 'suppressed')
    OR (event_kind IN ('tiktok_dispatch_due', 'tiktok_collection_due')
      AND transactional_email_outbox.status IN ('pending', 'retry_scheduled')
      AND transactional_email_outbox.tiktok_deadline_at IS DISTINCT FROM excluded.tiktok_deadline_at);
END;
$$;

CREATE FUNCTION collab_tiktok_order_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  eligible boolean;
  dispatch_at timestamptz;
  collection_at timestamptz;
BEGIN
  IF NEW.order_id IS NULL OR ROW(NEW.external_status, NEW.notification_fulfillment_eligible, NEW.dispatch_sla_at, NEW.collection_sla_at)
      IS NOT DISTINCT FROM ROW(OLD.external_status, OLD.notification_fulfillment_eligible, OLD.dispatch_sla_at, OLD.collection_sla_at) THEN
    RETURN NEW;
  END IF;
  eligible := NEW.notification_fulfillment_eligible AND NEW.external_status IN ('AWAITING_SHIPMENT', 'PARTIALLY_SHIPPING', 'AWAITING_COLLECTION');
  dispatch_at := CASE WHEN eligible AND NEW.external_status IN ('AWAITING_SHIPMENT', 'PARTIALLY_SHIPPING') THEN NEW.dispatch_sla_at END;
  collection_at := CASE WHEN eligible AND NEW.external_status = 'AWAITING_COLLECTION' THEN NEW.collection_sla_at END;

  UPDATE transactional_email_outbox SET status = 'suppressed', last_error_code = 'TIKTOK_EVENT_SUPERSEDED'
  WHERE tiktok_connection_id = NEW.connection_id AND tiktok_external_order_id = NEW.external_order_id
    AND status IN ('pending', 'retry_scheduled')
    AND ((kind = 'tiktok_dispatch_due' AND dispatch_at IS NULL)
      OR (kind = 'tiktok_collection_due' AND collection_at IS NULL)
      OR (kind = 'tiktok_order_eligible' AND NOT eligible));

  IF eligible THEN
    PERFORM collab_enqueue_tiktok_notification(NEW.connection_id, 'tiktok_order_eligible',
      NEW.external_order_id, NEW.external_order_id, NULL, NULL, NULL, NULL);
  END IF;
  IF NEW.external_status = 'CANCELLED' THEN
    PERFORM collab_enqueue_tiktok_notification(NEW.connection_id, 'tiktok_order_cancelled',
      'order:' || NEW.external_order_id, NEW.external_order_id, NULL, NULL, NULL, NULL);
  END IF;
  IF dispatch_at IS NOT NULL THEN
    PERFORM collab_enqueue_tiktok_notification(NEW.connection_id, 'tiktok_dispatch_due',
      NEW.external_order_id, NEW.external_order_id, NULL, NULL, dispatch_at, dispatch_at - interval '24 hours');
  END IF;
  IF collection_at IS NOT NULL THEN
    PERFORM collab_enqueue_tiktok_notification(NEW.connection_id, 'tiktok_collection_due',
      NEW.external_order_id, NEW.external_order_id, NULL, NULL, collection_at, collection_at - interval '24 hours');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tiktok_order_enqueue_notifications
  AFTER UPDATE OF external_status, notification_fulfillment_eligible, dispatch_sla_at, collection_sla_at ON sales_channel_orders
  FOR EACH ROW EXECUTE FUNCTION collab_tiktok_order_notifications();

CREATE FUNCTION collab_tiktok_stock_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_kind text;
BEGIN
  IF NEW.divergence IS NULL OR NEW.state = 'closed' THEN RETURN NEW; END IF;
  IF NEW.divergence = 'SYNC_FAILED' THEN
    IF NEW.state <> 'review' OR (OLD.state = 'review' AND OLD.divergence = NEW.divergence) THEN RETURN NEW; END IF;
    event_kind := 'tiktok_sync_failure';
  ELSIF NEW.divergence = 'UNCERTAIN_PUBLISH' THEN
    IF NEW.divergence IS NOT DISTINCT FROM OLD.divergence THEN RETURN NEW; END IF;
    event_kind := 'tiktok_sync_failure';
  ELSE
    IF NEW.divergence IS NOT DISTINCT FROM OLD.divergence THEN RETURN NEW; END IF;
    event_kind := 'tiktok_inventory_divergence';
  END IF;
  PERFORM collab_enqueue_tiktok_notification(NEW.connection_id, event_kind,
    'stock:' || NEW.allocation_id::text || ':' || gen_random_uuid()::text,
    NULL, NEW.variation_id::text, NEW.divergence, NULL, NULL);
  RETURN NEW;
END;
$$;
CREATE TRIGGER tiktok_stock_enqueue_notifications
  AFTER UPDATE OF divergence, attempts ON tiktok_stock_allocations
  FOR EACH ROW EXECUTE FUNCTION collab_tiktok_stock_notifications();

CREATE FUNCTION collab_tiktok_sync_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.last_error_code IS NOT NULL AND NEW.last_error_code IS DISTINCT FROM OLD.last_error_code THEN
    PERFORM collab_enqueue_tiktok_notification(NEW.connection_id, 'tiktok_sync_failure',
      'sync:' || NEW.resource || ':' || gen_random_uuid()::text,
      NULL, NEW.resource, NEW.last_error_code, NULL, NULL);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tiktok_sync_enqueue_notifications
  AFTER UPDATE OF last_error_code ON sales_channel_sync_state
  FOR EACH ROW EXECUTE FUNCTION collab_tiktok_sync_notifications();

CREATE FUNCTION collab_tiktok_import_failure_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.import_attempts >= 5 AND NEW.import_error IS NOT NULL
    AND OLD.import_claim_id IS NOT NULL AND NEW.import_claim_id IS NULL THEN
    PERFORM collab_enqueue_tiktok_notification(NEW.connection_id, 'tiktok_sync_failure',
      'import:' || gen_random_uuid()::text,
      NEW.external_order_id, 'orders', NEW.import_error, NULL, NULL);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tiktok_import_enqueue_failure_notifications
  AFTER UPDATE OF import_error ON sales_channel_orders
  FOR EACH ROW EXECUTE FUNCTION collab_tiktok_import_failure_notifications();

CREATE FUNCTION collab_tiktok_webhook_failure_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE connection uuid;
BEGIN
  IF NEW.status <> 'failed' OR OLD.status = 'failed' THEN RETURN NEW; END IF;
  SELECT id INTO connection FROM sales_channel_connections
    WHERE channel_code = 'tiktok_shop' AND environment = NEW.environment AND external_shop_id = NEW.external_shop_id;
  IF connection IS NOT NULL THEN
    PERFORM collab_enqueue_tiktok_notification(connection, 'tiktok_sync_failure',
      'webhook:' || NEW.id::text, NULL, 'webhooks', NEW.last_error_code, NULL, NULL);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tiktok_webhook_enqueue_failure_notifications
  AFTER UPDATE OF status ON tiktok_shop_webhook_events
  FOR EACH ROW EXECUTE FUNCTION collab_tiktok_webhook_failure_notifications();

CREATE FUNCTION collab_tiktok_suppress_authorization_reminders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.authorized_at IS DISTINCT FROM OLD.authorized_at
    OR (OLD.sealed_credentials IS NOT NULL AND NEW.sealed_credentials IS NULL) THEN
    UPDATE transactional_email_outbox SET status = 'suppressed', last_error_code = 'TIKTOK_EVENT_SUPERSEDED'
    WHERE tiktok_connection_id = NEW.connection_id AND kind = 'tiktok_authorization_expiring'
      AND status IN ('pending', 'retry_scheduled');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tiktok_authorization_suppress_notifications
  AFTER UPDATE OF authorized_at, sealed_credentials ON tiktok_shop_authorizations
  FOR EACH ROW EXECUTE FUNCTION collab_tiktok_suppress_authorization_reminders();
