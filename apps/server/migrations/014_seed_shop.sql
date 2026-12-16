CREATE TABLE IF NOT EXISTS farm_seed_shop_buys (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  window_start bigint NOT NULL,
  seed_id text NOT NULL,
  bought_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, window_start, seed_id)
);
