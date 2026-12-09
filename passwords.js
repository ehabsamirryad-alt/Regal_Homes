// Cloudflare Workers WebCrypto rejects PBKDF2 requests above 100,000 iterations.
// Keep this at the platform-supported ceiling so production login can verify hashes.
const ITERATIONS = 100000;
const MIN_ITERATIONS = 100000;
const MAX_ITERATIONS = 100000;
const encoder = new TextEncoder();
const toHex = (buffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, "0")).join("");
const equalHex = (left, right) => {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return mismatch === 0;
};
async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return toHex(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: encoder.encode(salt), iterations, hash: "SHA-256" }, key, 256));
}
export async function createPasswordHash(password, salt) {
  if (typeof password !== "string" || password.length < 8) throw new TypeError("Password must contain at least 8 characters");
  if (typeof salt !== "string" || !/^[a-f0-9]{64}$/i.test(salt)) throw new TypeError("Invalid password salt");
  return `pbkdf2-sha256$${ITERATIONS}$${salt}$${await derive(password, salt, ITERATIONS)}`;
}
export async function verifyPasswordHash(stored, password) {
  if (typeof stored !== "string" || typeof password !== "string") return { valid: false, upgradedHash: null };
  let salt, expected, iterations, needsUpgrade;
  const parts = stored.split("$");
  if (parts[0] === "pbkdf2-sha256" && parts.length === 4) {
    iterations = Number(parts[1]); salt = parts[2]; expected = parts[3];
    needsUpgrade = iterations < ITERATIONS;
  } else {
    const legacy = stored.split(":");
    if (legacy.length !== 2) return { valid: false, upgradedHash: null };
    salt = legacy[0]; expected = legacy[1]; iterations = 100000; needsUpgrade = true;
  }
  if (!salt || !/^[a-f0-9]{64}$/i.test(salt) || !/^[a-f0-9]{64}$/i.test(expected) ||
      !Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    return { valid: false, upgradedHash: null };
  }
  const actual = await derive(password, salt, iterations);
  if (!equalHex(actual, expected.toLowerCase())) return { valid: false, upgradedHash: null };
  const upgradedHash = needsUpgrade ? await createPasswordHash(password, toHex(crypto.getRandomValues(new Uint8Array(32)))) : null;
  return { valid: true, upgradedHash };
}



