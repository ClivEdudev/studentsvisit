// Telegram registration bot. Students open the bot, agree, answer a few questions and send
// their home location; the answers are saved as a student on the site.
// Telegram calls POST /api/telegram/hook for every message (a "webhook"); each call is checked
// against a secret header that only Telegram knows, so nobody else can post fake messages.

const STEPS = ["consent", "name", "student_no", "faculty", "group", "phone", "address", "location", "confirm"];
const MAX_KM = 120;   // homes further than this from the institute are rejected as mistakes

const T = {
  start: (inst) => `Assalomu alaykum! 👋\n\nBu bot ${inst} talabalarining yashash manzilini yig'adi. Ma'lumotlaringizdan faqat institut xodimlari talabalarga uyga tashrif buyurish uchun foydalanadi. Ular shifrlangan holda saqlanadi va boshqa hech kimga berilmaydi.\n\nMa'lumotlaringizni istalgan vaqtda /delete buyrug'i bilan o'chirishingiz mumkin.\n\nRozimisiz?`,
  agree: "✅ Roziman", disagree: "❌ Yo'q",
  declined: "Tushunarli. Fikringiz o'zgarsa, /start ni bosing.",
  name: "Familiya va ismingizni yozing.\nMasalan: Karimov Aziz",
  student_no: "Talaba ID raqamingizni yozing (talaba guvohnomangizdagi raqam).",
  faculty: "Fakultetingizni tanlang yoki yozing.",
  group: "Guruhingizni yozing.\nMasalan: TL-21",
  phone: "Telefon raqamingizni yuboring: pastdagi tugmani bosing yoki raqamni yozing.",
  phoneBtn: "📱 Raqamni yuborish",
  address: "Uy manzilingizni yozing: ko'cha va uy raqami.\nMasalan: Bobur shoh ko'chasi, 54",
  location: "Endi uyingiz joylashuvini yuboring.\n\n• Hozir uyda bo'lsangiz: pastdagi «📍 Joylashuvni yuborish» tugmasini bosing.\n• Uyda bo'lmasangiz: 📎 → «Joylashuv» → xaritada uyingizni toping va yuboring.",
  locationBtn: "📍 Joylashuvni yuborish",
  tooFar: "Bu joylashuv institutdan juda uzoqda ko'rinadi. Iltimos, uyingiz joylashuvini qayta yuboring.",
  confirm: (d) => `Ma'lumotlaringizni tekshiring:\n\n👤 ${d.full_name}\n🪪 ${d.student_no}\n🎓 ${d.faculty}\n👥 ${d.group_name}\n📱 ${d.phone}\n🏠 ${d.address}\n📍 xaritada belgilandi\n\nHammasi to'g'rimi?`,
  yes: "✅ Tasdiqlash", restart: "✏️ Qaytadan boshlash",
  saved: "Rahmat! Ma'lumotlaringiz saqlandi. ✅\n\nO'zgartirish kerak bo'lsa, /start ni bosing.",
  already: (s) => `Siz allaqachon ro'yxatdan o'tgansiz:\n👤 ${s.full_name}\n👥 ${s.group_name || "—"}\n\nMa'lumotlarni yangilaymizmi?`,
  update: "🔄 Yangilash", no: "Yo'q",
  okNoChange: "Yaxshi, hech narsa o'zgarmadi.",
  idTaken: "Bu talaba ID raqami boshqa Telegram hisobi orqali ro'yxatdan o'tgan. Xato bo'lsa, kuratoringizga murojaat qiling.",
  delAsk: "Ma'lumotlaringizni butunlay o'chirmoqchimisiz?",
  delYes: "🗑 Ha, o'chirish",
  deleted: "Ma'lumotlaringiz o'chirildi. Yana ro'yxatdan o'tish uchun /start ni bosing.",
  nothing: "Sizning ma'lumotlaringiz topilmadi.",
  other: "Boshqa…",
  tooShort: "Juda qisqa. Iltimos, qaytadan yozing.",
  badPhone: "Raqam noto'g'ri ko'rinadi. Masalan: +998 90 123 45 67",
  useButtons: "Iltimos, pastdagi tugmalardan birini bosing.",
  unknown: "Iltimos, savolga javob bering yoki /start ni bosing.",
};

const kb = (rows, opts = {}) => ({ keyboard: rows.map((r) => r.map((t) => (typeof t === "string" ? { text: t } : t))), resize_keyboard: true, one_time_keyboard: !!opts.once, is_persistent: false });
const inline = (rows) => ({ inline_keyboard: rows.map((r) => r.map(([text, data]) => ({ text, callback_data: data }))) });
const NO_KB = { remove_keyboard: true };

function distKm(a, b, c, d) {
  const r = Math.PI / 180, x = (d - b) * r * Math.cos(((a + c) / 2) * r), y = (c - a) * r;
  return Math.hypot(x, y) * 6371;
}

export async function telegramSecret(env, sha256) {
  // Derived from the bot token and the site's own secret, so it never has to be stored.
  return (await sha256("tg-hook:" + (env.TELEGRAM_BOT_TOKEN || "") + ":" + (env.SV_SESSION_SECRET || ""))).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
}

export async function tgApi(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}),
  });
  return r.json().catch(() => ({ ok: false }));
}

// One incoming Telegram update. h = helpers from the app (storage, validation, audit).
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

  const findMine = async () => (await h.db.get("students", { list: [] })).list.find((s) => s.tg_id === from.id) || null;

  // ---- commands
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

  // ---- buttons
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
    let result;
    try {
      result = await h.db.update("students", { next: 1, list: [] }, (store) => {
        const taken = store.list.find((s) => s.student_no === d.student_no);
        if (taken && taken.tg_id && taken.tg_id !== from.id) return "taken";
        // If this person registered before under another ID, move their record to the new ID.
        if (d.prev_no && d.prev_no !== d.student_no) {
          const old = store.list.findIndex((s) => s.student_no === d.prev_no && s.tg_id === from.id);
          if (old >= 0 && !taken) store.list[old].student_no = d.student_no;
        }
        const rec = h.cleanStudent({ student_no: d.student_no, full_name: d.full_name, faculty: d.faculty, group_name: d.group_name,
          phone: d.phone, address: d.address, lat: d.lat, lon: d.lon, notes: "" });
        const [what, id] = h.upsert(store, rec);
        const s = store.list.find((x) => x.id === id);
        Object.assign(s, { tg_id: from.id, source: "telegram", consent_at: d.consent_at, checked: false });
        return what;
      });
    } catch (e) { return send(chat.id, "⚠️ " + e.message); }
    if (result === "taken") { await save({ step: null, d: {} }); return send(chat.id, T.idTaken, NO_KB); }
    await h.audit("telegram_" + result, d.student_no);
    await save({ step: null, d: {} });
    return send(chat.id, T.saved, NO_KB);
  }

  // ---- answers, step by step
  const d = state.d;
  switch (state.step) {
    case "name":
      if (text.length < 5 || !/\s/.test(text)) return send(chat.id, T.name);
      d.full_name = text.slice(0, 100); await save({ step: "student_no", d });
      return send(chat.id, T.student_no);
    case "student_no":
      if (!/^[A-Za-z0-9\-\/]{3,30}$/.test(text)) return send(chat.id, T.student_no);
      d.student_no = text.toUpperCase(); await save({ step: "faculty", d });
      {
        const facs = [...new Set((await h.db.get("students", { list: [] })).list.map((s) => s.faculty).filter(Boolean))].sort().slice(0, 10);
        return send(chat.id, T.faculty, facs.length ? kb(facs.map((f) => [f]), { once: true }) : NO_KB);
      }
    case "faculty":
      if (text.length < 3) return send(chat.id, T.tooShort);
      d.faculty = text.slice(0, 100); await save({ step: "group", d });
      return send(chat.id, T.group, NO_KB);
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
      return send(chat.id, T.location, kb([[{ text: T.locationBtn, request_location: true }]]));
    case "location": {
      const loc = msg && (msg.location || (msg.venue && msg.venue.location));
      if (!loc) return send(chat.id, T.location, kb([[{ text: T.locationBtn, request_location: true }]]));
      if (distKm(h.centre[0], h.centre[1], loc.latitude, loc.longitude) > MAX_KM) return send(chat.id, T.tooFar, kb([[{ text: T.locationBtn, request_location: true }]]));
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
