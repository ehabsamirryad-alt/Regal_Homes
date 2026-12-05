import { randomBytes, createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createPasswordHash } from "../passwords.js";

const credentialsPath = "/dev/shm/regal-l8-credentials.json";
const credentials = JSON.parse(await readFile(credentialsPath, "utf8"));
const q = value => "'" + String(value).replace(/'/g, "''") + "'";
const managerPassword = "Lab-Manager-" + randomBytes(20).toString("base64url");
const managerPasswordHash = await createPasswordHash(managerPassword, randomBytes(32).toString("hex"));
const managerSession = randomBytes(32).toString("hex");
const managerDevice = randomBytes(32).toString("hex");
const sha256 = value => createHash("sha256").update(value).digest("hex");
const managerSessionHash = sha256(managerSession);
const managerDeviceHash = sha256(managerDevice);
const managerSessionId = randomBytes(16).toString("hex");
const sql = [
  "INSERT OR REPLACE INTO admin_users(id,username,display_name,password_hash,role_key,active,created_at,updated_at) VALUES(2,'property-manager','Synthetic Property Manager'," + q(managerPasswordHash) + ",'property_manager',1,unixepoch()*1000,unixepoch()*1000);",
  "INSERT OR REPLACE INTO trusted_devices(id,token_hash,label,first_ip,last_ip,first_seen,last_seen,revoked) VALUES('lab-manager-device'," + q(managerDeviceHash) + ",'Synthetic Manager Browser','198.51.100.88','198.51.100.88',unixepoch()*1000,unixepoch()*1000,0);",
  "INSERT OR REPLACE INTO admin_sessions(token_hash,expires_at,mfa_verified,device_token_hash,user_id,session_id,created_at,last_seen,ip,user_agent) VALUES(" + q(managerSessionHash) + ",unixepoch()*1000+3600000,1," + q(managerDeviceHash) + ",2," + q(managerSessionId) + ",unixepoch()*1000,unixepoch()*1000,'198.51.100.88','Synthetic manager test session');"
].join("\n");
await writeFile("/dev/shm/regal-rbac-seed.sql", sql, { mode: 0o600 });
credentials.managerSession = managerSession;
credentials.managerDevice = managerDevice;
credentials.managerSessionId = managerSessionId;
await writeFile(credentialsPath, JSON.stringify(credentials), { mode: 0o600 });
console.log(JSON.stringify({ result: "SYNTHETIC_RBAC_IDENTITY_SEEDED", role: "property_manager", productionSecretsUsed: false }));
