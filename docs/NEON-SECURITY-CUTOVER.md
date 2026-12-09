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

## Data ownership — approved architecture

### Cloudflare Worker and edge (remain in Cloudflare)
- The Worker remains the public website/request-ingress runtime.
- Cloudflare-managed Edge WAF, DDoS protection, firewall/ruleset execution, and request filtering remain enabled and enforced at Cloudflare's edge. Neon does not replace or execute Cloudflare's native edge products.
- The Worker continues to call Cloudflare-native security services for edge enforcement.

### Admin authentication (remain in existing Cloudflare D1; behavior must not change)
- Admin password/auth configuration, login attempts, MFA configuration/enrollment/challenges/recovery codes, sessions, trusted devices, session revocation, and any rate-limit state directly coupled to the login/authentication flow remain in the existing production D1.
- Do not export, copy, dual-write, or route these authentication records/queries to Neon.
- Preserve the current login, MFA/TOTP, recovery, trusted-device, and session code paths and stored records. Any similarly named auth tables already present in Neon are schema-only inactive mirrors; they must remain unused and empty. Do not grant runtime code an auth-data path to Neon.
- Authentication-specific rate limiting stays with the authentication flow in D1. Only application-WAF rate-limit policy/state belongs in Neon.

### Move to Neon — application WAF control plane and data
- Zone/application WAF configuration, rules, WAF events, and WAF-specific rate limits.
- WAF intelligence sources, indicators, CVE assessments, sync state/runs, and update runs.
- WAF learning feedback, candidate rules, rule revisions, and site asset inventory.
- Sentinel security/WAF reports, WAF learning and recommendation records, WAF-specific firewall/block intelligence, security-event analytics, and security audit/retention records that are not part of admin authentication.
- Migration manifests/batches and operational audit metadata for the WAF migration.
- Neon is the source of truth for application-WAF policy/configuration and its intelligence, event history, learning, and reporting. The Worker reads/writes these through the approved PostgreSQL transport after staging validation.

### Keep in Supabase
- Listings, listing translations, listing media/assets, and property CRUD.
- Supabase remains separate from the security control plane.

### Boundary rule
A table is not moved merely because its name contains “security”, “rate limit”, or “firewall”. Ownership is determined by runtime responsibility: admin-login/authentication state stays in D1; application-WAF state and telemetry moves to Neon; Cloudflare-native edge enforcement stays at Cloudflare.

## Verified Neon state

- Project: `morning-cell-35730477`
- Database: `neondb`
- Branch: `main`
- PostgreSQL 17
- App role: `regal_security_app`, restricted to read/write within the `security` schema; it is not a superuser and cannot create objects in the schema.
- Verified the app role has SELECT/INSERT/UPDATE/DELETE on the application-security tables. After the architecture decision, explicitly revoked all four privileges from the 11 authentication-shaped mirror tables; a live privilege check confirmed SELECT/INSERT/UPDATE/DELETE are all false for each.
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
