import test from "node:test";
import assert from "node:assert/strict";
import { apiRateLimitTableForKey, isNeonSecuritySql, rewriteNeonSecuritySql } from "../neon-d1-adapter.mjs";

test("routes only WAF, Sentinel and security-event tables to Neon", () => {
  assert.equal(isNeonSecuritySql("SELECT * FROM security_events WHERE id=?"), true);
  assert.equal(isNeonSecuritySql("SELECT * FROM app_api_rate_limits WHERE bucket_key=?"), true);
  assert.equal(isNeonSecuritySql("INSERT INTO sentinel_daily_reports(id) VALUES(?)"), true);
  assert.equal(isNeonSecuritySql("SELECT * FROM admin_sessions WHERE id=?"), false);
  assert.equal(isNeonSecuritySql("SELECT * FROM api_rate_limits WHERE bucket_key=?"), false);
  assert.equal(isNeonSecuritySql("SELECT * FROM listings WHERE id=?"), false);
});

test("qualifies target tables and converts positional parameters", () => {
  const result = rewriteNeonSecuritySql("SELECT id FROM security_events WHERE event_type=? AND detail='literal ?' AND route=?");
  assert.equal(result.sql, "SELECT id FROM security.security_events WHERE event_type=$1 AND detail='literal ?' AND route=$2");
  assert.equal(result.placeholderCount, 2);
});

test("translates SQLite GROUP_CONCAT and scalar MAX to PostgreSQL", () => {
  const result = rewriteNeonSecuritySql("SELECT GROUP_CONCAT(indicator_id), GROUP_CONCAT(DISTINCT source_id), MAX(waf_intel_indicators.confidence,excluded.confidence) FROM waf_intel_indicators");
  assert.ok(result.sql.includes("STRING_AGG(CAST(indicator_id AS TEXT), ',')"));
  assert.ok(result.sql.includes("STRING_AGG(DISTINCT CAST(source_id AS TEXT), ',')"));
  assert.match(result.sql, /GREATEST\(waf_intel_indicators\.confidence, EXCLUDED\.confidence\)/);
  assert.match(result.sql, /FROM security\.waf_intel_indicators/);
});

test("translates INSERT OR IGNORE and refuses unsupported REPLACE", () => {
  const result = rewriteNeonSecuritySql("INSERT OR IGNORE INTO sentinel_learning_events(id,kind) VALUES(?,?)");
  assert.equal(result.sql, "INSERT INTO security.sentinel_learning_events(id,kind) VALUES($1,$2) ON CONFLICT DO NOTHING");
  assert.throws(() => rewriteNeonSecuritySql("INSERT OR REPLACE INTO security_events(event_type) VALUES(?)"), /insert_or_replace/);
});

test("keeps auth-owned rate limits on D1 and routes application buckets to Neon", () => {
  assert.equal(apiRateLimitTableForKey("login:203.0.113.1"), "api_rate_limits");
  assert.equal(apiRateLimitTableForKey("mfa-verify:203.0.113.1"), "api_rate_limits");
  assert.equal(apiRateLimitTableForKey("public-listings:203.0.113.1"), "app_api_rate_limits");
  assert.equal(apiRateLimitTableForKey("sentinel-reports-list:admin"), "app_api_rate_limits");
});

test("keeps auth-owned and listing-owned tables on D1", () => {
  assert.equal(isNeonSecuritySql("UPDATE admin_mfa_config SET enabled=? WHERE id=1"), false);
  assert.equal(isNeonSecuritySql("DELETE FROM listing_translations WHERE listing_id=?"), false);
  assert.equal(isNeonSecuritySql("UPDATE zone_waf_rules SET enabled=? WHERE rule_id=?"), true);
  assert.equal(isNeonSecuritySql("INSERT INTO waf_rule_revisions(revision_id,rule_id,new_config,change_reason,created_at) VALUES(?,?,?,?,?)"), true);
});
