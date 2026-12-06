# Vercel development previews

This project uses Vercel only as an isolated preview/build environment. Cloudflare Workers remains the production host and production source of truth.

## What Vercel can verify

- Build-time static security guardrails: `npm run test:static`.
- Node.js unit tests: `npm run test:unit`.
- The public static homepage preview served from `index.html`.
- Preview deployment status and build logs.

The Vercel build runs `npm run verify`. No package dependencies are required.

## Important runtime boundary

The production application is a Cloudflare Worker. It depends on Cloudflare-specific bindings and services:

- D1 binding `DB` (production database).
- AI binding `AI`.
- Cloudflare Worker request/runtime APIs.
- A per-minute Worker Cron trigger.

Vercel's static preview does not emulate those services and does not execute `worker.js` as a Cloudflare Worker. Therefore the Vercel preview is suitable for homepage/static asset review and build-time tests, not admin/API/database/MFA/cron acceptance testing. Those runtime tests must use an isolated Cloudflare test Worker and isolated test D1 database, never production credentials or records.

## Safety rules

- Never copy Cloudflare production secrets, D1 credentials, admin credentials, sessions, or production data into Vercel.
- Do not attach the production D1 database to Vercel.
- Do not change DNS, Cloudflare routes, Worker deployments, or the production branch as part of Vercel preview work.
- Work on `vercel-development`; review changes before merging.
- Keep Vercel deployment protection enabled. Preview links may require Vercel authentication.
- Do not treat a READY deployment as proof that Worker APIs/admin features work.

## Local verification

Run with Node.js 22 or newer:

```sh
npm run verify
```

The production Cloudflare security smoke suite is separate and must be run only against the intended Cloudflare environment. It is not part of this static Vercel build.
