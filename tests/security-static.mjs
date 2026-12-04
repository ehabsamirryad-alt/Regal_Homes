// Static defensive checks; run with node tests/security-static.mjs.
import {readFileSync} from "node:fs";
const s=readFileSync(new URL("../worker.js",import.meta.url),"utf8"),checks=[];
function test(name,ok,detail=""){checks.push({name,ok,detail});}
test("Admin listing routes enforce sessions",/if\(p\.startsWith\("\/api\/admin\/listings"\)\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Admin security read enforces session",/if\(p==="\/api\/admin\/security"&&m==="GET"\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Admin security review enforces session",/if\(p==="\/api\/admin\/security\/review"&&m==="POST"\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Trusted device revocation enforces session",/if\(p==="\/api\/admin\/security\/device\/revoke"&&m==="POST"\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Mutations require same-origin JSON",/if\(mutation\)\{const origin=request\.headers\.get\("Origin"\)[\s\S]{0,400}origin!==u\.origin/.test(s));
test("Session cookie flags are secure",/rh_session="\+t\+"; HttpOnly; Secure; SameSite=Strict/.test(s));
test("Login rate limiting exists",/rateLimit\("login:"[\s\S]{0,120}900000/.test(s));
test("New admin password hashes use PBKDF2 310k",/iterations:310000/.test(s)&&/pbkdf2-sha256\$310000\$/.test(s));
test("Legacy PBKDF2 hashes remain verifiable",/split\(":"\)/.test(s)&&/needsUpgrade=true/.test(s));
test("Successful legacy login upgrades hash",/if\(needsUpgrade\)\{try\{[\s\S]{0,600}UPDATE admin_config SET password_hash/.test(s));
test("D1 values use bound parameters",/\.bind\(/.test(s));
test("No eval() call",!/\beval\s*\(/.test(s));
test("No Function constructor",!/new\s+Function\s*\(/.test(s));
test("No wildcard CORS response",!/access-control-allow-origin["']?\s*:\s*["']\*["']/i.test(s));
test("CSP script policy uses a request nonce, not unsafe-inline",/script-src 'self' 'nonce-"\+cspNonce\+"/.test(s)&&!/script-src[^;]*'unsafe-inline'/.test(s)&&/script-src-attr 'none'/.test(s));
test("Both HTML pages nonce their scripts",s.includes("ADMIN.replace(/<script")&&s.includes("const html=PAGE.replace")&&s.includes("cspNonce"));
test("Static HTML uses no inline event attributes",!/onclick=\\?"/i.test(s)&&!/oninput=\\?"/i.test(s));
test("Long public searches are rejected before D1",/rawQ\.length>100/.test(s));
test("Public search uses literal substring matching",/instr\(lower\(COALESCE\(title/.test(s)&&/instr\(lower\(COALESCE\(description/.test(s)&&!/title LIKE \?/.test(s));
test("Public listings route catches runtime failures",/public_listings_error/.test(s)&&/تعذر تحميل الإعلانات حالياً/.test(s));
const warnings=[];
if(/style-src[^;]*'unsafe-inline'/.test(s))warnings.push("Inline styles remain allowed; this is limited to CSS. Consider externalizing styles later.");
const iterations=[...s.matchAll(/iterations\s*:\s*(\d+)/g)].map(x=>Number(x[1]));if(iterations.some(x=>x<310000))warnings.push("A PBKDF2 derivation below 310,000 iterations remains.");
console.log(JSON.stringify({checks:checks.length,passed:checks.filter(x=>x.ok).length,failed:checks.filter(x=>!x.ok),warnings,results:checks},null,2));
if(checks.some(x=>!x.ok))process.exitCode=1;
