# REGAL HOMES security lab operating model

## Isolation guarantees
- The dynamic lab runs a local Worker bound only to 127.0.0.1 and a local D1 emulator.
- The database starts from the latest authenticated encrypted backup, then removes production sessions, trusted devices, MFA material, visitor history, security events, and admin settings.
- L8 seeds a new ephemeral admin password, TOTP secret, recovery codes, and encryption key on the GitHub runner. These values are stored only in mode-0600 temporary files and are never printed in logs or sent to Cloudflare.
- The local Worker receives only the synthetic MFA encryption key through a process-local Wrangler variable.
- No production Worker/D1 mutation, login attempt, or security event is part of the lab.

## Coverage
- L0: backup authentication, sanitizer, SQLite integrity and foreign-key checks.
- L1-L5: existing security regression and authorization checks.
- L6: bounded input fuzzing for injection, reflection, traversal, encoding and malformed input.
- L7: bounded read-only resilience and anonymous authorization checks.
- L8: synthetic password login, cross-origin mutation rejection, mandatory MFA challenge, invalid/valid/replayed TOTP, cookie flags, trusted-device binding, authenticated admin access, MFA status, listing validation plus create/read/update/delete, anonymous mutation denial, logout revocation, and one-time recovery-code acceptance/replay rejection.
- Source audit: Semgrep community rules refreshed at run time and zizmor workflow review.
- Dependabot: weekly GitHub Actions dependency update proposals with a seven-day cooldown.
- Safe autofix proposals: daily Semgrep ERROR-level deterministic autofixes; a draft PR is created only after isolated regression checks pass.

## Daily learning and improvement
The lab does not train a model on production secrets or silently rewrite its own security policy. It improves through versioned test cases, new scanner rules, vulnerability advisories, recurring regression results, and reviewed changes to this repository. Reports should preserve scanner version, rule/config revision, timestamp, finding fingerprint, severity, confidence, evidence, affected file/line, and whether the finding reproduced.

## Repair policy
Automated changes to production code and deployment are disabled. The daily safe-autofix workflow runs only rule-provided Semgrep autofixes for ERROR-severity findings. It creates a draft pull request only when a deterministic patch exists and syntax, static security, MFA unit, and database-sanitizer regression checks pass. The workflow does not expose production secrets to the scanner or patch process, and uses a one-command Git token only to push the proposal branch. Findings without a safe deterministic autofix become issues/reports, not speculative code edits. A human must review and merge.

## Limitations
Passing a finite test suite does not prove that the site is secure or establish a percentage security score. The daily schedule is periodic testing, not 24/7 monitoring. Semgrep's community registry and zizmor are useful signals, not a complete threat-intelligence feed or penetration test. Add dedicated dependency and secret scanning as dependency manifests and deployment artifacts are inventoried.
