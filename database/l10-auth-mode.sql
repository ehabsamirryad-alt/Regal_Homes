-- REGAL SENTINEL L10: explicit authentication-mode switch.
-- Safe default is legacy. This migration never activates per-user auth.
-- Apply after database/l10-user-identities.sql in disposable D1 first.
CREATE TABLE IF NOT EXISTS identity_auth_mode (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  mode TEXT NOT NULL CHECK (mode IN ('legacy', 'per_user')),
  changed_at INTEGER NOT NULL,
  changed_by TEXT NOT NULL DEFAULT 'migration'
);
INSERT OR IGNORE INTO identity_auth_mode(id, mode, changed_at, changed_by)
VALUES (1, 'legacy', unixepoch() * 1000, 'migration');
