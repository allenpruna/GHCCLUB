CREATE TABLE IF NOT EXISTS farm_seed_shop_stock (
  window_start bigint NOT NULL,
  seed_id text NOT NULL,
  initial_qty integer NOT NULL DEFAULT 0,
  remaining_qty integer NOT NULL DEFAULT 0,
  PRIMARY KEY (window_start, seed_id)
);
