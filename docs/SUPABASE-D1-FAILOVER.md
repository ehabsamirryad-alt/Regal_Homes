# REGAL HOMES — Supabase D1 failover (staging)

## Scope and safety

- This project is a separate Supabase project: `regal-homes-failover`, EU Central.
- The current integration is **staging only**. The staging Worker uses an isolated D1 database; the migration source for legacy records is the production D1 database, which is read-only during migration.
- Production Cloudflare D1 and the production Worker remain unchanged. The Supabase-primary switch is gated by `SUPABASE_LISTINGS_PRIMARY=1` and is not enabled by default.
- The failover snapshot mirrors published `listings` and their `listing_translations`. A separate authenticated `regal-listing-admin` Edge Function supports all listing statuses, CRUD, bounded batch import, and property-photo uploads/deletions in Supabase Storage.
- Legacy inline `data:image/...;base64` photos are converted to objects in the `property-images` bucket during admin saves or batch import; `listings.photos` retains a JSON array of public Storage URLs for compatibility with the current site.
- Admin password hashes, MFA secrets, recovery codes, sessions, trusted devices, security events, Sentinel telemetry, and WAF state are deliberately excluded.
- Public clients can SELECT published listings/translations and a minimal health row. Public writes are denied by grants and RLS.
- The Edge Function has JWT verification disabled because it validates a 256-bit shared secret, timestamp freshness, payload limits, and a SHA-256 snapshot checksum itself. The raw secret exists only as a Cloudflare Worker secret; Supabase stores only its SHA-256 hash.
- Admin login/setup remain fail-closed when D1 cannot be read. No admin authentication is moved to the mirror.

## Runtime design

1. The staging Worker runs a full published-listings + translations snapshot every five minutes using its existing `*/5 * * * *` Cron trigger.
2. It sends the snapshot to the `regal-d1-sync` Supabase Edge Function.
3. The `regal-listing-admin` Edge Function (active version 5) is the server-only Supabase CRUD/media API. It authenticates the same timestamped shared secret; the service key remains server-side. The Worker branch contains gated routing for admin CRUD and public listing reads. The gate remains off until the initial import is verified.
4. The sync function authenticates the shared secret and invokes `public.apply_failover_snapshot`, which upserts the snapshot transactionally and removes rows no longer published in D1.
5. A trigger updates `public.failover_health`. The public read-fallback path uses Supabase only if the last successful snapshot is no more than 36 hours old.
6. If the mirror has never synced or is stale/unavailable, the Worker fails closed with an unavailable response instead of pretending that an empty mirror is valid.

## Current deployment evidence

- Supabase project ref: `yrfgguzpjpwcexpdgbxf`
- Supabase region: `eu-central-1`
- Edge Functions: `regal-d1-sync` active version 2 and `regal-listing-admin` active version 4; both use `verify_jwt=false` with in-function shared-secret authentication
- Cloudflare staging Worker: `regal-homes-security-staging`
- Staging Worker deployment: `fea166e5-4e01-4b0d-961a-b6abdfb3ed5c` at 100% traffic
- Staging D1 source: `cc08fd81-dbd4-4b4a-9bba-596385788c3d`
- Supabase `listings`, `listing_translations`, and `listing_assets` currently contain 0 rows; `failover_health.sync_status` is `not_started`.
- The staging D1 database currently has 0 listings and 0 translations, so it cannot serve as the legacy data source.
- The production D1 database is currently blocked by the account-wide Free daily row-read limit. The SQL export job for `listings` and `listing_translations` completed earlier, but its signed download could not be retrieved from the available runtime. No legacy production records or photos have been imported yet.
- The new admin CRUD/media function is deployed and active (version 5). The draft Worker branch now contains gated Supabase-primary CRUD/read routing plus a five-minute, SELECT-only legacy D1 import runner. These Worker changes are not yet deployed to staging; no admin CRUD or migration end-to-end test has been claimed. Before deploying, reconcile source drift: the deployed staging Worker main module is about 432 KB, while the GitHub branch `worker.js` is about 270 KB and omits some existing Sentinel/WAF code. Do not overwrite the deployed Worker with the smaller branch file.

## Before Production cutover

Do not deploy this to `www` until all of the following are complete and explicitly approved:

1. Wait for the D1 daily quota reset (midnight UTC / 02:00 Cairo) and read the production listings/translations in bounded batches; no paid upgrade is authorized.
2. Import every listing status and its translations through `regal-listing-admin?action=import_batch`; convert legacy inline photos to Storage objects and verify every asset.
3. Run a real staging fallback HTTP test with a recent snapshot, then simulate D1 read failure and verify the public listings API returns the mirror data.
4. Verify pagination, filters, Arabic/English translation matching, photo payload sizes, and snapshot deletion behavior.
5. Change `private.failover_sync_state.source_database_id` to the production D1 UUID only in the approved production failover project configuration.
6. Add the Supabase URL, publishable key, and shared sync secret to the production Worker as bindings/secrets.
7. Deploy to production through a reviewed PR and a controlled rollout, preserving production D1, admin credentials, MFA, and sessions.
8. Test rollback and verify that a stale or empty mirror never overwrites D1.

## Free-tier limitation

The project was created at a quoted cost of $0. It is a development/failover test environment, not a production SLA. Supabase Free projects may pause after inactivity and have lower storage/compute limits; do not rely on this free project as the only production backup without monitoring and a paid-plan decision.
