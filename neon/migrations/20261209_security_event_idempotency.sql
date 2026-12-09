ALTER TABLE security.security_events ADD COLUMN IF NOT EXISTS event_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS security_events_event_key_uq
  ON security.security_events(event_key) 
CREATE TABLE IF NOT EXISTS security.app_api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start BIGINT NOT NULL,
  request_count BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS app_api_rate_limits_window_start_idx ON security.app_api_rate_limits(window_start);
