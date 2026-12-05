import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const migration = readFileSync(new URL("../database/l10-auth-mode.sql", import.meta.url), "utf8");

test("L10 auth mode is explicit, singleton, constrained and defaults safely to legacy", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS identity_auth_mode/);
  assert.match(migration, /id INTEGER PRIMARY KEY CHECK \(id = 1\)/);
  assert.match(migration, /mode TEXT NOT NULL CHECK \(mode IN \('legacy', 'per_user'\)\)/);
  assert.match(migration, /VALUES \(1, 'legacy'/);
  assert.match(migration, /INSERT OR IGNORE/);
  assert.doesNotMatch(migration, /VALUES \(1, 'per_user'/);
});

test("the migration does not silently activate the new authentication system", () => {
  assert.match(migration, /never activates per-user auth/i);
  assert.doesNotMatch(migration, /UPDATE identity_auth_mode SET mode\s*=\s*'per_user'/i);
});
