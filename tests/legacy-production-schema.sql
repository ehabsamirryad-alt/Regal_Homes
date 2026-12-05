-- Synthetic, secret-free copy of the current production D1 legacy schema.
-- Keep these table/column definitions aligned with the read-only production schema audit.
-- L10/RBAC tables are intentionally absent: CI applies the real additive migrations below.
CREATE TABLE admin_config (id INTEGER PRIMARY KEY CHECK(id=1), password_hash TEXT NOT NULL);
INSERT INTO admin_config(id,password_hash) VALUES(1,'pbkdf2-sha256$100000$legacy-fixture-salt$legacy-fixture-hash');

CREATE TABLE admin_login_attempts (ip TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL, blocked_until INTEGER NOT NULL DEFAULT 0);
CREATE TABLE admin_mfa_challenges (token_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, ip TEXT NOT NULL);
CREATE TABLE admin_mfa_config (
  id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  secret_ciphertext TEXT, last_totp_counter INTEGER NOT NULL DEFAULT -1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
INSERT INTO admin_mfa_config(id,enabled,secret_ciphertext,last_totp_counter,created_at,updated_at)
VALUES(1,1,'v1:synthetic-encrypted-owner-secret',123456,1700000000000,1700000000000);
CREATE TABLE admin_mfa_enrollments (id INTEGER PRIMARY KEY CHECK(id=1), secret_ciphertext TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE admin_mfa_recovery_codes (code_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, used_at INTEGER);
INSERT INTO admin_mfa_recovery_codes(code_hash,created_at,used_at)
VALUES('cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',1700000000000,NULL),
      ('dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',1700000000000,1700000000001);

CREATE TABLE admin_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, mfa_verified INTEGER NOT NULL DEFAULT 0 CHECK(mfa_verified IN (0,1)), device_token_hash TEXT);
INSERT INTO admin_sessions(token_hash,expires_at,mfa_verified,device_token_hash)
VALUES('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',9999999999999,1,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');

CREATE TABLE admin_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL);
CREATE TABLE api_rate_limits (bucket_key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, request_count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE listing_translations (listing_id TEXT NOT NULL, target_lang TEXT NOT NULL, source_hash TEXT NOT NULL, title TEXT, description TEXT, location TEXT, address TEXT, deal_type TEXT, property_type TEXT, price_period TEXT, updated_at TEXT NOT NULL, PRIMARY KEY(listing_id,target_lang,source_hash));
CREATE TABLE listings (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '', deal_type TEXT NOT NULL,
  property_type TEXT NOT NULL, location TEXT NOT NULL, address TEXT DEFAULT '', price REAL,
  price_period TEXT DEFAULT '', area REAL, bedrooms INTEGER DEFAULT 0, bathrooms INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published', photos TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
INSERT INTO listings(id,title,description,deal_type,property_type,location,address,price,price_period,area,bedrooms,bathrooms,status,photos,created_at,updated_at) VALUES
('legacy-1','Legacy listing 1','Synthetic migration fixture','sale','apartment','Madinaty','Area A',1000000,'total',115,2,1,'published','[]','2026-01-01','2026-01-01'),
('legacy-2','Legacy listing 2','Synthetic migration fixture','sale','apartment','Madinaty','Area B',1100000,'total',120,2,1,'published','[]','2026-01-02','2026-01-02'),
('legacy-3','Legacy listing 3','Synthetic migration fixture','rent','apartment','New Cairo','Area C',12000,'monthly',130,3,2,'published','[]','2026-01-03','2026-01-03'),
('legacy-4','Legacy listing 4','Synthetic migration fixture','sale','apartment','New Cairo','Area D',1300000,'total',140,3,2,'published','[]','2026-01-04','2026-01-04'),
('legacy-5','Legacy listing 5','Synthetic migration fixture','sale','apartment','Madinaty','Area E',1400000,'total',150,3,2,'published','[]','2026-01-05','2026-01-05'),
('legacy-6','Legacy listing 6','Synthetic migration fixture','rent','apartment','New Cairo','Area F',15000,'monthly',160,3,2,'published','[]','2026-01-06','2026-01-06');

CREATE TABLE login_attempts (ip TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL);
CREATE TABLE public_page_visits (id INTEGER PRIMARY KEY AUTOINCREMENT, visitor_type TEXT NOT NULL DEFAULT 'visitor', device_id TEXT, ip TEXT, user_agent TEXT, page_path TEXT NOT NULL DEFAULT '/', visited_at INTEGER NOT NULL, city TEXT, region TEXT, country TEXT);
CREATE TABLE security_ai_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, risk_level TEXT NOT NULL, summary TEXT NOT NULL, recommendations TEXT NOT NULL, events_count INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE security_events (id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'info', ip TEXT, user_agent TEXT, route TEXT, detail TEXT, created_at INTEGER NOT NULL, ai_reviewed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE trusted_devices (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL, first_ip TEXT, last_ip TEXT,
  first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
  first_city TEXT, last_city TEXT, first_region TEXT, last_region TEXT, first_country TEXT, last_country TEXT
);
INSERT INTO trusted_devices(id,token_hash,label,first_seen,last_seen,revoked)
VALUES('device-fixture','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','synthetic',1700000000000,1700000000000,0),
      ('device-fixture-2','eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee','synthetic-2',1700000000000,1700000000000,0);

CREATE INDEX idx_admin_mfa_challenges_expiry ON admin_mfa_challenges(expires_at);
CREATE INDEX idx_admin_mfa_recovery_unused ON admin_mfa_recovery_codes(used_at,created_at);
CREATE INDEX idx_admin_sessions_device ON admin_sessions(device_token_hash);
CREATE INDEX idx_public_page_visits_device ON public_page_visits(device_id,visited_at DESC);
CREATE INDEX idx_public_page_visits_time ON public_page_visits(visited_at DESC);
CREATE INDEX idx_security_events_created ON security_events(created_at DESC);
CREATE INDEX idx_trusted_devices_seen ON trusted_devices(last_seen DESC);
CREATE INDEX listings_created_idx ON listings(created_at DESC);
CREATE INDEX listings_public_idx ON listings(status,created_at);
