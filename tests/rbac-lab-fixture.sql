-- Disposable fixture only. The synthetic seed script immediately replaces this hash.
INSERT OR IGNORE INTO admin_config(id,password_hash) VALUES(1,'invalid-lab-placeholder-hash');
