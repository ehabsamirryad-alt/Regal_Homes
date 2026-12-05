import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
const auth = readFileSync(new URL("../admin-auth-l10.js", import.meta.url), "utf8");
const migration = readFileSync(new URL("../database/l10-user-identities.sql", import.meta.url), "utf8");
const schema = readFileSync(new URL("../database/schema.sql", import.meta.url), "utf8");
const rollback = readFileSync(new URL("../database/l10-emergency-rollback.sql", import.meta.url), "utf8");

test("Worker delegates every L10 authentication route before legacy route dispatch", () => {
  assert.match(worker, /import \{ handleL10Auth, resolveL10Session \} from "\.\/admin-auth-l10\.js"/);
  assert.match(worker, /const l10AuthResponse=await handleL10Auth\(request,env,\{path:p,method:m\}\);if\(l10AuthResponse\)return l10AuthResponse/);
  assert.match(worker, /const currentAdminSession=async\(\)=>\{const current=await resolveL10Session\(request,env\);return current&&!current\.restricted\?current:null\}/);
});

test("No legacy singleton-login fallback is allowed when L10 schema is missing", () => {
  assert.match(auth, /L10 schema is not installed[\s\S]*legacy login fallback is intentionally blocked/);
  assert.match(auth, /path === "\/api\/admin\/setup"[\s\S]*return json\([\s\S]*410/);
  assert.match(auth, /path === "\/api\/admin\/login"[\s\S]*lower\(u\.username\)=\?/);
  assert.doesNotMatch(auth, /FROM admin_config|FROM admin_mfa_config|FROM admin_mfa_challenges/);
});

test("Session identity is resolved from the presented session and device and the enabled user", () => {
  assert.match(auth, /JOIN admin_users u ON u\.user_id=s\.user_id AND u\.enabled=1/);
  assert.match(auth, /s\.token_hash=\? AND s\.expires_at>\? AND s\.revoked_at IS NULL/);
  assert.match(auth, /JOIN trusted_devices td ON td\.token_hash=\? AND td\.revoked=0/);
  assert.match(auth, /c\.force_password_change/);
  assert.match(auth, /mfa_verified/);
});

test("Per-user MFA uses encrypted secrets, atomic replay protection, one-time recovery codes and bounded challenges", () => {
  assert.match(auth, /decryptTotpSecret\(mfa\.secret_ciphertext, env\.MFA_ENCRYPTION_KEY\)/);
  assert.match(auth, /UPDATE admin_user_mfa SET last_totp_counter=\?,updated_at=\? WHERE user_id=\? AND enabled=1 AND last_totp_counter<\?/);
  assert.match(auth, /UPDATE admin_user_mfa_recovery_codes SET used_at=\? WHERE user_id=\? AND code_hash=\? AND used_at IS NULL/);
  assert.match(auth, /attempts=MIN\(attempts\+1,5\)/);
  assert.match(auth, /expires_at/);
});

test("Session insertion is conditional on the same enabled identity and unchanged credential", () => {
  assert.match(auth, /INSERT INTO admin_sessions[\s\S]*SELECT \?,\?,\?,\?,\?,\?,\?,\?,NULL WHERE EXISTS/);
  assert.match(auth, /c\.password_hash=\?/);
  assert.match(auth, /ch\.consumed_at=\?/);
});

test("Delegated accounts start as viewers and can only be elevated after independent MFA", () => {
  assert.match(auth, /b\.roleId !== "viewer"/);
  assert.match(auth, /\["admin", "editor"\]\.includes\(b\.roleId\).*mfa_enabled/);
  assert.match(auth, /if \(current\.role_id !== "owner"\)/);
  assert.match(auth, /\["viewer", "editor", "admin"\]\.includes\(b\.roleId\)/);
  assert.match(auth, /\["owner", "admin", "editor"\]\.includes\(row\.role_id\)/);
  assert.match(auth, /u\.role_id='viewer'/);
  assert.match(auth, /m\.secret_ciphertext=\?/);
  assert.match(auth, /revokeSessions === true/);
  assert.match(migration, /admin_users_block_owner_promotion/);
  assert.match(migration, /admin_users_block_additional_owner_insert/);
});

test("Disable, role changes, password resets and MFA reset invalidate sessions and pending challenges", () => {
  assert.match(auth, /UPDATE admin_sessions SET revoked_at=\? WHERE user_id=\? AND revoked_at IS NULL/);
  assert.match(auth, /DELETE FROM admin_user_mfa_challenges WHERE user_id=\?/);
  assert.match(auth, /resetMfa === true[\s\S]*role_id='viewer'/);
  assert.match(auth, /force_password_change=1/);
});

test("Logout revokes the session and device-bound sessions and clears all auth cookies", () => {
  assert.match(auth, /path === "\/api\/admin\/logout"/);
  assert.match(auth, /UPDATE trusted_devices SET revoked=1 WHERE token_hash=\?/);
  assert.match(auth, /clearCookie\("rh_session"\), clearCookie\("rh_device"\)/);
});

test("Only bootstrap owner can manage users; owner role cannot be assigned through API", () => {
  assert.match(auth, /path === "\/api\/admin\/users" && method === "POST"[\s\S]*current\.role_id !== "owner"/);
  assert.match(auth, /b\.roleId !== "viewer"/);
  assert.match(auth, /target\.user_id === "owner"/);
  assert.match(auth, /path === "\/api\/admin\/mfa\/disable"[\s\S]*}, 403/);
});


test("L10 request path never reads legacy singleton credentials before authentication dispatch", () => {
  assert.match(worker, /const cfg=\{password_hash:null\}/);
  assert.doesNotMatch(worker, /const cfg=await env\.DB\.prepare\(["']SELECT password_hash FROM admin_config/);
  assert.match(worker, /const l10AuthResponse=await handleL10Auth\(request,env,\{path:p,method:m\}\);if\(l10AuthResponse\)return l10AuthResponse/);
});

test("L10 sessions fail closed when the device binding is missing or mismatched", () => {
  assert.match(auth, /if \(!row \|\| row\.device_token_hash !== deviceHash\) return null/);
});

test("Cookie-authenticated mutations require exact same-origin JSON requests", () => {
  assert.match(worker, /if\(!origin\|\|origin!==u\.origin\|\|site===\"cross-site\"\)return new Response\(\"Forbidden\",\{status:403/);
  assert.match(worker, /if\(!ct\.toLowerCase\(\)\.includes\(\"application\/json\"\)\)return new Response\(\"Unsupported Media Type\",\{status:415/);
});


test("Bootstrap owner rollback credentials and MFA state stay synchronized with legacy storage", () => {
  assert.match(auth, /current\.user_id === "owner"[\s\S]*UPDATE admin_config SET password_hash/);
  assert.match(auth, /row\.user_id === "owner"[\s\S]*UPDATE admin_mfa_config SET last_totp_counter/);
  assert.match(auth, /row\.user_id === "owner"[\s\S]*UPDATE admin_mfa_recovery_codes SET used_at/);
  assert.match(auth, /current\.user_id === "owner"[\s\S]*INSERT INTO admin_mfa_config/);
  assert.match(auth, /DELETE FROM admin_mfa_recovery_codes/);
});


test("Emergency code rollback invalidates every session and trusted device without deleting L10 identity data", () => {
  assert.match(rollback, /UPDATE admin_sessions SET revoked_at/);
  assert.match(rollback, /UPDATE trusted_devices SET revoked=1/);
  assert.match(rollback, /DELETE FROM admin_user_mfa_challenges/);
  assert.match(rollback, /DELETE FROM admin_user_mfa_enrollments/);
  assert.doesNotMatch(rollback, /DROP TABLE|DROP COLUMN|DELETE FROM admin_user_credentials|DELETE FROM admin_user_mfa\b/);
});


test("D1 itself blocks privileged roles without MFA and blocks privileged MFA removal", () => {
  assert.match(migration, /admin_users_block_privileged_insert/);
  assert.match(migration, /admin_users_require_mfa_for_privileged_role/);
  assert.match(schema, /admin_users_block_privileged_insert/);
  assert.match(migration, /MFA must be enabled before assigning a privileged role/);
  assert.match(migration, /admin_user_mfa_prevent_privileged_disable/);
  assert.match(migration, /privileged users must be demoted before MFA is disabled/);
  assert.match(migration, /admin_user_mfa_prevent_privileged_delete/);
  assert.match(schema, /admin_users_require_mfa_for_privileged_role/);
  assert.match(schema, /admin_user_mfa_prevent_privileged_disable/);
  assert.match(schema, /admin_user_mfa_prevent_privileged_delete/);
  assert.match(migration, /admin_config_create_owner_credential/);
  assert.match(migration, /admin_config_sync_owner_credential/);
  assert.match(migration, /admin_mfa_recovery_codes_sync_owner_insert/);
  assert.match(migration, /admin_mfa_recovery_codes_sync_owner_delete/);
  assert.match(migration, /admin_sessions_fill_l10_metadata/);
  assert.match(schema, /admin_sessions_fill_l10_metadata/);
  assert.match(migration, /admin_mfa_config_sync_owner_state/);
  assert.match(migration, /admin_mfa_config_block_owner_disable/);
  assert.match(migration, /admin_mfa_recovery_codes_sync_owner_use/);
  assert.match(schema, /admin_config_sync_owner_credential/);
  assert.match(schema, /admin_mfa_config_sync_owner_state/);

});
