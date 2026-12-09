import { Client } from "pg";

export const AUTH_TABLES = Object.freeze([
  "admin_config",
  "admin_login_attempts",
  "admin_mfa_config",
  "admin_mfa_challenges",
  "admin_mfa_enrollments",
  "admin_mfa_recovery_codes",
  "admin_sessions",
  "admin_settings",
  "api_rate_limits",
  "trusted_devices",
]);

const PG_STATEMENT = Symbol("regal-auth-postgres-statement");
const AUTH_TABLE_PATTERN = new RegExp("\\b(?:" + AUTH_TABLES.join("|") + ")\\b", "i");

export function isAuthSql(sql) {
  return AUTH_TABLE_PATTERN.test(String(sql || ""));
}

function replacePlaceholders(sql) {
  let out = "";
  let index = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (lineComment) {
      out += ch;
      if (ch === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      out += ch;
      if (ch === "*" && next === "/") {
        out += next;
        i += 1;
        blockComment = false;
      }
      continue;
    }
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (next === quote) {
          out += next;
          i += 1;
        } else quote = null;
      } else if (ch === "\\" && next) {
        out += next;
        i += 1;
      }
      continue;
    }
    if (ch === "-" && next === "-") {
      out += ch + next;
      i += 1;
      lineComment = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      out += ch + next;
      i += 1;
      blockComment = true;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "?") {
      index += 1;
      out += "$" + index;
      continue;
    }
    out += ch;
  }
  return out;
}

export function translateD1Sql(input) {
  let sql = String(input || "").trim();
  const prefix = /^INSERT\s+OR\s+(IGNORE|REPLACE)\s+INTO\s+([a-z_][a-z0-9_]*)/i.exec(sql);
  if (prefix?.[1].toUpperCase() === "IGNORE") {
    sql = sql.replace(/^INSERT\s+OR\s+IGNORE\s+INTO/i, "INSERT INTO") + " ON CONFLICT DO NOTHING";
  } else if (prefix?.[1].toUpperCase() === "REPLACE") {
    const table = prefix[2].toLowerCase();
    const conflict = {
      admin_login_attempts: "ON CONFLICT (ip) DO UPDATE SET attempts=EXCLUDED.attempts, window_start=EXCLUDED.window_start, blocked_until=EXCLUDED.blocked_until",
      admin_settings: "ON CONFLICT (setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value",
    }[table];
    if (!conflict) throw new Error("unsupported_auth_replace:" + table);
    sql = sql.replace(/^INSERT\s+OR\s+REPLACE\s+INTO/i, "INSERT INTO") + " " + conflict;
  }
  return replacePlaceholders(sql);
}

function resultShape(result) {
  return {
    success: true,
    results: result.rows || [],
    meta: {
      changes: Number(result.rowCount || 0),
      rows_written: Number(result.rowCount || 0),
      rows_read: 0,
    },
  };
}

async function withClient(hyperdrive, ClientImpl, operation) {
  if (!hyperdrive?.connectionString) throw new Error("auth_hyperdrive_binding_missing");
  const client = new ClientImpl({ connectionString: hyperdrive.connectionString });
  await client.connect();
  try {
    // The migrated tables live in the isolated Neon security schema, not public.
    await client.query("SET search_path TO security, public");
    return await operation(client);
  } finally {
    await client.end();
  }
}

function makeStatement(hyperdrive, sql, values, ClientImpl) {
  const statement = {
    bind(...nextValues) {
      return makeStatement(hyperdrive, sql, nextValues, ClientImpl);
    },
    async first(column) {
      const result = await withClient(hyperdrive, ClientImpl, client => client.query(sql, values));
      const row = result.rows?.[0] ?? null;
      return column ? (row ? row[column] ?? null : null) : row;
    },
    async all() {
      const result = await withClient(hyperdrive, ClientImpl, client => client.query(sql, values));
      return resultShape(result);
    },
    async run() {
      const result = await withClient(hyperdrive, ClientImpl, client => client.query(sql, values));
      return resultShape(result);
    },
  };
  Object.defineProperty(statement, PG_STATEMENT, { value: true });
  Object.defineProperty(statement, "pgSql", { value: sql });
  Object.defineProperty(statement, "pgValues", { value: values });
  return statement;
}

export function createHybridDatabase(d1, hyperdrive, options = {}) {
  const ClientImpl = options.ClientImpl || Client;
  return {
    prepare(sql) {
      if (hyperdrive && isAuthSql(sql)) {
        return makeStatement(hyperdrive, translateD1Sql(sql), [], ClientImpl);
      }
      return d1.prepare(sql);
    },
    async batch(statements) {
      const list = Array.isArray(statements) ? statements : [];
      const pgFlags = list.map(statement => Boolean(statement?.[PG_STATEMENT]));
      if (pgFlags.some(Boolean) && !pgFlags.every(Boolean)) {
        throw new Error("mixed_d1_postgres_batch_not_supported");
      }
      if (!pgFlags.length || !pgFlags.every(Boolean)) return d1.batch(statements);
      return withClient(hyperdrive, ClientImpl, async client => {
        const results = [];
        await client.query("BEGIN");
        try {
          for (const statement of list) {
            const result = await client.query(statement.pgSql, statement.pgValues);
            results.push(resultShape(result));
          }
          await client.query("COMMIT");
          return results;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      });
    },
    exec(...args) {
      if (typeof d1.exec !== "function") throw new Error("d1_exec_unavailable");
      return d1.exec(...args);
    },
  };
}

export function withHybridAuthDb(env, options = {}) {
  if (!env?.DB || !env?.AUTH_DB) return env;
  const db = createHybridDatabase(env.DB, env.AUTH_DB, options);
  return new Proxy(env, {
    get(target, property, receiver) {
      if (property === "DB") return db;
      return Reflect.get(target, property, receiver);
    },
  });
}
