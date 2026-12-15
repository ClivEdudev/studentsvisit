// The whole back end: passkey sign-in, students, nearby search, visits, imports,
// staff accounts and the activity log.
import { generateRegistrationOptions, verifyRegistrationResponse,
         generateAuthenticationOptions, verifyAuthenticationResponse } from "@simplewebauthn/server";
import * as db from "./store.mjs";
import { sign, verify, getCookie, cookieNames } from "./sign.js";
import { randomId, sha256, b64u, unb64u, setDataKey } from "./secure.mjs";
import { handleUpdate, telegramSecret, tgApi, canReview, notifyStudent, notifyEditDecision } from "./bot.mjs";

let ENV = {};
const E = (k) => ENV[k];
const APP_NAME = () => E("SV_APP_NAME") || "Student visits";
const IDLE = 30 * 60, ABSOLUTE = 12 * 3600, TRUST_IDLE = 30 * 86400, TRUST_ABS = 90 * 86400, MAX_DEVICES = 5, CHALLENGE = 5 * 60, MAX_RADIUS = 5000;
const now = () => Date.now() / 1000;

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (data, status = 200, headers = {}) => {
  const h = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const [k, v] of Object.entries(headers)) for (const x of [].concat(v)) h.append(k, x);
  return new Response(JSON.stringify(data), { status, headers: h });
};
function names() { return cookieNames(E("SV_INSECURE_DEV") === "1"); }
function cookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly${names().secure}; SameSite=Strict; Max-Age=${maxAge}`;
}
function secret(k) {
  const v = E(k);
  if (!v || v.length < 32) throw new Error(`${k} is not set (needs 32+ characters)`);
  return v;
}
const CHAL = () => (names().secure ? "__Host-sv_chal" : "sv_chal");

// ---------------------------------------------------------------- activity log (one encrypted blob per day)
function dayKey(t = Date.now()) { return "audit/" + new Date(t).toISOString().slice(0, 10).replace(/-/g, ""); }
async function audit(ctx, user, action, detail = "") {
  const entry = { at: now(), username: user ? user.username : null, action, detail: String(detail).slice(0, 300), ip: ctx.ip || null };
  try { await db.update(dayKey(), { list: [] }, (d) => { d.list.push(entry); }); } catch (_) { /* never block the request */ }
}

// ---------------------------------------------------------------- failed attempts (rate limiting)
async function tooMany(key, limit = 10, windowS = 900) {
  const d = await db.get("fail/" + await sha256(key), { t: [] });
  return d.t.filter((t) => t > now() - windowS).length >= limit;
}
async function addFail(key) {
  await db.update("fail/" + await sha256(key), { t: [] }, (d) => { d.t = d.t.filter((t) => t > now() - 3600).concat(now()); });
}

// ---------------------------------------------------------------- users + sessions
const users = () => db.get("users", { next: 1, list: [] });

// ---------------------------------------------------------------- settings (faculties, campus areas)
const DEFAULT_SETTINGS = { faculties: [], campuses: [{ name: "Institute", lat: 40.7836, lon: 72.3445, r: 300 }] };
const getSettings = () => db.get("settings", DEFAULT_SETTINGS);
const normGroup = (g) => String(g || "").toUpperCase().replace(/\s+/g, "");

// ---------------------------------------------------------------- tutor review of Telegram registrations
async function reviewStudent(ctx, staff, sid, rev, approve, reason) {
  const s = await db.update("students", { next: 1, list: [] }, (d) => {
    const x = d.list.find((y) => y.id === sid);
    if (!x || x.status !== "pending" || (rev !== null && (x.rev || 0) !== rev) || !canReview(staff, x)) return null;
    Object.assign(x, { status: approve ? "approved" : "rejected", reviewed_by: staff.full_name || staff.username, reviewed_at: now(),
      reject_reason: approve ? "" : String(reason || "").slice(0, 300) });
    return { ...x };
  });
  if (!s) return null;
  await audit(ctx, staff, approve ? "student_approved" : "student_rejected", s.student_no);
  await notifyStudent(ENV, s, approve, s.reject_reason).catch(() => {});
  return s;
}
// ---------------------------------------------------------------- student edit requests (from the bot)
// A student asks to correct one field; the group's tutor approves, and only then is it applied.
const EDITABLE = { full_name: 1, student_no: 1, faculty: 1, field: 1, group_name: 1, phone: 1, address: 1, location: 1 };
async function applyEdit(ctx, staff, editId, approve, reason) {
  const e = (await db.get("edits", { next: 1, list: [] })).list.find((x) => x.id === editId && x.status === "pending");
  if (!e) return null;
  const stu = (await db.get("students", { next: 1, list: [] })).list.find((x) => x.id === e.student_id);
  if (!stu || !canReview(staff, stu)) return null;              // only the (current) group's tutor or an admin
  if (approve) {
    const res = await db.update("students", { next: 1, list: [] }, (d) => {
      const x = d.list.find((y) => y.id === e.student_id);
      if (!x) return "gone";
      if (e.field === "location") { x.lat = e.lat; x.lon = e.lon; }
      else if (e.field === "student_no") {
        const nn = String(e.new).toUpperCase();
        if (d.list.some((y) => y.id !== x.id && y.student_no === nn)) return "collision";
        x.student_no = nn;
      } else if (e.field === "group_name") x.group_name = String(e.new).toUpperCase().slice(0, 30);
      else if (EDITABLE[e.field]) x[e.field] = e.new;
      return { ...x };
    });
    if (res === "collision") return "collision";
    if (res === "gone") return null;
  }
  const done = await db.update("edits", { next: 1, list: [] }, (d) => {
    const x = d.list.find((y) => y.id === editId);
    if (!x || x.status !== "pending") return null;
    Object.assign(x, { status: approve ? "approved" : "rejected", reviewed_by: staff.full_name || staff.username,
      reviewed_at: now(), reason: approve ? "" : String(reason || "").slice(0, 300) });
    return { ...x };
  });
  if (!done) return null;
  await audit(ctx, staff, approve ? "edit_approved" : "edit_rejected", `${done.student_no} · ${done.label}`);
  await notifyEditDecision(ENV, done, approve).catch(() => {});
  return done;
}

const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role, active: u.active,
  groups: u.groups || [], tg_linked: !!u.tg_id, trusted_devices: (u.devices || []).length,
  passkeys: (u.creds || []).map((c) => ({ name: c.name, created: c.created, last_used: c.last_used || null })),
  setup_pending: !!u.setup, created: u.created });

// Normal sessions end after 30 idle minutes (and always after 12 hours) and the cookie dies with the browser.
// A trusted device, chosen by the person at sign-in, stays signed in for up to 30 days without use
// (90 days at most); it can be removed from the account menu, and an admin reset signs it out too.
async function sessionCookie(u, issued, dev) {
  const t = now(), abs = dev ? TRUST_ABS : ABSOLUTE;
  const tok = await sign({ t: "s", u: u.id, v: u.sv, i: issued || t, l: t, e: Math.floor((issued || t) + abs), ...(dev ? { d: dev } : {}) }, secret("SV_SESSION_SECRET"));
  return cookie(names().session, tok, dev ? TRUST_IDLE : ABSOLUTE);
}
async function load(req) {
  const s = await verify(getCookie(req, names().session), secret("SV_SESSION_SECRET"));
  if (!s || s.t !== "s") return null;
  const idle = s.d ? TRUST_IDLE : IDLE, abs = s.d ? TRUST_ABS : ABSOLUTE;
  if (now() - s.l > idle || now() - s.i > abs) return null;
  const u = (await users()).list.find((x) => x.id === s.u);
  if (!u || !u.active || u.sv !== s.v) return null;            // disabled or reset: signed out everywhere
  if (s.d && !(u.devices || []).some((d) => d.id === s.d)) return null;   // device no longer trusted
  return { user: u, s };
}
// Adds a trusted device to the person's account (keeps the newest few) and returns its id.
async function trustDevice(ctx, u, req, label) {
  const id = randomId(12);
  await db.update("users", null, (d) => {
    const x = d.list.find((y) => y.id === u.id);
    x.devices = (x.devices || []).concat({ id, name: deviceName(req, label), created: now(), seen: now() })
      .sort((a, b) => b.seen - a.seen).slice(0, MAX_DEVICES);
  });
  await audit(ctx, u, "device_trusted", deviceName(req, label));
  return id;
}

// ---------------------------------------------------------------- passkeys
// A one-time setup link lets a person create a passkey (fingerprint / Face ID / screen lock)
// on their own device. Afterwards they sign in with that passkey only: no password exists to guess or steal.
async function findSetup(token) {
  const all = await users();
  const setupKey = E("SV_SETUP_KEY");
  if (setupKey && setupKey.length >= 24 && token === setupKey) {
    if (all.list.length === 0)
      return { first: true, user: { id: 1, username: "admin", full_name: "Administrator", role: "admin", creds: [] } };
    // Recovery: while SV_SETUP_KEY is set, it can give the first admin a fresh passkey
    // (for example after the site's address changed). Delete the key again afterwards.
    const admin = all.list.filter((x) => x.role === "admin" && x.active).sort((a, b) => a.id - b.id)[0];
    if (admin) return { first: false, recovery: true, user: admin };
  }
  const h = await sha256(token);
  const u = all.list.find((x) => x.setup && x.setup.hash === h && x.active);
  return u ? { first: false, user: u } : null;
}
async function challengeCookie(kind, challenge, extra = {}) {
  const tok = await sign({ t: "chal", k: kind, c: challenge, ...extra, e: Math.floor(now() + CHALLENGE) }, secret("SV_SESSION_SECRET"));
  return cookie(CHAL(), tok, CHALLENGE);
}
async function readChallenge(req, kind) {
  const c = await verify(getCookie(req, CHAL()), secret("SV_SESSION_SECRET"));
  if (!c || c.t !== "chal" || c.k !== kind) throw new HttpError(400, "That took too long. Try again.");
  return c;
}
const clearChal = () => cookie(CHAL(), "", 0);
function deviceName(req, given) {
  if (given) return String(given).slice(0, 60);
  const ua = req.headers.get("user-agent") || "";
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Mac OS/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
  const br = /Telegram/.test(ua) ? "Telegram" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /YaBrowser/.test(ua) ? "Yandex" : /Edg\//.test(ua) ? "Edge"
    : /OPR\//.test(ua) ? "Opera" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "";
  return br ? `${os} · ${br}` : os;
}

// ---------------------------------------------------------------- geometry
function distBearing(lat1, lon1, lat2, lon2) {
  const R = 6371000, r = Math.PI / 180;
  const p1 = lat1 * r, p2 = lat2 * r, dp = p2 - p1, dl = (lon2 - lon1) * r;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const d = 2 * R * Math.asin(Math.sqrt(a));
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return [d, ((Math.atan2(y, x) / r) + 360) % 360];
}

// ---------------------------------------------------------------- students: validation + import mapping
const FIELDS = ["student_no", "full_name", "faculty", "field", "group_name", "phone", "address", "lat", "lon", "notes"];
function cleanStudent(d) {
  const s = {};
  for (const k of ["student_no", "full_name", "faculty", "field", "group_name", "phone", "address", "notes"]) s[k] = String(d[k] ?? "").trim().slice(0, 500);
  if (!s.student_no || !s.full_name) throw new HttpError(400, "Student number and full name are required");
  for (const k of ["lat", "lon"]) {
    const v = d[k];
    s[k] = v === null || v === undefined || String(v).trim() === "" ? null : Number(String(v).replace(",", "."));
    if (s[k] !== null && !Number.isFinite(s[k])) throw new HttpError(400, `${k === "lat" ? "Latitude" : "Longitude"} isn't a number`);
  }
  if ((s.lat === null) !== (s.lon === null)) throw new HttpError(400, "Give both latitude and longitude, or neither");
  if (s.lat !== null && (Math.abs(s.lat) > 90 || Math.abs(s.lon) > 180)) throw new HttpError(400, "Coordinates out of range");
  return s;
}
function upsert(store, s) {
  const cur = store.list.find((x) => x.student_no === s.student_no);
  if (cur) { Object.assign(cur, s, { updated: now() }); return ["updated", cur.id]; }
  const id = store.next++;
  store.list.push({ id, ...s, updated: now() });
  return ["added", id];
}
const ALIASES = {
  student_no: ["student_no", "student number", "student id", "id", "no", "talaba id", "id raqam", "номер"],
  full_name: ["full_name", "full name", "name", "fio", "f.i.o", "ism familiya", "фио", "ism"],
  faculty: ["faculty", "fakultet", "fakulteti", "факультет", "department", "kafedra"],
  field: ["field", "yo'nalish", "yonalish", "yo‘nalish", "direction", "specialty", "major", "направление", "специальность"],
  group_name: ["group_name", "group", "guruh", "группа"],
  phone: ["phone", "telefon", "tel", "телефон"],
  address: ["address", "manzil", "адрес"],
  lat: ["lat", "latitude", "kenglik", "широта"],
  lon: ["lon", "lng", "long", "longitude", "uzunlik", "долгота"],
  notes: ["notes", "note", "izoh", "примечание"],
};
function mapHeader(header) {
  const m = {};
  header.forEach((h, i) => {
    const key = String(h ?? "").trim().toLowerCase();
    for (const [f, list] of Object.entries(ALIASES)) if (list.includes(key) && !(f in m)) m[f] = i;
  });
  return m;
}
const csvCell = (v) => { const s = v === null || v === undefined ? "" : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// ---------------------------------------------------------------- router
// Called by the Cloudflare Pages Function (functions/api/[[path]].js) and by the local test server.
// env: the site's settings and bindings; ip / geo: from the platform.
export async function handle(req, platform) {
  ENV = platform.env || {};
  setDataKey(E("SV_DATA_KEY"));
  if (ENV.DB) db.useD1(ENV.DB);
  const ctx = { ip: platform.ip || null };
  const context = { geo: platform.geo || {} };
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  const rpID = url.hostname, origin = url.origin;
  try {
    // ------------------------------------------------ Telegram bot webhook (called by Telegram, not by browsers)
    if (p === "/api/telegram/hook" && m === "POST") {
      if (!E("TELEGRAM_BOT_TOKEN")) throw new HttpError(404, "Not found");
      if (req.headers.get("x-telegram-bot-api-secret-token") !== await telegramSecret(ENV, sha256)) throw new HttpError(404, "Not found");
      const update = await req.json().catch(() => null);
      if (update) {
        try {
          await handleUpdate(update, ENV, {
            db, now, cleanStudent, upsert, settings: getSettings, users,
            review: (staff, sid, rev, ok, why) => reviewStudent(ctx, staff, sid, rev, ok, why),
            applyEdit: (staff, editId, ok, why) => applyEdit(ctx, staff, editId, ok, why),
            centre: (E("SV_CENTRE") || "40.7836,72.3445").split(",").map(Number),
            audit: (action, detail) => audit(ctx, { username: "telegram-bot" }, action, detail),
          });
        } catch (e) { console.error("bot", e); }   // always answer 200 so Telegram doesn't resend forever
      }
      return json({ ok: true });
    }

    if (m !== "GET") {
      // Changes must come from this site's own page: blocks cross-site request forgery.
      const o = req.headers.get("origin");
      if (req.headers.get("x-sv") !== "1" || (o && new URL(o).host !== url.host)) throw new HttpError(400, "Bad request");
    }
    const body = m === "POST" ? await req.json().catch(() => ({})) : {};
    let mm;

    // ------------------------------------------------ passkey setup (from a one-time link)
    if ((mm = p.match(/^\/api\/setup\/([\w-]{20,})$/)) && m === "GET") {
      const s = await findSetup(mm[1]);
      if (!s) { await addFail("setup:" + ctx.ip); throw new HttpError(404, "This setup link isn't valid any more. Ask your admin for a new one."); }
      return json({ username: s.user.username, full_name: s.user.full_name, first: s.first, recovery: !!s.recovery,
        existing: s.recovery ? 0 : (s.user.creds || []).length });
    }
    if ((mm = p.match(/^\/api\/setup\/([\w-]{20,})\/options$/)) && m === "POST") {
      if (await tooMany("setup:" + ctx.ip)) throw new HttpError(429, "Too many attempts. Wait 15 minutes.");
      const s = await findSetup(mm[1]);
      if (!s) throw new HttpError(404, "This setup link isn't valid any more. Ask your admin for a new one.");
      const opts = await generateRegistrationOptions({
        rpName: APP_NAME(), rpID, userName: s.user.username, userDisplayName: s.user.full_name || s.user.username,
        userID: new TextEncoder().encode("sv-user-" + s.user.id), attestationType: "none",
        excludeCredentials: (s.user.creds || []).map((c) => ({ id: c.id, transports: c.transports })),
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });
      return json(opts, 200, { "set-cookie": await challengeCookie("reg", opts.challenge, { s: await sha256(mm[1]) }) });
    }
    if ((mm = p.match(/^\/api\/setup\/([\w-]{20,})\/verify$/)) && m === "POST") {
      const c = await readChallenge(req, "reg");
      if (c.s !== await sha256(mm[1])) throw new HttpError(400, "Try again.");
      const s = await findSetup(mm[1]);
      if (!s) throw new HttpError(404, "This setup link isn't valid any more. Ask your admin for a new one.");
      const tokenHash = await sha256(mm[1]);
      let v;
      try {
        v = await verifyRegistrationResponse({ response: body.response, expectedChallenge: c.c, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
      } catch (e) { v = { verified: false }; }
      if (!v.verified) { await addFail("setup:" + ctx.ip); throw new HttpError(400, "Your device didn't confirm the passkey. Try again."); }
      const cr = v.registrationInfo.credential;
      const cred = { id: cr.id, publicKey: b64u(cr.publicKey), counter: cr.counter, transports: cr.transports || [],
        name: deviceName(req, body.device), created: now() };
      const u = await db.update("users", { next: 1, list: [] }, (d) => {
        let x;
        if (s.first) {
          if (d.list.length) throw new HttpError(404, "This setup link isn't valid any more.");
          x = { id: d.next++, username: "admin", full_name: "Administrator", role: "admin", active: true, sv: 1, creds: [], setup: null, created: now() };
          d.list.push(x);
        } else {
          x = d.list.find((y) => y.id === s.user.id);
          if (!x) throw new HttpError(404, "This setup link isn't valid any more.");
          if (s.recovery) { x.creds = []; x.devices = []; x.sv++; }               // old passkeys are replaced, other sessions signed out
          else if (!x.setup || x.setup.hash !== tokenHash) throw new HttpError(404, "This setup link isn't valid any more.");
        }
        x.creds = (x.creds || []).concat(cred);
        x.setup = null;                                           // the link works once
        return { ...x };
      });
      await audit(ctx, u, s.first ? "setup" : s.recovery ? "admin_recovered" : "passkey_added", cred.name);
      const dev = body.trust === true ? await trustDevice(ctx, u, req, body.device) : null;
      return json({ ok: true }, 200, { "set-cookie": [await sessionCookie(u, null, dev), clearChal()] });
    }

    // ------------------------------------------------ location from your phone (no sign-in on the phone)
    // A signed-in computer makes a short-lived share code and shows it as a QR code. The phone opens
    // it, reads its own GPS and sends positions here; the computer collects them. The code only lets
    // the phone send a position for that one person, for 2 hours. Nothing about students is shown on the phone.
    if ((mm = p.match(/^\/api\/share\/([\w-]{20,})$/)) && (m === "GET" || m === "POST")) {
      const key = "share/" + await sha256(mm[1]);
      const sh = await db.get(key, null);
      if (!sh || sh.exp < now() || sh.stopped) throw new HttpError(404, "This link has expired. Make a new one on your computer.");
      if (m === "GET") {
        const u = (await users()).list.find((x) => x.id === sh.uid);
        return json({ name: u ? (u.full_name || u.username) : "", exp: sh.exp });
      }
      if (await tooMany("share:" + mm[1], 900, 900)) throw new HttpError(429, "Too many updates. Slow down.");
      const lat = Number(body.lat), lon = Number(body.lon), acc = Number(body.acc);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, "Bad position");
      await db.update(key, null, (d) => { if (d) d.pos = { lat, lon, acc: Number.isFinite(acc) ? Math.min(acc, 100000) : null, at: now() }; });
      await addFail("share:" + mm[1]);   // counts updates for the rate limit above
      return json({ ok: true });
    }

    // ------------------------------------------------ passkey sign-in
    if (p === "/api/login/options" && m === "POST") {
      if (await tooMany("ip:" + ctx.ip, 20)) throw new HttpError(429, "Too many attempts. Wait 15 minutes.");
      // List the known passkeys (id only, no transports) so the browser can find one on THIS device
      // and also offer "use a phone or tablet" (QR) when the passkey lives on another device.
      const allow = [];
      for (const u of (await users()).list) if (u.active) for (const c of (u.creds || [])) allow.push({ id: c.id });
      const opts = await generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials: allow });
      return json(opts, 200, { "set-cookie": await challengeCookie("auth", opts.challenge) });
    }
    if (p === "/api/login/verify" && m === "POST") {
      const c = await readChallenge(req, "auth");
      const credId = body.response && body.response.id;
      const all = await users();
      const u = all.list.find((x) => (x.creds || []).some((k) => k.id === credId));
      const cred = u && u.creds.find((k) => k.id === credId);
      let v = { verified: false };
      if (cred && u.active) {
        try {
          v = await verifyAuthenticationResponse({ response: body.response, expectedChallenge: c.c, expectedOrigin: origin, expectedRPID: rpID,
            credential: { id: cred.id, publicKey: unb64u(cred.publicKey), counter: cred.counter, transports: cred.transports }, requireUserVerification: true });
        } catch (e) { v = { verified: false }; }
      }
      if (!v.verified) {
        await addFail("ip:" + ctx.ip); await audit(ctx, u && u.active ? u : null, "login_failed", u && !u.active ? `${u.username} (disabled)` : "unknown passkey");
        throw new HttpError(401, "That passkey isn't recognised here. Ask your admin for a setup link.");
      }
      await db.update("users", null, (d) => {
        const k = d.list.find((y) => y.id === u.id).creds.find((x) => x.id === credId);
        k.counter = v.authenticationInfo.newCounter; k.last_used = now();
      });
      await audit(ctx, u, "login", cred.name);
      const dev = body.trust === true ? await trustDevice(ctx, u, req) : null;
      return json({ ok: true }, 200, { "set-cookie": [await sessionCookie(u, null, dev), clearChal()] });
    }

    if (p === "/api/logout" && m === "POST") {
      const cur = await load(req);
      if (cur && cur.s.d) await db.update("users", null, (d) => {   // signing out on a trusted device stops trusting it
        const x = d.list.find((y) => y.id === cur.user.id); if (x) x.devices = (x.devices || []).filter((k) => k.id !== cur.s.d);
      });
      return json({ ok: true }, 200, { "set-cookie": cookie(names().session, "", 0) });
    }

    // everything below needs a signed-in person
    const sess = await load(req);
    if (!sess) throw new HttpError(401, "Sign in again");
    const me = sess.user;
    let refresh = { "set-cookie": await sessionCookie(me, sess.s.i, sess.s.d) }; // sliding idle timeout
    if (sess.s.d) {   // note when a trusted device was last used (at most once an hour)
      const dv = (me.devices || []).find((k) => k.id === sess.s.d);
      if (dv && now() - dv.seen > 3600) await db.update("users", null, (d) => {
        const k = ((d.list.find((y) => y.id === me.id) || {}).devices || []).find((x) => x.id === sess.s.d); if (k) k.seen = now();
      });
    }
    const reply = (data, status = 200) => json(data, status, refresh);
    const isAdmin = me.role === "admin";

    // Rough position from the visitor's internet connection (city level), worked out by Netlify
    // itself. Used like Google/Yandex Maps do: to show the right area when the phone's own
    // location is blocked or slow. Nothing is sent to any other service.
    if (p === "/api/approx-location" && m === "GET") {
      const g = (context && context.geo) || {};
      const lat = Number(g.latitude), lon = Number(g.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) throw new HttpError(404, "Unknown");
      return reply({ lat, lon, city: g.city || "", country: (g.country && g.country.name) || "" });
    }

    if (p === "/api/share-start" && m === "POST") {
      const token = randomId(18);
      await db.set("share/" + await sha256(token), { uid: me.id, created: now(), exp: now() + 2 * 3600, pos: null });
      const link = `${origin}/share/${token}`;
      await audit(ctx, me, "phone_location_link");
      return reply({ token, link });
    }
    if ((mm = p.match(/^\/api\/share-poll\/([\w-]{20,})$/)) && m === "GET") {
      const sh = await db.get("share/" + await sha256(mm[1]), null);
      if (!sh || sh.uid !== me.id) throw new HttpError(404, "Not found");
      return reply({ pos: sh.pos, expired: sh.exp < now() || !!sh.stopped });
    }
    if ((mm = p.match(/^\/api\/share-stop\/([\w-]{20,})$/)) && m === "POST") {
      await db.update("share/" + await sha256(mm[1]), null, (d) => { if (d && d.uid === me.id) d.stopped = true; });
      return reply({ ok: true });
    }

    if (p === "/api/me" && m === "GET")
      return reply({ username: me.username, full_name: me.full_name, role: me.role, app_name: APP_NAME(),
        groups: me.groups || [], can_review: me.role === "admin" || (me.groups || []).length > 0, tg_linked: !!me.tg_id,
        bot: !!E("TELEGRAM_BOT_TOKEN"), trusted: !!sess.s.d,
        devices: (me.devices || []).map((d) => ({ id: d.id, name: d.name, created: d.created, seen: d.seen, current: d.id === sess.s.d })) });

    // ------------------------------------------------ trusted devices
    if (p === "/api/me/trust" && m === "POST") {
      if (sess.s.d) return reply({ ok: true });
      const dev = await trustDevice(ctx, me, req);
      return json({ ok: true }, 200, { "set-cookie": await sessionCookie(me, null, dev) });
    }
    if ((mm = p.match(/^\/api\/me\/devices\/([\w-]{6,40})\/remove$/)) && m === "POST") {
      const id = mm[1];
      await db.update("users", null, (d) => { const x = d.list.find((y) => y.id === me.id); x.devices = (x.devices || []).filter((k) => k.id !== id); });
      await audit(ctx, me, "device_removed", "");
      if (id === sess.s.d) return json({ ok: true, signed_out: false }, 200, { "set-cookie": await sessionCookie(me) });  // this device: back to a normal session
      return reply({ ok: true });
    }

    // ------------------------------------------------ tutors: check Telegram registrations
    if (p === "/api/me/telegram-code" && m === "POST") {
      if (!E("TELEGRAM_BOT_TOKEN")) throw new HttpError(400, "The Telegram bot isn't set up yet");
      const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", rnd = crypto.getRandomValues(new Uint8Array(8));
      const code = [...rnd].map((b) => A[b % A.length]).join("");
      await db.set("tglink/" + code, { uid: me.id, exp: now() + 600 });
      const meR = await tgApi(ENV, "getMe");
      return reply({ code, bot: meR.ok ? meR.result.username : null });
    }
    if (p === "/api/review" && m === "GET") {
      const all = (await db.get("students", { list: [] })).list.filter((x) => x.source === "telegram" && canReview(me, x));
      const pending = all.filter((x) => x.status === "pending").sort((a, b) => (a.submitted_at || 0) - (b.submitted_at || 0));
      const recent = all.filter((x) => x.status !== "pending" && x.reviewed_at > now() - 14 * 86400).sort((a, b) => b.reviewed_at - a.reviewed_at).slice(0, 30);
      return reply({ pending, recent, groups: me.groups || [], all_groups: me.role === "admin" });
    }
    if ((mm = p.match(/^\/api\/review\/(\d+)$/)) && m === "POST") {
      const r = await reviewStudent(ctx, me, +mm[1], null, !!body.approve, body.reason);
      if (!r) throw new HttpError(409, "Already checked, or not in your groups");
      return reply({ ok: true, status: r.status });
    }
    // edit requests the caller may review (shown on the To check page alongside registrations)
    if (p === "/api/edits" && m === "GET") {
      const stu = (await db.get("students", { list: [] })).list;
      const mine = (await db.get("edits", { list: [] })).list.filter((e) => {
        const s = stu.find((x) => x.id === e.student_id); return s && canReview(me, s);
      });
      const pending = mine.filter((e) => e.status === "pending").sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
      return reply({ pending });
    }
    if ((mm = p.match(/^\/api\/edits\/(\d+)$/)) && m === "POST") {
      const r = await applyEdit(ctx, me, +mm[1], !!body.approve, body.reason);
      if (r === "collision") throw new HttpError(409, "A student already has that ID");
      if (!r) throw new HttpError(409, "Already handled, or not in your groups");
      return reply({ ok: true, status: r.status });
    }

    // ------------------------------------------------ profile (own data, groups, students, visits)
    if (p === "/api/me/profile" && m === "GET") {
      const period = url.searchParams.get("period") || "30";
      const since = period === "all" ? 0 : now() - (period === "7" ? 7 : 30) * 86400;
      const [st, vs, us] = await Promise.all([db.get("students", { list: [] }), db.get("visits", { list: [] }), users()]);
      const myGroups = (me.groups || []).map(normGroup);
      const mine = me.role === "admin" ? st.list : st.list.filter((s) => myGroups.includes(normGroup(s.group_name)));
      const last = {};
      for (const v of vs.list) if (!last[v.student_id] || v.at > last[v.student_id]) last[v.student_id] = v.at;
      const groupCounts = {};
      for (const s of mine) { const g = s.group_name || "—"; groupCounts[g] = (groupCounts[g] || 0) + 1; }
      const students = mine.map((s) => ({ id: s.id, full_name: s.full_name, student_no: s.student_no, group_name: s.group_name,
        faculty: s.faculty || "", field: s.field || "", status: s.status || "approved", lat: s.lat, last_visit: last[s.id] || null }))
        .sort((a, b) => (a.group_name || "").localeCompare(b.group_name || "") || a.full_name.localeCompare(b.full_name));
      const byStudent = {}; for (const s of st.list) byStudent[s.id] = s;
      const myVisits = vs.list.filter((v) => v.user_id === me.id && v.at >= since).sort((a, b) => b.at - a.at)
        .map((v) => ({ at: v.at, note: v.note, student_id: v.student_id, full_name: (byStudent[v.student_id] || {}).full_name || "—", group_name: (byStudent[v.student_id] || {}).group_name || "" }));
      const distinctVisited = new Set(myVisits.map((v) => v.student_id)).size;
      return reply({ groups: Object.keys(groupCounts).sort().map((g) => ({ name: g, count: groupCounts[g] })),
        students, visits: myVisits, visit_count: myVisits.length, distinct_visited: distinctVisited, period,
        is_admin: me.role === "admin" });
    }

    // ------------------------------------------------ orders / visit assignments
    if (p === "/api/assignments" && m === "GET") {
      const [as, vs, us] = await Promise.all([db.get("assignments", { next: 1, list: [] }), db.get("visits", { list: [] }), users()]);
      const name = (id) => { const u = us.list.find((x) => x.id === id); return u ? (u.full_name || u.username) : "—"; };
      const enrich = (a) => {
        const visited = new Set(vs.list.filter((v) => v.user_id === a.tutor_id && v.at >= a.created_at).map((v) => v.student_id));
        const specificDone = (a.student_ids || []).filter((id) => visited.has(id));
        return { ...a, tutor_name: name(a.tutor_id), done: visited.size, specific_done: specificDone,
          overdue: a.deadline_at && a.deadline_at < now() && visited.size < (a.target || 0) };
      };
      const all = as.list.map(enrich).sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
      return reply({ mine: all.filter((a) => a.tutor_id === me.id), all: me.role === "admin" ? all : undefined });
    }

    // ------------------------------------------------ staff: nearby + students
    // Every approved student with a home location — for browsing without sharing where you are.
    if (p === "/api/all-students" && m === "GET") {
      const [st, vs] = await Promise.all([db.get("students", { next: 1, list: [] }), db.get("visits", { next: 1, list: [] })]);
      const last = {};
      for (const v of vs.list) if (!last[v.student_id] || v.at > last[v.student_id]) last[v.student_id] = v.at;
      const out = st.list.filter((s) => s.lat !== null && s.lat !== undefined && (!s.status || s.status === "approved"))
        .map((s) => ({ id: s.id, student_no: s.student_no, full_name: s.full_name, faculty: s.faculty || "", group_name: s.group_name, address: s.address, lat: s.lat, lon: s.lon, last_visit: last[s.id] || null }));
      await audit(ctx, me, "view_all", `${out.length} students`);
      return reply({ students: out });
    }
    if (p === "/api/nearby" && m === "GET") {
      const lat = Number(url.searchParams.get("lat")), lon = Number(url.searchParams.get("lon"));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, "Bad position");
      const r = Math.max(50, Math.min(MAX_RADIUS, Number(url.searchParams.get("r")) || 1000));
      const [st, vs] = await Promise.all([db.get("students", { next: 1, list: [] }), db.get("visits", { next: 1, list: [] })]);
      const last = {};
      for (const v of vs.list) if (!last[v.student_id] || v.at > last[v.student_id]) last[v.student_id] = v.at;
      const out = [];
      for (const s of st.list) {
        if (s.lat === null) continue;
        if (s.status && s.status !== "approved") continue;      // Telegram registrations wait for their tutor
        const [d, b] = distBearing(lat, lon, s.lat, s.lon);
        if (d <= r) out.push({ id: s.id, student_no: s.student_no, full_name: s.full_name, faculty: s.faculty || "", group_name: s.group_name, address: s.address,
          lat: s.lat, lon: s.lon, distance: Math.round(d), bearing: Math.round(b), last_visit: last[s.id] || null });
      }
      out.sort((a, b) => a.distance - b.distance);
      await audit(ctx, me, "nearby", `radius ${r} m, ${out.length} results`); // the staff member's position is not stored
      return reply({ students: out, radius: r });
    }

    if ((mm = p.match(/^\/api\/students\/(\d+)$/)) && m === "GET") {
      const id = +mm[1];
      const [st, vs, us] = await Promise.all([db.get("students", { list: [] }), db.get("visits", { list: [] }), users()]);
      const s = st.list.find((x) => x.id === id);
      if (!s) throw new HttpError(404, "Not found");
      const visits = vs.list.filter((v) => v.student_id === id).sort((a, b) => b.at - a.at).slice(0, 20).map((v) => {
        const u = us.list.find((x) => x.id === v.user_id) || {};
        return { at: v.at, note: v.note, full_name: u.full_name, username: u.username };
      });
      await audit(ctx, me, "view_student", s.student_no);
      return reply({ ...s, visits });
    }
    if ((mm = p.match(/^\/api\/students\/(\d+)\/visit$/)) && m === "POST") {
      const id = +mm[1];
      const s = (await db.get("students", { list: [] })).list.find((x) => x.id === id);
      if (!s) throw new HttpError(404, "Not found");
      await db.update("visits", { next: 1, list: [] }, (d) => { d.list.push({ id: d.next++, student_id: id, user_id: me.id, at: now(), note: String(body.note || "").slice(0, 1000) }); });
      await audit(ctx, me, "visit", s.student_no);
      return reply({ ok: true });
    }

    // ------------------------------------------------ admin
    if (!p.startsWith("/api/admin/")) throw new HttpError(404, "Not found");
    if (!isAdmin) throw new HttpError(403, "Admins only");

    // orders: a dean/admin assigns a tutor a number of students to visit by a date (optionally naming some)
    if (p === "/api/admin/assignments" && m === "POST") {
      const us = await users();
      const tutor = us.list.find((u) => u.id === +body.tutor_id && u.active);
      if (!tutor) throw new HttpError(400, "Pick a staff member");
      const target = Math.max(1, Math.min(10000, Math.round(Number(body.target) || 0)));
      const ds = String(body.deadline || "").slice(0, 10);
      const deadline_at = /^\d{4}-\d{2}-\d{2}$/.test(ds) ? Math.floor(Date.parse(ds + "T23:59:59+05:00") / 1000) : null;
      const ids = Array.isArray(body.student_ids) ? body.student_ids.map(Number).filter(Number.isFinite).slice(0, 500) : [];
      const a = await db.update("assignments", { next: 1, list: [] }, (d) => {
        const row = { id: d.next++, tutor_id: tutor.id, target, deadline: ds || null, deadline_at, student_ids: ids,
          note: String(body.note || "").slice(0, 300), created_by: me.full_name || me.username, created_at: now() };
        d.list.push(row); return row;
      });
      await audit(ctx, me, "assignment_created", `${tutor.full_name || tutor.username}: ${target}${ds ? " by " + ds : ""}`);
      return reply({ ok: true, assignment: a });
    }
    if ((mm = p.match(/^\/api\/admin\/assignments\/(\d+)$/)) && m === "POST" && body._delete) {
      await db.update("assignments", { next: 1, list: [] }, (d) => { d.list = d.list.filter((a) => a.id !== +mm[1]); });
      await audit(ctx, me, "assignment_deleted", mm[1]);
      return reply({ ok: true });
    }

    if (p === "/api/admin/stats" && m === "GET") {
      const [st, vs, us] = await Promise.all([db.get("students", { list: [] }), db.get("visits", { list: [] }), users()]);
      const week = now() - 7 * 86400;
      const recent = [];
      for (let i = 0; i < 14 && recent.length < 8; i++) recent.push(...(await db.get(dayKey(Date.now() - i * 86400000), { list: [] })).list.reverse());
      return reply({ students: st.list.length, missing: st.list.filter((s) => s.lat === null).length,
        visited: new Set(vs.list.map((v) => v.student_id)).size, week_visits: vs.list.filter((v) => v.at > week).length,
        staff: us.list.filter((u) => u.active).length, recent: recent.slice(0, 8) });
    }
    if (p === "/api/admin/students" && m === "GET") {
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const st = await db.get("students", { list: [] });
      const rows = st.list.filter((s) => !q || [s.student_no, s.full_name, s.faculty, s.group_name, s.address].join(" ").toLowerCase().includes(q))
        .sort((a, b) => (a.group_name + a.full_name).localeCompare(b.group_name + b.full_name)).slice(0, 500);
      return reply({ students: rows, total: st.list.length, no_location: st.list.filter((s) => s.lat === null).length });
    }
    if (p === "/api/admin/students" && m === "POST") {
      const s = cleanStudent(body);
      const [what, id] = await db.update("students", { next: 1, list: [] }, (d) => upsert(d, s));
      await audit(ctx, me, "student_" + what, s.student_no);
      return reply({ ok: true, id, result: what });
    }
    if ((mm = p.match(/^\/api\/admin\/students\/(\d+)$/)) && m === "DELETE") {
      const id = +mm[1];
      const gone = await db.update("students", { next: 1, list: [] }, (d) => {
        const i = d.list.findIndex((x) => x.id === id); if (i < 0) return null; return d.list.splice(i, 1)[0];
      });
      if (!gone) throw new HttpError(404, "Not found");
      await db.update("visits", { next: 1, list: [] }, (d) => { d.list = d.list.filter((v) => v.student_id !== id); });
      await audit(ctx, me, "student_deleted", gone.student_no);
      return reply({ ok: true });
    }
    if (p === "/api/admin/import" && m === "POST") {
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (rows.length < 2) throw new HttpError(400, "The file has no rows under the header");
      if (rows.length > 20001) throw new HttpError(400, "Import at most 20,000 rows at a time");
      const map = mapHeader(rows[0]);
      if (!("student_no" in map) || !("full_name" in map)) throw new HttpError(400, "The first row needs columns for student number and full name");
      let added = 0, updated = 0; const errors = [];
      await db.update("students", { next: 1, list: [] }, (d) => {
        added = 0; updated = 0; errors.length = 0;
        rows.slice(1).forEach((row, i) => {
          if (!Array.isArray(row) || !row.some((v) => v !== null && v !== "")) return;
          const rec = {}; for (const [f, idx] of Object.entries(map)) rec[f] = row[idx];
          try { const [w] = upsert(d, cleanStudent(rec)); w === "added" ? added++ : updated++; }
          catch (e) { errors.push(`Row ${i + 2}: ${e.message}`); }
        });
      });
      await audit(ctx, me, "import", `${String(body.filename || "file").slice(0, 80)}: ${added} added, ${updated} updated, ${errors.length} errors`);
      return reply({ added, updated, errors: errors.slice(0, 50), error_count: errors.length });
    }
    if (p === "/api/admin/export" && m === "GET") {
      const st = await db.get("students", { list: [] });
      const csv = "﻿" + [FIELDS.join(","), ...st.list.map((s) => FIELDS.map((f) => csvCell(s[f])).join(","))].join("\n");
      await audit(ctx, me, "export", "all students");
      return new Response(csv, { headers: { ...refresh, "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
        "content-disposition": 'attachment; filename="students.csv"' } });
    }
    if (p === "/api/admin/users" && m === "GET") return reply({ users: (await users()).list.map(publicUser) });
    if (p === "/api/admin/users" && m === "POST") {
      const username = String(body.username || "").trim().toLowerCase(), role = body.role === "admin" ? "admin" : "staff";
      if (!/^[a-z0-9._]{3,40}$/.test(username)) throw new HttpError(400, "Username: 3–40 letters, digits, dots or underscores");
      const token = randomId(24);
      const newHash = await sha256(token);
      await db.update("users", { next: 1, list: [] }, (d) => {
        if (d.list.some((x) => x.username === username)) throw new HttpError(400, "That username is taken");
        d.list.push({ id: d.next++, username, full_name: String(body.full_name || "").slice(0, 100), role, active: true, sv: 1,
          groups: String(body.groups || "").split(/[,;\n]/).map((g) => g.trim().toUpperCase()).filter(Boolean).slice(0, 50),
          creds: [], setup: { hash: newHash, created: now() }, created: now() });
      });
      await audit(ctx, me, "user_created", `${username} (${role})`);
      return reply({ ok: true, link: `${origin}/setup/${token}` });
    }
    if ((mm = p.match(/^\/api\/admin\/users\/(\d+)\/(link|reset|disable|enable)$/)) && m === "POST") {
      const id = +mm[1], action = mm[2];
      if (id === me.id && (action === "disable" || action === "reset")) throw new HttpError(400, "You can't do that to your own account");
      const token = action === "link" || action === "reset" ? randomId(24) : null;
      const newHash = token ? await sha256(token) : null;
      const target = await db.update("users", null, (d) => {
        const x = d.list.find((y) => y.id === id); if (!x) return null;
        if (token) x.setup = { hash: newHash, created: now() };   // a new link replaces any older one
        if (action === "reset") { x.creds = []; x.devices = []; x.sv++; }                // removes every passkey and signs them out
        if (action === "disable") { x.active = false; x.devices = []; x.sv++; }
        if (action === "enable") x.active = true;
        return x.username;
      });
      if (!target) throw new HttpError(404, "Not found");
      await audit(ctx, me, "user_" + action, target);
      return reply(token ? { ok: true, link: `${origin}/setup/${token}` } : { ok: true });
    }
    if (p === "/api/admin/telegram" && m === "GET") {
      if (!E("TELEGRAM_BOT_TOKEN")) return reply({ configured: false });
      const [meR, hookR] = await Promise.all([tgApi(ENV, "getMe"), tgApi(ENV, "getWebhookInfo")]);
      const hook = hookR.result || {};
      return reply({ configured: true, token_ok: !!meR.ok, bot: meR.ok ? meR.result.username : null,
        connected: hook.url === `${origin}/api/telegram/hook`, pending: hook.pending_update_count || 0,
        last_error: hook.last_error_message || null });
    }
    if (p === "/api/admin/telegram/connect" && m === "POST") {
      if (!E("TELEGRAM_BOT_TOKEN")) throw new HttpError(400, "Add TELEGRAM_BOT_TOKEN in Cloudflare first");
      const r = await tgApi(ENV, "setWebhook", { url: `${origin}/api/telegram/hook`, secret_token: await telegramSecret(ENV, sha256),
        allowed_updates: ["message", "callback_query"], drop_pending_updates: true, max_connections: 10 });
      if (!r.ok) throw new HttpError(400, "Telegram refused: " + (r.description || "unknown error"));
      await tgApi(ENV, "setMyCommands", { commands: [{ command: "start", description: "Ro'yxatdan o'tish / yangilash" }, { command: "delete", description: "Ma'lumotlarimni o'chirish" }] });
      await tgApi(ENV, "setMyDescription", { description: "Talabalarning yashash manzilini institut xodimlari uchun xavfsiz yig'ish." });
      await audit(ctx, me, "telegram_connected");
      return reply({ ok: true });
    }
    if (p === "/api/admin/settings" && m === "GET") return reply(await getSettings());
    if (p === "/api/admin/settings" && m === "POST") {
      const faculties = (Array.isArray(body.faculties) ? body.faculties : []).slice(0, 40).map((f) => ({
        name: String(f.name || "").trim().slice(0, 100),
        fields: (Array.isArray(f.fields) ? f.fields : []).map((x) => String(x).trim().slice(0, 100)).filter(Boolean).slice(0, 40),
      })).filter((f) => f.name);
      const campuses = (Array.isArray(body.campuses) ? body.campuses : []).slice(0, 20).map((c) => ({
        name: String(c.name || "").trim().slice(0, 60), lat: Number(c.lat), lon: Number(c.lon), r: Math.max(50, Math.min(3000, Number(c.r) || 300)),
      })).filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lon) && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180);
      await db.set("settings", { faculties, campuses });
      await audit(ctx, me, "settings_changed", `${faculties.length} faculties, ${campuses.length} campus areas`);
      return reply({ ok: true, faculties, campuses });
    }
    if ((mm = p.match(/^\/api\/admin\/users\/(\d+)\/groups$/)) && m === "POST") {
      const groups = String(body.groups || "").split(/[,;\n]/).map((g) => g.trim().toUpperCase()).filter(Boolean).slice(0, 50);
      const who = await db.update("users", null, (d) => { const x = d.list.find((y) => y.id === +mm[1]); if (!x) return null; x.groups = groups; return x.username; });
      if (!who) throw new HttpError(404, "Not found");
      await audit(ctx, me, "tutor_groups_set", `${who}: ${groups.join(", ") || "none"}`);
      return reply({ ok: true, groups });
    }
    if (p === "/api/admin/audit" && m === "GET") {
      const out = [];
      for (let i = 0; i < 60 && out.length < 300; i++) out.push(...(await db.get(dayKey(Date.now() - i * 86400000), { list: [] })).list.reverse());
      return reply({ audit: out.slice(0, 300) });
    }
    throw new HttpError(404, "Not found");
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Something went wrong on the server. Try again." }, 500);
  }
}
