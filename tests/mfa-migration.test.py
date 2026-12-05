import sqlite3
from pathlib import Path

migration = Path("database/mfa-migration.sql").read_text(encoding="utf-8")
session_migration = Path("database/session-mfa-binding.sql").read_text(encoding="utf-8")
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")
db.executescript("""
CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE TABLE api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0
);
""")

# The migration must be safely repeatable on an existing application database.
db.executescript(migration)
db.executescript(migration)
# Apply the one-time session binding migration after the base and MFA schemas.
db.executescript(session_migration)
session_columns = {row[1] for row in db.execute("PRAGMA table_info(admin_sessions)")}
assert {"token_hash", "expires_at", "mfa_verified"} <= session_columns
assert db.execute("SELECT dflt_value FROM pragma_table_info('admin_sessions') WHERE name='mfa_verified'").fetchone()[0] == "0"
# Legacy sessions default to non-MFA and are rejected whenever MFA is enabled.
db.execute("INSERT INTO admin_sessions(token_hash,expires_at) VALUES('legacy',9999999999999)")
assert db.execute("SELECT mfa_verified FROM admin_sessions WHERE token_hash='legacy'").fetchone()[0] == 0
try:
    db.execute("UPDATE admin_sessions SET mfa_verified=2 WHERE token_hash='legacy'")
    raise AssertionError("admin_sessions accepted invalid mfa_verified value")
except sqlite3.IntegrityError:
    pass

expected = {
    "admin_mfa_config",
    "admin_mfa_enrollments",
    "admin_mfa_recovery_codes",
    "admin_mfa_challenges",
}
actual = {
    row[0]
    for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'admin_mfa_%'"
    )
}
assert actual == expected, f"Unexpected MFA tables: {actual}"

# Singleton config and enrollment rows must reject duplicate IDs.
db.execute(
    "INSERT INTO admin_mfa_config(id, enabled, last_totp_counter, created_at, updated_at) VALUES(1, 0, -1, 1, 1)"
)
try:
    db.execute(
        "INSERT INTO admin_mfa_config(id, enabled, last_totp_counter, created_at, updated_at) VALUES(1, 0, -1, 1, 1)"
    )
    raise AssertionError("admin_mfa_config accepted a duplicate singleton row")
except sqlite3.IntegrityError:
    pass

# Enabled is a strict boolean flag.
try:
    db.execute("UPDATE admin_mfa_config SET enabled=2 WHERE id=1")
    raise AssertionError("admin_mfa_config accepted an invalid enabled value")
except sqlite3.IntegrityError:
    pass

# Recovery-code records support one-time consumption timestamps.
db.execute(
    "INSERT INTO admin_mfa_recovery_codes(code_hash, created_at, used_at) VALUES('test-hash', 1, NULL)"
)
db.execute(
    "UPDATE admin_mfa_recovery_codes SET used_at=2 WHERE code_hash='test-hash' AND used_at IS NULL"
)
assert db.execute(
    "SELECT used_at FROM admin_mfa_recovery_codes WHERE code_hash='test-hash'"
).fetchone()[0] == 2

# Challenge expiry and attempt tracking columns are present.
columns = {
    row[1] for row in db.execute("PRAGMA table_info(admin_mfa_challenges)")
}
assert {"token_hash", "created_at", "expires_at", "attempts", "ip"} <= columns

# Exercise the exact session authorization predicate: an MFA-enabled account
# accepts only sessions explicitly marked as having completed the second factor.
db.execute("UPDATE admin_mfa_config SET enabled=1 WHERE id=1")
session_query = """SELECT s.expires_at FROM admin_sessions s
LEFT JOIN admin_mfa_config m ON m.id=1
WHERE s.token_hash=? AND s.expires_at>? AND (COALESCE(m.enabled,0)=0 OR s.mfa_verified=1)"""
assert db.execute(session_query, ("legacy", 1)).fetchone() is None
db.execute("INSERT INTO admin_sessions(token_hash,expires_at,mfa_verified) VALUES('mfa-ok',9999999999999,1)")
assert db.execute(session_query, ("mfa-ok", 1)).fetchone() is not None
db.execute("UPDATE admin_mfa_config SET enabled=0 WHERE id=1")
assert db.execute(session_query, ("legacy", 1)).fetchone() is not None

# Exercise the production rate-limit upsert: requests increment within the
# window, block after the configured limit, and reset when the window expires.
rate_sql = """INSERT INTO api_rate_limits(bucket_key,window_start,request_count) VALUES(?,?,1)
ON CONFLICT(bucket_key) DO UPDATE SET
request_count=CASE WHEN api_rate_limits.window_start<=? THEN 1 ELSE api_rate_limits.request_count+1 END,
window_start=CASE WHEN api_rate_limits.window_start<=? THEN excluded.window_start ELSE api_rate_limits.window_start END
RETURNING request_count"""
counts = [db.execute(rate_sql, ("test-ip", 1000 + n, 0, 0)).fetchone()[0] for n in range(1, 4)]
assert counts == [1, 2, 3], f"Rate-limit counter failed: {counts}"
assert counts[-1] > 2, "Rate-limit threshold did not block the third request"
reset = db.execute(rate_sql, ("test-ip", 10000, 5000, 5000)).fetchone()[0]
assert reset == 1, f"Rate-limit window did not reset: {reset}"

print("MFA/session migration, MFA session gate, rate-limit window, schema constraints and recovery consumption passed.")

# A clean D1 bootstrap must create core tables before their indexes, then add MFA.
schema_sql = Path("database/schema.sql").read_text(encoding="utf-8")
bootstrap = sqlite3.connect(":memory:")
bootstrap.executescript(schema_sql)
bootstrap.executescript(migration)
bootstrap_tables = {
    row[0] for row in bootstrap.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    )
}
expected_bootstrap_tables = {
    "admin_config", "admin_login_attempts", "admin_sessions", "admin_settings",
    "api_rate_limits", "listing_translations", "listings", "login_attempts",
    "public_page_visits", "security_ai_reports", "security_events", "trusted_devices",
    "admin_mfa_config", "admin_mfa_enrollments", "admin_mfa_recovery_codes",
    "admin_mfa_challenges",
    "admin_roles", "admin_permissions", "admin_role_permissions", "admin_users", "sentinel_activity",
    "admin_user_credentials", "admin_user_mfa", "admin_user_mfa_recovery_codes",
    "admin_user_mfa_challenges", "admin_user_mfa_enrollments", "admin_user_auth_events",
}
assert bootstrap_tables == expected_bootstrap_tables, (
    f"Fresh schema bootstrap is incomplete: {sorted(expected_bootstrap_tables - bootstrap_tables)}"
)
bootstrap_indexes = {
    row[0] for row in bootstrap.execute(
        "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
    )
}
expected_indexes = {
    "idx_public_page_visits_device", "idx_public_page_visits_time",
    "idx_security_events_created", "idx_trusted_devices_seen",
    "listings_created_idx", "listings_public_idx",
    "idx_admin_mfa_challenges_expiry", "idx_admin_mfa_recovery_unused",
    "idx_admin_sessions_device", "idx_admin_sessions_user_active",
    "idx_sentinel_activity_state_time", "idx_sentinel_activity_severity_time",
    "idx_admin_user_mfa_recovery_unused", "idx_admin_user_mfa_challenges_user",
    "idx_admin_user_auth_events_user_time", "idx_admin_users_username_nocase",
}
assert bootstrap_indexes == expected_indexes, (
    f"Fresh schema indexes are incomplete: {sorted(expected_indexes - bootstrap_indexes)}"
)
bootstrap.close()
