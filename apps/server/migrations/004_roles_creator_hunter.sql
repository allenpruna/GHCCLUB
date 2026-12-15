ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('member','moderator','admin','creator','hunter'));

-- Creator super user Aoji: all channels unlocked, class S EXP threshold
INSERT INTO users(username,username_lower,password_hash,role,exp,level)
SELECT 'Aoji','aoji','$2a$12$placeholder','creator',3000, (SELECT level FROM (SELECT 1) x)
WHERE NOT EXISTS (SELECT 1 FROM users WHERE username_lower='aoji');

-- Set level properly
UPDATE users SET level = 6 WHERE username_lower='aoji';

-- Unlock all channels for Aoji
INSERT INTO channel_memberships(user_id,channel_id)
SELECT u.id,c.id FROM users u CROSS JOIN channels c WHERE u.username_lower='aoji'
ON CONFLICT DO NOTHING;

INSERT INTO user_settings(user_id,settings) SELECT id,'{}'::jsonb FROM users WHERE username_lower='aoji' ON CONFLICT DO NOTHING;
