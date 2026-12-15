ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('member','moderator','admin','creator','hunter','mercenary'));

INSERT INTO users(username,username_lower,password_hash,role,exp,level)
SELECT 'Aoji','aoji','$argon2id$v=19$m=65536,t=3,p=4$rbz6YwsxZSeEt1AnK+W3kQ$4jHxbidbVM8SJogx5XY5KvD4i0VNWhGkFTusB8x6LLM','creator',3000,6
WHERE NOT EXISTS (SELECT 1 FROM users WHERE username_lower='aoji');

UPDATE users SET password_hash='$argon2id$v=19$m=65536,t=3,p=4$rbz6YwsxZSeEt1AnK+W3kQ$4jHxbidbVM8SJogx5XY5KvD4i0VNWhGkFTusB8x6LLM', role='creator', exp=3000, level=6 WHERE username_lower='aoji';

INSERT INTO channel_memberships(user_id,channel_id)
SELECT u.id,c.id FROM users u CROSS JOIN channels c WHERE u.username_lower='aoji'
ON CONFLICT DO NOTHING;

INSERT INTO user_settings(user_id,settings) SELECT id,'{}'::jsonb FROM users WHERE username_lower='aoji' ON CONFLICT DO NOTHING;
