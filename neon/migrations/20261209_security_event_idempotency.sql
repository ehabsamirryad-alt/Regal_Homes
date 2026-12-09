ALTER TABLE security.security_events ADD COLUMN IF NOT EXISTS event_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS security_events_event_key_uq
  ON security.security_events(event_key) WHERE event_key IS NOT NULL;