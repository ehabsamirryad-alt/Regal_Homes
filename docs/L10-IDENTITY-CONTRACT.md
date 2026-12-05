# REGAL SENTINEL L10 — Identity and authorization contract

Status: implementation contract for the isolated runtime branch. This document is not evidence that the Worker routes are implemented or production-ready.

## Non-negotiable authorization model

The browser supplies credentials and opaque cookies only. It never supplies an authoritative user_id, role_id, permission list, MFA state, or session owner. The Worker derives identity from the hashed session token, then loads the enabled user, role and permission grants from D1 for every privileged request. Unknown routes and unknown permissions deny by default.

## Role matrix

| Capability | Owner | Admin | Editor | Viewer |
|---|---:|---:|---:|---:|
| listings.read | yes | yes | yes | yes |
| listings.create | yes | yes | yes | no |
| listings.update | yes | yes | yes | no |
| listings.delete | yes | yes | no | no |
| security.read | yes | yes | no | no |
| devices.revoke | yes | yes | no | no |
| sessions.read | yes | yes | yes | yes |
| sessions.revoke | yes | yes | yes | no |
| rbac.read | yes | yes | no | no |
| users.manage | yes | no | no | no |
| roles.manage / permissions.manage | bootstrap owner only | no | no | no |
| owner transfer / owner creation | never through L10 | no | no | no |

The immutable bootstrap principal is user_id `owner`. No delegated role can create, promote, rename, disable, delete, reset or impersonate that principal. Generic user-management APIs must reject role_id `owner` even if the caller is Owner.

## Required route contract

- `POST /api/admin/identity/login`: username + password; case-insensitive username lookup; verify only that user's credential hash; rate limit by IP and account; do not reveal whether username exists.
- `POST /api/admin/identity/mfa/verify`: accept only a short-lived, hashed, user-bound challenge; verify that user's encrypted TOTP secret or consume one of that user's recovery hashes exactly once; atomically advance TOTP counter; enforce expiry and attempt ceiling.
- `POST /api/admin/logout`: revoke only the presented session; clear session, MFA challenge and transient auth cookies.
- `GET /api/admin/identity/status`: derive current identity and permissions server-side; never echo secrets or raw tokens.
- `/api/admin/users`: bootstrap-owner-only list/create/update/disable/reset/revoke operations; validate role allow-list; reject self-escalation and all owner-role assignment.
- `/api/admin/identity/mfa/enroll/start` and `confirm`: bind enrollment to authenticated user; require recent re-authentication; expire pending enrollment; reveal recovery codes once only.

Legacy `/api/admin/login` and `/api/admin/mfa/verify` must return a non-authenticating deprecation response (410) whenever the explicit D1 auth mode is `per_user`. There must be no fallback to `admin_config`, `admin_mfa_config`, or legacy recovery-code tables after activation. Before activation, legacy mode remains unchanged for safe rollback. Mode switching must be an explicit migration/operations action, never inferred from missing tables.

## Session invariant

Every session is bound to exactly one user_id and has a unique session_id, hashed token, created_at, expires_at, last_seen and nullable revoked_at. Each request must verify:
1. token hash matches exactly one unexpired, unrevoked session;
2. user exists and enabled=1;
3. role exists and current D1 grants authorize the requested permission;
4. if that user's MFA is enabled, this exact session has mfa_verified=1;
5. device binding is valid where device trust is required.

Changing password, role, enabled state, or MFA state must transactionally revoke all sessions and pending challenges for that user. Logout of user A must not revoke user B's sessions. Revoked sessions stay invalid even if the browser replays the cookie.

## Required security controls

- Use parameterized D1 statements and fixed permission identifiers.
- Validate Origin/CSRF for cookie-authenticated state-changing requests; use Secure, HttpOnly, SameSite=Strict cookies.
- Do not store raw session/challenge tokens, OTPs, passwords, recovery codes or plaintext TOTP secrets.
- Encrypt TOTP secrets with the existing dedicated encryption key; fail closed if the key is absent or decryption fails.
- Recovery codes must be user-scoped keyed hashes, one-time, consumed with a conditional atomic update.
- TOTP replay protection must update the counter conditionally in the same successful verification path.
- Apply per-IP and per-account throttles; challenge expiry and max attempts are enforced in D1.
- Audit only event type, user id (or null), result, bounded reason code and timestamp; never secrets.
- Do not add autonomous privilege changes, code mutation or deployment.

## Required adversarial acceptance tests

1. Two users with different roles authenticate concurrently and cannot read or revoke each other's sessions.
2. Forged user_id, role_id, permissions, MFA state or session id in JSON/cookies cannot alter server identity.
3. Editor, Viewer and Admin cannot invoke users.manage or owner-only endpoints.
4. No delegated user can create/promote/rename/disable/delete bootstrap Owner or modify Owner permissions.
5. Disabled users and revoked/expired sessions are denied on the next request.
6. Password, role, disable and MFA changes revoke every session and challenge for only the affected user.
7. Replayed TOTP counter and reused recovery code fail, including concurrent duplicate requests.
8. Expired, consumed, wrong-user and over-attempt challenges fail closed.
9. CSRF/Origin mismatch and missing/invalid cookie fail state-changing operations.
10. Legacy routes return 410 after per_user activation; no singleton credential/MFA query is reachable from the active auth path.
11. Migration is repeatable; rollback procedure is rehearsed against a disposable D1 snapshot.
12. Run integration tests against a real loopback Worker + disposable D1, not only source-text assertions.

## Release gate

Do not activate per_user mode, merge dependent PRs, apply migrations to production, or deploy until all runtime routes, browser flows, adversarial tests, encrypted backup and isolated restore drill pass. A green static test alone is insufficient. Record test run IDs, commit SHA, fixture version and sanitized evidence in the PR.
