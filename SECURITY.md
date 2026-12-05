# Security operations

## Current controls
- Cloudflare Worker is deployed with Workers Observability enabled and full invocation-log sampling.
- Responses include CSP with a per-response nonce for scripts, `script-src-attr 'none'`, `style-src-attr 'none'`, same-origin external stylesheets, HSTS, nosniff, frame denial, Referrer-Policy, and Permissions-Policy. Cloudflare Worker observability redacts query strings in request URLs.
- Static homepage/admin HTML no longer uses inline event-handler attributes; delegated event listeners preserve the controls.
- Admin routes validate server-side sessions. Session cookies are HttpOnly, Secure, and SameSite=Strict.
- Mutating API requests require same-origin Origin, reject cross-site fetches, require JSON, and enforce a payload-size limit.
- Login/setup and admin writes have rate limits. Password hashes use a shared PBKDF2-HMAC-SHA256 helper capped at the Cloudflare Workers WebCrypto ceiling of 100,000 iterations for new and accepted hashes; legacy 100,000-iteration hashes remain verifiable. Successful legacy login attempts use compare-and-swap persistence, read-after-write verification, and explicit security audit events.
- D1 queries use bound parameters. Public search is limited to 100 characters; longer inputs receive HTTP 400. Unexpected listing-query failures are logged and return a controlled JSON error.

## AEGIS access control and session operations
- The AEGIS D1 migration bootstraps the existing administrator as the owner identity and installs four built-in roles: owner, property manager, security analyst, and auditor.
- Worker routes check explicit role-permission grants server-side. The UI is not the security boundary.
- Admin sessions receive random non-secret IDs and activity metadata. D1 stores only the SHA-256 session-token hash; session inventory never returns bearer tokens. IP and user-agent metadata is AES-256-GCM encrypted with a separate HKDF-derived key before persistence and decrypted only for callers with `sessions.read`.
- The owner can inspect active sessions, revoke a selected session, revoke other sessions while preserving the current one, and revoke trusted devices.
- The initial production identity remains the existing owner account. Staff-account creation is deliberately gated until independent per-user MFA enrollment, recovery and offboarding are implemented and tested; the synthetic property-manager identity exists only in isolated tests.
- The deployment workflow applies pending D1 migrations before Worker code deployment. PR checks exercise the migration on a fresh synthetic-only local D1 database.

## AEGIS visual and UX audit
- A scheduled and PR-triggered Playwright workflow checks homepage and admin layouts in Chromium, Firefox and WebKit at desktop and mobile viewports.
- It stores screenshots of the homepage, admin login, dashboard, security center, listings and account views, plus axe-core WCAG A/AA reports and a human-readable UX findings report as short-retention evidence. Full Git history is scanned by pinned Gitleaks; Semgrep and zizmor reports are retained as evidence. These are repository-rendered pages with synthetic API responses, not authenticated recordings of production user data.

## Layered tests
- `tests/security-static.mjs`: static guardrails for route authorization, CSRF, cookie flags, CSP nonces, password-hash migration, external CSS, and unsafe code patterns.
- `tests/password-migration-simulation.mjs`: simulations for legacy/new hash verification, wrong passwords, malformed hashes, migration persistence, and concurrent updates.
- `tests/css-browser-simulation.mjs`: Chromium, Firefox, and WebKit responsive layout and strict-CSP simulation for desktop/mobile homepage and admin styles.
- `tests/security-smoke.mjs`: five levels of non-destructive production checks, from basic availability through advanced anonymous-access and input validation.
- `.github/workflows/security-audit.yml`: runs all five levels on relevant source changes and weekly; manually dispatched runs may choose a level.
- Workers Logs are enabled in Cloudflare to aid diagnosis of runtime exceptions.

These checks are not a complete penetration test and do not justify a numerical security percentage. A clean run means only that the listed checks passed at that time.

## Remaining hardening
- The proposed hardening branch externalizes homepage and admin styles into a same-origin CSS endpoint and removes inline style tags, style attributes, and CSSOM style mutations. Production remains on the previous policy until the pull request is tested and merged.
- After the hardening branch is deployed, verify a live admin login and confirm the `admin_password_hash_upgraded` audit event and versioned hash format. No password reset is required.
- Review Cloudflare Workers Logs after the long-search regression test and investigate any logged `public_listings_error` event.
- `CLOUDFLARE_API_TOKEN` is now configured as a GitHub Actions repository secret. The latest deployment workflow completed successfully and deployed the Worker to Cloudflare.

## Secrets and data backups
- Keep `RESEND_API_KEY` only as a Cloudflare Worker secret.
- Keep `CLOUDFLARE_API_TOKEN` only in GitHub Actions repository secrets, with least-privilege Workers deployment permissions. The configured token was verified by a successful deployment.
- The repository contains the D1 schema, not production property records, visitor logs, password hashes, sessions, or security logs. A fresh D1 SQL export was generated on 2026-12-04, but its bytes could not be retrieved into the build environment; it has not been encrypted or restoration-tested. Do not treat it as a verified recovery copy.
- Do not commit credentials, API keys, password hashes, session tokens, visitor/IP logs, or raw security logs.

## Verified production run (2026-12-04)
- Static source guardrails: 20/20 passed.
- Production security smoke level 5: 24/24 passed after deployment.
- Root cause of the earlier long-search exception was confirmed in Workers Logs as SQLite `LIKE or GLOB pattern too complex`. Public search now uses bound literal `instr(lower(...), lower(?))` matching instead of wildcard `LIKE`, with a 100-character limit. The boundary tests cover 80, 100, 101, and 500 characters.
- Homepage and admin shell both returned HTTP 200 with the expected security headers in the final run. Anonymous admin APIs returned 401 as expected; cross-origin and invalid mutation checks passed.
- The only remaining static warning is inline CSS allowed by `style-src 'unsafe-inline'`; script execution no longer relies on `unsafe-inline` and uses per-response nonces.
- GitHub Actions repository secret `CLOUDFLARE_API_TOKEN` is now configured. Deployment workflow run #11 completed successfully on its second attempt; the `Deploy to Cloudflare` step succeeded.
