# REGAL HOMES

Source backup for the live Cloudflare Worker at https://www.regalhomes.workers.dev/.

## Contents
- `index.html`: latest public homepage HTML extracted from the deployed Worker.
- `worker.js`: deployed Worker module source. No secret values, passwords, session tokens, or database rows are included.
- `admin-template.html`: static UI-only starter template. Login/setup forms and admin API JavaScript have been removed; it is not a live admin panel.
- `database/schema.sql`: D1 schema only. It contains no property records, visitor logs, password hashes, sessions, or other database contents.
- `wrangler.toml`: deployment configuration with D1, Workers AI, and the existing one-minute cron trigger.
- `scripts/sync-homepage.mjs`: copies `index.html` into the Worker `PAGE` constant.
- `.github/workflows/deploy.yml`: push-to-deploy workflow.

## Important security notes
This repository is currently **public**. Do not commit API keys, Cloudflare tokens, passwords, password hashes, session tokens, visitor/IP logs, or production database exports.
The live `RESEND_API_KEY` is a Cloudflare Worker secret and is intentionally not stored here.
The D1 database is backed up here as schema only, not as customer/property data.

## Automatic homepage deployment
Add a GitHub Actions repository secret named `CLOUDFLARE_API_TOKEN` with a Cloudflare API token scoped to Workers deployment. After that, a push to `main` that changes `index.html` automatically syncs the homepage into `worker.js`, commits the generated Worker source back to GitHub, and deploys it to Cloudflare. The generated sync commit does not trigger a second deployment.
The workflow safely skips deployment while the secret is absent. The Cloudflare account ID and D1 database ID in `wrangler.toml` are identifiers, not secrets.

## Admin page baseline
`admin-template.html` is intentionally static and sanitized: no password field, setup flow, admin API calls, or authentication logic. It is a safe visual starting point only. The real production admin page remains inside `worker.js`; changes to its production code pushed to `main` are deployed by the same workflow. Changes to the static template do not alter the live admin page.

## Database restore
`database/schema.sql` recreates the schema only. It does not restore data. Keep production D1 exports encrypted and outside this public repository.
