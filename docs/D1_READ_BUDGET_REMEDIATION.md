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

## Important correction: D1 error 7500 is not proof of quota exhaustion

An earlier runbook version incorrectly treated the numeric D1 error code `7500` as proof that the daily row-read limit had been reached. Cloudflare's current D1 debugging documentation defines 7500 as a generic D1 error that can indicate a platform failure or SQLite error. The full error message is needed to identify the cause.

The daily Free-tier read/write limit is a separate error message. Therefore:
- The earlier `7500` response must be investigated from its complete error text and Ray ID/log context if available.
- Do not assume waiting until midnight will resolve a 7500 error.
- For a transient 7500 platform error, follow Cloudflare's guidance: check service status and retry with backoff only when the operation is safe and idempotent.
- A true daily quota error should explicitly state that the account exceeded the Free-tier daily row-read or row-write limit.

## Account-wide quota implications

- Cloudflare's Workers Free D1 allowance is 5 million rows read per day and 100,000 rows written per day.
- The Free-tier read/write counters are account-wide and reset at 00:00 UTC.
- When the daily limit is exceeded, D1 queries fail until reset; stored data is not deleted.
- The 705.8 million observed reads are analytics evidence, not proof of the account's plan tier or of the cause of the separate 7500 error.
- If this account is on Workers Free, that measured read volume would be far above the daily included allowance; if it is on Workers Paid, the billing model is different.
- D1 Insights/Analytics endpoints were used for this investigation; no additional SQL query was sent to Production.
- D1 Insights AI is disabled (`ai_enabled=false`).

## Staging-safe remediation candidate

Candidate migration, **not applied**:

```sql
CREATE INDEX IF NOT EXISTS idx_waf_intel_indicators_type_value
ON waf_intel_indicators(indicator_type, indicator_value);
```

Why this candidate: it matches the equality predicate used by the high-volume UPDATE. Before applying it anywhere, verify whether an equivalent index already exists and inspect the query plan using a representative isolated database that contains the same schema and realistic data volume. Compare rows_read before and after. Do not create a duplicate or run this against Production without a separately reviewed migration and explicit approval.

Further follow-up:
1. Inspect the deployed Worker source that issues this UPDATE and identify why it executed 35,679 times in the measurement window.
2. Add deduplication/batching so the same CVE value is not repeatedly updated when no state change is needed.
3. Confirm the composite index and query plan in a dedicated isolated copy.
4. Measure rows_read per execution and daily total after the fix.
5. Preserve the full error text and Ray ID for the earlier 7500 failure; determine whether it was platform-side, SQLite, or another D1 failure.
6. Only then prepare a separate Production migration and deployment plan.

## Backup/restore protection

- Do not repeatedly retry D1 export/import/query operations after an error without first identifying whether it was quota, platform, SQL, or authorization related.
- Use D1 Insights/Analytics for usage attribution without issuing table scans.
- The restore target remains `regal-restore-drill-empty-20261209b` (`a7b29750-4ccf-44e5-854d-c2a16b5d0ac8`), with metadata reporting `num_tables=0`.
- Before import, recheck that target is empty, reverify the encrypted object, and import only to that target.
- The scheduled backup is set for 02:15 UTC. The first run has not yet been observed. The schedule follows the daily reset but cannot guarantee success if the account reaches a real row-read limit or D1 has a platform-side failure.

## Current Production safety boundary

No Production SQL, index, Worker code, schedule, or data was modified during this investigation. The index above is a proposed migration only. Do not merge this document or a future migration as a substitute for the required review.
