# Cloudflare Staging source reconciliation

## Snapshot comparison (2026-12-08)

The active Cloudflare Worker source bundle and the GitHub integration branch are not the same build.

| Area | Active Cloudflare Staging | GitHub repair branch |
|---|---:|---:|
| `worker.js` source size | 432,812 characters | about 280,587 characters |
| API/assets routes | 34 | 31 |
| WAF dashboard/API | present | restored in this branch |
| Supabase listing-admin failover markers | absent | present |
| AI translation endpoints | present | intentionally not ported |
| Hyperdrive Neon runtime adapter | not referenced | added in this branch |

The three routes intentionally not ported are:
- `/api/admin/translate`
- `/assets/admin-ai-translate.js`
- `/assets/regal-translation-engine.js`

They belong to the AI-assisted admin translation feature and are excluded from this branch.

## Authentication compatibility warning

The GitHub integration branch's authentication helpers differ from the active Cloudflare Worker source:
- GitHub `session()` requires both `rh_session` and `rh_device` cookies.
- The active Cloudflare Worker validates the session record and trusted-device association through its deployed helper, with a different cookie-read path.
- The active Worker also has a session diagnostic response in `/api/admin/status` that is not present in the GitHub branch.
- MFA status/verify/enrollment/disable and trusted-device-revoke route blocks were byte-for-byte identical in the comparison; login/session/status helpers were not.

No attempt was made to rewrite either authentication implementation. This is a deployment blocker: do not deploy this branch over the active Staging Worker until the owner-approved auth/session behavior is reconciled and regression-tested.

## Supabase compatibility warning

The GitHub branch contains Supabase listing-admin/failover code paths (including `SUPABASE_LISTINGS_PRIMARY`, `regal-listing-admin`, and legacy migration helpers) that are not present in the active Cloudflare Worker source. These are intentional branch additions but have not been exercised against the live Staging Worker.

## Required before any Staging deployment

1. Review and explicitly choose the intended authentication/session behavior without changing production.
2. Verify Supabase listing CRUD/failover behavior against the Staging Supabase project and isolated D1.
3. Wait for the Cloudflare D1 read quota to reset, then export only WAF/Sentinel tables (never auth tables or listings) if historical Staging WAF/Sentinel data is needed.
4. Deploy to an isolated Worker target or obtain explicit approval to replace the existing Staging Worker.
5. Run authenticated Worker-to-Hyperdrive Neon tests, WAF synthetic tests, admin API tests, and rollback checks.
6. Keep Cloudflare native edge WAF/DDoS controls and all auth/MFA/session persistence on their current Cloudflare/D1 paths.
