// Static defensive checks; run with node tests/security-static.mjs.
import {readFileSync} from "node:fs";
const s=readFileSync(new URL("../worker.js",import.meta.url),"utf8"),passwordSource=readFileSync(new URL("../passwords.js",import.meta.url),"utf8"),stylesSource=readFileSync(new URL("../styles.js",import.meta.url),"utf8"),mfaSource=readFileSync(new URL("../mfa.js",import.meta.url),"utf8"),translationSource=readFileSync(new URL("../translations.mjs",import.meta.url),"utf8"),checks=[];
function test(name,ok,detail=""){checks.push({name,ok,detail});}
test("MFA TOTP uses six digits and 30-second time steps",/digits: "6"/.test(mfaSource)&&/period: "30"/.test(mfaSource)&&/String\(binary % 1000000\)\.padStart\(6, "0"\)/.test(mfaSource));
test("MFA secret encryption uses AES-256-GCM",/name: "AES-GCM"/.test(mfaSource)&&/raw\.length !== 32/.test(mfaSource));
test("Recovery-code HMAC key is purpose-separated with HKDF",/name: "HKDF"/.test(mfaSource)&&/recovery-code-hmac/.test(mfaSource));
test("TOTP verification supports replay-counter rejection",/counter <= lastCounter/.test(mfaSource));
test("Admin password config is loaded only for login, setup, status and password-confirmed MFA actions",s.includes('const needsAdminConfig=["/api/admin/status","/api/admin/setup","/api/admin/login","/api/admin/mfa/enroll/start","/api/admin/mfa/disable"].includes(p)'));
test("Admin config reads are scoped to authentication and password-confirmation routes",s.includes('const needsAdminConfig=["/api/admin/status","/api/admin/setup","/api/admin/login","/api/admin/mfa/enroll/start","/api/admin/mfa/disable"].includes(p)'));
test("Admin status degrades gracefully when D1 reads are temporarily unavailable",s.includes("temporarilyUnavailable:true,error:")&&s.includes("},200);"));
test("Admin login form remains visible when status initialization fails",s.includes("async function init(){try{let s=await api")&&s.includes("$(\\\"login\\\").classList.remove(\\\"hide\\\");say(e.message"));
test("Admin dashboard does not eagerly load listings, Sentinel and MFA on entry",!/function show\(\)\{[\s\S]{0,500}load\(\);loadSecurity\(\);loadMfaStatus\(\)/.test(s));
test("Admin sections are loaded on demand from their own tabs",s.includes("const allowed=[\'dashboard\',\'listings\',\'zone-waf\',\'security\',\'alerts\',\'security-summary\',\'account\']")&&s.includes("if(tab===\'listings\')load();")&&s.includes("else if(tab===\'security\'||tab===\'security-summary\')loadSecurity();")&&s.includes("else if(tab===\'account\')loadMfaStatus();"));
test("Security polling is limited to the active Security tab and runs every 60 seconds",s.includes("document.body.dataset.adminTab===\'security\')loadSecurity()},60000"));
test("Admin listing routes enforce D1-backed sessions without loading password config",s.includes('if(p.startsWith("/api/admin/listings")){if(!(await session()))'));
test("Admin security read enforces D1-backed sessions without loading password config",s.includes('if(p==="/api/admin/security"&&m==="GET"){if(!(await session()))'));
const productionWrangler=readFileSync(new URL("../wrangler.toml",import.meta.url),"utf8"),stagingWrangler=readFileSync(new URL("../wrangler.staging.toml",import.meta.url),"utf8"),neonDbSource=readFileSync(new URL("../neon-security-db.js",import.meta.url),"utf8");
test("Cloudflare AI is disabled in production and staging deploy configs",!/(?:env\.AI|AI\.run|runSecurityAI)/.test(s)&&!/^\[ai\]/m.test(productionWrangler)&&!/^\[ai\]/m.test(stagingWrangler));
test("Staging routes allowlisted Neon tables to isolated D1 when disabled",neonDbSource.includes('env.NEON_SECURITY_DISABLED==="1"')&&neonDbSource.includes('route==="neon"&&!neonDisabled?new NeonStatement')&&stagingWrangler.includes('NEON_SECURITY_DISABLED = "1"')&&!stagingWrangler.includes('binding = "SECURITY_DB"'));
test("Production fails closed without its production-only Hyperdrive binding",neonDbSource.includes('if(!binding&&!neonDisabled)throw new Error("security_db_binding_unavailable")')&&productionWrangler.includes('binding = "SECURITY_DB"')&&productionWrangler.includes('id = "6a33899a589d4ded9e682780a2529a1e"')&&!stagingWrangler.includes("SECURITY_DB"));
test("Cloudflare AI is isolated to bilingual listing translation",translationSource.includes("@cf/meta/m2m100-1.2b")&&translationSource.includes("env.AI.run")&&translationSource.includes("source_lang")&&translationSource.includes("target_lang")&&!translationSource.includes("MICROSOFT_TRANSLATOR_KEY")&&!translationSource.includes("api.mymemory.translated.net")&&!translationSource.includes("libretranslate.de")&&!/env\.AI|AI\.run/.test(s));
test("Listing translations are cached in D1 for both Arabic and English and retried with cooldown",translationSource.includes("listing_translations")&&translationSource.includes("translation_retry_")&&s.includes("bilingual-v2:")&&s.includes('["ar","en"]'));
test("Trusted device revocation enforces D1-backed sessions without loading password config",s.includes('if(p==="/api/admin/security/device/revoke"&&m==="POST"){if(!(await session()))'));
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
test("Both HTML pages nonce their scripts",s.includes("ADMIN.replace(")&&/ADMIN\.replace[\s\S]{0,600}\.replace\(\/<script/.test(s)&&s.includes("const html=PAGE.replace")&&s.includes("cspNonce"));
test("Static HTML uses no inline event attributes",!/onclick=\\?"/i.test(s)&&!/oninput=\\?"/i.test(s));
test("Long public searches are rejected before D1",/rawQ\.length>100/.test(s));
test("Public search uses literal substring matching",/instr\(lower\(COALESCE\(title/.test(s)&&/instr\(lower\(COALESCE\(description/.test(s)&&!/title LIKE \?/.test(s));
test("Deleting a listing removes its translation cache in the same D1 batch",s.includes("DELETE FROM listing_translations WHERE listing_id=?")&&s.includes("DELETE FROM listings WHERE id=?")&&/env\.DB\.batch\(\[env\.DB\.prepare\("DELETE FROM listing_translations[\s\S]{0,220}DELETE FROM listings/.test(s));
test("Public listings API is rate-limited per hashed client IP",/rateLimit\("public-listings:"\+await hash\(clientIP\),120,60000\)/.test(s)&&/retry-after":"60"/.test(s));
test("Public listings route catches runtime failures",/public_listings_error/.test(s)&&/تعذر تحميل الإعلانات حالياً/.test(s));
test("Styles are served from the same-origin CSS endpoint",/p==="\/assets\/regal\.css"/.test(s)&&/import siteStyles from "\.\/styles\.js"/.test(s));
test("CSP blocks all inline CSS",/style-src 'self' https:\/\/fonts\.googleapis\.com; style-src-attr 'none'/.test(s)&&!/style-src[^;]*'unsafe-inline'/.test(s));
function readDeclaredJsonString(source,marker){
 const declaration=source.indexOf(marker);if(declaration<0)return "";
 const start=source.indexOf('"',declaration+marker.length);if(start<0)return "";
 let escaped=false;
 for(let i=start+1;i<source.length;i++){
  if(escaped){escaped=false;continue;}
  if(source[i]==="\\"){escaped=true;continue;}
  if(source[i]==='"')return JSON.parse(source.slice(start,i+1));
 }
 return "";
}
const pageHtml=readDeclaredJsonString(s,"const PAGE = "),adminHtml=readDeclaredJsonString(s,"const ADMIN = ");
const pageDom=pageHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,""),adminDom=adminHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"");
test("Homepage and admin contain no inline style tags or attributes",!/<style\b/i.test(pageDom+adminDom)&&!/\sstyle\s*=/i.test(pageDom+adminDom));
test("Homepage and admin preserve class-based dynamic UI styling",pageHtml.includes("is-filtered-out")&&adminHtml.includes("security-grid-stats")&&adminHtml.includes("is-active"));
test("Worker code does not mutate inline CSSOM styles",!/\.style\./.test(s));
test("Separate public and admin stylesheets are available",/public:/.test(stylesSource)&&/admin:/.test(stylesSource));
test("Admin login requires MFA challenge before creating a session when MFA is enabled",s.includes("mfaRequired:true")&&s.indexOf("mfaRequired:true")<s.indexOf('loginStage="trusted_device"')&&s.includes("rh_mfa_challenge="));
test("MFA verification is a separate endpoint and only then creates an MFA-verified admin session",s.includes('/api/admin/mfa/verify')&&s.includes('INSERT INTO admin_sessions(token_hash,expires_at,mfa_verified,device_token_hash) VALUES(?,?,1,?)')&&s.includes("login_success_mfa_totp"));
test("MFA TOTP replay prevention uses an atomic conditional D1 update",s.includes("last_totp_counter<? AND secret_ciphertext=?"));
test("Recovery codes are consumed once with a conditional update",s.includes("UPDATE admin_mfa_recovery_codes SET used_at=? WHERE code_hash=? AND used_at IS NULL"));
test("MFA secrets are encrypted at rest and fail closed without the encryption key",s.includes("encryptTotpSecret")&&s.includes("decryptTotpSecret")&&s.includes("if(!env.MFA_ENCRYPTION_KEY)"));
test("MFA enrollment is staged and expires before activation",s.includes("admin_mfa_enrollments")&&s.includes("now+600000")&&s.includes("mfa_enabled"));
test("MFA enrollment and disable require password re-authentication",s.includes("setupBody.password")&&s.includes("b.password")&&s.includes("mfaSetupPassword")&&s.includes("mfaDisablePassword"));
test("Enabling or disabling MFA invalidates all pre-change admin sessions",/await revokeAllAdminSessions\(\)/.test(s)&&s.indexOf("await revokeAllAdminSessions()",s.indexOf('if(p==="/api/admin/mfa/enroll/confirm"'))>0&&s.indexOf("await revokeAllAdminSessions()",s.indexOf('if(p==="/api/admin/mfa/disable"'))>0);
test("MFA changes revoke every admin session, including the current one",/const revokeAllAdminSessions=async\(\)=>\{await env\.DB\.prepare\("DELETE FROM admin_sessions"\)\.run\(\);return true\}/.test(s)&&/await revokeAllAdminSessions\(\)/.test(s));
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


test("Admin sessions are bound server-side to an active trusted-device record",/JOIN trusted_devices td ON td.token_hash=s.device_token_hash AND td.revoked=0/.test(s)&&/return !!r&&!!r.device_token_hash/.test(s)&&/s\.device_token_hash/.test(s));
test("IP and User-Agent changes alone do not invalidate a trusted browser token",s.includes("UPDATE trusted_devices SET last_ip=?,last_seen=?,label=?")&&s.includes("td.token_hash=s.device_token_hash AND td.revoked=0"));
test("GitHub Actions test traffic requires a signed GitHub OIDC identity",s.includes("isTrustedGitHubSecurityTest")&&s.includes("RSASSA-PKCS1-v1_5")&&s.includes("token.actions.githubusercontent.com")&&s.includes("regal-homes-security-tests"));
test("Signed CI identity suppresses only event and visit telemetry, not authentication guards",s.includes("if(securityTestRequest)return")&&s.includes("if(!(await session()))"));
test("Homepage visits are deduplicated within a 15-minute window and never scored as attacks",s.includes("now-900000")&&!/event_type='public_page_visit'/.test(s));
test("Repeated security events are presented as grouped incidents",s.includes("occurrence_count")&&s.includes("CAST(created_at/900000 AS INTEGER)"));
test("Unauthorized admin writes are classified as high severity",s.includes('write?"high":"info"')&&s.includes("unauthorized_admin_mutation"));

test("Successful login from a new browser is informational, not an attack signal",s.includes('known?"info":"info"')===false&&s.includes('login_success_new_device","info"')&&s.includes("المتصفح الجديد وحده ليس مؤشراً على هجوم"));

const warnings=[];
if(/style-src[^;]*'unsafe-inline'/.test(s))warnings.push("Inline styles remain allowed; this is limited to CSS. Consider externalizing styles later.");
const iterations=[...s.matchAll(/iterations\s*:\s*(\d+)/g)].map(x=>Number(x[1]));if(iterations.some(x=>x>100000))warnings.push("A PBKDF2 derivation exceeds the Cloudflare Workers WebCrypto limit of 100,000 iterations.");
console.log(JSON.stringify({checks:checks.length,passed:checks.filter(x=>x.ok).length,failed:checks.filter(x=>!x.ok),warnings,results:checks},null,2));
if(checks.some(x=>!x.ok))process.exitCode=1;
