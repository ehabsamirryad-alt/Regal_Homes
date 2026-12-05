import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { totpAt, verifyTotp } from "../mfa.js";
const base = process.env.BASE_URL || "http://127.0.0.1:8787";
if (!/^http:\/\/127\.0\.0\.1(?::\d+)?$/.test(base)) throw new Error("RBAC lifecycle test is loopback-only");
const credentials = JSON.parse(await readFile("/dev/shm/regal-l8-credentials.json", "utf8"));
const cookies = new Map();
function absorb(response) {
  const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") || ""];
  for (const raw of setCookies) {
    const pair = raw.split(";")[0], at = pair.indexOf("=");
    if (at < 1) continue;
    const name = pair.slice(0, at), value = pair.slice(at + 1);
    if (!value || /Max-Age=0/i.test(raw)) cookies.delete(name); else cookies.set(name, value);
  }
}
async function call(path, { method = "GET", body } = {}) {
  const headers = { cookie: [...cookies].map(([k,v]) => k + "=" + v).join("; ") };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (["POST","PUT","PATCH","DELETE"].includes(method)) { headers.origin = base; headers["sec-fetch-site"] = "same-origin"; }
  const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  absorb(response);
  let data = {}; try { data = await response.json(); } catch {}
  return { response, data };
}
const login = await call("/api/admin/login", { method: "POST", body: { username: "owner", password: credentials.password } });
assert.equal(login.response.status, 200, "synthetic owner password accepted");
assert.equal(login.data.mfaRequired, true, "MFA challenge remains mandatory");
assert.ok(cookies.has("rh_user_mfa_challenge"), "Worker must set the per-user MFA challenge cookie after password acceptance");
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
let bits = 0, value = 0; const bytes = [];
for (const char of credentials.totpSecret) { value = (value << 5) | alphabet.indexOf(char); bits += 5; if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; } }
// Generate valid codes across the verifier's +/-1 time window. The worker request may cross a 30-second boundary.
let verified;
const mfaFailures = [];
const candidateCounters = new Set();
for (let offset = 0; offset <= 2; offset++) {
  const t = Date.now();
  const current = Math.floor(t / 30000);
  const counter = [current, current + 1, current - 1][offset];
  if (counter < 0 || candidateCounters.has(counter)) continue;
  candidateCounters.add(counter);
  const code = await totpAt(new Uint8Array(bytes), counter);
  const directCheck = await verifyTotp(credentials.totpSecret, code, Date.now(), -1);
  assert.equal(directCheck.valid, true, "synthetic TOTP candidate matches the seed secret and verifier window");
  const attempt = await call("/api/admin/mfa/verify", { method: "POST", body: { code } });
  if (attempt.response.status === 200) { verified = attempt; break; }
  mfaFailures.push({ status: attempt.response.status, error: attempt.data?.error || "no JSON error" });
  assert.equal(attempt.response.status, 401, "only an invalid candidate may be retried: " + JSON.stringify(mfaFailures));
}
assert.equal(verified?.response.status, 200, "synthetic MFA completes owner login; rejected attempts: " + JSON.stringify(mfaFailures));
const me = await call("/api/admin/rbac/me");
assert.equal(me.response.status, 200, "RBAC identity endpoint requires and accepts explicit rbac.read grant");
assert.equal(me.data.user?.roleId, "owner", "legacy singleton administrator is mapped to owner role");
for (const permission of ["listings.read","listings.create","listings.update","listings.delete","security.read","devices.revoke","sessions.read","sessions.revoke","rbac.read","users.manage","sentinel.read"]) assert.ok(me.data.permissions.includes(permission), "owner has " + permission);
const sentinel = await call("/api/admin/sentinel");
assert.equal(sentinel.response.status, 200, "owner can read the protected Sentinel findings feed");
const syntheticFinding = sentinel.data.items.find(x => x.fingerprint === undefined && x.title === "Synthetic lab finding");
assert.ok(syntheticFinding?.id, "Sentinel feed returns the disposable test finding without exposing its fingerprint");
const resolved = await call("/api/admin/sentinel/resolve", { method: "POST", body: { id: syntheticFinding.id } });
assert.equal(resolved.response.status, 200, "only the owner can resolve a Sentinel finding");
const afterResolve = await call("/api/admin/sentinel");
assert.equal(afterResolve.data.items.find(x => x.id === syntheticFinding.id)?.state, "resolved", "finding resolution is persisted");
const roles = await call("/api/admin/rbac/roles");
assert.equal(roles.response.status, 200, "role catalogue is permission-protected");
assert.deepEqual(new Set(roles.data.roles.map(x => x.role_id)), new Set(["owner","admin","editor","viewer"]));
const sessions = await call("/api/admin/sessions");
assert.equal(sessions.response.status, 200, "owner can inspect own session inventory");
const current = sessions.data.sessions.find(x => x.current);
assert.ok(current?.session_id, "active session has a distinct non-secret session identifier");
const target = sessions.data.sessions.find(x => x.session_id === "synthetic-revoke-target");
assert.ok(target && !target.current, "test fixture provides a separate revocation target");
const targeted = await call("/api/admin/sessions/revoke", { method: "POST", body: { sessionId: target.session_id } });
assert.equal(targeted.response.status, 200, "owner can revoke a specific other session");
assert.equal(targeted.data.revoked, 1, "exactly one target session was revoked");
const afterTarget = await call("/api/admin/sessions");
const revokedTarget = afterTarget.data.sessions.find(x => x.session_id === target.session_id);
assert.ok(revokedTarget?.revoked_at, "targeted revocation is persisted independently");
const noOthers = await call("/api/admin/sessions/revoke-others", { method: "POST", body: {} });
assert.equal(noOthers.response.status, 200, "owner can invoke independent revoke-others operation");
assert.equal(noOthers.data.revoked, 1, "the remaining synthetic session was revoked");
const afterOthers = await call("/api/admin/sessions");
assert.ok(afterOthers.data.sessions.find(x => x.session_id === "synthetic-revoke-other")?.revoked_at, "revoke-others persists a tombstone for the other session");
assert.ok(!afterOthers.data.sessions.find(x => x.current)?.revoked_at, "revoke-others preserves the current session");
const protectCurrent = await call("/api/admin/sessions/revoke", { method: "POST", body: { sessionId: current.session_id } });
assert.equal(protectCurrent.response.status, 409, "current session cannot be accidentally revoked by targeted revoke endpoint");
const logout = await call("/api/admin/logout", { method: "POST", body: {} });
assert.equal(logout.response.status, 200, "logout revokes the current session");
const stale = await call("/api/admin/rbac/me");
assert.equal(stale.response.status, 401, "revoked session cannot reuse its old cookie");
const report = { suite: "RBAC/session lifecycle", passed: 36, failed: 0, productionTouched: false, target: "loopback-only synthetic admin" };
await writeFile("/tmp/regal-rbac-report.json", JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(JSON.stringify(report, null, 2));
