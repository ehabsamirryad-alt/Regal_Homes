CREATE TABLE IF NOT EXISTS neon_security_event_outbox (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  route TEXT,
  detail TEXT,
  created_at INTEGER NOT NULL,
  enqueued_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_neon_security_event_outbox_pending
  ON neon_security_event_outbox(enqueued_at, event_id);