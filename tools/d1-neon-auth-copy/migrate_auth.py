#!/usr/bin/env python3
"""One-way, staging-only D1 -> Neon auth-data copy. Sensitive rows stay in RAM."""
import getpass, json, subprocess, sys
from urllib.parse import urlsplit, unquote, parse_qs

DB_NAME = "regal-homes-listings"
EXPECTED_HOST = "ep-quiet-bar-bhzxwxgy.c-10.eu-central-1.aws.neon.tech"
EXPECTED_DB = "neondb"
EXPECTED_USER = "regal_security_owner"
TABLES = ["admin_config","admin_login_attempts","admin_mfa_config","admin_mfa_challenges","admin_mfa_enrollments","admin_mfa_recovery_codes","admin_sessions","admin_settings","api_rate_limits","trusted_devices"]

def die(msg):
    print("\nSTOP: " + msg, file=sys.stderr)
    raise SystemExit(1)

def parse_rows(raw, table):
    try: data = json.loads(raw)
    except Exception: die("Wrangler JSON parse failed for " + table + ". No Neon writes made.")
    def walk(x):
        if isinstance(x, dict):
            if x.get("success") is False: die("D1 reported an error for " + table + ". No Neon writes made.")
            if isinstance(x.get("results"), list): return x["results"]
            for v in x.values():
                z = walk(v)
                if z is not None: return z
        elif isinstance(x, list):
            for v in x:
                z = walk(v)
                if z is not None: return z
        return None
    rows = walk(data)
    if rows is None or any(not isinstance(r, dict) for r in rows):
        die("Unexpected Wrangler output for " + table + ". No Neon writes made.")
    return rows

def parse_neon_connection_string(raw):
    """Validate the isolated Neon URL without printing its password."""
    try:
        u = urlsplit(raw)
        host = (u.hostname or "").lower()
        db = unquote((u.path or "").lstrip("/"))
        user = unquote(u.username or "")
        password = unquote(u.password or "")
        port = u.port if u.port is not None else 5432
        options = parse_qs(u.query, keep_blank_values=True, strict_parsing=True)
    except Exception:
        die("Invalid connection string format.")
    if u.scheme not in ("postgres", "postgresql") or u.fragment:
        die("Use a PostgreSQL connection URL without a fragment.")
    if host != EXPECTED_HOST:
        die("Wrong endpoint. Use DIRECT host (without -pooler) for the isolated restore-proof branch.")
    if db != EXPECTED_DB or user != EXPECTED_USER or not password:
        die("Wrong database/role or missing password. Expected neondb / regal_security_owner.")
    # Neon URLs may include channel_binding=require. pg8000 1.31.2 supports
    # SCRAM channel binding and TLS is enforced by ssl_context=True below.
    allowed_options = (
        {"sslmode": ["require"]},
        {"sslmode": ["require"], "channel_binding": ["require"]},
    )
    if options and options not in allowed_options:
        die("Unsupported connection URL options. Only sslmode=require and optional channel_binding=require are accepted.")
    if not (1 <= port <= 65535):
        die("Invalid PostgreSQL port.")
    return {"host": host, "database": db, "user": user, "password": password, "port": port}


def read_d1(table):
    sql = 'SELECT * FROM "' + table + '"'
    cmd = ["npx","--yes","wrangler@4.172.1","d1","execute",DB_NAME,"--remote","--json","--command",sql]
    p = subprocess.run(cmd, text=True, capture_output=True)
    if p.returncode:
        msg = (p.stderr + p.stdout).lower()
        if "daily row read limit" in msg or "free tier" in msg or "quota" in msg:
            die("Cloudflare D1 daily read quota exhausted. Wait for reset and rerun. No Neon writes made.")
        die("Wrangler could not read " + table + ". Check wrangler whoami/login. No Neon writes made.")
    return parse_rows(p.stdout, table)

def main():
    print("REGAL HOMES — D1 to isolated Neon branch (data copy only)")
    raw = getpass.getpass("Paste DIRECT Neon connection string (hidden input): ").strip()
    if not raw: die("No connection string supplied.")
    target = parse_neon_connection_string(raw)
    host, db, user, password, port = (target[k] for k in ("host", "database", "user", "password", "port"))
    try: import pg8000.dbapi
    except Exception: die("Missing driver. Run: python -m pip install --user pg8000==1.31.2")
    try:
        conn=pg8000.dbapi.connect(host=host,port=port,database=db,user=user,password=password,ssl_context=True,timeout=20)
    except Exception: die("Could not connect to isolated Neon branch. Check the direct URL and compute status.")
    cur=conn.cursor(); cols_by_table={}
    try:
        print("Checking destination schema and empty-state...")
        for t in TABLES:
            cur.execute("SELECT column_name FROM information_schema.columns WHERE table_schema='security' AND table_name=%s ORDER BY ordinal_position",(t,))
            cols=[r[0] for r in cur.fetchall()]
            if not cols: die("Destination security."+t+" is missing.")
            cols_by_table[t]=cols
            cur.execute('SELECT COUNT(*) FROM security."' + t + '"')
            if cur.fetchone()[0] != 0: die("Destination security."+t+" is not empty; refusing overwrite.")
    except SystemExit:
        conn.close(); raise
    except Exception:
        conn.close(); die("Destination schema validation failed. No writes made.")
    print("Reading all allowlisted source tables from production D1...")
    source={}; total=0
    for t in TABLES:
        rows=read_d1(t); expected=set(cols_by_table[t])
        if any(set(r.keys()) != expected for r in rows):
            conn.close(); die("Column mismatch in "+t+". No Neon writes made.")
        source[t]=rows; total+=len(rows)
        print("  Read "+t+": "+str(len(rows))+" rows")
    print("All source reads succeeded ("+str(total)+" rows). Starting one Neon transaction...")
    try:
        for t in TABLES:
            rows=source[t]
            if not rows: continue
            cols=cols_by_table[t]
            qcols=", ".join('"'+c.replace('"','""')+'"' for c in cols)
            marks=", ".join(["%s"]*len(cols))
            sql='INSERT INTO security."' + t + '" ('+qcols+') VALUES ('+marks+')'
            cur.executemany(sql,[tuple(r[c] for c in cols) for r in rows])
        for t in TABLES:
            cur.execute('SELECT COUNT(*) FROM security."' + t + '"')
            if cur.fetchone()[0] != len(source[t]): raise RuntimeError("count mismatch: "+t)
        conn.commit()
    except Exception:
        conn.rollback(); conn.close()
        die("Neon transaction failed and was rolled back. No partial copy remains.")
    conn.close()
    print("\nSUCCESS — isolated Neon row counts:")
    for t in TABLES: print("  "+t+": "+str(len(source[t])))
    print("TOTAL: "+str(total))
    print("Production D1 and Worker were not changed. Do not cut over until encryption-key parity is verified.")

if __name__ == "__main__": main()
