import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const root = ".github/workflows";
const files = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile() && /\.ya?ml$/i.test(entry.name)) files.push(path);
  }
}
await walk(root);
const failures = [];
let exportWorkflows = 0;

for (const path of files) {
  const source = await readFile(path, "utf8");
  if (/wrangler(?:@[^\s]+)?\s+d1\s+export/i.test(source)) {
    exportWorkflows++;
    if (path !== ".github/workflows/encrypted-d1-backup.yml") {
      failures.push(`${path}: production D1 export is only allowed in the encrypted backup workflow`);
    }
  }
  const uploadAt = source.indexOf("uses: actions/upload-artifact@");
  if (uploadAt >= 0) {
    const nextStep = source.indexOf("\n      - ", uploadAt + 1);
    const block = source.slice(uploadAt, nextStep < 0 ? source.length : nextStep);
    if (/path:[\s\S]{0,700}(?:\.sql(?!\.enc\b)|\.sqlite\b|\.db\b)/i.test(block)) {
      failures.push(`${path}: artifact upload appears to include a plaintext database or SQL dump`);
    }
  }
}

const backupPath = ".github/workflows/encrypted-d1-backup.yml";
const backup = await readFile(backupPath, "utf8");
const triggerBlock = backup.slice(backup.indexOf("on:"), backup.indexOf("permissions:"));
if (/^\s{2}(?:push|pull_request):/m.test(triggerBlock)) {
  failures.push("encrypted backup workflow must not run automatically on code pushes or pull requests");
}
for (const [condition, message] of [
  [/mktemp -d \/dev\/shm\//, "plaintext export must be created in RAM-backed /dev/shm"],
  [/--output="\$plain"/, "D1 export output must target the protected temporary plaintext file"],
  [/d1-backup-crypto\.mjs encrypt/, "backup must be encrypted with the repository AES-GCM helper"],
  [/d1-backup-crypto\.mjs decrypt/, "encrypted output must pass authenticated decryption verification"],
  [/cmp -s "\$plain" "\$roundtrip"/, "backup must pass byte-for-byte round-trip verification"],
  [/trap cleanup_plaintext EXIT HUP INT TERM/, "plaintext cleanup trap must be installed before export"],
  [/cleanup_plaintext/, "plaintext cleanup routine must be present"],
  [/\.sql\.enc/, "stored backup filename must use the encrypted extension"]
]) {
  if (!condition.test(backup)) failures.push(`encrypted backup workflow: ${message}`);
}
const restore = await readFile(".github/workflows/d1-restore-drill.yml", "utf8");
const autofix = await readFile(".github/workflows/security-autofix-proposals.yml", "utf8");
for (const [name, workflow] of [["encrypted backup", backup], ["restore drill", restore], ["safe autofix", autofix]]) {
  if (!workflow.includes("if: github.ref == 'refs/heads/main'")) {
    failures.push(`${name}: privileged workflow must be gated to refs/heads/main`);
  }
  if (!workflow.includes("ref: main")) {
    failures.push(`${name}: privileged workflow must check out the protected main branch explicitly`);
  }
}
if (!restore.includes("/dev/shm/regal-homes-d1.sql.enc") ||
    !restore.includes("decrypt /dev/shm/regal-homes-d1.sql.enc /dev/shm/regal-homes-restore.sql") ||
    !restore.includes("rm -f /dev/shm/regal-homes-restore.sql")) {
  failures.push("restore drill must use and clean up RAM-backed plaintext temporary storage");
}
const prChecks = await readFile(".github/workflows/security-pr-checks.yml", "utf8");
if (!prChecks.includes("gitleaks git . --redact") || !prChecks.includes("gitleaks/v8@v8.30.1")) {
  failures.push("PR security checks must scan full Git history with pinned, redacted Gitleaks output");
}
const deploy = await readFile(".github/workflows/deploy.yml", "utf8");
const wrangler = await readFile("wrangler.toml", "utf8");
if (!wrangler.includes('migrations_dir = "database/migrations"')) {
  failures.push("wrangler.toml: D1 migrations directory must be configured");
}
const migrationStep = deploy.indexOf("d1 migrations apply regal-homes-listings --remote");
const deployStep = deploy.indexOf("npx --yes wrangler@4 deploy");
if (migrationStep < 0 || deployStep < 0 || migrationStep > deployStep) {
  failures.push("production deployment must apply pending D1 migrations before deploying Worker code");
}
const migration = await readFile("database/migrations/20261205_aegis_rbac_sessions.sql", "utf8");
for (const required of ["CREATE TABLE admin_roles", "CREATE TABLE admin_role_permissions", "CREATE TABLE admin_users", "ALTER TABLE admin_sessions ADD COLUMN user_id", "ALTER TABLE admin_sessions ADD COLUMN metadata_ciphertext"]) {
  if (!migration.includes(required)) failures.push("AEGIS migration missing " + required);
}
if (/actions\/upload-artifact@/.test(backup)) {
  failures.push("encrypted backup workflow must never upload artifacts");
}
if (exportWorkflows !== 1) {
  failures.push(`expected exactly one production D1 export workflow; found ${exportWorkflows}`);
}

if (failures.length) {
  for (const failure of failures) console.error("FAIL", failure);
  process.exit(1);
}
console.log(`PASS workflow plaintext-export guard: ${files.length} workflow files inspected; one RAM-backed AES-256-GCM backup exporter; no plaintext database artifact paths`);
