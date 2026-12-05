# REGAL HOMES security audit — 2026-12-05

This file records the scope of a non-destructive audit run.

- Production checks are limited to the signed GitHub OIDC L1/L2 smoke suite.
- No production create/update/delete requests, credential guessing, rate-limit exhaustion, MFA changes, trusted-device revocation, alert resets, database writes, or load/DoS tests are permitted.
- Deeper L3–L5 probes are restricted to an isolated local/staging Worker and must not target production.
- D1 integrity and row-count checks are read-only.
