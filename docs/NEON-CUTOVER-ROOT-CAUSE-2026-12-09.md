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
- `api_rate_limits` was mixed (login/MFA plus public-listings, Sentinel, translation, WAF, and admin-UX prefixes). The 47 application buckets were copied into `security.app_api_rate_limits` in Neon and compared field-by-field (47/47 exact); the 4 authentication buckets (`login` and `mfa-verify`) remain in D1. The Worker branch now routes non-auth prefixes to Neon and auth prefixes to D1. The old application rows remain in production D1 until the Worker cutover is deployed; the scheduled maintenance path then removes those stale D1 application buckets.
- Admin sessions, MFA secrets/challenges/recovery state, trusted devices, and authentication-specific rate limits remain D1 by the approved security boundary. They are deliberately not copied into Neon.
- Listings and listing translations remain on Supabase; they are not supposed to be moved to Neon.

## Latest production backup and restore — 2026-12-09B

- Cloudflare exported the full production D1 database `regal-homes-listings` (database ID `5822c8df-b109-411d-9832-e8ddfaab24cf`) as D1-compatible SQL. The canonical dump is 86,322,111 bytes, SHA-256 `120c194d06a7ff7d4d38e1b51542effc435411a3136203465781fdace160106c`, MD5 `3650809c7e54b95c7905cf2793d881c4`.
- The raw export was encrypted with AES-256-GCM and uploaded to the private Neon Object Storage bucket at `production/2026-12-09B/regal-homes-production-20261209B.sql.aesgcm`. The object was downloaded again, decrypted, and compared byte-for-byte with the original export.
- The encryption format is `REGALD1GCM1 || 12-byte IV || 16-byte authentication tag || ciphertext`. The key is stored separately in the Vercel sensitive environment variable `REGAL_PROD_D1_BACKUP_AES_KEY_20261209B`; it is not in Git or in the Neon bucket.
- **Exact import failure diagnosed:** Cloudflare D1 rejected the raw dump with `SQLITE_TOOBIG` / `statement too long`. The file size itself (about 86 MB) was not the problem. Fourteen single-row INSERT statements in `sentinel_daily_reports` and `sentinel_retention_archive` contained oversized JSON text values (up to 384,088 characters).
- The repeatable restore transformer now splits those 23 large JSON fields into 1,991 small append-only UPDATE statements while retaining the original row values. The transformed dump is 86,579,986 bytes, SHA-256 `1181ad57f201d635b6175024ad2ec10a00b6d0fbb442be81ff31026e0eada603`, MD5 `fc669879a8125dc25a99c541a081eea4`. It is separately encrypted and stored at `production/2026-12-09B/regal-homes-production-20261209B.restore-compatible.sql.aesgcm`.
- Both encrypted objects were read back from Neon and successfully decrypted with AES-256-GCM; encrypted readback hashes matched the uploaded objects and decrypted hashes matched the original plaintexts. A 3,671-byte manifest is stored at `production/2026-12-09B/manifest.json`.
- The transformed SQL passed local SQLite validation: `integrity_check=ok`, zero foreign-key violations, 39 application tables, 68 schema objects, and identical per-table row hashes and schema between the canonical and transformed dumps.
- Import completed into a separate EU D1 database `regal-prod-restore-final-20261209` (ID `c7f61666-07f1-48e5-b0c1-ce6fe51c72b8`): 80,739 SQL statements, 39 application tables, 78,674 rows, 68 schema objects, and 77,561,856 bytes.
- **Strongest restore proof:** a fresh D1 export of the restored database was downloaded and was byte-for-byte identical to the original production export: same 86,322,111 bytes, same SHA-256, and same MD5. The restored database's four key counts also matched the source snapshot (6 listings, 311 security events, 24 backup-status rows, 6 daily reports).
- The Vercel sandbox was used only as an isolated transfer/verification environment. Its plaintext SQL and local SQLite copies are removed after verification; the sandbox is then deleted. Production D1 and the live Worker were not modified by the restore test.

### Scope of the parity claim

- Exact row-by-row checks are recorded for `security_events` (311/311), `sentinel_backup_status` (24/24), and `zone_waf_rate_limits` (19/19).
- All 23 WAF/Sentinel tables have matching row counts between D1 and Neon (77,593 rows total). The remaining large WAF/Sentinel tables still need full row-by-row checksum verification before claiming universal byte-level Neon parity.
- The backup/restore workflow is now verified. This does **not** mean the application write/read cutover to Neon is complete.


## Application rate-limit split

- Neon table: `security.app_api_rate_limits` (47 rows copied from the live D1 snapshot).
- D1 table: `api_rate_limits` retains only authentication prefixes by design (`login`, `mfa-verify`, and reserved future auth prefixes).
- The branch's `apiRateLimitTableForKey` sends all other prefixes (public listings, translation, Sentinel, WAF and admin-UX) to Neon. The Sentinel report aggregates both stores without joining across databases.
- The Neon adapter's table sweep now successfully reads all 23 WAF/Sentinel/security tables plus `app_api_rate_limits` (77,593 WAF/Sentinel/security rows + 47 app rate-limit buckets).
- Production D1 still contains the 47 old application buckets until deployment; the staged maintenance cleanup removes them only after the new Worker is live.

## Required Neon cutover design

1. Keep admin authentication/session/MFA/trusted-device state in D1.
2. Move application-WAF configuration, rules, intelligence, Sentinel reports, security telemetry, and their read paths to Neon in controlled table-by-table stages.
3. The mixed `api_rate_limits` split is staged: 47 application buckets are in Neon; only auth-owned prefixes remain on D1. Deploy the router, then remove the stale application copies from production D1 after the new Worker is serving traffic.
4. Do not rely on naive dual writes. Use a transactional outbox or an idempotent Neon-primary write with a durable reconciliation/fallback path so a partial failure cannot silently create divergence.
5. Stage against a separate Worker, D1 staging database, and Neon staging branch. Test success, Neon outage, retry/replay, duplicate delivery, rate-limit behavior, auth isolation, and exact row reconciliation before changing `www`.

## Independent engineering references

- Cloudflare Hyperdrive pooling and transaction behavior: https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/
- Cloudflare's Neon/Hyperdrive integration guidance: https://developers.cloudflare.com/workers/databases/third-party-integrations/neon/
- AWS transactional outbox guidance on avoiding dual-write inconsistency: https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html

**No production Worker code or production bindings were changed by this source-snapshot commit.**
