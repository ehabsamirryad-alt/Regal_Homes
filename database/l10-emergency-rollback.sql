-- Emergency code-rollback preparation for the L10 -> legacy Worker path.
-- Run only during an approved incident rollback, immediately before restoring the prior Worker version.
-- The legacy Worker does not enforce admin_sessions.user_id, so ALL sessions must be invalidated.
-- Keep session tombstones for audit; revoked trusted devices make legacy cookies unusable.
-- Preserve per-user credentials, MFA, listings, audit history and the additive schema.

UPDATE admin_sessions SET revoked_at=COALESCE(revoked_at,unixepoch()*1000) WHERE revoked_at IS NULL;
UPDATE trusted_devices SET revoked=1 WHERE revoked=0;
DELETE FROM admin_user_mfa_challenges;
DELETE FROM admin_user_mfa_enrollments;
DELETE FROM admin_mfa_challenges;
DELETE FROM admin_mfa_enrollments;
