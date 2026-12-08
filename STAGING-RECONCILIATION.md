# Cloudflare Staging source reconciliation

## Verified source locations and active versions (2026-12-08)

The deployed Worker source is stored in Cloudflare, not in the current GitHub main branch or the Vercel Preview.

| Target | Authoritative live source | Active version | Worker source size | Exact GitHub match |
|---|---|---:|---:|---|
| Production | Cloudflare Worker www | 296 (aa30ef42-297c-496f-b481-399ef8dbc613) | 461,837 characters | No match with main or PR #79 |
| Staging | Cloudflare Worker regal-homes-security-staging | 103 (a1780667-c4dc-4a9c-aaf9-1eaf0b4bca5f) | 432,812 characters | No match with main, PR #78 base, or PR #79 |
| GitHub default branch | ehabsamirryad-alt/Regal_Homes:main | fetched blob 62dd6fac09a2124ae986135699988b8b20667a08 | 254,336 characters | Not the deployed Worker bundle |
| GitHub repair candidate | repair/restore-cloudflare-staging-modules-20261208 (PR #79) | head 71bb9249fa79fda8bf0e5fc146b5e7900f6650e8 | 280,587 characters | Not the deployed Worker bundle |
| Vercel | Preview dpl_3jeACKv1Xu7dhbXyhZ4L45ngvxww | READY, commit 71bb9249fa79fda8bf0e5fc146b5e7900f6650e8 | Preview build artifact | Static UI/build preview, not the live Worker source |

Cloudflare's versioned script-content API was queried directly for both live Workers. Both active bundles contain these nine modules: worker.js, mfa.js, passwords.js, sentinel.js, styles.js, translations.mjs, waf-audit.js, waf-learning.js, and zone-waf.js. The active production and staging bundles are themselves different builds. Cloudflare is therefore the live runtime source of truth; GitHub and Vercel are separate development/preview representations that still require reconciliation.

## Snapshot comparison

The active Staging Worker has 34 routes/assets, while PR #79 has 31. The three AI-assisted admin translation routes/assets are present in the deployed Staging Worker and intentionally omitted from PR #79:
- /api/admin/translate
- /assets/admin-ai-translate.js
- /assets/regal-translation-engine.js

The active Staging Worker does not reference the Neon runtime adapter; PR #79 adds it. PR #79 also adds Supabase listing-admin/failover markers not present in the active Staging Worker.

## Restored WAF module parity — corrected

Compared with the active Cloudflare Staging bundle:
- sentinel.js: exact byte-for-byte match.
- zone-waf.js: exact byte-for-byte match.
- waf-audit.js: exact byte-for-byte match.
- waf-learning.js: intentionally modified, not byte-for-byte identical. The deployed source writes synthetic WAF test results to D1 security_events; PR #79 changes that specific write to Neon sentinel_learning_events, consistent with the approved WAF/Sentinel data boundary.

The earlier statement that all four files matched byte-for-byte was too broad. Only three are exact copies; waf-learning.js contains the deliberate database-routing change described above.

## Authentication compatibility warning

The GitHub repair branch's authentication helpers differ from the active Cloudflare Worker source:
- GitHub session() requires both rh_session and rh_device cookies.
- The active Cloudflare Worker validates the session record and trusted-device association through its deployed helper, with a different cookie-read path.
- The active Worker also has a session diagnostic response in /api/admin/status that is not present in the GitHub branch.
- MFA status/verify/enrollment/disable and trusted-device-revoke route blocks were byte-for-byte identical in the comparison; login/session/status helpers were not.

No attempt was made to rewrite either authentication implementation. This is a deployment blocker: do not deploy PR #79 over the active Staging Worker until the owner-approved auth/session behavior is reconciled and regression-tested. Production auth/session behavior must remain untouched.

## Supabase compatibility warning

The GitHub branch contains Supabase listing-admin/failover code paths (including SUPABASE_LISTINGS_PRIMARY, regal-listing-admin, and legacy migration helpers) that are not present in the active Cloudflare Worker source. These are intentional branch additions but have not been exercised against the live Staging Worker.

## Remaining deployment gates

1. Preserve the active Cloudflare auth/session behavior unless the owner explicitly approves a change; reconcile the GitHub implementation without weakening security.
2. Verify Supabase listing CRUD/failover behavior against the Staging Supabase project and isolated D1.
3. Export only approved WAF/Sentinel data from Staging D1 if historical rows are needed and the D1 read quota permits it. Never export auth/MFA/session/trusted-device data or listings into Neon.
4. Exercise the Neon adapter from an isolated Cloudflare Worker runtime through Hyperdrive; schema/role tests alone do not prove connectivity.
5. Run authenticated WAF API, synthetic WAF, scheduled-job, failure-injection, and rollback tests using staging-only credentials. Do not use mock placeholders as operational secrets.
6. Keep Cloudflare native edge WAF/DDoS enforcement at Cloudflare and all admin authentication/MFA/session persistence on the existing Cloudflare/D1 paths.
7. Keep PR #79 draft and do not deploy it until the above checks pass.

No production Worker, production D1, admin credentials, MFA enrollment/configuration, admin sessions, or Cloudflare native edge WAF/DDoS controls were changed by this reconciliation.
