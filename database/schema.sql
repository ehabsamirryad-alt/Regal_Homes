CREATE TABLE admin_config (id INTEGER PRIMARY KEY CHECK(id=1), password_hash TEXT NOT NULL);

CREATE TABLE admin_login_attempts (ip TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL, blocked_until INTEGER NOT NULL DEFAULT 0);

CREATE TABLE admin_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, mfa_verified INTEGER NOT NULL DEFAULT 0 CHECK(mfa_verified IN (0,1)), device_token_hash TEXT);

CREATE INDEX idx_admin_sessions_device ON admin_sessions(device_token_hash);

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
