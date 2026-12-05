import sqlite3
from pathlib import Path

schema = Path("database/schema.sql").read_text(encoding="utf-8")
sentinel_migration = Path("database/sentinel-activity.sql").read_text(encoding="utf-8")
db = sqlite3.connect(":memory:")
db.executescript(schema)
db.executescript(sentinel_migration)
db.executescript(sentinel_migration)
db.execute("INSERT INTO admin_config(id,password_hash) VALUES(1,?)", ("fixture-hash",))
owner = db.execute("SELECT role_id,enabled FROM admin_users WHERE user_id='owner'").fetchone()
assert owner == ("owner", 1), owner

def grants(role):
    return {row[0] for row in db.execute(
        "SELECT permission_id FROM admin_role_permissions WHERE role_id=? AND allowed=1", (role,)
    )}

owner_permissions = grants("owner")
admin_permissions = grants("admin")
editor_permissions = grants("editor")
viewer_permissions = grants("viewer")
expected = {
    "listings.read", "listings.create", "listings.update", "listings.delete",
    "security.read", "devices.revoke", "sessions.read", "sessions.revoke",
    "rbac.read", "users.manage", "sentinel.read",
}
assert owner_permissions == expected, owner_permissions
assert "users.manage" not in admin_permissions
assert "sentinel.read" in admin_permissions
assert {"listings.read", "listings.create", "listings.update", "sessions.read", "sessions.revoke"}.issubset(editor_permissions)
assert "listings.delete" not in editor_permissions
assert "security.read" not in editor_permissions
assert viewer_permissions == {"listings.read", "sessions.read", "sessions.revoke"}, viewer_permissions
assert db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='sentinel_activity'").fetchone()[0] == 1

db.execute(
    "INSERT INTO admin_sessions(token_hash,session_id,user_id,expires_at,mfa_verified,device_token_hash,created_at,last_seen) VALUES(?,?,?,?,?,?,?,?)",
    ("a" * 64, "session-alpha", "owner", 9999999999999, 1, "b" * 64, 1000, 1000),
)
assert db.execute("SELECT COUNT(*) FROM admin_sessions WHERE revoked_at IS NULL").fetchone()[0] == 1
db.execute("UPDATE admin_sessions SET revoked_at=? WHERE session_id=? AND revoked_at IS NULL", (2000, "session-alpha"))
assert db.execute("SELECT revoked_at FROM admin_sessions WHERE session_id='session-alpha'").fetchone()[0] == 2000
try:
    db.execute(
        "INSERT INTO admin_sessions(token_hash,session_id,user_id,expires_at,mfa_verified,created_at,last_seen) VALUES(?,?,?,?,?,?,?)",
        ("c" * 64, "session-alpha", "owner", 9999999999999, 1, 1000, 1000),
    )
    raise AssertionError("duplicate session ID was accepted")
except sqlite3.IntegrityError:
    pass
print("PASS RBAC role matrix, owner bootstrap trigger, unique session IDs and revocation tombstones")

# Sentinel findings are deduplicated, retain occurrence history and reopen on recurrence.
sentinel_upsert = """INSERT INTO sentinel_activity(
 fingerprint,category,severity,title,summary,recommendation,state,source,first_seen,last_seen,occurrences
) VALUES(?,?,?,?,?,?, 'open',?,?,?,1)
ON CONFLICT(fingerprint) DO UPDATE SET
 severity=excluded.severity,title=excluded.title,summary=excluded.summary,
 recommendation=excluded.recommendation,last_seen=excluded.last_seen,
 occurrences=sentinel_activity.occurrences+1,
 state=CASE WHEN sentinel_activity.state='resolved' THEN 'open' ELSE sentinel_activity.state END"""
values = ("test-fingerprint", "runtime", "low", "Synthetic check", "Test summary", "Review", "unit-test", 1000, 1000)
db.execute(sentinel_upsert, values)
db.execute("UPDATE sentinel_activity SET state='resolved' WHERE fingerprint='test-fingerprint'")
db.execute(sentinel_upsert, ("test-fingerprint", "runtime", "medium", "Synthetic check", "Recurring issue", "Investigate", "unit-test", 2000, 2000))
row = db.execute("SELECT state,occurrences,severity,first_seen,last_seen FROM sentinel_activity WHERE fingerprint='test-fingerprint'").fetchone()
assert row == ("open", 2, "medium", 1000, 2000), row
print("PASS REGAL SENTINEL deduplication, recurrence reopening and finding history")


# L10: per-user credential/MFA migration is additive, re-runnable, and protects the final owner.
l10_db = sqlite3.connect(":memory:")
l10_db.executescript(schema)
l10_db.executescript("""
CREATE TABLE IF NOT EXISTS admin_mfa_config (
 id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0,
 secret_ciphertext TEXT, last_totp_counter INTEGER NOT NULL DEFAULT -1,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_mfa_recovery_codes (
 code_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, used_at INTEGER
);
""")
l10_db.execute("INSERT INTO admin_config(id,password_hash) VALUES(1,?)", ("owner-pbkdf2-hash",))
l10_db.execute(
    "INSERT INTO admin_mfa_config(id,enabled,secret_ciphertext,last_totp_counter,created_at,updated_at) VALUES(1,1,? ,7,100,200)",
    ("v1.encrypted-owner-secret",),
)
l10_db.execute(
    "INSERT INTO admin_mfa_recovery_codes(code_hash,created_at,used_at) VALUES(?,?,NULL)",
    ("owner-recovery-hmac", 150),
)
l10_migration = Path("database/l10-user-identities.sql").read_text(encoding="utf-8")
l10_db.executescript(l10_migration)
l10_db.executescript(l10_migration)
assert l10_db.execute(
    "SELECT password_hash FROM admin_user_credentials WHERE user_id='owner'"
).fetchone() == ("owner-pbkdf2-hash",)
assert l10_db.execute(
    "SELECT enabled,secret_ciphertext,last_totp_counter FROM admin_user_mfa WHERE user_id='owner'"
).fetchone() == (1, "v1.encrypted-owner-secret", 7)
assert l10_db.execute(
    "SELECT code_hash FROM admin_user_mfa_recovery_codes WHERE user_id='owner' AND used_at IS NULL"
).fetchone() == ("owner-recovery-hmac",)
assert l10_db.execute("SELECT COUNT(*) FROM admin_user_credentials").fetchone()[0] == 1
try:
    l10_db.execute("UPDATE admin_users SET enabled=0 WHERE user_id='owner'")
    raise AssertionError("last enabled owner could be disabled")
except sqlite3.IntegrityError as error:
    assert "bootstrap owner identity" in str(error)
try:
    l10_db.execute("UPDATE admin_users SET role_id='admin' WHERE user_id='owner'")
    raise AssertionError("last enabled owner could be demoted")
except sqlite3.IntegrityError as error:
    assert "bootstrap owner identity" in str(error)
try:
    l10_db.execute(
        "INSERT INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at) VALUES('owner-2','owner2','Second owner','owner',1,300,300)"
    )
    raise AssertionError("a second owner was created")
except sqlite3.IntegrityError as error:
    assert "only the bootstrap owner" in str(error)
try:
    l10_db.execute("UPDATE admin_users SET username='attacker',role_id='admin' WHERE user_id='owner'")
    raise AssertionError("bootstrap owner identity was mutable")
except sqlite3.IntegrityError as error:
    assert "bootstrap owner identity" in str(error)
try:
    l10_db.execute("DELETE FROM admin_users WHERE user_id='owner'")
    raise AssertionError("bootstrap owner was deleted")
except sqlite3.IntegrityError as error:
    assert "bootstrap owner cannot be deleted" in str(error)
try:
    l10_db.execute("UPDATE admin_role_permissions SET allowed=0 WHERE role_id='owner' AND permission_id='users.manage'")
    raise AssertionError("owner permissions were mutable")
except sqlite3.IntegrityError as error:
    assert "owner permissions are immutable" in str(error)
assert l10_db.execute("SELECT role_id,enabled,username FROM admin_users WHERE user_id='owner'").fetchone() == ("owner",1,"owner")
l10_db.execute(
    "INSERT INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at) VALUES('viewer-2','owner2','Viewer fixture','viewer',1,350,350)"
)
try:
    l10_db.execute("INSERT INTO admin_users(user_id,username,display_name,role_id,enabled,created_at,updated_at) VALUES('dupe','OWNER2','Duplicate','viewer',1,400,400)")
    raise AssertionError("case-insensitive duplicate username was accepted")
except sqlite3.IntegrityError:
    pass
print("PASS L10 owner credential/MFA backfill, migration idempotency, username uniqueness and final-owner protection")
