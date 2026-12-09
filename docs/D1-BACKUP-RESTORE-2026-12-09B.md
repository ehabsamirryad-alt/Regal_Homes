# Production D1 backup and isolated restore — 2026-12-09B

## Result

<badge>Verified</badge> The production D1 export was encrypted, uploaded to private Neon Object Storage, read back, decrypted, and restored into a separate EU D1 database. A fresh export from the restored database was byte-for-byte identical to the original production export.

- Source database: `regal-homes-listings` — `5822c8df-b109-411d-9832-e8ddfaab24cf`
- Restore database: `regal-prod-restore-final-20261209` — `c7f61666-07f1-48e5-b0c1-ce6fe51c72b8`
- Neon branch/bucket: `regal-security-premerge-test-20261209` / `regal-homes-d1-backups`
- Application tables: 39
- Total rows: 78,674
- SQLite schema objects: 68
- Original export: 86,322,111 bytes, SHA-256 `120c194d06a7ff7d4d38e1b51542effc435411a3136203465781fdace160106c`
- Restored D1 export: same byte count and same SHA-256.

## Stored objects

All objects are private. Only the encrypted SQL dumps and non-secret manifest are in Neon Object Storage.

| Object | Bytes | Purpose |
|---|---:|---|
| `production/2026-12-09B/regal-homes-production-20261209B.sql.aesgcm` | 86,322,150 | Canonical encrypted export |
| `production/2026-12-09B/regal-homes-production-20261209B.restore-compatible.sql.aesgcm` | 86,580,025 | Encrypted import-compatible SQL |
| `production/2026-12-09B/manifest.json` | 3,671 | Hashes, import/restore evidence, key reference |

Encryption: AES-256-GCM with header `REGALD1GCM1`, 12-byte random IV, 16-byte authentication tag, then ciphertext. The key is stored separately as Vercel sensitive environment variable `REGAL_PROD_D1_BACKUP_AES_KEY_20261209B`. Never put the key in Git, a manifest, or the Neon bucket.

## Root cause and repair

Cloudflare D1 import rejected the canonical SQL with `SQLITE_TOOBIG` because 14 individual INSERT statements for `sentinel_daily_reports` and `sentinel_retention_archive` contained 23 oversized JSON text values (some INSERT lines were 384,088 characters). The overall dump size was not the cause.

The transformer in `scripts/d1-restore-compatible.mjs`:
1. Leaves normal SQL statements unchanged.
2. Replaces each oversized text value with an empty string in its original INSERT.
3. Reconstructs the exact value with bounded `UPDATE column = column || 'chunk'` statements (2,048 Unicode code points per chunk).
4. Fails closed if an oversized statement is not a single-row INSERT with `id` as its first key.

For this run it transformed 14 INSERT statements, 23 text fields, and generated 1,991 chunked updates. The transformed SQL was validated against the canonical SQL with `scripts/verify-sql-dump-parity.py`: both SQLite databases passed `integrity_check`, had zero foreign-key violations, identical schema, and identical per-table row hashes.

## Restore evidence

- D1 import completed: 80,739 statements; 314,979 rows written including index effects; database size 77,561,856 bytes.
- Restored target: 39 application tables and 78,674 rows.
- Fresh export of the restored target: 86,322,111 bytes and exactly the canonical SHA-256/MD5. This verifies all restored D1 data and schema against the source export, not just selected row counts.
- The target remains isolated and is not bound to the public Worker.

## Operational cautions

- D1 export/import temporarily blocks queries to the database being processed. Production queries were checked after export and remained available.
- This restore test did not change production D1 rows, the `www` Worker code, or its bindings.
- This backup/restore validation does not complete the application Neon cutover. The live Worker still writes several Sentinel/WAF paths to D1; those require a separately staged code migration.
- Do not use the restore target as a public staging database because it contains a production snapshot including admin/session-related records.

## Repeatable local verification

```bash
node scripts/d1-restore-compatible.mjs source.sql restore-compatible.sql
python3 scripts/verify-sql-dump-parity.py source.sql restore-compatible.sql
```
