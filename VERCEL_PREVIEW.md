# Vercel development previews

This project uses Vercel only as an isolated preview/build environment. Cloudflare Workers remains the production host and production source of truth.

## Vercel preview

- Vercel builds only the static public homepage and stylesheet into `dist/`.
- Every build runs JavaScript syntax checks, static security guardrails, Node.js unit tests, and a remote smoke suite against the dedicated staging Worker.
- Vercel preview links remain protected by Vercel authentication.
- The static preview is for presentation review; it does not provide the Cloudflare Worker APIs or a production Admin session.

## Isolated Cloudflare Worker/Admin test environment

The dedicated test Worker is `regal-homes-mfa-staging` at:

`https://regal-homes-mfa-staging.regalhomes.workers.dev`

It uses a separate D1 database named `regal-homes-mfa-staging`, not the production database. The staging database was checked before enabling its workers.dev hostname: listings, sessions, trusted devices, public visits, security events, and MFA recovery-code counts were all zero.

The staging Worker has its own `MFA_ENCRYPTION_KEY` secret and an AI binding. No production credentials or production D1 binding are used. Its workers.dev hostname is enabled for remote tests; Preview URLs remain disabled. The staging Worker has no Cron trigger configured, so tests cannot run production scheduled jobs.

The staging runtime smoke suite is `tests/staging-smoke.mjs`. It tests public health/homepage/listing routes, response security headers, admin unauthenticated access, CSRF/origin checks, content-type enforcement, request-size limits, and MFA/device endpoints without logging in or changing listing/admin data.

### Updating the staging Worker

Use the staging-only Wrangler config:

```sh
npx wrangler@4 deploy --config wrangler.vercel-test.toml
```

The config binds only the staging D1 database and the Workers AI binding. It intentionally omits the production Cron trigger and production routes. Preserve the existing staging secret with `keep_vars = true`; do not copy production secrets into Vercel.

## Production boundary

The production application remains the Cloudflare Worker `www`, with production D1, AI, and Cron bindings. Do not change DNS, Cloudflare routes, production Worker settings, or production data as part of Vercel preview work.

Never copy Cloudflare production secrets, D1 credentials, admin credentials, sessions, or production data into Vercel. Do not treat a READY Vercel deployment as proof that Worker APIs/Admin work. Production deployment must remain a separate, reviewed action.

## Local verification

Run with Node.js 22 or newer:

```sh
npm run verify
```
