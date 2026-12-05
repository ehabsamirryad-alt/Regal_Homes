CREATE TABLE admin_config (id INTEGER PRIMARY KEY CHECK(id=1), password_hash TEXT NOT NULL);

-- Retained legacy singleton MFA tables support Owner-only emergency Worker rollback.
CREATE TABLE admin_mfa_config (
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  secret_ciphertext TEXT,
  last_totp_counter INTEGER NOT NULL DEFAULT -1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE admin_mfa_recovery_codes (
  code_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE TABLE admin_mfa_challenges (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  ip TEXT NOT NULL
);
CREATE TABLE admin_mfa_enrollments (
  id INTEGER PRIMARY KEY CHECK(id=1),
  secret_ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE admin_login_attempts (ip TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL, blocked_until INTEGER NOT NULL DEFAULT 0);

CREATE TABLE admin_sessions (token_hash TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL DEFAULT 'owner', expires_at INTEGER NOT NULL, mfa_verified INTEGER NOT NULL DEFAULT 0 CHECK(mfa_verified IN (0,1)), device_token_hash TEXT, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, revoked_at INTEGER);

CREATE INDEX idx_admin_sessions_device ON admin_sessions(device_token_hash);
CREATE INDEX idx_admin_sessions_user_active ON admin_sessions(user_id,revoked_at,expires_at);

CREATE TABLE admin_roles (role_id TEXT PRIMARY KEY, role_name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', is_system INTEGER NOT NULL DEFAULT 1 CHECK(is_system IN (0,1)));
CREATE TABLE admin_permissions (permission_id TEXT PRIMARY KEY, description TEXT NOT NULL);
CREATE TABLE admin_role_permissions (role_id TEXT NOT NULL REFERENCES admin_roles(role_id), permission_id TEXT NOT NULL REFERENCES admin_permissions(permission_id), allowed INTEGER NOT NULL DEFAULT 1 CHECK(allowed IN (0,1)), PRIMARY KEY(role_id,permission_id));
CREATE TABLE admin_users (user_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES admin_roles(role_id), enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
INSERT INTO admin_roles(role_id,role_name,description,is_system) VALUES
 ('owner','Owner','Full control over the property platform and security controls.',1),
 ('admin','Administrator','Operational administration and security visibility.',1),
 ('editor','Editor','Create and update listings without destructive or security privileges.',1),
 ('viewer','Viewer','Read-only access to permitted listing and dashboard data.',1);
INSERT INTO admin_permissions(permission_id,description) VALUES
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
INSERT INTO admin_role_permissions(role_id,permission_id,allowed) SELECT 'owner',permission_id,1 FROM admin_permissions;
INSERT INTO admin_role_permissions(role_id,permission_id,allowed) VALUES
 ('admin','listings.read',1),('admin','listings.create',1),('admin','listings.update',1),('admin','listings.delete',1),
 ('admin','security.read',1),('admin','devices.revoke',1),('admin','sessions.read',1),('admin','sessions.revoke',1),('admin','rbac.read',1),
 ('editor','listings.read',1),('editor','listings.create',1),('editor','listings.update',1),('editor','sessions.read',1),('editor','sessions.revoke',1),('viewer','listings.read',1),('viewer','sessions.read',1),('viewer','sessions.revoke',1);
CREATE TRIGGER admin_config_create_owner AFTER INSERT ON admin_config
BEGIN
 INSERT OR IGNORE INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at)
 VALUES('owner','owner','REGAL HOMES Owner','owner',1,unixepoch()*1000,unixepoch()*1000);
END;


CREATE TABLE admin_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL);

CREATE TABLE api_rate_limits (bucket_key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, request_count INTEGER NOT NULL DEFAULT 0);

CREATE TABLE listing_translations (listing_id TEXT NOT NULL, target_lang TEXT NOT NULL, source_hash TEXT NOT NULL, title TEXT, description TEXT, location TEXT, address TEXT, deal_type TEXT, property_type TEXT, price_period TEXT, updated_at TEXT NOT NULL, PRIMARY KEY(listing_id,target_lang,source_hash));

CREATE TABLE listings (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '', deal_type TEXT NOT NULL, property_type TEXT NOT NULL, location TEXT NOT NULL, address TEXT DEFAULT '', price REAL, price_period TEXT DEFAULT '', area REAL, bedrooms INTEGER DEFAULT 0, bathrooms INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'published', photos TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE login_attempts (ip TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL);

CREATE TABLE public_page_visits (id INTEGER PRIMARY KEY AUTOINCREMENT, visitor_type TEXT NOT NULL DEFAULT 'visitor', device_id TEXT, ip TEXT, user_agent TEXT, page_path TEXT NOT NULL DEFAULT '/', visited_at INTEGER NOT NULL, city TEXT, region TEXT, country TEXT);

CREATE TABLE security_ai_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, risk_level TEXT NOT NULL, summary TEXT NOT NULL, recommendations TEXT NOT NULL, events_count INTEGER NOT NULL, created_at INTEGER NOT NULL);

CREATE TABLE security_events (id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'info', ip TEXT, user_agent TEXT, route TEXT, detail TEXT, created_at INTEGER NOT NULL, ai_reviewed INTEGER NOT NULL DEFAULT 0);

CREATE TABLE trusted_devices (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL, first_ip TEXT, last_ip TEXT, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, first_city TEXT, last_city TEXT, first_region TEXT, last_region TEXT, first_country TEXT, last_country TEXT);

CREATE INDEX idx_public_page_visits_device ON public_page_visits(device_id,visited_at DESC);

CREATE INDEX idx_public_page_visits_time ON public_page_visits(visited_at DESC);

CREATE INDEX idx_security_events_created ON security_events(created_at DESC);

CREATE INDEX idx_trusted_devices_seen ON trusted_devices(last_seen DESC);

CREATE INDEX listings_created_idx ON listings(created_at DESC);

CREATE INDEX listings_public_idx ON listings(status, created_at);

CREATE TABLE sentinel_activity (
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
CREATE INDEX idx_sentinel_activity_state_time ON sentinel_activity(state,last_seen DESC);
CREATE INDEX idx_sentinel_activity_severity_time ON sentinel_activity(severity,last_seen DESC);
INSERT INTO admin_permissions(permission_id,description) VALUES
 ('sentinel.read','Read REGAL SENTINEL security and quality findings.');
INSERT INTO admin_role_permissions(role_id,permission_id,allowed) VALUES
 ('owner','sentinel.read',1),('admin','sentinel.read',1);

-- REGAL SENTINEL L10: independent administrator credentials and MFA.
CREATE TABLE admin_user_credentials (
 user_id TEXT PRIMARY KEY REFERENCES admin_users(user_id) ON DELETE RESTRICT,
 password_hash TEXT NOT NULL,
 password_changed_at INTEGER NOT NULL,
 force_password_change INTEGER NOT NULL DEFAULT 0 CHECK(force_password_change IN (0,1))
);
CREATE TABLE admin_user_mfa (
 user_id TEXT PRIMARY KEY REFERENCES admin_users(user_id) ON DELETE RESTRICT,
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 secret_ciphertext TEXT,
 last_totp_counter INTEGER NOT NULL DEFAULT -1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 CHECK((enabled=0) OR (secret_ciphertext IS NOT NULL))
);
CREATE TABLE admin_user_mfa_recovery_codes (
 user_id TEXT NOT NULL REFERENCES admin_users(user_id) ON DELETE RESTRICT,
 code_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 used_at INTEGER,
 PRIMARY KEY(user_id,code_hash)
);
CREATE INDEX idx_admin_user_mfa_recovery_unused ON admin_user_mfa_recovery_codes(user_id,used_at);
CREATE TABLE admin_user_mfa_challenges (
 token_hash TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES admin_users(user_id) ON DELETE RESTRICT,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 ip TEXT NOT NULL,
 consumed_at INTEGER
);
CREATE INDEX idx_admin_user_mfa_challenges_user ON admin_user_mfa_challenges(user_id,expires_at);
CREATE TABLE admin_user_mfa_enrollments (
 user_id TEXT PRIMARY KEY REFERENCES admin_users(user_id) ON DELETE RESTRICT,
 secret_ciphertext TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE TABLE admin_user_auth_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id TEXT REFERENCES admin_users(user_id) ON DELETE SET NULL,
 event_type TEXT NOT NULL,
 result TEXT NOT NULL CHECK(result IN ('success','denied','challenge','revoked')),
 detail_code TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL
);
CREATE INDEX idx_admin_user_auth_events_user_time ON admin_user_auth_events(user_id,created_at DESC);
CREATE UNIQUE INDEX idx_admin_users_username_nocase ON admin_users(lower(username));
CREATE TRIGGER admin_config_create_owner_credential
AFTER INSERT ON admin_config
BEGIN
 INSERT OR IGNORE INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at)
 VALUES('owner','owner','REGAL HOMES Owner','owner',1,unixepoch()*1000,unixepoch()*1000);
 INSERT INTO admin_user_credentials(user_id,password_hash,password_changed_at,force_password_change)
 SELECT 'owner',NEW.password_hash,unixepoch()*1000,0
 WHERE EXISTS(SELECT 1 FROM admin_users WHERE user_id='owner' AND enabled=1 AND role_id='owner')
 ON CONFLICT(user_id) DO UPDATE SET password_hash=excluded.password_hash,password_changed_at=excluded.password_changed_at,force_password_change=0;
END;
CREATE TRIGGER admin_users_protect_last_owner_update
BEFORE UPDATE OF role_id,enabled ON admin_users
WHEN OLD.enabled=1 AND OLD.role_id='owner'
 AND (NEW.enabled<>1 OR NEW.role_id<>'owner')
 AND NOT EXISTS (SELECT 1 FROM admin_users u WHERE u.user_id<>OLD.user_id AND u.enabled=1 AND u.role_id='owner')
BEGIN SELECT RAISE(ABORT,'cannot demote or disable the last enabled owner'); END;
CREATE TRIGGER admin_users_protect_owner_delete
BEFORE DELETE ON admin_users
WHEN OLD.enabled=1 AND OLD.role_id='owner'
 AND NOT EXISTS (SELECT 1 FROM admin_users u WHERE u.user_id<>OLD.user_id AND u.enabled=1 AND u.role_id='owner')
BEGIN SELECT RAISE(ABORT,'cannot delete the last enabled owner'); END;

-- The bootstrap owner is a fixed principal, not merely whichever account currently has owner role.
-- No second owner can be created or promoted through any SQL/API path.
CREATE TRIGGER IF NOT EXISTS admin_users_protect_bootstrap_owner_update
BEFORE UPDATE OF user_id,username,role_id,enabled ON admin_users
WHEN OLD.user_id='owner'
 AND (NEW.user_id<>'owner' OR NEW.username<>'owner' OR NEW.role_id<>'owner' OR NEW.enabled<>1)
BEGIN
 SELECT RAISE(ABORT,'bootstrap owner identity and owner role are immutable');
END;

CREATE TRIGGER IF NOT EXISTS admin_users_block_additional_owner_insert
BEFORE INSERT ON admin_users
WHEN NEW.role_id='owner' AND NEW.user_id<>'owner'
BEGIN
 SELECT RAISE(ABORT,'only the bootstrap owner may hold the owner role');
END;

CREATE TRIGGER IF NOT EXISTS admin_users_block_owner_promotion
BEFORE UPDATE OF role_id ON admin_users
WHEN OLD.user_id<>'owner' AND NEW.role_id='owner'
BEGIN
 SELECT RAISE(ABORT,'owner role cannot be assigned to another user');
END;

CREATE TRIGGER IF NOT EXISTS admin_users_block_privileged_insert
BEFORE INSERT ON admin_users
WHEN NEW.role_id IN ('admin','editor')
BEGIN
 SELECT RAISE(ABORT,'new accounts must start as Viewer and enroll MFA before promotion');
END;

CREATE TRIGGER IF NOT EXISTS admin_users_require_mfa_for_privileged_role
BEFORE UPDATE OF role_id ON admin_users
WHEN NEW.role_id IN ('owner','admin','editor')
 AND OLD.role_id<>NEW.role_id
 AND NOT EXISTS (
   SELECT 1 FROM admin_user_mfa m
   WHERE m.user_id=NEW.user_id AND m.enabled=1 AND m.secret_ciphertext IS NOT NULL
 )
BEGIN
 SELECT RAISE(ABORT,'MFA must be enabled before assigning a privileged role');
END;

CREATE TRIGGER IF NOT EXISTS admin_user_mfa_prevent_privileged_disable
BEFORE UPDATE OF enabled ON admin_user_mfa
WHEN NEW.enabled=0
 AND EXISTS (
   SELECT 1 FROM admin_users u
   WHERE u.user_id=OLD.user_id AND u.role_id IN ('owner','admin','editor')
 )
BEGIN
 SELECT RAISE(ABORT,'privileged users must be demoted before MFA is disabled');
END;

CREATE TRIGGER IF NOT EXISTS admin_user_mfa_prevent_privileged_delete
BEFORE DELETE ON admin_user_mfa
WHEN EXISTS (
  SELECT 1 FROM admin_users u
  WHERE u.user_id=OLD.user_id AND u.role_id IN ('owner','admin','editor')
)
BEGIN
 SELECT RAISE(ABORT,'privileged users must be demoted before MFA is removed');
END;

CREATE TRIGGER IF NOT EXISTS admin_users_block_bootstrap_owner_delete
BEFORE DELETE ON admin_users
WHEN OLD.user_id='owner'
BEGIN
 SELECT RAISE(ABORT,'bootstrap owner cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS admin_roles_protect_owner_role_update
BEFORE UPDATE ON admin_roles
WHEN OLD.role_id='owner'
BEGIN
 SELECT RAISE(ABORT,'owner role definition is immutable');
END;

CREATE TRIGGER IF NOT EXISTS admin_roles_protect_owner_role_delete
BEFORE DELETE ON admin_roles
WHEN OLD.role_id='owner'
BEGIN
 SELECT RAISE(ABORT,'owner role cannot be deleted');
END;

-- Owner permission immutability is installed by L10 migration after legacy permission seeding.


-- Keep the bootstrap Owner's legacy singleton state and L10 state synchronized in both directions.
-- This makes a code-only emergency rollback safe and allows a later L10 re-deploy after Owner changes
-- made while the legacy Worker is temporarily active.
CREATE TRIGGER IF NOT EXISTS admin_config_sync_owner_credential
AFTER UPDATE OF password_hash ON admin_config
WHEN EXISTS (SELECT 1 FROM admin_users WHERE user_id='owner' AND enabled=1 AND role_id='owner')
BEGIN
  UPDATE admin_user_credentials
  SET password_hash=NEW.password_hash,password_changed_at=unixepoch()*1000,force_password_change=0
  WHERE user_id='owner';
END;

CREATE TRIGGER IF NOT EXISTS admin_mfa_config_block_owner_disable
BEFORE UPDATE OF enabled ON admin_mfa_config
WHEN NEW.enabled=0
 AND EXISTS (SELECT 1 FROM admin_users WHERE user_id='owner' AND enabled=1 AND role_id='owner')
BEGIN
  SELECT RAISE(ABORT,'bootstrap Owner MFA cannot be disabled');
END;

CREATE TRIGGER IF NOT EXISTS admin_mfa_config_block_owner_delete
BEFORE DELETE ON admin_mfa_config
WHEN EXISTS (SELECT 1 FROM admin_users WHERE user_id='owner' AND enabled=1 AND role_id='owner')
BEGIN
  SELECT RAISE(ABORT,'bootstrap Owner MFA configuration cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS admin_mfa_config_sync_owner_state
AFTER UPDATE OF enabled,secret_ciphertext,last_totp_counter ON admin_mfa_config
WHEN EXISTS (SELECT 1 FROM admin_user_mfa WHERE user_id='owner')
BEGIN
  UPDATE admin_user_mfa
  SET enabled=NEW.enabled,
      secret_ciphertext=NEW.secret_ciphertext,
      last_totp_counter=CASE
        WHEN OLD.secret_ciphertext IS NOT NEW.secret_ciphertext THEN NEW.last_totp_counter
        ELSE MAX(last_totp_counter,NEW.last_totp_counter)
      END,
      updated_at=NEW.updated_at
  WHERE user_id='owner';
END;

CREATE TRIGGER IF NOT EXISTS admin_mfa_recovery_codes_sync_owner_insert
AFTER INSERT ON admin_mfa_recovery_codes
BEGIN
  INSERT OR IGNORE INTO admin_user_mfa_recovery_codes(user_id,code_hash,created_at,used_at)
  VALUES('owner',NEW.code_hash,NEW.created_at,NEW.used_at);
END;

CREATE TRIGGER IF NOT EXISTS admin_mfa_recovery_codes_sync_owner_use
AFTER UPDATE OF used_at ON admin_mfa_recovery_codes
WHEN NEW.used_at IS NOT NULL
BEGIN
  UPDATE admin_user_mfa_recovery_codes
  SET used_at=COALESCE(used_at,NEW.used_at)
  WHERE user_id='owner' AND code_hash=NEW.code_hash;
END;

CREATE TRIGGER IF NOT EXISTS admin_mfa_recovery_codes_sync_owner_delete
AFTER DELETE ON admin_mfa_recovery_codes
BEGIN
  DELETE FROM admin_user_mfa_recovery_codes
  WHERE user_id='owner' AND code_hash=OLD.code_hash;
END;


-- Legacy Worker inserts only the original session columns. Fill L10 metadata so an Owner
-- session created during an emergency rollback remains inspectable after L10 is re-deployed.
CREATE TRIGGER IF NOT EXISTS admin_sessions_fill_l10_metadata
AFTER INSERT ON admin_sessions
WHEN NEW.session_id IS NULL
BEGIN
  UPDATE admin_sessions
  SET session_id=lower(hex(randomblob(16))),
      created_at=CASE WHEN CAST(COALESCE(NEW.created_at,0) AS INTEGER)=0 THEN CAST(strftime('%s','now') AS INTEGER)*1000 ELSE NEW.created_at END,
      last_seen=CASE WHEN CAST(COALESCE(NEW.last_seen,0) AS INTEGER)=0 THEN CAST(strftime('%s','now') AS INTEGER)*1000 ELSE NEW.last_seen END
  WHERE token_hash=NEW.token_hash;
END;
