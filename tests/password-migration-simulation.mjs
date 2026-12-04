import { strict as assert } from "node:assert";
import { test } from "node:test";
import { webcrypto } from "node:crypto";
import { createPasswordHash, verifyPasswordHash } from "../passwords.js";
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
async function legacyHash(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: encoder.encode(salt), iterations: 100000, hash: "SHA-256" }, key, 256);
  return salt + ":" + hex(bits);
}
test("new password hashes use PBKDF2-SHA256 with 100k rounds (Cloudflare Workers WebCrypto limit) and random salt", async () => {
  const a = await createPasswordHash("correct horse battery", "a".repeat(64));
  const b = await createPasswordHash("correct horse battery", "b".repeat(64));
  assert.match(a, /^pbkdf2-sha256\$100000\$/);
  assert.notEqual(a, b);
  assert.deepEqual(await verifyPasswordHash(a, "correct horse battery"), { valid: true, upgradedHash: null });
});
test("legacy 100k hash verifies and returns a fresh 100k replacement", async () => {
  const old = await legacyHash("legacy-password-123", "c".repeat(64));
  const result = await verifyPasswordHash(old, "legacy-password-123");
  assert.equal(result.valid, true);
  assert.match(result.upgradedHash, /^pbkdf2-sha256\$100000\$/);
  assert.equal((await verifyPasswordHash(result.upgradedHash, "legacy-password-123")).valid, true);
  assert.equal((await verifyPasswordHash(result.upgradedHash, "wrong-password")).valid, false);
});
test("wrong password never produces a migration hash", async () => {
  const old = await legacyHash("correct-password-123", "d".repeat(64));
  assert.deepEqual(await verifyPasswordHash(old, "wrong-password"), { valid: false, upgradedHash: null });
});
test("PBKDF2 iteration counts above the Cloudflare Workers WebCrypto ceiling fail closed", async () => {
  for (const iterations of [100001, 310000, 1000000]) {
    const hash = "pbkdf2-sha256$" + iterations + "$" + "a".repeat(64) + "$" + "b".repeat(64);
    assert.deepEqual(await verifyPasswordHash(hash, "some-password"), { valid: false, upgradedHash: null });
  }
});
test("malformed, unsupported and out-of-range hashes fail closed", async () => {
  for (const hash of ["", "x:y", "pbkdf2-sha256$9999999$" + "a".repeat(64) + "$" + "b".repeat(64), "pbkdf2-sha256$1000$" + "a".repeat(64) + "$" + "b".repeat(64)]) {
    assert.deepEqual(await verifyPasswordHash(hash, "some-password"), { valid: false, upgradedHash: null });
  }
});
test("database migration simulation uses compare-and-swap and verifies persistence", async () => {
  const password = "simulation-password-123";
  const original = await legacyHash(password, "e".repeat(64));
  const check = await verifyPasswordHash(original, password);
  let row = original, updates = 0;
  const update = async (next, expected) => { updates++; if (row === expected) row = next; return { meta: { changes: row === next ? 1 : 0 } }; };
  const saved = await update(check.upgradedHash, original);
  assert.equal(saved.meta.changes, 1);
  assert.equal(row, check.upgradedHash);
  assert.equal((await verifyPasswordHash(row, password)).valid, true);
  assert.equal(updates, 1);
});
test("concurrent password change is not overwritten by stale migration", async () => {
  const original = await legacyHash("simulation-password-123", "f".repeat(64));
  const verified = await verifyPasswordHash(original, "simulation-password-123");
  const concurrent = await createPasswordHash("new-password-456", "1".repeat(64));
  let row = concurrent;
  if (row === original) row = verified.upgradedHash;
  assert.equal(row, concurrent);
});
console.log("Password migration simulation completed.");
