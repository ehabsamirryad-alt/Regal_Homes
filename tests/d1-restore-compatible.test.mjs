import test from "node:test";
import assert from "node:assert/strict";
import { transformSqlDump } from "../scripts/d1-restore-compatible.mjs";

test("small D1 dumps remain byte-for-byte unchanged", () => {
  const sql = 'CREATE TABLE "t" ("id" TEXT PRIMARY KEY,"payload" TEXT);\nINSERT INTO "t" ("id","payload") VALUES (\'one\',\'small\');\n';
  const result = transformSqlDump(sql, { maxStatementChars: 1000 });
  assert.equal(result.sql, sql);
  assert.equal(result.stats.changedStatements, 0);
});

test("oversized JSON text is restored through bounded append updates", () => {
  const payload = JSON.stringify({ text: "O'Brien " + "😀".repeat(18000) });
  const sql = 'CREATE TABLE "reports" ("id" TEXT PRIMARY KEY,"payload_json" TEXT NOT NULL);\n' +
    'INSERT INTO "reports" ("id","payload_json") VALUES (\'report-1\',\'' + payload.replace(/'/g, "''") + '\');\n';
  const result = transformSqlDump(sql);
  assert.equal(result.stats.changedStatements, 1);
  assert.equal(result.stats.largeTextFields, 1);
  assert.ok(result.stats.chunkedUpdates > 1);
  assert.match(result.sql, /INSERT INTO "reports".*VALUES \('report-1',''\);/);
  assert.match(result.sql, /UPDATE "reports" SET "payload_json" = "payload_json" \|\|/);
  assert.ok(result.stats.maxOutputLineChars < 50000);
});

test("unexpected oversized multi-row inserts fail closed", () => {
  const huge = "x".repeat(60000);
  const sql = 'INSERT INTO "reports" ("id","payload_json") VALUES (\'a\',\'' + huge + '\'),(\'b\',\'small\');';
  assert.throws(() => transformSqlDump(sql), /Expected one VALUES row per oversized INSERT/);
});
