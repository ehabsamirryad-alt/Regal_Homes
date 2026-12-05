import { createPasswordHash, verifyPasswordHash } from "./passwords.js";
import { createTotpSecret, totpUri, verifyTotp, encryptTotpSecret, decryptTotpSecret, createRecoveryCodes, hashRecoveryCode } from "./mfa.js";

const encoder = new TextEncoder();
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
const hash = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))), b => b.toString(16).padStart(2, "0")).join("");
const json = (body, status = 200, headers = {}) => {
  const out = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "set-cookie") for (const item of (Array.isArray(value) ? value : [value])) out.append("set-cookie", item);
    else out.set(key, value);
  }
  return new Response(JSON.stringify(body), { status, headers: out });
};
const cookie = (request, name) => {
  const found = (request.headers.get("Cookie") || "").match(new RegExp("(?:^|; )" + name + "=([a-f0-9]{64})(?:;|$)"));
  return found?.[1] || null;
};
const cookieHeader = (name, value, maxAge) => name + "=" + value + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" + maxAge;
const clearCookie = name => name + "=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0";
const body = async request => {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 12000) throw new Error("payload_too_large");
  const raw = await request.text();
  if (raw.length > 12000) throw new Error("payload_too_large");
  try { return JSON.parse(raw); } catch { throw new Error("invalid_json"); }
};
const audit = async (db, userId, eventType, result, detailCode, now = Date.now()) => {
  try { await db.prepare("INSERT INTO admin_user_auth_events(user_id,event_type,result,detail_code,created_at) VALUES(?,?,?,?,?)").bind(userId || null, eventType, result, String(detailCode || "").slice(0, 80), now).run(); } catch {}
};
const rate = async (db, key, limit, windowMs) => {
  const now = Date.now(), cutoff = now - windowMs;
  const row = await db.prepare("INSERT INTO api_rate_limits(bucket_key,window_start,request_count) VALUES(?,?,1) ON CONFLICT(bucket_key) DO UPDATE SET request_count=CASE WHEN api_rate_limits.window_start<=? THEN 1 ELSE api_rate_limits.request_count+1 END,window_start=CASE WHEN api_rate_limits.window_start<=? THEN excluded.window_start ELSE api_rate_limits.window_start END RETURNING request_count").bind(key, now, cutoff, cutoff).first();
  return !!row && Number(row.request_count) <= limit;
};
const getUser = async (db, userId) => db.prepare("SELECT u.user_id,u.username,u.display_name,u.role_id,u.enabled,r.role_name,c.password_hash,c.force_password_change,COALESCE(m.enabled,0) AS mfa_enabled FROM admin_users u JOIN admin_roles r ON r.role_id=u.role_id JOIN admin_user_credentials c ON c.user_id=u.user_id LEFT JOIN admin_user_mfa m ON m.user_id=u.user_id WHERE u.user_id=?").bind(userId).first();

export async function resolveL10Session(request, env) {
  try {
    const raw = cookie(request, "rh_session"), device = cookie(request, "rh_device");
    if (!raw || !device) return null;
    const tokenHash = await hash(raw), deviceHash = await hash(device), now = Date.now();
    const row = await env.DB.prepare("SELECT s.session_id,s.user_id,s.created_at,s.last_seen,s.expires_at,s.device_token_hash,s.mfa_verified,u.username,u.display_name,u.role_id,r.role_name,COALESCE(m.enabled,0) AS mfa_enabled,m.secret_ciphertext AS mfa_secret,c.force_password_change FROM admin_sessions s JOIN trusted_devices td ON td.token_hash=? AND td.revoked=0 JOIN admin_users u ON u.user_id=s.user_id AND u.enabled=1 JOIN admin_roles r ON r.role_id=u.role_id JOIN admin_user_credentials c ON c.user_id=u.user_id LEFT JOIN admin_user_mfa m ON m.user_id=u.user_id WHERE s.token_hash=? AND s.expires_at>? AND s.revoked_at IS NULL").bind(deviceHash, tokenHash, now).first();
    if (!row || row.device_token_hash !== deviceHash) return null;
    if (["owner", "admin", "editor"].includes(row.role_id) && Number(row.mfa_enabled) !== 1) return null;
    if (Number(row.mfa_enabled) === 1 && (Number(row.mfa_verified) !== 1 || !row.mfa_secret)) return null;
    if (Number(row.force_password_change) === 1) return { ...row, token_hash: tokenHash, device_token_hash: deviceHash, restricted: true };
    if (now - Number(row.last_seen || 0) > 300000) await env.DB.prepare("UPDATE admin_sessions SET last_seen=? WHERE token_hash=? AND revoked_at IS NULL").bind(now, tokenHash).run();
    return { ...row, token_hash: tokenHash, device_token_hash: deviceHash, restricted: false };
  } catch { return null; }
}

async function createBoundSession(request, env, userId, mfaVerified, now, expectedPasswordHash, consumedChallengeHash = null, expectedMfaCiphertext = null) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ua = (request.headers.get("User-Agent") || "unknown").slice(0, 240);
  let deviceToken = cookie(request, "rh_device"), deviceHash = deviceToken ? await hash(deviceToken) : "";
  let known = deviceHash ? await env.DB.prepare("SELECT id FROM trusted_devices WHERE token_hash=? AND revoked=0").bind(deviceHash).first() : null;
  if (!known) {
    deviceToken = token(); deviceHash = await hash(deviceToken);
    await env.DB.prepare("INSERT INTO trusted_devices(id,token_hash,label,first_ip,last_ip,first_seen,last_seen,revoked) VALUES(?,?,?,?,?,?,?,0)").bind(crypto.randomUUID(), deviceHash, ua, ip, ip, now, now).run();
  } else {
    await env.DB.prepare("UPDATE trusted_devices SET last_ip=?,last_seen=?,label=? WHERE token_hash=? AND revoked=0").bind(ip, now, ua, deviceHash).run();
  }
  const sessionToken = token(), sessionId = crypto.randomUUID();
  const tokenHash = await hash(sessionToken);
  const insert = consumedChallengeHash
    ? await env.DB.prepare("INSERT INTO admin_sessions(token_hash,session_id,user_id,expires_at,mfa_verified,device_token_hash,created_at,last_seen,revoked_at) SELECT ?,?,?,?,?,?,?,?,NULL WHERE EXISTS (SELECT 1 FROM admin_users u JOIN admin_user_credentials c ON c.user_id=u.user_id JOIN admin_user_mfa m ON m.user_id=u.user_id JOIN admin_user_mfa_challenges ch ON ch.user_id=u.user_id WHERE u.user_id=? AND u.enabled=1 AND c.password_hash=? AND m.enabled=1 AND m.secret_ciphertext=? AND ch.token_hash=? AND ch.consumed_at=?)").bind(tokenHash, sessionId, userId, now + 8 * 60 * 60 * 1000, 1, deviceHash, now, now, userId, expectedPasswordHash, expectedMfaCiphertext, consumedChallengeHash, now).run()
    : await env.DB.prepare("INSERT INTO admin_sessions(token_hash,session_id,user_id,expires_at,mfa_verified,device_token_hash,created_at,last_seen,revoked_at) SELECT ?,?,?,?,?,?,?,?,NULL WHERE EXISTS (SELECT 1 FROM admin_users u JOIN admin_user_credentials c ON c.user_id=u.user_id WHERE u.user_id=? AND u.enabled=1 AND u.role_id='viewer' AND c.password_hash=?)").bind(tokenHash, sessionId, userId, now + 8 * 60 * 60 * 1000, 0, deviceHash, now, now, userId, expectedPasswordHash).run();
  if (Number(insert.meta?.changes || 0) !== 1) return null;
  return [cookieHeader("rh_session", sessionToken, 28800), cookieHeader("rh_device", deviceToken, 31536000), clearCookie("rh_mfa_challenge"), clearCookie("rh_user_mfa_challenge")];
}

export async function handleL10Auth(request, env, route) {
  const { path, method } = route;
  if (!env.DB) return null;
  if (path === "/api/admin/setup" && method === "POST") {
    return json({ error: "Legacy singleton setup is disabled on the L10 authentication branch. Use the existing bootstrap owner migration." }, 410);
  }
  if (path === "/api/admin/login" && method === "POST") {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown", now = Date.now();
    try {
      if (!await rate(env.DB, "l10-login:" + ip, 10, 900000)) return json({ error: "محاولات كثيرة. حاول بعد 15 دقيقة." }, 429, { "retry-after": "900" });
      const b = await body(request), username = typeof b.username === "string" ? b.username.trim().toLowerCase() : "";
      if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username) || typeof b.password !== "string" || b.password.length > 256) {
        await audit(env.DB, null, "login", "denied", "invalid_input", now);
        return json({ error: "بيانات الدخول غير صحيحة" }, 401);
      }
      if (!await rate(env.DB, "l10-login-user:" + await hash(username), 10, 900000)) return json({ error: "محاولات كثيرة لهذا الحساب. حاول لاحقاً." }, 429, { "retry-after": "900" });
      const user = await env.DB.prepare("SELECT u.user_id,u.username,u.display_name,u.role_id,u.enabled,c.password_hash,c.force_password_change,COALESCE(m.enabled,0) AS mfa_enabled FROM admin_users u JOIN admin_user_credentials c ON c.user_id=u.user_id LEFT JOIN admin_user_mfa m ON m.user_id=u.user_id WHERE lower(u.username)=?").bind(username).first();
      if (!user || Number(user.enabled) !== 1 || !user.password_hash) {
        await verifyPasswordHash("pbkdf2-sha256$100000$" + "0".repeat(64) + "$" + "0".repeat(64), b.password).catch(() => {});
        await audit(env.DB, user?.user_id, "login", "denied", "invalid_credentials", now);
        return json({ error: "بيانات الدخول غير صحيحة" }, 401);
      }
      const verified = await verifyPasswordHash(user.password_hash, b.password);
      if (!verified.valid) {
        await audit(env.DB, user.user_id, "login", "denied", "invalid_credentials", now);
        return json({ error: "بيانات الدخول غير صحيحة" }, 401);
      }
      if (["owner", "admin", "editor"].includes(user.role_id) && Number(user.mfa_enabled) !== 1) {
        await audit(env.DB, user.user_id, "login", "denied", "privileged_mfa_missing", now);
        return json({ error: "هذا الحساب ذو صلاحيات مرتفعة ويجب إعداد MFA قبل تسجيل الدخول." }, 503);
      }
      if (verified.upgradedHash) await env.DB.prepare("UPDATE admin_user_credentials SET password_hash=?,password_changed_at=? WHERE user_id=? AND password_hash=?").bind(verified.upgradedHash, now, user.user_id, user.password_hash).run();
      await env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE expires_at<=? OR consumed_at IS NOT NULL").bind(now).run();
      const previousSession = cookie(request, "rh_session"), previousDevice = cookie(request, "rh_device"), previousChallenge = cookie(request, "rh_user_mfa_challenge");
      if (previousSession) await env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(now, await hash(previousSession)).run();
      if (previousDevice) await env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE device_token_hash=? AND revoked_at IS NULL").bind(now, await hash(previousDevice)).run();
      if (previousChallenge) await env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE token_hash=? AND consumed_at IS NULL").bind(await hash(previousChallenge)).run();
      await env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE user_id=? AND consumed_at IS NULL").bind(user.user_id).run();
      if (Number(user.mfa_enabled) === 1) {
        const challenge = token(), challengeHash = await hash(challenge);
        await env.DB.prepare("INSERT INTO admin_user_mfa_challenges(token_hash,user_id,created_at,expires_at,attempts,ip,consumed_at) VALUES(?,?,?,?,0,?,NULL)").bind(challengeHash, user.user_id, now, now + 300000, ip).run();
        await audit(env.DB, user.user_id, "mfa_challenge", "challenge", "password_accepted", now);
        return json({ ok: true, mfaRequired: true }, 200, { "set-cookie": [cookieHeader("rh_user_mfa_challenge", challenge, 300), clearCookie("rh_session"), clearCookie("rh_mfa_challenge")] });
      }
      const cookies = await createBoundSession(request, env, user.user_id, false, now, user.password_hash);
      if (!cookies) return json({ error: "تغيرت حالة الحساب أثناء تسجيل الدخول. أعد المحاولة." }, 409);
      await audit(env.DB, user.user_id, "login", "success", "password_only", now);
      return json({ ok: true, mfaRequired: false, forcePasswordChange: Number(user.force_password_change) === 1 }, 200, { "set-cookie": [...cookies, clearCookie("rh_mfa_challenge")] });
    } catch (error) {
      if (String(error?.message) === "D1_ERROR" || /no such table|no such column/i.test(String(error?.message))) return json({ error: "L10 schema is not installed in this environment; legacy login fallback is intentionally blocked." }, 503);
      return json({ error: "تعذر إكمال تسجيل الدخول. لم يتم إنشاء جلسة." }, 503);
    }
  }
  if (path === "/api/admin/mfa/verify" && method === "POST") {
    const challenge = cookie(request, "rh_user_mfa_challenge"), now = Date.now(), ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (!challenge) return json({ error: "انتهت جلسة التحقق. سجل الدخول من جديد." }, 401, { "set-cookie": clearCookie("rh_user_mfa_challenge") });
    try {
      if (!env.MFA_ENCRYPTION_KEY) return json({ error: "MFA encryption key unavailable." }, 503);
      if (!await rate(env.DB, "l10-mfa:" + ip, 10, 300000)) return json({ error: "محاولات تحقق كثيرة." }, 429, { "retry-after": "300" });
      const challengeHash = await hash(challenge);
      const row = await env.DB.prepare("SELECT token_hash,user_id,expires_at,attempts,ip FROM admin_user_mfa_challenges WHERE token_hash=? AND consumed_at IS NULL").bind(challengeHash).first();
      if (!row || Number(row.expires_at) <= now || row.ip !== ip || Number(row.attempts) >= 5) return json({ error: "انتهت صلاحية التحقق أو تجاوزت المحاولات." }, 401, { "set-cookie": clearCookie("rh_user_mfa_challenge") });
      if (!await rate(env.DB, "l10-mfa-user:" + row.user_id, 5, 300000)) return json({ error: "محاولات تحقق كثيرة لهذا الحساب." }, 429, { "retry-after": "300" });
      const b = await body(request), code = String(b.code || "").trim();
      const mfa = await env.DB.prepare("SELECT enabled,secret_ciphertext,last_totp_counter FROM admin_user_mfa WHERE user_id=?").bind(row.user_id).first();
      const activeUser = await env.DB.prepare("SELECT u.enabled,c.password_hash,c.force_password_change FROM admin_users u JOIN admin_user_credentials c ON c.user_id=u.user_id WHERE u.user_id=?").bind(row.user_id).first();
      if (!activeUser || Number(activeUser.enabled) !== 1) return json({ error: "الحساب غير متاح." }, 403, { "set-cookie": clearCookie("rh_user_mfa_challenge") });
      if (!mfa || Number(mfa.enabled) !== 1 || !mfa.secret_ciphertext) return json({ error: "إعداد MFA غير مكتمل." }, 503);
      let verified = false, usedRecovery = false;
      if (/^\d{6}$/.test(code)) {
        const secret = await decryptTotpSecret(mfa.secret_ciphertext, env.MFA_ENCRYPTION_KEY);
        const result = await verifyTotp(secret, code, now, Number(mfa.last_totp_counter ?? -1));
        if (result.valid) {
          const counterStatements = [
            env.DB.prepare("UPDATE admin_user_mfa SET last_totp_counter=?,updated_at=? WHERE user_id=? AND enabled=1 AND last_totp_counter<? AND secret_ciphertext=?").bind(result.counter, now, row.user_id, result.counter, mfa.secret_ciphertext)
          ];
          // Keep the owner's legacy rollback MFA counter in lockstep to prevent TOTP replay after an emergency Worker rollback.
          if (row.user_id === "owner") counterStatements.push(env.DB.prepare("UPDATE admin_mfa_config SET last_totp_counter=?,updated_at=? WHERE id=1 AND enabled=1 AND secret_ciphertext=? AND last_totp_counter<?").bind(result.counter, now, mfa.secret_ciphertext, result.counter));
          const changed = await env.DB.batch(counterStatements);
          const identityCounterChanges = Number(changed[0]?.meta?.changes || 0);
          const legacyCounterChanges = row.user_id === "owner" ? Number(changed[1]?.meta?.changes || 0) : 1;
          verified = identityCounterChanges === 1 && legacyCounterChanges >= 1;
          if (!verified) console.warn("l10_mfa_counter_update_denied", JSON.stringify({ identityCounterChanges, legacyCounterChanges }));
        }
      } else {
        try {
          const codeHash = await hashRecoveryCode(code, env.MFA_ENCRYPTION_KEY);
          const recoveryStatements = [
            env.DB.prepare("UPDATE admin_user_mfa_recovery_codes SET used_at=? WHERE user_id=? AND code_hash=? AND used_at IS NULL").bind(now, row.user_id, codeHash)
          ];
          // Mirror owner recovery-code consumption so rollback cannot resurrect a spent code.
          if (row.user_id === "owner") recoveryStatements.push(env.DB.prepare("UPDATE admin_mfa_recovery_codes SET used_at=? WHERE code_hash=? AND used_at IS NULL").bind(now, codeHash));
          const consumed = await env.DB.batch(recoveryStatements);
          verified = Number(consumed[0]?.meta?.changes || 0) === 1 && (row.user_id !== "owner" || Number(consumed[1]?.meta?.changes || 0) >= 1);
          usedRecovery = verified;
        } catch { verified = false; }
      }
      if (!verified) {
        console.warn("l10_mfa_code_denied", "totp_or_recovery_not_accepted");
        await env.DB.prepare("UPDATE admin_user_mfa_challenges SET attempts=MIN(attempts+1,5) WHERE token_hash=? AND consumed_at IS NULL").bind(challengeHash).run();
        await audit(env.DB, row.user_id, "mfa_verify", "denied", "invalid_or_replayed_code", now);
        return json({ error: "الرمز غير صحيح أو سبق استخدامه." }, 401);
      }
      const consumed = await env.DB.prepare("UPDATE admin_user_mfa_challenges SET consumed_at=? WHERE token_hash=? AND consumed_at IS NULL AND expires_at>? AND attempts<5").bind(now, challengeHash, now).run();
      if (Number(consumed.meta?.changes || 0) !== 1) return json({ error: "تم استهلاك طلب التحقق بالفعل." }, 409);
      const cookies = await createBoundSession(request, env, row.user_id, true, now, activeUser.password_hash, challengeHash, mfa.secret_ciphertext);
      if (!cookies) return json({ error: "تعذر إنشاء الجلسة؛ ربما تغيرت حالة الحساب أو استُهلك طلب التحقق." }, 409, { "set-cookie": clearCookie("rh_user_mfa_challenge") });
      await audit(env.DB, row.user_id, "mfa_verify", "success", usedRecovery ? "recovery_code" : "totp", now);
      return json({ ok: true, mfaVerified: true, forcePasswordChange: Number(activeUser.force_password_change) === 1 }, 200, { "set-cookie": cookies });
    } catch (error) {
      console.error("l10_mfa_verify_error", String(error?.name || "Error").slice(0, 80), String(error?.message || "").replace(/[\\r\\n\\t]/g, " ").slice(0, 240));
      return json({ error: "تعذر إكمال التحقق الإضافي." }, 503);
    }
  }
  if (path === "/api/admin/logout" && method === "POST") {
    const raw = cookie(request, "rh_session"), device = cookie(request, "rh_device"), challenge = cookie(request, "rh_user_mfa_challenge"), now = Date.now();
    if (raw) await env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(now, await hash(raw)).run().catch(() => {});
    if (challenge) await env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE token_hash=? AND consumed_at IS NULL").bind(await hash(challenge)).run().catch(() => {});
    if (device) { const deviceHash = await hash(device); await env.DB.prepare("UPDATE trusted_devices SET revoked=1 WHERE token_hash=? AND revoked=0").bind(deviceHash).run().catch(() => {}); await env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE device_token_hash=? AND revoked_at IS NULL").bind(now, deviceHash).run().catch(() => {}); }
    return json({ ok: true }, 200, { "set-cookie": [clearCookie("rh_session"), clearCookie("rh_device"), clearCookie("rh_mfa_challenge"), clearCookie("rh_user_mfa_challenge")] });
  }
  if (path === "/api/admin/password/change" && method === "POST") {
    const current = await resolveL10Session(request, env);
    if (!current) return json({ error: "يجب تسجيل الدخول" }, 401);
    try {
      const b = await body(request);
      if (typeof b.currentPassword !== "string" || typeof b.newPassword !== "string" || b.newPassword.length < 12 || b.newPassword.length > 128 || !/[a-z]/.test(b.newPassword) || !/[A-Z]/.test(b.newPassword) || !/[0-9]/.test(b.newPassword) || !/[^A-Za-z0-9]/.test(b.newPassword)) return json({ error: "كلمة المرور الجديدة يجب أن تكون 12 حرفاً على الأقل وتحتوي أحرفاً كبيرة وصغيرة ورقماً ورمزاً." }, 400);
      const credential = await env.DB.prepare("SELECT password_hash FROM admin_user_credentials WHERE user_id=?").bind(current.user_id).first();
      if (!credential || !(await verifyPasswordHash(credential.password_hash, b.currentPassword)).valid) return json({ error: "كلمة المرور الحالية غير صحيحة." }, 401);
      const replacement = await createPasswordHash(b.newPassword, token());
      const passwordStatements = [
        env.DB.prepare("UPDATE admin_user_credentials SET password_hash=?,password_changed_at=?,force_password_change=0 WHERE user_id=?").bind(replacement, Date.now(), current.user_id),
        env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(Date.now(), current.user_id),
        env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE user_id=?").bind(current.user_id)
      ];
      // Keep only the bootstrap owner's legacy rollback credential synchronized. Delegated users never enter the singleton credential store.
      if (current.user_id === "owner") passwordStatements.push(env.DB.prepare("UPDATE admin_config SET password_hash=? WHERE id=1").bind(replacement));
      await env.DB.batch(passwordStatements);
      return json({ ok: true, reLoginRequired: true }, 200, { "set-cookie": [clearCookie("rh_session"), clearCookie("rh_user_mfa_challenge")] });
    } catch { return json({ error: "تعذر تغيير كلمة المرور." }, 503); }
  }
  if (path === "/api/admin/users" && method === "GET") {
    const current = await resolveL10Session(request, env);
    if (!current) return json({ error: "يجب تسجيل الدخول" }, 401);
    if (current.role_id !== "owner") return json({ error: "إدارة الحسابات متاحة للمالك فقط." }, 403);
    const rows = await env.DB.prepare("SELECT u.user_id,u.username,u.display_name,u.role_id,u.enabled,u.created_at,u.updated_at,COALESCE(m.enabled,0) AS mfa_enabled,(SELECT COUNT(*) FROM admin_sessions s WHERE s.user_id=u.user_id AND s.revoked_at IS NULL AND s.expires_at>?) AS active_sessions FROM admin_users u LEFT JOIN admin_user_mfa m ON m.user_id=u.user_id ORDER BY u.created_at DESC LIMIT 100").bind(Date.now()).all();
    return json({ users: rows.results || [] });
  }
  if (path === "/api/admin/users" && method === "POST") {
    const current = await resolveL10Session(request, env);
    if (!current) return json({ error: "يجب تسجيل الدخول" }, 401);
    if (current.role_id !== "owner") return json({ error: "إنشاء الحسابات متاح للمالك فقط." }, 403);
    try {
      const b = await body(request), username = typeof b.username === "string" ? b.username.trim().toLowerCase() : "", displayName = typeof b.displayName === "string" ? b.displayName.trim() : "";
      if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username) || displayName.length < 2 || displayName.length > 100 || typeof b.password !== "string" || b.password.length < 12 || b.password.length > 128 || !/[a-z]/.test(b.password) || !/[A-Z]/.test(b.password) || !/[0-9]/.test(b.password) || !/[^A-Za-z0-9]/.test(b.password) || b.roleId !== "viewer") return json({ error: "بيانات الحساب غير صالحة. الحساب الجديد يبدأ بدور viewer؛ فعّل MFA أولاً ثم يرفع المالك الصلاحيات، وكلمة المرور 12 حرفاً مع تنوع الأحرف." }, 400);
      const userId = crypto.randomUUID(), now = Date.now(), passwordHash = await createPasswordHash(b.password, token());
      await env.DB.batch([
        env.DB.prepare("INSERT INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at) VALUES(?,?,?,?,1,?,?)").bind(userId, username, displayName, b.roleId, now, now),
        env.DB.prepare("INSERT INTO admin_user_credentials(user_id,password_hash,password_changed_at,force_password_change) VALUES(?,?,?,1)").bind(userId, passwordHash, now)
      ]);
      await audit(env.DB, userId, "user_created", "success", "owner_provisioned", now);
      return json({ ok: true, user: { userId, username, displayName, roleId: b.roleId, enabled: true, mfaEnabled: false, forcePasswordChange: true } }, 201);
    } catch (error) {
      if (/UNIQUE|constraint/i.test(String(error?.message))) return json({ error: "اسم المستخدم مستخدم بالفعل." }, 409);
      return json({ error: "تعذر إنشاء الحساب." }, 503);
    }
  }
  const userMatch = path.match(/^\/api\/admin\/users\/([a-f0-9-]{36})$/i);
  if (userMatch && method === "PATCH") {
    const current = await resolveL10Session(request, env);
    if (!current) return json({ error: "يجب تسجيل الدخول" }, 401);
    if (current.role_id !== "owner") return json({ error: "تعديل الحسابات متاح للمالك فقط." }, 403);
    try {
      const targetId = userMatch[1], b = await body(request), target = await getUser(env.DB, targetId);
      if (!target || target.user_id === "owner") return json({ error: "الحساب غير موجود أو حساب المالك المحمي." }, 404);
      if (b.enabled !== undefined) {
        if (typeof b.enabled !== "boolean") return json({ error: "قيمة حالة الحساب غير صالحة." }, 400);
        await env.DB.batch([
          env.DB.prepare("UPDATE admin_users SET enabled=?,updated_at=? WHERE user_id=? AND enabled<>?").bind(b.enabled ? 1 : 0, Date.now(), targetId, b.enabled ? 1 : 0),
          env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(Date.now(), targetId),
          env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE user_id=?").bind(targetId)
        ]);
        await audit(env.DB, targetId, b.enabled ? "user_enabled" : "user_disabled", "success", "owner_action");
        return json({ ok: true, enabled: b.enabled, sessionsRevoked: true });
      }
      if (b.revokeSessions === true) {
        const result = await env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(Date.now(), targetId).run();
        await env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE user_id=?").bind(targetId).run();
        await audit(env.DB, targetId, "sessions_revoked", "revoked", "owner_action");
        return json({ ok: true, revoked: Number(result.meta?.changes || 0) });
      }
      if (b.resetMfa === true && b.roleId !== undefined) return json({ error: "نفّذ إعادة ضبط MFA وتغيير الدور في عمليتين منفصلتين." }, 400);
      if (b.roleId !== undefined) {
        if (!["viewer", "editor", "admin"].includes(b.roleId)) return json({ error: "الدور غير مسموح." }, 400);
        if (["admin", "editor"].includes(b.roleId) && Number(target.mfa_enabled) !== 1) return json({ error: "فعّل الحساب MFA أولاً قبل منحه صلاحيات إدارية أو تحريرية." }, 409);
        await env.DB.batch([
          env.DB.prepare("UPDATE admin_users SET role_id=?,updated_at=? WHERE user_id=? AND user_id<>'owner'").bind(b.roleId, Date.now(), targetId),
          env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(Date.now(), targetId),
          env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE user_id=?").bind(targetId)
        ]);
        await audit(env.DB, targetId, "role_changed", "success", "owner_action");
      }
      if (b.resetMfa === true) {
        await env.DB.batch([
          env.DB.prepare("UPDATE admin_users SET role_id='viewer',updated_at=? WHERE user_id=? AND role_id IN ('admin','editor')").bind(Date.now(), targetId),
          env.DB.prepare("UPDATE admin_user_mfa SET enabled=0,secret_ciphertext=NULL,last_totp_counter=-1,updated_at=? WHERE user_id=?").bind(Date.now(), targetId),
          env.DB.prepare("DELETE FROM admin_user_mfa_recovery_codes WHERE user_id=?").bind(targetId),
          env.DB.prepare("DELETE FROM admin_user_mfa_enrollments WHERE user_id=?").bind(targetId),
          env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE user_id=?").bind(targetId),
          env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(Date.now(), targetId)
        ]);
        await audit(env.DB, targetId, "mfa_reset", "success", "owner_action");
      }
      if (typeof b.newPassword === "string") {
        if (b.newPassword.length < 12 || b.newPassword.length > 128 || !/[a-z]/.test(b.newPassword) || !/[A-Z]/.test(b.newPassword) || !/[0-9]/.test(b.newPassword) || !/[^A-Za-z0-9]/.test(b.newPassword)) return json({ error: "كلمة المرور الجديدة لا تحقق شروط القوة." }, 400);
        const replacement = await createPasswordHash(b.newPassword, token());
        await env.DB.batch([
          env.DB.prepare("UPDATE admin_user_credentials SET password_hash=?,password_changed_at=?,force_password_change=1 WHERE user_id=?").bind(replacement, Date.now(), targetId),
          env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(Date.now(), targetId),
          env.DB.prepare("DELETE FROM admin_user_mfa_challenges WHERE user_id=?").bind(targetId)
        ]);
        await audit(env.DB, targetId, "password_reset", "success", "owner_action");
      }
      return json({ ok: true });
    } catch { return json({ error: "تعذر تحديث الحساب." }, 503); }
  }
  if (path === "/api/admin/mfa/enroll/start" && method === "POST") {
    const current = await resolveL10Session(request, env);
    if (!current) return json({ error: "يجب تسجيل الدخول" }, 401);
    if (current.restricted) return json({ error: "غيّر كلمة المرور المؤقتة أولاً." }, 403);
    if (!env.MFA_ENCRYPTION_KEY) return json({ error: "MFA encryption key unavailable." }, 503);
    try {
      if (!await rate(env.DB, "l10-enroll-start:" + current.user_id, 3, 3600000)) return json({ error: "طلبات إعداد MFA كثيرة. حاول لاحقاً." }, 429);
      const b = await body(request), credential = await env.DB.prepare("SELECT password_hash FROM admin_user_credentials WHERE user_id=?").bind(current.user_id).first();
      if (!credential || !(await verifyPasswordHash(credential.password_hash, String(b.password || ""))).valid) return json({ error: "أعد إدخال كلمة المرور الحالية." }, 401);
      const secret = createTotpSecret(), cipher = await encryptTotpSecret(secret.base32, env.MFA_ENCRYPTION_KEY), now = Date.now();
      await env.DB.prepare("INSERT INTO admin_user_mfa_enrollments(user_id,secret_ciphertext,created_at,expires_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET secret_ciphertext=excluded.secret_ciphertext,created_at=excluded.created_at,expires_at=excluded.expires_at").bind(current.user_id, cipher, now, now + 600000).run();
      return json({ ok: true, secret: secret.base32, uri: totpUri(secret.base32, current.username), otpauth: totpUri(secret.base32, current.username), expiresAt: now + 600000 });
    } catch { return json({ error: "تعذر بدء إعداد MFA." }, 503); }
  }
  if (path === "/api/admin/mfa/enroll/confirm" && method === "POST") {
    const current = await resolveL10Session(request, env);
    if (!current) return json({ error: "يجب تسجيل الدخول" }, 401);
    if (current.restricted) return json({ error: "غيّر كلمة المرور المؤقتة أولاً." }, 403);
    if (!env.MFA_ENCRYPTION_KEY) return json({ error: "MFA encryption key unavailable." }, 503);
    try {
      if (!await rate(env.DB, "l10-enroll-confirm:" + current.user_id, 5, 300000)) return json({ error: "محاولات تفعيل MFA كثيرة." }, 429);
      const pending = await env.DB.prepare("SELECT secret_ciphertext,expires_at FROM admin_user_mfa_enrollments WHERE user_id=?").bind(current.user_id).first(), now = Date.now();
      if (!pending || Number(pending.expires_at) <= now) return json({ error: "انتهت صلاحية إعداد MFA. ابدأ من جديد." }, 410);
      const b = await body(request), secret = await decryptTotpSecret(pending.secret_ciphertext, env.MFA_ENCRYPTION_KEY), verified = await verifyTotp(secret, String(b.code || ""), now, -1);
      if (!verified.valid) return json({ error: "رمز التحقق غير صحيح." }, 401);
      // Atomically claim the exact pending enrollment before issuing recovery codes.
      // Concurrent confirmations must have exactly one winner; otherwise a later request
      // could replace the recovery set after an earlier response already exposed its codes.
      const claimed = await env.DB.prepare("DELETE FROM admin_user_mfa_enrollments WHERE user_id=? AND secret_ciphertext=? AND expires_at>?").bind(current.user_id, pending.secret_ciphertext, now).run();
      if (Number(claimed.meta?.changes || 0) !== 1) return json({ error: "تم تأكيد إعداد MFA بالفعل أو انتهت صلاحيته. ابدأ إعداداً جديداً إذا لزم الأمر." }, 409);
      const codes = createRecoveryCodes(10), hashes = await Promise.all(codes.map(code => hashRecoveryCode(code, env.MFA_ENCRYPTION_KEY)));
      const statements = [
        env.DB.prepare("INSERT INTO admin_user_mfa(user_id,enabled,secret_ciphertext,last_totp_counter,created_at,updated_at) VALUES(?,1,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=1,secret_ciphertext=excluded.secret_ciphertext,last_totp_counter=excluded.last_totp_counter,updated_at=excluded.updated_at").bind(current.user_id, pending.secret_ciphertext, verified.counter, now, now),
        env.DB.prepare("DELETE FROM admin_user_mfa_recovery_codes WHERE user_id=?").bind(current.user_id),
        ...hashes.map(codeHash => env.DB.prepare("INSERT INTO admin_user_mfa_recovery_codes(user_id,code_hash,created_at,used_at) VALUES(?,?,?,NULL)").bind(current.user_id, codeHash, now)),
        env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(now, current.user_id)
      ];
      // Mirror the bootstrap owner's active MFA material and one-time recovery hashes for a safe legacy Worker rollback.
      if (current.user_id === "owner") {
        statements.push(env.DB.prepare("INSERT INTO admin_mfa_config(id,enabled,secret_ciphertext,last_totp_counter,created_at,updated_at) VALUES(1,1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=1,secret_ciphertext=excluded.secret_ciphertext,last_totp_counter=excluded.last_totp_counter,updated_at=excluded.updated_at").bind(pending.secret_ciphertext, verified.counter, now, now));
        statements.push(env.DB.prepare("DELETE FROM admin_mfa_recovery_codes"));
        statements.push(...hashes.map(codeHash => env.DB.prepare("INSERT INTO admin_mfa_recovery_codes(code_hash,created_at,used_at) VALUES(?,?,NULL)").bind(codeHash, now)));
      }
      await env.DB.batch(statements);
      await audit(env.DB, current.user_id, "mfa_enabled", "success", "totp_enrolled", now);
      return json({ ok: true, enabled: true, recoveryCodes: codes, reLoginRequired: true }, 200, { "set-cookie": clearCookie("rh_session") });
    } catch { return json({ error: "تعذر تفعيل MFA." }, 503); }
  }
  if (path === "/api/admin/mfa/disable" && method === "POST") {
    return json({ error: "إيقاف MFA الذاتي غير متاح. اطلب من المالك إعادة ضبط MFA بعد التحقق من هويتك." }, 403);
  }
  if (path === "/api/admin/mfa/status" && method === "GET") {
    const current = await resolveL10Session(request, env);
    if (!current) return json({ error: "يجب تسجيل الدخول" }, 401);
    const row = await env.DB.prepare("SELECT enabled FROM admin_user_mfa WHERE user_id=?").bind(current.user_id).first();
    const count = await env.DB.prepare("SELECT COUNT(*) AS remaining FROM admin_user_mfa_recovery_codes WHERE user_id=? AND used_at IS NULL").bind(current.user_id).first();
    return json({ available: true, setupAvailable: !!env.MFA_ENCRYPTION_KEY, enabled: Number(row?.enabled) === 1, recoveryCodesRemaining: Number(count?.remaining || 0) });
  }
  return null;
}
