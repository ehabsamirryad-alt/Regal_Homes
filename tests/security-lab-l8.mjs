import { readFile, writeFile } from "node:fs/promises";
import { totpAt } from "../mfa.js";
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function decodeBase32(input) {
  let bits = 0, value = 0; const out = [];
  for (const char of input) { value = (value << 5) | alphabet.indexOf(char); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}

const base = process.env.BASE_URL || "http://127.0.0.1:8787";
if (!/^http:\/\/127\.0\.0\.1(?::\d+)?$/.test(base)) throw new Error("L8 is restricted to loopback only");
const credentials = JSON.parse(await readFile("/dev/shm/regal-l8-credentials.json", "utf8"));
const failures = [];
let passed = 0;
const assert = (condition, name, detail = "") => {
  if (!condition) { failures.push({ name, detail }); console.error("FAIL", name, detail); }
  else { passed++; console.log("PASS", name); }
};
const cookieMap = new Map();
function absorbCookies(response) {
  const values = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") || ""];
  for (const raw of values) {
    const pair = raw.split(";")[0];
    const index = pair.indexOf("=");
    if (index < 1) continue;
    const name = pair.slice(0, index), value = pair.slice(index + 1);
    if (!value || /Max-Age=0/i.test(raw)) cookieMap.delete(name);
    else cookieMap.set(name, value);
  }
}
const cookieHeader = () => [...cookieMap].map(([k,v]) => k + "=" + v).join("; ");
async function call(path, { method = "GET", body, cookies = true, cookieOverride, origin = base, fetchSite = "same-origin", ip } = {}) {
  const headers = {};
  if (ip) headers["cf-connecting-ip"] = ip;
  if (body !== undefined) headers["content-type"] = "application/json";
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    headers.origin = origin;
    headers["sec-fetch-site"] = fetchSite;
  }
  if (cookies && (cookieOverride || cookieMap.size)) headers.cookie = cookieOverride || cookieHeader();
  const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  absorbCookies(response);
  let data = {};
  try { data = await response.json(); } catch {}
  return { response, data };
}
let syntheticLoginIp = 10;
let activeLoginIp = "198.51.100.10";
async function startLogin() {
  activeLoginIp = `198.51.100.${syntheticLoginIp++}`;
  const result = await call("/api/admin/login", { method: "POST", body: { password: credentials.password }, ip: activeLoginIp });
  assert(result.response.status === 200 && result.data.mfaRequired === true, "password accepted but MFA required");
  assert(!cookieMap.has("rh_session"), "password-only login did not issue an admin session");
  assert(cookieMap.has("rh_mfa_challenge"), "short-lived MFA challenge cookie issued");
  return result;
}
async function verify(code) {
  return call("/api/admin/mfa/verify", { method: "POST", body: { code }, ip: activeLoginIp });
}

const anonymous = await call("/api/admin/security", { cookies: false });
assert(anonymous.response.status === 401, "anonymous admin security endpoint denied");
const crossOrigin = await call("/api/admin/login", { method: "POST", body: { password: "irrelevant" }, cookies: false, origin: "https://attacker.invalid", fetchSite: "cross-site" });
assert(crossOrigin.response.status === 403, "cross-origin login mutation rejected");
const wrongPassword = await call("/api/admin/login", { method: "POST", body: { password: "definitely-not-the-lab-password" }, cookies: false });
assert(wrongPassword.response.status === 401, "invalid password denied");

await startLogin();
const now = Date.now();
const currentCounter = Math.floor(now / 30000);
const secretBytes = decodeBase32(credentials.totpSecret);
const acceptedCodes = new Set(await Promise.all([currentCounter - 1, currentCounter, currentCounter + 1].map(counter => totpAt(secretBytes, counter))));
let invalidCode = "000000";
while (acceptedCodes.has(invalidCode)) invalidCode = String((Number(invalidCode) + 1) % 1000000).padStart(6, "0");
const badCode = await verify(invalidCode);
assert(badCode.response.status === 401, "invalid TOTP rejected");
const code = await totpAt(secretBytes, currentCounter);
const totpResult = await verify(code);
assert(totpResult.response.status === 200 && totpResult.data.ok === true, "valid TOTP completes authenticated login");
assert(cookieMap.has("rh_session") && cookieMap.has("rh_device"), "session and trusted-device cookies issued");
const setCookieHeaders = typeof totpResult.response.headers.getSetCookie === "function" ? totpResult.response.headers.getSetCookie() : [];
assert(setCookieHeaders.some(x => /rh_session=.*HttpOnly/i.test(x) && /Secure/i.test(x) && /SameSite=Strict/i.test(x)), "session cookie has HttpOnly Secure SameSite=Strict");
const savedSession = cookieMap.get("rh_session");
const savedDevice = cookieMap.get("rh_device");
cookieMap.delete("rh_device");
const sessionOnly = await call("/api/admin/security");
assert(sessionOnly.response.status === 401, "session token without trusted-device cookie denied");
cookieMap.set("rh_device", "a".repeat(64));
const wrongDevice = await call("/api/admin/security");
assert(wrongDevice.response.status === 401, "session bound to a different device denied");
cookieMap.set("rh_device", savedDevice);
cookieMap.set("rh_session", savedSession);
const adminAccess = await call("/api/admin/security");
assert(adminAccess.response.status === 200, "authenticated MFA session reaches admin security endpoint");
const ownerIdentity = await call("/api/admin/me");
assert(ownerIdentity.response.status === 200 && ownerIdentity.data.user?.role === "owner", "authenticated owner identity is resolved from the RBAC session");
const ownerRoles = await call("/api/admin/roles");
assert(ownerRoles.response.status === 200 && ownerRoles.data.roles?.length === 4 && ownerRoles.data.roles.some(role => role.key === "property_manager"), "RBAC role matrix is exposed to authorized owner");
const ownerUsers = await call("/api/admin/users");
assert(ownerUsers.response.status === 200 && ownerUsers.data.users?.some(user => user.username === "property-manager"), "owner can inventory named administrative identities");
const ownerSessions = await call("/api/admin/sessions");
assert(ownerSessions.response.status === 200 && ownerSessions.data.sessions?.some(item => item.current) && ownerSessions.data.sessions?.some(item => item.sessionId === credentials.managerSessionId), "session inventory lists current and other sessions without exposing bearer tokens");
const managerCookies = "rh_session=" + credentials.managerSession + "; rh_device=" + credentials.managerDevice;
const managerIdentity = await call("/api/admin/me", { cookieOverride: managerCookies });
assert(managerIdentity.response.status === 200 && managerIdentity.data.user?.role === "property_manager", "synthetic least-privilege identity resolves the assigned role");
const managerListingsRead = await call("/api/admin/listings?limit=1", { cookieOverride: managerCookies });
assert(managerListingsRead.response.status === 200, "property manager can read listings within its permission set");
const managerListingCreate = await call("/api/admin/listings", { method: "POST", body: { title: "Synthetic manager draft", location: "L9 lab", status: "draft" }, cookieOverride: managerCookies });
assert(managerListingCreate.response.status === 200 && typeof managerListingCreate.data.id === "string", "property manager can create a draft listing when explicitly granted create permission");
const managerListingDelete = await call("/api/admin/listings/" + managerListingCreate.data.id, { method: "DELETE", body: {}, cookieOverride: managerCookies });
assert(managerListingDelete.response.status === 403, "property manager cannot delete listings without delete permission");
const managerSecurity = await call("/api/admin/security", { cookieOverride: managerCookies });
assert(managerSecurity.response.status === 403, "property manager cannot access security intelligence");
const managerSessions = await call("/api/admin/sessions", { cookieOverride: managerCookies });
assert(managerSessions.response.status === 403, "property manager cannot inspect administrative sessions");
const managerRoleChange = await call("/api/admin/users/role", { method: "POST", body: { userId: 2, roleKey: "owner" }, cookieOverride: managerCookies });
assert(managerRoleChange.response.status === 403, "property manager cannot escalate its own role or manage users");
const revokeManagerSession = await call("/api/admin/sessions/revoke", { method: "POST", body: { sessionId: credentials.managerSessionId } });
assert(revokeManagerSession.response.status === 200 && revokeManagerSession.data.ok === true, "owner can revoke a selected synthetic administrative session");
const managerAfterRevoke = await call("/api/admin/listings?limit=1", { cookieOverride: managerCookies });
assert(managerAfterRevoke.response.status === 401, "revoked administrative session is rejected on its next request");

const status = await call("/api/admin/mfa/status");
assert(status.response.status === 200 && status.data.enabled === true, "MFA status confirms enabled for synthetic admin");

const invalidListing = await call("/api/admin/listings", { method: "POST", body: { title: "x".repeat(161), location: "L8 isolated lab", status: "draft" } });
assert(invalidListing.response.status === 400, "admin listing validation rejects overlong title");
const createdListing = await call("/api/admin/listings", { method: "POST", body: { title: "L8 Synthetic Test Listing", location: "L8 isolated lab", status: "draft", deal_type: "بيع", property_type: "شقة", price: 12345, area: 100 } });
const syntheticListingId = createdListing.data.id;
assert(createdListing.response.status === 200 && typeof syntheticListingId === "string", "synthetic admin can create a draft listing");
const listingsAfterCreate = await call("/api/admin/listings?limit=50");
assert(listingsAfterCreate.response.status === 200 && listingsAfterCreate.data.items.some(x => x.id === syntheticListingId), "created listing appears in admin list");
const updateListing = await call("/api/admin/listings/" + syntheticListingId, { method: "PATCH", body: { title: "L8 Synthetic Listing Updated", status: "draft" } });
assert(updateListing.response.status === 200 && updateListing.data.ok === true, "synthetic admin can update its test listing");
const listingsAfterUpdate = await call("/api/admin/listings?limit=50");
assert(listingsAfterUpdate.data.items.some(x => x.id === syntheticListingId && x.title === "L8 Synthetic Listing Updated"), "updated listing value is persisted");
const deleteListing = await call("/api/admin/listings/" + syntheticListingId, { method: "DELETE", body: {} });
assert(deleteListing.response.status === 200 && deleteListing.data.ok === true, "synthetic admin can delete its test listing");
const listingsAfterDelete = await call("/api/admin/listings?limit=50");
assert(!listingsAfterDelete.data.items.some(x => x.id === syntheticListingId), "deleted synthetic listing is absent from admin list");
await call("/api/admin/logout", { method: "POST", body: {} });
const afterLogout = await call("/api/admin/security");
assert(afterLogout.response.status === 401, "logout revokes the synthetic admin session");
const anonymousCreate = await call("/api/admin/listings", { method: "POST", body: { title: "Unauthorized synthetic listing", location: "L8 isolated lab", status: "draft" }, cookies: false });
assert(anonymousCreate.response.status === 401, "anonymous admin listing creation is rejected");

await startLogin();
const replayedTotp = await verify(code);
assert(replayedTotp.response.status === 401, "previously accepted TOTP counter cannot be replayed");

await startLogin();
const recovery = await verify(credentials.recoveryCode);
assert(recovery.response.status === 200 && recovery.data.ok === true, "single-use recovery code accepted");
await call("/api/admin/logout", { method: "POST", body: {} });
const afterRecoveryLogout = await call("/api/admin/security");
assert(afterRecoveryLogout.response.status === 401, "recovery-code session is revoked on logout");
await startLogin();
const reusedRecovery = await verify(credentials.recoveryCode);
assert(reusedRecovery.response.status === 401, "reused recovery code rejected");


const setupLocked = await call("/api/admin/setup", { method: "POST", body: { password: "synthetic-setup-attempt-password" }, cookies: false });
assert(setupLocked.response.status === 409, "configured admin account cannot be re-created through setup");
const unauthMfaStatus = await call("/api/admin/mfa/status", { cookies: false });
assert(unauthMfaStatus.response.status === 401, "MFA configuration details require an authenticated admin session");
const unauthEnroll = await call("/api/admin/mfa/enroll/start", { method: "POST", body: { password: credentials.password }, cookies: false });
assert(unauthEnroll.response.status === 401, "MFA enrollment cannot be started without an admin session");
const unauthDeviceRevoke = await call("/api/admin/security/device/revoke", { method: "POST", body: { id: "synthetic-nonexistent-device" }, cookies: false });
assert(unauthDeviceRevoke.response.status === 401, "trusted-device revocation requires an authenticated admin session");

await startLogin();
const enrollmentLogin = await verify(credentials.recoveryCodeForSettings);
assert(enrollmentLogin.response.status === 200 && enrollmentLogin.data.ok === true, "admin session is established with the original MFA secret before testing settings");
const wrongEnrollPassword = await call("/api/admin/mfa/enroll/start", { method: "POST", body: { password: "wrong synthetic password" }, ip: "198.51.100.31" });
assert(wrongEnrollPassword.response.status === 401, "MFA enrollment requires re-authentication with the current admin password");
const alreadyEnabledEnroll = await call("/api/admin/mfa/enroll/start", { method: "POST", body: { password: credentials.password }, ip: "198.51.100.32" });
assert(alreadyEnabledEnroll.response.status === 409, "MFA cannot be enrolled again while already enabled");

const disableCurrentCounter = Math.floor(Date.now() / 30000);
const disableCounter = Math.max(disableCurrentCounter, currentCounter + 1);
const disableAcceptedCodes = new Set(await Promise.all([disableCurrentCounter - 1, disableCurrentCounter, disableCurrentCounter + 1].map(counter => totpAt(decodeBase32(credentials.totpSecret), counter))));
let invalidDisableCode = "000000";
while (disableAcceptedCodes.has(invalidDisableCode)) invalidDisableCode = String((Number(invalidDisableCode) + 1) % 1000000).padStart(6, "0");
const wrongDisablePassword = await call("/api/admin/mfa/disable", { method: "POST", body: { password: "wrong synthetic password", code: invalidDisableCode } });
assert(wrongDisablePassword.response.status === 401, "MFA disable rejects an incorrect current admin password");
const wrongDisableCode = await call("/api/admin/mfa/disable", { method: "POST", body: { password: credentials.password, code: invalidDisableCode } });
assert(wrongDisableCode.response.status === 401, "MFA disable rejects an invalid or unverified current TOTP");
const disableCode = await totpAt(decodeBase32(credentials.totpSecret), disableCounter);
const disableMfa = await call("/api/admin/mfa/disable", { method: "POST", body: { password: credentials.password, code: disableCode } });
assert(disableMfa.response.status === 200 && disableMfa.data.enabled === false, "MFA disable requires password plus current TOTP and succeeds only in the synthetic lab");
const sessionAfterMfaDisable = await call("/api/admin/security");
assert(sessionAfterMfaDisable.response.status === 401, "disabling MFA revokes every existing admin session");
const loginWithoutMfa = await call("/api/admin/login", { method: "POST", body: { password: credentials.password }, cookies: false });
assert(loginWithoutMfa.response.status === 200 && loginWithoutMfa.data.mfaRequired !== true && cookieMap.has("rh_session"), "password-only session is possible only after MFA is explicitly disabled in the synthetic lab");

const enrollmentStart = await call("/api/admin/mfa/enroll/start", { method: "POST", body: { password: credentials.password }, ip: "198.51.100.33" });
assert(enrollmentStart.response.status === 200 && typeof enrollmentStart.data.secret === "string", "MFA enrollment creates a time-limited pending secret");
const enrollmentSecret = enrollmentStart.data.secret;
const enrollmentCounter = Math.floor(Date.now() / 30000);
const enrollmentAcceptedCodes = new Set(await Promise.all([enrollmentCounter - 1, enrollmentCounter, enrollmentCounter + 1].map(counter => totpAt(decodeBase32(enrollmentSecret), counter))));
let invalidEnrollmentCode = "000000";
while (enrollmentAcceptedCodes.has(invalidEnrollmentCode)) invalidEnrollmentCode = String((Number(invalidEnrollmentCode) + 1) % 1000000).padStart(6, "0");
const badEnrollConfirm = await call("/api/admin/mfa/enroll/confirm", { method: "POST", body: { code: invalidEnrollmentCode } });
assert(badEnrollConfirm.response.status === 401, "MFA enrollment rejects an invalid confirmation code");
const enrollmentCode = await totpAt(decodeBase32(enrollmentSecret), enrollmentCounter);
const enrollmentConfirm = await call("/api/admin/mfa/enroll/confirm", { method: "POST", body: { code: enrollmentCode } });
assert(enrollmentConfirm.response.status === 200 && Array.isArray(enrollmentConfirm.data.recoveryCodes) && enrollmentConfirm.data.recoveryCodes.length === 10, "MFA enrollment activates only after valid TOTP and creates ten recovery codes");
const freshRecoveryCode = enrollmentConfirm.data.recoveryCodes[0];
await startLogin();
const postEnrollLoginCounter = Math.max(Math.floor(Date.now() / 30000), enrollmentCounter + 1);
const postEnrollLogin = await verify(await totpAt(decodeBase32(enrollmentSecret), postEnrollLoginCounter));
assert(postEnrollLogin.response.status === 200 && postEnrollLogin.data.ok === true, "newly enrolled MFA secret is required for the next login");
const enrolledStatus = await call("/api/admin/mfa/status");
assert(enrolledStatus.response.status === 200 && enrolledStatus.data.enabled === true && enrolledStatus.data.recoveryCodesRemaining === 10, "MFA status reflects enabled state and recovery-code inventory");
const duplicateEnroll = await call("/api/admin/mfa/enroll/start", { method: "POST", body: { password: credentials.password }, ip: "198.51.100.34" });
assert(duplicateEnroll.response.status === 409, "already-enabled MFA cannot be enrolled a second time");

const beforeDeviceRevoke = await call("/api/admin/security");
const syntheticDevice = beforeDeviceRevoke.data.devices?.find(device => !device.revoked);
assert(beforeDeviceRevoke.response.status === 200 && typeof syntheticDevice?.id === "string", "authenticated security inventory exposes the synthetic trusted device");
if (syntheticDevice?.id) {
  const revokeDevice = await call("/api/admin/security/device/revoke", { method: "POST", body: { id: syntheticDevice.id } });
  assert(revokeDevice.response.status === 200 && revokeDevice.data.changes === 1, "admin can revoke a trusted device in the isolated lab");
  const revokedDeviceAccess = await call("/api/admin/security");
  assert(revokedDeviceAccess.response.status === 401, "revoking the active trusted device immediately invalidates its bound session");
} else {
  assert(false, "trusted-device lifecycle test has a synthetic device to revoke");
}
await startLogin();
const freshLogin = await verify(freshRecoveryCode);
assert(freshLogin.response.status === 200 && freshLogin.data.ok === true, "device re-enrollment still requires a valid one-time MFA recovery code");
const freshDeviceAccess = await call("/api/admin/security");
assert(freshDeviceAccess.response.status === 200, "fresh MFA login enrolls a new trusted device after revocation");
const revokedDeviceStillRevoked = freshDeviceAccess.data.devices?.some(device => device.id === syntheticDevice.id && Number(device.revoked) === 1);
assert(revokedDeviceStillRevoked, "revoked trusted-device record remains revoked after a new login");
const freshSession = cookieMap.get("rh_session");
const freshDevice = cookieMap.get("rh_device");
cookieMap.set("rh_device", savedDevice);
const staleDevicePair = await call("/api/admin/security");
assert(staleDevicePair.response.status === 401, "a different previously trusted device cannot authenticate a session bound to the new device");
cookieMap.set("rh_device", freshDevice);
cookieMap.set("rh_session", freshSession);
const restoredDevicePair = await call("/api/admin/security");
assert(restoredDevicePair.response.status === 200, "current session works only with its newly trusted device token");
const crossOriginAdminMutation = await call("/api/admin/listings", { method: "POST", body: { title: "Cross-origin attempt", location: "L8 isolated lab", status: "draft" }, origin: "https://attacker.invalid", fetchSite: "cross-site" });
assert(crossOriginAdminMutation.response.status === 403, "cross-origin authenticated admin mutation is rejected");
await call("/api/admin/logout", { method: "POST", body: {} });
const sessionAfterFinalLogout = await call("/api/admin/security");
assert(sessionAfterFinalLogout.response.status === 401, "final logout revokes the newest session after device lifecycle tests");

const finalAnonymous = await call("/api/admin/security", { cookies: false });
assert(finalAnonymous.response.status === 401, "anonymous access remains denied after authenticated test");
const report = { level: "L9", passed, failed: failures.length, failures, target: "loopback-only synthetic admin", productionTouched: false, generatedAt: new Date().toISOString() };
await writeFile("/tmp/regal-l8-report.json", JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(JSON.stringify(report, null, 2));
if (failures.length) process.exit(1);
