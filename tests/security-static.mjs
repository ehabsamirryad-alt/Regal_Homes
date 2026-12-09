// Static defensive checks; run with node tests/security-static.mjs.
import {readFileSync} from "node:fs";
const s=readFileSync(new URL("../worker.js",import.meta.url),"utf8"),passwordSource=readFileSync(new URL("../passwords.js",import.meta.url),"utf8"),stylesSource=readFileSync(new URL("../styles.js",import.meta.url),"utf8"),mfaSource=readFileSync(new URL("../mfa.js",import.meta.url),"utf8"),translationSource=readFileSync(new URL("../translations.mjs",import.meta.url),"utf8"),supabaseAdminSource=readFileSync(new URL("../supabase/functions/regal-listing-admin/index.ts",import.meta.url),"utf8"),wranglerSource=readFileSync(new URL("../wrangler.toml",import.meta.url),"utf8"),adapterSource=readFileSync(new URL("../neon-d1-adapter.mjs",import.meta.url),"utf8"),checks=[];
function test(name,ok,detail=""){checks.push({name,ok,detail});}
test("MFA TOTP uses six digits and 30-second time steps",/digits: "6"/.test(mfaSource)&&/period: "30"/.test(mfaSource)&&/String\(binary % 1000000\)\.padStart\(6, "0"\)/.test(mfaSource));
test("MFA secret encryption uses AES-256-GCM",/name: "AES-GCM"/.test(mfaSource)&&/raw\.length !== 32/.test(mfaSource));
test("Recovery-code HMAC key is purpose-separated with HKDF",/name: "HKDF"/.test(mfaSource)&&/recovery-code-hmac/.test(mfaSource));
test("TOTP verification supports replay-counter rejection",/counter <= lastCounter/.test(mfaSource));
test("Admin listing routes enforce sessions",/if\(p\.startsWith\("\/api\/admin\/listings"\)\)\s*\{\s*if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Admin security read enforces session",/if\(p==="\/api\/admin\/security"&&m==="GET"\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Cloudflare AI is disabled in the Worker and Wrangler configuration",!/env\.AI|AI\.run|@cf\//.test(s+translationSource)&&! /^\s*\[ai\]/m.test(wranglerSource)&&!/binding\s*=\s*["']AI/.test(wranglerSource));
test("Bilingual listing translation uses the local glossary without an AI dependency",translationSource.includes("GLOSSARY_AR")&&translationSource.includes("GLOSSARY_EN")&&translationSource.includes("detectTextLanguage")&&!/env\.AI|AI\.run|@cf\//.test(s+translationSource));
test("Listing translations use Supabase source-hash versioning and bounded retry backoff",s.includes("/rest/v1/listing_translations")&&s.includes("bilingual-v2:")&&s.includes("translation_rate_limited")&&s.includes("retry-after")&&s.includes('engine:"local_glossary"'));
test("Sentinel security AI report history is read from Neon rather than D1",/NEON_SECURITY_TABLES = Object\.freeze\(\[[\s\S]{0,160}"security_events","security_ai_reports"/.test(readFileSync(new URL("../neon-d1-adapter.mjs",import.meta.url),"utf8")));
test("Admin bootstrap throttling remains in D1 with authentication-owned limits",/setup:\\)/.test(adapterSource)&&/apiRateLimitTableForKey/.test(adapterSource));
test("Trusted device revocation enforces session",/if\(p==="\/api\/admin\/security\/device\/revoke"&&m==="POST"\)\{if\(!cfg\|\|!\(await session\(\)\)\)/.test(s));
test("Mutations require same-origin JSON",/if\(mutation\)\{const origin=request\.headers\.get\("Origin"\)[\s\S]{0,400}origin!==u\.origin/.test(s));
test("Session cookie flags are secure",/rh_session="\+t\+"; HttpOnly; Secure; SameSite=Strict/.test(s));
test("Login rate limiting exists",/rateLimit\("login:"[\s\S]{0,120}900000/.test(s));
test("New admin password hashes use Cloudflare-supported PBKDF2 100k",/createPasswordHash\(b\.password,token\(\)\)/.test(s)&&/const ITERATIONS = 100000/.test(passwordSource));
test("Legacy PBKDF2 hashes remain verifiable",/verifyPasswordHash\(cfg\.password_hash,b\.password\)/.test(s)&&/stored\.split\(":"\)/.test(passwordSource));
test("Successful legacy login upgrades hash",/verification\.upgradedHash/.test(s)&&/UPDATE admin_config SET password_hash/.test(s)&&/SELECT password_hash FROM admin_config WHERE id=1/.test(s)&&/admin_password_hash_upgraded/.test(s));
test("D1 values use bound parameters",/\.bind\(/.test(s));
test("No eval() call",!/\beval\s*\(/.test(s));
test("No Function constructor",!/new\s+Function\s*\(/.test(s));
test("No wildcard CORS response",!/access-control-allow-origin["']?\s*:\s*["']\*["']/i.test(s));
test("CSP script policy uses a request nonce, not unsafe-inline",/script-src 'self' 'nonce-"\+cspNonce\+"/.test(s)&&!/script-src[^;]*'unsafe-inline'/.test(s)&&/script-src-attr 'none'/.test(s));
test("Both HTML pages nonce their scripts",s.includes("PAGE.replace")&&s.includes("ADMIN.replace")&&[...s.matchAll(/replace\(\/<script\(\?=\[\\s>\]\)\/gi, '<script nonce=/g)].length===2&&s.includes("cspNonce"));
test("Static HTML uses no inline event attributes",!/onclick=\\?"/i.test(s)&&!/oninput=\\?"/i.test(s));
test("Long public searches are rejected before D1",/rawQ\.length>100/.test(s));
test("Public search uses literal substring matching",/instr\(lower\(COALESCE\(title/.test(s)&&/instr\(lower\(COALESCE\(description/.test(s)&&!/title LIKE \?/.test(s));
test("Listing deletion uses Supabase as primary and cleans the D1 fallback",s.includes('callSupabaseListingAdmin("DELETE","delete"')&&s.includes("DELETE FROM listing_translations WHERE listing_id=?")&&s.includes("DELETE FROM listings WHERE id=?"));
test("Public listings API is rate-limited per hashed client IP",/rateLimit\("public-listings:"\+await hash\(clientIP\),120,60000\)/.test(s)&&/retry-after":"60"/.test(s));
test("Public listings route catches runtime failures",/public_listings_error/.test(s)&&/تعذر تحميل الإعلانات حالياً/.test(s));
test("Styles are served from the same-origin CSS endpoint",/p==="\/assets\/regal\.css"/.test(s)&&/import siteStyles from "\.\/styles\.js"/.test(s));
test("CSP blocks all inline CSS",/style-src 'self' https:\/\/fonts\.googleapis\.com; style-src-attr 'none'/.test(s)&&!/style-src[^;]*'unsafe-inline'/.test(s));
function extractAssignedJsonString(source,name){
  const marker="const "+name+" = ";
  const start=source.indexOf(marker);
  if(start<0)return "";
  let i=start+marker.length;
  while(i<source.length&&/\s/.test(source[i]))i++;
  if(source[i] !== '"')return "";
  const quoteStart=i++;
  let escaped=false;
  for(;i<source.length;i++){
    const ch=source[i];
    if(escaped){escaped=false;continue;}
    if(ch === "\\"){escaped=true;continue;}
    if(ch === '"')return JSON.parse(source.slice(quoteStart,i+1));
  }
  return "";
}
const pageHtml=extractAssignedJsonString(s,"PAGE"),adminHtml=extractAssignedJsonString(s,"ADMIN");
test("Homepage and admin contain no inline style tags or attributes",!/<style\b/i.test(pageHtml+adminHtml)&&!/\sstyle\s*=/i.test(pageHtml+adminHtml));
test("Homepage and admin preserve class-based dynamic UI styling",pageHtml.includes("is-filtered-out")&&adminHtml.includes("security-grid-stats")&&adminHtml.includes("is-active")&&stylesSource.includes(".property.is-filtered-out")&&stylesSource.includes(".security-grid-stats"));
const cssomAssignments=[...s.matchAll(/\.style\.(?:cssText|display|marginTop|opacity|outline|outlineOffset|overflowWrap)\s*=\s*([^;\n]+)/g)].map(x=>x[1].trim().replace(/\\(["'])/g,"$1"));
test("Dynamic CSSOM style writes use fixed literal values",cssomAssignments.length>0&&cssomAssignments.every(v=>/^(?:["'][^"']*["'])$/.test(v)));
test("Separate public and admin stylesheets are available",/public:/.test(stylesSource)&&/admin:/.test(stylesSource));
test("Admin login requires MFA challenge before creating a session when MFA is enabled",s.includes("mfaRequired:true")&&s.indexOf("mfaRequired:true")<s.indexOf('loginStage="trusted_device"')&&s.includes("rh_mfa_challenge="));
test("MFA verification is a separate endpoint and only then creates an MFA-verified admin session",s.includes('/api/admin/mfa/verify')&&s.includes('INSERT INTO admin_sessions(token_hash,expires_at,mfa_verified,device_token_hash) VALUES(?,?,1,?)')&&s.includes("login_success_mfa_totp"));
test("MFA TOTP replay prevention uses an atomic conditional D1 update",s.includes("last_totp_counter<? AND secret_ciphertext=?"));
test("Recovery codes are consumed once with a conditional update",s.includes("UPDATE admin_mfa_recovery_codes SET used_at=? WHERE code_hash=? AND used_at IS NULL"));
test("MFA secrets are encrypted at rest and fail closed without the encryption key",s.includes("encryptTotpSecret")&&s.includes("decryptTotpSecret")&&s.includes("if(!env.MFA_ENCRYPTION_KEY)"));
test("MFA enrollment is staged and expires before activation",s.includes("admin_mfa_enrollments")&&s.includes("now+600000")&&s.includes("mfa_enabled"));
test("MFA enrollment and disable require password re-authentication",s.includes("setupBody.password")&&s.includes("b.password")&&s.includes("mfaSetupPassword")&&s.includes("mfaDisablePassword"));
test("Enabling or disabling MFA invalidates all pre-change admin sessions",/await revokeAllAdminSessions\(\)/.test(s)&&s.indexOf("await revokeAllAdminSessions()",s.indexOf('if(p==="/api/admin/mfa/enroll/confirm"'))>0&&s.indexOf("await revokeAllAdminSessions()",s.indexOf('if(p==="/api/admin/mfa/disable"'))>0);
test("MFA changes revoke every admin session, including the current one",/const revokeAllAdminSessions=async\(\)=>\{await neonEnv\.DB\.prepare\("DELETE FROM admin_sessions"\)\.run\(\);return true\}/.test(s)&&/await revokeAllAdminSessions\(\)/.test(s));
test("Admin session validation rejects sessions without a second factor while MFA is enabled",/COALESCE\(m\.enabled,0\)=0 OR s\.mfa_verified=1/.test(s)&&/mfa_verified,device_token_hash\) VALUES\(\?,\?,0,\?\)/.test(s)&&/mfa_verified,device_token_hash\) VALUES\(\?,\?,1,\?\)/.test(s));
test("Session validation fails closed if MFA session schema is unavailable",/const session=async\(\)=>[\s\S]*?catch\(e\)\{return false\}/.test(s));
test("MFA challenge is rate limited and capped at five attempts",s.includes('rateLimit("mfa-verify:"+ip,5,300000)')&&s.includes("attempts>=5"));
const mfaVerifyStart=s.indexOf('if(p==="/api/admin/mfa/verify"'),mfaVerifyEnd=s.indexOf('if(p==="/api/admin/mfa/status"',mfaVerifyStart),mfaVerifySource=s.slice(mfaVerifyStart,mfaVerifyEnd);
test("Trusted device issuance after MFA happens only after successful second-factor verification",mfaVerifySource.includes("const device=await ensureTrustedDevice()")&&mfaVerifySource.indexOf("if(!verified)")<mfaVerifySource.indexOf("const device=await ensureTrustedDevice()"));
test("Admin UI exposes Microsoft Authenticator enrollment, verification and recovery codes",s.includes("mfaChallenge")&&s.includes("startMfaEnrollment")&&s.includes("mfaRecoveryCodes")&&s.includes("REGAL HOMES – Admin"));
test("Legacy password login remains compatible before MFA migration while enabled MFA fails closed on missing schema",s.includes("catch(mfaSchemaError){if(env.MFA_ENCRYPTION_KEY)")&&s.includes("نظام التحقق الإضافي غير متاح مؤقتاً"));
test("MFA status handles an unapplied migration without breaking the admin page",s.includes("available:false,setupAvailable:false,enabled:false"));
test("MFA disable requires rate limiting, password re-authentication and a fresh TOTP",s.includes('rateLimit("mfa-disable:')&&s.includes("mfaDisablePassword")&&s.includes("رمز المصادقة الحالي غير صحيح"));
test("Scheduled maintenance removes expired MFA challenges and pending enrollments",s.includes("DELETE FROM admin_mfa_challenges WHERE expires_at<?")&&s.includes("DELETE FROM admin_mfa_enrollments WHERE expires_at<?"));
test("Scheduled maintenance prunes public visit telemetry after 90 days",s.includes("DELETE FROM public_page_visits WHERE visited_at<?")&&s.includes("now-7776000000"));
test("Scheduled maintenance prunes expired login rate-limit records",s.includes("DELETE FROM login_attempts WHERE window_start<?")&&s.includes("DELETE FROM admin_login_attempts WHERE window_start<? AND blocked_until<?"));
test("Deterministic security scoring correlates probes, login failures, MFA failures and unauthorized admin attempts",s.includes("AS risk_score")&&s.includes("mfa_verification_failed")&&s.includes("unauthorized_security_access")&&s.includes("HAVING risk_score>=10"));
test("Security risk scoring only emits alerts and never automatically bans an IP",s.includes("دون حظر تلقائي")&&s.includes("VALUES('automated_behavior_suspected',?,?,'security-monitor',?,?)"));
test("Security monitor failures are visible in Worker observability logs",s.includes("security_scheduled_failure")&&s.includes("security_event_persist_failed")&&s.includes("security_scheduled_handler_failure"));
const warnings=[];
if(/style-src[^;]*'unsafe-inline'/.test(s))warnings.push("Inline styles remain allowed; this is limited to CSS. Consider externalizing styles later.");
const iterations=[...s.matchAll(/iterations\s*:\s*(\d+)/g)].map(x=>Number(x[1]));if(iterations.some(x=>x>100000))warnings.push("A PBKDF2 derivation exceeds the Cloudflare Workers WebCrypto limit of 100,000 iterations.");


test("Admin sessions are bound to the browser's cryptographic trusted-device token",s.includes("device_token_hash")&&s.includes("td.token_hash=? AND td.revoked=0")&&s.includes("r.device_token_hash!==deviceHash"));
test("IP and User-Agent changes alone do not invalidate a trusted browser token",s.includes("UPDATE trusted_devices SET last_ip=?,last_seen=?,label=?")&&s.includes("td.token_hash=? AND td.revoked=0"));
test("GitHub Actions test traffic requires a signed GitHub OIDC identity",s.includes("isTrustedGitHubSecurityTest")&&s.includes("RSASSA-PKCS1-v1_5")&&s.includes("token.actions.githubusercontent.com")&&s.includes("regal-homes-security-tests"));
test("Signed CI identity suppresses only event and visit telemetry, not authentication guards",s.includes("if(securityTestRequest)return")&&s.includes("if(!cfg||!(await session()))"));
test("Homepage visits are deduplicated within a 15-minute window and never scored as attacks",s.includes("now-900000")&&!/event_type='public_page_visit'/.test(s));
test("Repeated security events are presented as grouped incidents",s.includes("occurrence_count")&&s.includes("CAST(created_at/900000 AS INTEGER)"));
test("Unauthorized admin writes are classified as high severity",s.includes('write?"high":"info"')&&s.includes("unauthorized_admin_mutation"));

test("Successful login from a new browser is informational, not an attack signal",s.includes('known?"info":"info"')===false&&s.includes('login_success_new_device","info"')&&s.includes("المتصفح الجديد وحده ليس مؤشراً على هجوم"));

console.log(JSON.stringify({checks:checks.length,passed:checks.filter(x=>x.ok).length,failed:checks.filter(x=>!x.ok),warnings,results:checks},null,2));
if(checks.some(x=>!x.ok))process.exitCode=1;
