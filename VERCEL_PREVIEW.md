# Vercel development previews

This project uses Vercel only as an isolated preview/build environment. Cloudflare Workers remains the production host and production source of truth.

## Vercel preview

- Vercel builds only the static public homepage and stylesheet into `dist/`.
- Every build runs JavaScript syntax checks, static security guardrails, Node.js unit tests, a serverless Chromium desktop/mobile simulation of the homepage and Admin template, and remote smoke tests against the dedicated staging Worker.
- Vercel preview links remain protected by Vercel authentication. Preview responses also send noindex, nosniff, frame-denial, strict referrer, and restricted permissions headers. The production GA4 snippet is stripped from the preview output and browser-test fixture so preview traffic cannot pollute production analytics.
- The static preview is for presentation review; it does not provide the Cloudflare Worker APIs or production Admin data.

## Isolated Cloudflare Worker/Admin test environment

The dedicated test Worker is `regal-homes-mfa-staging` at:

`https://regal-homes-mfa-staging.regalhomes.workers.dev`

It uses a separate D1 database named `regal-homes-mfa-staging`, not the production database. Before exposing the workers.dev hostname, the staging database was checked and had zero listings, sessions, trusted devices, public visits, security events, or MFA recovery codes. It is a synthetic test environment, not a copy of production data.

The staging Worker has its own `MFA_ENCRYPTION_KEY` secret and an AI binding. No production credentials or production D1 binding are used. Its workers.dev hostname is enabled for remote tests; Worker Preview URLs are disabled. No Cron trigger is configured, so the staging Worker cannot run the production scheduled task.

The staging runtime suite is `tests/staging-smoke.mjs`. It tests public routes and security headers, anonymous admin access, CSRF/origin checks, content-type enforcement, request-size limits, synthetic admin login, Admin security reads, and draft listing create/read/update/delete. The one-time MFA lifecycle test has also been run successfully: enrollment, TOTP login, recovery-code login and replay rejection, and MFA disable/cleanup. The test listing is synthetic and is deleted before the suite finishes. Routine builds leave MFA disabled and revoke test sessions/devices.

### Preview-only test credentials

Vercel has a strong synthetic staging-admin password stored as a sensitive environment variable scoped only to Preview deployments on branch `vercel-development`. It is not a production credential. The optional `RH_STAGING_RUN_MFA_TEST` flag is set to `0` for routine builds. The one-time MFA lifecycle run (enrollment, TOTP login, recovery-code login and replay rejection, then MFA disable/cleanup) completed successfully against staging; routine builds therefore do not repeat this state-changing lifecycle test. No Cloudflare production secrets or database credentials are stored in Vercel.

### Updating the staging Worker

Use the staging-only Wrangler config:

```sh
npx wrangler@4 deploy --config wrangler.vercel-test.toml
```

The config binds only the staging D1 database and Workers AI binding. It intentionally omits production Cron triggers and production routes. `keep_vars = true` preserves the existing staging secret; never copy production secrets into Vercel.

## Production boundary

The production application remains the Cloudflare Worker `www`, with production D1, AI, and Cron bindings. Do not change DNS, Cloudflare routes, production Worker settings, or production data as part of Vercel preview work.

Never copy Cloudflare production secrets, D1 credentials, admin credentials, sessions, or production data into Vercel. Do not treat a READY Vercel deployment as proof that Worker APIs/Admin work. Production deployment must remain a separate, reviewed action.

## Local verification

Run with Node.js 22 or newer:

```sh
npm run verify
```
