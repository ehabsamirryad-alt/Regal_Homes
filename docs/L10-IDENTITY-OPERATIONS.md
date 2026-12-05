# L10 identity and role operations

This document describes the implemented L10 branch behavior. It is not a production deployment approval.

## Principals and role policy

There is exactly one bootstrap Owner principal: `user_id=owner`, `username=owner`, `role_id=owner`. The database prevents changing or deleting that principal, creating another Owner, or promoting another account to Owner.

| Capability | Owner | Admin | Editor | Viewer |
|---|---:|---:|---:|---:|
| Read listings | Yes | Yes | Yes | Yes |
| Create listings | Yes | Yes | Yes | No |
| Update listings | Yes | Yes | Yes | No |
| Delete listings | Yes | Yes | No | No |
| Read security / device controls | Yes | Yes | No | No |
| Revoke trusted devices | Yes | Yes | No | No |
| Read own sessions | Yes | Yes | Yes | Yes |
| Revoke own other sessions | Yes | Yes | Yes | Yes |
| Read RBAC roles | Yes | Yes | No | No |
| Read Sentinel | Yes | Yes | No | No |
| Manage user accounts / assign existing roles | Yes | No | No | No |

Session-revocation permission is scoped in the Worker query to `user_id = current.user_id`; it never permits an Editor or Viewer to revoke another account's session. Role definitions and permission grants are fixed by version-controlled migrations; there is no API for arbitrary permission editing.

The Owner may create new accounts only as Viewer. The account must change its temporary password. The Owner may promote it to Editor/Admin only after its own MFA is enabled. The Worker checks this condition and D1 triggers independently enforce it. MFA cannot be removed while an account remains Owner/Admin/Editor; the account must first be demoted (the Owner cannot be demoted).

## Authentication lifecycle

- `POST /api/admin/login`: username + per-user password; generic credential failure; IP/account rate limits.
- `POST /api/admin/mfa/verify`: user-bound, expiring challenge; per-IP/per-user limits; five-attempt ceiling; TOTP replay counter updated atomically; recovery codes consumed once.
- `POST /api/admin/mfa/enroll/start` and `/confirm`: per-user encrypted TOTP secret and new one-time recovery codes. Confirmation atomically claims and consumes the pending enrollment before issuing codes, so concurrent confirmation attempts have exactly one winner.
- `POST /api/admin/password/change`: current-password confirmation, strong replacement, session/challenge invalidation.
- `GET/POST /api/admin/users` and `PATCH /api/admin/users/:id`: Owner-only account management.
- `POST /api/admin/logout`: revokes the presented session and its trusted device, then clears auth cookies.
- `POST /api/admin/setup`: legacy singleton setup is blocked with HTTP 410.
- `POST /api/admin/mfa/disable`: self-disable is blocked; the Owner reset path demotes a delegated privileged user before removing MFA.

Each request resolves the user, enabled state, current role, current permissions, expiry/revocation, MFA requirement, and exact trusted-device binding from D1. A missing or mismatched device binding fails closed. Cookie-authenticated mutations require exact same-origin JSON requests. Session cookies are Secure, HttpOnly and SameSite=Strict.

## Production and rollback

See [L10 production rollout and rollback](L10-PRODUCTION-ROLLOUT-ROLLBACK.md). In particular, never roll back to the legacy Worker while delegated L10 sessions remain active: the old session resolver does not enforce `user_id`. The emergency rollback SQL invalidates all sessions and trusted devices first. Owner credentials/MFA/recovery-code state are mirrored to legacy singleton tables for that Owner-only rollback path; delegated users remain in the L10 tables and are unavailable while the legacy Worker is active.
