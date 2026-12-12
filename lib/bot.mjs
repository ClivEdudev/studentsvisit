// Telegram registration bot.
// Students: agree, answer a few questions, send their home location, confirm. The record is saved
// as "pending" and sent to the tutor(s) of the student's group, who approve or reject it, in
// Telegram or on the site. Only approved students appear on the staff map.
// Tutors: link their Telegram once with "/tutor CODE" (the code comes from the site).
// Telegram calls POST /api/telegram/hook for every message; each call must carry a secret header
// that only Telegram knows, so nobody else can post fake messages.

const MAX_KM = 120;   // homes further than this from the institute are treated as mistakes (for now)

const T = {
  start: (inst) => `Assalomu alaykum! 👋\n\nBu bot ${inst} talabalarining ma'lumotlari va yashash manzilini yig'adi. Ma'lumotlaringizdan faqat institut xodimlari talabalar bilan ishlash va bog'lanish uchun foydalanadi. Ular shifrlangan holda saqlanadi va boshqa hech kimga berilmaydi.\n\nMa'lumotlaringizni istalgan vaqtda /delete buyrug'i bilan o'chirishingiz mumkin.\n\nRozimisiz?`,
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
  sent: "Rahmat! Ma'lumotlaringiz kuratoringizga tekshirish uchun yuborildi. ✅\nTasdiqlangach, sizga xabar beramiz.\n\nO'zgartirish kerak bo'lsa, /start ni bosing.",
  approved: "✅ Ma'lumotlaringiz kurator tomonidan tasdiqlandi. Rahmat!",
  rejected: (why) => `⚠️ Kuratoringiz ma'lumotlaringizni qaytardi${why ? `:\n«${why}»` : "."}\n\nIltimos, /start ni bosib, ma'lumotlarni qayta yuboring.`,
  already: (s) => `Siz allaqachon ro'yxatdan o'tgansiz:\n👤 ${s.full_name}\n👥 ${s.group_name || "—"}\nHolat: ${s.status === "pending" ? "tekshirilmoqda" : s.status === "rejected" ? "qaytarilgan" : "tasdiqlangan"}\n\nMa'lumotlarni yangilaymizmi?`,
  update: "🔄 Yangilash", no: "Yo'q",
  okNoChange: "Yaxshi, hech narsa o'zgarmadi.",
  idTaken: "Bu talaba ID raqami boshqa Telegram hisobi orqali ro'yxatdan o'tgan. Xato bo'lsa, kuratoringizga murojaat qiling.",
  delAsk: "Ma'lumotlaringizni butunlay o'chirmoqchimisiz?",
  delYes: "🗑 Ha, o'chirish",
  deleted: "Ma'lumotlaringiz o'chirildi. Yana ro'yxatdan o'tish uchun /start ni bosing.",
  nothing: "Sizning ma'lumotlaringiz topilmadi.",
  tooShort: "Juda qisqa. Iltimos, qaytadan yozing.",
  badPhone: "Raqam noto'g'ri ko'rinadi. Masalan: +998 90 123 45 67",
  useButtons: "Iltimos, yuqoridagi tugmalardan birini bosing.",
  unknown: "Iltimos, savolga javob bering yoki /start ni bosing.",
  // tutors
  tutorLinked: (n) => `✅ ${n}, siz kurator sifatida ulandingiz. Guruhlaringiz talabalarining yangi ma'lumotlari shu yerga keladi.`,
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

export async function tgApi(env, method, body) {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false };
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}),
  });
  return r.json().catch(() => ({ ok: false }));
}

// Who should check a student: active staff whose tutor groups include the student's group,
// or, if the group has no tutor yet, the admins.
export function tutorsFor(users, student) {
  const g = normGroup(student.group_name);
  const tutors = users.filter((u) => u.active && (u.groups || []).some((x) => normGroup(x) === g));
  return tutors.length ? tutors : users.filter((u) => u.active && u.role === "admin");
}
export function canReview(user, student) {
  return user.role === "admin" || (user.groups || []).some((x) => normGroup(x) === normGroup(student.group_name));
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

  // ================================================= students: commands
  if (text === "/start" || text.startsWith("/start ")) {
    const mine = await findMine();
    if (mine) { await save({ step: "already", d: {} }); return send(chat.id, T.already(mine), inline([[[T.update, "update"], [T.no, "noupdate"]]])); }
    await save({ step: "consent", d: {} });
    return send(chat.id, T.start(inst), inline([[[T.agree, "agree"], [T.disagree, "disagree"]]]));
  }
  if (text === "/delete") {
    const mine = await findMine();
    if (!mine) return send(chat.id, T.nothing, NO_KB);
    await save({ step: "delete", d: {} });
    return send(chat.id, T.delAsk, inline([[[T.delYes, "delete"], [T.no, "nodelete"]]]));
  }

  // ================================================= students: buttons
  if (action === "disagree") { await save({ step: null, d: {} }); return send(chat.id, T.declined, NO_KB); }
  if (action === "agree" || action === "update" || action === "restart") {
    const prev = action === "update" ? await findMine() : null;
    await save({ step: "name", d: { consent_at: h.now(), prev_no: prev ? prev.student_no : null } });
    return send(chat.id, T.name, NO_KB);
  }
  if (action === "noupdate" || action === "nodelete") { await save({ step: null, d: {} }); return send(chat.id, T.okNoChange, NO_KB); }
  if (action === "delete" && state.step === "delete") {
    const gone = await h.db.update("students", { next: 1, list: [] }, (d) => {
      const i = d.list.findIndex((s) => s.tg_id === from.id); return i < 0 ? null : d.list.splice(i, 1)[0];
    });
    if (gone) {
      await h.db.update("visits", { next: 1, list: [] }, (d) => { d.list = d.list.filter((v) => v.student_id !== gone.id); });
      await h.audit("telegram_deleted", gone.student_no);
    }
    await save({ step: null, d: {} });
    return send(chat.id, gone ? T.deleted : T.nothing, NO_KB);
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
    case "consent": case "already": case "delete": case "confirm":
      return send(chat.id, T.useButtons);
    default:
      return send(chat.id, T.unknown, NO_KB);
  }
}
