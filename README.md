# REGAL HOMES

Private source repository and code backup for the Cloudflare Worker at https://www.regalhomes.workers.dev/.

## Backup contents
- `index.html`: public homepage source.
- `worker.js`: Worker application source, including the live admin implementation.
- `admin-template.html`: sanitized static visual reference only; not the live admin implementation.
- `database/schema.sql`: D1 schema only, not production records, visitor logs, admin password hashes, sessions, or other live data.
- `wrangler.toml`: deployment configuration, resource identifiers, and Worker observability settings.
- `tests/`: staged security checks and static source guardrails.
- `.github/workflows/deploy.yml`: push-to-deploy workflow.
- `.github/workflows/security-audit.yml`: five-level security workflow.

## Automatic deployment
Add a GitHub Actions repository secret named `CLOUDFLARE_API_TOKEN` with a Cloudflare API token limited to required Workers deployment permissions. Never paste the token into source files or chat. A direct production deployment has been made through the connected Cloudflare account. The GitHub deploy workflow currently blocks when the repository secret is missing; add `CLOUDFLARE_API_TOKEN` to enable future push-to-deploy.
Homepage edits belong in `index.html`; the sync workflow copies it into `worker.js`. Production admin code lives in `worker.js`. Editing `admin-template.html` does not change the live admin page.

## Database backup limitation
This repository contains the D1 schema, not a full export of production data. Property records and security logs require a separate encrypted backup/export process stored outside Git history. Do not commit database exports, personal data, password hashes, session tokens, or security logs.

## Security controls
The Worker uses per-response CSP script nonces, no inline HTML event handlers, strict session cookies, same-origin JSON mutation checks, request size limits, rate limiting, bound D1 parameters, and versioned PBKDF2 hashes. Legacy password hashes are upgraded after successful login. Public search input is limited to 100 characters and runtime failures are logged.

## Security test levels
Run from the repository root:
- `node tests/security-smoke.mjs` — all five levels.
- `SECURITY_LEVEL=1 node tests/security-smoke.mjs` — basic availability and headers.
- `SECURITY_LEVEL=2 node tests/security-smoke.mjs` — anonymous admin read protection.
- `SECURITY_LEVEL=3 node tests/security-smoke.mjs` — SQLi/XSS-shaped input, pagination, and search boundaries.
- `SECURITY_LEVEL=4 node tests/security-smoke.mjs` — origin, content-type, payload-size, and anonymous write protection.
- `SECURITY_LEVEL=5 node tests/security-smoke.mjs` — advanced non-destructive checks.
- `node tests/security-static.mjs` — static source guardrails.

The scheduled and push-triggered workflow runs all five levels. Tests do not submit valid admin credentials, create/update/delete properties, brute-force passwords, or run destructive payloads. They are not a full penetration test and do not produce a defensible percentage score.

## Latest security verification
As of 2026-12-04, static guardrails passed 20/20 and the level-5 production smoke suite passed 24/24 after deployment. The long-search SQLite `LIKE` pattern failure was fixed by switching to bound literal substring matching and limiting search to 100 characters. Inline CSS remains permitted; script execution uses per-response CSP nonces.

## Encrypted off-platform D1 backups

The workflow `.github/workflows/encrypted-d1-backup.yml` exports production D1 daily and on manual dispatch, encrypts the SQL dump with AES-256-GCM, verifies an authenticated decrypt/byte-for-byte round trip, and commits ciphertext only to the private `d1-backups` branch. It retains the 30 newest snapshots in the branch tree. The encryption key is never stored in Git.

Required GitHub Actions secrets:
- `CLOUDFLARE_API_TOKEN`: existing token with D1 export/read permissions.
- `D1_BACKUP_ENCRYPTION_KEY`: 64 hexadecimal characters (32 random bytes). Generate locally with `openssl rand -hex 32`; add it under Settings → Secrets and variables → Actions → New repository secret. Never paste it into chat, source files, issues, or commit history. Keep a separate offline copy in a password manager; losing this key makes encrypted backups unrecoverable.

After adding the key, run the **Encrypted durable D1 backup** workflow manually once and verify that a new `.sql.enc` file appears on `d1-backups`. The daily schedule then maintains backups automatically.

## Isolated restore drill

The manual **D1 encrypted backup restore drill (isolated database)** workflow fetches the latest encrypted snapshot, authenticates/decrypts it on an ephemeral GitHub runner, creates a uniquely named temporary D1 database, imports the snapshot, and compares schema/table presence, core row counts, `PRAGMA quick_check`, and `PRAGMA foreign_key_check` against production. It deletes the temporary database on exit and never writes to the production database. Run it after the first successful encrypted backup and periodically thereafter.

## Main branch protection

The repository is private. GitHub's current plan/API response does not permit repository rulesets for this private repository, and the connected GitHub integration cannot administer branch protection. Do not claim `main` is technically protected until GitHub confirms a ruleset/branch protection rule. Until an eligible plan/admin setting is available, use pull requests and successful Actions checks as an operating procedure; this is not equivalent to enforced branch protection.
