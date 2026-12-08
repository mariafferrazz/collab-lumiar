CREATE TABLE tiktok_financial_statements (
  connection_id uuid NOT NULL REFERENCES sales_channel_connections (id) ON DELETE RESTRICT,
  external_statement_id varchar(160) NOT NULL CHECK (external_statement_id ~ '^[0-9]+$'),
  statement_at timestamptz NOT NULL,
  payment_status varchar(16) NOT NULL CHECK (payment_status IN ('PAID', 'SETTLED', 'PROCESSING', 'FAILED')),
  external_payment_id varchar(160),
  paid_at timestamptz,
  amounts jsonb NOT NULL CHECK (jsonb_typeof(amounts) = 'object'),
  content_hash varchar(64) NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  issue varchar(40),
  conflicting_snapshot jsonb,
  observed_at timestamptz NOT NULL,
  actor_user_id text NOT NULL CHECK (length(actor_user_id) > 0),
  PRIMARY KEY (connection_id, external_statement_id)
);

CREATE INDEX tiktok_financial_statements_date_idx
  ON tiktok_financial_statements (connection_id, statement_at DESC);

CREATE TABLE tiktok_financial_entries (
  connection_id uuid NOT NULL,
  external_statement_id varchar(160) NOT NULL,
  external_transaction_id varchar(160) NOT NULL CHECK (external_transaction_id ~ '^[0-9]+$'),
  external_order_id varchar(160) CHECK (external_order_id ~ '^[0-9]+$'),
  external_reference varchar(160),
  kind varchar(12) NOT NULL CHECK (kind IN ('order', 'adjustment', 'reserve')),
  reported_type varchar(120) NOT NULL,
  amounts jsonb NOT NULL CHECK (jsonb_typeof(amounts) = 'object'),
  PRIMARY KEY (connection_id, external_transaction_id),
  FOREIGN KEY (connection_id, external_statement_id)
    REFERENCES tiktok_financial_statements (connection_id, external_statement_id) ON DELETE RESTRICT
);

CREATE INDEX tiktok_financial_entries_statement_idx
  ON tiktok_financial_entries (connection_id, external_statement_id);
CREATE INDEX tiktok_financial_entries_order_idx
  ON tiktok_financial_entries (connection_id, external_order_id) WHERE external_order_id IS NOT NULL;

CREATE TABLE tiktok_financial_reviews (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connection_id uuid NOT NULL,
  external_order_id varchar(160) NOT NULL,
  evidence_hash varchar(64) NOT NULL CHECK (evidence_hash ~ '^[a-f0-9]{64}$'),
  command_hash varchar(64) NOT NULL CHECK (command_hash ~ '^[a-f0-9]{64}$'),
  actor_user_id text NOT NULL CHECK (length(actor_user_id) > 0),
  evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (connection_id, external_order_id)
    REFERENCES sales_channel_orders (connection_id, external_order_id) ON DELETE RESTRICT,
  UNIQUE (connection_id, external_order_id, command_hash)
);

CREATE INDEX tiktok_financial_reviews_order_idx
  ON tiktok_financial_reviews (connection_id, external_order_id, id DESC);

CREATE TRIGGER tiktok_financial_entries_append_only BEFORE UPDATE OR DELETE ON tiktok_financial_entries
  FOR EACH ROW EXECUTE FUNCTION collab_prevent_order_append_only_mutation();
CREATE TRIGGER tiktok_financial_reviews_append_only BEFORE UPDATE OR DELETE ON tiktok_financial_reviews
  FOR EACH ROW EXECUTE FUNCTION collab_prevent_order_append_only_mutation();
