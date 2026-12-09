REGAL HOMES — D1 to Neon isolated auth-data copy
=================================================

Purpose
Copy only admin/authentication records from Cloudflare D1 to the isolated Neon branch.
This does not edit Worker code, change production bindings, deploy, delete D1 data,
or enable Sentinel/WAF/CAVE/security automation.

Verified Neon destination
Project: morning-cell-35730477
Branch: regal-restore-proof-isolated-20261209
Branch ID: br-wandering-moon-bho1up5q
Database: neondb
Role: regal_security_owner
DIRECT host (must not contain -pooler):
ep-quiet-bar-bhzxwxgy.c-10.eu-central-1.aws.neon.tech

Tables copied (10)
admin_config
admin_login_attempts
admin_mfa_config
admin_mfa_challenges
admin_mfa_enrollments
admin_mfa_recovery_codes
admin_sessions
admin_settings
api_rate_limits
trusted_devices

Safety
- Every destination table must exist and be empty before source reads begin.
- All D1 tables are read successfully before any Neon write starts.
- If D1 quota/auth/read fails, no Neon writes occur.
- Inserts and row-count checks run in one transaction; errors roll back.
- Sensitive rows stay in process memory; no SQL/JSON dump is written to disk.
- Connection string is entered with hidden input and never printed.
- Script rejects any Neon host/database/role other than the isolated target.
- No listings/images are copied; production D1 and Worker remain unchanged.

Critical before production cutover
MFA secret_ciphertext is copied as-is. The Worker encryption key and encryption/decryption
implementation must be verified to match before Neon is used by production. Never reset
the owner's password, MFA secret, recovery codes, or sessions during this copy.
Do not merge this branch or deploy any test-branch config.

Termux prerequisites
From your existing Regal_Homes checkout:
  pkg update -y
  pkg install python nodejs-lts git -y
  python -m pip install --user pg8000==1.31.2
  npx wrangler --version
  npx wrangler whoami
If Wrangler is not authenticated:
  npx wrangler login

Run from repository root:
  python tools/d1-neon-auth-copy/migrate_auth.py

At prompt, paste the DIRECT Neon connection string for the branch above.
Input is hidden. Copy it from Neon Console > branch regal-restore-proof-isolated-20261209 >
Connect > Direct connection (not pooled). Do not send the connection string to ChatGPT.

D1 daily read quota
If Cloudflare reports the D1 daily row-read limit, stop and wait until it resets, then
rerun the same command. No destination writes occur until every D1 table has been read.

After success
Send only the final table row counts and TOTAL. Never send connection strings, password
hashes, MFA ciphertext, session tokens, recovery-code hashes, or row exports.
Production cutover is a separate phase requiring explicit approval.
