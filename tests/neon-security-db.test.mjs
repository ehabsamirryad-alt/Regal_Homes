import test from "node:test";
import assert from "node:assert/strict";
import { routeSecurityDatabase, translateSqliteQuery } from "../neon-security-db.js";

test("SQLite positional placeholders become PostgreSQL placeholders outside literals",()=>{
  assert.equal(
    translateSqliteQuery("SELECT * FROM zone_waf_rules WHERE rule_id=? AND description='?' AND enabled=?"),
    "SELECT * FROM zone_waf_rules WHERE rule_id=$1 AND description='?' AND enabled=$2"
  );
});

test("GROUP_CONCAT queries are translated to PostgreSQL STRING_AGG",()=>{
  assert.equal(
    translateSqliteQuery("SELECT GROUP_CONCAT(DISTINCT source_id) ids FROM waf_intel_indicators"),
    "SELECT STRING_AGG(DISTINCT source_id, ',') ids FROM waf_intel_indicators"
  );
});

test("INSERT OR IGNORE becomes INSERT ON CONFLICT DO NOTHING",()=>{
  assert.equal(
    translateSqliteQuery("INSERT OR IGNORE INTO sentinel_retention_archive(id,record_type) VALUES(?,?)"),
    "INSERT INTO sentinel_retention_archive(id,record_type) VALUES($1,$2) ON CONFLICT DO NOTHING"
  );
});

test("existing ON CONFLICT clauses are preserved without duplication",()=>{
  assert.equal(
    translateSqliteQuery("INSERT OR IGNORE INTO waf_rule_candidates(candidate_id) VALUES(?) ON CONFLICT(candidate_id) DO NOTHING"),
    "INSERT INTO waf_rule_candidates(candidate_id) VALUES($1) ON CONFLICT(candidate_id) DO NOTHING"
  );
});

test("WAF and Sentinel tables route to Neon while authentication tables stay on D1",()=>{
  const calls=[];
  const d1={prepare(query){calls.push(query);return {query,bind(){return this}}},batch(){return Promise.resolve([])},exec(){return Promise.resolve({})}};
  const env={DB:d1,SECURITY_DB:{connectionString:"postgres://unit-test-only"}};
  const routed=routeSecurityDatabase(env);
  const waf=routed.DB.prepare("SELECT * FROM zone_waf_rules WHERE enabled=?").bind(1);
  assert.equal(waf.snapshot().query,"SELECT * FROM security.zone_waf_rules WHERE enabled=$1");
  assert.equal(calls.length,0);
  routed.DB.prepare("SELECT * FROM admin_sessions WHERE token_hash=?");
  assert.equal(calls.length,1);
});

test("mixed D1 and Neon batches are rejected instead of pretending to be atomic",()=>{
  const d1={prepare(query){return {query,bind(){return this}}},batch(){return Promise.resolve([])},exec(){return Promise.resolve({})}};
  const routed=routeSecurityDatabase({DB:d1,SECURITY_DB:{connectionString:"postgres://unit-test-only"}});
  const neon=routed.DB.prepare("UPDATE zone_waf_config SET enabled=?").bind(1);
  const auth=routed.DB.prepare("DELETE FROM admin_sessions WHERE expires_at<?").bind(0);
  assert.throws(()=>routed.DB.batch([neon,auth]),/cross_database_batch_not_supported/);
});

test("Postgres.js keeps prepared statements enabled for Hyperdrive transaction pooling",async()=>{
  const {readFile}=await import("node:fs/promises");
  const source=await readFile(new URL("../neon-security-db.js",import.meta.url),"utf8");
  assert.match(source,/postgres\(connectionString,\{max:5,idle_timeout:20,connect_timeout:10\}\)/);
  assert.doesNotMatch(source,/prepare\s*:\s*false/);
});

test("Neon allowlisted tables are schema-qualified for the app role",()=>{
  const calls=[];
  const d1={prepare(query){calls.push(query);return {query,bind(){return this}}},batch(){return Promise.resolve([])},exec(){return Promise.resolve({})}};
  const routed=routeSecurityDatabase({DB:d1,SECURITY_DB:{connectionString:"postgres://unit-test-only"}});
  const statement=routed.DB.prepare("SELECT * FROM zone_waf_rules WHERE enabled=?").bind(1);
  assert.equal(statement.snapshot().query,"SELECT * FROM security.zone_waf_rules WHERE enabled=$1");
  assert.equal(calls.length,0);
  routed.DB.prepare("SELECT * FROM admin_sessions WHERE token_hash=?");
  assert.equal(calls.length,1);
});
