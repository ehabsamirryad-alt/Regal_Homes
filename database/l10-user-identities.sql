-- REGAL SENTINEL L10: independent administrator identities.
-- Additive and re-runnable. Rehearsed twice against the synthetic legacy-production D1 fixture.
-- Existing singleton credentials and MFA are copied to the existing owner identity.
-- This migration does not change the live login route or production data.

CREATE TABLE IF NOT EXISTS admin_user_credentials (
  user_id TEXT PRIMARY KEY REFERENCES admin_users(user_id) ON DELETE RESTRICT,
  password_hash TEXT NOT NULL,
  password_changed_at INTEGER NOT NULL,
  force_password_change INTEGER NOT NULL DEFAULT 0 CHECK(force_password_change IN (0,1))
);

CREATE TABLE IF NOT EXISTS admin_user_mfa (
  user_id TEXT PRIMARY KEY REFERENCES admin_users(user_id) ON DELETE RESTRICT,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  secret_ciphertext TEXT,
  last_totp_counter INTEGER NOT NULL DEFAULT -1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK((enabled=0) OR (secret_ciphertext IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS admin_user_mfa_recovery_codes (
  user_id TEXT NOT NULL REFERENCES admin_users(user_id) ON DELETE RESTRICT,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER,
  PRIMARY KEY(user_id, code_hash)
);
CREATE INDEX IF NOT EXISTS idx_admin_user_mfa_recovery_unused
  ON admin_user_mfa_recovery_codes(user_id, used_at);

CREATE TABLE IF NOT EXISTS admin_user_mfa_challenges (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES admin_users(user_id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  ip TEXT NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_admin_user_mfa_challenges_user
  ON admin_user_mfa_challenges(user_id, expires_at);

CREATE TABLE IF NOT EXISTS admin_user_mfa_enrollments (
  user_id TEXT PRIMARY KEY REFERENCES admin_users(user_id) ON DELETE RESTRICT,
  secret_ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_user_auth_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES admin_users(user_id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  result TEXT NOT NULL CHECK(result IN ('success','denied','challenge','revoked')),
  detail_code TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_user_auth_events_user_time
  ON admin_user_auth_events(user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_username_nocase
  ON admin_users(lower(username));

-- Preserve the existing owner password hash exactly; no plaintext credential is copied.
INSERT OR IGNORE INTO admin_user_credentials(user_id,password_hash,password_changed_at,force_password_change)
SELECT u.user_id,c.password_hash,unixepoch()*1000,0
FROM admin_users u
JOIN admin_config c ON c.id=1
WHERE u.user_id='owner' AND u.enabled=1 AND u.role_id='owner';

-- Migrate the existing singleton encrypted TOTP secret to the owner row.
INSERT OR IGNORE INTO admin_user_mfa(user_id,enabled,secret_ciphertext,last_totp_counter,created_at,updated_at)
SELECT 'owner',enabled,secret_ciphertext,last_totp_counter,created_at,updated_at
FROM admin_mfa_config WHERE id=1;

-- Existing recovery hashes remain one-time codes and become owner-scoped.
INSERT OR IGNORE INTO admin_user_mfa_recovery_codes(user_id,code_hash,created_at,used_at)
SELECT 'owner',code_hash,created_at,used_at FROM admin_mfa_recovery_codes;

-- Keep at least one enabled owner at all times, including concurrent update attempts.
CREATE TRIGGER IF NOT EXISTS admin_users_protect_last_owner_update
BEFORE UPDATE OF role_id,enabled ON admin_users
WHEN OLD.enabled=1 AND OLD.role_id='owner'
 AND (NEW.enabled<>1 OR NEW.role_id<>'owner')
 AND NOT EXISTS (
   SELECT 1 FROM admin_users u
   WHERE u.user_id<>OLD.user_id AND u.enabled=1 AND u.role_id='owner'
 )
BEGIN
  SELECT RAISE(ABORT,'cannot demote or disable the last enabled owner');
END;

CREATE TRIGGER IF NOT EXISTS admin_users_protect_owner_delete
BEFORE DELETE ON admin_users
WHEN OLD.enabled=1 AND OLD.role_id='owner'
 AND NOT EXISTS (
   SELECT 1 FROM admin_users u
   WHERE u.user_id<>OLD.user_id AND u.enabled=1 AND u.role_id='owner'
 )
BEGIN
  SELECT RAISE(ABORT,'cannot delete the last enabled owner');
END;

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

CREATE TRIGGER IF NOT EXISTS admin_role_permissions_protect_owner_insert
BEFORE INSERT ON admin_role_permissions
WHEN NEW.role_id='owner'
BEGIN
 SELECT RAISE(ABORT,'owner permissions are immutable');
END;

CREATE TRIGGER IF NOT EXISTS admin_role_permissions_protect_owner_update
BEFORE UPDATE ON admin_role_permissions
WHEN OLD.role_id='owner' OR NEW.role_id='owner'
BEGIN
 SELECT RAISE(ABORT,'owner permissions are immutable');
END;

CREATE TRIGGER IF NOT EXISTS admin_role_permissions_protect_owner_delete
BEFORE DELETE ON admin_role_permissions
WHEN OLD.role_id='owner'
BEGIN
 SELECT RAISE(ABORT,'owner permissions are immutable');
END;


CREATE TRIGGER IF NOT EXISTS admin_config_create_owner_credential
AFTER INSERT ON admin_config
BEGIN
  INSERT OR IGNORE INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at)
  VALUES('owner','owner','REGAL HOMES Owner','owner',1,unixepoch()*1000,unixepoch()*1000);
  INSERT INTO admin_user_credentials(user_id,password_hash,password_changed_at,force_password_change)
  SELECT 'owner',NEW.password_hash,unixepoch()*1000,0
  WHERE EXISTS(SELECT 1 FROM admin_users WHERE user_id='owner' AND enabled=1 AND role_id='owner')
  ON CONFLICT(user_id) DO UPDATE SET password_hash=excluded.password_hash,password_changed_at=excluded.password_changed_at,force_password_change=0;
END;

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

-- Production use is gated by docs/L10-PRODUCTION-ROLLOUT-ROLLBACK.md: verified encrypted restore,
-- exact read-only baseline, reviewed migration order, and explicit approval of this migration + Worker SHA.
