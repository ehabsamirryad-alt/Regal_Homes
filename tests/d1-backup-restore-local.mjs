import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile, access, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = process.cwd();
const sourceName = "regal-homes-security-lab";
const restoreName = "regal-homes-restore-lab";
const sourceConfig = "wrangler.security-lab.toml";
const restoreConfig = join(root, "wrangler.restore-lab.tmp.toml");
const temp = await mkdtemp("/dev/shm/regal-l10-restore-");
const plain = join(temp, "source.sql");
const encrypted = join(temp, "source.sql.enc");
const roundtrip = join(temp, "roundtrip.sql");
const tampered = join(temp, "tampered.sql.enc");
const rejected = join(temp, "must-not-exist.sql");
const key = randomBytes(32).toString("hex");
const env = { ...process.env, D1_BACKUP_ENCRYPTION_KEY: key };
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    cwd: root,
    env: options.env || env,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 32 * 1024 * 1024
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error([command, ...args].join(" ") + " failed (" + result.status + "): " + String(result.stderr || result.stdout).slice(-5000));
  }
  return result.stdout || "";
};
const wrangler = args => run("npx", ["--yes", "wrangler@4.171.0", ...args]);
const parseD1 = output => {
  const start = output.lastIndexOf("\n[");
  const raw = start >= 0 ? output.slice(start + 1).trim() : output.trim();
  const parsed = JSON.parse(raw);
  assert.ok(Array.isArray(parsed) && parsed[0]?.success, "Wrangler D1 query did not report success");
  return parsed[0].results || [];
};
const query = (name, config, sql) => parseD1(wrangler(["d1", "execute", name, "--local", "--command=" + sql, "--config=" + config]));
const count = (name, config, table) => {
  const rows = query(name, config, "SELECT COUNT(*) AS n FROM \"" + table + "\"");
  return Number(rows[0]?.n ?? -1);
};
try {
  // Seed one harmless synthetic listing so the restore test proves non-empty business data survives.
  wrangler(["d1", "execute", sourceName, "--local", "--command=INSERT OR REPLACE INTO listings(id,title,deal_type,property_type,location,created_at,updated_at) VALUES('d1-restore-fixture','Encrypted restore fixture','sale','apartment','Madinaty','2026-12-05','2026-12-05')", "--config=" + sourceConfig]);
  wrangler(["d1", "export", sourceName, "--local", "--output=" + plain, "--config=" + sourceConfig]);
  const source = await readFile(plain);
  assert.ok(source.length > 1000, "D1 export is unexpectedly small");
  run("node", ["scripts/d1-backup-crypto.mjs", "encrypt", plain, encrypted]);
  run("node", ["scripts/d1-backup-crypto.mjs", "decrypt", encrypted, roundtrip]);
  assert.deepEqual(await readFile(roundtrip), source, "authenticated encrypted round-trip changed backup bytes");

  const cipher = await readFile(encrypted);
  cipher[cipher.length - 1] ^= 1;
  await writeFile(tampered, cipher, { mode: 0o600 });
  const bad = spawnSync("node", ["scripts/d1-backup-crypto.mjs", "decrypt", tampered, rejected], {
    cwd: root, env, encoding: "utf8", timeout: 30000
  });
  assert.notEqual(bad.status, 0, "tampered ciphertext unexpectedly decrypted");
  await assert.rejects(access(rejected));

  await writeFile(restoreConfig, [
    'name = "regal-homes-restore-lab"',
    'main = "worker.js"',
    'compatibility_date = "2026-12-04"',
    'workers_dev = false',
    '[[d1_databases]]',
    'binding = "DB"',
    'database_name = "' + restoreName + '"',
    'database_id = "00000000-0000-0000-0000-000000000002"',
    ''
  ].join("\n"));
  wrangler(["d1", "execute", restoreName, "--local", "--file=" + roundtrip, "--config=" + restoreConfig]);

  const sourceTables = query(sourceName, sourceConfig, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").map(x => x.name);
  const restoredTables = query(restoreName, restoreConfig, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").map(x => x.name);
  assert.deepEqual(restoredTables, sourceTables, "restored table inventory differs from source");
  const required = ["listings", "listing_translations", "admin_users", "admin_user_credentials", "admin_sessions"];
  for (const table of required) {
    assert.ok(sourceTables.includes(table), "required source table missing: " + table);
    assert.equal(count(restoreName, restoreConfig, table), count(sourceName, sourceConfig, table), "restored row count differs: " + table);
  }
  const quick = query(restoreName, restoreConfig, "PRAGMA quick_check");
  assert.equal(Object.values(quick[0] || {})[0], "ok", "restored SQLite quick_check failed");
  assert.deepEqual(query(restoreName, restoreConfig, "PRAGMA foreign_key_check"), [], "restored database has foreign-key violations");
  assert.ok(count(restoreName, restoreConfig, "listings") > 0, "restore lost all listing data");

  console.log(JSON.stringify({
    suite: "local encrypted D1 backup and restore",
    result: "PASS",
    productionTouched: false,
    source: "disposable local D1",
    encryptedRoundTrip: "PASS",
    tamperAuthentication: "PASS",
    schemaInventory: restoredTables.length,
    comparedTables: required,
    quickCheck: "ok",
    foreignKeyViolations: 0
  }));
} finally {
  await rm(restoreConfig, { force: true });
  await rm(temp, { recursive: true, force: true });
}
