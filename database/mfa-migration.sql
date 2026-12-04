-- REGAL HOMES admin MFA migration.
-- Safe to apply more than once. Does not modify existing admin credentials or sessions.
CREATE TABLE IF NOT EXISTS admin_mfa_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  secret_ciphertext TEXT,
  last_totp_counter INTEGER NOT NULL DEFAULT -1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_mfa_enrollments (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  secret_ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_mfa_recovery_codes (
  code_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS admin_mfa_challenges (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  ip TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_mfa_challenges_expiry
  ON admin_mfa_challenges(expires_at);

CREATE INDEX IF NOT EXISTS idx_admin_mfa_recovery_unused
  ON admin_mfa_recovery_codes(used_at, created_at);
