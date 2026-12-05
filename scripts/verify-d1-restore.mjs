const account = process.env.CF_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const productionId = process.env.PRODUCTION_D1_ID;
const restoredId = process.env.RESTORE_D1_ID;
if (![account, token, productionId, restoredId].every(Boolean)) throw new Error("Missing D1 verification environment.");
if (restoredId === productionId) throw new Error("Refusing to verify against the production database as the restore target.");

async function query(db, sql) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${db}/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ sql })
  });
  const body = await response.json();
  if (!response.ok || !body.success) throw new Error(`D1 verification query failed (HTTP ${response.status}): ${JSON.stringify(body.errors ?? body.messages ?? "unknown D1 API error")}`);
  return body.result?.[0]?.results ?? [];
}

async function snapshot(db) {
  const integrity = await query(db, "PRAGMA quick_check");
  if (integrity.length !== 1 || String(Object.values(integrity[0])[0]).toLowerCase() !== "ok") {
    throw new Error("D1 quick_check failed.");
  }

  const fk = await query(db, "PRAGMA foreign_key_check");
  if (fk.length !== 0) throw new Error("D1 foreign_key_check returned violations.");

  // Exclude SQLite and Cloudflare-managed internal tables; compare application schema objects.
  const objects = await query(db,
    "SELECT type,name,tbl_name,sql FROM sqlite_master " +
    "WHERE type IN ('table','index','trigger','view') " +
    "AND substr(name,1,7) <> 'sqlite_' AND substr(name,1,4) <> '_cf_' " +
    "ORDER BY type,name"
  );
  const names = objects.filter(x => x.type === "table").map(x => x.name).sort();
  const required = ["listings", "listing_translations", "admin_config", "admin_sessions", "security_events"];
  for (const name of required) if (!names.includes(name)) throw new Error(`Required table missing: ${name}`);

  // Count every application table, not just a small sample.
  const normalizedCounts = [];
  for (const name of names) {
    const identifier = name.replaceAll('"', '""');
    const rows = await query(db, `SELECT COUNT(*) AS n FROM "${identifier}"`);
    if (rows.length !== 1 || !Number.isFinite(Number(rows[0].n))) {
      throw new Error(`Could not verify row count for application table: ${name}`);
    }
    normalizedCounts.push([name, Number(rows[0].n)]);
  }
  normalizedCounts.sort((a, b) => a[0].localeCompare(b[0]));

  return { objects, counts: normalizedCounts };
}

const [production, restored] = await Promise.all([snapshot(productionId), snapshot(restoredId)]);
if (JSON.stringify(production.objects) !== JSON.stringify(restored.objects)) {
  throw new Error("Restored application schema (tables, indexes, triggers, or views) does not match production.");
}
if (JSON.stringify(production.counts) !== JSON.stringify(restored.counts)) {
  throw new Error("Restored application table row counts do not match production.");
}
const listingCount = production.counts.find(([name]) => name === "listings")?.[1] ?? 0;
if (listingCount < 1) throw new Error("Expected production listings were not found.");

console.log(JSON.stringify({
  result: "PASS",
  application_schema_objects: restored.objects.length,
  application_tables: restored.counts.length,
  compared_row_counts: restored.counts.length,
  listings: listingCount,
  production_integrity: "ok",
  restored_integrity: "ok",
  foreign_key_violations: 0,
  sensitive_values: "not printed"
}, null, 2));
