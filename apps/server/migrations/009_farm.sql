-- Farmville-lite: per-user farm (plots, animals, decorations, expansion).
-- Growth is computed lazily from planted_at/ready_at timestamps, so no
-- tickers run server-side and restarts don't disturb growing crops.
CREATE TABLE IF NOT EXISTS farm_state (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  unlocked_plots INTEGER NOT NULL DEFAULT 2,
  unlocked_animal_slots INTEGER NOT NULL DEFAULT 1,
  decorations JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS farm_plots (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plot_index INTEGER NOT NULL,
  crop_id TEXT,
  planted_at TIMESTAMPTZ,
  ready_at TIMESTAMPTZ,
  watered BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, plot_index)
);

CREATE TABLE IF NOT EXISTS farm_animals (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slot_index INTEGER NOT NULL,
  animal_id TEXT,
  ready_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, slot_index)
);
