// Static defensive checks; not a substitute for a professional code audit.
import {readFileSync} from "node:fs";
const s=readFileSync(new URL("../worker.js",import.meta.url),"utf8"),checks=[];
function test(name,ok,detail=""){checks.push({name,ok,detail});}
test("Admin listing routes enforce sessions",/if\(p\.startsWith\("\/api\/admin\/listings"\)\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Admin security read enforces session",/if\(p==="\/api\/admin\/security"&&m==="GET"\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Admin security review enforces session",/if\(p==="\/api\/admin\/security\/review"&&m==="POST"\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Device revocation enforces session",/if\(p==="\/api\/admin\/security\/device\/revoke"&&m==="POST"\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Mutations require same-origin JSON",/if\(mutation\)\{const origin=request\.headers\.get\("Origin"\)[\s\S]{0,400}origin!==u\.origin/.test(s));
test("Session cookie flags are secure",/rh_session="\+t\+"; HttpOnly; Secure; SameSite=Strict/.test(s));
test("Login rate limiting exists",/rateLimit\("login:"[\s\S]{0,120}900000/.test(s));
test("PBKDF2 password hashing exists",/PBKDF2/.test(s));
test("D1 bound parameters are used",/\.bind\(/.test(s));
test("No eval() call",!/\beval\s*\(/.test(s));
test("No Function constructor",!/new\s+Function\s*\(/.test(s));
test("No wildcard CORS response",!/access-control-allow-origin["']?\s*:\s*["']\*["']/i.test(s));
const warnings=[];if(/script-src[^;]*'unsafe-inline'/.test(s))warnings.push("CSP allows inline scripts; plan a nonce/hash migration before removing this because current pages use inline scripts.");
const it=[...s.matchAll(/iterations\s*:\s*(\d+)/g)].map(x=>+x[1]);if(it.some(x=>x<310000))warnings.push("PBKDF2 iterations are below 310,000; plan a versioned hash upgrade that preserves existing admin logins.");
console.log(JSON.stringify({checks:checks.length,passed:checks.filter(x=>x.ok).length,failed:checks.filter(x=>!x.ok),warnings,results:checks},null,2));if(checks.some(x=>!x.ok))process.exitCode=1;
