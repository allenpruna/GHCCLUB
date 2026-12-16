ALTER TABLE farm_plots ADD COLUMN IF NOT EXISTS unlock_ready_at timestamptz;
ALTER TABLE farm_animals ADD COLUMN IF NOT EXISTS unlock_ready_at timestamptz;
