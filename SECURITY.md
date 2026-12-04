# Security operations

## Secrets and sensitive data
- Never commit production credentials, API keys, passwords, password hashes, session cookies/tokens, visitor/IP logs, or raw security logs.
- Keep `RESEND_API_KEY` in Cloudflare Worker secrets.
- Keep `CLOUDFLARE_API_TOKEN` only in GitHub Actions repository secrets, scoped to Worker deployment.
- D1 schema is versioned here; production data is deliberately excluded.

## Admin application
- The live admin implementation is in `worker.js`; `admin-template.html` is a sanitized visual reference only.
- Admin API routes must validate the server-side session.
- Mutating requests must pass same-origin and JSON content-type checks.
- Session cookies should remain HttpOnly, Secure, and SameSite=Strict.
- Never test login brute force against production.

## Layered security testing
Use `tests/security-smoke.mjs` levels 1–5 and `tests/security-static.mjs`. These are non-destructive checks; the highest level still is not a complete penetration test.
GitHub Actions runs static checks and scheduled low-to-medium production checks. Manually dispatch level 5 for the full safe suite.

## Important limits
- A security score such as 90–95% cannot be objectively claimed from source inspection or smoke tests alone.
- Do not run destructive SQL injection, XSS, password guessing, or state-changing tests against production.
- The scheduled security monitor is heuristic monitoring, not a guarantee against every bot or attack.
- Production D1 data is not backed up by the schema file; maintain a separate encrypted export and verify restoration.

## Findings from the first live automated run (2026-12-04)
- Static guardrails: 12/12 passed.
- Production smoke: the first level-3 run passed the homepage, admin-shell, health, robots, anonymous admin-read denial, public status shape, SQLi-shaped search, XSS-shaped search, and pagination checks.
- One long-search probe returned a Cloudflare Worker exception (HTTP 500) and the error response did not carry the Worker security headers. Treat this as unresolved until reproduced and diagnosed; do not mark the suite fully green.
- Static review warnings: CSP currently includes `'unsafe-inline'`, and the existing PBKDF2 configuration uses 100,000 iterations. Plan a nonce/hash CSP migration and a versioned password-hash upgrade that keeps existing admin access working.
- Level 4 and level 5 production checks have not yet been confirmed successful.
