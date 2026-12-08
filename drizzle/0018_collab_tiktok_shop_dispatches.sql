CREATE TABLE tiktok_package_dispatches (
  connection_id uuid NOT NULL,
  external_order_id varchar(160) NOT NULL,
  external_package_id varchar(160) NOT NULL CHECK (external_package_id ~ '^[0-9]+$'),
  request_hash varchar(64) NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  actor_user_id text NOT NULL CHECK (length(actor_user_id) > 0),
  status varchar(16) NOT NULL CHECK (status IN ('claimed', 'accepted', 'review')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, external_package_id),
  FOREIGN KEY (connection_id, external_order_id)
    REFERENCES sales_channel_orders (connection_id, external_order_id) ON DELETE RESTRICT
);

CREATE INDEX tiktok_package_dispatches_order_idx
  ON tiktok_package_dispatches (connection_id, external_order_id);
