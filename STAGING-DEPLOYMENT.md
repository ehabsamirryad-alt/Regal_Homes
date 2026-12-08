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
- WAF/Sentinel application data is intended for Neon via `SECURITY_DB`; the binding being present does not prove runtime connectivity or that the application is using Neon.
