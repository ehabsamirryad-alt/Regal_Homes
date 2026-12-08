# REGAL Security Intel — Neon cutover plan

## Architecture

- Cloudflare remains the public edge, WAF/DDoS layer, and site Worker entry point.
- Neon project `REGAL_SECURITY_INTEL` is the target PostgreSQL store for application security state and telemetry.
- Supabase `regal-homes-failover` remains the property-data/media destination: listings, translations, images, and listing CRUD.
- Cloudflare D1 is the current legacy source and must not be treated as retired until the staged cutover and reconciliation pass.

## Source of truth inspected

On 2026-12-08, read-only Cloudflare D1 `sqlite_master` metadata was retrieved from:
- Production D1: `5822c8df-b109-411d-9832-e8ddfaab24cf`
- Staging D1: `cc08fd81-dbd4-4b4a-9bba-596385788c3d`

The production and staging table schemas are similar but not identical. Production includes `waf_intel_audit_control`; staging has `waf_staging_test_control`. Never assume staging schema equals production schema.

The production D1 metadata snapshot was read successfully (142 rows read). A subsequent attempt to count all production security tables was blocked by the D1 Free daily row-read limit. Therefore no row counts, data snapshots, or content checksums are asserted in this document.

## Neon schema

`database/neon-security-core-schema.sql` is an additive PostgreSQL mirror of the production security-related D1 tables, with indexes and migration manifest tables. The source SQLite metadata was used for columns and constraints. SQLite integer timestamps are represented as PostgreSQL BIGINT to preserve epoch values. JSON-encoded source columns remain TEXT initially to avoid lossy conversion.

The Neon database also retains its initial generic bootstrap tables. The two name collisions were preserved as:
- `security.security_events_bootstrap`
- `security.waf_intel_indicators_bootstrap`

The production-shaped tables now exist under `security.*`.

## Data ownership

### Move to Neon
- Admin auth state: password hash, login attempts, MFA config/enrollments/challenges/recovery-code hashes, sessions, trusted devices, admin settings.
- Security controls: API/login rate limits, firewall blocks, Zone WAF config/rules/events/rate limits.
- Security intelligence: WAF sources/indicators, CVE assessments, sync state/runs, learning feedback, rule candidates/revisions, site asset inventory.
- Sentinel: security events, AI reports, daily reports, backup status, learning events, recommendations, retention archive, admin change log.
- Security job/sync manifests and audit metadata.

### Keep in Supabase
- Listings, listing translations, listing media/assets, and property CRUD.
- Translation memory should be reviewed as a content feature before moving; it is not included in the security schema migration.

### Keep at Cloudflare edge
- Cloudflare-managed WAF, DDoS protection, firewall/ruleset enforcement, and request ingress. These are Cloudflare edge products, not database rows and cannot be moved to Neon.

## Verified Neon state

- Project: `morning-cell-35730477`
- Database: `neondb`
- Branch: `main`
- PostgreSQL 17
- App role: `regal_security_app`, restricted to read/write within the `security` schema; it is not a superuser and cannot create objects in the schema.
- Verified table access as the app role, including SELECT/INSERT/UPDATE/DELETE on the initial security tables.
- The exact production-shaped mirror tables and indexes were added and verified through Neon catalog queries. The final Neon catalog check reported 45 tables in the `security` schema, 82 indexes, and 93 constraints. The scoped app role was verified to have SELECT/INSERT/UPDATE/DELETE on all 45 tables, no superuser privilege, and no CREATE privilege on the `public` schema.

## Cutover gates — all required before any production switch

1. Obtain an approved staging connection path from the Worker to Neon (Hyperdrive or an equivalently supported Postgres transport). Never commit or log a Neon connection string.
2. Build a compatibility repository layer and convert every D1 security query, including SQLite-specific syntax, with explicit transaction and concurrency semantics.
3. Export production security rows in bounded batches only after D1 quota permits. Do not export property tables into Neon.
4. Preserve encrypted MFA ciphertext byte-for-byte; retain the existing MFA encryption key only as a Cloudflare secret. Test TOTP and recovery-code flows before routing any auth reads/writes to Neon.
5. Record source row counts, per-table checksums, imported row counts, and target checksums in `security.migration_manifest` / `security.migration_batches`.
6. Reconcile all tables and verify sessions, MFA, WAF, Sentinel, and rate-limit behavior in staging.
7. Run shadow reads/writes and failure-injection tests. Keep D1 as rollback source during the observation period.
8. Only after explicit production-cutover approval, switch production Worker bindings/routes. Do not delete or disable D1 until the rollback window is closed and data parity is proven.

## Current blockers / honest status

- Production D1 row reads are currently blocked by the account's Free daily row-read limit. The schema metadata was readable, but row counts and data migration could not be performed.
- Neon is provisioned and has the production-shaped schema, but the Worker is not yet connected to it.
- The Neon app role and its privileges are ready. Its access was rechecked after all production-shaped tables were added. A runtime connection secret / Hyperdrive binding still needs to be installed through an approved secret-handling path.
- No production Worker, production D1, admin auth, MFA, or live security policy has been changed.
- No security data has yet been migrated. Do not mark the migration manifest as verified until actual row-level checksums and counts match.
