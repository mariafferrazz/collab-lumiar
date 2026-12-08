ALTER TABLE sales_channel_sync_state
  DROP CONSTRAINT sales_channel_sync_state_resource_allowed,
  ADD CONSTRAINT sales_channel_sync_state_resource_allowed CHECK (
    resource IN ('orders', 'inventory', 'catalog', 'logistics', 'finance', 'finance_payments', 'authorization')
  ),
  ADD COLUMN window_start_at timestamptz,
  ADD COLUMN window_end_at timestamptz,
  ADD COLUMN claim_id uuid,
  ADD COLUMN claimed_at timestamptz,
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD CONSTRAINT sales_channel_sync_state_lease CHECK ((claim_id IS NULL) = (claimed_at IS NULL)),
  ADD CONSTRAINT sales_channel_sync_state_window CHECK (
    (window_start_at IS NULL) = (window_end_at IS NULL) AND window_start_at < window_end_at
  );

ALTER TABLE sales_channel_products
  ADD COLUMN remote_listing_status varchar(40),
  ADD COLUMN last_reconciled_at timestamptz,
  ADD COLUMN reconciliation_issue varchar(48);

ALTER TABLE tiktok_package_dispatches
  ADD COLUMN remote_package_status varchar(40),
  ADD COLUMN remote_package_sub_status varchar(40),
  ADD COLUMN last_reconciled_at timestamptz;

ALTER TABLE tiktok_financial_statements
  ADD COLUMN details_observed_at timestamptz;
UPDATE tiktok_financial_statements SET details_observed_at = observed_at;

CREATE INDEX tiktok_financial_statements_pending_idx
  ON tiktok_financial_statements (connection_id, statement_at)
  WHERE payment_status <> 'PAID';
