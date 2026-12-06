-- Idempotent REGAL SENTINEL findings and activity-feed migration.
CREATE TABLE IF NOT EXISTS sentinel_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fingerprint TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK(severity IN ('info','low','medium','high','critical')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  recommendation TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved','accepted')),
  source TEXT NOT NULL DEFAULT 'scheduled-monitor',
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_sentinel_activity_state_time ON sentinel_activity(state,last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_sentinel_activity_severity_time ON sentinel_activity(severity,last_seen DESC);
INSERT OR IGNORE INTO admin_permissions(permission_id,description)
VALUES ('sentinel.read','Read REGAL SENTINEL security and quality findings.');
INSERT OR IGNORE INTO admin_role_permissions(role_id,permission_id,allowed)
VALUES ('owner','sentinel.read',1),('admin','sentinel.read',1);
