// Telegram registration bot.
// Students: agree, answer a few questions, send their home location, confirm. The record is saved
// as "pending" and sent to the tutor(s) of the student's group, who approve or reject it, in
// Telegram or on the site. Only approved students appear on the staff map.
// Tutors: link their Telegram once with "/tutor CODE" (the code comes from the site).
// Telegram calls POST /api/telegram/hook for every message; each call must carry a secret header
// that only Telegram knows, so nobody else can post fake messages.

const MAX_KM = 120;   // homes further than this from the institute are treated as mistakes (for now)

const T = {
  start: (inst) => `Assalomu alaykum! 👋\n\nBu bot ${inst} talabalarining ma'lumotlari va yashash manzilini yig'adi. Ma'lumotlaringizdan faqat institut xodimlari talabalar bilan ishlash va bog'lanish uchun foydalanadi. Ular shifrlangan holda saqlanadi va boshqa hech kimga berilmaydi.\n\nRozimisiz?`,
  agree: "✅ Roziman", disagree: "❌ Yo'q",
  declined: "Tushunarli. Fikringiz o'zgarsa, /start ni bosing.",
  name: "Familiya va ismingizni yozing.\nMasalan: Karimov Aziz",
  student_no: "Talaba ID raqamingizni yozing (talaba guvohnomangizdagi raqam).",
  faculty: "Fakultetingizni tanlang.",
  facultyFree: "Fakultetingizni yozing.",
  field: "Yo'nalishingizni tanlang.",
  fieldFree: "Yo'nalishingizni yozing.",
  pickButton: "Iltimos, pastdagi tugmalardan birini tanlang.",
  group: "Guruhingizni yozing.\nMasalan: TL-21",
  phone: "Telefon raqamingizni yuboring: pastdagi tugmani bosing yoki raqamni yozing.",
  phoneBtn: "📱 Raqamni yuborish",
  address: "Yashash manzilingizni yozing: ko'cha va uy raqami.\nMasalan: Bobur shoh ko'chasi, 54",
  location: "Endi yashash joyingiz joylashuvini yuboring.\n\n• Hozir uyda bo'lsangiz: pastdagi «📍 Joylashuvni yuborish» tugmasini bosing.\n• Uyda bo'lmasangiz: 📎 → «Joylashuv» → xaritada uyingizni toping va yuboring.",
  locationBtn: "📍 Joylashuvni yuborish",
  onCampus: "Bu joylashuv institut hududida. Iltimos, institutdan emas, yashash joyingizdan yuboring: uyda bo'lsangiz tugmani bosing yoki 📎 → «Joylashuv» orqali xaritada uyingizni tanlang.",
  tooFar: "Bu joylashuv institutdan juda uzoqda ko'rinadi. Iltimos, yashash joyingiz joylashuvini qayta yuboring.",
  confirm: (d) => `Ma'lumotlaringizni tekshiring:\n\n👤 ${d.full_name}\n🪪 ${d.student_no}\n🏛 ${d.faculty}\n🎓 ${d.field || "—"}\n👥 ${d.group_name}\n📱 ${d.phone}\n🏠 ${d.address}\n📍 xaritada belgilandi\n\nHammasi to'g'rimi?`,
  yes: "✅ Tasdiqlash", restart: "✏️ Qaytadan boshlash",
  sent: "Rahmat! Ma'lumotlaringiz tyutoringizga tekshirish uchun yuborildi. ✅\nTasdiqlangach, sizga xabar beramiz.\n\nO'zgartirish kerak bo'lsa, /start ni bosing.",
  approved: "✅ Ma'lumotlaringiz tyutor tomonidan tasdiqlandi. Rahmat!",
  rejected: (why) => `⚠️ Tyutoringiz ma'lumotlaringizni qaytardi${why ? `:\n«${why}»` : "."}\n\nIltimos, /start ni bosib, ma'lumotlarni qayta yuboring.`,
  already: (s) => `Siz allaqachon ro'yxatdan o'tgansiz:\n👤 ${s.full_name}\n👥 ${s.group_name || "—"}\nHolat: ${s.status === "pending" ? "tekshirilmoqda" : s.status === "rejected" ? "qaytarilgan" : "tasdiqlangan"}\n\nMa'lumotlarni yangilaymizmi?`,
  update: "🔄 Yangilash", no: "Yo'q",
  okNoChange: "Yaxshi, hech narsa o'zgarmadi.",
  idTaken: "Bu talaba ID raqami boshqa Telegram hisobi orqali ro'yxatdan o'tgan. Xato bo'lsa, tyutoringizga murojaat qiling.",
  nothing: "Sizning ma'lumotlaringiz topilmadi.",
  // student edit requests
  editBtn: "✏️ Ma'lumotni to'g'rilash",
  resubmitBtn: "🔄 Qayta yuborish",
  changeAsk: "Qaysi ma'lumotni to'g'rilamoqchisiz?",
  editPrompt: (label) => `Yangi qiymatni yuboring — ${label}.`,
  editConfirm: (label, oldv, newv) => `Quyidagi o'zgarishni tyutoringizga yuboramizmi?\n\n${label}:\n❌ ${oldv || "—"}\n✅ ${newv}`,
  editSendBtn: "📨 Tyutorga yuborish",
  editSent: "So'rovingiz tyutoringizga yuborildi. ✅ Tasdiqlansa, ma'lumot yangilanadi va sizga xabar beramiz.",
  editApproved: (label) => `✅ Tyutoringiz o'zgarishni tasdiqladi: ${label}.`,
  editRejected: (label, why) => `⚠️ Tyutoringiz o'zgarishni rad etdi: ${label}${why ? `\n«${why}»` : "."}`,
  editReview: (e) => `✏️ O'zgartirish so'rovi:\n\n👤 ${e.full_name} (${e.student_no})\n👥 ${e.group_name || "—"}\n\n${e.label}:\n❌ ${e.old || "—"}\n✅ ${e.field === "location" ? "xaritada belgilandi" : e.new}`,
  editPendingNote: "Ma'lumotlaringiz hali tekshirilmoqda. Tasdiqlangach to'g'rilashingiz mumkin.",
  // tutor / admin panel
  panelHead: (n, role) => `🗂 Panel — ${n} (${role})`,
  panelLine: (regs, edits) => `Tekshirishni kutmoqda: ${regs} ta yangi ro'yxat, ${edits} ta to'g'rilash so'rovi.`,
  panelGroups: (g) => `Guruhlaringiz: ${g || "—"}`,
  panelStudents: (k) => `Talabalaringiz: ${k} ta`,
  panelRegsBtn: (n) => `📋 Ro'yxatlar (${n})`,
  panelEditsBtn: (n) => `✏️ To'g'rilashlar (${n})`,
  panelStudentsBtn: "👥 Talabalarim",
  panelNone: "Hozircha bo'sh.",
  panelStaffOnly: "Bu bo'lim faqat xodimlar uchun.",
  panelMore: (n) => `…va yana ${n} ta. Qolganini saytda ko'ring.`,
  tooShort: "Juda qisqa. Iltimos, qaytadan yozing.",
  badPhone: "Raqam noto'g'ri ko'rinadi. Masalan: +998 90 123 45 67",
  useButtons: "Iltimos, yuqoridagi tugmalardan birini bosing.",
  unknown: "Iltimos, savolga javob bering yoki /start ni bosing.",
  // app access for staff (sign-in is the Telegram account itself)
  openApp: "🗂 Ilovani ochish",
  yourId: (id) => `🆔 Sizning Telegram ID raqamingiz:\n\n${id}\n\nShu raqamni administratoringizga yuboring — u sizni tizimga qo'shadi.`,
  idStaff: (n, id) => `✅ ${n}, siz allaqachon xodim sifatida qo'shilgansiz.\n\n🆔 Telegram ID raqamingiz: ${id}\n\nIlovani quyidagi tugma orqali oching.`,
  staffHello: (n) => `Assalomu alaykum, ${n}! 👋\n\nQuyidagi tugma orqali ilovani oching.`,
  notStaffYet: (id) => `Siz hali xodim sifatida qo'shilmagansiz.\n\n🆔 Telegram ID raqamingiz: ${id}\n\nShu raqamni administratoringizga yuboring.`,
  // tutors
  tutorLinked: (n) => `✅ ${n}, siz tyutor sifatida ulandingiz. Guruhlaringiz talabalarining yangi ma'lumotlari shu yerga keladi.`,
  tutorBadCode: "Kod noto'g'ri yoki eskirgan. Saytdan yangi kod oling.",
  review: (s) => `🆕 Yangi talaba ma'lumotlari — tekshiring:\n\n👤 ${s.full_name}\n🪪 ${s.student_no}\n🏛 ${s.faculty || "—"}\n🎓 ${s.field || "—"}\n👥 ${s.group_name || "—"}\n📱 ${s.phone || "—"}\n🏠 ${s.address || "—"}\n\nJoylashuv quyida 👇`,
  approve: "✅ Tasdiqlash", reject: "❌ Qaytarish",
  reviewAsk: (n) => `${n} — ma'lumotlar to'g'rimi?`,
  rejectWhy: "Nima uchun qaytaryapsiz? Talabaga yuboriladigan qisqa izoh yozing (yoki «-» yozing).",
  decidedOk: (n, by) => `✅ ${n} — tasdiqlandi (${by}).`,
  decidedNo: (n, by) => `❌ ${n} — qaytarildi (${by}).`,
  alreadyDecided: "Bu ma'lumot allaqachon ko'rib chiqilgan.",
  notYours: "Bu talaba sizning guruhlaringizdan emas.",
};

const kb = (rows, opts = {}) => ({ keyboard: rows.map((r) => r.map((t) => (typeof t === "string" ? { text: t } : t))), resize_keyboard: true, one_time_keyboard: !!opts.once });
const inline = (rows) => ({ inline_keyboard: rows.map((r) => r.map(([text, data]) => ({ text, callback_data: data }))) });
const NO_KB = { remove_keyboard: true };
const locKb = () => kb([[{ text: T.locationBtn, request_location: true }]]);

function distM(a, b, c, d) {
  const r = Math.PI / 180, x = (d - b) * r * Math.cos(((a + c) / 2) * r), y = (c - a) * r;
  return Math.hypot(x, y) * 6371000;
}
const normGroup = (g) => String(g || "").toUpperCase().replace(/\s+/g, "");

export async function telegramSecret(env, sha256) {
  // Derived from the bot token and the site's own secret, so it never has to be stored.
  return (await sha256("tg-hook:" + (env.TELEGRAM_BOT_TOKEN || "") + ":" + (env.SV_SESSION_SECRET || ""))).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
}

// ---------------------------------------------------------------- Mini App sign-in
// Telegram hands the Mini App a signed "initData" string. We verify its HMAC with the bot token,
// exactly as Telegram documents, so we can trust the Telegram user id inside it. Nobody can forge
// this without the bot token, which only the server has.
async function hmac(keyBytes, msgBytes) {
  const k = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, msgBytes));
}
// Returns { user } on success, or { error, fields } describing why it failed (field NAMES only — no
// secrets). The login route surfaces the reason so sign-in problems can be diagnosed.
export async function verifyInitData(initData, botToken, maxAgeS = 86400) {
  botToken = String(botToken || "").trim();                 // guard against a stray space/newline in the env var
  if (!initData || typeof initData !== "string") return { error: "empty" };
  if (initData.length > 16384) return { error: "too-long" };
  if (!botToken) return { error: "no-token" };
  let params;
  try { params = new URLSearchParams(initData); } catch { return { error: "parse" }; }
  const fields = [...params.keys()];
  const hash = params.get("hash");
  if (!hash) return { error: "no-hash", fields };
  if (!/^[0-9a-f]{64}$/i.test(hash)) return { error: "bad-hash-format", fields };
  params.delete("hash");
  const enc = new TextEncoder();
  const secretKey = await hmac(enc.encode("WebAppData"), enc.encode(botToken));
  const hexOf = async (dcs) => [...await hmac(secretKey, enc.encode(dcs))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const want = hash.toLowerCase();
  // Variant A: signature excluded from the check-string (the documented behaviour).
  const pa = new URLSearchParams(params); pa.delete("signature");
  const hexA = await hexOf([...pa.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n"));
  // Variant B: signature kept in the check-string (some clients). Both still need the bot token.
  const hasSig = params.has("signature");
  const hexB = hasSig ? await hexOf([...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n")) : null;
  if (hexA !== want && hexB !== want)
    return { error: "mismatch", fields, diag: `a:${hexA.slice(0, 8)} b:${hexB ? hexB.slice(0, 8) : "-"} h:${want.slice(0, 8)}` };
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > maxAgeS) return { error: "expired", fields };
  try {
    const user = JSON.parse(params.get("user") || "null");
    return user && user.id ? { user } : { error: "no-user", fields };
  } catch { return { error: "bad-user", fields }; }
}
export const tgDisplayName = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || (u.username ? "@" + u.username : "Telegram user");

export async function tgApi(env, method, body) {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false };
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}),
  });
  return r.json().catch(() => ({ ok: false }));
}

// ---- roles -----------------------------------------------------------------
// rektor: institute-wide (sees and visits everyone). dekan / masul (responsible
// person): scoped to their faculties. tyutor: scoped to their groups and to the
// students whose roster "tutor" name matches theirs. "admin"/"staff" are the old
// names, kept working as rektor / tyutor.
export const ROLES = ["rektor", "dekan", "masul", "tyutor"];
export const isRektor = (u) => !!u && (u.role === "rektor" || u.role === "admin");
export const isDeanLike = (u) => !!u && (u.role === "dekan" || u.role === "masul");
export const normName = (s) => String(s == null ? "" : s).toLowerCase().replace(/[.ʻ‘’'`]/g, "").replace(/\s+/g, " ").trim();
// Match a staff full name against a roster tutor name, tolerating an abbreviated
// given name ("Alijonov Ismoiljon" ≈ "Alijonov I.").
export function nameMatches(a, b) {
  if (!a || !b) return false;
  const na = normName(a), nb = normName(b);
  if (na === nb) return true;
  const ta = na.split(" "), tb = nb.split(" ");
  return !!(ta[0] && tb[0] && ta[0] === tb[0] && ta[1] && tb[1] && ta[1][0] === tb[1][0]);
}
const inFaculties = (u, student) => (u.faculties || []).some((f) => normName(f) === normName(student.faculty));

// Who should check a student: active staff whose tutor groups include the student's group,
// or, if the group has no tutor yet, the admins / rektor.
export function tutorsFor(users, student) {
  const g = normGroup(student.group_name);
  const tutors = users.filter((u) => u.active && ((u.groups || []).some((x) => normGroup(x) === g) || nameMatches(u.full_name, student.tutor)));
  return tutors.length ? tutors : users.filter((u) => u.active && isRektor(u));
}
export function canReview(user, student) {
  if (!user) return false;
  if (isRektor(user)) return true;                                  // rektor / admin: everyone
  if (isDeanLike(user) && inFaculties(user, student)) return true;  // dean / responsible: their faculties
  if ((user.groups || []).some((x) => normGroup(x) === normGroup(student.group_name))) return true;
  return nameMatches(user.full_name, student.tutor);               // tutor named on the roster row
}

// Send a new registration to its tutors on Telegram (those who linked their Telegram).
export async function notifyTutors(env, users, s) {
  for (const t of tutorsFor(users, s)) {
    if (!t.tg_id) continue;
    await tgApi(env, "sendMessage", { chat_id: t.tg_id, text: T.review(s) });
    if (s.lat !== null && s.lat !== undefined) await tgApi(env, "sendLocation", { chat_id: t.tg_id, latitude: s.lat, longitude: s.lon });
    await tgApi(env, "sendMessage", { chat_id: t.tg_id, text: T.reviewAsk(s.full_name), reply_markup: inline([[[T.approve, `ok:${s.id}:${s.rev}`], [T.reject, `no:${s.id}:${s.rev}`]]]) });
  }
}
// Tell a student the tutor's decision.
export async function notifyStudent(env, s, approved, why) {
  if (!s.tg_id) return;
  await tgApi(env, "sendMessage", { chat_id: s.tg_id, text: approved ? T.approved : T.rejected(why) });
}
// Send a student's edit request to the tutors of that student's group.
export async function notifyEditTutors(env, users, e) {
  for (const t of tutorsFor(users, { group_name: e.group_name })) {
    if (!t.tg_id) continue;
    if (e.field === "location" && e.lat != null) {
      await tgApi(env, "sendMessage", { chat_id: t.tg_id, text: T.editReview(e) });
      await tgApi(env, "sendLocation", { chat_id: t.tg_id, latitude: e.lat, longitude: e.lon });
      await tgApi(env, "sendMessage", { chat_id: t.tg_id, text: `${e.full_name} — ${e.label}?`, reply_markup: inline([[[T.approve, `eok:${e.id}`], [T.reject, `eno:${e.id}`]]]) });
    } else {
      await tgApi(env, "sendMessage", { chat_id: t.tg_id, text: T.editReview(e), reply_markup: inline([[[T.approve, `eok:${e.id}`], [T.reject, `eno:${e.id}`]]]) });
    }
  }
}
// Tell a student the tutor's decision on their edit request.
export async function notifyEditDecision(env, e, approved) {
  if (!e.tg_id) return;
  await tgApi(env, "sendMessage", { chat_id: e.tg_id, text: approved ? T.editApproved(e.label) : T.editRejected(e.label, e.reason) });
}

// Fields a student may ask to correct, with their Uzbek labels.
const EDIT_FIELDS = [["full_name", "👤 Ism familiya"], ["student_no", "🪪 Talaba ID"], ["faculty", "🏛 Fakultet"],
  ["field", "🎓 Yo'nalish"], ["group_name", "👥 Guruh"], ["phone", "📱 Telefon"], ["address", "🏠 Manzil"], ["location", "📍 Joylashuv"]];
const editLabel = (f) => (EDIT_FIELDS.find((x) => x[0] === f) || [, f])[1];
const oldValue = (s, f) => f === "location" ? "📍" : (s[f] || "");

// One incoming Telegram update. h = helpers from the app (storage, validation, audit, settings).
export async function handleUpdate(update, env, h) {
  const send = (chat_id, text, reply_markup) => tgApi(env, "sendMessage", { chat_id, text, reply_markup, disable_web_page_preview: true });
  const msg = update.message, cb = update.callback_query;
  const chat = msg ? msg.chat : cb && cb.message ? cb.message.chat : null;
  const from = msg ? msg.from : cb ? cb.from : null;
  if (!chat || !from || chat.type !== "private") return;          // private chats only
  if (cb) tgApi(env, "answerCallbackQuery", { callback_query_id: cb.id }).catch(() => {});

  const key = "tg/" + from.id;
  const st = await h.db.get(key, null);
  const state = st && st.at > h.now() - 86400 ? st : { step: null, d: {} };
  const save = (s) => h.db.set(key, { ...s, at: h.now() });
  const text = msg && typeof msg.text === "string" ? msg.text.trim() : "";
  const action = cb ? String(cb.data || "") : "";
  const inst = env.SV_INSTITUTE || "institut";
  const settings = await h.settings();
  const findMine = async () => (await h.db.get("students", { list: [] })).list.find((s) => s.tg_id === from.id) || null;

  // ================================================= tutors
  let mm;
  if ((mm = text.match(/^\/tutor\s+([A-Za-z0-9]{6,12})$/) || text.match(/^\/start\s+tutor_([A-Za-z0-9]{6,12})$/))) {
    const code = mm[1].toUpperCase();
    const link = await h.db.get("tglink/" + code, null);
    if (!link || link.exp < h.now()) return send(chat.id, T.tutorBadCode);
    let name = "";
    await h.db.update("users", null, (d) => {
      for (const u of d.list) if (u.tg_id === from.id && u.id !== link.uid) delete u.tg_id;   // one Telegram per account
      const u = d.list.find((x) => x.id === link.uid); if (u) { u.tg_id = from.id; name = u.full_name || u.username; }
    });
    await h.db.del("tglink/" + code);
    await h.audit("tutor_telegram_linked", name);
    return send(chat.id, T.tutorLinked(name), NO_KB);
  }
  if ((mm = action.match(/^(ok|no):(\d+):(\d+)$/))) {
    const staff = (await h.users()).list.find((u) => u.tg_id === from.id && u.active);
    if (!staff) return;
    const sid = +mm[2], rev = +mm[3];
    const s = (await h.db.get("students", { list: [] })).list.find((x) => x.id === sid);
    if (!s || s.status !== "pending" || (s.rev || 0) !== rev) return send(chat.id, T.alreadyDecided);
    if (!canReview(staff, s)) return send(chat.id, T.notYours);
    if (mm[1] === "ok") {
      const r = await h.review(staff, sid, rev, true, "");
      return send(chat.id, r ? T.decidedOk(s.full_name, staff.full_name || staff.username) : T.alreadyDecided);
    }
    await save({ step: "reject_reason", d: { sid, rev } });
    return send(chat.id, T.rejectWhy, NO_KB);
  }
  if (state.step === "reject_reason" && text && !text.startsWith("/")) {
    const staff = (await h.users()).list.find((u) => u.tg_id === from.id && u.active);
    await save({ step: null, d: {} });
    if (!staff) return;
    const r = await h.review(staff, state.d.sid, state.d.rev, false, text === "-" ? "" : text.slice(0, 300));
    return send(chat.id, r ? T.decidedNo(r.full_name, staff.full_name || staff.username) : T.alreadyDecided);
  }

  // tutor approves / rejects a student edit request
  if ((mm = action.match(/^(eok|eno):(\d+)$/))) {
    const staff = (await h.users()).list.find((u) => u.tg_id === from.id && u.active);
    if (!staff) return;
    const eid = +mm[2];
    if (mm[1] === "eok") {
      const r = await h.applyEdit(staff, eid, true, "");
      return send(chat.id, r === "collision" ? T.idTaken : r ? T.decidedOk(r.full_name, staff.full_name || staff.username) : T.alreadyDecided);
    }
    await save({ step: "edit_reject_reason", d: { eid } });
    return send(chat.id, T.rejectWhy, NO_KB);
  }
  if (state.step === "edit_reject_reason" && text && !text.startsWith("/")) {
    const staff = (await h.users()).list.find((u) => u.tg_id === from.id && u.active);
    await save({ step: null, d: {} });
    if (!staff) return;
    const r = await h.applyEdit(staff, state.d.eid, false, text === "-" ? "" : text.slice(0, 300));
    return send(chat.id, r ? T.decidedNo(r.full_name, staff.full_name || staff.username) : T.alreadyDecided);
  }

  // tutor / admin panel (view + approve only)
  const staffNow = (await h.users()).list.find((u) => u.tg_id === from.id && u.active);
  const webapp = h.webapp && /^https:\/\//.test(h.webapp) ? h.webapp : null;   // Telegram needs an https URL
  const appBtn = webapp ? { inline_keyboard: [[{ text: T.openApp, web_app: { url: webapp } }]] } : undefined;

  // Anyone can ask for their Telegram ID (to give to the admin). Staff get an "Open app" button.
  if (text === "/id") {
    return send(chat.id, staffNow ? T.idStaff(staffNow.full_name || from.first_name || "", from.id) : T.yourId(from.id), appBtn || NO_KB);
  }
  if (text === "/app") {
    if (!staffNow) return send(chat.id, T.notStaffYet(from.id), NO_KB);
    return send(chat.id, T.staffHello(staffNow.full_name || from.first_name || ""), appBtn || NO_KB);
  }

  if (text === "/panel") {
    if (!staffNow) return send(chat.id, T.panelStaffOnly, NO_KB);
    return sendPanel(staffNow);
  }
  if (action.startsWith("pn:")) {
    if (!staffNow) return;
    const { regs, edits, students } = await panelData(staffNow);
    if (action === "pn:regs") {
      if (!regs.length) return send(chat.id, T.panelNone);
      for (const srec of regs.slice(0, 10)) {
        await send(chat.id, T.review(srec));
        if (srec.lat != null) await tgApi(env, "sendLocation", { chat_id: chat.id, latitude: srec.lat, longitude: srec.lon });
        await send(chat.id, T.reviewAsk(srec.full_name), inline([[[T.approve, `ok:${srec.id}:${srec.rev}`], [T.reject, `no:${srec.id}:${srec.rev}`]]]));
      }
      if (regs.length > 10) await send(chat.id, T.panelMore(regs.length - 10));
      return;
    }
    if (action === "pn:edits") {
      if (!edits.length) return send(chat.id, T.panelNone);
      for (const e of edits.slice(0, 10)) await notifyEditOne(env, chat.id, e);
      if (edits.length > 10) await send(chat.id, T.panelMore(edits.length - 10));
      return;
    }
    if (action === "pn:students") {
      if (!students.length) return send(chat.id, T.panelNone);
      const lines = students.slice(0, 40).map((x) => `• ${x.full_name} — ${x.group_name || "—"}${x.status && x.status !== "approved" ? " (" + (x.status === "pending" ? "tekshirilmoqda" : "qaytarilgan") + ")" : ""}`);
      await send(chat.id, lines.join("\n"));
      if (students.length > 40) await send(chat.id, T.panelMore(students.length - 40));
      return;
    }
  }

  async function panelData(staff) {
    const studentsAll = (await h.db.get("students", { list: [] })).list;
    const mine = studentsAll.filter((x) => canReview(staff, x));
    const regs = mine.filter((x) => x.source === "telegram" && x.status === "pending").sort((a, b) => (a.submitted_at || 0) - (b.submitted_at || 0));
    const editsAll = (await h.db.get("edits", { list: [] })).list.filter((e) => e.status === "pending");
    const ids = new Set(mine.map((x) => x.id));
    const edits = editsAll.filter((e) => ids.has(e.student_id)).sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
    return { regs, edits, students: mine.filter((x) => !x.status || x.status === "approved") };
  }
  async function sendPanel(staff) {
    const { regs, edits, students } = await panelData(staff);
    const ROLE_UZ = { rektor: "rektor", admin: "rektor", dekan: "dekan", masul: "mas'ul shaxs", tyutor: "tyutor", staff: "tyutor" };
    const role = ROLE_UZ[staff.role] || "tyutor";
    const head = [T.panelHead(staff.full_name || staff.username, role), T.panelLine(regs.length, edits.length)];
    if (isDeanLike(staff)) head.push(T.panelGroups((staff.faculties || []).join(", ")));
    else if (!isRektor(staff)) head.push(T.panelGroups((staff.groups || []).join(", ")));
    head.push(T.panelStudents(students.length));
    return send(chat.id, head.join("\n"), inline([[[T.panelRegsBtn(regs.length), "pn:regs"], [T.panelEditsBtn(edits.length), "pn:edits"]], [[T.panelStudentsBtn, "pn:students"]]]));
  }
  async function notifyEditOne(env2, chatId, e) {
    if (e.field === "location" && e.lat != null) {
      await send(chatId, T.editReview(e));
      await tgApi(env2, "sendLocation", { chat_id: chatId, latitude: e.lat, longitude: e.lon });
      await send(chatId, `${e.full_name} — ${e.label}?`, inline([[[T.approve, `eok:${e.id}`], [T.reject, `eno:${e.id}`]]]));
    } else {
      await send(chatId, T.editReview(e), inline([[[T.approve, `eok:${e.id}`], [T.reject, `eno:${e.id}`]]]));
    }
  }

  // ================================================= students: commands
  if (text === "/start" || text.startsWith("/start ")) {
    if (staffNow) return send(chat.id, T.staffHello(staffNow.full_name || from.first_name || ""), appBtn || NO_KB);
    const mine = await findMine();
    if (mine) {
      await save({ step: "already", d: {} });
      const row = mine.status === "approved" ? [[T.editBtn, "editstart"], [T.no, "noupdate"]] : [[T.resubmitBtn, "update"], [T.no, "noupdate"]];
      return send(chat.id, T.already(mine), inline([row]));
    }
    await save({ step: "consent", d: {} });
    return send(chat.id, T.start(inst), inline([[[T.agree, "agree"], [T.disagree, "disagree"]]]));
  }

  // ================================================= students: buttons
  if (action === "disagree") { await save({ step: null, d: {} }); return send(chat.id, T.declined, NO_KB); }
  if (action === "agree" || action === "update" || action === "restart") {
    const prev = action === "update" ? await findMine() : null;
    await save({ step: "name", d: { consent_at: h.now(), prev_no: prev ? prev.student_no : null } });
    return send(chat.id, T.name, NO_KB);
  }
  if (action === "noupdate") { await save({ step: null, d: {} }); return send(chat.id, T.okNoChange, NO_KB); }

  // student asks to correct one field -> becomes a request for the tutor
  if (action === "editstart") {
    const mine = await findMine();
    if (!mine) { await save({ step: null, d: {} }); return send(chat.id, T.nothing, NO_KB); }
    if (mine.status !== "approved") { await save({ step: null, d: {} }); return send(chat.id, T.editPendingNote, NO_KB); }
    await save({ step: "edit_field", d: { student_id: mine.id } });
    const pairs = []; for (let i = 0; i < EDIT_FIELDS.length; i += 2) pairs.push(EDIT_FIELDS.slice(i, i + 2).map(([k, l]) => [l, "ef:" + k]));
    return send(chat.id, T.changeAsk, inline(pairs));
  }
  if ((mm = action.match(/^ef:([a-z_]+)$/)) && EDIT_FIELDS.some((f) => f[0] === mm[1])) {
    const field = mm[1], mine = await findMine();
    if (!mine) { await save({ step: null, d: {} }); return send(chat.id, T.nothing, NO_KB); }
    await save({ step: "edit_value", d: { student_id: mine.id, edit_field: field, edit_label: editLabel(field), edit_old: oldValue(mine, field) } });
    const facs2 = settings.faculties || [];
    if (field === "faculty") return facs2.length ? send(chat.id, T.editPrompt(editLabel(field)), kb(facs2.map((f) => [f.name]), { once: true })) : send(chat.id, T.editPrompt(editLabel(field)), NO_KB);
    if (field === "field") { const f = facs2.find((x) => x.name === mine.faculty); return f && f.fields && f.fields.length ? send(chat.id, T.editPrompt(editLabel(field)), kb(f.fields.map((x) => [x]), { once: true })) : send(chat.id, T.editPrompt(editLabel(field)), NO_KB); }
    if (field === "phone") return send(chat.id, T.editPrompt(editLabel(field)), kb([[{ text: T.phoneBtn, request_contact: true }]], { once: true }));
    if (field === "location") return send(chat.id, T.editPrompt(editLabel(field)), locKb());
    return send(chat.id, T.editPrompt(editLabel(field)), NO_KB);
  }
  if (state.step === "edit_value") {
    const d2 = state.d, field = d2.edit_field, facs2 = settings.faculties || [];
    let val = null, lat = null, lon = null;
    if (field === "full_name") { if (text.length < 5 || !/\s/.test(text)) return send(chat.id, T.name); val = text.slice(0, 100); }
    else if (field === "student_no") { if (!/^[A-Za-z0-9\-\/]{3,30}$/.test(text)) return send(chat.id, T.student_no); val = text.toUpperCase(); }
    else if (field === "faculty") {
      if (facs2.length) { const f = facs2.find((x) => x.name.toLowerCase() === text.toLowerCase()); if (!f) return send(chat.id, T.pickButton, kb(facs2.map((x) => [x.name]), { once: true })); val = f.name; }
      else { if (text.length < 3) return send(chat.id, T.tooShort); val = text.slice(0, 100); }
    } else if (field === "field") {
      const mine = await findMine(), f = facs2.find((x) => x.name === (mine && mine.faculty));
      if (f && f.fields && f.fields.length) { const pk = f.fields.find((x) => x.toLowerCase() === text.toLowerCase()); if (!pk) return send(chat.id, T.pickButton, kb(f.fields.map((x) => [x]), { once: true })); val = pk; }
      else { if (text.length < 3) return send(chat.id, T.tooShort); val = text.slice(0, 100); }
    } else if (field === "group_name") { if (text.length < 2) return send(chat.id, T.tooShort); val = text.slice(0, 30).toUpperCase(); }
    else if (field === "phone") {
      let ph = ""; if (msg && msg.contact && msg.contact.user_id === from.id) ph = msg.contact.phone_number; else if (text) ph = text;
      ph = ph.replace(/[^\d+]/g, ""); if (ph && !ph.startsWith("+") && ph.length === 9) ph = "+998" + ph; if (ph && !ph.startsWith("+")) ph = "+" + ph;
      if (!/^\+\d{9,15}$/.test(ph)) return send(chat.id, T.badPhone, kb([[{ text: T.phoneBtn, request_contact: true }]], { once: true })); val = ph;
    } else if (field === "address") { if (text.length < 5) return send(chat.id, T.address); val = text.slice(0, 200); }
    else if (field === "location") {
      const loc = msg && (msg.location || (msg.venue && msg.venue.location));
      if (!loc) return send(chat.id, T.location, locKb());
      const campuses = settings.campuses || [];
      if (campuses.some((c) => distM(c.lat, c.lon, loc.latitude, loc.longitude) <= (c.r || 300))) return send(chat.id, T.onCampus, locKb());
      if (distM(h.centre[0], h.centre[1], loc.latitude, loc.longitude) > MAX_KM * 1000) return send(chat.id, T.tooFar, locKb());
      lat = Math.round(loc.latitude * 1e6) / 1e6; lon = Math.round(loc.longitude * 1e6) / 1e6; val = "📍";
    } else { await save({ step: null, d: {} }); return send(chat.id, T.unknown, NO_KB); }
    d2.edit_new = val; if (lat != null) { d2.edit_lat = lat; d2.edit_lon = lon; }
    await save({ step: "edit_confirm", d: d2 });
    if (field === "location") await send(chat.id, "📍", NO_KB);
    return send(chat.id, T.editConfirm(d2.edit_label, d2.edit_old, field === "location" ? "xaritada belgilandi" : val), inline([[[T.editSendBtn, "editsend"]], [[T.no, "noupdate"]]]));
  }
  if (action === "editsend" && state.step === "edit_confirm") {
    const d2 = state.d, mine = await findMine();
    if (!mine) { await save({ step: null, d: {} }); return send(chat.id, T.nothing, NO_KB); }
    const e = await h.db.update("edits", { next: 1, list: [] }, (store) => {
      const row = { id: store.next++, student_id: mine.id, student_no: mine.student_no, full_name: mine.full_name, group_name: mine.group_name,
        tg_id: from.id, field: d2.edit_field, label: d2.edit_label, old: d2.edit_old, new: d2.edit_new,
        lat: d2.edit_lat != null ? d2.edit_lat : null, lon: d2.edit_lon != null ? d2.edit_lon : null,
        status: "pending", created_at: h.now(), reviewed_by: null, reviewed_at: null, reason: "" };
      store.list.push(row); return row;
    });
    await h.audit("edit_requested", `${mine.student_no} · ${d2.edit_label}`);
    await save({ step: null, d: {} });
    await send(chat.id, T.editSent, NO_KB);
    await notifyEditTutors(env, (await h.users()).list, e);
    return;
  }
  if (action === "confirm" && state.step === "confirm") {
    const d = state.d;
    let saved;
    try {
      saved = await h.db.update("students", { next: 1, list: [] }, (store) => {
        const taken = store.list.find((s) => s.student_no === d.student_no);
        if (taken && taken.tg_id && taken.tg_id !== from.id) return "taken";
        if (d.prev_no && d.prev_no !== d.student_no) {      // re-registered under a corrected ID: move the record
          const old = store.list.findIndex((s) => s.student_no === d.prev_no && s.tg_id === from.id);
          if (old >= 0 && !taken) store.list[old].student_no = d.student_no;
        }
        const rec = h.cleanStudent({ student_no: d.student_no, full_name: d.full_name, faculty: d.faculty, field: d.field, group_name: d.group_name,
          phone: d.phone, address: d.address, lat: d.lat, lon: d.lon, notes: "" });
        const [what, id] = h.upsert(store, rec);
        const s = store.list.find((x) => x.id === id);
        Object.assign(s, { tg_id: from.id, source: "telegram", consent_at: d.consent_at, status: "pending", rev: (s.rev || 0) + 1,
          submitted_at: h.now(), reviewed_by: null, reviewed_at: null, reject_reason: "" });
        return { what, s: { ...s } };
      });
    } catch (e) { return send(chat.id, "⚠️ " + e.message); }
    if (saved === "taken") { await save({ step: null, d: {} }); return send(chat.id, T.idTaken, NO_KB); }
    await h.audit("telegram_" + saved.what, d.student_no);
    await save({ step: null, d: {} });
    await send(chat.id, T.sent, NO_KB);
    await notifyTutors(env, (await h.users()).list, saved.s);
    return;
  }

  // ================================================= students: answers, step by step
  const d = state.d;
  const facs = settings.faculties || [];
  switch (state.step) {
    case "name":
      if (text.length < 5 || !/\s/.test(text)) return send(chat.id, T.name);
      d.full_name = text.slice(0, 100); await save({ step: "student_no", d });
      return send(chat.id, T.student_no);
    case "student_no":
      if (!/^[A-Za-z0-9\-\/]{3,30}$/.test(text)) return send(chat.id, T.student_no);
      d.student_no = text.toUpperCase(); await save({ step: "faculty", d });
      return facs.length ? send(chat.id, T.faculty, kb(facs.map((f) => [f.name]), { once: true })) : send(chat.id, T.facultyFree, NO_KB);
    case "faculty": {
      if (facs.length) {
        const f = facs.find((x) => x.name.toLowerCase() === text.toLowerCase());
        if (!f) return send(chat.id, T.pickButton, kb(facs.map((x) => [x.name]), { once: true }));
        d.faculty = f.name;
        await save({ step: "field", d });
        return f.fields && f.fields.length ? send(chat.id, T.field, kb(f.fields.map((x) => [x]), { once: true })) : send(chat.id, T.fieldFree, NO_KB);
      }
      if (text.length < 3) return send(chat.id, T.tooShort);
      d.faculty = text.slice(0, 100); await save({ step: "field", d });
      return send(chat.id, T.fieldFree, NO_KB);
    }
    case "field": {
      const f = facs.find((x) => x.name === d.faculty);
      if (f && f.fields && f.fields.length) {
        const pick = f.fields.find((x) => x.toLowerCase() === text.toLowerCase());
        if (!pick) return send(chat.id, T.pickButton, kb(f.fields.map((x) => [x]), { once: true }));
        d.field = pick;
      } else {
        if (text.length < 3) return send(chat.id, T.tooShort);
        d.field = text.slice(0, 100);
      }
      await save({ step: "group", d });
      return send(chat.id, T.group, NO_KB);
    }
    case "group":
      if (text.length < 2) return send(chat.id, T.tooShort);
      d.group_name = text.slice(0, 30).toUpperCase(); await save({ step: "phone", d });
      return send(chat.id, T.phone, kb([[{ text: T.phoneBtn, request_contact: true }]], { once: true }));
    case "phone": {
      let ph = "";
      if (msg && msg.contact && msg.contact.user_id === from.id) ph = msg.contact.phone_number;
      else if (text) ph = text;
      ph = ph.replace(/[^\d+]/g, "");
      if (ph && !ph.startsWith("+") && ph.length === 9) ph = "+998" + ph;
      if (ph && !ph.startsWith("+")) ph = "+" + ph;
      if (!/^\+\d{9,15}$/.test(ph)) return send(chat.id, T.badPhone, kb([[{ text: T.phoneBtn, request_contact: true }]], { once: true }));
      d.phone = ph; await save({ step: "address", d });
      return send(chat.id, T.address, NO_KB);
    }
    case "address":
      if (text.length < 5) return send(chat.id, T.address);
      d.address = text.slice(0, 200); await save({ step: "location", d });
      return send(chat.id, T.location, locKb());
    case "location": {
      const loc = msg && (msg.location || (msg.venue && msg.venue.location));
      if (!loc) return send(chat.id, T.location, locKb());
      const campuses = settings.campuses || [];
      if (campuses.some((c) => distM(c.lat, c.lon, loc.latitude, loc.longitude) <= (c.r || 300))) return send(chat.id, T.onCampus, locKb());
      if (distM(h.centre[0], h.centre[1], loc.latitude, loc.longitude) > MAX_KM * 1000) return send(chat.id, T.tooFar, locKb());
      d.lat = Math.round(loc.latitude * 1e6) / 1e6; d.lon = Math.round(loc.longitude * 1e6) / 1e6;
      await save({ step: "confirm", d });
      await send(chat.id, "📍", NO_KB);
      return send(chat.id, T.confirm(d), inline([[[T.yes, "confirm"]], [[T.restart, "restart"]]]));
    }
    case "consent": case "already": case "confirm": case "edit_field": case "edit_confirm":
      return send(chat.id, T.useButtons);
    default:
      return send(chat.id, T.unknown, NO_KB);
  }
}
