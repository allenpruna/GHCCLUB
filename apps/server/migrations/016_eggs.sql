-- Egg Dealer: buy eggs, place them on the farm, hatch pets, collect EXP.
-- One egg per rarity (basic/exotic/mystic) can be placed on the farm at a time.
-- Growth is computed lazily from ready_at; no server tickers.

CREATE TABLE IF NOT EXISTS farm_egg_shop_buys (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  window_start BIGINT NOT NULL,
  egg_type TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
  PRIMARY KEY (user_id, window_start, egg_type)
);

CREATE TABLE IF NOT EXISTS farm_placed_eggs (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  egg_type TEXT NOT NULL,
  pet_type TEXT,
  pet_size TEXT,
  pet_rarity TEXT NOT NULL DEFAULT 'normal',
  base_exp_per_min INTEGER NOT NULL DEFAULT 5,
  placed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ready_at TIMESTAMPTZ NOT NULL,
  x FLOAT NOT NULL DEFAULT 0,
  z FLOAT NOT NULL DEFAULT 0,
  collected BOOLEAN NOT NULL DEFAULT false,
  collected_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, egg_type)
);
