# Staging deployment guardrails

This repository contains a production-root `wrangler.toml` that targets Worker `www` and the production D1 database. Do not use it for staging.

Use only `wrangler.staging.toml` for staging commands, for example:

```sh
npx wrangler deploy --config wrangler.staging.toml
```

## Verified staging resources

- Worker: `regal-homes-security-staging`
- D1 binding `DB`: staging database `cc08fd81-dbd4-4b4a-9bba-596385788c3d`
- Hyperdrive binding `SECURITY_DB`: config `6a33899a589d4ded9e682780a2529a1e`
- Browser binding: `BROWSER`
- Cron schedules: `*/5 * * * *` and `5 22 * * *`
- Compatibility date: `2026-12-04`

## Secrets intentionally not stored in Git

Set and validate these through the Cloudflare dashboard or Wrangler secrets before any staging deployment. Never put their values in this file or commit them:

- `MFA_ENCRYPTION_KEY`
- `SUPABASE_SYNC_SECRET`
- `SENTINEL_BRIDGE_SECRET`
- `CLOUDFLARE_AUDIT_TOKEN`
- `RESEND_API_KEY`

The current staging account inspection showed mock placeholder values for several of these settings. They are not valid operational secrets. Do not treat this environment as production-ready MFA, email, Cloudflare API bridge, or Supabase sync until each required secret is set to a real staging-only value and verified.

## Deployment safety

- This file is staging-only. The root `wrangler.toml` remains unchanged.
- Do not deploy this branch until the Worker entry point and its WAF/Sentinel data-access paths have been reconciled and tested.
- Cloudflare edge WAF/DDoS controls remain managed by Cloudflare; this application-level WAF does not replace them.
- Authentication, MFA, session, and auth rate-limit persistence stays on D1.
- WAF and Sentinel application tables are routed through `neon-security-db.js` to Neon via `SECURITY_DB`; the explicit allowlist keeps admin authentication, MFA, sessions, trusted devices, auth rate limits, listings and translation cache on D1. Mixed D1/Neon SQL statements and batches are rejected rather than silently split.
- Zone WAF is seeded in Neon with nine baseline rules and `mode=monitor`; all rules start as monitor-only. This is a new staging baseline, not a copy of the D1 staging rows (Cloudflare D1's daily read quota blocked export during this pass). No blocking mode is enabled.
- A staging-only WAF synthetic-test control row exists in Neon. The WAF dashboard, API routes, request inspection, rule/config audit and synthetic-test summaries are wired to Neon in the source branch.
- The Hyperdrive binding being present does not prove runtime connectivity; a successful Cloudflare Worker runtime test is still required before deployment.

## Current verification status

- Vercel Preview build: READY.
- Static checks: 65 passed.
- Unit tests: 34 passed.
- Chromium desktop and mobile checks: passed; zero inline style attributes/style blocks and no horizontal overflow.
- Staging smoke: intentionally opt-in via `RH_STAGING_RUN_SMOKE=1`. Authenticated/account-mutating checks additionally require `RH_STAGING_ALLOW_AUTH_MUTATIONS=1` and an owner-managed strong staging password. Ordinary preview builds do not run or mutate admin authentication.
- Neon restricted app-role SQL checks exercised temporary inserts/upserts for WAF events/rate limits, Sentinel learning events, rule revisions and retention archive. Temporary test rows were deleted and verified absent.
- These checks do not prove Worker-to-Hyperdrive runtime connectivity. No new Worker version has been deployed from this repair branch.
