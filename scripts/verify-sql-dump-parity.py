#!/usr/bin/env python3
import hashlib
import json
import os
import sqlite3
import sys
import tempfile

def value_for_hash(value):
    if isinstance(value, bytes):
        return {"blob": value.hex()}
    return value

def open_dump(path):
    fd, db_path = tempfile.mkstemp(prefix="regal-d1-verify-", suffix=".sqlite")
    os.close(fd)
    connection = sqlite3.connect(db_path)
    with open(path, "r", encoding="utf-8") as handle:
        connection.executescript(handle.read())
    connection.commit()
    return connection, db_path

def schema_objects(connection):
    return connection.execute(
        "SELECT type,name,tbl_name,sql FROM sqlite_master "
        "WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name"
    ).fetchall()

def table_names(connection):
    return [
        row[0] for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table' "
            "AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
    ]

def table_hash(connection, table):
    quoted = '"' + table.replace('"', '""') + '"'
    try:
        cursor = connection.execute("SELECT * FROM " + quoted + " ORDER BY rowid")
    except sqlite3.OperationalError:
        cursor = connection.execute("SELECT * FROM " + quoted)
    digest = hashlib.sha256()
    count = 0
    while True:
        rows = cursor.fetchmany(500)
        if not rows:
            break
        for row in rows:
            payload = json.dumps(
                [value_for_hash(item) for item in row],
                ensure_ascii=True,
                separators=(",", ":")
            ).encode("utf-8")
            digest.update(payload)
            digest.update(b"\\n")
            count += 1
    return count, digest.hexdigest()

def main():
    if len(sys.argv) != 3:
        print("Usage: python3 scripts/verify-sql-dump-parity.py <source.sql> <transformed.sql>", file=sys.stderr)
        return 2
    connections, paths = [], []
    try:
        for path in sys.argv[1:]:
            connection, db_path = open_dump(path)
            connections.append(connection)
            paths.append(db_path)
        source, transformed = connections
        source_integrity = source.execute("PRAGMA integrity_check").fetchone()[0]
        transformed_integrity = transformed.execute("PRAGMA integrity_check").fetchone()[0]
        source_fk = source.execute("PRAGMA foreign_key_check").fetchall()
        transformed_fk = transformed.execute("PRAGMA foreign_key_check").fetchall()
        source_schema = schema_objects(source)
        transformed_schema = schema_objects(transformed)
        source_tables = table_names(source)
        transformed_tables = table_names(transformed)
        differences = []
        if source_tables != transformed_tables:
            differences.append({"type": "table-list", "source": source_tables, "transformed": transformed_tables})
        for table in source_tables:
            left_count, left_hash = table_hash(source, table)
            right_count, right_hash = table_hash(transformed, table)
            if left_count != right_count or left_hash != right_hash:
                differences.append({
                    "type": "table-data",
                    "table": table,
                    "source_rows": left_count,
                    "transformed_rows": right_count,
                    "source_sha256": left_hash,
                    "transformed_sha256": right_hash
                })
        schema_equal = source_schema == transformed_schema
        result = {
            "source_integrity": source_integrity,
            "transformed_integrity": transformed_integrity,
            "source_foreign_key_violations": len(source_fk),
            "transformed_foreign_key_violations": len(transformed_fk),
            "schema_objects_equal": schema_equal,
            "schema_object_count": len(source_schema),
            "application_table_count": len(source_tables),
            "row_differences": differences,
            "result": "PASS" if (
                source_integrity == "ok" and transformed_integrity == "ok" and
                not source_fk and not transformed_fk and schema_equal and not differences
            ) else "FAIL"
        }
        print(json.dumps(result, ensure_ascii=True))
        return 0 if result["result"] == "PASS" else 1
    finally:
        for connection in connections:
            connection.close()
        for path in paths:
            try:
                os.remove(path)
            except FileNotFoundError:
                pass

if __name__ == "__main__":
    raise SystemExit(main())
