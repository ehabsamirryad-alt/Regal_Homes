import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const worker = await readFile(new URL("../worker.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../database/rbac-session-revocation.sql", import.meta.url), "utf8");
const auth = await readFile(new URL("../admin-auth-l10.js", import.meta.url), "utf8");
const sentinelMigration = await readFile(new URL("../database/sentinel-activity.sql", import.meta.url), "utf8");
const wrangler = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");

test("RBAC denies access unless an explicit role-permission grant exists", () => {
  assert.match(worker, /const hasPermission=async\(permissionId\)=>[\s\S]*?allowed=1/);
});
test("Admin session validation checks enabled user, role and revocation timestamp", () => {
  assert.match(auth, /JOIN admin_users u ON u\.user_id=s\.user_id AND u\.enabled=1/);
  assert.match(auth, /JOIN admin_roles r ON r\.role_id=u\.role_id/);
  assert.match(auth, /s\.revoked_at IS NULL/);
  assert.match(worker, /resolveL10Session\(request,env\)/);
});
test("Listing reads and mutations have distinct permission gates", () => {
  for (const p of ["listings.read", "listings.create", "listings.update", "listings.delete"]) assert.ok(worker.includes(p));
  assert.match(worker, /if\(!listingPermission\|\|!\(await hasPermission\(listingPermission\)\)\)return j\(\{error:/);
});
test("Security, device, session and RBAC APIs require their own permissions", () => {
  for (const p of ["security.read", "devices.revoke", "sessions.read", "sessions.revoke", "rbac.read"]) assert.ok(worker.includes(p));
  for (const route of ["/api/admin/sessions", "/api/admin/sessions/revoke", "/api/admin/sessions/revoke-others", "/api/admin/rbac/me", "/api/admin/rbac/roles"]) assert.ok(worker.includes(route));
});
test("Session revocation is per-session and preserves an audit tombstone", () => {
  assert.match(worker, /UPDATE admin_sessions SET revoked_at=\?/);
  assert.match(worker, /session_id=\? AND user_id=\? AND revoked_at IS NULL/);
  assert.match(worker, /session_id<>\? AND revoked_at IS NULL/);
});
test("New sessions receive unique IDs and explicit owner identity", () => {
  assert.equal((worker.match(/crypto\.randomUUID\(\),"owner",now\+604800000/g) || []).length, 2);
});
test("Migration defines least-privilege owner/admin/editor/viewer roles", () => {
  for (const role of ["owner", "admin", "editor", "viewer"]) assert.ok(migration.includes("('" + role + "'"));
  assert.match(migration, /INSERT OR IGNORE INTO admin_role_permissions\(role_id,permission_id,allowed\)[\s\S]*?\('editor','listings\.update',1\)/);
  assert.doesNotMatch(migration, /\('editor','security\.read',1\)|\('viewer','listings\.create',1\)/);
});
test("Migration preserves the existing singleton admin as the owner", () => {
  assert.match(migration, /SELECT 'owner','owner','REGAL HOMES Owner','owner',1/);
  assert.match(migration, /CREATE TRIGGER IF NOT EXISTS admin_config_create_owner/);
});
test("Migration adds independent session metadata without storing bearer tokens", () => {
  for (const col of ["session_id", "user_id", "created_at", "last_seen", "revoked_at"]) assert.match(migration, new RegExp("ADD COLUMN " + col));
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_sessions_session_id/);
  assert.doesNotMatch(migration, /session_token TEXT|raw_token TEXT/i);
});

test("REGAL SENTINEL exposes a separate protected admin dashboard and read API", () => {
  assert.ok(worker.includes('data-admin-tab=\\\"sentinel\\\"'));
  assert.ok(worker.includes('data-admin-panel=\\\"sentinel\\\"'));
  assert.ok(worker.includes('if(p==="/api/admin/sentinel"&&m==="GET")'));
  assert.ok(worker.includes('if(p==="/api/admin/sentinel/resolve"&&m==="POST")'));
  assert.ok(worker.includes('current.role_id!=="owner"'));
});
test("Minute monitor stores deduplicated advisory findings without self-modifying code", () => {
  assert.match(worker, /async scheduled\(controller,env,ctx\)/);
  assert.match(worker, /async function upsertSentinelFinding/);
  assert.match(sentinelMigration, /fingerprint TEXT NOT NULL UNIQUE/);
  assert.match(worker, /لا يغيّر الكود أو الصلاحيات ولا ينشر تحديثات تلقائياً/);
});

test("Worker cron is configured for minute-level runtime monitoring", () => {
  assert.match(wrangler, /crons\s*=\s*\[\s*"\* \* \* \* \*"\s*\]/);
  assert.match(worker, /async scheduled\(controller,env,ctx\)/);
});
