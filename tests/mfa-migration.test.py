import sqlite3
from pathlib import Path

schema = Path("database/schema.sql").read_text(encoding="utf-8")
migration = Path("database/mfa-migration.sql").read_text(encoding="utf-8")
session_migration = Path("database/session-mfa-binding.sql").read_text(encoding="utf-8")
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")
db.executescript(schema)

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

print("MFA migration checks passed: idempotence, schema, singleton/boolean constraints, recovery consumption.")
