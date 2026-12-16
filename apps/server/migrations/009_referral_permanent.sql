-- Make referral tokens permanent (no expiry)
ALTER TABLE referral_tokens ALTER COLUMN expires_at DROP DEFAULT;
ALTER TABLE referral_tokens ALTER COLUMN expires_at DROP NOT NULL;

-- Set existing tokens to never expire
UPDATE referral_tokens SET expires_at = NULL WHERE expires_at IS NOT NULL;

-- Drop the partial index and create a new one without expiry filter
DROP INDEX IF EXISTS idx_referral_hash_unused;
CREATE INDEX IF NOT EXISTS idx_referral_hash_unused ON referral_tokens(token_hash) WHERE used_at IS NULL;