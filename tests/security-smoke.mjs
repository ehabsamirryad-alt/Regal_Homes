// Safe, read-only smoke checks against the production site.
// Run: node tests/security-smoke.mjs
const base = process.env.BASE_URL || "https://www.regalhomes.workers.dev";
const checks = [];
async function check(name, path, expected, options={}) {
  const r = await fetch(base + path, options);
  const body = await r.text();
  const ok = expected.includes(r.status);
  checks.push({name,status:r.status,ok,headers:{
    csp:!!r.headers.get("content-security-policy"),
    nosniff:r.headers.get("x-content-type-options")==="nosniff",
    frame:r.headers.get("x-frame-options")
  },bodyLength:body.length});
}
await check("homepage", "/", [200]);
await check("admin shell", "/admin", [200]);
await check("admin listings requires auth", "/api/admin/listings?limit=1", [401,403]);
await check("admin security requires auth", "/api/admin/security", [401,403]);
await check("SQLi-shaped public search remains handled", "/api/listings?lang=ar&q=%27%20OR%201%3D1--", [200,400]);
await check("XSS-shaped public search remains handled", "/api/listings?lang=ar&q=%3Cscript%3Ealert(1)%3C%2Fscript%3E", [200,400]);
await check("unknown route returns 404", "/__backup_smoke_unknown_route__", [404]);
console.log(JSON.stringify(checks,null,2));
if (checks.some(x=>!x.ok)) process.exitCode=1;
