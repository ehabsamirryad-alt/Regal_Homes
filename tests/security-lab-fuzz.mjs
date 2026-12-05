// L6/L7 probes are loopback-only and use read-only GET requests.
const base = (process.env.BASE_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const target = new URL(base);
if (!["127.0.0.1", "localhost", "::1"].includes(target.hostname)) {
  throw new Error("Security lab fuzzing is restricted to loopback; refusing a remote target.");
}
const failures = [];
let passed = 0;
async function probe(name, path, allowed = [200, 400, 401, 403, 404, 405], checkReflection = false) {
  try {
    const response = await fetch(base + path, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: { accept: "application/json,text/html;q=0.9", "user-agent": "REGAL-HOMES-Isolated-Security-Lab/1.0" }
    });
    const body = await response.text();
    const serverError = response.status >= 500;
    const leakedError = /SQLITE_ERROR|SQLITE_BUSY|no such table|syntax error at or near|stack trace|wrangler[.]toml/i.test(body);
    const reflectedMarkup = checkReflection && /<script[^>]*>|<img[^>]+onerror\s*=|<svg[^>]+onload\s*=/i.test(body);
    const ok = allowed.includes(response.status) && !serverError && !leakedError && !reflectedMarkup;
    if (ok) passed++;
    else failures.push({ name, status: response.status, serverError, leakedError, reflectedMarkup, bodyLength: body.length });
    return { ok, status: response.status };
  } catch (error) {
    failures.push({ name, error: String(error).slice(0, 180) });
    return { ok: false };
  }
}

const payloads = [
  "'", "\" ", "tick", " OR 1=1--", "' OR '1'='1", "1;SELECT 1", "UNION SELECT NULL",
  "<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "<svg/onload=alert(1)>",
  "%00", "\\u0000", "../", "..%2f", "%2e%2e%2f", "%252e%252e%252f",
  "\\\\..\\\\", "javascript:alert(1)", "data:text/html,<script>x</script>",
  "ا".repeat(300), "🧪".repeat(100), "\\u202eadmin", "\\u2066test\\u2069",
  "%", "%2", "%GG", "[]{}():;,@!$&'()*+",
  "a".repeat(80), "b".repeat(101), "c".repeat(500), "d".repeat(1500),
  "1e309", "-1", "0", "999999999999999999999999999999",
  "true", "null", "undefined", "NaN", "Infinity"
];

// L6: deterministic input mutation/fuzzing against a read-only public search route.
const l6 = [];
for (let i = 0; i < payloads.length; i++) {
  l6.push(await probe("L6 input corpus " + i,
    "/api/listings?q=" + encodeURIComponent(payloads[i]) + "&limit=1", [200, 400], true));
}
console.log(JSON.stringify({ level: 6, probes: l6.length, passed: l6.filter(x => x.ok).length }, null, 2));

// L7: bounded resilience and authorization regression, not a load/DoS test.
const routes = [
  ["/", [200]], ["/admin", [200]], ["/health", [200]],
  ["/api/listings?limit=1", [200]], ["/api/admin/listings?limit=1", [401, 403]],
  ["/api/admin/security", [401, 403]], ["/robots.txt", [200]]
];
const tasks = Array.from({ length: 42 }, (_, i) => routes[i % routes.length]);
let cursor = 0;
const workers = Array.from({ length: 4 }, async () => {
  while (cursor < tasks.length) {
    const index = cursor++;
    const [path, statuses] = tasks[index];
    await probe("L7 bounded resilience " + index, path, statuses);
  }
});
await Promise.all(workers);
console.log(JSON.stringify({ level: 7, bounded_requests: tasks.length, concurrency: 4 }, null, 2));

console.log(JSON.stringify({ total_probes: passed + failures.length, passed, failed: failures.length, failures }, null, 2));
if (failures.length) process.exitCode = 1;
