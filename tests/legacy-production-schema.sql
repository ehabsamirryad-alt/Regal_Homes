-- Synthetic copy of the live production-era schema shape. No live rows or secrets.
CREATE TABLE admin_config (id INTEGER PRIMARY KEY CHECK(id=1), password_hash TEXT NOT NULL);
INSERT INTO admin_config(id,password_hash) VALUES(1,'pbkdf2-sha256$100000$legacy-fixture-salt$legacy-fixture-hash');
CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  mfa_verified INTEGER NOT NULL DEFAULT 0 CHECK(mfa_verified IN (0,1)),
  device_token_hash TEXT
);
INSERT INTO admin_sessions(token_hash,expires_at,mfa_verified,device_token_hash)
VALUES('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',9999999999999,1,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
CREATE TABLE admin_mfa_config (
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  secret_ciphertext TEXT,
  last_totp_counter INTEGER NOT NULL DEFAULT -1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO admin_mfa_config(id,enabled,secret_ciphertext,last_totp_counter,created_at,updated_at)
VALUES(1,1,'v1:synthetic-encrypted-owner-secret',123456,1700000000000,1700000000000);
CREATE TABLE admin_mfa_recovery_codes (
  code_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);
INSERT INTO admin_mfa_recovery_codes(code_hash,created_at,used_at)
VALUES('cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',1700000000000,NULL),
      ('dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',1700000000000,1700000000001);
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
CREATE TABLE trusted_devices (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  first_ip TEXT,
  last_ip TEXT,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  first_city TEXT,
  last_city TEXT,
  first_region TEXT,
  last_region TEXT,
  first_country TEXT,
  last_country TEXT
);
INSERT INTO trusted_devices(id,token_hash,label,first_seen,last_seen,revoked)
VALUES('device-fixture','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','synthetic',1700000000000,1700000000000,0);
