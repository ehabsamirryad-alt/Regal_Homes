const encoder = new TextEncoder();
const decoder = new TextDecoder();
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function base32Encode(bytes) {
  let bits = 0, value = 0, out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(input) {
  const clean = String(input).toUpperCase().replace(/=+$/, "").replace(/\s/g, "");
  if (!clean || !/^[A-Z2-7]+$/.test(clean)) throw new Error("Invalid base32 secret");
  let bits = 0, value = 0; const out = [];
  for (const char of clean) {
    value = (value << 5) | BASE32.indexOf(char); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  if (bits && (value & ((1 << bits) - 1)) !== 0) throw new Error("Invalid base32 padding bits");
  return new Uint8Array(out);
}

export function createTotpSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return { bytes, base32: base32Encode(bytes) };
}

export function totpUri(secretBase32, account = "Admin", issuer = "REGAL HOMES") {
  base32Decode(secretBase32);
  const label = encodeURIComponent(issuer + ":" + account);
  const query = new URLSearchParams({ secret: secretBase32, issuer, algorithm: "SHA1", digits: "6", period: "30" });
  return "otpauth://totp/" + label + "?" + query.toString();
}

export async function totpAt(secret, counter) {
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new Uint8Array(8); let n = BigInt(counter);
  for (let i = 7; i >= 0; i--) { msg[i] = Number(n & 255n); n >>= 8n; }
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = mac[mac.length - 1] & 15;
  const binary = ((mac[offset] & 127) << 24) | ((mac[offset + 1] & 255) << 16) | ((mac[offset + 2] & 255) << 8) | (mac[offset + 3] & 255);
  return String(binary % 1000000).padStart(6, "0");
}

function constantTimeEqual(a, b) {
  const x = encoder.encode(String(a)), y = encoder.encode(String(b));
  let diff = x.length ^ y.length;
  const length = Math.max(x.length, y.length);
  for (let i = 0; i < length; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

export async function verifyTotp(secretBase32, code, now = Date.now(), lastCounter = -1) {
  if (!/^\d{6}$/.test(String(code))) return { valid: false, counter: null };
  const secret = base32Decode(secretBase32), current = Math.floor(now / 30000);
  for (const counter of [current - 1, current, current + 1]) {
    if (counter <= lastCounter || counter < 0) continue;
    if (constantTimeEqual(await totpAt(secret, counter), String(code))) return { valid: true, counter };
  }
  return { valid: false, counter: null };
}

function fromBase64(value) {
  const input = String(value);
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input)) throw new Error("Invalid base64 key");
  const raw = atob(input);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
function toBase64Url(bytes) {
  let binary = ""; for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64Url(value) {
  const input = String(value);
  if (!/^[A-Za-z0-9_-]+$/.test(input)) throw new Error("Invalid encrypted MFA payload");
  const standard = input.replace(/-/g, "+").replace(/_/g, "/");
  return fromBase64(standard + "=".repeat((4 - standard.length % 4) % 4));
}
function rootKeyFromBase64(value) {
  if (!value) throw new Error("MFA_ENCRYPTION_KEY is not configured");
  const raw = fromBase64(value);
  if (raw.length !== 32) throw new Error("MFA_ENCRYPTION_KEY must be 32 bytes (base64)");
  return raw;
}

export async function encryptTotpSecret(secretBase32, encryptionKeyBase64) {
  const raw = rootKeyFromBase64(encryptionKeyBase64);
  const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(secretBase32));
  return "v1." + toBase64Url(iv) + "." + toBase64Url(new Uint8Array(cipher));
}

export async function decryptTotpSecret(envelope, encryptionKeyBase64) {
  const raw = rootKeyFromBase64(encryptionKeyBase64), parts = String(envelope).split(".");
  if (parts.length !== 3 || parts[0] !== "v1") throw new Error("Unsupported encrypted MFA secret");
  const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64Url(parts[1]) }, key, fromBase64Url(parts[2]));
  return decoder.decode(plain);
}

async function sessionMetadataEncryptionKey(root) {
  const material = await crypto.subtle.importKey("raw", root, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode("REGAL-HOMES-AEGIS-v1"), info: encoder.encode("session-metadata-encryption") },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
}

export async function encryptSessionMetadata(value, encryptionKeyBase64) {
  if (!encryptionKeyBase64) return null;
  const root = rootKeyFromBase64(encryptionKeyBase64);
  const key = await sessionMetadataEncryptionKey(root);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = encoder.encode("REGAL-HOMES-SESSION-METADATA-v1");
  const plain = encoder.encode(JSON.stringify(value));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, plain);
  return "v1." + toBase64Url(iv) + "." + toBase64Url(new Uint8Array(cipher));
}

export async function decryptSessionMetadata(envelope, encryptionKeyBase64) {
  if (!envelope) return null;
  if (!encryptionKeyBase64) throw new Error("MFA_ENCRYPTION_KEY is not configured");
  const parts = String(envelope).split(".");
  if (parts.length !== 3 || parts[0] !== "v1") throw new Error("Unsupported session metadata envelope");
  const key = await sessionMetadataEncryptionKey(rootKeyFromBase64(encryptionKeyBase64));
  const additionalData = encoder.encode("REGAL-HOMES-SESSION-METADATA-v1");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64Url(parts[1]), additionalData }, key, fromBase64Url(parts[2]));
  return JSON.parse(decoder.decode(plain));
}

function randomUnbiasedIndex(max) {
  const limit = Math.floor(256 / max) * max;
  let byte;
  do { byte = crypto.getRandomValues(new Uint8Array(1))[0]; } while (byte >= limit);
  return byte % max;
}
export function createRecoveryCodes(count = 10) {
  if (!Number.isInteger(count) || count < 5 || count > 20) throw new Error("Invalid recovery-code count");
  return Array.from({ length: count }, () => {
    let value = "";
    for (let i = 0; i < 12; i++) value += RECOVERY_ALPHABET[randomUnbiasedIndex(RECOVERY_ALPHABET.length)];
    return value.match(/.{1,4}/g).join("-");
  });
}

async function recoveryHmacKey(root) {
  const material = await crypto.subtle.importKey("raw", root, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode("REGAL-HOMES-MFA-v1"), info: encoder.encode("recovery-code-hmac") },
    material, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]
  );
}
export async function hashRecoveryCode(code, encryptionKeyBase64) {
  const normalized = String(code).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z2-9]{12}$/.test(normalized)) throw new Error("Invalid recovery code");
  const key = await recoveryHmacKey(rootKeyFromBase64(encryptionKeyBase64));
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(normalized));
  return Array.from(new Uint8Array(mac), b => b.toString(16).padStart(2, "0")).join("");
}
