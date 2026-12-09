import test from "node:test";
import assert from "node:assert/strict";
import {
  createHybridDatabase,
  isAuthSql,
  translateD1Sql,
  withHybridAuthDb,
} from "../auth-postgres.js";

const calls = [];

class FakeClient {
  constructor(config) { this.config = config; }
  async connect() { calls.push({ sql: "CONNECT" }); }
  async query(sql, values = []) {
    calls.push({ sql, values });
    if (sql.startsWith("SELECT password_hash")) {
      return { rows: [{ password_hash: "hash-value" }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  }
  async end() { calls.push({ sql: "END" }); }
}

function fakeD1() {
  return {
    prepare(sql) { return { kind: "d1", sql, bind(...values) { return { kind: "d1", sql, values }; } }; },
    async batch(statements) { return { kind: "d1-batch", count: statements.length }; },
    exec(sql) { return { kind: "d1-exec", sql }; },
  };
}

test("auth SQL allowlist routes only the ten authentication tables", () => {
  assert.equal(isAuthSql("SELECT * FROM admin_sessions WHERE token_hash=?"), true);
  assert.equal(isAuthSql("SELECT * FROM listings WHERE id=?"), false);
  assert.equal(isAuthSql("SELECT * FROM security_events"), false);
});

test("D1 placeholders become PostgreSQL parameters without changing quoted question marks", () => {
  const sql = translateD1Sql("SELECT '?' AS literal FROM admin_config WHERE id=? -- ?\n");
  assert.equal(sql, "SELECT '?' AS literal FROM admin_config WHERE id=$1 -- ?");
});

test("SQLite IGNORE and REPLACE statements become explicit PostgreSQL conflict handling", () => {
  assert.match(translateD1Sql("INSERT OR IGNORE INTO admin_config(id,password_hash) VALUES(1,?)"), /ON CONFLICT DO NOTHING$/);
  assert.match(translateD1Sql("INSERT OR REPLACE INTO admin_login_attempts(ip,attempts,window_start,blocked_until) VALUES(?,?,?,?)"), /ON CONFLICT \(ip\) DO UPDATE SET attempts=EXCLUDED\.attempts/);
  assert.match(translateD1Sql("INSERT OR REPLACE INTO admin_settings(setting_key,setting_value) VALUES(?,?)"), /ON CONFLICT \(setting_key\) DO UPDATE SET setting_value=EXCLUDED\.setting_value/);
});

test("authentication reads use Neon while listing queries remain on D1", async () => {
  calls.length = 0;
  const d1 = fakeD1();
  const db = createHybridDatabase(d1, { connectionString: "postgres://isolated-neon" }, { ClientImpl: FakeClient });
  const row = await db.prepare("SELECT password_hash FROM admin_config WHERE id=?").bind(1).first();
  assert.deepEqual(row, { password_hash: "hash-value" });
  assert.equal(calls.find(x => x.sql.startsWith("SELECT"))?.values[0], 1);
  assert.ok(calls.findIndex(x => x.sql === "SET search_path TO security, public") < calls.findIndex(x => x.sql.startsWith("SELECT")));
  assert.equal(db.prepare("SELECT * FROM listings WHERE id=?").kind, "d1");
});

test("MFA batch statements run in one Neon transaction and return D1-shaped change counts", async () => {
  calls.length = 0;
  const db = createHybridDatabase(fakeD1(), { connectionString: "postgres://isolated-neon" }, { ClientImpl: FakeClient });
  const results = await db.batch([
    db.prepare("UPDATE admin_mfa_config SET enabled=? WHERE id=?").bind(1, 1),
    db.prepare("INSERT INTO admin_mfa_recovery_codes(code_hash,created_at,used_at) VALUES(?,?,NULL)").bind("code-hash", 123),
  ]);
  assert.deepEqual(results.map(x => x.meta.changes), [1, 1]);
  assert.deepEqual(
    calls.filter(x => ["BEGIN", "COMMIT", "ROLLBACK"].includes(x.sql)).map(x => x.sql),
    ["BEGIN", "COMMIT"]
  );
});

test("mixed D1 and Neon batches fail closed instead of splitting an atomic write", async () => {
  const db = createHybridDatabase(fakeD1(), { connectionString: "postgres://isolated-neon" }, { ClientImpl: FakeClient });
  await assert.rejects(
    db.batch([
      db.prepare("UPDATE admin_mfa_config SET enabled=? WHERE id=?").bind(1, 1),
      db.prepare("DELETE FROM listings WHERE id=?").bind("listing-id"),
    ]),
    /mixed_d1_postgres_batch_not_supported/
  );
});

test("environment proxy preserves other bindings and falls back to D1 without AUTH_DB", () => {
  const d1 = fakeD1();
  const plain = { DB: d1, ASSETS: "assets" };
  assert.equal(withHybridAuthDb(plain), plain);
  const wrapped = withHybridAuthDb(
    { DB: d1, AUTH_DB: { connectionString: "postgres://isolated-neon" }, ASSETS: "assets" },
    { ClientImpl: FakeClient }
  );
  assert.notEqual(wrapped.DB, d1);
  assert.equal(wrapped.ASSETS, "assets");
});
