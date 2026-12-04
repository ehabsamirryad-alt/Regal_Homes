# REGAL HOMES

Private source repository and code backup for the Cloudflare Worker at https://www.regalhomes.workers.dev/.

## Backup contents
- `index.html`: public homepage source.
- `worker.js`: Worker application source.
- `admin-template.html`: sanitized static visual reference only; not the live admin implementation.
- `database/schema.sql`: D1 schema only, not production records, visitor logs, admin password hashes, sessions, or other live data.
- `wrangler.toml`: deployment configuration and resource identifiers.
- `tests/`: staged security checks and static source guardrails.
- `.github/workflows/deploy.yml`: push-to-deploy workflow.
- `.github/workflows/security-audit.yml`: scheduled and manually selectable security checks.

## Automatic deployment
Add a GitHub Actions repository secret named `CLOUDFLARE_API_TOKEN` with a Cloudflare API token limited to required Workers deployment permissions. Never paste the token into source files or chat. Until the secret exists and a workflow run succeeds, automatic deployment is not verified.
Homepage edits belong in `index.html`; the deploy workflow syncs it into `worker.js`. Production admin code lives inside `worker.js`. Editing `admin-template.html` does not change the live admin page.

## Database backup limitation
This repository contains the D1 schema, not a full export of production data. Property records and security logs require a separate encrypted backup/export process stored outside Git history. Do not commit database exports, personal data, password hashes, session tokens, or security logs.

## Security test levels
Run from the repository root:
- `node tests/security-smoke.mjs` — all five levels.
- `SECURITY_LEVEL=1 node tests/security-smoke.mjs` — basic availability and headers.
- `SECURITY_LEVEL=2 node tests/security-smoke.mjs` — anonymous admin read protection.
- `SECURITY_LEVEL=3 node tests/security-smoke.mjs` — safe SQLi/XSS-shaped input and pagination.
- `SECURITY_LEVEL=4 node tests/security-smoke.mjs` — origin, content-type, payload-size, and anonymous write protection.
- `SECURITY_LEVEL=5 node tests/security-smoke.mjs` — advanced non-destructive checks.
- `node tests/security-static.mjs` — static source guardrails.

Production tests may add security-event log entries, but do not submit valid admin credentials, create/update/delete properties, brute-force passwords, or run destructive payloads. A passing run is evidence only for checks executed, not a percentage guarantee or full penetration test. The scheduled workflow runs levels 1–3; manually dispatch level 5 for the full safe suite.

## Secrets
Keep `RESEND_API_KEY` as a Cloudflare Worker secret. Keep `CLOUDFLARE_API_TOKEN` only in GitHub Actions repository secrets. Restrict repository collaborators and enable GitHub account 2FA/passkeys.
