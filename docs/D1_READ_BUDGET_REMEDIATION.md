# REGAL HOMES — D1 Read-Budget Incident & Remediation Plan

**Date:** 2026-12-09  
**Scope:** D1 usage investigation supporting backup/restore phases 1–3. This is an investigation and staging-safe remediation plan, not authorization to modify Production.

## Executive finding

Cloudflare D1 Insights identified a severe read-amplification pattern in the Production database:

- Database: `regal-homes-listings` (`5822c8df-b109-411d-9832-e8ddfaab24cf`)
- Measurement window: 2026-12-08 00:00 UTC through 2026-12-09 00:00 UTC
- Query: `UPDATE waf_intel_indicators SET severity=COALESCE(?,severity),confidence=95,updated_at=? WHERE indicator_type='cve' AND indicator_value=?`
- Executions: **35,679**
- Rows read: **705,766,895**
- Rows written: **35,907**
- Total SQL duration: approximately **135,505 ms**

This query alone accounts for the overwhelming majority of the reported Production row reads. Its predicate filters by `indicator_type` and `indicator_value`; the observed scan volume is consistent with repeated full/large scans rather than indexed point lookups. The exact existing index inventory and query plan have not been read because we are preserving the Production boundary and avoiding extra D1 SQL.

A later D1 Insights sample covering 2026-12-08 22:00 UTC to the time of inspection showed only 249 Production rows read across 77 queries; the high-read UPDATE was not among the recent top queries. This suggests the large burst may have subsided by that later sample, but it does not prove the next scheduled backup window will remain below the account limit.

Other Production queries in the full-day window also scan WAF intelligence and CVE assessment tables, but none approaches the volume of the update above.

## Confirmed cause of the current D1 failure

On 2026-12-09, a Production D1 query returned numeric code `7500` with the complete message: **“Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.”** This specific failure is therefore confirmed as the Free-tier daily row-read quota being exhausted; the code number alone is not sufficient, but the full message is decisive. The first diagnostic query returned one row, and the next four diagnostic SQL requests failed with the same quota message. No further SQL retries were made.

## Account-wide quota implications

- Cloudflare's Workers Free D1 allowance is 5 million rows read per day and 100,000 rows written per day.
- The Free-tier read/write counters are account-wide and reset at 00:00 UTC.
- When the daily limit is exceeded, D1 queries fail until reset; stored data is not deleted.
- The 705.8 million observed reads are analytics evidence, not proof of the account's plan tier or of the cause of the separate 7500 error.
- If this account is on Workers Free, that measured read volume would be far above the daily included allowance; if it is on Workers Paid, the billing model is different.
- D1 Insights/Analytics endpoints were used for this investigation; no additional SQL query was sent to Production.
- D1 Insights AI is disabled (`ai_enabled=false`).

## Root cause and mitigation status

The live Production Worker is `www`, with its D1 binding pointed at `regal-homes-listings`. Its deployed version history shows:
- Version 299, deployed 2026-12-08 19:01 UTC: hotfix changed the high-read CVE indicator UPDATE from the non-key predicate `indicator_type='cve' AND indicator_value=?` to exact `indicator_id=?` lookups.
- Version 300, deployed 19:02 UTC: one-time WAF audit/report work was gated by explicit database flags rather than being eligible to run as routine five-minute work.
- Version 301, deployed 19:04 UTC: daily WAF intelligence sync was scheduled for 00:15 UTC.

The currently deployed `waf-audit.js` confirms the indicator updates now use `WHERE indicator_id=?`. D1 Insights for 2026-12-08 19:05–24:00 did not list the old `indicator_type/indicator_value` UPDATE among the top queries. This is encouraging but is not a full controlled re-run of the NVD sync, so it is not a complete performance acceptance test.

Additional code-level inefficiencies remain to be addressed in an isolated candidate before re-enabling the job:
1. `buildCveAssessmentStatements` still emits two indicator UPDATE statements per CVE; the NVD indicator update duplicates the NVD upsert already performed by `runWafIntelReferenceSync`. Remove the redundant update and make the CISA indicator update conditional on a real change.
2. Add a no-op guard to the CVE assessment `ON CONFLICT DO UPDATE` so identical assessment data does not rewrite rows every run.
3. Change `markCisaKevIds` from resetting every CVE assessment row to resetting only rows currently marked `cisa_kev=1`, then mark the current feed IDs.
4. Verify primary-key/index definitions and `EXPLAIN QUERY PLAN` on an isolated database before any production SQL change. The composite `(indicator_type, indicator_value)` index is not automatically required now that the hot query uses the `indicator_id` key; do not create it blindly.
5. After isolated tests, measure `rows_read`, `rows_written`, and execution count for a controlled sync. Do not re-enable automatic sync until acceptance thresholds are met.

## Temporary Production pause applied 2026-12-09

- `zone_waf_config` was read from Production and reported `enabled=0`, `mode='monitor'`. The global application WAF was already disabled in the admin configuration.
- The Production Worker `www` previously had two Cron triggers: `15 0 * * *` and `*/5 * * * *`.
- Both Cron triggers were removed through the Worker Schedules API. A readback confirmed `schedules: []`.
- This pauses scheduled WAF intelligence sync, five-minute WAF audit/report flag processing, and the Sentinel firewall maintenance/automatic block job. No more scheduled WAF/CVE work will run from `www` until a reviewed schedule is restored.
- Admin login, MFA, session validation, CSRF protections, request rate limiting, and normal site request handling were deliberately left intact. Do not disable these baseline controls as part of the WAF pause.
- No Production D1 data, schema, index, or listing records were changed. The only Production change in this pause was removal of the two Cron triggers.

## Safe re-enable gate

Keep the Production Cron schedule empty and global WAF disabled until:
1. The isolated code candidate passes unit/integration tests for indicator updates, CVE assessment no-op behavior, and CISA flag reconciliation.
2. The isolated database proves the exact-key lookup plan and low rows-read/rows-written per processed CVE.
3. A controlled sync passes without quota exhaustion and without repeated no-op writes.
4. The admin page clearly reports the paused state and a rollback schedule is documented.
5. The owner explicitly approves re-enabling the Production WAF/automation.

## Backup/restore protection

- Do not repeatedly retry D1 export/import/query operations after an error without first identifying whether it was quota, platform, SQL, or authorization related.
- Use D1 Insights/Analytics for usage attribution without issuing table scans.
- The restore target remains `regal-restore-drill-empty-20261209b` (`a7b29750-4ccf-44e5-854d-c2a16b5d0ac8`), with metadata reporting `num_tables=0`.
- Before import, recheck that target is empty, reverify the encrypted object, and import only to that target.
- The separate Staging backup scheduler is set for 02:15 UTC. The first run has not yet been observed. This schedule is separate from the Production `www` Worker, whose Cron triggers are currently removed.

## Current Production safety boundary

No Production SQL, index, Worker code, or listing data was modified. The Production `www` Worker Cron triggers were intentionally removed as a temporary safety pause; this is the only Production change described here. No schema migration or index change was applied.
