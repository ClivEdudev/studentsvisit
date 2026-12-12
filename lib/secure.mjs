// Node-side security helpers: encryption at rest and random IDs.
import crypto from "node:crypto";

// ---------------------------------------------------------------- encryption (AES-256-GCM)
// Every record stored in Netlify Blobs is encrypted with SV_DATA_KEY before it leaves the
// function. Someone who could read the storage directly would see only random bytes.
let dataKey;
function key() {
  if (!dataKey) {
    const raw = Buffer.from(process.env.SV_DATA_KEY || "", "base64");
    if (raw.length !== 32) throw new Error("SV_DATA_KEY must be 32 random bytes, base64-encoded");
    dataKey = raw;
  }
  return dataKey;
}
export function encrypt(obj, label) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(label));  // ties the ciphertext to its storage key, so blobs can't be swapped
  const data = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), data]).toString("base64");
}
export function decrypt(text, label) {
  const buf = Buffer.from(text, "base64");
  if (buf[0] !== 1) throw new Error("Unknown data format");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), buf.subarray(1, 13));
  d.setAAD(Buffer.from(label));
  d.setAuthTag(buf.subarray(13, 29));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(29)), d.final()]).toString("utf8"));
}

export function randomId(bytes = 12) {
  return crypto.randomBytes(bytes).toString("base64url");
}
export function sha256(s) {
  return crypto.createHash("sha256").update(s).digest("base64url");
}
