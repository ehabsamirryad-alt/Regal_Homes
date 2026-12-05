import { createHash } from "node:crypto";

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
  if (!response.ok || !body.success) {
    throw new Error(`D1 verification query failed (HTTP ${response.status}): ${JSON.stringify(body.errors ?? body.messages ?? "unknown D1 API error")}`);
  }
  return body.result?.[0]?.results ?? [];
}

async function snapshot(db) {
  const integrity = await query(db, "PRAGMA quick_check");
  if (integrity.length !== 1 || String(Object.values(integrity[0])[0]).toLowerCase() !== "ok") {
    throw new Error("D1 quick_check failed.");
  }

  const fk = await query(db, "PRAGMA foreign_key_check");
  if (fk.length !== 0) throw new Error("D1 foreign_key_check returned violations.");

  // Exclude SQLite and Cloudflare-managed internal tables; compare application schema metadata.
  const objects = await query(db,
    "SELECT type,name,tbl_name FROM sqlite_master " +
    "WHERE type IN ('table','index','trigger','view') " +
    "AND substr(name,1,7) <> 'sqlite_' AND substr(name,1,4) <> '_cf_' " +
    "ORDER BY type,name"
  );
  const tables = objects.filter(x => x.type === "table").map(x => x.name).sort();
  const required = ["listings", "listing_translations", "admin_config", "admin_sessions", "security_events"];
  for (const name of required) if (!tables.includes(name)) throw new Error(`Required table missing: ${name}`);

  // Compare column definitions without relying on SQLite's formatting of CREATE statements.
  const columns = [];
  for (const name of tables) {
    const identifier = name.replaceAll('"', '""');
    const rows = await query(db, `PRAGMA table_info("${identifier}")`);
    columns.push([name, rows.map(x => [x.cid, x.name, x.type, x.notnull, x.dflt_value, x.pk])]);
  }

  // Count every application table, not just a sample.
  const counts = [];
  for (const name of tables) {
    const identifier = name.replaceAll('"', '""');
    const rows = await query(db, `SELECT COUNT(*) AS n FROM "${identifier}"`);
    if (rows.length !== 1 || !Number.isFinite(Number(rows[0].n))) {
      throw new Error(`Could not verify row count for application table: ${name}`);
    }
    counts.push([name, Number(rows[0].n)]);
  }

  // Compare a deterministic fingerprint of all published listing fields without printing property data.
  const listingRows = await query(db,
    "SELECT id,title,deal_type,property_type,location,created_at,updated_at FROM listings ORDER BY id"
  );
  const listingFingerprint = createHash("sha256").update(JSON.stringify(listingRows)).digest("hex");

  return { objects, columns, counts, listingFingerprint };
}

const [production, restored] = await Promise.all([snapshot(productionId), snapshot(restoredId)]);
const diff = {
  missing_objects: production.objects.filter(p => !restored.objects.some(r => r.type === p.type && r.name === p.name && r.tbl_name === p.tbl_name)).map(x => `${x.type}:${x.name}`),
  extra_objects: restored.objects.filter(r => !production.objects.some(p => p.type === r.type && p.name === r.name && p.tbl_name === r.tbl_name)).map(x => `${x.type}:${x.name}`),
  changed_columns: production.columns.filter(([name, cols]) => JSON.stringify(cols) !== JSON.stringify(restored.columns.find(x => x[0] === name)?.[1])).map(x => x[0])
};
if (diff.missing_objects.length || diff.extra_objects.length || diff.changed_columns.length) {
  throw new Error(`Restored schema metadata mismatch: ${JSON.stringify(diff)}`);
}
if (JSON.stringify(production.counts) !== JSON.stringify(restored.counts)) {
  throw new Error("Restored application table row counts do not match production.");
}
if (production.listingFingerprint !== restored.listingFingerprint) {
  throw new Error("Published listing content fingerprint does not match production.");
}
const listingCount = production.counts.find(([name]) => name === "listings")?.[1] ?? 0;
if (listingCount < 1) throw new Error("Expected production listings were not found.");

console.log(JSON.stringify({
  result: "PASS",
  application_schema_objects: restored.objects.length,
  application_tables: restored.counts.length,
  compared_table_row_counts: restored.counts.length,
  listings: listingCount,
  listing_content_fingerprint: "matched (SHA-256; value withheld)",
  production_integrity: "ok",
  restored_integrity: "ok",
  foreign_key_violations: 0,
  sensitive_values: "not printed"
}, null, 2));
