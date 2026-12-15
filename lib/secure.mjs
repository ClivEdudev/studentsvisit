// Security helpers built on Web Crypto, so they run the same on Cloudflare and in Node:
// encryption at rest (AES-256-GCM), SHA-256 hashes and random IDs.

const enc = new TextEncoder(), dec = new TextDecoder();

export function b64(bytes) {
  let s = "";
  const u = new Uint8Array(bytes);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(str) { return Uint8Array.from(atob(str), (c) => c.charCodeAt(0)); }
export const b64u = (bytes) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = (s) => unb64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));

// ---------------------------------------------------------------- encryption at rest
// Every record is encrypted with SV_DATA_KEY before it is stored. The storage key is bound in as
// "additional data", so an encrypted record can't be moved to another key without detection.
let keyPromise = null, keySource = null;
export function setDataKey(base64Key) {
  if (base64Key === keySource) return;
  keySource = base64Key;
  keyPromise = (async () => {
    let raw;
    try { raw = unb64(base64Key || ""); } catch { raw = new Uint8Array(0); }
    if (raw.length !== 32) throw new Error("SV_DATA_KEY must be 32 random bytes, base64-encoded");
    return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  })();
}
async function key() {
  if (!keyPromise) throw new Error("SV_DATA_KEY is not set");
  return keyPromise;
}
export async function encrypt(obj, label) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(label) }, await key(), enc.encode(JSON.stringify(obj)));
  const out = new Uint8Array(1 + 12 + ct.byteLength);
  out[0] = 2; out.set(iv, 1); out.set(new Uint8Array(ct), 13);
  return b64(out);
}
export async function decrypt(text, label) {
  const buf = unb64(text);
  if (buf[0] !== 2) throw new Error("Unknown data format");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.subarray(1, 13), additionalData: enc.encode(label) }, await key(), buf.subarray(13));
  return JSON.parse(dec.decode(pt));
}

// Raw-bytes variants, for files (e.g. visit photos) stored in R2. Same key, same tamper-binding
// via the storage key as additional data; returns/consumes Uint8Array rather than base64 text.
export async function encryptBytes(bytes, label) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(label) }, await key(), bytes);
  const out = new Uint8Array(1 + 12 + ct.byteLength);
  out[0] = 3; out.set(iv, 1); out.set(new Uint8Array(ct), 13);
  return out;
}
export async function decryptBytes(buf, label) {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u[0] !== 3) throw new Error("Unknown file format");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.subarray(1, 13), additionalData: enc.encode(label) }, await key(), u.subarray(13));
  return new Uint8Array(pt);
}

// ---------------------------------------------------------------- hashes and IDs
export async function sha256(s) {
  return b64u(await crypto.subtle.digest("SHA-256", enc.encode(String(s))));
}
export function randomId(bytes = 12) {
  return b64u(crypto.getRandomValues(new Uint8Array(bytes)));
}
