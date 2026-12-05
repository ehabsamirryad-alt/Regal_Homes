-- One-time migration: bind every admin session to successful MFA verification.
-- Apply after database/mfa-migration.sql and before deploying the Worker update.
ALTER TABLE admin_sessions
  ADD COLUMN mfa_verified INTEGER NOT NULL DEFAULT 0
  CHECK (mfa_verified IN (0, 1));
