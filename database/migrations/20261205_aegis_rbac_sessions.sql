-- AEGIS RBAC + session inventory. Applied once by Wrangler D1 migrations before Worker deployment.
CREATE TABLE admin_roles (
  role_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL,
  built_in INTEGER NOT NULL DEFAULT 1 CHECK (built_in IN (0,1))
);

INSERT OR IGNORE INTO admin_roles(role_key,display_name,description,built_in) VALUES
('owner','مالك النظام','صلاحيات كاملة وإدارة الحسابات والسياسات',1),
('property_manager','مدير العقارات','إدارة العقارات دون الوصول إلى مركز الحماية أو الجلسات',1),
('security_analyst','محلل أمني','قراءة الأحداث والأجهزة والجلسات دون تعديل العقارات',1),
('auditor','مراجع','قراءة التقارير والعقارات والجلسات دون تنفيذ تغييرات',1);

CREATE TABLE admin_role_permissions (
  role_key TEXT NOT NULL REFERENCES admin_roles(role_key) ON DELETE CASCADE,
  permission_key TEXT NOT NULL,
  PRIMARY KEY(role_key,permission_key)
);

INSERT OR IGNORE INTO admin_role_permissions(role_key,permission_key) VALUES
('owner','listings.read'),('owner','listings.create'),('owner','listings.update'),('owner','listings.delete'),
('owner','security.read'),('owner','devices.read'),('owner','devices.revoke'),
('owner','sessions.read'),('owner','sessions.revoke'),('owner','roles.read'),('owner','users.manage'),
('owner','account.mfa.manage'),
('property_manager','listings.read'),('property_manager','listings.create'),('property_manager','listings.update'),
('security_analyst','security.read'),('security_analyst','devices.read'),('security_analyst','sessions.read'),
('auditor','listings.read'),('auditor','security.read'),('auditor','devices.read'),('auditor','sessions.read'),('auditor','roles.read');

CREATE TABLE admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role_key TEXT NOT NULL REFERENCES admin_roles(role_key),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

INSERT OR IGNORE INTO admin_users(id,username,display_name,password_hash,role_key,active,created_at,updated_at)
SELECT 1,'owner','مالك النظام',password_hash,'owner',1,unixepoch()*1000,unixepoch()*1000
FROM admin_config WHERE id=1;

ALTER TABLE admin_sessions ADD COLUMN user_id INTEGER;
ALTER TABLE admin_sessions ADD COLUMN session_id TEXT;
ALTER TABLE admin_sessions ADD COLUMN created_at INTEGER;
ALTER TABLE admin_sessions ADD COLUMN last_seen INTEGER;
ALTER TABLE admin_sessions ADD COLUMN ip TEXT;
ALTER TABLE admin_sessions ADD COLUMN user_agent TEXT;

UPDATE admin_sessions
SET user_id=1,
    session_id='legacy-' || substr(token_hash,1,24),
    created_at=expires_at-604800000,
    last_seen=expires_at-604800000
WHERE user_id IS NULL;

CREATE INDEX idx_admin_sessions_user ON admin_sessions(user_id,expires_at);
CREATE UNIQUE INDEX idx_admin_sessions_session_id ON admin_sessions(session_id);

CREATE TABLE admin_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_admin_audit_log_created ON admin_audit_log(created_at DESC);
