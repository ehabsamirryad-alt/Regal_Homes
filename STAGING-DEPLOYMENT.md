# Staging deployment guardrails

This repository contains a production-root `wrangler.toml` that targets Worker `www` and the production D1 database. Do not use it for staging.

Use only `wrangler.staging.toml` for staging commands, for example:

```sh
npx wrangler deploy --config wrangler.staging.toml
```

## Verified staging resources

- Worker: `regal-homes-security-staging`
- D1 binding `DB`: staging database `cc08fd81-dbd4-4b4a-9bba-596385788c3d`
- Neon routing: disabled in Staging with `NEON_SECURITY_DISABLED = "1"`; there is no `SECURITY_DB` binding. WAF/Sentinel allowlisted tables fall back to the isolated Staging D1 database.
- Browser binding: `BROWSER`
- Cron schedule: `*/5 * * * *` (staging-only synthetic WAF queue; no production Neon access)
- Compatibility date: `2026-12-04`; flag: `nodejs_compat_v2`

## Secrets intentionally not stored in Git

Set and validate these through the Cloudflare dashboard or Wrangler secrets before any staging deployment. Never put their values in this file or commit them:

- `MFA_ENCRYPTION_KEY`
- `SUPABASE_SYNC_SECRET`
- `SENTINEL_BRIDGE_SECRET`
- `CLOUDFLARE_AUDIT_TOKEN`
- `RESEND_API_KEY`

The unused plaintext `RESEND_API_KEY` placeholder was removed from Staging; no Resend API binding is required by the active Staging bundle. The remaining secret bindings must still be validated as staging-only operational secrets before authenticated or account-mutating tests.

## Deployment safety

- This file is staging-only. The root `wrangler.toml` remains unchanged.
- Do not deploy this branch until the Worker entry point and its WAF/Sentinel data-access paths have been reconciled and tested.
- Cloudflare edge WAF/DDoS controls remain managed by Cloudflare; this application-level WAF does not replace them.
- Authentication, MFA, session, and auth rate-limit persistence stays on D1.
- Production routes the WAF/Sentinel allowlist through `neon-security-db.js` to the production-only `SECURITY_DB` Hyperdrive binding. Staging sets `NEON_SECURITY_DISABLED=1` and routes that same allowlist to its isolated D1 database instead. Admin authentication, MFA, sessions, trusted devices, auth rate limits, listings and translation cache remain D1-backed in both environments. Mixed D1/Neon SQL statements and batches are rejected rather than silently split.
- Production Neon `main` contains nine baseline Zone WAF rules with `mode=monitor`; all rules start monitor-only. Staging is isolated on D1 and does not read or write the Neon premerge branch. The premerge branch remains preserved for audit; no blocking mode is enabled.
- A staging-only WAF synthetic-test control row exists in Neon. The WAF dashboard, API routes, request inspection, rule/config audit and synthetic-test summaries are wired to Neon in the source branch.
- Production Hyperdrive config `6a33899a589d4ded9e682780a2529a1e` was repointed to Neon `main` (`br-frosty-sky-bha5t50r`). The config origin was read back successfully, but a Worker-originated probe could not be completed through the current tool network boundary; runtime verification remains a release gate. Staging intentionally has no Hyperdrive binding.

## Current verification status

- Vercel Preview build: READY.
- Static checks: 65 passed.
- Unit tests: 34 passed.
- Chromium desktop and mobile checks: passed; zero inline style attributes/style blocks and no horizontal overflow.
- Staging smoke: intentionally opt-in via `RH_STAGING_RUN_SMOKE=1`. Authenticated/account-mutating checks additionally require `RH_STAGING_ALLOW_AUTH_MUTATIONS=1` and an owner-managed strong staging password. Ordinary preview builds do not run or mutate admin authentication.
- Neon restricted app-role SQL checks exercised temporary inserts/upserts for WAF events/rate limits, Sentinel learning events, rule revisions and retention archive. Temporary test rows were deleted and verified absent.
- These checks do not prove Worker-to-Hyperdrive runtime connectivity. No new Worker version has been deployed from this repair branch.
