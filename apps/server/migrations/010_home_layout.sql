-- Placeable animal homes: per-slot position/rotation, plus a one-time
-- layout migration flag (caps plots at the 2 free starters and animal
-- homes at the single free coop; reconcileFarm refunds the difference).
ALTER TABLE farm_state ADD COLUMN IF NOT EXISTS home_layout JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE farm_state ADD COLUMN IF NOT EXISTS layout_v2 BOOLEAN NOT NULL DEFAULT false;
