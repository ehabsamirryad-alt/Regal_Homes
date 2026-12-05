import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createPasswordHash } from "../passwords.js";
import { createTotpSecret, encryptTotpSecret, createRecoveryCodes, hashRecoveryCode } from "../mfa.js";

const password = "Lab-" + randomBytes(24).toString("base64url") + "-9a!";
const salt = randomBytes(32).toString("hex");
const passwordHash = await createPasswordHash(password, salt);
const totp = createTotpSecret();
const rootKey = randomBytes(32).toString("base64");
const encryptedSecret = await encryptTotpSecret(totp.base32, rootKey);
const recoveryCodes = createRecoveryCodes(10);
const recoveryHashes = await Promise.all(recoveryCodes.map(code => hashRecoveryCode(code, rootKey)));
const q = value => "'" + String(value).replace(/'/g, "''") + "'";
const sql = [
  "CREATE TABLE IF NOT EXISTS admin_mfa_config (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0, secret_ciphertext TEXT, last_totp_counter INTEGER NOT NULL DEFAULT -1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);",
  "CREATE TABLE IF NOT EXISTS admin_mfa_challenges (token_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, ip TEXT);",
  "CREATE TABLE IF NOT EXISTS admin_mfa_enrollments (id INTEGER PRIMARY KEY CHECK(id=1), secret_ciphertext TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);",
  "CREATE TABLE IF NOT EXISTS admin_mfa_recovery_codes (code_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, used_at INTEGER);",
  "DELETE FROM admin_mfa_challenges; DELETE FROM admin_mfa_enrollments; DELETE FROM admin_mfa_recovery_codes;",
  "UPDATE admin_config SET password_hash=" + q(passwordHash) + " WHERE id=1;",
  "UPDATE admin_user_credentials SET password_hash=" + q(passwordHash) + ",password_changed_at=unixepoch()*1000 WHERE user_id='owner';",
  "INSERT INTO admin_mfa_config(id,enabled,secret_ciphertext,last_totp_counter,created_at,updated_at) VALUES(1,1," + q(encryptedSecret) + ",-1,unixepoch()*1000,unixepoch()*1000) ON CONFLICT(id) DO UPDATE SET enabled=1,secret_ciphertext=excluded.secret_ciphertext,last_totp_counter=-1,updated_at=excluded.updated_at;",
  ...recoveryHashes.map(hash => "INSERT INTO admin_mfa_recovery_codes(code_hash,created_at,used_at) VALUES(" + q(hash) + ",unixepoch()*1000,NULL);")
].join("\n");
await writeFile("/dev/shm/regal-l8-seed.sql", sql, { mode: 0o600 });
await writeFile("/dev/shm/regal-l8-credentials.json", JSON.stringify({ password, rootKey, totpSecret: totp.base32, recoveryCode: recoveryCodes[0], recoveryCodeForSettings: recoveryCodes[1] }), { mode: 0o600 });
console.log(JSON.stringify({ result: "SYNTHETIC_ADMIN_SEEDED", password: "ephemeral", mfa: "enabled", recoveryCodes: 10, productionSecretsUsed: false }));
