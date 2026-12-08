# REGAL HOMES — Supabase D1 failover (staging)

## Scope and safety

- This project is a separate Supabase project: `regal-homes-failover`, EU Central.
- The current integration is **staging only** and points at the isolated Cloudflare D1 staging database.
- Cloudflare D1 remains the source of truth.
- Only published `listings` and their `listing_translations` are mirrored.
- Admin password hashes, MFA secrets, recovery codes, sessions, trusted devices, security events, Sentinel telemetry, and WAF state are deliberately excluded.
- Public clients can SELECT published listings/translations and a minimal health row. Public writes are denied by grants and RLS.
- The Edge Function has JWT verification disabled because it validates a 256-bit shared secret, timestamp freshness, payload limits, and a SHA-256 snapshot checksum itself. The raw secret exists only as a Cloudflare Worker secret; Supabase stores only its SHA-256 hash.
- Admin login/setup remain fail-closed when D1 cannot be read. No admin authentication is moved to the mirror.

## Runtime design

1. The staging Worker runs a full published-listings + translations snapshot every five minutes using its existing `*/5 * * * *` Cron trigger.
2. It sends the snapshot to the `regal-d1-sync` Supabase Edge Function.
3. The function authenticates the shared secret and invokes `public.apply_failover_snapshot`, which upserts the snapshot transactionally and removes rows no longer published in D1.
4. A trigger updates `public.failover_health`. The public read-fallback path uses Supabase only if the last successful snapshot is no more than 36 hours old.
5. If the mirror has never synced or is stale/unavailable, the Worker fails closed with an unavailable response instead of pretending that an empty mirror is valid.

## Current deployment evidence

- Supabase project ref: `yrfgguzpjpwcexpdgbxf`
- Supabase region: `eu-central-1`
- Edge Function: `regal-d1-sync`, active version 2, `verify_jwt=false`
- Cloudflare staging Worker: `regal-homes-security-staging`
- Staging Worker deployment: `fea166e5-4e01-4b0d-961a-b6abdfb3ed5c` at 100% traffic
- Staging D1 source: `cc08fd81-dbd4-4b4a-9bba-596385788c3d`
- Supabase health currently starts at `not_started`; a successful full snapshot has not yet been observed because the account's D1 daily row-read cap is exhausted.
- A read-only Cloudflare D1 export of only `listings` and `listing_translations` completed, but its signed download was not accessible from the available runtime. No production rows have been imported yet.

## Before Production cutover

Do not deploy this to `www` until all of the following are complete and explicitly approved:

1. Wait for D1 quota reset or upgrade D1; verify a full staging sync succeeds and health becomes `healthy`.
2. Run a real staging fallback HTTP test with a recent snapshot, then simulate D1 read failure and verify the public listings API returns the mirror data.
3. Verify pagination, filters, Arabic/English translation matching, photo payload sizes, and snapshot deletion behavior.
4. Change `private.failover_sync_state.source_database_id` to the production D1 UUID only in the approved production failover project configuration.
5. Add the Supabase URL, publishable key, and shared sync secret to the production Worker as bindings/secrets.
6. Deploy to production through a reviewed PR and a controlled rollout, preserving production D1, admin credentials, MFA, and sessions.
7. Test rollback and verify that a stale or empty mirror never overwrites D1.

## Free-tier limitation

The project was created at a quoted cost of $0. It is a development/failover test environment, not a production SLA. Supabase Free projects may pause after inactivity and have lower storage/compute limits; do not rely on this free project as the only production backup without monitoring and a paid-plan decision.
