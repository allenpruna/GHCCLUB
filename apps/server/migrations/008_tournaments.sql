-- Wordsmith tournaments: paid-entry races posted as chat cards.
-- Messages gain a kind/meta so a tournament post can render as a live card
-- instead of plain text (meta holds { tournamentId }).
ALTER TABLE messages ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'user';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS tournaments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id TEXT NOT NULL,
  message_id UUID,
  initiator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_fee INTEGER NOT NULL CHECK (entry_fee >= 1 AND entry_fee <= 500),
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy','hard','calamity')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','running','finished','cancelled','draw')),
  words TEXT[] NOT NULL DEFAULT '{}',
  join_ends_at TIMESTAMPTZ NOT NULL,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  winner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tournaments_status ON tournaments(status);

CREATE TABLE IF NOT EXISTS tournament_entries (
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  progress INTEGER NOT NULL DEFAULT 0,
  finished_at TIMESTAMPTZ,
  dnf BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (tournament_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_tournament_entries_user ON tournament_entries(user_id);
