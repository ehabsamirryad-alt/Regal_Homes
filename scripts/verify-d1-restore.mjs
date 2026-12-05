const account = process.env.CF_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const productionId = process.env.PRODUCTION_D1_ID;
const restoredId = process.env.RESTORE_D1_ID;
if (![account, token, productionId, restoredId].every(Boolean)) throw new Error("Missing D1 verification environment.");
async function query(db, sql) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${db}/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ sql })
  });
  const body = await response.json();
  if (!response.ok || !body.success) throw new Error(`D1 verification query failed (HTTP ${response.status}).`);
  return body.result?.[0]?.results ?? [];
}
async function snapshot(db) {
  const integrity = await query(db, "PRAGMA quick_check");
  if (integrity.length !== 1 || Object.values(integrity[0])[0] !== "ok") throw new Error("D1 quick_check failed.");
  const fk = await query(db, "PRAGMA foreign_key_check");
  if (fk.length !== 0) throw new Error("D1 foreign_key_check returned violations.");
  const tables = await query(db, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name");
  const names = tables.map(x => x.name);
  const required = ["listings", "listing_translations", "admin_config", "admin_sessions", "security_events"];
  for (const name of required) if (!names.includes(name)) throw new Error(`Required table missing: ${name}`);
  const counts = {};
  for (const name of ["listings", "listing_translations", "admin_config"]) {
    const rows = await query(db, `SELECT COUNT(*) AS n FROM "${name}"`);
    counts[name] = Number(rows[0]?.n ?? -1);
  }
  return { names, counts };
}
const [production, restored] = await Promise.all([snapshot(productionId), snapshot(restoredId)]);
if (JSON.stringify(production.names) !== JSON.stringify(restored.names)) throw new Error("Restored schema table list does not match production.");
for (const key of Object.keys(production.counts)) {
  if (production.counts[key] !== restored.counts[key]) throw new Error(`Restored row count mismatch for ${key}.`);
}
if (production.counts.listings < 1) throw new Error("Expected production listings were not found.");
console.log(JSON.stringify({
  result: "PASS",
  schema_tables: restored.names.length,
  compared_counts: production.counts,
  production_integrity: "ok",
  restored_integrity: "ok",
  foreign_key_violations: 0,
  sensitive_values: "not printed"
}, null, 2));
