import { neonQuery, neonBatch } from "./neon-db.mjs";

export const NEON_SECURITY_TABLES = Object.freeze([
  "security_events","security_ai_reports","app_api_rate_limits","sentinel_admin_change_log","sentinel_backup_status","sentinel_daily_reports",
  "sentinel_firewall_blocks","sentinel_learning_events","sentinel_recommendation_log","sentinel_retention_archive",
  "waf_intel_audit_control","waf_intel_cve_assessments","waf_intel_indicators","waf_intel_schedule_runs",
  "waf_intel_sources","waf_intel_sync_state","waf_learning_feedback","waf_rule_candidates","waf_rule_revisions",
  "waf_site_asset_inventory","waf_update_runs","zone_waf_config","zone_waf_events",
  "zone_waf_rate_limits","zone_waf_rules"
]);

function referencesTable(sql, table) {
  const pattern = new RegExp(
    "\\b(?:DELETE\\s+FROM|FROM|JOIN|INTO|UPDATE)\\s+\"?" + table + "\"?(?=\\b|\\s|\\(|$)",
    "i"
  );
  return pattern.test(sql);
}

export function isNeonSecuritySql(sql) {
  return typeof sql === "string" && NEON_SECURITY_TABLES.some(table => referencesTable(sql, table));
}

function qualifyTables(sql) {
  for (const table of NEON_SECURITY_TABLES) {
    const pattern = new RegExp(
      "\\b(DELETE\\s+FROM|FROM|JOIN|INTO|UPDATE)\\s+\"?" + table + "\"?(?=\\b|\\s|\\(|$)",
      "gi"
    );
    sql = sql.replace(pattern, (_match, keyword) => keyword + " security." + table);
  }
  return sql;
}

function replaceQuestionMarks(sql) {
  let output = "", quote = "", lineComment = false, blockComment = false, count = 0;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i], next = sql[i + 1];
    if (lineComment) { output += ch; if (ch === "\n") lineComment = false; continue; }
    if (blockComment) {
      output += ch;
      if (ch === "*" && next === "/") { output += next; i++; blockComment = false; }
      continue;
    }
    if (quote) {
      output += ch;
      if (ch === quote) {
        if (next === quote) { output += next; i++; }
        else quote = "";
      }
      continue;
    }
    if (ch === "-" && next === "-") { output += ch + next; i++; lineComment = true; continue; }
    if (ch === "/" && next === "*") { output += ch + next; i++; blockComment = true; continue; }
    if (ch === "'" || ch === '"') { quote = ch; output += ch; continue; }
    if (ch === "?") { output += "$" + (++count); continue; }
    output += ch;
  }
  return { sql: output, placeholderCount: count };
}

export function rewriteNeonSecuritySql(source) {
  if (!isNeonSecuritySql(source)) throw new Error("sql_does_not_reference_neon_security_table");
  let sql = source.trim().replace(/;$/, "");
  let ignoreConflict = false;
  if (/\bINSERT\s+OR\s+REPLACE\s+INTO\b/i.test(sql)) {
    throw new Error("sqlite_insert_or_replace_is_not_supported_for_neon_security_tables");
  }
  sql = sql.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i, () => {
    ignoreConflict = true;
    return "INSERT INTO";
  });
  sql = sql.replace(/\bGROUP_CONCAT\s*\(\s*DISTINCT\s+([A-Za-z_][A-Za-z0-9_.]*)\s*\)/gi,
    "STRING_AGG(DISTINCT CAST($1 AS TEXT), ',')");
  sql = sql.replace(/\bGROUP_CONCAT\s*\(\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\)/gi,
    "STRING_AGG(CAST($1 AS TEXT), ',')");
  sql = sql.replace(/\bMAX\s*\(\s*waf_intel_indicators\.confidence\s*,\s*excluded\.confidence\s*\)/gi,
    "GREATEST(waf_intel_indicators.confidence, EXCLUDED.confidence)");
  sql = qualifyTables(sql);
  const converted = replaceQuestionMarks(sql);
  if (ignoreConflict) {
    if (/\bON\s+CONFLICT\b/i.test(converted.sql)) {
      throw new Error("insert_or_ignore_with_existing_on_conflict_requires_manual_review");
    }
    converted.sql += " ON CONFLICT DO NOTHING";
  }
  return converted;
}

function withReturning(sql) {
  const statement = sql.trim().replace(/;$/, "");
  if (/^(?:INSERT|UPDATE|DELETE)\b/i.test(statement) && !/\bRETURNING\b/i.test(statement)) {
    return statement + " RETURNING 1 AS __changed";
  }
  return statement;
}

function makeNeonStatement(env, sql) {
  return {
    __neon: true, sql, params: [],
    bind(...params) { this.params = params; return this; },
    async all() {
      const rows = await neonQuery(env, rewriteNeonSecuritySql(this.sql).sql, this.params);
      return { success: true, results: rows };
    },
    async first(column) {
      const rows = await neonQuery(env, rewriteNeonSecuritySql(this.sql).sql, this.params);
      const row = rows[0] || null;
      return column && row ? row[column] : row;
    },
    async run() {
      const rows = await neonQuery(env, withReturning(rewriteNeonSecuritySql(this.sql).sql), this.params);
      return { success: true, results: rows, meta: { changes: rows.length } };
    },
    async raw() {
      const rows = await neonQuery(env, rewriteNeonSecuritySql(this.sql).sql, this.params);
      return rows.map(row => Object.values(row));
    }
  };
}

export function createNeonD1Adapter(env) {
  if (!env?.DB || !env?.SECURITY_DB) throw new Error("neon_security_adapter_requires_d1_and_hyperdrive");
  return {
    prepare(sql) {
      return isNeonSecuritySql(sql) ? makeNeonStatement(env, sql) : env.DB.prepare(sql);
    },
    async batch(statements) {
      const neonCount = statements.filter(statement => statement?.__neon === true).length;
      if (neonCount === 0) return env.DB.batch(statements);
      if (neonCount !== statements.length) {
        throw new Error("mixed_d1_neon_batch_unsupported_split_the_batch_by_database");
      }
      const batch = statements.map(statement => ({
        sql: withReturning(rewriteNeonSecuritySql(statement.sql).sql),
        params: statement.params || []
      }));
      const results = await neonBatch(env, batch);
      return results.map(rows => ({ success: true, results: rows, meta: { changes: rows.length } }));
    }
  };
}

export function apiRateLimitTableForKey(key) {
  return /^(?:login|mfa-|admin-login|password-|auth-|session-|setup:)/i.test(String(key || "")) ? "api_rate_limits" : "app_api_rate_limits";
}

export function withNeonSecurityDb(env) {
  return { ...env, D1_DB: env.D1_DB || env.DB, DB: createNeonD1Adapter(env) };
}
