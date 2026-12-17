// The whole back end: Telegram Mini App sign-in, students, nearby search, visits, imports,
// staff accounts and the activity log.
import * as db from "./store.mjs";
import { sign, verify, getCookie, cookieNames } from "./sign.js";
import { randomId, sha256, b64u, unb64u, setDataKey, encryptBytes, decryptBytes } from "./secure.mjs";
import { handleUpdate, telegramSecret, tgApi, canReview, isRektor, isDeanLike, nameMatches, ROLES, notifyStudent, notifyEditDecision, verifyInitData, tgDisplayName } from "./bot.mjs";
import { buildRosterXlsx } from "./roster.mjs";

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
// The students a staff member is responsible for: rektor → everyone, otherwise
// their faculty (dean/responsible) or their groups and roster-named students (tutor).
const visibleStudents = (me, list) => isRektor(me) ? list : list.filter((s) => canReview(me, s));
// A visit counts toward the leaderboard only when it carries real proof:
// at least one photo, a living-conditions rating, and a written note.
const isQualified = (v) => (v.photos || []).length > 0 && (v.rating || 0) > 0 && String(v.note || "").trim().length > 0;

// ---------------------------------------------------------------- tutor review of Telegram registrations
async function reviewStudent(ctx, staff, sid, rev, approve, reason) {
  const s = await db.update("students", { next: 1, list: [] }, (d) => {
    const x = d.list.find((y) => y.id === sid);
    const mayReview = canReview(staff, x) || (x && x.needs_review && !normGroup(x.group_name));
    if (!x || x.status !== "pending" || (rev !== null && (x.rev || 0) !== rev) || !mayReview) return null;
    Object.assign(x, { status: approve ? "approved" : "rejected", needs_review: false, reviewed_by: staff.full_name || staff.username, reviewed_at: now(),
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
  groups: u.groups || [], faculties: u.faculties || [], tg_id: u.tg_id || null, tg_username: u.tg_username || null,
  last_login: u.last_login || null, created: u.created });
// Parse a comma/semicolon/newline list (groups or faculties) from a form field.
const parseList = (v, up) => String(v || "").split(/[,;\n]/).map((g) => { const s = g.trim(); return up ? s.toUpperCase() : s; }).filter(Boolean).slice(0, 50);
const cleanRole = (r) => ROLES.includes(r) ? r : (r === "admin" ? "rektor" : r === "staff" ? "tyutor" : "tyutor");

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
const FIELDS = ["student_no", "full_name", "residence", "faculty", "field", "group_name", "course", "phone", "tutor", "professor", "address", "landlord", "housing", "lat", "lon", "notes"];
const TEXT_FIELDS = ["student_no", "full_name", "residence", "faculty", "field", "group_name", "course", "phone", "tutor", "professor", "address", "landlord", "housing", "notes"];
function cleanStudent(d) {
  const s = {};
  for (const k of TEXT_FIELDS) s[k] = String(d[k] ?? "").trim().slice(0, 500);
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
  residence: ["residence", "doimiy yashash hududi", "yashash hududi", "doimiy manzil", "doimiy yashash manzili", "постоянный адрес"],
  faculty: ["faculty", "fakultet", "fakulteti", "факультет", "department", "kafedra"],
  field: ["field", "yo'nalish", "yonalish", "yo‘nalish", "ta'lim yo'nalishi", "ta’lim yo‘nalishi va guruhi", "direction", "specialty", "major", "направление", "специальность"],
  group_name: ["group_name", "group", "guruh", "группа", "guruhi"],
  course: ["course", "kurs", "kursi", "year", "курс"],
  phone: ["phone", "telefon", "tel", "telefon raqami", "телефон"],
  tutor: ["tutor", "tyutor", "tutori", "talaba tyutori", "tyutori", "тьютор"],
  professor: ["professor", "professor-o'qituvchi", "biriktirilgan professor", "biriktirilgan professor-o‘qituvchi va telefon raqami", "o'qituvchi", "профессор"],
  address: ["address", "manzil", "ijara manzili", "ijarada turgan manzili va mfy nomi", "ijara manzil", "mfy", "адрес"],
  landlord: ["landlord", "ijara egasi", "uy egasi", "ijara egasining familya ismi va telefon raqami", "арендодатель"],
  housing: ["housing", "toifasi", "xonadon toifasi", "ijara xonadoni toifasi", "uy turi", "тип жилья"],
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

// A roster's footer holds signature lines (dean, deputy) in the name column, never students.
// Kept narrow to avoid catching real surnames: a trailing colon, "dekan", or the F.I.Sh header.
const isSignatureName = (n) => {
  const s = String(n == null ? "" : n).trim();
  return !s || /:\s*$/.test(s) || /\bdekan/i.test(s) || /\bf\.?\s*i\.?\s*sh\b/i.test(s);
};

// Pull "lat,lon" out of a maps URL or page (always lat-then-lon forms, to avoid swaps).
function parseLatLon(s) {
  if (!s) return null;
  const m = /@(-?\d{1,3}\.\d{3,}),(-?\d{1,3}\.\d{3,})/.exec(s)                                  // google /@lat,lon
    || /!3d(-?\d{1,3}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/.exec(s)                                    // google place !3dlat!4dlon
    || /[?&](?:q|ll|destination|center|daddr|sll|point|coordinates|pt)=(-?\d{1,3}\.\d{3,})(?:,|%2C|%2c)\s*(-?\d{1,3}\.\d{3,})/i.exec(s) // q/ll/yandex ll/point
    || /[?&](?:lat|latitude)=(-?\d{1,3}\.\d{3,})&(?:lon|lng|longitude)=(-?\d{1,3}\.\d{3,})/i.exec(s); // lat=..&lon=..
  if (!m) return null;
  let lat = +m[1], lon = +m[2];
  // Some providers (e.g. Yandex ll=) give lon,lat. Every student here is in Uzbekistan
  // (latitude ~37–46), so a first value above ~48 is really the longitude — swap them.
  if (Math.abs(lat) > 48 && Math.abs(lon) <= 48) { const t = lat; lat = lon; lon = t; }
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}
// Turn one OSRM maneuver into a short human instruction (e.g. "Turn left onto Bobur ko'chasi").
const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
function stepText(st) {
  const m = st.maneuver || {}, name = st.name || "", type = m.type || "", mod = m.modifier || "";
  const onto = name ? " onto " + name : "";
  if (type === "depart") return "Head " + (COMPASS[Math.round(((m.bearing_after || 0) % 360) / 45) % 8]);
  if (type === "arrive") return "Arrive at the destination";
  if (type === "roundabout" || type === "rotary") return "Take the roundabout" + onto;
  if (type === "merge") return "Merge" + (mod ? " " + mod : "") + onto;
  if (type === "fork") return "Keep " + (mod || "straight") + onto;
  if (type === "end of road") return "Turn " + (mod || "") + onto;
  if (type === "new name" || type === "continue") return "Continue" + (name ? " on " + name : " straight");
  if (mod === "uturn") return "Make a U-turn" + onto;
  if (mod && mod !== "straight") return "Turn " + mod + onto;
  return "Continue" + onto;
}

// Follow a map short link (maps.app.goo.gl, etc.) to its destination and read the
// coordinates. Best-effort and only at import time; returns null on any failure.
async function resolveMapLink(link, depth = 0) {
  try {
    const opts = { redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (compatible; StudentVisits)" } };
    try { if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) opts.signal = AbortSignal.timeout(7000); } catch (_) {}
    const r = await fetch(link, opts);
    const fromUrl = parseLatLon(r.url || "");
    if (fromUrl) return fromUrl;
    const body = (await r.text()).slice(0, 300000);
    const fromBody = parseLatLon(body);
    if (fromBody) return fromBody;
    // Many QR services (myqrcode, pdfguru, …) land on a page that then points at the real map
    // link. Follow one embedded map/short link so those resolve too.
    if (depth < 2) {
      const next = (body.match(/https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.|maps\.)?google\.[a-z.]+\/maps|(?:www\.)?yandex\.[a-z.]+\/maps|maps\.yandex\.[a-z.]+|2gis\.[a-z.]+)\/[^\s"'<>\\)]+/i) || [])[0];
      if (next && next !== link) return await resolveMapLink(next.replace(/&amp;/g, "&"), depth + 1);
    }
    return null;
  } catch (_) { return null; }
}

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
            webapp: origin,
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
    // Only JSON bodies are parsed here; binary uploads (photos) read the raw body in their own route.
    const body = m === "POST" && /json/.test(req.headers.get("content-type") || "") ? await req.json().catch(() => ({})) : {};
    let mm;

    // ------------------------------------------------ Telegram Mini App sign-in
    // The app is opened from the bot; Telegram gives it a signed "initData" string proving who the
    // user is. We verify it with the bot token and sign in the staff account whose Telegram id matches.
    // Admins listed in SV_ADMIN_TELEGRAM_IDS are created on first sign-in, so no one can be locked out.
    if (p === "/api/tg/bot" && m === "GET") {
      if (!E("TELEGRAM_BOT_TOKEN")) return json({ username: null });
      const r = await tgApi(ENV, "getMe");
      return json({ username: r.ok ? r.result.username : null });
    }
    if (p === "/api/tg/login" && m === "POST") {
      if (await tooMany("ip:" + ctx.ip, 20)) throw new HttpError(429, "Too many attempts. Wait 15 minutes.");
      const token = E("TELEGRAM_BOT_TOKEN");
      if (!token) throw new HttpError(400, "Telegram sign-in isn't set up yet. Add TELEGRAM_BOT_TOKEN in Cloudflare.");
      const vr = await verifyInitData(body.initData, token);
      if (!vr.user) {
        await addFail("ip:" + ctx.ip);
        const diag = vr.error + (vr.fields ? "; fields: " + vr.fields.join(",") : "") + (vr.diag ? "; " + vr.diag : "") + "; len: " + String(body.initData || "").length;
        throw new HttpError(401, "Couldn't verify your Telegram sign-in. Open the app from the bot. [" + diag + "]");
      }
      const tgUser = vr.user;
      const tgId = Number(tgUser.id);
      const bootstrap = String(E("SV_ADMIN_TELEGRAM_IDS") || "").split(/[^0-9]+/).filter(Boolean).map(Number);
      let denied = null;
      const u = await db.update("users", { next: 1, list: [] }, (d) => {
        let x = d.list.find((y) => Number(y.tg_id) === tgId);
        if (!x && bootstrap.includes(tgId)) {
          x = { id: d.next++, username: tgUser.username ? String(tgUser.username).toLowerCase().slice(0, 40) : "admin" + tgId,
                full_name: tgDisplayName(tgUser), role: "admin", active: true, sv: 1, groups: [], tg_id: tgId, created: now() };
          d.list.push(x);
        }
        if (!x) { denied = "none"; return null; }
        if (!x.active) { denied = "disabled"; return null; }
        x.tg_name = tgDisplayName(tgUser); x.tg_username = tgUser.username || null;
        if (!x.full_name) x.full_name = tgDisplayName(tgUser);
        x.last_login = now();
        return { ...x };
      });
      if (denied === "disabled") return json({ error: "Your account is disabled. Ask your admin.", disabled: true }, 403);
      if (!u) { await audit(ctx, null, "login_denied", "tg:" + tgId); return json({ error: "Your Telegram isn't on the staff list yet.", not_registered: true, tg_id: tgId }, 403); }
      await audit(ctx, u, "login", "Telegram");
      return json({ ok: true }, 200, { "set-cookie": await sessionCookie(u) });
    }

    // ------------------------------------------------ one-time bot setup (safe to call openly)
    // Points the bot's webhook and Mini App menu button at THIS site — its own origin only, so it
    // can't be aimed anywhere else — and sets the commands. Idempotent: once the webhook is ours it
    // won't be reset. Reveals nothing secret.
    if (p === "/api/telegram/setup" && (m === "GET" || m === "POST")) {
      if (await tooMany("setup:" + ctx.ip, 10)) throw new HttpError(429, "Too many attempts. Wait 15 minutes.");
      if (!E("TELEGRAM_BOT_TOKEN")) throw new HttpError(400, "Add TELEGRAM_BOT_TOKEN in Cloudflare first.");
      const hookUrl = `${origin}/api/telegram/hook`;
      const info = await tgApi(ENV, "getWebhookInfo");
      const already = !!(info.ok && info.result && info.result.url === hookUrl);
      if (!already) {
        const r = await tgApi(ENV, "setWebhook", { url: hookUrl, secret_token: await telegramSecret(ENV, sha256),
          allowed_updates: ["message", "callback_query"], drop_pending_updates: true, max_connections: 10 });
        if (!r.ok) throw new HttpError(400, "Telegram refused: " + (r.description || "unknown error"));
      }
      await tgApi(ENV, "setMyCommands", { commands: [
        { command: "start", description: "Boshlash" },
        { command: "app", description: "Ilovani ochish (xodimlar)" },
        { command: "id", description: "Telegram ID raqamim" },
        { command: "delete", description: "Ma'lumotlarimni o'chirish" }] });
      await tgApi(ENV, "setChatMenuButton", { menu_button: { type: "web_app", text: "Ilova", web_app: { url: origin } } });
      await tgApi(ENV, "setMyDescription", { description: "Talabalarning yashash manzilini institut xodimlari uchun xavfsiz yig'ish." });
      const meBot = await tgApi(ENV, "getMe"), info2 = await tgApi(ENV, "getWebhookInfo");
      return json({ ok: true, already, bot: meBot.ok ? meBot.result.username : null,
        webhook: info2.ok ? (info2.result.url || null) : null, pending: info2.ok ? info2.result.pending_update_count : null });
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
    const isAdmin = isRektor(me);                 // rektor (and the legacy "admin") run the institute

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
        groups: me.groups || [], faculties: me.faculties || [],
        can_review: isRektor(me) || isDeanLike(me) || me.role === "tyutor" || (me.groups || []).length > 0,
        is_admin: isRektor(me), is_rektor: isRektor(me), is_dean: isDeanLike(me),
        tg_linked: !!me.tg_id, tg_id: me.tg_id || null, bot: !!E("TELEGRAM_BOT_TOKEN") });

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
      const all = (await db.get("students", { list: [] })).list.filter((x) => {
        if (x.source === "telegram") return canReview(me, x);                 // registrations: the group's tutor or an admin
        if (x.needs_review) return canReview(me, x) || !normGroup(x.group_name); // flagged imports: anyone, if they have no group
        return false;
      });
      const pending = all.filter((x) => x.status === "pending").sort((a, b) => (a.submitted_at || 0) - (b.submitted_at || 0));
      const recent = all.filter((x) => x.status !== "pending" && x.reviewed_at > now() - 14 * 86400).sort((a, b) => b.reviewed_at - a.reviewed_at).slice(0, 30);
      return reply({ pending, recent, groups: me.groups || [], all_groups: isRektor(me) });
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
      const mine = visibleStudents(me, st.list);
      const last = {}, lastRating = {};
      for (const v of vs.list) if (!last[v.student_id] || v.at > last[v.student_id]) { last[v.student_id] = v.at; lastRating[v.student_id] = v.rating || 0; }
      const groupCounts = {};
      for (const s of mine) { const g = s.group_name || "—"; groupCounts[g] = (groupCounts[g] || 0) + 1; }
      const students = mine.map((s) => ({ id: s.id, full_name: s.full_name, student_no: s.student_no, group_name: s.group_name,
        faculty: s.faculty || "", field: s.field || "", status: s.status || "approved", lat: s.lat, last_visit: last[s.id] || null, rating: lastRating[s.id] || 0 }))
        .sort((a, b) => (a.group_name || "").localeCompare(b.group_name || "") || a.full_name.localeCompare(b.full_name));
      const byStudent = {}; for (const s of st.list) byStudent[s.id] = s;
      const myVisits = vs.list.filter((v) => v.user_id === me.id && v.at >= since).sort((a, b) => b.at - a.at)
        .map((v) => ({ at: v.at, note: v.note, rating: v.rating || 0, photos: (v.photos || []).length, student_id: v.student_id, full_name: (byStudent[v.student_id] || {}).full_name || "—", group_name: (byStudent[v.student_id] || {}).group_name || "" }));
      const distinctVisited = new Set(myVisits.map((v) => v.student_id)).size;
      return reply({ groups: Object.keys(groupCounts).sort().map((g) => ({ name: g, count: groupCounts[g] })),
        students, visits: myVisits, visit_count: myVisits.length, distinct_visited: distinctVisited, period,
        is_admin: isRektor(me), role: me.role });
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
      return reply({ mine: all.filter((a) => a.tutor_id === me.id), all: isRektor(me) ? all : undefined });
    }

    // ------------------------------------------------ staff: nearby + students
    // Every approved student with a home location — for browsing without sharing where you are.
    if (p === "/api/all-students" && m === "GET") {
      const [st, vs] = await Promise.all([db.get("students", { next: 1, list: [] }), db.get("visits", { next: 1, list: [] })]);
      const last = {}, lastRating = {};
      for (const v of vs.list) if (!last[v.student_id] || v.at > last[v.student_id]) { last[v.student_id] = v.at; lastRating[v.student_id] = v.rating || 0; }
      const out = st.list.filter((s) => s.lat !== null && s.lat !== undefined && (!s.status || s.status === "approved"))
        .map((s) => ({ id: s.id, student_no: s.student_no, full_name: s.full_name, faculty: s.faculty || "", group_name: s.group_name, address: s.address, lat: s.lat, lon: s.lon, last_visit: last[s.id] || null, rating: lastRating[s.id] || 0 }));
      await audit(ctx, me, "view_all", `${out.length} students`);
      return reply({ students: out });
    }
    if (p === "/api/nearby" && m === "GET") {
      const lat = Number(url.searchParams.get("lat")), lon = Number(url.searchParams.get("lon"));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, "Bad position");
      const r = Math.max(50, Math.min(MAX_RADIUS, Number(url.searchParams.get("r")) || 1000));
      const [st, vs] = await Promise.all([db.get("students", { next: 1, list: [] }), db.get("visits", { next: 1, list: [] })]);
      const last = {}, lastRating = {};
      for (const v of vs.list) if (!last[v.student_id] || v.at > last[v.student_id]) { last[v.student_id] = v.at; lastRating[v.student_id] = v.rating || 0; }
      const out = [];
      for (const s of st.list) {
        if (s.lat === null) continue;
        if (s.status && s.status !== "approved") continue;      // Telegram registrations wait for their tutor
        const [d, b] = distBearing(lat, lon, s.lat, s.lon);
        if (d <= r) out.push({ id: s.id, student_no: s.student_no, full_name: s.full_name, faculty: s.faculty || "", group_name: s.group_name, address: s.address,
          lat: s.lat, lon: s.lon, distance: Math.round(d), bearing: Math.round(b), last_visit: last[s.id] || null, rating: lastRating[s.id] || 0 });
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
        return { at: v.at, note: v.note, rating: v.rating || 0, photos: v.photos || [], full_name: u.full_name, username: u.username };
      });
      await audit(ctx, me, "view_student", s.student_no);
      return reply({ ...s, visits });
    }
    if ((mm = p.match(/^\/api\/students\/(\d+)\/visit$/)) && m === "POST") {
      const id = +mm[1];
      const s = (await db.get("students", { list: [] })).list.find((x) => x.id === id);
      if (!s) throw new HttpError(404, "Not found");
      const rating = Math.max(0, Math.min(5, Math.round(Number(body.rating) || 0)));   // 0 = not rated
      const photos = Array.isArray(body.photos) ? body.photos.filter((k) => typeof k === "string" && /^[\w-]{6,80}$/.test(k)).slice(0, 8) : [];
      await db.update("visits", { next: 1, list: [] }, (d) => {
        d.list.push({ id: d.next++, student_id: id, user_id: me.id, at: now(), note: String(body.note || "").slice(0, 1000), rating, photos });
      });
      await audit(ctx, me, "visit", s.student_no + (rating ? ` · ${rating}★` : ""));
      return reply({ ok: true });
    }

    // ------------------------------------------------ road route for "show me the way"
    // Proxy to OpenStreetMap's public router (FOSSGIS) for a real street path, car or on foot,
    // and hand the client just the line to draw on its own map. Only this explicit action sends
    // coordinates out, and it goes through the server (never a commercial maps provider).
    if (p === "/api/route" && m === "GET") {
      const from = (url.searchParams.get("from") || "").split(",").map(Number);
      const to = (url.searchParams.get("to") || "").split(",").map(Number);
      const foot = url.searchParams.get("mode") === "foot";
      if (from.length !== 2 || to.length !== 2 || ![...from, ...to].every((n) => isFinite(n))) throw new HttpError(400, "Bad coordinates");
      const host = foot ? "routed-foot" : "routed-car", prof = foot ? "foot" : "driving";
      const u = `https://routing.openstreetmap.de/${host}/route/v1/${prof}/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson&steps=true`;
      try {
        const opts = { headers: { "user-agent": "StudentVisits/1.0" } };
        try { if (AbortSignal.timeout) opts.signal = AbortSignal.timeout(9000); } catch (_) {}
        const r = await fetch(u, opts);
        const j = await r.json();
        const rt = j && j.routes && j.routes[0];
        if (!rt || !rt.geometry) return reply({ ok: false });
        const steps = [];
        for (const leg of rt.legs || []) for (const st of leg.steps || []) {
          const loc = (st.maneuver && st.maneuver.location) || [];
          steps.push({ text: stepText(st), lat: loc[1], lon: loc[0], mod: (st.maneuver && (st.maneuver.modifier || st.maneuver.type)) || "" });
        }
        return reply({ ok: true, mode: foot ? "foot" : "car", distance: rt.distance, duration: rt.duration,
          coords: rt.geometry.coordinates.map(([lo, la]) => [la, lo]), steps });
      } catch (_) { return reply({ ok: false }); }
    }

    // ------------------------------------------------ visit photos (proof), stored encrypted in R2
    // The browser strips EXIF/GPS and downscales before upload; here we just encrypt the bytes and
    // keep them in a private bucket. Serving is gated by a valid staff session.
    if (p === "/api/photos" && m === "POST") {
      const bucket = ENV.PHOTOS;
      if (!bucket) throw new HttpError(503, "Photo storage isn't set up yet. Add the PHOTOS R2 binding in Cloudflare.");
      const ct = (req.headers.get("content-type") || "").toLowerCase();
      if (!/^image\/(jpeg|png|webp)/.test(ct)) throw new HttpError(400, "Only JPEG, PNG or WebP images");
      const bytes = new Uint8Array(await req.arrayBuffer());
      if (!bytes.length) throw new HttpError(400, "Empty upload");
      if (bytes.length > 4_000_000) throw new HttpError(413, "Photo too large (max 4 MB after resizing)");
      const key = "p_" + randomId(18);
      const sealed = await encryptBytes(bytes, key);
      await bucket.put(key, sealed, { httpMetadata: { contentType: "application/octet-stream" } });
      await audit(ctx, me, "photo_upload", key);
      return reply({ ok: true, key });
    }
    if ((mm = p.match(/^\/api\/photos\/(p_[\w-]{6,80})$/)) && m === "GET") {
      const bucket = ENV.PHOTOS;
      if (!bucket) throw new HttpError(404, "Not found");
      const obj = await bucket.get(mm[1]);
      if (!obj) throw new HttpError(404, "Not found");
      let bytes; try { bytes = await decryptBytes(new Uint8Array(await obj.arrayBuffer()), mm[1]); } catch { throw new HttpError(404, "Not found"); }
      // sniff type from magic bytes (we only ever store jpeg/png/webp)
      const t = bytes[0] === 0x89 ? "image/png" : (bytes[0] === 0x52 && bytes[1] === 0x49) ? "image/webp" : "image/jpeg";
      return new Response(bytes, { status: 200, headers: { "content-type": t, "cache-control": "private, max-age=86400", "content-security-policy": "default-src 'none'; sandbox", "x-content-type-options": "nosniff" } });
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
      // Per-staff tally. Only proof-backed visits (photo + rating + note) count toward the ranking,
      // so the leaderboard rewards real home checks, not one-tap log entries.
      const byU = {};
      for (const v of vs.list) {
        const t = byU[v.user_id] || (byU[v.user_id] = { visits: 0, qualified: 0, students: new Set(), last: 0 });
        t.visits++; t.students.add(v.student_id); t.last = Math.max(t.last, v.at);
        if (isQualified(v)) t.qualified++;
      }
      const ROLE_RANK = { rektor: 0, admin: 0, dekan: 1, masul: 2, tyutor: 3, staff: 3 };
      // Everyone who can visit is on the board — rektor and deans visit students too, not just tutors.
      const leaderboard = us.list.filter((u) => u.active).map((u) => {
        const t = byU[u.id] || { visits: 0, qualified: 0, students: new Set(), last: 0 };
        return { id: u.id, name: u.full_name || u.username, role: u.role,
          scope: isDeanLike(u) ? (u.faculties || []) : (u.groups || []),
          assigned: visibleStudents(u, st.list).length,
          visited: t.students.size, visits: t.visits, qualified: t.qualified, last: t.last || null };
      }).sort((a, b) => b.qualified - a.qualified || b.visits - a.visits || (ROLE_RANK[a.role] ?? 9) - (ROLE_RANK[b.role] ?? 9));
      return reply({ students: st.list.length, missing: st.list.filter((s) => s.lat === null).length,
        visited: new Set(vs.list.map((v) => v.student_id)).size, visits_total: vs.list.length,
        qualified_total: vs.list.filter(isQualified).length, week_visits: vs.list.filter((v) => v.at > week).length,
        staff: us.list.filter((u) => u.active).length, tutors: leaderboard, leaderboard, recent: recent.slice(0, 8) });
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
      const [what, id] = await db.update("students", { next: 1, list: [] }, (d) => {
        const cur = d.list.find((x) => x.student_no === s.student_no);
        // Giving a flagged student a location clears the "needs checking" flag and places them.
        if (s.lat !== null && cur && cur.needs_review) { s.needs_review = false; s.status = "approved"; s.review_reason = ""; }
        return upsert(d, s);
      });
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
      // Short-link QR codes (maps.app.goo.gl, …) hide their coordinates behind a redirect. We do
      // NOT follow them here: resolving dozens of links in one request blows Cloudflare's
      // sub-request and time limits and can fail the whole import. Instead we store each link on
      // the student and resolve them afterwards, a small batch at a time, via /resolve-locations.
      const linkIdx = rows[0].findIndex((h) => String(h ?? "").toLowerCase() === "maplink");
      let added = 0, updated = 0, flagged = 0, pending_links = 0; const errors = [];
      await db.update("students", { next: 1, list: [] }, (d) => {
        added = 0; updated = 0; flagged = 0; pending_links = 0; errors.length = 0;
        // Drop signature/footer rows (dean, deputy) left in from any earlier import.
        d.list = d.list.filter((x) => !isSignatureName(x.full_name));
        rows.slice(1).forEach((row, i) => {
          if (!Array.isArray(row) || !row.some((v) => v !== null && v !== "")) return;
          const rec = {}; for (const [f, idx] of Object.entries(map)) rec[f] = row[idx];
          if (isSignatureName(rec.full_name)) return;            // never import a dean/deputy signature line
          const link = linkIdx >= 0 ? String(row[linkIdx] ?? "").trim() : "";
          const hasLink = /^https?:\/\//i.test(link);
          try {
            const s = cleanStudent(rec);
            if (linkIdx >= 0) {
              if (s.lat === null) {
                // No coordinates yet. If the QR carried a short link, keep it for batch resolution;
                // otherwise this student needs a location added by hand.
                s.needs_review = true; s.status = "pending"; s.submitted_at = now(); flagged++;
                if (hasLink) { s.maplink = link; s.link_tries = 0; s.review_reason = "Location is being read from the QR code — tap Resolve locations"; pending_links++; }
                else { s.maplink = ""; s.review_reason = "Location not found in the QR code — add it on the map"; }
              } else { s.needs_review = false; s.status = "approved"; s.review_reason = ""; s.maplink = ""; }
            }
            const [w] = upsert(d, s); w === "added" ? added++ : updated++;
          } catch (e) { errors.push(`Row ${i + 2}: ${e.message}`); }
        });
      });
      const resolved = 0, unresolved = pending_links;
      // Students are distributed to their tutor by the roster's tutor-name column (matched to a
      // staff account by name). Report how many named tutors already have an account, so the admin
      // knows who still needs one before those students show up under a tutor.
      let tutors_total = 0, tutors_matched = 0, students_assigned = 0, students_unassigned = 0;
      if ("tutor" in map) {
        const staff = (await users()).list.filter((u) => u.active);
        const names = new Set(), matched = new Set();
        for (const row of rows.slice(1)) {
          if (!Array.isArray(row)) continue;
          const tn = String(row[map.tutor] ?? "").trim();
          if (!tn || isSignatureName(row[map.full_name])) continue;
          names.add(tn.toLowerCase());
          if (staff.some((u) => nameMatches(u.full_name, tn))) { matched.add(tn.toLowerCase()); students_assigned++; }
          else students_unassigned++;
        }
        tutors_total = names.size;
        tutors_matched = matched.size;
      }
      await audit(ctx, me, "import", `${String(body.filename || "file").slice(0, 80)}: ${added} added, ${updated} updated, ${pending_links} links to resolve, ${flagged} to check, ${tutors_matched}/${tutors_total} tutors matched, ${errors.length} errors`);
      return reply({ added, updated, errors: errors.slice(0, 50), error_count: errors.length, resolved, unresolved, flagged,
        pending_links, tutors_total, tutors_matched, students_assigned, students_unassigned });
    }
    // Resolve a small batch of stored QR short links into coordinates. The admin page calls this
    // repeatedly after an import until nothing is left, keeping each request within Cloudflare's limits.
    if (p === "/api/admin/resolve-locations" && m === "POST") {
      const batch = Math.max(1, Math.min(12, Number(body.batch) || 8));
      const st = await db.get("students", { list: [] });
      const pend = st.list.filter((s) => (s.lat === null || s.lat === undefined) && s.maplink && /^https?:\/\//i.test(s.maplink) && (s.link_tries || 0) < 2);
      const slice = pend.slice(0, batch);
      const results = await Promise.all(slice.map(async (s) => ({ id: s.id, co: await resolveMapLink(s.maplink) })));
      let resolved = 0;
      await db.update("students", null, (d) => {
        for (const { id, co } of results) {
          const x = d.list.find((y) => y.id === id); if (!x) continue;
          if (co) {
            x.lat = co.lat; x.lon = co.lon; x.needs_review = false; x.status = "approved"; x.review_reason = ""; x.maplink = ""; x.link_tries = 0;
            resolved++;
          } else {
            x.link_tries = (x.link_tries || 0) + 1;
            if (x.link_tries >= 2) x.review_reason = "Couldn't read the QR location — add it on the map";   // give up, needs a manual pin
          }
        }
      });
      const after = await db.get("students", { list: [] });
      const remaining = after.list.filter((s) => (s.lat === null || s.lat === undefined) && s.maplink && /^https?:\/\//i.test(s.maplink) && (s.link_tries || 0) < 2).length;
      if (resolved) await audit(ctx, me, "resolve_locations", `${resolved} resolved, ${remaining} left`);
      return reply({ attempted: slice.length, resolved, remaining });
    }
    if (p === "/api/admin/export" && m === "GET") {
      const st = await db.get("students", { list: [] });
      // A plain CSV is still available with ?format=csv; the default is the institute's
      // official rental-students roster (.xlsx) with a QR of each student's location.
      if (url.searchParams.get("format") === "csv") {
        const csv = "﻿" + [FIELDS.join(","), ...st.list.map((s) => FIELDS.map((f) => csvCell(s[f])).join(","))].join("\n");
        await audit(ctx, me, "export", "all students (csv)");
        return new Response(csv, { headers: { ...refresh, "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
          "content-disposition": 'attachment; filename="students.csv"' } });
      }
      const us = await db.get("users", { list: [] });
      const d = new Date(), y = d.getUTCFullYear(), ay = d.getUTCMonth() >= 8 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
      const headers = ["№", "Talaba F.I.Sh", "Doimiy yashash hududi", "Fakulteti", "Ta’lim yo‘nalishi va guruhi", "Kursi",
        "Telefon raqami", "Talaba tyutori", "Biriktirilgan professor-o‘qituvchi va telefon raqami",
        "Ijarada turgan manzili va MFY nomi", "Ijara egasining familya ismi va telefon raqami",
        "Ijara xonadoni toifasi (ko‘p qavatli yoki xovli)", "Ijaradagi xonadon lokatsiyasi"];
      const widths = [9.1, 37.4, 23.6, 23.4, 39.1, 20.9, 23.4, 29.1, 27.1, 25.4, 39.4, 21.4, 18.7];
      const tutorName = (s) => {
        if (s.tutor) return s.tutor; // explicit value from the roster import wins
        const g = normGroup(s.group_name); // else the staff actually assigned to the group (never the admin fallback)
        return us.list.filter((x) => x.active && (x.groups || []).some((y) => normGroup(y) === g))
          .map((x) => x.full_name || x.username).filter(Boolean).join(", ");
      };
      const rows = st.list.map((s, i) => ({
        num: i + 1,
        text: [
          s.full_name || "", s.residence || "", s.faculty || "",
          [s.field, s.group_name].filter(Boolean).join(" "), s.course || "", s.phone || "",
          tutorName(s), s.professor || "", s.address || "", s.landlord || "", s.housing || "",
        ],
        qr: Number.isFinite(s.lat) && Number.isFinite(s.lon) ? `https://www.google.com/maps?q=${s.lat},${s.lon}` : "",
      }));
      const footer = [
        { label: "Yoshlar bilan ishlash bo‘yicha dekan o‘rinbosari:", value: "" },
        { label: "Fakultet dekani:", value: "" },
      ];
      const title = `Andijon davlat texnika institutining ${ay}-o‘quv yili davomida tahsil olayotgan talabalaridan ijara asosida joylashtirilgan talabalari RO‘YXATI`;
      const buf = await buildRosterXlsx({ title, headers, widths, rows, footer, sheetName: "RO‘YXAT" });
      await audit(ctx, me, "export", `roster xlsx (${rows.length} students)`);
      return new Response(buf, { headers: { ...refresh, "cache-control": "no-store",
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="ijara_talabalari.xlsx"' } });
    }
    if (p === "/api/admin/users" && m === "GET") return reply({ users: (await users()).list.map(publicUser) });
    if (p === "/api/admin/users" && m === "POST") {
      // A staff member is identified by their Telegram id. They get it from the bot (/id) and give it
      // to the admin; entering it here lets them sign in by opening the app from the bot.
      const role = cleanRole(body.role);
      const full_name = String(body.full_name || "").trim().slice(0, 100);
      const tgId = Number(String(body.tg_id || "").replace(/[^0-9]/g, ""));
      if (!full_name) throw new HttpError(400, "Enter the person's full name");
      if (!Number.isFinite(tgId) || tgId <= 0) throw new HttpError(400, "Enter a valid Telegram ID (numbers only)");
      await db.update("users", { next: 1, list: [] }, (d) => {
        if (d.list.some((x) => Number(x.tg_id) === tgId)) throw new HttpError(400, "Someone with that Telegram ID already exists");
        d.list.push({ id: d.next++, username: "u" + tgId, full_name, role, active: true, sv: 1, tg_id: tgId,
          groups: parseList(body.groups, true), faculties: parseList(body.faculties, false), created: now() });
      });
      await audit(ctx, me, "user_created", `${full_name} (${role})`);
      return reply({ ok: true });
    }
    if ((mm = p.match(/^\/api\/admin\/users\/(\d+)\/(disable|enable|tgid|role|groups|faculties)$/)) && m === "POST") {
      const id = +mm[1], action = mm[2];
      if (id === me.id && (action === "disable" || action === "role")) throw new HttpError(400, "You can't do that to your own account");
      let err = null;
      const target = await db.update("users", null, (d) => {
        const x = d.list.find((y) => y.id === id); if (!x) return null;
        if (action === "disable") { x.active = false; x.sv++; }
        if (action === "enable") x.active = true;
        if (action === "role") x.role = cleanRole(body.role);
        if (action === "groups") x.groups = parseList(body.groups, true);
        if (action === "faculties") x.faculties = parseList(body.faculties, false);
        if (action === "tgid") {
          const tgId = Number(String(body.tg_id || "").replace(/[^0-9]/g, ""));
          if (!Number.isFinite(tgId) || tgId <= 0) { err = "Enter a valid Telegram ID"; return null; }
          if (d.list.some((y) => y.id !== id && Number(y.tg_id) === tgId)) { err = "Another account already uses that Telegram ID"; return null; }
          x.tg_id = tgId; x.sv++;    // changing the id signs out the old Telegram
        }
        return x.full_name || x.username;
      });
      if (err) throw new HttpError(400, err);
      if (!target) throw new HttpError(404, "Not found");
      await audit(ctx, me, "user_" + action, target);
      return reply({ ok: true });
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
      await tgApi(ENV, "setMyCommands", { commands: [
        { command: "start", description: "Boshlash" },
        { command: "app", description: "Ilovani ochish (xodimlar)" },
        { command: "id", description: "Telegram ID raqamim" },
        { command: "delete", description: "Ma'lumotlarimni o'chirish" }] });
      await tgApi(ENV, "setChatMenuButton", { menu_button: { type: "web_app", text: "Ilova", web_app: { url: origin } } });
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
