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
