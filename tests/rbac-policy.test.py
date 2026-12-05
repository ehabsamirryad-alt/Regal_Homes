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
