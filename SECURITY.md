# Security handling

- Never commit production credentials, API keys, passwords, password hashes, session cookies/tokens, or raw security logs.
- Keep `RESEND_API_KEY` in Cloudflare Worker secrets; never place it in this repository.
- The admin template is a static visual baseline only. The production admin interface remains protected by the Worker session and authorization checks.
- D1 schema is included; production data is deliberately excluded.
- Do not run destructive SQL-injection or XSS payloads against production. Use non-mutating smoke tests or an isolated staging database.
- The scheduled security monitor is heuristic monitoring, not a guarantee against every bot or attack.
