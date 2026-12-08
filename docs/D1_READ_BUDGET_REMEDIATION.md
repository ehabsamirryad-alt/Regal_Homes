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

This query alone accounts for the overwhelming majority of the reported Production row reads. Its predicate filters by `indicator_type` and `indicator_value`; the observed scan volume is consistent with repeated full/large scans rather than indexed point lookups. The exact existing index inventory and query plan have not been read because the D1 daily limit was already exhausted and Production must remain untouched during this restore drill.

Other Production queries in the same window also scan WAF intelligence and CVE assessment tables, but none approaches the volume of the update above.

## Account-wide quota implications

- Cloudflare's Workers Free D1 allowance is 5 million rows read per day and 100,000 rows written per day.
- The free-tier read/write counters are account-wide and reset at 00:00 UTC.
- When the daily limit is exceeded, D1 queries fail until reset; stored data is not deleted.
- The 705.8 million observed reads are analytics evidence, not a reason to run more diagnostic SQL against D1.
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
5. Only then prepare a separate Production migration and deployment plan.

## Backup/restore protection

- Do not repeatedly retry D1 export/import/query operations while the account is over the daily limit.
- Use D1 Insights/Analytics for usage attribution without issuing table scans.
- The restore target remains `regal-restore-drill-empty-20261209b` (`a7b29750-4ccf-44e5-854d-c2a16b5d0ac8`), initially confirmed to have zero user tables.
- Before import, recheck that target is empty after the reset, then import only to that target and run the acceptance checks in `BACKUP_OPERATIONS_STAGING.md`.
- The scheduled backup is set for 02:15 UTC, after the daily reset, but the first run has not yet been observed. A reset alone does not guarantee the account will remain below its quota if the Production workload repeats the high-read query.

## Current Production safety boundary

No Production SQL, index, Worker code, schedule, or data was modified during this investigation. The index above is a proposed migration only. Do not merge this document or a future migration as a substitute for the required review.
