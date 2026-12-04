# REGAL HOMES

Source backup for the live Cloudflare Worker at https://www.regalhomes.workers.dev/.

## Contents
- `index.html`: latest public homepage HTML extracted from the deployed Worker.
- `worker.js`: deployed Worker module source. No secret values, passwords, session tokens, or database rows are included.
- `admin-template.html`: static UI-only starter template. Login/setup forms and admin API JavaScript have been removed; it is not a live admin panel.
- `database/schema.sql`: D1 schema only. It contains no property records, visitor logs, password hashes, sessions, or other database contents.
- `wrangler.toml`: deployment configuration with D1, Workers AI, and the existing one-minute cron trigger.
- `.github/workflows/deploy.yml`: optional push-to-deploy workflow.

## Important security notes
This repository is currently **public**. Do not commit API keys, Cloudflare tokens, passwords, password hashes, session tokens, visitor/IP logs, or production database exports.
The live `RESEND_API_KEY` is a Cloudflare Worker secret and is intentionally not stored here.
The D1 database is backed up here as schema only, not as customer/property data.

## Automatic deployment
Add a GitHub Actions repository secret named `CLOUDFLARE_API_TOKEN` with a Cloudflare API token scoped to the required Workers deployment permissions. Then pushes to `main` that change `worker.js` or `wrangler.toml` will deploy automatically. The workflow safely skips deployment while the secret is absent.
The Cloudflare account ID is configured in `wrangler.toml`; it is an identifier, not a secret.

## Editing workflow
Make homepage edits in `index.html`, then sync the updated HTML into the `PAGE` constant in `worker.js` before deploying. Keep the Worker source and homepage in the same commit so the deployed app and backup stay aligned. Future changes made directly in Cloudflare will not magically sync back to GitHub; deploy from this repository or commit the corresponding changes here first.

## Database restore
`database/schema.sql` recreates the schema only. It does not restore data. Keep production D1 exports encrypted and outside this public repository.
