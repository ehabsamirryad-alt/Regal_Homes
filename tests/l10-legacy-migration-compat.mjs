import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const dbName = "regal-homes-legacy-migration-lab";
const config = join(root, "wrangler.legacy-lab.tmp.toml");
const env = { ...process.env };
const run = (args, expectSuccess = true) => {
  const result = spawnSync("npx", ["--yes", "wrangler@4.171.0", ...args], {
    cwd: root, env, encoding: "utf8", timeout: 120000, maxBuffer: 16 * 1024 * 1024
  });
  if (result.error) throw result.error;
  if (expectSuccess) assert.equal(result.status, 0, "Wrangler failed: " + String(result.stderr || result.stdout).slice(-3000));
  else assert.notEqual(result.status, 0, "adversarial SQL unexpectedly succeeded");
  return result.stdout || "";
};
const query = sql => {
  const output = run(["d1", "execute", dbName, "--local", "--command=" + sql, "--config=" + config]);
  const start = output.lastIndexOf("\n[");
  const parsed = JSON.parse(start >= 0 ? output.slice(start + 1).trim() : output.trim());
  assert.ok(parsed[0]?.success, "D1 query result was not successful");
  return parsed[0].results || [];
};
try {
  await writeFile(config, [
    'name = "regal-homes-legacy-migration-lab"',
    'main = "worker.js"',
    'compatibility_date = "2026-12-04"',
    'workers_dev = false',
    '[[d1_databases]]',
    'binding = "DB"',
    'database_name = "' + dbName + '"',
    'database_id = "00000000-0000-0000-0000-000000000003"',
    ''
  ].join("\n"));

  run(["d1", "execute", dbName, "--local", "--file=tests/legacy-production-schema.sql", "--config=" + config]);
  assert.equal(Number(query("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")[0].n), 16, "legacy fixture must include all 16 production application tables");
  assert.deepEqual(query("PRAGMA table_info(admin_sessions)").map(column => column.name), ["token_hash", "expires_at", "mfa_verified", "device_token_hash"], "legacy session schema must match the live pre-L10 production shape exactly");
  run(["d1", "execute", dbName, "--local", "--file=database/rbac-session-revocation.sql", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--file=database/sentinel-activity.sql", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--file=database/sentinel-activity.sql", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--file=database/l10-user-identities.sql", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--file=database/l10-user-identities.sql", "--config=" + config]);

  const owner = query("SELECT u.user_id,u.username,u.role_id,u.enabled,c.password_hash,m.enabled AS mfa_enabled,m.secret_ciphertext,m.last_totp_counter FROM admin_users u JOIN admin_user_credentials c ON c.user_id=u.user_id JOIN admin_user_mfa m ON m.user_id=u.user_id WHERE u.user_id='owner'");
  assert.equal(owner.length, 1);
  assert.equal(owner[0].username, "owner");
  assert.equal(owner[0].role_id, "owner");
  assert.equal(Number(owner[0].enabled), 1);
  assert.equal(owner[0].password_hash, "pbkdf2-sha256$100000$legacy-fixture-salt$legacy-fixture-hash");
  assert.equal(Number(owner[0].mfa_enabled), 1);
  assert.equal(owner[0].secret_ciphertext, "v1:synthetic-encrypted-owner-secret");
  assert.equal(Number(owner[0].last_totp_counter), 123456);
  assert.equal(Number(query("SELECT COUNT(*) AS n FROM listings WHERE status='published'")[0].n), 6, "all six legacy published listings must survive the identity migration");
  assert.equal(query("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('api_rate_limits','admin_settings','security_events','public_page_visits','listings')")[0].n, 5, "legacy Worker runtime tables must remain present after migration");

  const sessions = query("SELECT session_id,user_id,created_at,last_seen,revoked_at FROM admin_sessions");
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].user_id, "owner");
  assert.ok(typeof sessions[0].session_id === "string" && sessions[0].session_id.length > 0);
  assert.equal(Number(sessions[0].created_at), 0);
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_user_mfa_recovery_codes")[0].n, 2);
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_user_mfa_recovery_codes WHERE used_at IS NULL")[0].n, 1);

  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_config SET password_hash='pbkdf2-sha256$100000$legacy-rotated-salt$legacy-rotated-hash' WHERE id=1", "--config=" + config]);
  assert.equal(query("SELECT password_hash FROM admin_user_credentials WHERE user_id='owner'")[0].password_hash, "pbkdf2-sha256$100000$legacy-rotated-salt$legacy-rotated-hash", "legacy Owner password change must sync to L10 credentials");
  run(["d1", "execute", dbName, "--local", "--command=DELETE FROM admin_config WHERE id=1", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--command=INSERT INTO admin_config(id,password_hash) VALUES(1,'pbkdf2-sha256$100000$recreated-owner-salt$recreated-owner-hash')", "--config=" + config]);
  assert.equal(query("SELECT password_hash FROM admin_user_credentials WHERE user_id='owner'")[0].password_hash, "pbkdf2-sha256$100000$recreated-owner-salt$recreated-owner-hash", "recreated legacy Owner config must bootstrap/sync the L10 credential");
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_mfa_config SET last_totp_counter=123457,updated_at=1700000001000 WHERE id=1", "--config=" + config]);
  assert.equal(Number(query("SELECT last_totp_counter FROM admin_user_mfa WHERE user_id='owner'")[0].last_totp_counter), 123457, "legacy TOTP counter must sync to L10");
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_mfa_recovery_codes SET used_at=1700000002000 WHERE code_hash='cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'", "--config=" + config]);
  assert.equal(Number(query("SELECT used_at FROM admin_user_mfa_recovery_codes WHERE user_id='owner' AND code_hash='cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'")[0].used_at), 1700000002000, "legacy recovery-code use must sync to L10");
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_mfa_config SET secret_ciphertext='v1:legacy-rotated-owner-secret',last_totp_counter=-1,updated_at=1700000003000 WHERE id=1", "--config=" + config]);
  assert.equal(query("SELECT secret_ciphertext FROM admin_user_mfa WHERE user_id='owner'")[0].secret_ciphertext, "v1:legacy-rotated-owner-secret", "legacy MFA re-enrollment must sync encrypted secret to L10");
  assert.equal(Number(query("SELECT last_totp_counter FROM admin_user_mfa WHERE user_id='owner'")[0].last_totp_counter), -1, "a new legacy MFA secret must reset the replay counter");
  run(["d1", "execute", dbName, "--local", "--command=DELETE FROM admin_mfa_recovery_codes", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--command=INSERT INTO admin_mfa_recovery_codes(code_hash,created_at,used_at) VALUES('eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',1700000003000,NULL),('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',1700000003000,1700000003001)", "--config=" + config]);
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_user_mfa_recovery_codes WHERE user_id='owner'")[0].n, 2, "legacy recovery-code rotation must replace the L10 recovery set");
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_user_mfa_recovery_codes WHERE user_id='owner' AND used_at IS NULL")[0].n, 1);
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_mfa_config SET enabled=0 WHERE id=1", "--config=" + config], false);
  run(["d1", "execute", dbName, "--local", "--command=DELETE FROM admin_mfa_config WHERE id=1", "--config=" + config], false);
  assert.equal(query("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='sentinel_activity'")[0].n, 1);
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_role_permissions WHERE role_id='owner' AND permission_id='sentinel.read' AND allowed=1")[0].n, 1);
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_role_permissions WHERE role_id='admin' AND permission_id='sentinel.read' AND allowed=1")[0].n, 1);

  run(["d1", "execute", dbName, "--local", "--command=INSERT INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at) VALUES('viewer-fixture','viewer.fixture','Fixture Viewer','viewer',1,1,1)", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--command=INSERT INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at) VALUES('direct-admin','direct.admin','Direct Admin','admin',1,1,1)", "--config=" + config], false);
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_users SET role_id='editor' WHERE user_id='viewer-fixture'", "--config=" + config], false);
  run(["d1", "execute", dbName, "--local", "--command=INSERT INTO admin_user_mfa(user_id,enabled,secret_ciphertext,last_totp_counter,created_at,updated_at) VALUES('viewer-fixture',1,'v1:fixture-editor-secret',-1,1,1)", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_users SET role_id='editor' WHERE user_id='viewer-fixture'", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_user_mfa SET enabled=0,secret_ciphertext=NULL WHERE user_id='viewer-fixture'", "--config=" + config], false);
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_users SET role_id='viewer' WHERE user_id='viewer-fixture'", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_user_mfa SET enabled=0,secret_ciphertext=NULL WHERE user_id='viewer-fixture'", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_users SET role_id='owner' WHERE user_id='viewer-fixture'", "--config=" + config], false);
  run(["d1", "execute", dbName, "--local", "--command=INSERT INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at) VALUES('owner2','owner2','Second Owner','owner',1,1,1)", "--config=" + config], false);
  run(["d1", "execute", dbName, "--local", "--command=UPDATE admin_users SET username='attacker' WHERE user_id='owner'", "--config=" + config], false);
  run(["d1", "execute", dbName, "--local", "--command=DELETE FROM admin_users WHERE user_id='owner'", "--config=" + config], false);

  const finalOwner = query("SELECT username,role_id,enabled FROM admin_users WHERE user_id='owner'");
  assert.equal(finalOwner[0].username, "owner");
  assert.equal(finalOwner[0].role_id, "owner");
  assert.equal(Number(finalOwner[0].enabled), 1);

  run(["d1", "execute", dbName, "--local", "--command=INSERT INTO admin_sessions(token_hash,session_id,user_id,expires_at,mfa_verified,device_token_hash,created_at,last_seen,revoked_at) VALUES('eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee','delegated-session-fixture','viewer-fixture',9999999999999,0,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',1,1,NULL)", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--file=database/l10-emergency-rollback.sql", "--config=" + config]);
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_sessions WHERE revoked_at IS NULL")[0].n, 0, "rollback must invalidate every session");
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_sessions WHERE revoked_at IS NOT NULL")[0].n, 2, "rollback must preserve revoked session tombstones for audit");
  assert.equal(query("SELECT COUNT(*) AS n FROM trusted_devices WHERE revoked=0")[0].n, 0, "rollback must revoke every trusted device");
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_sessions s JOIN trusted_devices td ON td.token_hash=s.device_token_hash AND td.revoked=0 WHERE s.expires_at>0")[0].n, 0, "legacy Worker session lookup must reject every pre-rollback session even though it ignores revoked_at");
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_user_mfa_challenges")[0].n, 0);
  assert.equal(query("SELECT COUNT(*) AS n FROM admin_user_mfa_enrollments")[0].n, 0);

  // Simulate the prior Worker creating a fresh owner-only session using the original insert columns.
  run(["d1", "execute", dbName, "--local", "--command=INSERT INTO trusted_devices(id,token_hash,label,first_seen,last_seen,revoked) VALUES('rollback-device','ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff','rollback',2,2,0)", "--config=" + config]);
  run(["d1", "execute", dbName, "--local", "--command=INSERT INTO admin_sessions(token_hash,expires_at,mfa_verified,device_token_hash) VALUES('9999999999999999999999999999999999999999999999999999999999999999',9999999999999,1,'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff')", "--config=" + config]);
  const legacySession = query("SELECT user_id,session_id,created_at,last_seen,mfa_verified,revoked_at FROM admin_sessions WHERE token_hash='9999999999999999999999999999999999999999999999999999999999999999'");
  assert.equal(legacySession.length, 1);
  assert.equal(legacySession[0].user_id, "owner");
  assert.ok(typeof legacySession[0].session_id === "string" && legacySession[0].session_id.length === 32, "legacy Worker sessions receive a generated L10 session identifier");
  assert.ok(Number(legacySession[0].created_at) > 0);
  assert.ok(Number(legacySession[0].last_seen) > 0);
  assert.equal(Number(legacySession[0].mfa_verified), 1);
  assert.equal(legacySession[0].revoked_at, null);

  const checks = query("PRAGMA quick_check");
  assert.equal(Object.values(checks[0] || {})[0], "ok");
  assert.deepEqual(query("PRAGMA foreign_key_check"), []);

  console.log(JSON.stringify({
    suite: "legacy production schema to L10 migration compatibility",
    result: "PASS",
    productionTouched: false,
    migrations: ["rbac-session-revocation.sql", "sentinel-activity.sql (twice)", "l10-user-identities.sql (twice)"],
    ownerCredentialAndMfaBackfill: "PASS",
    bidirectionalOwnerRollbackSync: "PASS",
    legacySessionsPreservedAndBackfilled: "PASS",
    recoveryCodeUseStatePreserved: "PASS",
    bootstrapOwnerImmutability: "PASS",
    emergencyRollbackSessionRevocation: "PASS",
    priorWorkerOwnerSessionCompatibility: "PASS",
    quickCheck: "ok",
    foreignKeyViolations: 0
  }));
} finally {
  await rm(config, { force: true });
}
