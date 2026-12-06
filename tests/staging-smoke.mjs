// Remote smoke tests are restricted to the dedicated, empty staging Worker.
// This suite never logs in and never mutates listings or admin settings.
const BASE_URL = (process.env.RH_STAGING_BASE_URL || "https://regal-homes-mfa-staging.regalhomes.workers.dev").replace(/\/$/, "");
const expectedHost = "regal-homes-mfa-staging.regalhomes.workers.dev";
const target = new URL(BASE_URL);
if (target.hostname !== expectedHost || target.protocol !== "https:") {
  throw new Error("Refusing to run staging smoke tests outside the dedicated HTTPS staging Worker.");
}

const results = [];
const sameOrigin = { origin: BASE_URL, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const crossOrigin = { origin: "https://attacker.invalid", "sec-fetch-site": "cross-site", "content-type": "application/json" };

async function check(name, path, { method = "GET", headers = {}, body, expected, inspect } = {}) {
  try {
    const response = await fetch(BASE_URL + path, {
      method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(15000)
    });
    const text = await response.text();
    const csp = !!response.headers.get("content-security-policy");
    const nosniff = response.headers.get("x-content-type-options") === "nosniff";
    const frame = response.headers.get("x-frame-options") === "DENY";
    const hsts = !!response.headers.get("strict-transport-security");
    const headersOk = csp && nosniff && frame && hsts;
    const details = inspect ? inspect(response, text) : {};
    const statusOk = (expected || [200]).includes(response.status);
    const noInternalError = response.status < 500 && !/SQLITE_ERROR|no such table|stack trace|wrangler\.toml/i.test(text);
    const ok = statusOk && headersOk && noInternalError && details.assertionOk !== false;
    results.push({
      name, status: response.status, expected: expected || [200], ok,
      securityHeaders: { csp, nosniff, frame, hsts },
      headersOk, noInternalError, bodyLength: text.length, ...details
    });
  } catch (error) {
    results.push({ name, ok: false, error: String(error).slice(0, 220) });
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

await check("L4 cross-site mutation rejected", "/api/admin/listings", {
  method: "POST", headers: crossOrigin, body: "{}", expected: [403]
});
await check("L4 non-JSON mutation rejected", "/api/admin/listings", {
  method: "POST", headers: { origin: BASE_URL, "sec-fetch-site": "same-origin", "content-type": "text/plain" }, body: "x", expected: [415]
});
await check("L4 oversized mutation rejected", "/api/admin/listings", {
  method: "POST", headers: sameOrigin, body: "x".repeat(950001), expected: [413]
});
await check("L4 anonymous create denied", "/api/admin/listings", {
  method: "POST", headers: sameOrigin, body: "{}", expected: [401, 403]
});
await check("L4 anonymous update denied", "/api/admin/listings/staging-test-id", {
  method: "PATCH", headers: sameOrigin, body: "{}", expected: [401, 403]
});
await check("L4 anonymous delete denied", "/api/admin/listings/staging-test-id", {
  method: "DELETE", headers: sameOrigin, body: "{}", expected: [401, 403]
});

await check("L5 unknown route returns 404", "/__rh_staging_unknown_route__", { expected: [404] });
await check("L5 MFA verification without challenge denied", "/api/admin/mfa/verify", {
  method: "POST", headers: sameOrigin, body: JSON.stringify({ code: "000000" }), expected: [401]
});
await check("L5 anonymous MFA status denied", "/api/admin/mfa/status", { expected: [401, 403] });
await check("L5 anonymous MFA enrollment start denied", "/api/admin/mfa/enroll/start", {
  method: "POST", headers: sameOrigin, body: "{}", expected: [401]
});
await check("L5 anonymous MFA enrollment confirmation denied", "/api/admin/mfa/enroll/confirm", {
  method: "POST", headers: sameOrigin, body: "{}", expected: [401]
});
await check("L5 anonymous MFA disable denied", "/api/admin/mfa/disable", {
  method: "POST", headers: sameOrigin, body: "{}", expected: [401]
});
await check("L5 anonymous trusted-device revoke denied", "/api/admin/security/device/revoke", {
  method: "POST", headers: sameOrigin, body: "{}", expected: [401]
});

const failed = results.filter(result => !result.ok);
console.log(JSON.stringify({
  target: BASE_URL,
  suite: "REGAL HOMES isolated remote Worker smoke",
  checks: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  results
}, null, 2));
if (failed.length) process.exitCode = 1;
