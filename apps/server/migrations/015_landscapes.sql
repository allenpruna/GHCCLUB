ALTER TABLE farm_state ADD COLUMN IF NOT EXISTS owned_landscapes text[] NOT NULL DEFAULT '{}';
ALTER TABLE farm_state ADD COLUMN IF NOT EXISTS current_landscape text NOT NULL DEFAULT 'dirt';
