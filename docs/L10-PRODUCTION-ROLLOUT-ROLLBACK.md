# L10 production rollout and emergency rollback runbook

Status: **prepared, not executed against production**.

This runbook deliberately separates the code implementation from the production cutover. The production D1 database must remain on the legacy authentication schema until the backup/restore gate and the final approval are complete.

## Read-only production baseline (2026-12-05)

A read-only D1 schema and count inspection confirmed:

- The legacy `admin_config` singleton exists with one row.
- The legacy `admin_mfa_config` singleton exists with one row and MFA enabled.
- The legacy recovery-code table contains 10 rows.
- `admin_sessions` still has the legacy columns only: `token_hash`, `expires_at`, `mfa_verified`, `device_token_hash`.
- L10 tables such as `admin_users`, `admin_user_credentials`, and `admin_user_mfa` are not yet installed in production.
- Six listings are published.
- The live legacy schema contains 16 application tables. The pre-L10 `admin_sessions` columns are exactly `token_hash`, `expires_at`, `mfa_verified`, and `device_token_hash`.
- The L10/RBAC identity tables are absent before migration.
- The one existing session is MFA-verified, unexpired, and its device-token hash matches an active trusted-device row (counts only; no token material was selected).
- The production Worker settings expose the required `DB` D1 binding and `MFA_ENCRYPTION_KEY` secret binding. Secret values were not requested or displayed.
- The current deployed Worker remains the legacy release; the L10 branch has not been deployed.

The CI legacy fixture now reproduces all 16 application table definitions (with synthetic rows only), asserts the exact legacy session columns, preserves six synthetic published listings through migration, and boots the actual Worker against that migrated D1 for the RBAC and L10 lifecycle suites. This is stronger than testing the Worker only against a fresh L10 schema.

No production row was changed during this inspection. Do not copy credentials, hashes, TOTP ciphertext, recovery codes, or session tokens into tickets, logs, or Git.

## Read-only production preflight

Before applying any migration, re-run read-only checks for:
- One `admin_config` row and one enabled `admin_mfa_config` row.
- The expected legacy `admin_sessions` column list.
- Existing recovery-code count and trusted-device state (counts only; never select code hashes or device tokens).
- Six published listings and the full 16-table legacy application schema.
- Absence of the L10/RBAC tables before migration.

Stop if any result differs from the recorded baseline. Never use `SELECT password_hash`, `secret_ciphertext`, recovery-code hashes, or token hashes as a release check.

## Required order for an approved rollout

1. Confirm a recent encrypted D1 export exists in the private `d1-backups` branch.
2. Run the manual remote restore drill from the repository's `d1-restore-drill.yml` workflow and retain its sanitized report. A backup file existing is not the same as a successful restore.
3. Confirm the production Worker has the existing `MFA_ENCRYPTION_KEY` secret configured. Never print or export its value.
4. Apply `database/rbac-session-revocation.sql` exactly once. It adds the RBAC/session columns to the legacy `admin_sessions` table; it is not a repeatable migration because it uses `ALTER TABLE ADD COLUMN`.
5. Apply `database/sentinel-activity.sql` after RBAC; it is idempotent and creates the Sentinel findings table plus Owner/Admin read grants.\n6. Apply `database/l10-user-identities.sql`. It is designed to be additive and re-runnable. It copies the existing Owner password hash, encrypted TOTP secret/counter, and recovery-code hashes into the Owner-scoped rows.
7. Verify the Owner backfill, Owner immutability triggers, session-column backfill, all expected role grants, and foreign-key integrity using read-only SQL. Verify six published listings remain. Do not print any credential material.
8. Deploy the reviewed L10 Worker version only after the migration and local integration suites pass.
9. Verify Owner login/MFA, Viewer creation, forced password change, independent MFA enrollment, Editor/Admin promotion after MFA, role-based listing access, session revocation, logout, and security-event recording.
10. Monitor failed logins, MFA denials, session revocations, D1 errors, and public listing reads before declaring the cutover stable.

## Emergency code rollback

The legacy Worker does **not** enforce `admin_sessions.user_id`. If the Worker is rolled back while L10 sessions still exist, a delegated user's otherwise-valid session could be interpreted by the legacy Worker as an administrator session.

Therefore an approved emergency rollback must:

1. Run `database/l10-emergency-rollback.sql` immediately before restoring the previous Worker version. It marks every session revoked (preserving tombstones for audit), revokes every trusted device, and clears pending MFA challenges/enrollments.
2. Restore the previous Worker version.
3. Sign in again as the bootstrap Owner. The L10 Worker keeps the Owner password hash, encrypted TOTP secret/counter, and recovery-code use state mirrored to the legacy singleton tables so the Owner can authenticate with the previous Worker. Database triggers also mirror Owner password/MFA/recovery-code changes made by the legacy Worker back into L10, and prevent the bootstrap Owner MFA from being disabled while the L10 schema remains installed. A session-metadata trigger also fills L10 session IDs and timestamps when the legacy Worker creates a fresh Owner session.
4. Treat all delegated accounts as unavailable while the legacy Worker is active. Their L10 credentials and audit records remain in D1; do not delete them.
5. Do not drop the additive L10 tables or RBAC/session columns during code rollback. A code rollback is not a database rollback.

## Role-management boundary

The bootstrap Owner has every permission defined by the version-controlled RBAC matrix and is the only principal allowed to create/disable users and assign the existing `viewer`, `editor`, and `admin` roles. Role definitions and permission grants are intentionally immutable at runtime; there is no arbitrary role editor or API for changing individual permission grants. Changes to the matrix require a reviewed migration and CI. This is a deliberate safety boundary, not a missing Owner privilege.

The rollback SQL is intentionally conservative: it invalidates sessions and trust tokens while preserving session tombstones, listings, Owner credentials/MFA, delegated identities, and audit history.

## Stop conditions

Do not proceed with production cutover if any of the following is true:

- The encrypted backup cannot be decrypted and restored into an isolated D1.
- The migration rehearsal against the synthetic legacy-production schema fails.
- Owner password/MFA rollback synchronization tests fail.
- Any local Worker integration, Semgrep, workflow audit, or browser test is failing or has not completed.
- The production schema differs from the recorded legacy baseline.
- The Owner has not explicitly approved the exact migration and Worker release.

A green PR check is not a substitute for the remote restore drill or explicit production approval.
