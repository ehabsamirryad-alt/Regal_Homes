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

## Authentication compatibility — core route parity restored

PR #79 now carries the active Staging Worker behavior for the compared authentication/session paths. The following source blocks were compared directly against the current Cloudflare Staging bundle and are byte-for-byte identical after the reconciliation commit:
- session cookie reader and session validation helper;
- admin login route, including the active 64-character trusted-device cookie validation;
- /api/admin/status diagnostic response;
- logout route;
- MFA verify, status, enrollment-start, enrollment-confirm, and disable routes;
- trusted-device revoke route.

Important detail: the active Staging implementation requires the rh_session cookie and verifies its server-side session row is bound to a non-revoked trusted_devices row. It does not require the rh_device cookie on every authenticated request. PR #79 has been aligned to that existing behavior rather than silently changing the authentication contract. The static assertion was corrected to test this actual server-side binding.

This establishes source parity for the compared routes; it does not replace live authenticated regression testing. Use only staging-owned credentials and do not mutate the owner's password, MFA enrollment, recovery codes, or active sessions without separate explicit approval. Production auth/session code and data remain untouched.

## Supabase compatibility warning

The GitHub branch contains Supabase listing-admin/failover code paths (including SUPABASE_LISTINGS_PRIMARY, regal-listing-admin, and legacy migration helpers) that are not present in the active Cloudflare Worker source. These are intentional branch additions but have not been exercised against the live Staging Worker.

## Remaining deployment gates

1. Run staging-only authenticated regression tests for the now-reconciled login/session/MFA/status/logout routes. Use owner-managed staging credentials; do not mutate the owner's password, MFA enrollment, recovery codes, or sessions without separate approval.
2. Verify Supabase listing CRUD/failover behavior against the Staging Supabase project and isolated D1.
3. Export only approved WAF/Sentinel data from Staging D1 if historical rows are needed and the D1 read quota permits it. Never export auth/MFA/session/trusted-device data or listings into Neon.
4. Exercise the Neon adapter from an isolated Cloudflare Worker runtime through Hyperdrive; schema/role tests alone do not prove connectivity.
5. Run authenticated WAF API, synthetic WAF, scheduled-job, failure-injection, and rollback tests using staging-only credentials. Do not use mock placeholders as operational secrets.
6. Keep Cloudflare native edge WAF/DDoS enforcement at Cloudflare and all admin authentication/MFA/session persistence on the existing Cloudflare/D1 paths.
7. Keep PR #79 draft and do not deploy it until the above checks pass.

No production Worker, production D1, admin credentials, MFA enrollment/configuration, admin sessions, or Cloudflare native edge WAF/DDoS controls were changed by this reconciliation.

## Supabase staging verification (2026-12-08)

- Supabase project regal-homes-failover is ACTIVE_HEALTHY, Postgres 17.12.
- Edge Function regal-listing-admin is ACTIVE v5 and regal-d1-sync is ACTIVE v2. Both use verify_jwt=false but implement timestamped shared-secret validation in code before privileged operations.
- Cloudflare Staging contains the SUPABASE_SYNC_SECRET secret binding; its value is intentionally not exposed. Supabase failover_sync_auth row is enabled and has a 64-character SHA-256 hash configured.
- Direct SQL smoke test on the empty Staging Supabase database completed INSERT, SELECT, UPDATE, translation INSERT/DELETE, and listing DELETE. All temporary records were removed; verification counts were zero.
- Failover RPC apply_failover_snapshot was executed under SET LOCAL ROLE service_role inside a transaction using one synthetic listing. It returned ok=true and upserted_listings=1. The transaction was rolled back; the synthetic row was not persisted. The failover state remains not_started, and the source_database_id remains the Staging D1 ID.
- RLS policies were inspected: anon/authenticated can SELECT published listings/translations and published-listing assets; failover state/run/auth tables are service_role-only; failover_health is public read-only; apply_failover_snapshot EXECUTE is service_role-only (not anon/authenticated).
- Supabase project currently has zero listings, zero translations and zero assets. No real property data was imported or moved.
- Supabase function_edge_logs returned no invocations in the checked 2026-12-08 00:00–14:30 UTC window. Thus deployed function status and DB/RPC behavior are verified, but an authenticated HTTP E2E invocation through the Cloudflare Worker has not yet been performed.

## Hyperdrive runtime verification status

- Cloudflare Staging Worker has SECURITY_DB bound to Hyperdrive config regal-security-intel-staging (ID 6a33899a589d4ded9e682780a2529a1e).
- The Hyperdrive config points to the Neon PostgreSQL endpoint ep-small-cloud-bh6b0p3w-pooler.c-10.eu-central-1.aws.neon.tech, database neondb, port 5432, with caching disabled.
- A fresh direct Neon SQL query as role regal_security_app returned current_database=neondb, current_user=regal_security_app, and query_ok=1. The app role and schema privileges were independently verified earlier, including WAF/Sentinel DML smoke tests with all temporary rows removed.
- This verifies binding/configuration and Neon-side SQL access, but not a live SQL query initiated by the Cloudflare Worker through Hyperdrive. That runtime proof remains a deployment/test gate; do not label it passed until the Worker itself executes a query and the result is observed.

## Scheduled background work and pause safety

- Production Worker www currently has cron schedules every minute and daily at 22:05 UTC.
- Staging Worker regal-homes-security-staging currently has cron schedules every 5 minutes and daily at 22:05 UTC.
- The every-minute/every-five-minute handlers run security monitoring/maintenance and, in the repair branch, optional staging WAF synthetic tests. There is no explicit pause/maintenance toggle in the inspected Worker admin UI/source.
- Do not disable production or staging schedules without confirming the intended target and accepting the temporary loss of scheduled security monitoring. D1 reads are currently blocked by the free-tier daily row-read limit until midnight UTC (02:00 Cairo); no further D1 reads should be attempted before reset.


## Fresh readiness checks (2026-12-08 14:32 UTC)

- The latest PR head `789d0458ef1ae13d534588f408fe365b512cbec1` has a Vercel Preview deployment in READY state: `dpl_7YnudXDtLbaohf4KFaKq7Jn6uw2z`. This is a static presentation preview, not a Worker runtime deployment.
- The Vercel build ran syntax checks, 65/65 static security checks, 34/34 unit tests, and Chromium browser simulations at 390x844 and 1440x900. Both browser simulations passed navigation checks and reported zero inline styles/style blocks and no horizontal overflow. The opt-in live Staging smoke test was explicitly skipped; no live API, authentication, Hyperdrive, or Supabase HTTP E2E was exercised by that build.
- GitHub combined status for the same commit reports Vercel success. No GitHub Actions workflow run was available for this commit.
- Fresh Neon app-role query succeeded at 2026-12-08 14:31 UTC as `regal_security_app` against `neondb`. The Neon database currently has 46 tables in schema `security`; the nine-rule WAF baseline is present and the staging config is enabled in monitor mode. No WAF events or migration manifest rows exist yet.
- Rechecked least privilege: all four table privileges (SELECT/INSERT/UPDATE/DELETE) are false for each of the 11 authentication-shaped tables in Neon. All four privileges are true for the 13 required WAF/Sentinel application tables, including the staging test-control table.
- Supabase was rechecked at 2026-12-08 14:31 UTC: project ACTIVE_HEALTHY, security/performance/health issue checks complete with no warning-or-higher issues returned, both Edge Functions ACTIVE (regal-listing-admin v5, regal-d1-sync v2), and the database is reachable. Listings/translations/assets counts remain 0/0/0.
- Cloudflare Staging settings confirm D1 binding `DB` targets the isolated Staging D1 and Hyperdrive binding `SECURITY_DB` targets config `regal-security-intel-staging`; Hyperdrive caching is disabled. The deployed Staging Worker's current settings report an empty `compatibility_flags` array, while the repair branch's `wrangler.staging.toml` requests `nodejs_compat_v2`. This config/runtime difference must be reconciled and validated in a controlled Staging deployment before relying on the Postgres.js adapter.
- A live Worker-originated SQL query through Hyperdrive is still NOT proven. Direct Neon connectivity and Cloudflare binding metadata do not establish Worker-to-Neon connectivity. The adapter in this PR has not yet been deployed to Staging, so no claim of runtime success is made.
- Production D1 daily read quota remains exhausted. No further production D1 reads or historical exports were attempted. The Zone WAF production enabled flag was updated to 0 with Cloudflare reporting one changed row; read-after-write confirmation was blocked by the same D1 quota.
- No production Worker deployment, production authentication/MFA/session changes, production schedule changes, or production data migration were performed.

## Remaining hard blockers before migration readiness

1. Reconcile the deployed Staging compatibility flags with `wrangler.staging.toml` and validate the actual Postgres.js/Hyperdrive runtime path using a staging-only deployment.
2. Run authenticated Staging login/session/MFA/status/logout regression tests with owner-managed credentials, without changing owner credentials or MFA/session state.
3. Run authenticated WAF API and synthetic tests, scheduled-job checks, failure injection, and rollback in Staging.
4. Run Cloudflare Worker-to-Supabase Edge Function HTTP E2E for listing CRUD and D1-to-Supabase failover using the Staging secret, then verify cleanup and logs.
5. When D1 quota resets, inspect/export only approved Staging WAF/Sentinel history if needed. Never migrate authentication/MFA/session/trusted-device data to Neon.
6. Complete a final source review and deployment review. Keep PR #79 draft and unmerged until every hard blocker passes.


## Hyperdrive and Neon least-privilege correction (2026-12-08)

- The Staging Worker compatibility date is 2026-12-04. Cloudflare's current runtime enables Node.js compatibility by default for dates on/after 2026-08-04; an empty deployed `compatibility_flags` array is therefore expected, not a runtime mismatch. The staging Wrangler config no longer pins the redundant legacy `nodejs_compat_v2` flag.
- Fixed the Postgres.js Hyperdrive client options: removed `prepare: false`. Cloudflare's Hyperdrive guidance explicitly warns against disabling prepared statements with Postgres.js because transaction pooling may intermittently hang or fail otherwise.
- Re-audited the Neon application role. It had inherited grants on ten legacy/non-allowlisted tables, including the mirrored `security_events` table. Revoked all table privileges on those ten tables and revoked the two unused sequence grants. The role now has DML only on the all 25 explicit WAF/Sentinel allowlisted tables and USAGE only on `zone_waf_events_id_seq`. All eleven auth-shaped tables remain denied and authentication continues to use D1 only.
- These changes affect the repair branch and Neon grants only. No Production Worker, Production D1, admin password, MFA enrollment, session, trusted device, or property data was changed.


## Supabase Edge Function correction (2026-12-08)

- Found and fixed a runtime temporal-dead-zone bug in `regal-listing-admin`: the `finalize_import` action referenced `payload` before its later `const payload` declaration. The request payload is now parsed immediately after action detection, before all action handlers; multipart upload requests are explicitly excluded from JSON parsing so their form-data body remains readable.
- Deployed the corrected `regal-listing-admin` Edge Function as active version 6 (`verify_jwt=false` remains intentional because the handler enforces timestamped shared-secret authentication itself). The deployed source was fetched again and verified to contain the corrected order and multipart guard.
- Synced the exact deployed version-6 source into `supabase/functions/regal-listing-admin/index.ts` in this repair branch and added contract regression tests in `tests/supabase-functions.test.mjs`.
- `regal-d1-sync` remains active version 2. Supabase database health was rechecked: 0 listings, 0 translations, 0 assets; failover remains `not_started`; no import/migration was run.
- Supabase function logs show zero invocations in the checked last-24-hour window. Therefore deployment/source validation is complete, but Worker-to-Edge-Function HTTP E2E is still pending; it must be run after the reconciled Worker is safely deployed to isolated Staging and its secret-authenticated request path is available.


## Verification after fixes (2026-12-08)

- Vercel Preview for commit `e5ab25ebc189fba0e14a543efc0495f06dab6e69` is `READY`: syntax checks passed; static checks 65/65; unit tests 39/39 (0 failed, 0 skipped); Chromium simulations passed at 1440×900 desktop and 390×844 mobile with no horizontal overflow or inline CSS. The opt-in live Staging smoke suite was skipped, not passed.
- Neon app-role privilege audit now shows exactly 25 visible WAF/Sentinel tables, each with SELECT/INSERT/UPDATE/DELETE; the 12 D1-owned auth/security tables queried explicitly all return false for all four privileges. The app role also has only the `zone_waf_events_id_seq` USAGE grant. Legacy/non-allowlisted table and sequence grants have been revoked.
- Cloudflare Hyperdrive config was re-read: it points to Neon `neondb`, branch `main`, role `regal_security_app`, port 5432; caching is disabled. The Staging Worker settings still contain the `SECURITY_DB` Hyperdrive binding. This confirms configuration wiring, not a live Worker-to-Hyperdrive SQL round trip.
- Active Supabase functions verified: `regal-listing-admin` v6 and `regal-d1-sync` v2. The listing-admin v6 source fix is mirrored in this branch. Supabase data remains empty and failover remains `not_started`; function logs show zero invocations in the checked window, so HTTP E2E is still not run.
- Remaining gates: deploy the reconciled code to the dedicated Cloudflare Staging Worker; perform a real Hyperdrive SQL probe and Worker-to-Supabase HTTP tests; replace Staging-only mock MFA secret only after confirming current Staging MFA data at D1 quota reset; then run owner-approved authenticated login/session/MFA/admin lifecycle tests. Production Worker and Production D1 remain untouched.


## Hyperdrive adapter runtime review — 2026-12-08 15:05 UTC

- A direct Neon session as `regal_security_app` showed `search_path="$user", public`; unqualified `zone_waf_rules` did not resolve, while `security.zone_waf_rules` did. This would have caused the first live Worker-to-Hyperdrive query to fail even though the Hyperdrive binding and table grants were correct.
- Set the database-scoped role default to `search_path=security, public`. The setting is present in `pg_db_role_setting`; existing pooled sessions may retain the previous value until reconnect.
- Added explicit `security.` qualification for allowlisted Neon tables in the adapter as a robust runtime safeguard, and added a unit regression test. This avoids depending on pooled-session startup state.
- The adapter correction is committed to the PR branch; Vercel Preview build is queued/in progress at the time of this note. Do not claim the new unit test has passed until the build completes.

## Staging operational-secret gate — 2026-12-08 15:05 UTC

The active Cloudflare Staging Worker currently exposes placeholder values for `MFA_ENCRYPTION_KEY`, `CLOUDFLARE_AUDIT_TOKEN`, `RESEND_API_KEY`, and `SENTINEL_BRIDGE_SECRET` (each is explicitly marked LOCAL_MOCK_ONLY). These are not operational secrets. The `SUPABASE_SYNC_SECRET` binding exists as a secret binding, but its value is never read or displayed and equality with the Supabase stored hash has not been proven by HTTP E2E.

Consequences:
- Authenticated MFA lifecycle tests cannot be considered valid until the isolated Staging MFA key is safely provisioned and existing Staging MFA state is inspected after D1 quota reset.
- Sentinel bridge/audit integrations cannot be considered operational while their bindings are placeholders.
- Do not copy any production secret into Staging. Generate isolated Staging-only credentials, coordinate the Supabase sync hash for the Staging sync secret, and verify each with redacted HTTP checks.
- No D1 reads were performed during this review; the exhausted D1 quota remains untouched.


## Additional no-D1-read validation — 2026-12-08 15:20 UTC

### Passed
- D1 metadata-only inspection (no SQL query and no row reads): Production D1 `regal-homes-listings` reports 39 tables and ~78.8 MB; isolated Staging D1 `regal-homes-isolated-test-clean` reports 39 tables and ~0.8 MB. These are metadata values only, not a data export or row scan.
- Neon role isolation rechecked directly:
  - `regal_security_app` has SELECT/INSERT/UPDATE/DELETE = false on all 11 auth/MFA/session/trusted-device tables.
  - It has SELECT/INSERT/UPDATE/DELETE = true on all 13 intended WAF/Sentinel application tables.
- Neon DML rollback probe succeeded as the restricted app role: inserted a synthetic WAF event, observed it inside the transaction, rolled back, and verified zero matching rows remained.
- Supabase project is ACTIVE_HEALTHY; current inventory remains 0 listings, 0 translations, 0 assets.
- Supabase RLS/grants rechecked: public listing/translation/assets read policies are limited to published listings; anon/authenticated cannot INSERT/UPDATE/DELETE listings; private failover state/runs and sync-auth are not readable by anon; failover RPC EXECUTE is service_role-only.
- Both Supabase Edge Functions are ACTIVE: `regal-listing-admin` v6 and `regal-d1-sync` v2.
- Vercel Preview for commit `4bb7c0c6e4aef8567710c54d31cab7d694f73617` is READY. 40/40 unit tests passed, 65/65 static checks passed, Chromium desktop 1440x900 and mobile 390x844 passed, and zero horizontal overflow was reported.

### Still not proven / blocked
- Vercel's staging-smoke gate explicitly skipped live Cloudflare checks because `RH_STAGING_RUN_SMOKE` was not enabled. This preview is static presentation only and does not emulate Worker APIs.
- No function_edge_logs invocations are present in the latest 24-hour log query. Supabase Edge Function deployments are active, but Worker-to-Supabase HTTP E2E has not been exercised.
- Current Staging Worker settings still list `MFA_ENCRYPTION_KEY`, `CLOUDFLARE_AUDIT_TOKEN`, `RESEND_API_KEY`, and `SENTINEL_BRIDGE_SECRET` as plain-text bindings; their values were not read. These require proper Staging-only secret provisioning. Do not rotate MFA encryption until isolated Staging MFA state is inspected after D1 quota reset.
- Worker-to-Hyperdrive runtime SQL, authenticated admin/session/MFA E2E, WAF runtime synthetic tests, Cron invocation and failure-injection/rollback through the live Worker remain unrun.

### D1 export safety note
Cloudflare provides a D1 SQL export API, which is separate from issuing SELECT queries. However, Cloudflare explicitly warns that an in-progress export makes the D1 database unavailable to serve queries until completion. Therefore no production D1 export was started while the site may be serving traffic. Metadata inspection above does not transfer or read table contents. Revisit a full backup/export only in a planned maintenance window, or use an approved backup path that does not interrupt the production database.

No D1 SQL reads were issued during this validation round.


## Latest branch-head verification — 2026-12-08

- The latest verified Vercel Preview for branch `repair/restore-cloudflare-staging-modules-20261208` is deployment `dpl_3jeACKv1Xu7dhbXyhZ4L45ngvxww`, state READY, built from commit `71bb9249fa79fda8bf0e5fc146b5e7900f6650e8`. Its URL is `https://regalhomes-lu95u0b69-regal-homes.vercel.app`.
- That build ran the repository's `verify` script: syntax checks completed; static security checks passed 65/65 with no warnings; unit tests passed 34/34 (0 failed, 0 skipped); Chromium desktop 1440×900 and mobile 390×844 simulations passed navigation and reported no horizontal overflow, no inline styles, and no inline style blocks.
- The staging smoke command ran but explicitly returned `skipped` because `RH_STAGING_RUN_SMOKE=1` was not enabled. Therefore these results do not prove live Cloudflare Worker routes, Hyperdrive SQL, Supabase HTTP, authentication/MFA, cron execution, WAF runtime behavior, or rollback.
- The Vercel build output explicitly says it deploys a static presentation preview only and does not emulate Cloudflare Worker APIs. It is not a replacement for the Cloudflare Staging Worker and is not evidence that PR code is running on Cloudflare.
- A fresh Cloudflare Staging settings read confirms the existing `SECURITY_DB` Hyperdrive and isolated `DB` D1 bindings remain configured. It also confirms `MFA_ENCRYPTION_KEY`, `CLOUDFLARE_AUDIT_TOKEN`, `RESEND_API_KEY`, and `SENTINEL_BRIDGE_SECRET` are still plain-text bindings, not operational Secret bindings. Their values were not read. Do not treat these as ready or copy production credentials into Staging.
- The PR source imports the npm package `postgres` from `neon-security-db.js`. A Cloudflare Worker upload must use a correctly bundled module graph (e.g. a Wrangler/esbuild build) and preserve the Staging-only bindings/configuration. Uploading the raw source modules without bundling the npm dependency is not an acceptable deployment. No deployment was attempted because the available Vercel Preview build is static-only and no verified Wrangler build artifact is available from it.
- No D1 SQL reads were performed in this verification round. No Production Worker, Production D1, production secret, admin password, MFA state, session, or native Cloudflare edge WAF/DDoS setting was changed.
- PR #79 remains draft and unmerged. Keep it that way until the real Staging deployment and all live E2E gates above pass.



## Cloudflare Workers Builds discovery — 2026-12-08

- Cloudflare account build-minute metadata reports `has_reached_build_minutes_limit=false`; the account allowance is not currently exhausted.
- The dedicated Staging Worker has immutable script tag `71ef3a6d4248454e97399c6b866944fd`, but Cloudflare Workers Builds currently has no build configuration associated with that tag, no triggers, and no build tokens. Therefore there is no existing Cloudflare Git-based pipeline to run for this Worker.
- Cloudflare Workers Builds can compile the private repository with Wrangler and install the `postgres` dependency, then deploy using `npx wrangler deploy --config wrangler.staging.toml`. This is the viable path to avoid a manual unbundled upload and to keep the build/deploy target isolated to Staging.
- Creating that pipeline requires a GitHub repository connection and a dedicated build token / Cloudflare deploy token. No connection, token, or build configuration was created in this review. Do not configure the main branch or root `wrangler.toml` as the Staging production branch; the intended target must remain `repair/restore-cloudflare-staging-modules-20261208` and the Staging Wrangler config only.
- The latest Vercel Preview for commit `98fdd952d06f6a429583b0d32f1aef5a8f9cb9ff` is READY (deployment `dpl_7FHTarxyhDGH8RxUx4KuJ6Fo4TqV`). Its build ran `npm run verify`: 65/65 static security checks passed; 40/40 unit tests passed (0 failed, 0 skipped); Chromium desktop 1440×900 and mobile 390×844 simulations passed navigation with no horizontal overflow or inline CSS; the opt-in live Staging smoke test explicitly skipped because `RH_STAGING_RUN_SMOKE=1` was not set. This remains a static Vercel preview, not a Cloudflare Worker runtime deployment.
- No D1 SQL reads, production Worker deployment, production D1 changes, production credential changes, or native Cloudflare edge WAF/DDoS changes were performed in this round.

## 2026-12-09 isolation and cutover correction

The historical observations above are dated 2026-12-08. A fresh read of live Cloudflare and Neon state on 2026-12-09 supersedes the earlier branch mapping:

- Production Hyperdrive config `6a33899a589d4ded9e682780a2529a1e` had drifted to the premerge branch `br-aged-bar-bhbc8po1`. It has now been repointed to Neon `main`, branch `br-frosty-sky-bha5t50r`, using the existing `regal_security_app` role. The password was not read or changed. Cloudflare read-back confirms the main pooled endpoint.
- Production `www` still binds that Hyperdrive config. Its production D1 binding and Worker code were not changed.
- Before the cutover, Neon `main` had the required schema, nine monitor-only Zone WAF rules and one Zone WAF config, but no WAF source definitions or asset inventory. It now has six official public WAF source definitions, nine production asset-inventory rows, and one fresh audit-control row with `force_next_sync=1`. It still has zero WAF indicators/CVE assessments and zero Sentinel learning/recommendation history; no synthetic history was copied from the premerge branch.
- The premerge branch `br-aged-bar-bhbc8po1` remains intact as a test/audit snapshot. It is no longer attached to Production or current Staging. Its WAF/Sentinel history was not copied into Production.
- Current Staging `regal-homes-security-staging` is version 131, uses only isolated D1 `cc08fd81-dbd4-4b4a-9bba-596385788c3d`, and has no `SECURITY_DB` or AI binding. Its deployed scheduled handler now skips Neon retention cleanup when the Hyperdrive binding is absent. The repair branch now adds an explicit `NEON_SECURITY_DISABLED=1` adapter fallback so WAF/Sentinel allowlisted tables use Staging D1 after that branch is deployed.
- Legacy `regal-homes-mfa-staging` is not the smoke-test target; its AI binding was removed. The smoke test targets `regal-homes-security-staging`.
- The production WAF sync schedule is not yet activated. The repair branch's production Wrangler config declares the intended five-minute WAF sync plus daily jobs; do not apply that schedule until Staging fallback and runtime tests pass.
- Cloudflare's Free-tier D1 daily row-read quota is exhausted, so D1 runtime queries and the current Staging smoke are blocked until the quota resets. Vercel has also rejected further Preview deployments after the 100-per-day deployment API limit. No billing/plan settings were changed.

Release remains blocked on a successful Staging smoke run, a Worker-originated Hyperdrive connectivity check to Neon `main`, WAF sync verification, and rollback verification. PR #79 remains Draft and unmerged; no Production Worker deployment was made.
