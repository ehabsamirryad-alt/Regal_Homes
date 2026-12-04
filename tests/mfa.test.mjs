import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto = webcrypto;
import { base32Encode, createTotpSecret, totpAt, verifyTotp, encryptTotpSecret, decryptTotpSecret, createRecoveryCodes, hashRecoveryCode } from "../mfa.js";

test("RFC 6238 TOTP uses six digit time-based codes", async () => {
  const secret = new TextEncoder().encode("12345678901234567890");
  assert.equal(await totpAt(secret, 1), "287082");
});
test("new TOTP secret is 160-bit base32 and verifies with drift window", async () => {
  const secret = createTotpSecret();
  assert.match(secret.base32, /^[A-Z2-7]{32}$/);
  const now = 1_700_000_000_000;
  const code = await totpAt(secret.bytes, Math.floor(now/30000));
  assert.deepEqual(await verifyTotp(secret.base32, code, now), {valid:true,counter:Math.floor(now/30000)});
  assert.equal((await verifyTotp(secret.base32, "000000", now)).valid, false);
});
test("encrypted secret round-trips and rejects tampering", async () => {
  const key = Buffer.alloc(32,7).toString("base64");
  const encrypted = await encryptTotpSecret("JBSWY3DPEHPK3PXP",key);
  assert.equal(await decryptTotpSecret(encrypted,key),"JBSWY3DPEHPK3PXP");
  await assert.rejects(()=>decryptTotpSecret(encrypted.slice(0,-2)+"aa",key));
});
test("recovery codes are unique and hashed with keyed HMAC", async () => {
  const codes=createRecoveryCodes(10);
  assert.equal(new Set(codes).size,10);
  assert.match(codes[0],/^[A-Z2-9]{4}(-[A-Z2-9]{4}){2}$/);
  const key=Buffer.alloc(32,8).toString("base64");
  assert.equal(await hashRecoveryCode(codes[0],key),await hashRecoveryCode(codes[0].toLowerCase(),key));
  assert.notEqual(await hashRecoveryCode(codes[0],key),await hashRecoveryCode(codes[1],key));
});
