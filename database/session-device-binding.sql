-- Bind administrator sessions to the cryptographically enrolled browser token.
-- Existing sessions are bound lazily when that browser presents its valid trusted-device cookie.
ALTER TABLE admin_sessions ADD COLUMN device_token_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_admin_sessions_device ON admin_sessions(device_token_hash);
