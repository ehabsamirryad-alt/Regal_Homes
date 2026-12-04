const encoder = new TextEncoder();
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes) {
  let bits = 0, value = 0, out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(input) {
  const clean = String(input).toUpperCase().replace(/=+$/,"").replace(/\s/g,"");
  let bits = 0, value = 0;
  const out = [];
  for (const char of clean) {
    const n = BASE32.indexOf(char);
    if (n < 0) throw new Error("Invalid base32 secret");
    value = (value << 5) | n; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}

export function createTotpSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return { bytes, base32: base32Encode(bytes) };
}

export async function totpAt(secret, counter) {
  const key = await crypto.subtle.importKey("raw", secret, {name:"HMAC",hash:"SHA-1"}, false, ["sign"]);
  const msg = new Uint8Array(8);
  let n = BigInt(counter);
  for (let i=7;i>=0;i--) { msg[i] = Number(n & 255n); n >>= 8n; }
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = mac[mac.length-1] & 15;
  const binary = ((mac[offset]&127)<<24) | ((mac[offset+1]&255)<<16) | ((mac[offset+2]&255)<<8) | (mac[offset+3]&255);
  return String(binary % 1000000).padStart(6,"0");
}

export async function verifyTotp(secretBase32, code, now=Date.now(), lastCounter=-1) {
  if (!/^\d{6}$/.test(String(code))) return {valid:false,counter:null};
  const secret = base32Decode(secretBase32);
  const current = Math.floor(now / 30000);
  for (const counter of [current-1,current,current+1]) {
    if (counter <= lastCounter || counter < 0) continue;
    const expected = await totpAt(secret,counter);
    if (constantTimeEqual(expected,String(code))) return {valid:true,counter};
  }
  return {valid:false,counter:null};
}

function constantTimeEqual(a,b) {
  const x=encoder.encode(a), y=encoder.encode(b);
  let diff=x.length ^ y.length;
  for(let i=0;i<Math.max(x.length,y.length);i++) diff |= (x[i%x.length]||0) ^ (y[i%y.length]||0);
  return diff===0;
}

function fromBase64(value) {
  const raw=atob(value);
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}

export async function encryptTotpSecret(secretBase32, encryptionKeyBase64) {
  if (!encryptionKeyBase64) throw new Error("MFA_ENCRYPTION_KEY is not configured");
  const raw=fromBase64(encryptionKeyBase64);
  if(raw.length!==32) throw new Error("MFA_ENCRYPTION_KEY must be 32 bytes (base64)");
  const key=await crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt"]);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,encoder.encode(secretBase32));
  return "v1."+base64Url(iv)+"."+base64Url(new Uint8Array(cipher));
}

export async function decryptTotpSecret(envelope, encryptionKeyBase64) {
  if (!encryptionKeyBase64) throw new Error("MFA_ENCRYPTION_KEY is not configured");
  const raw=fromBase64(encryptionKeyBase64);
  if(raw.length!==32) throw new Error("MFA_ENCRYPTION_KEY must be 32 bytes (base64)");
  const parts=String(envelope).split(".");
  if(parts.length!==3 || parts[0]!=="v1") throw new Error("Unsupported encrypted MFA secret");
  const key=await crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["decrypt"]);
  const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:fromBase64(parts[1].replace(/-/g,"+").replace(/_/g,"/"))},key,fromBase64(parts[2].replace(/-/g,"+").replace(/_/g,"/")));
  return new TextDecoder().decode(plain);
}

function base64Url(bytes) {
  let binary=""; for(const b of bytes) binary+=String.fromCharCode(b);
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}

export function createRecoveryCodes(count=10) {
  if (!Number.isInteger(count) || count<5 || count>20) throw new Error("Invalid recovery-code count");
  const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({length:count},()=> {
    const bytes=crypto.getRandomValues(new Uint8Array(12));
    return Array.from(bytes,b=>alphabet[b%alphabet.length]).join("").match(/.{1,4}/g).join("-");
  });
}

export async function hashRecoveryCode(code, encryptionKeyBase64) {
  if (!encryptionKeyBase64) throw new Error("MFA_ENCRYPTION_KEY is not configured");
  const raw=fromBase64(encryptionKeyBase64);
  if(raw.length!==32) throw new Error("MFA_ENCRYPTION_KEY must be 32 bytes (base64)");
  const key=await crypto.subtle.importKey("raw",raw,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const normalized=String(code).toUpperCase().replace(/[^A-Z0-9]/g,"");
  const mac=await crypto.subtle.sign("HMAC",key,encoder.encode("REGAL-HOMES-MFA-RECOVERY:"+normalized));
  return Array.from(new Uint8Array(mac),b=>b.toString(16).padStart(2,"0")).join("");
}
