#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { randomBytes, createCipheriv, createDecipheriv, createHash, timingSafeEqual } from "node:crypto";

const [mode, input, output] = process.argv.slice(2);
const keyHex = process.env.D1_BACKUP_ENCRYPTION_KEY || "";
if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
  console.error("D1_BACKUP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes).");
  process.exit(2);
}
if (!["encrypt", "decrypt"].includes(mode) || !input || !output) {
  console.error("Usage: node scripts/d1-backup-crypto.mjs <encrypt|decrypt> <input> <output>");
  process.exit(2);
}
const key = Buffer.from(keyHex, "hex");
const source = await readFile(input);
if (mode === "encrypt") {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const ciphertext = Buffer.concat([cipher.update(source), cipher.final()]);
  const tag = cipher.getAuthTag();
  await writeFile(output, Buffer.concat([Buffer.from("RHDB1"), iv, tag, ciphertext]), { mode: 0o600 });
  console.log(JSON.stringify({ mode, bytes: ciphertext.length, sha256: createHash("sha256").update(source).digest("hex") }));
} else {
  if (source.length < 33 || source.subarray(0, 5).toString() !== "RHDB1") {
    console.error("Invalid backup envelope.");
    process.exit(3);
  }
  const iv = source.subarray(5, 17);
  const tag = source.subarray(17, 33);
  const ciphertext = source.subarray(33);
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  let plaintext;
  try {
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    console.error("Backup authentication failed: wrong key or corrupted ciphertext.");
    process.exit(4);
  }
  await writeFile(output, plaintext, { mode: 0o600 });
  console.log(JSON.stringify({ mode, bytes: plaintext.length, sha256: createHash("sha256").update(plaintext).digest("hex") }));
}
