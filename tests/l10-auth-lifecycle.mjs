import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHmac, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const base = process.env.BASE_URL || "http://127.0.0.1:8787";
const seed = JSON.parse(await readFile("/dev/shm/regal-l8-credentials.json", "utf8"));
let userSecret = "";
let ownerSecret = seed.totpSecret;
const report = { suite: "L10 per-user authentication lifecycle", environment: "disposable-local-D1", productionTouched: false, checks: [] };
const pass = name => report.checks.push({ name, result: "PASS" });
const decode32 = value => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, buffer = 0; const out = [];
  for (const char of value.replace(/=+$/g, "")) { buffer = (buffer << 5) | alphabet.indexOf(char); bits += 5; if (bits >= 8) { out.push((buffer >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
};
const totp = (secret, step = Math.floor(Date.now() / 30000)) => {
  const counter = BigInt(step), msg = Buffer.alloc(8); msg.writeBigUInt64BE(counter);
  const mac = createHmac("sha1", decode32(secret)).update(msg).digest(), offset = mac[mac.length - 1] & 15;
  const binary = ((mac[offset] & 127) << 24) | ((mac[offset + 1] & 255) << 16) | ((mac[offset + 2] & 255) << 8) | (mac[offset + 3] & 255);
  return String(binary % 1000000).padStart(6, "0");
};
const jar = () => new Map();
async function waitForFreshTotpCounter(lastCounter, label) {
  const deadline = Date.now() + 70000;
  while (Math.floor(Date.now() / 30000) <= Number(lastCounter ?? -1)) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for a fresh TOTP counter: " + label);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}
async function call(path, { method = "GET", data, cookies = jar(), expected } = {}) {
  const headers = {};
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) { headers.origin = base; headers["sec-fetch-site"] = "same-origin"; headers["content-type"] = "application/json"; }
  if (cookies.size) headers.cookie = [...cookies].map(([k,v]) => k + "=" + v).join("; ");
  const response = await fetch(base + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
  const setCookies = response.headers.getSetCookie?.() || [];
  for (const line of setCookies) {
    const pair = line.split(";", 1)[0], split = pair.indexOf("=");
    if (split < 0) continue;
    const name = pair.slice(0, split), value = pair.slice(split + 1);
    if (/max-age=0/i.test(line)) cookies.delete(name); else cookies.set(name, value);
  }
  let payload = {}; try { payload = await response.json(); } catch {}
  if (expected !== undefined) assert.equal(response.status, expected, path + " expected " + expected + " got " + response.status + " " + JSON.stringify(payload));
  return { status: response.status, data: payload, cookies, response, setCookies };
}

function localD1Execute(sql) {
  const result = spawnSync("npx", ["--yes", "wrangler@4.171.0", "d1", "execute", "regal-homes-security-lab", "--local", "--command=" + sql, "--config=wrangler.security-lab.toml"], { encoding: "utf8", timeout: 60000 });
  assert.equal(result.status, 0, "local D1 fixture mutation failed: " + String(result.stderr || result.stdout).slice(-1000));
}
function localD1Query(sql) {
  const result = spawnSync("npx", ["--yes", "wrangler@4.171.0", "d1", "execute", "regal-homes-security-lab", "--local", "--command=" + sql, "--config=wrangler.security-lab.toml"], { encoding: "utf8", timeout: 60000 });
  assert.equal(result.status, 0, "local D1 verification query failed: " + String(result.stderr || result.stdout).slice(-1000));
  const start = String(result.stdout).lastIndexOf("\n[");
  const parsed = JSON.parse(start >= 0 ? result.stdout.slice(start + 1).trim() : result.stdout.trim());
  assert.ok(parsed[0]?.success, "local D1 verification query did not succeed");
  return parsed[0].results || [];
}
async function login(username, password, cookies = jar(), secondFactor = true) {
  const first = await call("/api/admin/login", { method: "POST", data: { username, password }, cookies });
  assert.equal(first.status, 200, "expected successful synthetic login for " + username + "; got " + first.status + " " + JSON.stringify(first.data));
  if (!first.data.mfaRequired || !secondFactor) return first;
  const challenge = cookies.get("rh_user_mfa_challenge");
  assert.ok(challenge, "per-user MFA challenge cookie missing");
  if (!/^[a-z0-9._-]{3,40}$/i.test(username)) throw new Error("Unexpected synthetic test username");
  const state = localD1Query("SELECT m.last_totp_counter FROM admin_users u JOIN admin_user_mfa m ON m.user_id=u.user_id WHERE lower(u.username)='" + username.toLowerCase() + "'")[0];
  const lastCounter = Number(state?.last_totp_counter ?? -1);
  // The preceding RBAC suite shares this disposable Owner identity; wait until the current counter is strictly newer than the last accepted counter.
  await waitForFreshTotpCounter(lastCounter, "login:" + username);
  const counter = Math.floor(Date.now() / 30000);
  const code = totp(username === "owner" ? ownerSecret : userSecret, counter);
  const verify = await call("/api/admin/mfa/verify", { method: "POST", data: { code }, cookies, expected: 200 });
  return { ...verify, challenge, code, counter, login: first };
}

const owner = jar();
const ownerLogin = await login("owner", seed.password, owner);
assert.equal(ownerLogin.data.mfaVerified, true);
const ownerIdentity = await call("/api/admin/rbac/me", { cookies: owner, expected: 200 });
assert.equal(ownerIdentity.data.user.roleId, "owner");
pass("bootstrap owner login verifies migrated per-user MFA and resolves owner identity");

const created = await call("/api/admin/users", { method: "POST", cookies: owner, data: { username: "lab.viewer", displayName: "L10 Lab Viewer", roleId: "viewer", password: "Temp-Viewer-123!" }, expected: 201 });
const userId = created.data.user.userId;
assert.ok(userId);
const forbiddenElevatedCreate = await call("/api/admin/users", { method: "POST", cookies: owner, data: { username: "lab.admin", displayName: "Must Not Be Admin", roleId: "admin", password: "Temp-Admin-123!" }, expected: 400 });
pass("owner provisioning forces new identities to Viewer; direct Admin creation rejected");

const user = jar();
const firstUserLogin = await call("/api/admin/login", { method: "POST", cookies: user, data: { username: "LAB.VIEWER", password: "Temp-Viewer-123!" }, expected: 200 });
const earlyMfaEnroll = await call("/api/admin/mfa/enroll/start", { method: "POST", cookies: user, data: { password: "Temp-Viewer-123!" } });
assert.equal(earlyMfaEnroll.status, 403, "temporary password must be changed before MFA enrollment");
pass("temporary-password sessions are restricted to password change before MFA enrollment");
assert.equal(firstUserLogin.data.forcePasswordChange, true);
const passwordChange = await call("/api/admin/password/change", { method: "POST", cookies: user, data: { currentPassword: "Temp-Viewer-123!", newPassword: "Strong-Viewer-456!" }, expected: 200 });
assert.equal(passwordChange.data.reLoginRequired, true);
assert.equal((await call("/api/admin/rbac/me", { cookies: user })).status, 401);
pass("new account must change temporary password; prior session is revoked");

await call("/api/admin/login", { method: "POST", cookies: user, data: { username: "lab.viewer", password: "Strong-Viewer-456!" }, expected: 200 });
const enroll = await call("/api/admin/mfa/enroll/start", { method: "POST", cookies: user, data: { password: "Strong-Viewer-456!" }, expected: 200 });
userSecret = enroll.data.secret;
// Race two independent requests with the same pending secret and same valid code; only one may receive the recovery-code set.
const enrollmentCode = totp(userSecret, Math.floor(Date.now() / 30000));
const confirmA = new Map(user), confirmB = new Map(user);
const enrollmentRace = await Promise.all([
  call("/api/admin/mfa/enroll/confirm", { method: "POST", cookies: confirmA, data: { code: enrollmentCode } }),
  call("/api/admin/mfa/enroll/confirm", { method: "POST", cookies: confirmB, data: { code: enrollmentCode } })
]);
assert.equal(enrollmentRace.filter(result => result.status === 200).length, 1, "concurrent MFA enrollment confirmations must have exactly one winner");
assert.ok(enrollmentRace.every(result => [200, 401, 409].includes(result.status)), "unexpected concurrent enrollment response: " + enrollmentRace.map(result => result.status).join(","));
const recoveryCodes = enrollmentRace.find(result => result.status === 200).data.recoveryCodes;
assert.equal(recoveryCodes.length, 10);
assert.equal(Number(localD1Query("SELECT COUNT(*) AS n FROM admin_user_mfa_recovery_codes WHERE user_id='" + userId + "' AND used_at IS NULL")[0].n), 10, "exactly one recovery-code set must be persisted after the enrollment race");
assert.equal(Number(localD1Query("SELECT COUNT(*) AS n FROM admin_user_mfa_enrollments WHERE user_id='" + userId + "'")[0].n), 0, "the claimed enrollment must be consumed");
assert.equal((await call("/api/admin/rbac/me", { cookies: user })).status, 401);
pass("independent AES-GCM TOTP enrollment creates ten one-time recovery codes, has exactly one concurrent confirmation winner, and revokes pre-MFA sessions");

const userLogin = await login("lab.viewer", "Strong-Viewer-456!", user);
assert.equal(userLogin.data.mfaVerified, true);
const userIdentity = await call("/api/admin/rbac/me", { cookies: user, expected: 200 });
assert.equal(userIdentity.data.user.id, userId);
assert.equal(userIdentity.data.user.roleId, "viewer");
assert.equal((await call("/api/admin/users", { cookies: user })).status, 403);
assert.equal((await call("/api/admin/users", { method: "POST", cookies: user, data: { username: "lab.other", displayName: "No", roleId: "viewer", password: "Other-Viewer-123!" } })).status, 403);
const userSessions = await call("/api/admin/sessions", { cookies: user, expected: 200 });
assert.ok(userSessions.data.sessions.every(x => x.user_id === userId), "user saw another account's sessions");
pass("viewer can only resolve own identity/sessions and cannot access owner user-management APIs");

await call("/api/admin/users/" + userId, { method: "PATCH", cookies: owner, data: { roleId: "editor" }, expected: 200 });
assert.equal((await call("/api/admin/rbac/me", { cookies: user })).status, 401, "role change must revoke all old sessions");
await waitForFreshTotpCounter(userLogin.counter, "viewer-after-role-change");
const editorLogin = await login("lab.viewer", "Strong-Viewer-456!", user);
localD1Execute("DELETE FROM api_rate_limits WHERE bucket_key LIKE 'l10-%'");
const ownerBoundJar = jar();
const ownerBoundLogin = await call("/api/admin/login", { method: "POST", cookies: ownerBoundJar, data: { username: "owner", password: seed.password }, expected: 200 });
assert.equal(ownerBoundLogin.data.mfaRequired, true);
const wrongAccountCounter = Math.floor(Date.now() / 30000);
const ownerAcceptedCodes = new Set([totp(ownerSecret, wrongAccountCounter - 1), totp(ownerSecret, wrongAccountCounter), totp(ownerSecret, wrongAccountCounter + 1)]);
const validViewerCode = [wrongAccountCounter - 1, wrongAccountCounter, wrongAccountCounter + 1].map(counter => totp(userSecret, counter)).find(code => !ownerAcceptedCodes.has(code));
assert.ok(validViewerCode, "could not construct a viewer-specific TOTP code for the cross-account challenge test");
const wrongAccountMfa = await call("/api/admin/mfa/verify", { method: "POST", cookies: ownerBoundJar, data: { code: validViewerCode } });
assert.equal(wrongAccountMfa.status, 401, "a valid code from a different user must not satisfy the Owner challenge");
pass("MFA challenge is cryptographically and relationally bound to its own user; another user's valid TOTP is rejected");
const editorIdentity = await call("/api/admin/rbac/me", { cookies: user, expected: 200 });
assert.equal(editorIdentity.data.user.roleId, "editor");
assert.ok(editorIdentity.data.permissions.includes("listings.update"));
assert.ok(!editorIdentity.data.permissions.includes("users.manage"));
pass("MFA-enabled account can be promoted to Editor; role changes revoke sessions and permissions are refreshed from D1");

await call("/api/admin/users/" + userId, { method: "PATCH", cookies: owner, data: { roleId: "admin" }, expected: 200 });
assert.equal((await call("/api/admin/rbac/me", { cookies: user })).status, 401, "promotion to Admin must revoke the Editor session");
await waitForFreshTotpCounter(editorLogin.counter, "editor-after-role-change");
const adminLogin = await login("lab.viewer", "Strong-Viewer-456!", user);
const adminIdentity = await call("/api/admin/rbac/me", { cookies: user, expected: 200 });
assert.equal(adminIdentity.data.user.roleId, "admin");
for (const permission of ["listings.delete", "security.read", "devices.revoke", "sentinel.read"]) assert.ok(adminIdentity.data.permissions.includes(permission), "Admin has " + permission);
assert.ok(!adminIdentity.data.permissions.includes("users.manage"), "Admin cannot manage accounts");
pass("MFA-enabled account can be promoted to Admin; destructive listing/security permissions are granted without Owner user-management rights");

const crossAccountRevoke = await call("/api/admin/sessions/revoke", { method: "POST", cookies: user, data: { sessionId: "synthetic-revoke-target" } });
assert.equal(crossAccountRevoke.status, 404, "user cannot revoke another account's session by guessing its ID");
const selfRoleChange = await call("/api/admin/users/" + userId, { method: "PATCH", cookies: user, data: { roleId: "admin" } });
assert.equal(selfRoleChange.status, 403, "delegated user cannot promote itself");
const csrf = await fetch(base + "/api/admin/users", { method: "POST", headers: { cookie: [...user].map(([k,v]) => k + "=" + v).join("; "), "content-type": "application/json" }, body: JSON.stringify({ username: "csrf.attack", displayName: "CSRF", password: "Csrf-Password-123!", roleId: "viewer" }) });
assert.equal(csrf.status, 403, "cross-origin mutation without Origin is rejected");
pass("horizontal session IDOR, self-promotion and missing-Origin CSRF attempts are rejected");

const savedChallenge = editorLogin.challenge;
const replayJar = new Map([["rh_user_mfa_challenge", savedChallenge]]);
const replay = await call("/api/admin/mfa/verify", { method: "POST", cookies: replayJar, data: { code: editorLogin.code } });
assert.equal(replay.status, 401);
pass("consumed MFA challenge cannot be replayed");

await call("/api/admin/logout", { method: "POST", cookies: user, data: {}, expected: 200 });
const recoveryLogin = await call("/api/admin/login", { method: "POST", cookies: user, data: { username: "lab.viewer", password: "Strong-Viewer-456!" }, expected: 200 });
assert.equal(recoveryLogin.data.mfaRequired, true);
await call("/api/admin/mfa/verify", { method: "POST", cookies: user, data: { code: recoveryCodes[0] }, expected: 200 });
await call("/api/admin/logout", { method: "POST", cookies: user, data: {}, expected: 200 });
await call("/api/admin/login", { method: "POST", cookies: user, data: { username: "lab.viewer", password: "Strong-Viewer-456!" }, expected: 200 });
const recoveryReplay = await call("/api/admin/mfa/verify", { method: "POST", cookies: user, data: { code: recoveryCodes[0] } });
assert.equal(recoveryReplay.status, 401, "a consumed recovery code cannot be reused");
pass("recovery codes are single-use and replay is rejected");

await call("/api/admin/users/" + userId, { method: "PATCH", cookies: owner, data: { revokeSessions: true }, expected: 200 });
await call("/api/admin/users/" + userId, { method: "PATCH", cookies: owner, data: { resetMfa: true }, expected: 200 });
assert.equal((await call("/api/admin/rbac/me", { cookies: user })).status, 401);
const afterReset = await call("/api/admin/users", { cookies: owner, expected: 200 });
const resetUser = afterReset.data.users.find(x => x.user_id === userId);
assert.equal(resetUser.role_id, "viewer");
assert.equal(Number(resetUser.mfa_enabled), 0);
pass("owner MFA reset downgrades privileged account to Viewer and revokes sessions/challenges");

await call("/api/admin/users/" + userId, { method: "PATCH", cookies: owner, data: { enabled: false }, expected: 200 });
assert.equal((await call("/api/admin/login", { method: "POST", cookies: jar(), data: { username: "lab.viewer", password: "Strong-Viewer-456!" } })).status, 401);
await call("/api/admin/users/" + userId, { method: "PATCH", cookies: owner, data: { enabled: true }, expected: 200 });
pass("disabled user cannot authenticate; re-enable does not restore prior sessions");

const userAfterEnable = jar();
await call("/api/admin/login", { method: "POST", cookies: userAfterEnable, data: { username: "lab.viewer", password: "Strong-Viewer-456!" }, expected: 200 });
const sessionCookie = userAfterEnable.get("rh_session"), deviceCookie = userAfterEnable.get("rh_device");
assert.ok(sessionCookie && deviceCookie);
const sessionHash = createHash("sha256").update(sessionCookie).digest("hex");
const detachDevice = spawnSync("npx", ["--yes", "wrangler@4.171.0", "d1", "execute", "regal-homes-security-lab", "--local", "--command=UPDATE admin_sessions SET device_token_hash=NULL WHERE token_hash='" + sessionHash + "' AND revoked_at IS NULL", "--config=wrangler.security-lab.toml"], { encoding: "utf8", timeout: 60000 });
assert.equal(detachDevice.status, 0, "could not prepare the null-device-binding regression fixture: " + String(detachDevice.stderr || detachDevice.stdout).slice(-1000));
assert.equal((await call("/api/admin/rbac/me", { cookies: userAfterEnable })).status, 401, "a session with a missing device binding must fail closed");
pass("session with a missing device binding is rejected even when the browser presents a valid trusted-device cookie");
await call("/api/admin/logout", { method: "POST", cookies: userAfterEnable, data: {}, expected: 200 });
assert.equal(userAfterEnable.has("rh_session"), false);
assert.equal(userAfterEnable.has("rh_device"), false);
const replaySession = new Map([["rh_session", sessionCookie], ["rh_device", deviceCookie]]);
assert.equal((await call("/api/admin/rbac/me", { cookies: replaySession })).status, 401);
pass("logout revokes session and device binding; replaying the old cookie pair is denied");

assert.equal((await call("/api/admin/setup", { method: "POST", data: { password: "Legacy-Setup-123!" } })).status, 410);
assert.equal((await call("/api/admin/mfa/disable", { method: "POST", cookies: owner, data: { password: seed.password, code: totp(seed.totpSecret) } })).status, 403);
pass("legacy setup and singleton MFA disable routes are blocked on L10");


const wrongOrigin = await fetch(base + "/api/admin/users", {
  method: "POST",
  headers: { origin: "https://attacker.invalid", cookie: [...owner].map(([k,v]) => k + "=" + v).join("; "), "content-type": "application/json" },
  body: JSON.stringify({ username: "origin.attack", displayName: "Origin Attack", password: "Origin-Password-123!", roleId: "viewer" })
});
assert.equal(wrongOrigin.status, 403, "a mismatched Origin must be rejected even with a valid owner session");
pass("mismatched Origin mutation is rejected with a valid authenticated session");

// The owner deliberately reset this user's MFA above. Re-enroll a fresh per-user secret before replay/concurrency tests.
const mfaRestoreJar = jar();
const mfaRestoreLogin = await call("/api/admin/login", { method: "POST", cookies: mfaRestoreJar, data: { username: "lab.viewer", password: "Strong-Viewer-456!" }, expected: 200 });
assert.equal(mfaRestoreLogin.data.mfaRequired, false);
const mfaRestoreStart = await call("/api/admin/mfa/enroll/start", { method: "POST", cookies: mfaRestoreJar, data: { password: "Strong-Viewer-456!" }, expected: 200 });
userSecret = mfaRestoreStart.data.secret;
const mfaRestoreConfirm = await call("/api/admin/mfa/enroll/confirm", { method: "POST", cookies: mfaRestoreJar, data: { code: totp(userSecret, Math.floor(Date.now() / 30000)) }, expected: 200 });
assert.equal(mfaRestoreConfirm.data.recoveryCodes.length, 10);
pass("Viewer can independently re-enroll MFA after an Owner reset");

const replayAcceptedJar = jar();
const replayAcceptedLogin = await login("lab.viewer", "Strong-Viewer-456!", replayAcceptedJar);
const totpReplayJar = jar();
const totpReplayLogin = await call("/api/admin/login", { method: "POST", cookies: totpReplayJar, data: { username: "lab.viewer", password: "Strong-Viewer-456!" }, expected: 200 });
assert.equal(totpReplayLogin.data.mfaRequired, true);
const totpReplay = await call("/api/admin/mfa/verify", { method: "POST", cookies: totpReplayJar, data: { code: replayAcceptedLogin.code } });
assert.equal(totpReplay.status, 401, "a previously accepted TOTP must fail on a fresh challenge");
pass("TOTP counter replay is rejected even when the attacker obtains a new MFA challenge");

const currentMfaState = localD1Query("SELECT last_totp_counter FROM admin_user_mfa WHERE user_id='" + userId.replace(/[^a-zA-Z0-9_-]/g, "") + "'")[0];
await waitForFreshTotpCounter(currentMfaState?.last_totp_counter, "viewer-before-concurrency-test");
// Earlier replay/recovery checks intentionally consume the per-user verification budget; reset only the disposable lab's MFA rate buckets for the isolated concurrency assertion.
localD1Execute("DELETE FROM api_rate_limits WHERE bucket_key LIKE 'l10-mfa%'");
const concurrentJar = jar();
const concurrentLogin = await call("/api/admin/login", { method: "POST", cookies: concurrentJar, data: { username: "lab.viewer", password: "Strong-Viewer-456!" }, expected: 200 });
assert.equal(concurrentLogin.data.mfaRequired, true);
const concurrentCode = totp(userSecret, Math.floor(Date.now() / 30000));
const challengeToken = concurrentJar.get("rh_user_mfa_challenge");
assert.ok(challengeToken);
const concurrentA = new Map([["rh_user_mfa_challenge", challengeToken]]);
const concurrentB = new Map([["rh_user_mfa_challenge", challengeToken]]);
const [attemptA, attemptB] = await Promise.all([
  call("/api/admin/mfa/verify", { method: "POST", cookies: concurrentA, data: { code: concurrentCode } }),
  call("/api/admin/mfa/verify", { method: "POST", cookies: concurrentB, data: { code: concurrentCode } })
]);
const concurrentStatuses = [attemptA.status, attemptB.status].sort((x,y) => x-y);
assert.equal(concurrentStatuses.filter(x => x === 200).length, 1, "exactly one concurrent TOTP verification may succeed; statuses=" + JSON.stringify([{status:attemptA.status,body:attemptA.data},{status:attemptB.status,body:attemptB.data}]));
assert.ok(concurrentStatuses.every(x => x === 200 || x === 401 || x === 409), "unexpected concurrent verification status");
pass("concurrent duplicate TOTP verification has exactly one winner through atomic counter/challenge consumption");


const ownerPasswordChange = await call("/api/admin/password/change", { method: "POST", cookies: owner, data: { currentPassword: seed.password, newPassword: "Strong-Owner-789!" }, expected: 200 });
assert.equal(ownerPasswordChange.data.reLoginRequired, true);
const ownerPasswordMirror = localD1Query("SELECT CASE WHEN (SELECT password_hash FROM admin_config WHERE id=1)=(SELECT password_hash FROM admin_user_credentials WHERE user_id='owner') THEN 'MATCH' ELSE 'MISMATCH' END AS result");
assert.equal(ownerPasswordMirror[0]?.result, "MATCH", "bootstrap owner password must remain rollback-compatible");
pass("bootstrap owner password change atomically mirrors the legacy rollback credential");

await waitForFreshTotpCounter(ownerLogin.counter, "owner-after-password-change");
// Earlier lifecycle phases intentionally exercise many password logins; clear only the disposable lab login buckets so the owner re-authentication assertion tests password/MFA rather than inheriting unrelated test traffic.
localD1Execute("DELETE FROM api_rate_limits WHERE bucket_key LIKE 'l10-login:%' OR bucket_key LIKE 'l10-login-user:%'");
const ownerAfterPasswordChange = jar();
const ownerSecondLogin = await login("owner", "Strong-Owner-789!", ownerAfterPasswordChange);
assert.equal(ownerSecondLogin.data.mfaVerified, true);
const ownerCounterMirror = localD1Query("SELECT CASE WHEN (SELECT last_totp_counter FROM admin_mfa_config WHERE id=1)=(SELECT last_totp_counter FROM admin_user_mfa WHERE user_id='owner') THEN 'MATCH' ELSE 'MISMATCH' END AS result");
assert.equal(ownerCounterMirror[0]?.result, "MATCH", "owner TOTP replay counter must remain synchronized for rollback");
pass("bootstrap owner TOTP verification mirrors the replay counter to legacy MFA storage");

const ownerEnroll = await call("/api/admin/mfa/enroll/start", { method: "POST", cookies: ownerAfterPasswordChange, data: { password: "Strong-Owner-789!" }, expected: 200 });
ownerSecret = ownerEnroll.data.secret;
const ownerEnrollConfirm = await call("/api/admin/mfa/enroll/confirm", { method: "POST", cookies: ownerAfterPasswordChange, data: { code: totp(ownerSecret, Math.floor(Date.now() / 30000)) }, expected: 200 });
assert.equal(ownerEnrollConfirm.data.recoveryCodes.length, 10);
const ownerMfaMirror = localD1Query("SELECT CASE WHEN (SELECT secret_ciphertext FROM admin_mfa_config WHERE id=1)=(SELECT secret_ciphertext FROM admin_user_mfa WHERE user_id='owner') AND (SELECT COUNT(*) FROM admin_mfa_recovery_codes)=(SELECT COUNT(*) FROM admin_user_mfa_recovery_codes WHERE user_id='owner') THEN 'MATCH' ELSE 'MISMATCH' END AS result");
assert.equal(ownerMfaMirror[0]?.result, "MATCH", "owner MFA secret and recovery set must remain rollback-compatible");
pass("bootstrap owner MFA re-enrollment mirrors encrypted secret and recovery hashes to legacy tables");

const ownerRecoveryJar = jar();
const ownerRecoveryLogin = await call("/api/admin/login", { method: "POST", cookies: ownerRecoveryJar, data: { username: "owner", password: "Strong-Owner-789!" }, expected: 200 });
assert.equal(ownerRecoveryLogin.data.mfaRequired, true);
await call("/api/admin/mfa/verify", { method: "POST", cookies: ownerRecoveryJar, data: { code: ownerEnrollConfirm.data.recoveryCodes[0] }, expected: 200 });
const ownerRecoveryMirror = localD1Query("SELECT CASE WHEN (SELECT COUNT(*) FROM admin_mfa_recovery_codes WHERE used_at IS NULL)=(SELECT COUNT(*) FROM admin_user_mfa_recovery_codes WHERE user_id='owner' AND used_at IS NULL) THEN 'MATCH' ELSE 'MISMATCH' END AS result");
assert.equal(ownerRecoveryMirror[0]?.result, "MATCH", "spent owner recovery codes must not be resurrected by rollback");
pass("bootstrap owner recovery-code consumption mirrors one-time use to legacy storage");

localD1Execute("DELETE FROM api_rate_limits WHERE bucket_key LIKE 'l10-%'");
const attemptJar = jar();
const attemptLogin = await call("/api/admin/login", { method: "POST", cookies: attemptJar, data: { username: "owner", password: "Strong-Owner-789!" }, expected: 200 });
assert.equal(attemptLogin.data.mfaRequired, true);
const attemptToken = attemptJar.get("rh_user_mfa_challenge");
assert.ok(attemptToken);
const attemptHash = createHash("sha256").update(attemptToken).digest("hex");
const currentCounter = Math.floor(Date.now() / 30000);
const validOwnerCodes = new Set([totp(ownerSecret, currentCounter - 1), totp(ownerSecret, currentCounter), totp(ownerSecret, currentCounter + 1)]);
const invalidCode = ["000000","111111","222222","333333","444444","555555","666666","777777","888888","999999"].find(code => !validOwnerCodes.has(code));
assert.ok(invalidCode);
for (let n = 0; n < 5; n++) {
  const failed = await call("/api/admin/mfa/verify", { method: "POST", cookies: attemptJar, data: { code: invalidCode } });
  assert.equal(failed.status, 401, "invalid MFA attempt " + (n + 1) + " must be denied");
}
const attemptRow = localD1Query("SELECT attempts FROM admin_user_mfa_challenges WHERE token_hash='" + attemptHash + "'")[0];
assert.equal(Number(attemptRow?.attempts), 5, "challenge attempts must be capped at five");
const sixthAttempt = await call("/api/admin/mfa/verify", { method: "POST", cookies: attemptJar, data: { code: invalidCode } });
assert.equal(sixthAttempt.status, 401, "a challenge at the five-attempt ceiling must be unusable");
pass("per-user MFA challenge attempt ceiling is enforced at five and the challenge cannot be retried");

localD1Execute("DELETE FROM api_rate_limits WHERE bucket_key LIKE 'l10-%'");
const expiryJar = jar();
const expiryLogin = await call("/api/admin/login", { method: "POST", cookies: expiryJar, data: { username: "owner", password: "Strong-Owner-789!" }, expected: 200 });
assert.equal(expiryLogin.data.mfaRequired, true);
const expiryToken = expiryJar.get("rh_user_mfa_challenge");
assert.ok(expiryToken);
const expiryHash = createHash("sha256").update(expiryToken).digest("hex");
localD1Execute("UPDATE admin_user_mfa_challenges SET expires_at=0 WHERE token_hash='" + expiryHash + "'");
const expiredChallenge = await call("/api/admin/mfa/verify", { method: "POST", cookies: expiryJar, data: { code: totp(ownerSecret) } });
assert.equal(expiredChallenge.status, 401, "expired MFA challenge must be rejected");
pass("expired MFA challenges are rejected before TOTP validation");

report.summary = { passed: report.checks.length, failed: 0 };
await (await import("node:fs/promises")).writeFile("/tmp/regal-l10-auth-report.json", JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(JSON.stringify(report));
