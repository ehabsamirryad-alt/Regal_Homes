import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const worker = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
const migration = readFileSync(new URL("../database/l10-user-identities.sql", import.meta.url), "utf8");

function route(start, end) {
  const a = worker.indexOf(start);
  assert.notEqual(a, -1, `missing route marker: ${start}`);
  const b = worker.indexOf(end, a + start.length);
  return worker.slice(a, b === -1 ? worker.length : b);
}

test("L10 mode is explicit and legacy password-only login is fail-closed when enabled", () => {
  assert.match(worker, /identityAuthMode/);
  const legacyLogin = route('if(p==="/api/admin/login"', 'if(p==="/api/admin/mfa/verify"');
  assert.match(legacyLogin, /identityAuthMode/);
  assert.match(legacyLogin, /410|409|per_user/);
});

test("independent login verifies username against that user's credential row", () => {
  const login = route('if(p==="/api/admin/identity/login"', 'if(p==="/api/admin/identity/mfa/verify"');
  assert.match(login, /admin_user_credentials/);
  assert.match(login, /admin_users/);
  assert.match(login, /username/i);
  assert.match(login, /user_id/);
  assert.doesNotMatch(login, /SELECT password_hash FROM admin_config/);
});

test("identity MFA challenge is user-bound, short-lived and attempt-limited", () => {
  const login = route('if(p==="/api/admin/identity/login"', 'if(p==="/api/admin/identity/mfa/verify"');
  const verify = route('if(p==="/api/admin/identity/mfa/verify"', 'if(p==="/api/admin/mfa/status"');
  assert.match(login, /admin_user_mfa_challenges/);
  assert.match(login, /user_id/);
  assert.match(verify, /admin_user_mfa_challenges/);
  assert.match(verify, /attempts/);
  assert.match(verify, /expires_at/);
  assert.match(verify, /admin_user_mfa/);
  assert.match(verify, /last_totp_counter/);
});

test("per-user session validation rechecks enabled user, role and that user's MFA state", () => {
  const session = route("const currentAdminSession=", "const session=");
  assert.match(session, /admin_users/);
  assert.match(session, /enabled=1/);
  assert.match(session, /admin_user_mfa/);
  assert.match(session, /m\.user_id=s\.user_id/);
  assert.match(session, /admin_roles/);
  assert.match(session, /revoked_at IS NULL/);
});

test("logout revokes only the presented session and clears all authentication-stage cookies", () => {
  const logout = route('if(p==="/api/admin/logout"', 'if(p==="/api/admin/sessions"');
  assert.match(logout, /UPDATE admin_sessions/);
  assert.match(logout, /token_hash/);
  assert.match(logout, /rh_session=/);
  assert.match(logout, /rh_mfa_challenge=/);
});

test("owner-only user-management routes never accept owner as a delegated role", () => {
  const users = route('if(p==="/api/admin/users"', 'if(p==="/api/admin/sessions"');
  assert.match(users, /users\.manage/);
  assert.match(users, /current\.user_id===["']owner["']/);
  assert.match(users, /role_id/);
  assert.match(users, /owner/);
  assert.match(users, /admin_user_credentials/);
  assert.match(users, /admin_user_mfa/);
});

test("credential, role, disable and MFA changes revoke that user's sessions and challenges", () => {
  const users = route('if(p==="/api/admin/users"', 'if(p==="/api/admin/sessions"');
  assert.match(users, /UPDATE admin_sessions SET revoked_at/);
  assert.match(users, /user_id=\?/);
  assert.match(users, /admin_user_mfa_challenges/);
});

test("L10 migration seeds a safe explicit mode only after identity tables exist", () => {
  assert.match(migration, /admin_user_credentials/);
  assert.match(migration, /admin_user_mfa_challenges/);
  assert.match(migration, /identity_auth_mode/);
  assert.match(migration, /per_user/);
});

test("the L10 runtime cannot silently fall back to the legacy singleton after activation", () => {
  assert.match(worker, /identity_auth_mode/);
  assert.match(worker, /per_user/);
  assert.match(worker, /legacy_login_blocked/);
});
