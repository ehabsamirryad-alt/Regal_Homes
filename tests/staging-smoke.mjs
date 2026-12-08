import { createHmac } from "node:crypto";

// Opt-in only: preview builds must not mutate admin authentication or create accounts.
if (process.env.RH_STAGING_RUN_SMOKE !== "1") {
  console.log(JSON.stringify({ status: "skipped", reason: "Set RH_STAGING_RUN_SMOKE=1 to run read-only staging checks; authenticated tests require separate explicit authorization." }));
  process.exit(0);
}
const BASE_URL = (process.env.RH_STAGING_BASE_URL || "https://regal-homes-security-staging.regalhomes.workers.dev").replace(/\/$/, "");
const expectedHost = "regal-homes-security-staging.regalhomes.workers.dev";
const target = new URL(BASE_URL);
if (target.hostname !== expectedHost || target.protocol !== "https:") {
  throw new Error("Refusing to run staging smoke tests outside the dedicated HTTPS staging Worker.");
}
const adminPassword = process.env.RH_STAGING_ADMIN_PASSWORD;
const allowAuthMutations = process.env.RH_STAGING_ALLOW_AUTH_MUTATIONS === "1";

const results = [];
const sameOrigin = { origin: BASE_URL, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const crossOrigin = { origin: "https://attacker.invalid", "sec-fetch-site": "cross-site", "content-type": "application/json" };
const cookieJar = new Map();

function saveCookies(response) {
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") || ""];
  for (const cookie of cookies) {
    const pair = cookie.split(";", 1)[0];
    const split = pair.indexOf("=");
    if (split < 1) continue;
    const name = pair.slice(0, split).trim();
    const value = pair.slice(split + 1).trim();
    if (!value) cookieJar.delete(name);
    else cookieJar.set(name, value);
  }
}
function cookieHeader() {
  return [...cookieJar.entries()].map(([name, value]) => name + "=" + value).join("; ");
}
async function request(path, { method = "GET", headers = {}, body, authenticated = false } = {}) {
  const merged = { ...headers };
  if (method !== "GET" && !Object.keys(merged).some(key => key.toLowerCase() === "origin")) Object.assign(merged, sameOrigin);
  if (authenticated && cookieHeader()) merged.cookie = cookieHeader();
  const response = await fetch(BASE_URL + path, {
    method, headers: merged,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(20000)
  });
  saveCookies(response);
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch {}
  return { response, text, data, status: response.status };
}
function record(name, ok, details = {}) {
  results.push({ name, ok: !!ok, ...details });
}
async function check(name, path, { method = "GET", headers = {}, body, expected = [200], inspect } = {}) {
  try {
    const { response, text, status } = await request(path, { method, headers, body });
    const csp = !!response.headers.get("content-security-policy");
    const nosniff = response.headers.get("x-content-type-options") === "nosniff";
    const frame = response.headers.get("x-frame-options") === "DENY";
    const hsts = !!response.headers.get("strict-transport-security");
    const headersOk = csp && nosniff && frame && hsts;
    const details = inspect ? inspect(response, text) : {};
    const statusOk = expected.includes(status);
    const noInternalError = status < 500 && !/SQLITE_ERROR|no such table|stack trace|wrangler\.toml/i.test(text);
    record(name, statusOk && headersOk && noInternalError && details.assertionOk !== false, {
      status, expected, securityHeaders: { csp, nosniff, frame, hsts }, headersOk, noInternalError, ...details
    });
  } catch (error) {
    record(name, false, { error: String(error).slice(0, 220) });
  }
}

function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0;
  const out = [];
  for (const char of String(input).toUpperCase().replace(/=+$/g, "")) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error("Invalid TOTP secret supplied by staging enrollment.");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, time = Date.now()) {
  const counter = BigInt(Math.floor(time / 30000));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(counter);
  const digest = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, "0");
}
async function waitForNextTotpWindow() {
  const delay = 30000 - (Date.now() % 30000) + 350;
  await new Promise(resolve => setTimeout(resolve, delay));
}
async function adminCall(name, path, options = {}, expected = [200]) {
  try {
    const result = await request(path, { ...options, authenticated: options.authenticated !== false });
    const ok = expected.includes(result.status);
    record(name, ok, { status: result.status, expected, bodyLength: result.text.length });
    return result;
  } catch (error) {
    record(name, false, { error: String(error).slice(0, 220) });
    return { status: 0, data: {}, text: "" };
  }
}

await check("L1 public homepage", "/");
await check("L1 health endpoint", "/health");
await check("L1 admin shell is non-indexable and no-store", "/admin", {
  inspect: response => {
    const noIndex = /noindex/i.test(response.headers.get("x-robots-tag") || "");
    const noStore = /no-store/i.test(response.headers.get("cache-control") || "");
    return { noIndex, noStore, assertionOk: noIndex && noStore };
  }
});
await check("L1 public listings response shape", "/api/listings?limit=3", {
  inspect: (_response, text) => {
    let data = {};
    try { data = JSON.parse(text); } catch {}
    const valid = Array.isArray(data.items);
    const publicOnly = !valid || data.items.every(item => !item.status || item.status === "published");
    return { jsonValid: valid, publicOnly, itemCount: valid ? data.items.length : null, assertionOk: valid && publicOnly };
  }
});
await check("L2 anonymous admin status reveals no credentials or session", "/api/admin/status", {
  inspect: (response, text) => {
    let data = {};
    try { data = JSON.parse(text); } catch {}
    const shape = typeof data.configured === "boolean" && typeof data.loggedIn === "boolean";
    const noSecrets = !["password", "password_hash", "token", "secret"].some(key => key in data);
    const noSession = !/rh_session=[a-f0-9]{64}/.test(response.headers.get("set-cookie") || "");
    return { shape, noSecrets, noSession, loggedIn: data.loggedIn, assertionOk: shape && noSecrets && noSession && data.loggedIn === false };
  }
});
await check("L2 anonymous admin listings denied", "/api/admin/listings?limit=1", { expected: [401, 403] });
await check("L2 anonymous security center denied", "/api/admin/security", { expected: [401, 403] });
await check("L3 SQL injection-shaped search handled", "/api/listings?q=%27%20OR%201%3D1--", { expected: [200, 400] });
await check("L3 XSS-shaped search handled", "/api/listings?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E", { expected: [200, 400] });
await check("L3 oversized pagination handled", "/api/listings?limit=999999&offset=-1", { expected: [200, 400] });
await check("L3 overlong search rejected", "/api/listings?q=" + "A".repeat(101), { expected: [400] });
await check("L4 cross-site mutation rejected", "/api/admin/listings", { method: "POST", headers: crossOrigin, body: {}, expected: [403] });
await check("L4 non-JSON mutation rejected", "/api/admin/listings", {
  method: "POST", headers: { origin: BASE_URL, "sec-fetch-site": "same-origin", "content-type": "text/plain" }, body: "x", expected: [415]
});
await check("L4 oversized mutation rejected", "/api/admin/listings", { method: "POST", headers: sameOrigin, body: "x".repeat(950001), expected: [413] });
await check("L4 anonymous create denied", "/api/admin/listings", { method: "POST", headers: sameOrigin, body: {}, expected: [401, 403] });
await check("L4 anonymous update denied", "/api/admin/listings/staging-test-id", { method: "PATCH", headers: sameOrigin, body: {}, expected: [401, 403] });
await check("L4 anonymous delete denied", "/api/admin/listings/staging-test-id", { method: "DELETE", headers: sameOrigin, body: {}, expected: [401, 403] });
await check("L5 unknown route returns 404", "/__rh_staging_unknown_route__", { expected: [404] });
await check("L5 MFA verification without challenge denied", "/api/admin/mfa/verify", { method: "POST", headers: sameOrigin, body: { code: "000000" }, expected: [401] });
await check("L5 anonymous MFA status denied", "/api/admin/mfa/status", { expected: [401, 403] });
await check("L5 anonymous MFA enrollment start denied", "/api/admin/mfa/enroll/start", { method: "POST", headers: sameOrigin, body: {}, expected: [401] });
await check("L5 anonymous MFA enrollment confirmation denied", "/api/admin/mfa/enroll/confirm", { method: "POST", headers: sameOrigin, body: {}, expected: [401] });
await check("L5 anonymous MFA disable denied", "/api/admin/mfa/disable", { method: "POST", headers: sameOrigin, body: {}, expected: [401] });
await check("L5 anonymous trusted-device revoke denied", "/api/admin/security/device/revoke", { method: "POST", headers: sameOrigin, body: {}, expected: [401] });

if (!adminPassword || adminPassword.length < 24 || !allowAuthMutations) {
  const failed = results.filter(result => !result.ok);
  console.log(JSON.stringify({
    target: BASE_URL,
    suite: "REGAL HOMES isolated Worker/Admin runtime",
    status: failed.length ? "failed" : "partial",
    checks: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    authenticatedChecks: "skipped; no owner-approved staging auth mutation flag/password",
    results
  }, null, 2));
  if (failed.length) process.exitCode = 1;
  process.exit(0);
}

// Bootstrap a synthetic staging-only admin account once. This password exists only
// in the Vercel Preview environment and is never copied to production.
let status = await request("/api/admin/status");
if (status.status !== 200 || typeof status.data.configured !== "boolean") {
  throw new Error("Staging admin status endpoint returned an unexpected response.");
}
if (!status.data.configured) {
  const setup = await request("/api/admin/setup", { method: "POST", body: { password: adminPassword } });
  record("Admin bootstrap creates the synthetic staging account", setup.status === 200 && setup.data.ok === true, { status: setup.status });
} else {
  record("Admin bootstrap is already configured", true, { status: status.status });
}

let login = await request("/api/admin/login", { method: "POST", body: { password: adminPassword } });
let totpSecret = process.env.RH_STAGING_TOTP_SECRET || "";
const runMfaTest = process.env.RH_STAGING_RUN_MFA_TEST === "1";
let recoveryCodes = [];
if (login.status !== 200) throw new Error("Staging admin password login failed with HTTP " + login.status);

if (login.data.mfaRequired === true) {
  if (!totpSecret) throw new Error("MFA is already enabled but the Preview-only TOTP secret is not configured.");
  await waitForNextTotpWindow();
  const verified = await request("/api/admin/mfa/verify", { method: "POST", body: { code: totp(totpSecret) }, authenticated: true });
  record("Password plus TOTP creates an authenticated admin session", verified.status === 200 && verified.data.ok === true && cookieJar.has("rh_session") && cookieJar.has("rh_device"), { status: verified.status, sessionIssued: cookieJar.has("rh_session"), deviceBound: cookieJar.has("rh_device") });
  if (verified.status !== 200 || !cookieJar.has("rh_session")) throw new Error("TOTP verification did not create an admin session.");
} else if (runMfaTest) {
  record("Password-only staging login creates a temporary enrollment session", cookieJar.has("rh_session"), { sessionIssued: cookieJar.has("rh_session") });
  const start = await request("/api/admin/mfa/enroll/start", { method: "POST", body: { password: adminPassword }, authenticated: true });
  if (start.status !== 200 || typeof start.data.secret !== "string") {
    throw new Error("Staging MFA enrollment could not be started (HTTP " + start.status + ").");
  }
  totpSecret = start.data.secret;
  const confirm = await request("/api/admin/mfa/enroll/confirm", { method: "POST", body: { code: totp(totpSecret) }, authenticated: true });
  recoveryCodes = confirm.data.recoveryCodes || [];
  record("Authenticated MFA enrollment and recovery-code generation", confirm.status === 200 && confirm.data.ok === true && recoveryCodes.length === 10, { status: confirm.status, recoveryCodes: recoveryCodes.length });
  if (confirm.status !== 200 || recoveryCodes.length !== 10) throw new Error("Staging MFA enrollment confirmation failed.");

  cookieJar.clear();
  await waitForNextTotpWindow();
  login = await request("/api/admin/login", { method: "POST", body: { password: adminPassword } });
  if (login.status !== 200 || login.data.mfaRequired !== true || !cookieJar.has("rh_mfa_challenge")) {
    throw new Error("Password login did not create the expected MFA challenge after enrollment.");
  }

  const recoveryLogin = await request("/api/admin/mfa/verify", { method: "POST", body: { code: recoveryCodes[0] }, authenticated: true });
  record("One-time recovery code creates an authenticated session", recoveryLogin.status === 200 && recoveryLogin.data.ok === true && cookieJar.has("rh_session"), { status: recoveryLogin.status });
  if (recoveryLogin.status !== 200 || !cookieJar.has("rh_session")) throw new Error("Recovery-code login failed.");

  await request("/api/admin/logout", { method: "POST", body: {}, authenticated: true });
  const replayLogin = await request("/api/admin/login", { method: "POST", body: { password: adminPassword } });
  if (replayLogin.status !== 200 || replayLogin.data.mfaRequired !== true) throw new Error("Could not create a second MFA challenge for recovery-code replay testing.");
  const replay = await request("/api/admin/mfa/verify", { method: "POST", body: { code: recoveryCodes[0] }, authenticated: true });
  record("Used recovery code is rejected on replay", replay.status === 401 && !cookieJar.has("rh_session"), { status: replay.status });

  await waitForNextTotpWindow();
  const verified = await request("/api/admin/mfa/verify", { method: "POST", body: { code: totp(totpSecret) }, authenticated: true });
  record("Password plus TOTP creates an authenticated admin session", verified.status === 200 && verified.data.ok === true && cookieJar.has("rh_session") && cookieJar.has("rh_device"), { status: verified.status, sessionIssued: cookieJar.has("rh_session"), deviceBound: cookieJar.has("rh_device") });
  if (verified.status !== 200 || !cookieJar.has("rh_session")) throw new Error("TOTP verification did not create an admin session.");
} else {
  record("Password-only admin session is available in isolated staging", login.data.ok === true && cookieJar.has("rh_session"), { sessionIssued: cookieJar.has("rh_session") });
  if (!cookieJar.has("rh_session")) throw new Error("Password login did not create an admin session.");
}

const authStatus = await adminCall("Authenticated admin status is recognized", "/api/admin/status", {}, [200]);
record("Authenticated admin status reports logged in", authStatus.data.loggedIn === true && authStatus.data.deviceRecognized === true, { loggedIn: authStatus.data.loggedIn, deviceRecognized: authStatus.data.deviceRecognized });
const mfaStatus = await adminCall("Authenticated MFA status is readable", "/api/admin/mfa/status", {}, [200]);
const expectedMfaEnabled = runMfaTest || login.data.mfaRequired === true;
record("Staging MFA state matches this test mode", mfaStatus.data.enabled === expectedMfaEnabled, { enabled: mfaStatus.data.enabled, expected: expectedMfaEnabled });
const security = await adminCall("Authenticated security center is readable", "/api/admin/security", {}, [200]);
record("Security center returns structured events and devices", Array.isArray(security.data.events) && Array.isArray(security.data.devices), { events: Array.isArray(security.data.events), devices: Array.isArray(security.data.devices) });

const adminListings = await adminCall("Authenticated listing manager is readable", "/api/admin/listings?limit=10", {}, [200]);
record("Admin listing response is a valid collection", Array.isArray(adminListings.data.items), { itemCount: adminListings.data.items?.length ?? null });
const draft = await adminCall("Create a synthetic draft listing", "/api/admin/listings", {
  method: "POST",
  body: {
    title: "Automated staging QA listing",
    description: "Synthetic draft used only for automated Worker/Admin verification.",
    deal_type: "بيع",
    property_type: "شقة",
    location: "Madinaty",
    address: "STAGING ONLY — no real property",
    price: 1234567,
    price_period: "",
    area: 120,
    bedrooms: 2,
    bathrooms: 2,
    status: "draft",
    photos: []
  }
}, [200]);
const draftId = draft.data.id;
record("Draft listing create returns a new ID", draft.status === 200 && draft.data.ok === true && typeof draftId === "string", { status: draft.status, idReturned: typeof draftId === "string" });
if (draftId) {
  const listAfterCreate = await adminCall("Read the newly created draft", "/api/admin/listings?limit=50", {}, [200]);
  record("Created draft appears in the admin listing manager", listAfterCreate.data.items?.some(item => item.id === draftId) === true);
  const patch = await adminCall("Update the synthetic draft listing", "/api/admin/listings/" + encodeURIComponent(draftId), {
    method: "PATCH",
    body: { title: "Automated staging QA listing updated", status: "draft" }
  }, [200]);
  record("Draft listing update succeeds", patch.data.ok === true, { status: patch.status });
  const publicList = await request("/api/listings?limit=50");
  const publicData = publicList.data || {};
  record("Draft listing is never exposed in the public feed", Array.isArray(publicData.items) && !publicData.items.some(item => item.id === draftId), { status: publicList.status });
  const remove = await adminCall("Delete the synthetic draft listing", "/api/admin/listings/" + encodeURIComponent(draftId), { method: "DELETE" }, [200]);
  record("Draft listing delete succeeds", remove.data.ok === true, { status: remove.status });
  const listAfterDelete = await adminCall("Confirm draft listing deletion", "/api/admin/listings?limit=50", {}, [200]);
  record("Deleted draft is absent from admin listing manager", !listAfterDelete.data.items?.some(item => item.id === draftId));
}

if (runMfaTest) {
  await waitForNextTotpWindow();
  const disabled = await adminCall("Disable MFA after the isolated lifecycle test", "/api/admin/mfa/disable", {
    method: "POST", body: { password: adminPassword, code: totp(totpSecret) }
  }, [200]);
  record("MFA cleanup leaves the staging account in password-only test mode", disabled.data.ok === true && disabled.data.enabled === false, { status: disabled.status, enabled: disabled.data.enabled });
} else {
  await adminCall("Logout revokes the staging admin session", "/api/admin/logout", { method: "POST", body: {} }, [200]);
}
const afterLogout = await request("/api/admin/status");
record("Test run leaves no active admin session", afterLogout.data.loggedIn === false, { loggedIn: afterLogout.data.loggedIn });

const failed = results.filter(result => !result.ok);
console.log(JSON.stringify({
  target: BASE_URL,
  suite: "REGAL HOMES isolated Worker/Admin runtime",
  checks: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  results
}, null, 2));
if (failed.length) process.exitCode = 1;
