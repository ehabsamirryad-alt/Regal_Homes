CREATE TABLE IF NOT EXISTS security.app_api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start BIGINT NOT NULL,
  request_count BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS app_api_rate_limits_window_start_idx
  ON security.app_api_rate_limits(window_start);
