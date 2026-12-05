import test from "node:test";
import assert from "node:assert/strict";
import { base32Encode, createTotpSecret, totpAt, verifyTotp, encryptTotpSecret, decryptTotpSecret, createRecoveryCodes, hashRecoveryCode, totpUri, encryptSessionMetadata, decryptSessionMetadata } from "../mfa.js";

test("RFC 6238 TOTP uses six digit codes", async () => {
  const secret = new TextEncoder().encode("12345678901234567890");
  assert.equal(await totpAt(secret, 1), "287082");
});
test("new TOTP secret is 160-bit base32 and verifies within drift window", async () => {
  const secret = createTotpSecret();
  assert.match(secret.base32, /^[A-Z2-7]{32}$/);
  assert.equal(base32Encode(secret.bytes), secret.base32);
  const now = 1_700_000_000_000, counter = Math.floor(now / 30000);
  const code = await totpAt(secret.bytes, counter);
  assert.deepEqual(await verifyTotp(secret.base32, code, now), { valid: true, counter });
  assert.equal((await verifyTotp(secret.base32, code, now, counter)).valid, false, "a used time-step cannot be reused");
  assert.equal((await verifyTotp(secret.base32, "00000", now)).valid, false);
  assert.equal((await verifyTotp(secret.base32, "abcdef", now)).valid, false);
  await assert.rejects(() => verifyTotp("not-a-secret!", "123456", now), /Invalid base32 secret/);
});
test("Microsoft Authenticator-compatible provisioning URI has expected issuer and parameters", () => {
  const uri = new URL(totpUri("JBSWY3DPEHPK3PXP", "Admin"));
  assert.equal(uri.protocol, "otpauth:");
  assert.equal(uri.hostname, "totp");
  assert.equal(uri.searchParams.get("issuer"), "REGAL HOMES");
  assert.equal(uri.searchParams.get("algorithm"), "SHA1");
  assert.equal(uri.searchParams.get("digits"), "6");
  assert.equal(uri.searchParams.get("period"), "30");
});
test("encrypted TOTP secret round-trips and rejects tampering and malformed payloads", async () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const encrypted = await encryptTotpSecret("JBSWY3DPEHPK3PXP", key);
  assert.equal(await decryptTotpSecret(encrypted, key), "JBSWY3DPEHPK3PXP");
  await assert.rejects(() => decryptTotpSecret(encrypted.slice(0, -2) + "aa", key));
  await assert.rejects(() => decryptTotpSecret("v1.%%% .abc", key));
  await assert.rejects(() => encryptTotpSecret("secret", Buffer.alloc(16).toString("base64")));
});
test("session metadata is AES-GCM encrypted with a purpose-derived key and authenticated on decrypt", async () => {
  const key = Buffer.alloc(32, 11).toString("base64");
  const metadata = { ip: "203.0.113.42", userAgent: "Synthetic Browser/1.0" };
  const encrypted = await encryptSessionMetadata(metadata, key);
  assert.match(encrypted, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(encrypted, /203\.0\.113\.42|Synthetic Browser/);
  assert.deepEqual(await decryptSessionMetadata(encrypted, key), metadata);
  await assert.rejects(() => decryptSessionMetadata(encrypted, Buffer.alloc(32, 12).toString("base64")));
  await assert.rejects(() => decryptSessionMetadata(encrypted.slice(0, -2) + "aa", key));
  assert.equal(await encryptSessionMetadata(metadata, null), null);
  assert.equal(await decryptSessionMetadata(null, null), null);
});
test("recovery codes are unique, normalized and keyed with a purpose-derived HMAC key", async () => {
  const codes = createRecoveryCodes(10);
  assert.equal(new Set(codes).size, 10);
  assert.match(codes[0], /^[A-Z2-9]{4}(-[A-Z2-9]{4}){2}$/);
  const key = Buffer.alloc(32, 8).toString("base64");
  assert.equal(await hashRecoveryCode(codes[0], key), await hashRecoveryCode(codes[0].toLowerCase(), key));
  assert.notEqual(await hashRecoveryCode(codes[0], key), await hashRecoveryCode(codes[1], key));
  await assert.rejects(() => hashRecoveryCode("bad", key));
  assert.notEqual(await hashRecoveryCode(codes[0], key), await hashRecoveryCode(codes[0], Buffer.alloc(32, 9).toString("base64")));
});
test("recovery-code count is constrained", () => {
  assert.throws(() => createRecoveryCodes(4));
  assert.throws(() => createRecoveryCodes(21));
});
