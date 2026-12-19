-- Stage / movie queue per channel. Mirrors music_queue but for video playback.
-- One item plays at a time; everyone in the channel watches in sync via
-- server-clock position (started_at + start_offset_sec).
CREATE TABLE IF NOT EXISTS stage_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'youtube',  -- youtube | direct
  source_ref TEXT NOT NULL DEFAULT '',    -- youtube video id or direct https URL
  thumb_url TEXT,
  duration_sec INT NOT NULL DEFAULT 0,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requester TEXT,
  position INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','playing','played','skipped','removed')),
  started_at TIMESTAMPTZ,
  start_offset_sec DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stage_channel_pos ON stage_queue(channel_id,status,position);

CREATE TABLE IF NOT EXISTS stage_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id UUID REFERENCES stage_queue(id) ON DELETE SET NULL,
  channel_id TEXT NOT NULL,
  title TEXT NOT NULL,
  played_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
