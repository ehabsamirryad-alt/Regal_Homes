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
