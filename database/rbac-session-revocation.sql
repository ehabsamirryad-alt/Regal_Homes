-- Additive migration: RBAC policy tables and independently revocable admin sessions.
-- Apply in the isolated lab first. Production rollout requires a verified backup and an approved deployment.
CREATE TABLE IF NOT EXISTS admin_roles (
  role_id TEXT PRIMARY KEY,
  role_name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 1 CHECK(is_system IN (0,1))
);
CREATE TABLE IF NOT EXISTS admin_permissions (
  permission_id TEXT PRIMARY KEY,
  description TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_role_permissions (
  role_id TEXT NOT NULL REFERENCES admin_roles(role_id),
  permission_id TEXT NOT NULL REFERENCES admin_permissions(permission_id),
  allowed INTEGER NOT NULL DEFAULT 1 CHECK(allowed IN (0,1)),
  PRIMARY KEY(role_id, permission_id)
);
CREATE TABLE IF NOT EXISTS admin_users (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES admin_roles(role_id),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO admin_roles(role_id,role_name,description,is_system) VALUES
 ('owner','Owner','Full control over the property platform and security controls.',1),
 ('admin','Administrator','Operational administration and security visibility.',1),
 ('editor','Editor','Create and update listings without destructive or security privileges.',1),
 ('viewer','Viewer','Read-only access to permitted listing and dashboard data.',1);
INSERT OR IGNORE INTO admin_permissions(permission_id,description) VALUES
 ('listings.read','Read property listings in the admin workspace.'),
 ('listings.create','Create property listings.'),
 ('listings.update','Update property listings.'),
 ('listings.delete','Delete property listings.'),
 ('security.read','Read security events, devices and monitoring data.'),
 ('devices.revoke','Revoke trusted browser devices.'),
 ('sessions.read','Read active and historical admin sessions.'),
 ('sessions.revoke','Revoke one or more admin sessions.'),
 ('rbac.read','Read role and permission assignments.'),
 ('users.manage','Create, disable and assign administrative users.');
INSERT OR IGNORE INTO admin_role_permissions(role_id,permission_id,allowed)
 SELECT 'owner',permission_id,1 FROM admin_permissions;
INSERT OR IGNORE INTO admin_role_permissions(role_id,permission_id,allowed) VALUES
 ('admin','listings.read',1),('admin','listings.create',1),('admin','listings.update',1),('admin','listings.delete',1),
 ('admin','security.read',1),('admin','devices.revoke',1),('admin','sessions.read',1),('admin','sessions.revoke',1),('admin','rbac.read',1),
 ('editor','listings.read',1),('editor','listings.create',1),('editor','listings.update',1),('editor','sessions.read',1),('editor','sessions.revoke',1),
 ('viewer','listings.read',1),('viewer','sessions.read',1),('viewer','sessions.revoke',1);
ALTER TABLE admin_sessions ADD COLUMN session_id TEXT;
ALTER TABLE admin_sessions ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE admin_sessions ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admin_sessions ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admin_sessions ADD COLUMN revoked_at INTEGER;
UPDATE admin_sessions SET session_id=lower(hex(randomblob(16))) WHERE session_id IS NULL OR session_id='';
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_sessions_session_id ON admin_sessions(session_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_user_active ON admin_sessions(user_id,revoked_at,expires_at);
INSERT OR IGNORE INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at)
 SELECT 'owner','owner','REGAL HOMES Owner','owner',1,unixepoch()*1000,unixepoch()*1000
 FROM admin_config WHERE id=1;
CREATE TRIGGER IF NOT EXISTS admin_config_create_owner
AFTER INSERT ON admin_config
BEGIN
 INSERT OR IGNORE INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at)
 VALUES('owner','owner','REGAL HOMES Owner','owner',1,unixepoch()*1000,unixepoch()*1000);
END;

-- REGAL SENTINEL: durable, deduplicated security/quality findings and operator activity.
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
