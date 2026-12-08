# REGAL HOMES — Staging Backup, Restore & Operations Runbook

**Status date:** 2026-12-09  
**Scope:** isolated staging backup system only. This document is an implementation handoff; it is not approval to change Production.

## 1. Safety boundary

- Production Worker: `https://www.regalhomes.workers.dev/`
- Production D1: `regal-homes-listings` — `5822c8df-b109-411d-9832-e8ddfaab24cf`
- Staging D1: `regal-homes-mfa-staging` — `52d73200-0e06-4215-97b4-cbd913121188`
- Dedicated restore target: `regal-restore-drill-empty-20261209b` — `a7b29750-4ccf-44e5-854d-c2a16b5d0ac8`
- The restore target was created as a new D1 database and its initial SQLite catalog query returned only SQLite's internal sequence table. No import has been run.
- Do not point the runner at the Production D1 UUID. The active Vercel runner is hard-pinned to the Staging UUID and the environment variable `D1_DATABASE_ID` is Preview-only.
- No Production D1 data, schema, index, or listing records were modified. On 2026-12-09, the Production Worker's two Cron triggers were intentionally removed as a temporary pause; see the D1 read-budget incident section below.

## 2. Verified encrypted backup

A Staging export was previously completed and verified end-to-end:

- Source: `regal-homes-mfa-staging`
- Blob store: private Vercel Blob store `regal-d1-backups`, region `fra1`
- Object: `staging/regal-homes-mfa-staging/d1-2026-12-08T22-27-54-488Z.rhdb`
- Plain SQL size: 157,849 bytes
- Encrypted object size: 178,104 bytes
- Envelope: `RHDB1` + 12-byte IV + 16-byte AES-GCM tag + ciphertext
- AES-GCM authenticated decryption: PASS
- Blob readback byte-for-byte comparison: PASS
- SHA-256 of decrypted SQL: `572e9f8505d40399a4990a1b09b972bab1433a17f0e630ea3880d7bd55d109f1`
- Schema presence checks for `listings`, `admin_sessions`, and `security_events`: PASS
- Blob listing/readback: PASS
- Production touched: NO
- Restore performed: NO

A second, older object of approximately 87 MB exists in the Blob store, but its source, contents, integrity, and Production relationship have not been verified. Do not treat it as a valid Production backup and do not delete it without a separate review.

## 3. Vercel runner — environment isolation and deployment

Project: `regal-backup-runner`  
Project ID: `prj_0TyXnRG5Cr9sCSZOlx5t9wQID0Ku`  
Latest Staging deployment: `dpl_GvCJjfLSyxmRpu2x89xeE6eEshMm`  
Latest deployment state: `READY`  
Region: `fra1`

Environment corrections applied:

- Active `D1_DATABASE_ID`: Preview only; Staging D1 UUID.
- Active `REGAL_D1_EXPORT_TOKEN`: Preview only; Sensitive.
- Active `BACKUP_ENCRYPTION_KEY`: Preview only; Sensitive.
- Active `CRON_SECRET`: Preview only; Sensitive; rotated to a new high-entropy secret shared with the isolated Cloudflare scheduler.
- `BLOB_READ_WRITE_TOKEN`: Preview only; Sensitive.
- Legacy copies of `REGAL_D1_EXPORT_TOKEN`, `BACKUP_ENCRYPTION_KEY`, and `CRON_SECRET` formerly targeted at Production were moved to Development and changed to Sensitive. They are not Production variables.
- A post-change environment audit showed no `securityIssues` flags on the listed runner variables.
- No secret values belong in this repository, logs, tickets, or this runbook.

The latest Staging deployment was redeployed after the secret rotation and reached `READY`. The runner's unauthenticated `/run` and `/inspect` routes previously returned HTTP 401 before the rotation. A fresh end-to-end authenticated invocation has not yet been observed.

A current runtime-log query for the last 50 minutes returned one informational request against an earlier deployment, not a backup-run confirmation. Vercel Hobby does not retain runtime logs for a 24-hour window; use the persisted Cloudflare scheduler logs as the primary scheduled-run evidence.

## 4. Cloudflare scheduled runner

A separate Worker was created solely to schedule the Vercel Staging runner:

- Worker: `regal-backup-scheduler-staging`
- Account: `42eb84cda28788392a3b38a684fd16cb`
- Secret binding: `CRON_SECRET` (secret text; value intentionally not documented)
- Schedule: `15 2 * * *` — daily at 02:15 UTC (04:15 Egypt local time, UTC+2)
- Scheduler calls the fixed Vercel Staging alias `https://regal-backup-runner-regal-homes.vercel.app/run` using POST + Bearer authorization.
- The Vercel runner itself remains pinned to Staging D1. The scheduler has no Production D1 binding and no Production credentials.
- Cron schedule readback: PASS.
- Secret binding presence/type readback: PASS.
- Worker observability enabled; invocation logs enabled and persisted; query strings redacted.
- Logpush remains disabled.
- `workers.dev` public subdomain remains disabled; the scheduled handler does not require a public HTTP endpoint.
- The first scheduled execution and its success/failure log are still pending. Do not describe the schedule as operationally proven until that first run is inspected.

The 02:15 UTC schedule intentionally starts after Cloudflare's D1 free-tier daily limit reset at 00:00 UTC, leaving a buffer before the backup attempt. This buffer alone does not guarantee success if Production consumes the account-wide allowance again.

## 5. Restore drill — blocked, not passed

A D1 operation returned numeric error `7500`. This code is a generic D1 error and is not proof that the daily row-read limit was exhausted. Cloudflare's current debugging guide says the full error text is required to distinguish a platform failure from a SQLite error. The full original error text/Ray ID was not retained in the runbook, so the cause remains unconfirmed. No paid plan upgrade was made.

The dedicated restore target `regal-restore-drill-empty-20261209b` was confirmed with `num_tables=0` and `file_size=12,288` bytes. Separately, a database named `regal-homes-restore-verification-20261209` (`0c9f373c-ab65-4dae-b4e5-7e7fee8e8bcd`) exists, created 2026-12-08 22:30:14 UTC, with 22 tables and 344,064 bytes — matching the Staging database's reported 22 tables and 344,064 bytes. D1 usage analytics show 1,490 rows written to that database in the window, suggesting it may already contain a restored snapshot. This is only a candidate restore; it has not passed schema/row-count/integrity comparison and must not be treated as accepted until verified. Do not delete either database.

Before import:
1. Wait for the daily quota reset.
2. Recheck the restore target is empty using the least expensive catalog query possible.
3. Reverify the encrypted object, authenticated decryption, and SHA-256.
4. Import only to the dedicated restore target.
5. Run the required post-restore checks and record evidence.

Required restore acceptance checks:
- schema/table inventory comparison
- selected core table row-count comparison against the source snapshot metadata
- `PRAGMA quick_check`
- `PRAGMA foreign_key_check`
- test application reads against the isolated restore DB
- record the import ID, timestamps, counts, and hashes
- leave the restore DB isolated; do not bind it to the live Worker

## 6. Remaining work before phases 1–3 can be marked complete

### Phase 1 — Restore
- Recheck empty restore target after quota reset.
- Restore the verified encrypted Staging snapshot.
- Compare schema, selected row counts, integrity checks, and application-level reads.
- Add a negative test proving a corrupted/tampered encrypted object is rejected.
- Preserve the Production boundary.

### Phase 2 — Backup system
- Run one scheduled backup after the quota reset and verify a new Blob object.
- Verify decryption and hash readback on that new object.
- Define and implement retention only after object identity is clear.
- Inspect the older 87 MB object separately; never assume it is a valid snapshot.
- Document key custody and recovery. Never rotate the encryption key without retaining the prior key for all retained backups.

### Phase 3 — Scheduling and monitoring
- Inspect the first Cloudflare Cron execution logs.
- Confirm the runner returned success and that the new Blob object exists.
- Add a failure notification destination after an approved recipient/channel is available.
- Add a documented manual recovery procedure for missed or failed scheduled runs.
- Verify duplicate invocation safety before increasing schedule frequency.
- Keep the schedule daily; no paid Vercel add-ons are required for the Cloudflare Cron trigger.

## 7. Operational constraints and handoff

- A D1 numeric error `7500` occurred; this is not, by itself, a daily quota error. The full error text is required for diagnosis. Free-tier daily row-read/write limits are a separate condition and reset at 00:00 UTC.
- Vercel's Hobby plan is restricted to personal/non-commercial use. Treat the Vercel runner as a temporary isolated staging tool only; do not rely on Hobby for commercial production operation. Prefer moving the runner into Cloudflare Workers before commercial production integration.
- No Vercel paid add-on, Vercel plan upgrade, Cloudflare paid plan upgrade, or Production migration was performed.
- This runbook describes only the backup/restore/scheduler work. It does not certify the main REGAL HOMES Worker, admin MFA/RBAC, Sentinel dashboard, WAF, or public viewer as production-ready.
- Do not merge this staging work into the main production branch until restore and scheduled-run acceptance checks pass and a separate integration review approves the exact D1/Worker bindings.

## 8. D1 read-budget incident found during this continuation

D1 Insights (analytics API, not a D1 SQL scan) was used to attribute usage for 2026-12-08 00:00 UTC through 2026-12-09 00:00 UTC:

- Production `regal-homes-listings`: 732,508,997 reported rows read.
- The top query was `UPDATE waf_intel_indicators SET severity=COALESCE(?,severity),confidence=95,updated_at=? WHERE indicator_type='cve' AND indicator_value=?`.
- That query ran 35,679 times and accounted for 705,766,895 rows read, 35,907 rows written, and about 135.5 seconds of SQL execution time.
- This is consistent with repeated large/full scans on the filtered columns and is a significant read-amplification issue. It could consume a Free-tier allowance if the account is on Workers Free, but the analytics figure alone does not prove plan tier or explain the separate `7500` error.
- Staging D1 usage in the same window was only 1,371 rows read. The restore target showed two rows read by its one catalog check.
- D1 Insights AI is disabled (`ai_enabled=false`). A later sample from 2026-12-08 22:00 UTC to the inspection time showed only 249 Production rows read across 77 queries; the high-read UPDATE was not among the recent top queries. This suggests the earlier burst may have subsided, but it does not guarantee the next backup window.
- On Workers Free, the daily read/write limits are account-wide; repeated Production scans could prevent Staging backup and restore operations even when Staging itself uses very few rows. The full `7500` message explicitly identifies the Free-tier daily row-read limit as exhausted.
- Production Worker version 299 changed the hot CVE indicator update to exact `indicator_id` lookups; version 300 gated one-time audit/report work; version 301 moved the daily WAF sync to 00:15 UTC. The exact-key change is deployed but has not yet passed a controlled post-fix NVD sync acceptance test.
- On 2026-12-09, `zone_waf_config.enabled` was confirmed as `0` (`mode='monitor'`), and both Production `www` Cron triggers (`15 0 * * *` and `*/5 * * * *`) were removed. A schedule readback confirmed `schedules: []`.
- This pauses scheduled WAF intelligence sync, periodic WAF audit/report processing, and Sentinel firewall maintenance/automatic blocks. Admin login, MFA, session checks, CSRF, request rate limiting, and normal site handling remain enabled.
- No Production D1 data, schema, index, or listing records were modified. The only Production change in this pause was removal of the two Cron triggers.

See [D1_READ_BUDGET_REMEDIATION.md](D1_READ_BUDGET_REMEDIATION.md) for the incident evidence and staging-safe remediation plan.


## 9. Temporary Production WAF/automation pause — 2026-12-09

- The Production Worker is `www`, bound to Production D1 `regal-homes-listings`.
- Production `zone_waf_config` was read successfully and returned `enabled=0`, `mode='monitor'`; the global application WAF was already disabled.
- Before the pause, Worker `www` had Cron triggers `15 0 * * *` (daily WAF intelligence sync) and `*/5 * * * *` (one-time WAF audit/report flag checks plus Sentinel firewall maintenance).
- Both schedules were removed using the Cloudflare Worker Schedules API. A subsequent GET readback returned `schedules: []`.
- This pauses scheduled WAF/CVE intelligence, WAF audit/report automation, and Sentinel scheduled firewall cleanup/automatic blocking.
- Baseline request security was deliberately preserved: admin authentication, MFA, session validation, CSRF, and request rate limiting were not disabled.
- Production D1 data, schema, indexes, and listings were not modified. The only Production change was removing those two Cron triggers.
- Do not restore any WAF/Sentinel cron trigger until the exact-key update, conditional/no-op write optimizations, isolated performance tests, and explicit owner approval are complete.
