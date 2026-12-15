// Local test server that behaves like Cloudflare Pages: static files from public/ (with the
// same headers), unknown paths fall back to index.html, and /api/* goes to the back end.
// Data goes to ./.local-data, encrypted with a test key. Plain http, so cookies drop "Secure".
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { handle } from "../lib/app.mjs";
import { useLocal } from "../lib/store.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const dataDir = process.env.SV_LOCAL_DIR || path.join(root, ".local-data");
const env = {
  SV_INSECURE_DEV: "1",
  SV_DATA_KEY: crypto.createHash("sha256").update("local-dev-only").digest("base64"),
  SV_SESSION_SECRET: "local-dev-session-secret-0123456789abcdef",
  SV_SETUP_KEY: "local-setup-key-0123456789abcdef",
  SV_ADMIN_TELEGRAM_IDS: process.env.SV_ADMIN_TELEGRAM_IDS || "1001",   // first Telegram user to open becomes admin
};

// Filesystem stand-in for the Cloudflare R2 photo bucket.
const photoDir = path.join(dataDir, "photos");
env.PHOTOS = {
  async put(key, bytes) { await fs.mkdir(photoDir, { recursive: true }); await fs.writeFile(path.join(photoDir, encodeURIComponent(key)), Buffer.from(bytes)); return { key }; },
  async get(key) { try { const b = await fs.readFile(path.join(photoDir, encodeURIComponent(key))); return { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; } catch { return null; } },
  async delete(key) { await fs.rm(path.join(photoDir, encodeURIComponent(key)), { force: true }); },
};

// Build a signed Telegram initData string for local testing, so we can open the Mini App as a staff member.
export function devInitData(user, token = env.TELEGRAM_BOT_TOKEN || "000:LOCAL") {
  const fields = { user: JSON.stringify(user), auth_date: Math.floor(Date.now() / 1000), query_id: "AAF_dev" };
  const dcs = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  const hash = crypto.createHmac("sha256", secret).update(dcs).digest("hex");
  const p = new URLSearchParams(fields); p.set("hash", hash);
  return p.toString();
}
// TG_STUB=1: pretend a Telegram bot is set up; messages the bot would send are printed instead.
if (process.env.TG_STUB === "1") {
  env.TELEGRAM_BOT_TOKEN = "000:LOCAL";
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opt) => {
    if (!String(url).startsWith("https://api.telegram.org/")) return realFetch(url, opt);
    const method = String(url).split("/").pop();
    if (method === "sendMessage") console.log("[telegram →", JSON.parse(opt.body).chat_id + "]", JSON.parse(opt.body).text.split("\n")[0]);
    const result = method === "getMe" ? { username: "local_test_bot" } : method === "getWebhookInfo" ? { url: "", pending_update_count: 0 } : true;
    return new Response(JSON.stringify({ ok: true, result }));
  };
}

// File-based stand-in for the D1 database, with the same version checks.
const file = (k) => path.join(dataDir, encodeURIComponent(k));
async function read(k) { try { return JSON.parse(await fs.readFile(file(k), "utf8")); } catch { return null; } }
useLocal({
  async get(k) { const r = await read(k); return r ? { data: r.v, ver: r.ver } : { data: null, ver: null }; },
  async put(k, v, ver) {
    await fs.mkdir(dataDir, { recursive: true });
    const cur = await read(k);
    if (ver === null && cur) return false;
    if (typeof ver === "number" && (!cur || cur.ver !== ver)) return false;
    await fs.writeFile(file(k), JSON.stringify({ v, ver: cur ? cur.ver + 1 : 1 }));
    return true;
  },
  async del(k) { await fs.rm(file(k), { force: true }); },
  async list(prefix) { try { return (await fs.readdir(dataDir)).map(decodeURIComponent).filter((k) => k.startsWith(prefix)).sort(); } catch { return []; } },
});

// Headers from public/_headers, applied like Cloudflare does.
const rules = [];
for (const block of (await fs.readFile(path.join(root, "public/_headers"), "utf8")).split(/\n(?=\S)/)) {
  const [pat, ...lines] = block.split("\n").filter(Boolean);
  rules.push({ pat: pat.trim(), headers: lines.map((l) => l.trim().split(/:\s(.+)/)).filter((x) => x[1]) });
}
const matches = (pat, p) => pat === p || (pat.endsWith("/*") && p.startsWith(pat.slice(0, -1)));

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".pmtiles": "application/octet-stream", ".txt": "text/plain" };
async function staticFile(url, req) {
  const pub = path.join(root, "public");
  let f = path.join(pub, path.normalize(url.pathname));
  let st = await fs.stat(f).catch(() => null);
  if (st && st.isDirectory()) { f = path.join(f, "index.html"); st = await fs.stat(f).catch(() => null); }
  if (!st || !f.startsWith(pub)) f = path.join(pub, "index.html");     // single-page app fallback
  const buf = await fs.readFile(f), type = TYPES[path.extname(f)] || "application/octet-stream";
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get("range") || "");
  if (m && process.env.NO_RANGE !== "1") {   // NO_RANGE=1 imitates Cloudflare Pages, which ignores Range
    const a = +m[1], b = m[2] ? Math.min(+m[2], buf.length - 1) : buf.length - 1;
    return new Response(buf.subarray(a, b + 1), { status: 206, headers: { "content-type": type, "content-range": `bytes ${a}-${b}/${buf.length}`, "accept-ranges": "bytes" } });
  }
  const etag = `"${st ? st.size + "-" + Math.round(st.mtimeMs) : buf.length}"`;
  return new Response(req.method === "HEAD" ? null : buf, { headers: { "content-type": type, etag } });
}

const port = +(process.env.PORT || 8888);
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const url = new URL(req.url, `http://${req.headers.host}`);
  const request = new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const platform = { env, ip: req.socket.remoteAddress, geo: { city: "Andijan", latitude: "40.7821", longitude: "72.3442", country: { name: "UZ" } } };
  const r = url.pathname.startsWith("/api/") ? await handle(request, platform) : await staticFile(url, request);
  const headers = {};
  if (!url.pathname.startsWith("/api/")) for (const rule of rules) if (matches(rule.pat, url.pathname)) for (const [k, v] of rule.headers) headers[k.toLowerCase()] = v;
  r.headers.forEach((v, k) => { headers[k] = k === "set-cookie" ? r.headers.getSetCookie() : v; });
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => {
  const idData = devInitData({ id: 1001, first_name: "Dev", last_name: "Admin", username: "devadmin" });
  console.log(`Local test server: http://localhost:${port}/`);
  console.log(`Open as admin (Mini App):  http://localhost:${port}/#tgWebAppData=${encodeURIComponent(idData)}&tgWebAppVersion=7.0&tgWebAppPlatform=web`);
});
