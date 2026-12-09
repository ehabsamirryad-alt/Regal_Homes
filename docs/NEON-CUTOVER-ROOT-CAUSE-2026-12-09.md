# Live Worker source snapshot and Neon cutover root cause — 2026-12-09

This branch is a source-reconciliation snapshot of the deployed Cloudflare Worker `www`. It is **not** a production deployment candidate. It preserves the live module set so the next Neon cutover work can be reviewed and tested against the actual running code instead of the older GitHub `main` source.

## Live deployment captured

- Worker: `www`
- Main module: `worker.js`
- Compatibility date: `2026-12-04`
- Compatibility flag: `nodejs_compat`
- D1 production binding: `DB` → `regal-homes-listings` (`5822c8df-b109-411d-9832-e8ddfaab24cf`)
- Neon Hyperdrive binding: `SECURITY_DB` → `6a33899a589d4ded9e682780a2529a1e`
- Cron schedules (UTC): `15 0 * * *`, `5 22 * * *`
- Other bindings present: Browser Rendering (`BROWSER`), service binding (`SENTINEL_PROBE`), and secret/plain-text environment variables. Secret values are intentionally not copied into Git.

## Source drift found

The deployed Worker has 10 modules: `worker.js`, `sentinel.js`, `styles.js`, `neon-db.mjs`, `zone-waf.js`, `waf-learning.js`, `waf-audit.js`, `mfa.js`, `passwords.js`, and `translations.mjs`.

GitHub `main` was not a faithful source of the live deployment: its `worker.js` was 254,336 bytes versus 479,005 bytes in the live Worker, and it did not contain the five live modules `sentinel.js`, `neon-db.mjs`, `zone-waf.js`, `waf-learning.js`, and `waf-audit.js`. Existing modules also differed. Deploying from the old branch could therefore remove live functionality or bindings.

## Exact reason Neon data was drifting

The live Worker has a Hyperdrive binding, but the data path does not yet use Neon as the application-security primary:

- The Worker imports `neonHealth` and `neonCleanup` from `neon-db.mjs`; these support health/retention operations.
- The live `recordSecurityEvent` function writes to `env.DB` (Cloudflare D1).
- `recordWafIntelSecurityEvent` also inserts into D1.
- `inspectZoneWaf` reads WAF config/rules and increments WAF rate-limit state through D1.
- `runSentinelDailyReport` reads and writes Sentinel data through D1.

So the earlier Neon migration was a one-time copy, not an ongoing write/read cutover. That is why new security events and backup-status rows appeared in D1 but not Neon.

## Data reconciliation completed in this work

- `security_events`: copied the complete D1 set to Neon and compared all 311 rows field-by-field in ID order. Exact match: 311 / 311.
- `sentinel_backup_status`: copied the complete D1 set to Neon and compared all 24 rows field-by-field. Exact match: 24 / 24.
- Neon migration control was corrected to 311 and 24 rows respectively; two verified migration-manifest records were added with source schema SHA-256 values.
- Neon `security_events.id` is an identity column; its sequence is positioned at 1626 and the application role has sequence USAGE.
- 22 of 23 checked WAF/Sentinel table counts now match D1. The sole count difference is `zone_waf_rate_limits`: D1 still has 19 old counters, while Neon has 0 because those counters had expired and Neon retention cleanup removed them. Their D1 window timestamps were about 12 hours old at the time of inspection, far beyond the rule windows.
- `api_rate_limits` is a mixed table (login/MFA plus public-listings, Sentinel, translation, and WAF prefixes). It must be split by responsibility before moving non-auth buckets; copying it wholesale would move authentication rate-limit state.
- Admin sessions, MFA secrets/challenges/recovery state, trusted devices, and authentication-specific rate limits remain D1 by the approved security boundary. They are deliberately not copied into Neon.
- Listings and listing translations remain on Supabase; they are not supposed to be moved to Neon.

## Backup and restore evidence

- Canonical full D1 export was encrypted with AES-256-GCM and uploaded to the private Neon Object Storage bucket at `production/2026-12-09/regal-homes-production-20261209.sql.aesgcm`.
- A separate restore-compatible encrypted SQL object is stored at `production/2026-12-09/regal-homes-production-20261209.restore-compatible.sql.aesgcm`. It preserves the same rows while splitting oversized report/archive text values into small chunked updates so D1 import accepts them.
- The plaintext SHA-256 of the canonical export is `0e984670ecde45b87743f4fe4727c05ea834f9d842491e50e0c84fb63ce34961`.
- The restore-compatible plaintext SHA-256 is `1ad16415d0736e15969e768cdbb26980704c1d1918560af0a646aaa4c4eac32a`; its MD5 (used by D1 import) is `355d8251305254b2ced17c2089be318d`.
- The restore target is the separate EU D1 database `regal-prod-restore-20261209` (`eb897edb-5778-4ffe-8f87-89956c3a80a4`). Import completed: 39 application tables, 29 indexes, 78,673 rows, 79,469 SQL statements, 313,706 rows written.
- Source and restored D1 schemas matched exactly across 69 SQLite schema objects (40 tables including the reserved D1 table, and 29 indexes). All 39 application-table row counts matched. The original and transformed SQL dumps both passed local SQLite `integrity_check=ok`; every table's row count and row SHA-256 matched between the original and restore-compatible local databases.
- The Vercel project `regal-backup-runner` stores the AES key separately as the sensitive environment variable `REGAL_PROD_D1_BACKUP_AES_KEY` (production target). The key is not stored beside the backup object.
- The Vercel transfer sandbox was deleted after removing plaintext SQL/database files; both snapshots containing those files were deleted too.

## Required Neon cutover design

1. Keep admin authentication/session/MFA/trusted-device state in D1.
2. Move application-WAF configuration, rules, intelligence, Sentinel reports, security telemetry, and their read paths to Neon in controlled table-by-table stages.
3. Split mixed `api_rate_limits` into auth-owned D1 buckets and application/WAF-owned Neon buckets before cutover.
4. Do not rely on naive dual writes. Use a transactional outbox or an idempotent Neon-primary write with a durable reconciliation/fallback path so a partial failure cannot silently create divergence.
5. Stage against a separate Worker, D1 staging database, and Neon staging branch. Test success, Neon outage, retry/replay, duplicate delivery, rate-limit behavior, auth isolation, and exact row reconciliation before changing `www`.

## Independent engineering references

- Cloudflare Hyperdrive pooling and transaction behavior: https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/
- Cloudflare's Neon/Hyperdrive integration guidance: https://developers.cloudflare.com/workers/databases/third-party-integrations/neon/
- AWS transactional outbox guidance on avoiding dual-write inconsistency: https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html

**No production Worker code or production bindings were changed by this source-snapshot commit.**
