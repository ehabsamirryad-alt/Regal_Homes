import json
import os
import sqlite3
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SANITIZER = os.path.join(ROOT, "tests", "prepare-security-lab-db.py")

with tempfile.TemporaryDirectory() as temp:
    source_db = os.path.join(temp, "source.sqlite")
    source_sql = os.path.join(temp, "source.sql")
    output_sql = os.path.join(temp, "lab.sql")
    db = sqlite3.connect(source_db)
    db.executescript("""
      CREATE TABLE admin_config(id INTEGER PRIMARY KEY, password_hash TEXT NOT NULL);
      CREATE TABLE listings(id TEXT PRIMARY KEY, title TEXT NOT NULL);
      CREATE TABLE listing_translations(listing_id TEXT, target_lang TEXT, title TEXT);
      CREATE TABLE admin_sessions(token_hash TEXT PRIMARY KEY, expires_at INTEGER, mfa_verified INTEGER DEFAULT 0, device_token_hash TEXT);
      CREATE TABLE trusted_devices(token_hash TEXT, label TEXT);
      CREATE TABLE admin_mfa_config(id INTEGER PRIMARY KEY, enabled INTEGER DEFAULT 0, secret_ciphertext TEXT, last_totp_counter INTEGER DEFAULT -1, created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
      CREATE TABLE admin_mfa_challenges(id INTEGER);
      CREATE TABLE admin_mfa_enrollments(id INTEGER);
      CREATE TABLE admin_mfa_recovery_codes(code_hash TEXT);
      CREATE TABLE admin_login_attempts(ip TEXT);
      CREATE TABLE login_attempts(ip TEXT);
      CREATE TABLE api_rate_limits(bucket_key TEXT);
      CREATE TABLE public_page_visits(id INTEGER, user_agent TEXT);
      CREATE TABLE security_events(id INTEGER, detail TEXT);
      CREATE TABLE security_ai_reports(id INTEGER, summary TEXT);
      CREATE TABLE admin_settings(setting_key TEXT, setting_value TEXT);
      CREATE TABLE _cf_KV(key TEXT, value TEXT);
      INSERT INTO admin_config VALUES(1, 'REAL_PRODUCTION_PASSWORD_HASH');
      INSERT INTO listings VALUES('lab-listing-1', 'Sample property');
      INSERT INTO listing_translations VALUES('lab-listing-1', 'ar', 'عقار تجريبي');
      INSERT INTO admin_sessions(token_hash,expires_at,mfa_verified,device_token_hash) VALUES('REAL_SESSION_TOKEN_HASH',9999999999999,1,'REAL_DEVICE_TOKEN_HASH');
      INSERT INTO trusted_devices VALUES('REAL_DEVICE_TOKEN_HASH', 'Chrome Android');
      INSERT INTO admin_mfa_config(id,enabled,secret_ciphertext,last_totp_counter,created_at,updated_at) VALUES(1,1,'REAL_ENCRYPTED_MFA_SECRET',10,1,1);
      INSERT INTO admin_mfa_challenges VALUES(1);
      INSERT INTO admin_mfa_enrollments VALUES(1);
      INSERT INTO admin_mfa_recovery_codes VALUES('REAL_RECOVERY_CODE_HASH');
      INSERT INTO admin_login_attempts VALUES('198.51.100.1');
      INSERT INTO login_attempts VALUES('198.51.100.1');
      INSERT INTO api_rate_limits VALUES('rate-limit-secret');
      INSERT INTO public_page_visits VALUES(1, 'Private visitor UA');
      INSERT INTO security_events VALUES(1, 'Private security detail');
      INSERT INTO security_ai_reports VALUES(1, 'Private AI report');
      INSERT INTO admin_settings VALUES('private-setting', 'private-value');
      INSERT INTO _cf_KV VALUES('internal', 'internal-only');
    """)
    db.commit()
    with open(source_sql, "w", encoding="utf-8") as handle:
        for line in db.iterdump():
            handle.write(line + "\n")
    db.close()

    result = subprocess.run([sys.executable, SANITIZER, source_sql, output_sql],
                            check=True, capture_output=True, text=True)
    report = json.loads(result.stdout)
    assert report["result"] == "SANITIZED_LAB_COPY_READY"
    assert report["listings"] == 1 and report["listing_translations"] == 1

    lab = sqlite3.connect(":memory:")
    with open(output_sql, "r", encoding="utf-8") as handle:
        lab.executescript(handle.read())
    assert lab.execute("SELECT title FROM listings").fetchone()[0] == "Sample property"
    assert lab.execute("SELECT title FROM listing_translations").fetchone()[0] == "عقار تجريبي"
    password_hash = lab.execute("SELECT password_hash FROM admin_config WHERE id=1").fetchone()[0]
    assert password_hash != "REAL_PRODUCTION_PASSWORD_HASH"
    assert password_hash.startswith("pbkdf2-sha256$100000$")
    sensitive = [
        "admin_sessions", "trusted_devices", "admin_mfa_config", "admin_mfa_challenges",
        "admin_mfa_enrollments", "admin_mfa_recovery_codes", "admin_login_attempts",
        "login_attempts", "api_rate_limits", "public_page_visits", "security_events",
        "security_ai_reports", "admin_settings"
    ]
    for table in sensitive:
        assert lab.execute('SELECT COUNT(*) FROM "' + table + '"').fetchone()[0] == 0, table
    session_columns = {row[1] for row in lab.execute("PRAGMA table_info(admin_sessions)")}
    assert "device_token_hash" in session_columns
    assert lab.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_admin_sessions_device'").fetchone()[0] == 1
    assert lab.execute("SELECT role_key FROM admin_users WHERE id=1").fetchone()[0] == "owner"
    assert lab.execute("SELECT COUNT(*) FROM admin_roles").fetchone()[0] == 4
    assert lab.execute("SELECT COUNT(*) FROM admin_role_permissions WHERE role_key='owner'").fetchone()[0] >= 10
    session_columns = {row[1] for row in lab.execute("PRAGMA table_info(admin_sessions)").fetchall()}
    assert "metadata_ciphertext" in session_columns
    assert "ip" not in session_columns and "user_agent" not in session_columns
    assert lab.execute("SELECT COUNT(*) FROM admin_sessions WHERE user_id IS NOT NULL").fetchone()[0] == 0
    assert lab.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='_cf_KV'").fetchone()[0] == 0
    assert lab.execute("PRAGMA quick_check").fetchone()[0] == "ok"
    lab.close()

    with open(output_sql, "r", encoding="utf-8") as handle:
        exported = handle.read()
    for secret in [
        "REAL_PRODUCTION_PASSWORD_HASH", "REAL_SESSION_TOKEN_HASH", "REAL_DEVICE_TOKEN_HASH",
        "REAL_ENCRYPTED_MFA_SECRET", "REAL_RECOVERY_CODE_HASH", "Private visitor UA",
        "Private security detail", "Private AI report", "private-value"
    ]:
        assert secret not in exported, secret

print("Security lab database sanitizer tests passed.")
