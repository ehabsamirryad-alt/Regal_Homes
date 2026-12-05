# REGAL HOMES security lab operating model

## Isolation guarantees
- The dynamic lab runs a local Worker bound only to 127.0.0.1 and a local D1 emulator.
- The database starts from the latest authenticated encrypted backup, then removes production sessions, trusted devices, MFA material, visitor history, security events, and admin settings.
- L8 seeds a new ephemeral admin password, TOTP secret, recovery codes, and encryption key on the GitHub runner. These values are stored only in mode-0600 temporary files and are never printed in logs or sent to Cloudflare.
- The local Worker receives only the synthetic MFA encryption key through a process-local Wrangler variable.
- No production Worker/D1 mutation, login attempt, or security event is part of the lab.

## Coverage
- Read-only pull-request gate: JavaScript syntax, encrypted-export policy, MFA unit tests, database-sanitizer tests, Semgrep ERROR rules, and zizmor run with contents-read-only permissions and no production secrets.
- L0: backup authentication, sanitizer, SQLite integrity and foreign-key checks.
- L1-L5: existing security regression and authorization checks.
- L6: bounded input fuzzing for injection, reflection, traversal, encoding and malformed input.
- L7: bounded read-only resilience and anonymous authorization checks.
- L8/L9: synthetic password login, cross-origin mutation rejection, mandatory MFA challenge, invalid/valid/replayed TOTP, cookie flags, trusted-device binding, authenticated admin access, MFA lifecycle, recovery-code inventory, setup lockout, trusted-device revocation, session/device mismatch, listing validation and CRUD, anonymous mutation denial, and logout revocation.
- AEGIS RBAC: deny-by-default permission lookup for listing read/create/update/delete, security read, device read/revoke, session read/revoke, role read, user administration, and MFA management. Built-in roles are owner, property_manager, security_analyst, and auditor. Sensitive routes enforce permissions in the Worker, not only by hiding UI controls.
- AEGIS session operations: inventory active sessions without returning bearer tokens, show device/IP/user-agent/last activity, revoke a selected session, and revoke all other sessions while preserving the current owner session.
- Synthetic property-manager identity tests verify allowed listing reads, denied listing creation, denied security/session visibility, denied role escalation, and immediate denial after session revocation.
- AEGIS visual audit: Chromium/Firefox/WebKit responsive checks for desktop and mobile, plus screenshot evidence for the homepage, admin login, admin dashboard, security center, and listings view. Screenshots use synthetic UI responses; no production credentials or data are loaded.
- Source audit: Semgrep community rules refreshed at run time and zizmor workflow review.
- Dependabot: weekly GitHub Actions dependency update proposals with a seven-day cooldown.
- Safe autofix proposals: daily Semgrep ERROR-level deterministic autofixes; a draft PR is created only after isolated regression checks pass.

## Daily learning and improvement
The lab does not train a model on production secrets or silently rewrite its own security policy. It improves through versioned test cases, new scanner rules, vulnerability advisories, recurring regression results, and reviewed changes to this repository. Reports should preserve scanner version, rule/config revision, timestamp, finding fingerprint, severity, confidence, evidence, affected file/line, and whether the finding reproduced.

## Encrypted backup and plaintext-export guard\n- The production D1 backup workflow is the only permitted workflow to run a production D1 export. A dedicated regression guard scans all workflow YAML files and fails if another workflow exports production D1 or if an artifact upload appears to include plaintext SQL/database files.\n- The backup workflow is triggered only manually or on its schedule, never on pushes or pull requests. The export is written to a mode-0600 file under RAM-backed `/dev/shm`, encrypted with AES-256-GCM, authenticated by decrypting and comparing byte-for-byte, and plaintext plus round-trip files are removed by an exit trap before the job proceeds.\n- The encrypted `.sql.enc` snapshot is the only database backup file retained in the private `d1-backups` branch. No backup artifact upload is permitted. Restore and lab jobs use ephemeral runners and remove temporary plaintext after use; synthetic test credentials and MFA keys are not production secrets.\n- These controls reduce accidental plaintext persistence and artifact exposure; they cannot prevent a compromised runner, compromised repository token, or authorized operator from accessing plaintext while a restore/export is actively running.\n\n## Repair policy
Automated changes to production code and deployment are disabled. The daily safe-autofix workflow runs only rule-provided Semgrep autofixes for ERROR-severity findings. It creates a draft pull request only when a deterministic patch exists and syntax, static security, MFA unit, and database-sanitizer regression checks pass. The workflow does not expose production secrets to the scanner or patch process, and uses a one-command Git token only to push the proposal branch. Findings without a safe deterministic autofix become issues/reports, not speculative code edits. A human must review and merge.

## Administrative permission model\n- The current Worker exposes a single administrator account and does not implement named roles or per-role permission grants. The lab tests the actual available controls (account setup lock, password+MFA, MFA lifecycle, session/device binding, device revocation, and admin route authorization). It does not claim role-based access control is present. Any future roles/permissions feature must add an explicit deny-by-default permission matrix and dedicated tests before release.\n\n## AEGIS operating boundaries
- AEGIS is a versioned security and quality assurance program, not an autonomous attacker and not a self-learning AI. It combines deterministic permission tests, isolated attack-chain simulations, Semgrep full-severity inventory, zizmor workflow analysis, Gitleaks full-history secret scanning with redacted output, Dependabot weekly dependency proposals, Playwright browser checks, axe-core WCAG A/AA scans, and visual evidence.
- Findings are reported with evidence and require review. Safe deterministic fixes may become draft PRs; no finding can directly alter production or auto-deploy.
- Visual screenshots are generated from the current repository UI and synthetic API responses. They are not a remote recording of an authenticated production administrator session.
- The daily schedule is periodic testing, not 24/7 monitoring. External rule engines and dependency metadata refresh when workflows run; they are not a guarantee of complete real-time threat intelligence.
- Passing finite tests does not prove the site is secure or establish a percentage security score. Additional staff-account provisioning requires per-user MFA and lifecycle controls before it is enabled.
