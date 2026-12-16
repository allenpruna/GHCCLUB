-- Harvest bag: picked crops stack here until sold for EXP (or traded later).
CREATE TABLE IF NOT EXISTS farm_inventory (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
  PRIMARY KEY (user_id, item_id)
);
