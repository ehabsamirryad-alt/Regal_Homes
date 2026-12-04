# Security operations

## Current controls
- Cloudflare Worker is deployed with Workers Observability enabled and full invocation-log sampling.
- Responses include CSP with a per-response nonce for scripts, `script-src-attr 'none'`, HSTS, nosniff, frame denial, Referrer-Policy, and Permissions-Policy.
- Static homepage/admin HTML no longer uses inline event-handler attributes; delegated event listeners preserve the controls.
- Admin routes validate server-side sessions. Session cookies are HttpOnly, Secure, and SameSite=Strict.
- Mutating API requests require same-origin Origin, reject cross-site fetches, require JSON, and enforce a payload-size limit.
- Login/setup and admin writes have rate limits. Password hashes use versioned PBKDF2-HMAC-SHA256 with 310,000 iterations for new setups; legacy 100,000-iteration hashes remain verifiable and are upgraded after a successful login.
- D1 queries use bound parameters. Public search is limited to 100 characters; longer inputs receive HTTP 400. Unexpected listing-query failures are logged and return a controlled JSON error.

## Layered tests
- `tests/security-static.mjs`: static guardrails for route authorization, CSRF, cookie flags, CSP nonces, password-hash migration, and unsafe code patterns.
- `tests/security-smoke.mjs`: five levels of non-destructive production checks, from basic availability through advanced anonymous-access and input validation.
- `.github/workflows/security-audit.yml`: runs all five levels on relevant source changes and weekly; manually dispatched runs may choose a level.
- Workers Logs are enabled in Cloudflare to aid diagnosis of runtime exceptions.

These checks are not a complete penetration test and do not justify a numerical security percentage. A clean run means only that the listed checks passed at that time.

## Remaining hardening
- Inline CSS remains allowed by `style-src 'unsafe-inline'` to preserve current page styling. Externalize inline styles before removing that allowance.
- Verify the live admin login once after deployment. A successful login upgrades a legacy hash automatically; no password reset is required.
- Review Cloudflare Workers Logs after the long-search regression test and investigate any logged `public_listings_error` event.
- `CLOUDFLARE_API_TOKEN` is now configured as a GitHub Actions repository secret. The latest deployment workflow completed successfully and deployed the Worker to Cloudflare.

## Secrets and data backups
- Keep `RESEND_API_KEY` only as a Cloudflare Worker secret.
- Keep `CLOUDFLARE_API_TOKEN` only in GitHub Actions repository secrets, with least-privilege Workers deployment permissions. The configured token was verified by a successful deployment.
- The repository contains the D1 schema, not production property records, visitor logs, password hashes, sessions, or security logs. A full D1 SQL export was generated on 2026-12-04; the temporary signed download URL is valid for one hour. This export has not yet been encrypted or restoration-tested. Maintain a separately encrypted copy and test restoration before relying on it.
- Do not commit credentials, API keys, password hashes, session tokens, visitor/IP logs, or raw security logs.

## Verified production run (2026-12-04)
- Static source guardrails: 20/20 passed.
- Production security smoke level 5: 24/24 passed after deployment.
- Root cause of the earlier long-search exception was confirmed in Workers Logs as SQLite `LIKE or GLOB pattern too complex`. Public search now uses bound literal `instr(lower(...), lower(?))` matching instead of wildcard `LIKE`, with a 100-character limit. The boundary tests cover 80, 100, 101, and 500 characters.
- Homepage and admin shell both returned HTTP 200 with the expected security headers in the final run. Anonymous admin APIs returned 401 as expected; cross-origin and invalid mutation checks passed.
- The only remaining static warning is inline CSS allowed by `style-src 'unsafe-inline'`; script execution no longer relies on `unsafe-inline` and uses per-response nonces.
- GitHub Actions repository secret `CLOUDFLARE_API_TOKEN` is now configured. Deployment workflow run #11 completed successfully on its second attempt; the `Deploy to Cloudflare` step succeeded.
