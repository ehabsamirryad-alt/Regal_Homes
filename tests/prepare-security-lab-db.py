#!/usr/bin/env python3
"""Build a sanitized, local-only SQLite copy from an authenticated D1 SQL export."""
import hashlib
import json
import os
import secrets
import sqlite3
import sys

if len(sys.argv) != 3:
    raise SystemExit("usage: prepare-security-lab-db.py INPUT.sql OUTPUT.sql")
source, destination = sys.argv[1:3]
if os.path.realpath(source) == os.path.realpath(destination):
    raise SystemExit("input and output must be different files")
with open(source, "r", encoding="utf-8") as handle:
    sql_dump = handle.read()
if "CREATE TABLE" not in sql_dump.upper():
    raise SystemExit("backup does not look like a SQL schema export")

db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=OFF")
try:
    db.executescript(sql_dump)
except sqlite3.Error as exc:
    raise SystemExit(f"SQL backup could not be loaded into isolated SQLite: {exc}")

tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
required = {"listings", "listing_translations", "admin_config", "admin_sessions", "trusted_devices"}
missing = required - tables
if missing:
    raise SystemExit("required tables missing: " + ", ".join(sorted(missing)))

# Apply the current session-device schema to older encrypted snapshots before
# importing them into the lab. The migration is introspection-based and idempotent.
session_columns = {row[1] for row in db.execute("PRAGMA table_info(admin_sessions)")}
if "device_token_hash" not in session_columns:
    db.execute("ALTER TABLE admin_sessions ADD COLUMN device_token_hash TEXT")
db.execute("CREATE INDEX IF NOT EXISTS idx_admin_sessions_device ON admin_sessions(device_token_hash)")

# Keep property/catalog data only; remove credentials, MFA secrets, sessions,
# trusted-browser tokens, rate-limit state, visitor history, and security logs.
sensitive_tables = {
    "admin_sessions", "trusted_devices", "admin_mfa_config", "admin_mfa_challenges",
    "admin_mfa_enrollments", "admin_mfa_recovery_codes", "admin_login_attempts",
    "login_attempts", "api_rate_limits", "public_page_visits", "security_events",
    "security_ai_reports", "admin_settings"
}
for name in sorted(sensitive_tables & tables):
    db.execute('DELETE FROM "' + name.replace('"', '""') + '"')

# Replace production admin hash with a random, unusable lab-only hash.
random_password = secrets.token_hex(32)
salt = secrets.token_hex(32)
digest = hashlib.pbkdf2_hmac("sha256", random_password.encode(), salt.encode(), 100000).hex()
dummy_hash = "pbkdf2-sha256$100000$" + salt + "$" + digest
db.execute("UPDATE admin_config SET password_hash=? WHERE id=1", (dummy_hash,))

# Exclude Cloudflare internal metadata; Wrangler creates its own local metadata.
# Install the exact production RBAC/session migration only after all source credentials are scrubbed.
migration_path = os.path.join(os.path.dirname(__file__), "..", "database", "migrations", "20261205_aegis_rbac_sessions.sql")
with open(migration_path, "r", encoding="utf-8") as migration_file:
    db.executescript(migration_file.read())

db.execute('DROP TABLE IF EXISTS "_cf_KV"')

listing_count = db.execute("SELECT COUNT(*) FROM listings").fetchone()[0]
translation_count = db.execute("SELECT COUNT(*) FROM listing_translations").fetchone()[0]
admin_count = db.execute("SELECT COUNT(*) FROM admin_config").fetchone()[0]
if listing_count < 1 or admin_count != 1:
    raise SystemExit("sanitized lab database failed its minimum data checks")
for name in sensitive_tables & tables:
    count = db.execute('SELECT COUNT(*) FROM "' + name.replace('"', '""') + '"').fetchone()[0]
    if count:
        raise SystemExit(f"sensitive table was not cleared: {name}")

integrity = db.execute("PRAGMA quick_check").fetchone()[0]
fk_violations = db.execute("PRAGMA foreign_key_check").fetchall()
if integrity != "ok" or fk_violations:
    raise SystemExit("sanitized lab database failed SQLite integrity checks")

with open(destination, "w", encoding="utf-8", newline="\n") as handle:
    for line in db.iterdump():
        handle.write(line + "\n")

print(json.dumps({
    "result": "SANITIZED_LAB_COPY_READY",
    "listings": listing_count,
    "listing_translations": translation_count,
    "admin_password": "replaced_with_random_unusable_hash",
    "mfa_secrets": "removed",
    "sessions_and_trusted_devices": "removed",
    "production_security_and_visitor_logs": "removed",
    "sqlite_integrity": integrity,
    "session_device_binding_schema": "current",
    "foreign_key_violations": len(fk_violations)
}, indent=2))
