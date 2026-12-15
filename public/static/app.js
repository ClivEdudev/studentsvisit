"use strict";
// Small fallbacks so older phones and browsers (Safari 13, Chrome < 86, Samsung Internet) still work.
(function () {
  const P = [Element.prototype, Document.prototype, DocumentFragment.prototype];
  const clean = (a) => Array.prototype.filter.call(a, (k) => k !== null && k !== undefined && k !== false);
  P.forEach((p) => {
    const native = p.replaceChildren;
    p.replaceChildren = native
      ? function () { native.apply(this, clean(arguments)); }                                   // native, but skip empty children
      : function () { while (this.firstChild) this.removeChild(this.firstChild); this.append.apply(this, clean(arguments)); };
  });
})();
(() => {
  const CENTRE = [40.7836, 72.3445]; // Andijan, near the institute
  const LOCALE = (window.SV_I18N && window.SV_I18N.locale) || undefined;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const show = (e, on = true) => e.classList.toggle("hidden", !on);
  const SVGNS = "http://www.w3.org/2000/svg";
  const mobile = () => matchMedia("(max-width:640px)").matches;
  // A real laptop/desktop (no touch) — GPS there is unreliable, so we don't offer it.
  const DESKTOP = !("ontouchstart" in window) && !(navigator.maxTouchPoints > 0) && !matchMedia("(pointer: coarse)").matches;
  function distBearing(aLat, aLon, bLat, bLon) {
    const R = 6371000, toR = Math.PI / 180;
    const x = (bLon - aLon) * toR * Math.cos(((aLat + bLat) / 2) * toR) * R, y = (bLat - aLat) * toR * R;
    let brg = Math.atan2(x, y) * 180 / Math.PI; if (brg < 0) brg += 360;
    return [Math.hypot(x, y), brg];
  }

  function icon(name) {
    const s = document.createElementNS(SVGNS, "svg"), u = document.createElementNS(SVGNS, "use");
    u.setAttribute("href", "/static/icons.svg#i-" + name); s.append(u); s.setAttribute("aria-hidden", "true");
    return s;
  }
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k));
    return e;
  }

  let toastTimer;
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
  }

  async function api(method, path, body, isForm) {
    const opt = { method, credentials: "same-origin", headers: { "X-SV": "1" } };
    if (body !== undefined) {
      if (isForm) opt.body = body;
      else { opt.body = JSON.stringify(body); opt.headers["Content-Type"] = "application/json"; }
    }
    const r = await fetch(path, opt);
    let data = null;
    try { data = await r.json(); } catch (_) {}
    if (r.status === 401 && !path.startsWith("/api/login") && path !== "/api/me") { location.href = "/"; throw new Error("Signed out"); }
    if (!r.ok) throw new Error((data && data.error) || "Something went wrong. Try again.");
    return data;
  }

  // ------------------------------------------------------------ formatting
  const fmtDist = (m) => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
  const DIRS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  const dirName = (b) => DIRS[Math.round(b / 45) % 8];
  function relTime(t) {
    const d = Math.floor((Date.now() / 1000 - t) / 86400);
    if (d < 1) return "today";
    if (d < 2) return "yesterday";
    if (d < 30) return `${d} days ago`;
    return new Date(t * 1000).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" });
  }
  const fmtTime = (t) => new Date(t * 1000).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  function initials(name) {
    const w = String(name || "?").replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean);
    return ((w[0] || "?")[0] + (w[1] ? w[1][0] : "")).toUpperCase();
  }
  // Each faculty gets its own colour (never the green/orange used for visited / to visit).
  // Colours are handed out by the faculty's place in the sorted set of faculties we've seen,
  // so two different faculties never share a colour (a plain hash collided — e.g. Energy and IT).
  const FAC_HUES = ["#0f766e", "#be123c", "#2563eb", "#c026d3", "#b45309", "#0891b2", "#7c3aed", "#475569", "#9333ea", "#92400e", "#0e7490", "#be185d"];
  const FAC_MAP = new Map();
  function facReg(names) {
    let added = false;
    for (const n of names || []) { const k = String(n || "").trim().toLowerCase(); if (k && !FAC_MAP.has(k)) { FAC_MAP.set(k, null); added = true; } }
    if (added) [...FAC_MAP.keys()].sort((a, b) => a.localeCompare(b)).forEach((k, i) => FAC_MAP.set(k, FAC_HUES[i % FAC_HUES.length]));
  }
  const facHash = (k) => FAC_HUES[[...k].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % FAC_HUES.length];
  const facColor = (f) => { if (!f) return "#64748b"; const k = String(f).trim().toLowerCase(); return FAC_MAP.get(k) || facHash(k); };
  const cleanName = (n) => String(n || "").replace(/\s*\(demo\)\s*/i, "").trim();
  function facDot(f) { const i = el("i"); i.style.background = facColor(f); return i; }
  const HUES = ["#1f5c46", "#7a4fd6", "#0f766e", "#9d174d", "#a16207", "#5b4636", "#be123c", "#0e7490"];
  const hueFor = (s) => HUES[[...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];
  function avatar(name, cls, colour) {
    const a = el("span", { class: "avatar " + (cls || "") }, initials(name));
    if (colour) a.style.background = colour;
    return a;
  }

  let ME = null, HAS_MAP = false;

  // ------------------------------------------------------------ browser checks
  // Links opened from Telegram, Instagram, Facebook and similar apps often load inside the app's
  // own mini-browser, which usually can't use passkeys or location. Spot that and offer to open
  // the page in the phone's real browser instead.
  const UA = navigator.userAgent;
  const IN_APP = /Telegram|Instagram|FBAN|FBAV|FB_IAB|Line\/|MicroMessenger|Snapchat|TikTok|; wv\)/i.test(UA);
  const ANDROID = /Android/i.test(UA), IOS = /iPhone|iPad|iPod/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  function browserNotice(where) {
    const box = $(where);
    if (!box) return;
    const passkeysOk = !!(window.PublicKeyCredential);
    if (!IN_APP && passkeysOk) { show(box, false); return; }
    const url = location.href;
    const copy = el("button", { class: "btn sm", type: "button", onclick: async () => {
      try { await navigator.clipboard.writeText(url); toast("Link copied. Paste it into Chrome or Safari."); }
      catch (_) { prompt("Copy this link and open it in Chrome or Safari:", url); } } }, icon("copy"), "Copy link");
    const kids = [el("b", null, IN_APP ? "Open this page in your browser" : "This browser is too old for passkeys")];
    if (IN_APP) {
      kids.push(el("p", null, IOS ? "You're inside another app's mini-browser. Tap the ⋯ or share button and choose Open in Safari."
        : "You're inside another app's mini-browser, which can't use fingerprint sign-in or location. Open it in Chrome."));
      const row = el("div", { class: "row" });
      if (ANDROID) row.append(el("a", { class: "btn sm primary", href: `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end` }, icon("external-link"), "Open in Chrome"));
      row.append(copy); kids.push(row);
    } else {
      kids.push(el("p", null, "Update this browser, or open the page in an up-to-date Chrome, Safari, Edge, Firefox or Samsung Internet."), copy);
    }
    box.replaceChildren(...kids); show(box);
  }

  // ------------------------------------------------------------ passkey sign-in + setup
  const WA = window.SimpleWebAuthnBrowser;
  function showAuth(which) {
    $$("#topbar, #v-map, #v-admin, #v-review, #v-profile").forEach((e) => show(e, false));
    show($("#v-login")); browserNotice("#auth-notice");
    ["#f-login", "#f-setup", "#f-share"].forEach((f) => show($(f), f === which));
  }
  function passkeyError(e, mode) {
    if (e && e.name === "NotAllowedError") return mode === "setup"
      ? "The passkey wasn\u2019t created \u2014 it was cancelled or declined. Try again and choose your phone\u2019s built-in option (Face ID or fingerprint)."
      : "No passkey was used. If yours is on another device, pick \u201cUse a phone or tablet\u201d when your browser asks. See the tips below.";
    if (e && e.name === "InvalidStateError") return mode === "setup"
      ? "This device already has a passkey for this account. You can sign in now."
      : "This device already has a passkey for this account. Just sign in.";
    return (e && e.message) || "Something went wrong. Try again.";
  }
  function loginHelp(force) {
    const box = $("#login-help");
    if (!force && !box.classList.contains("hidden")) { show(box, false); return; }
    box.replaceChildren(
      el("div", { class: "lh-item" }, el("b", null, "Your passkey is on your phone?"),
        el("p", null, "When your browser asks, choose \u201cUse a phone or tablet\u201d and scan the code with that phone. Make sure Bluetooth is on.")),
      el("div", { class: "lh-item" }, el("b", null, "New computer or phone?"),
        el("p", null, "Ask your admin for a one-time setup link, open it on this device, and create a passkey here.")),
      el("div", { class: "lh-item" }, el("b", null, "Admin locked out of every device?"),
        el("p", null, "In Cloudflare, add a Secret named SV_SETUP_KEY, redeploy, then open /setup/ followed by that key on this device to make a new passkey. Remove the secret afterwards.")));
    show(box);
  }
  function supportsPasskeys() { return !!(WA && WA.browserSupportsWebAuthn && WA.browserSupportsWebAuthn()); }

  $("#b-passkey").addEventListener("click", async () => {
    const btn = $("#b-passkey"); $("#e-login").textContent = "";
    if (!supportsPasskeys()) { browserNotice("#auth-notice"); $("#e-login").textContent = "This browser can't use passkeys. Open the page in Chrome, Safari, Edge, Firefox or Samsung Internet."; return; }
    btn.disabled = true;
    try {
      const opts = await api("POST", "/api/login/options", {});
      const response = await WA.startAuthentication({ optionsJSON: opts });
      await api("POST", "/api/login/verify", { response, trust: $("#trust-login").checked });
      boot();
    } catch (e) { $("#e-login").textContent = passkeyError(e); loginHelp(true); }
    finally { btn.disabled = false; }
  });

  let SETUP_TOKEN = null;
  async function showSetup(token) {
    SETUP_TOKEN = token;
    showAuth("#f-setup");
    try {
      const r = await api("GET", `/api/setup/${encodeURIComponent(token)}`);
      $("#setup-title").textContent = r.first ? "Set up the first admin" : r.recovery ? "Recover the admin account" : r.existing ? "Add a passkey on this device" : "Create your passkey";
      $("#setup-sub").textContent = r.recovery
        ? `For ${r.full_name || r.username} (${r.username}). This replaces the old passkeys. Remove SV_SETUP_KEY in Netlify afterwards.`
        : `For ${r.full_name || r.username} (${r.username}). This link works once.`;
    } catch (e) {
      $("#setup-title").textContent = "This link has been used";
      $("#setup-sub").textContent = e.message;
      show($("#b-setup"), false); show($("#setup-device").closest(".field"), false); show($(".steps"), false);
    }
  }
  $("#b-trouble").addEventListener("click", () => loginHelp());
  $("#b-setup").addEventListener("click", async () => {
    const btn = $("#b-setup"); $("#e-setup").textContent = "";
    if (!supportsPasskeys()) { browserNotice("#auth-notice"); $("#e-setup").textContent = "This browser can't use passkeys. Open the link in Chrome, Safari, Edge, Firefox or Samsung Internet."; return; }
    btn.disabled = true;
    try {
      const t = encodeURIComponent(SETUP_TOKEN);
      const opts = await api("POST", `/api/setup/${t}/options`, {});
      const response = await WA.startRegistration({ optionsJSON: opts });
      await api("POST", `/api/setup/${t}/verify`, { response, device: $("#setup-device").value.trim(), trust: $("#trust-setup").checked });
      history.replaceState(null, "", "/");
      toast("Passkey created"); boot();
    } catch (e) {
      $("#e-setup").textContent = passkeyError(e, "setup");
      const hint = $("#setup-hint"); const isChrome = /CriOS/.test(navigator.userAgent);
      if (IOS) { hint.textContent = isChrome ? "On iPhone, open this link in Safari and save the passkey with Face ID — Chrome/Google passkeys often fail here." : "Tap again and choose \u201ciCloud Keychain\u201d (Face ID), not another provider."; show(hint); }
      else show(hint, false);
    }
    finally { btn.disabled = false; }
  });

  // ------------------------------------------------------------ account menu: trusted devices
  // ------------------------------------------------------------ profile page
  function renderDevices(me) {
    const box = $("#pf-this");
    box.replaceChildren(...[me.trusted
      ? el("div", { class: "state" }, icon("shield-check"), "Trusted: you stay signed in here.")
      : el("div", { class: "state" }, icon("clock"), "Not trusted: you're signed out after 30 minutes without use."),
      me.trusted ? null : el("button", { class: "btn sm primary", type: "button", onclick: async () => {
        try { await api("POST", "/api/me/trust", {}); toast("This device is now trusted"); refreshDevices(); } catch (e) { toast(e.message); } } }, icon("shield-check"), "Keep me signed in on this device")].filter(Boolean));
    const ul = $("#pf-devs"); ul.replaceChildren();
    if (!me.devices.length) ul.append(el("li", { class: "muted" }, "None"));
    for (const d of me.devices.slice().sort((a, b) => b.seen - a.seen))
      ul.append(el("li", null, icon("smartphone"),
        el("div", { class: "grow" }, el("b", null, d.name), d.current ? el("span", { class: "you" }, "This device") : null, el("small", null, "Last used ", relTime(d.seen))),
        el("button", { class: "btn sm", type: "button", onclick: async () => {
          try { await api("POST", `/api/me/devices/${d.id}/remove`, {}); toast("Device removed"); refreshDevices(); } catch (e) { toast(e.message); } } }, "Remove")));
  }
  async function refreshDevices() { try { renderDevices(await api("GET", "/api/me")); } catch (_) {} }

  const PF = { students: [], period: "30" };
  function initProfile() {
    show($("#v-profile"));
    $("#pf-name").textContent = ME.full_name || ME.username;
    $("#pf-role").textContent = ME.role === "admin" ? "Administrator" : "Staff";
    const lang = (window.SV_I18N && window.SV_I18N.lang) || "uz";
    $("#pf-lang").value = lang;
    $("#pf-lang").addEventListener("change", () => window.SV_I18N.set($("#pf-lang").value));
    let theme = "system"; try { theme = localStorage.getItem("sv_theme") || "system"; } catch (_) {}
    $("#pf-theme").value = theme;
    $("#pf-theme").addEventListener("change", () => {
      const t = $("#pf-theme").value;
      try { localStorage.setItem("sv_theme", t); } catch (_) {}
      if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t); else document.documentElement.removeAttribute("data-theme");
    });
    const dl = $("#pf-details");
    dl.replaceChildren(
      el("dt", null, "Full name"), el("dd", null, ME.full_name || "—"),
      el("dt", null, "Username"), el("dd", null, ME.username),
      el("dt", null, "Role"), el("dd", null, ME.role === "admin" ? "Administrator" : "Staff"),
      el("dt", null, "Telegram"), el("dd", null, ME.tg_linked ? el("span", { class: "ok-text" }, icon("send"), "Linked") : el("span", { class: "muted" }, "Not linked")));
    renderDevices(ME);
    $$("#pf-period button").forEach((b) => b.addEventListener("click", () => {
      $$("#pf-period button").forEach((x) => x.classList.toggle("on", x === b)); PF.period = b.dataset.p; loadProfile();
    }));
    $("#pf-stu-q").addEventListener("input", renderPfStudents);
    loadMyOrders();
    loadProfile();
  }
  async function loadProfile() {
    try {
      const r = await api("GET", "/api/me/profile?period=" + PF.period);
      PF.students = r.students;
      const g = $("#pf-groups"); g.replaceChildren();
      if (!r.groups.length) g.append(el("li", { class: "muted" }, ME.role === "admin" ? "You can see every group." : "No groups yet."));
      for (const x of r.groups) g.append(el("li", null, el("span", { class: "gname" }, icon("users"), x.name), el("b", null, x.count)));
      const v = $("#pf-visits"); v.replaceChildren();
      $("#pf-vh").textContent = `Students I visited · ${r.distinct_visited}`;
      if (!r.visits.length) v.append(el("li", { class: "muted" }, "No visits in this period."));
      for (const x of r.visits) v.append(el("li", null, el("span", { class: "dot ok" }),
        el("span", null, el("b", null, x.full_name), x.group_name ? ` · ${x.group_name}` : "", x.note ? el("small", { class: "vnote" }, x.note) : null),
        el("span", { class: "when" }, relTime(x.at))));
      renderPfStudents();
    } catch (e) { toast(e.message); }
  }
  function renderPfStudents() {
    facReg((PF.students || []).map((s) => s.faculty));
    const q = $("#pf-stu-q").value.trim().toLowerCase();
    const ul = $("#pf-students"); ul.replaceChildren();
    const list = PF.students.filter((s) => !q || [s.full_name, s.group_name, s.student_no, s.faculty, s.field].some((x) => (x || "").toLowerCase().includes(q)));
    if (!list.length) { ul.append(el("li", { class: "muted" }, "No students")); return; }
    for (const s of list.slice(0, 300)) {
      const status = s.status === "pending" ? el("span", { class: "chip warn" }, "Waiting for tutor") : s.status === "rejected" ? el("span", { class: "chip warn" }, "Returned") : null;
      ul.append(el("li", null,
        avatar(cleanName(s.full_name), s.last_visit ? "done" : "", facColor(s.faculty)),
        el("div", { class: "grow" }, el("b", null, s.full_name), el("small", null, [s.group_name, s.faculty, s.field].filter(Boolean).join(" · "))),
        status, s.last_visit ? el("small", { class: "muted" }, "visited ", relTime(s.last_visit)) : el("small", { class: "todo-text" }, "not visited")));
    }
    if (list.length > 300) ul.append(el("li", { class: "muted" }, `+${list.length - 300} more`));
  }
  async function loadMyOrders() {
    try {
      const r = await api("GET", "/api/assignments");
      const ul = $("#pf-orders"); ul.replaceChildren();
      show($("#pf-orders-box"), r.mine.length > 0);
      for (const a of r.mine) ul.append(orderCard(a, false));
    } catch (_) { show($("#pf-orders-box"), false); }
  }

  // ------------------------------------------------------------ orders (shared card + admin tab)
  function orderCard(a, isAdmin) {
    const complete = a.done >= a.target, pct = a.target ? Math.min(100, Math.round((a.done / a.target) * 100)) : 0;
    const bar = el("i"); bar.style.width = pct + "%";
    const specific = (a.student_ids || []).length ? el("small", { class: "muted" }, `${a.specific_done.length} / ${a.student_ids.length} named students visited`) : null;
    return el("li", { class: "order" + (complete ? " ok" : a.overdue ? " over" : "") },
      el("div", { class: "order-top" },
        el("div", { class: "grow" }, isAdmin ? el("b", null, a.tutor_name) : null,
          el("span", { class: "order-target" }, `Visit ${a.target} students`), a.deadline ? el("span", { class: "order-by" }, " by " + a.deadline) : null),
        el("span", { class: "order-count" + (complete ? " ok" : a.overdue ? " over" : "") }, `${a.done} / ${a.target}`),
        isAdmin ? el("button", { class: "btn sm quiet", type: "button", title: "Delete", onclick: async () => {
          if (!confirm("Delete this order?")) return;
          try { await api("POST", `/api/admin/assignments/${a.id}`, { _delete: true }); toast("Order deleted"); loadOrders(); } catch (e) { toast(e.message); } } }, icon("trash-2")) : null),
      a.note ? el("p", { class: "order-note" }, a.note) : null,
      el("div", { class: "bar" }, bar), specific,
      a.overdue && !complete ? el("small", { class: "todo-text" }, "Overdue") : complete ? el("small", { class: "ok-text" }, icon("circle-check"), "Done") : null);
  }

  const ORD = { picks: new Set(), tutorStudents: [], users: [] };
  async function loadOrders() {
    try {
      const [r, us] = await Promise.all([api("GET", "/api/assignments"), api("GET", "/api/admin/users")]);
      const sel = $("#ord-tutor"); const prev = sel.value;
      sel.replaceChildren(el("option", { value: "" }, "— choose —"),
        ...us.users.filter((u) => u.active).map((u) => el("option", { value: String(u.id) }, (u.full_name || u.username) + (u.groups && u.groups.length ? ` (${u.groups.join(", ")})` : ""))));
      sel.value = prev;
      ORD.users = us.users;
      const ul = $("#ord-list"); ul.replaceChildren();
      const all = r.all || [];
      if (!all.length) ul.append(el("li", { class: "muted" }, "No orders yet."));
      for (const a of all) ul.append(orderCard(a, true));
    } catch (e) { toast(e.message); }
  }
  $("#ord-pick-toggle").addEventListener("click", () => {
    const box = $("#ord-pick"); const open = box.classList.contains("hidden");
    show(box, open);
    if (open) loadTutorStudents();
  });
  $("#ord-tutor").addEventListener("change", () => { ORD.picks.clear(); if (!$("#ord-pick").classList.contains("hidden")) loadTutorStudents(); });
  $("#ord-pick-q").addEventListener("input", renderPick);
  async function loadTutorStudents() {
    const tid = +$("#ord-tutor").value; const u = (ORD.users || []).find((x) => x.id === tid);
    ORD.tutorStudents = [];
    if (!u) { renderPick(); return; }
    const groups = (u.groups || []).map((g) => g.toUpperCase().replace(/\s+/g, ""));
    try {
      const r = await api("GET", "/api/admin/students");
      ORD.tutorStudents = (r.students || []).filter((s) => u.role === "admin" || groups.includes(String(s.group_name || "").toUpperCase().replace(/\s+/g, "")));
    } catch (_) {}
    renderPick();
  }
  function renderPick() {
    const q = $("#ord-pick-q").value.trim().toLowerCase();
    const ul = $("#ord-pick-list"); ul.replaceChildren();
    const list = ORD.tutorStudents.filter((s) => !q || [s.full_name, s.group_name, s.student_no].some((x) => (x || "").toLowerCase().includes(q)));
    if (!list.length) ul.append(el("li", { class: "muted" }, "No students"));
    for (const s of list.slice(0, 200)) {
      const on = ORD.picks.has(s.id);
      ul.append(el("li", { class: on ? "on" : "", onclick: () => { if (ORD.picks.has(s.id)) ORD.picks.delete(s.id); else ORD.picks.add(s.id); renderPick(); } },
        el("span", { class: "pk" }, on ? icon("check") : null), el("span", { class: "grow" }, el("b", null, s.full_name), el("small", null, [s.group_name, s.student_no].filter(Boolean).join(" · ")))));
    }
    $("#ord-pick-count").textContent = ORD.picks.size ? `${ORD.picks.size} selected` : "";
  }
  $("#b-order").addEventListener("click", async () => {
    const tutor_id = +$("#ord-tutor").value, target = +$("#ord-target").value;
    if (!tutor_id) return toast("Pick a tutor");
    if (!(target > 0)) return toast("Enter how many students");
    try {
      await api("POST", "/api/admin/assignments", { tutor_id, target, deadline: $("#ord-deadline").value, note: $("#ord-note").value, student_ids: [...ORD.picks] });
      toast("Order created"); ORD.picks.clear(); $("#ord-note").value = ""; show($("#ord-pick"), false); loadOrders();
    } catch (e) { toast(e.message); }
  });

  $("#b-logout").addEventListener("click", async () => {
    try { await api("POST", "/api/logout"); } catch (_) {}
    location.href = "/";
  });

  // ------------------------------------------------------------ map helpers
  function newMap(id, zoom, opts) {
    const m = L.map(id, Object.assign({ zoomControl: false, attributionControl: true }, opts || {})).setView(CENTRE, zoom || 14);
    m.attributionControl.setPrefix(false);
    if (HAS_MAP && window.protomapsL) {
      const forced = document.documentElement.getAttribute("data-theme");
      const dark = forced ? forced === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
      protomapsL.leafletLayer({ url: "/map.pmtiles", flavor: dark ? "dark" : "light", lang: "en",
        attribution: "© OpenStreetMap contributors" }).addTo(m);
    } else m.getContainer().classList.add("blank");
    return m;
  }
  // A student's pin is a small profile card: initials in their faculty colour, a ring that is
  // green once visited and orange before, their name and faculty. Zoomed out, only the avatar shows.
  const SVG = "http://www.w3.org/2000/svg";
  const svgEl = (t, a) => { const e = document.createElementNS(SVG, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
  // Student pins are name cards (built as DOM nodes, so colours ride on .style rather than inline
  // style attributes, which the Content-Security-Policy forbids).
  function pinIcon(st, sel, mini) {
    const fc = facColor(st.faculty), name = cleanName(st.full_name);
    const sub = [st.faculty, st.group_name].filter(Boolean).join(" · ") || "Faculty not set";
    const av = el("span", { class: "sp-av" }, initials(name), el("span", { class: "sp-cap" }, icon("graduation-cap")));
    av.style.background = fc;
    const small = el("small", null, facDot(st.faculty), sub); small.style.color = fc;
    const card = el("div", { class: `sp${st.last_visit ? " done" : ""}${sel ? " sel" : ""}${mini && !sel ? " mini" : ""}`, title: `${name} · ${sub}` },
      av, el("span", { class: "sp-tx" }, el("b", null, name), small));
    return L.divIcon({ className: "", iconSize: [0, 0], iconAnchor: [0, 0], html: card });
  }

  // ------------------------------------------------------------ nearby view
  const N = { map: null, me: null, acc: null, ring: null, markers: {}, layer: null, pos: null, lastFetch: null,
              radius: 1000, watch: null, pick: false, busy: false, current: null, list: [], filter: "all", q: "" };

  function initNearby() {
    show($("#v-map")); if (IN_APP) browserNotice("#map-notice");
    show($("#nomap"), !HAS_MAP);
    if (!N.map) {
      N.map = newMap("map", 14);
      L.control.zoom({ position: "topright" }).addTo(N.map);
      N.layer = L.layerGroup().addTo(N.map);
      N.map.on("click", (e) => { if (N.pick) setPos(e.latlng.lat, e.latlng.lng, 0, true); });
      N.map.on("zoomend moveend", () => layoutPins());
      const userMoved = () => { N.userMoved = true; };
      N.map.on("dragstart", userMoved);
      N.map.getContainer().addEventListener("wheel", userMoved, { passive: true });
      N.map.getContainer().addEventListener("touchstart", (e) => { if (e.touches.length > 1) userMoved(); }, { passive: true });
      N.map.getContainer().addEventListener("dblclick", userMoved);
      $$(".leaflet-control-zoom a").forEach((a) => a.addEventListener("click", userMoved));
    }
    setTimeout(() => N.map.invalidateSize(), 50);
    show($("#b-locate"), !DESKTOP);
    document.body.classList.toggle("desktop", DESKTOP);
    if (!N.pick && N.watch === null && !N.started && !N.showAll) { if (DESKTOP) locHelp("ask"); else firstLocate(); }
  }

  function setStatus(text, live) { $("#status").textContent = text; $("#loc-dot").classList.toggle("live", !!live); }

  // Show every student on the map without sharing your location. If you have shared it, distances
  // and directions are filled in too.
  async function showAllStudents() {
    try {
      locHelp(null);
      const r = await api("GET", "/api/all-students");
      N.showAll = true; N.started = true; N.userMoved = true;
      facReg(r.students.map((s) => s.faculty));
      N.list = r.students.map((s) => {
        if (N.pos && !N.pos.approx) { const [d, b] = distBearing(N.pos.lat, N.pos.lon, s.lat, s.lon); s.distance = Math.round(d); s.bearing = Math.round(b); }
        return s;
      });
      N.list.sort((a, b) => N.pos ? (a.distance - b.distance) : ((a.group_name || "").localeCompare(b.group_name || "") || a.full_name.localeCompare(b.full_name)));
      drawMarkers(); renderList(); drawLegend();
      const pts = N.list.filter((s) => s.lat !== null).map((s) => [s.lat, s.lon]);
      if (pts.length) N.map.fitBounds(pts, { padding: [60, 60], maxZoom: 15 });
      $("#p-title").textContent = "All students"; $("#panel").classList.add("allmode");
      setStatus(`${N.list.length} students`);
    } catch (e) { toast(e.message); }
  }

  // Finding the phone's position. Two steps, because high-accuracy GPS can take a long time
  // indoors (or never answer on a laptop): first a quick approximate fix from Wi-Fi/cell towers,
  // then a sharper GPS fix that keeps updating as the person walks.
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua), isAndroid = /Android/.test(ua);
  function locHelp(kind) {
    const box = $("#lochelp");
    if (!kind) { show(box, false); box.classList.remove("ask"); return; }
    if (kind === "ask") {
      box.classList.add("ask");
      const allBtn = el("button", { class: "btn block", type: "button", onclick: () => showAllStudents() }, icon("users"), "Show all students on the map");
      if (DESKTOP) {
        box.replaceChildren(el("b", null, "See the students"),
          el("p", null, "On a computer, show every student at once, or share your phone's location to see who's around you. Nothing about you is saved."),
          Object.assign(allBtn, { className: "btn primary block" }),
          el("button", { class: "btn block", type: "button", onclick: () => startPhoneShare() }, icon("smartphone"), "Use my phone's location"));
      } else {
        box.replaceChildren(el("b", null, "Find where you are"),
          el("p", null, "Tap the button and allow location when your phone asks. It's only used to list the students around you and is never saved."),
          el("button", { class: "btn primary block", type: "button", onclick: () => { locHelp(null); stopWatch(); startWatch(); } }, icon("locate-fixed"), "Find me"),
          allBtn,
          el("button", { class: "btn block", type: "button", onclick: () => startPhoneShare() }, icon("smartphone"), "Use my phone's location instead"));
      }
      show(box); return;
    }
    box.classList.remove("ask");
    const steps = kind === "denied"
      ? (isIOS ? ["Open Settings → Privacy & Security → Location Services and turn it on.",
                  "In the same list, tap Safari Websites (or Chrome) → While Using the App.",
                  "Come back here and press Try again."]
        : isAndroid ? ["Tap the icon left of the web address → Permissions (or Site settings) → Location → Allow.",
                       "Make sure Location is on in the phone's quick settings.",
                       "Press Try again."]
        : ["Click the icon left of the web address → Site settings → Location → Allow.",
           "Then press Try again. On a laptop, choosing a point on the map often works better."])
      : ["Turn on Location (GPS) in your phone's quick settings.",
         "Step outside or near a window: GPS is weak deep inside buildings.",
         "Press Try again, or choose a point on the map instead."];
    box.replaceChildren(
      el("b", null, kind === "denied" ? "Location is blocked for this site" : kind === "insecure" ? "Location needs a secure (https) address" : "Your phone hasn't found its position yet"),
      kind === "insecure" ? null : el("ol", null, steps.map((t) => el("li", null, t))),
      el("div", { class: "row" },
        el("button", { class: "btn sm primary", type: "button", onclick: () => { locHelp(null); stopWatch(); startWatch(); } }, icon("locate-fixed"), "Try again"),
        el("button", { class: "btn sm", type: "button", onclick: () => startPhoneShare() }, icon("smartphone"), "Use my phone"),
        el("button", { class: "btn sm", type: "button", onclick: () => $("#b-pick").click() }, icon("crosshair"), "Choose on map")),
      N.lastErr ? el("small", { class: "why" }, "Browser said: " + N.lastErr) : null);
    show(box);
  }
  // Like Google/Yandex Maps in a browser: show the right area at once from the internet connection,
  // then ask for the phone's exact position. If permission was already given, start straight away;
  // otherwise wait for a tap on "Find me", because many phones silently block location requests
  // that weren't started by a tap.
  async function approxFallback(reason) {
    if (N.pos && (!N.pos.approx || N.pos.manual)) return;
    let lat = CENTRE[0], lon = CENTRE[1], label = "the institute area";
    try {
      const r = await api("GET", "/api/approx-location");
      // Connection-based location is often wrong in Uzbekistan (many providers route through
      // Tashkent), so only trust it when it lands within 40 km of the institute.
      const dy = (r.lat - CENTRE[0]) * 111.3, dx = (r.lon - CENTRE[1]) * 111.3 * Math.cos(CENTRE[0] * Math.PI / 180);
      if (Math.hypot(dx, dy) <= 40) { lat = r.lat; lon = r.lon; label = r.city || "your area"; }
    } catch (_) { /* fall back to the institute */ }
    if (N.pos && !N.pos.approx) return;
    N.pos = null;
    setPos(lat, lon, 3000, false, true);
    setStatus(`Showing ${label}${reason ? " · " + reason : ""}`);
  }
  async function firstLocate() {
    N.started = true;
    let state = "prompt";
    try { if (navigator.permissions && navigator.permissions.query) state = (await navigator.permissions.query({ name: "geolocation" })).state; } catch (_) {}
    if (state === "granted") { startWatch(); return; }
    approxFallback(state === "denied" ? "location is blocked" : "tap Find me for your exact spot");
    if (state === "denied") { setStatus("Location is blocked."); locHelp("denied"); }
    else locHelp("ask");
  }
  function startWatch() {
    if (!window.isSecureContext) { setStatus("Location needs https."); locHelp("insecure"); return; }
    if (!("geolocation" in navigator)) { setStatus("This browser can't share location."); locHelp("unavailable"); return; }
    setStatus("Finding your location…");
    let gotFix = false;
    const ok = (p, precise) => {
      gotFix = true; locHelp(null);
      if (!precise && N.pos && !N.pos.manual && N.pos.acc && N.pos.acc <= p.coords.accuracy) return; // keep the better fix
      setPos(p.coords.latitude, p.coords.longitude, p.coords.accuracy, false);
    };
    const fail = (err) => {
      N.lastErr = `${err.code === 1 ? "permission denied" : err.code === 2 ? "position unavailable" : "timed out"}${err.message ? " (" + err.message + ")" : ""}`;
      if (err.code === 1) { setStatus("Location is blocked."); locHelp("denied"); stopWatch(); approxFallback("location is blocked"); return; }
      if (!gotFix) { setStatus("Still searching for your position…"); if (err.code === 2 || N.triedCoarse) { locHelp("unavailable"); approxFallback("still waiting for GPS"); } }
    };
    // 1. quick approximate position
    navigator.geolocation.getCurrentPosition((p) => ok(p, false), (e) => { N.triedCoarse = true; fail(e); },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
    // 2. precise, continuous position
    N.watch = navigator.geolocation.watchPosition((p) => ok(p, true), fail,
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 5000 });
    // If nothing at all arrives within 25 s, say so instead of waiting forever.
    clearTimeout(N.locTimer);
    N.locTimer = setTimeout(() => { if (!gotFix && !N.pick) { locHelp("unavailable"); approxFallback("still waiting for GPS"); } }, 20000);
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: "geolocation" }).then((st) => {
        if (st.state === "denied") { setStatus("Location is blocked."); locHelp("denied"); }
        st.onchange = () => { if (st.state === "granted" && !gotFix) { stopWatch(); startWatch(); } };
      }).catch(() => {});
    }
  }
  function stopWatch() { if (N.watch !== null) navigator.geolocation.clearWatch(N.watch); N.watch = null; clearTimeout(N.locTimer); }

  $("#b-locate").addEventListener("click", () => {
    if (PH.token && N.pos && N.pos.source === "phone") { N.map.setView([N.pos.lat, N.pos.lon], Math.max(N.map.getZoom(), 15)); return; }
    stopPhoneShare(); N.started = true; N.pick = false; $("#b-locate").classList.add("on"); $("#b-pick").classList.remove("on"); show($("#pickhint"), false);
    stopWatch(); startWatch();
    if (N.pos && !N.pos.manual && !N.pos.approx) N.map.setView([N.pos.lat, N.pos.lon], Math.max(N.map.getZoom(), 15));
  });
  $("#b-all").addEventListener("click", () => showAllStudents());
  $("#b-pick").addEventListener("click", () => {
    stopPhoneShare(); N.pick = true; $("#b-pick").classList.add("on"); $("#b-locate").classList.remove("on");
    stopWatch(); locHelp(null); show($("#pickhint")); setStatus("Choose a point on the map");
    $("#v-map").classList.remove("full");
  });
  $$(".radius button").forEach((c) => c.addEventListener("click", () => {
    $$(".radius button").forEach((x) => x.classList.toggle("on", x === c));
    N.radius = +c.dataset.r;
    if (N.pos) { drawMe(); fetchNearby(true); }
  }));
  $$(".filters .tag").forEach((t) => t.addEventListener("click", () => {
    $$(".filters .tag").forEach((x) => x.classList.toggle("on", x === t));
    N.filter = t.dataset.f; renderList();
  }));
  $("#flt").addEventListener("input", (e) => { N.q = e.target.value.trim().toLowerCase(); renderList(); });
  $("#handle").addEventListener("click", () => $("#v-map").classList.toggle("full"));

  function setPos(lat, lon, acc, manual, approx) {
    if (N.showAll) { N.showAll = false; $("#panel").classList.remove("allmode"); $("#p-title").textContent = "Around you"; }
    const first = !N.pos || manual !== N.pos.manual || (N.pos.approx && !approx);
    N.pos = { lat, lon, acc, manual, approx: !!approx };
    drawMe();
    if (manual) { show($("#pickhint"), false); }
    // Centre the map only once, on the first real position, and never after the person has moved
    // the map themselves. The round location button re-centres on request.
    if (!manual && !N.userMoved && (!N.centered || (N.centered === "approx" && !approx))) {
      N.map.setView([lat, lon], approx ? 14 : Math.max(N.map.getZoom(), 15), { animate: false });
      N.centered = approx ? "approx" : "real";
    }
    fetchNearby(!!manual);
  }

  // The staff member's own marker: a person figure with a white ring, and a cone that shows which
  // way the phone is facing (from the compass).
  function meIcon() {
    const wrap = el("div", { class: "me-fig" });
    const cone = el("div", { class: "me-cone" });
    const badge = el("div", { class: "me-badge" });
    const svg = svgEl("svg", { viewBox: "0 0 24 24", width: "20", height: "20", "aria-hidden": "true" });
    svg.append(svgEl("circle", { cx: "12", cy: "8.2", r: "4", fill: "#ffffff" }));
    svg.append(svgEl("path", { d: "M3.8 20.5c0-4.5 3.7-7.3 8.2-7.3s8.2 2.8 8.2 7.3Z", fill: "#ffffff" }));
    badge.append(svg); wrap.append(cone, badge);
    return L.divIcon({ className: "", html: wrap, iconSize: [48, 48], iconAnchor: [24, 24] });
  }
  function drawMeHeading() {
    const el2 = N.me && N.me.getElement && N.me.getElement();
    const cone = el2 && el2.querySelector(".me-cone");
    if (!cone) return;
    if (N.heading != null) { cone.style.transform = `rotate(${N.heading}deg)`; cone.style.opacity = "1"; }
    else cone.style.opacity = "0";
  }
  function drawMe() {
    const ll = [N.pos.lat, N.pos.lon];
    if (!N.me) {
      N.me = L.marker(ll, { icon: meIcon(), interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(N.map);
      N.acc = L.circle(ll, { radius: 1, stroke: false, fillColor: "#1f5c46", fillOpacity: 0.1, interactive: false }).addTo(N.map);
      N.ring = L.circle(ll, { radius: N.radius, color: "#1f5c46", weight: 1.5, opacity: .7, dashArray: "6 6", fillColor: "#1f5c46", fillOpacity: .04, interactive: false }).addTo(N.map);
    }
    N.me.setLatLng(ll); N.acc.setLatLng(ll).setRadius(N.pos.approx ? 1 : (N.pos.acc || 1)); N.ring.setLatLng(ll).setRadius(N.radius);
    N.me.setOpacity(N.pos.approx ? 0 : 1);   // a rough city-level position gets no "you are here" dot
  }

  // A dotted line on the map from where you are to the open student's home, redrawn as you move.
  // It stays on the self-hosted map; no address ever leaves the site.
  function drawRoute() {
    const s = N.current, ok = s && N.pos && !N.pos.approx && s.lat !== null && s.lat !== undefined;
    if (!ok) { if (N.route) { N.route.remove(); N.route = null; } return; }
    const pts = [[N.pos.lat, N.pos.lon], [s.lat, s.lon]];
    if (!N.route) N.route = L.polyline(pts, { className: "routeline", color: "#1f5c46", weight: 4, opacity: .95, dashArray: "1 11", lineCap: "round", interactive: false }).addTo(N.map);
    else N.route.setLatLngs(pts);
    if (N.route.bringToFront) N.route.bringToFront();
  }

  // Precise, real-world directing: a compass heading (where the phone points) turns the card's
  // arrow so it aims at the student's home as you turn. Without a compass it falls back to the
  // geographic bearing, which already matches the north-up map.
  function onOrient(e) {
    let h = e.webkitCompassHeading != null ? e.webkitCompassHeading
      : (e.absolute && e.alpha != null ? 360 - e.alpha : null);
    if (h != null && isFinite(h)) { N.heading = h; updateArrow(); }
  }
  function startCompass() {
    if (N.compass) return;
    const add = () => { N.compass = true; window.addEventListener("deviceorientationabsolute", onOrient, true); window.addEventListener("deviceorientation", onOrient, true); };
    const D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === "function") D.requestPermission().then((r) => { if (r === "granted") add(); }).catch(() => {});
    else add();
  }
  function updateArrow() {
    if (N.dirBearing == null) return;
    const rot = N.heading != null ? (N.dirBearing - N.heading) : N.dirBearing;
    const a = $("#d-arrow"); if (a) a.style.transform = `rotate(${rot}deg)`;
    const c = $("#d-direction"); if (c) c.classList.toggle("live", N.heading != null);
    drawMeHeading();
  }

  function moved(a, b) {
    const dy = (a.lat - b.lat) * 111320, dx = (a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180);
    return Math.hypot(dx, dy);
  }

  async function fetchNearby(force) {
    if (N.busy) return;
    if (!force && N.lastFetch && moved(N.pos, N.lastFetch) < 30) {
      setStatus(N.pos.manual ? "Around the chosen point" : N.pos.acc > 150 ? `Approximate · within ${fmtDist(N.pos.acc)} (sharpening…)` : `Live · accurate to ${Math.round(N.pos.acc)} m`, !N.pos.manual); return;
    }
    N.busy = true;
    try {
      const p = N.pos;
      const r = await api("GET", `/api/nearby?lat=${p.lat.toFixed(6)}&lon=${p.lon.toFixed(6)}&r=${N.radius}`);
      N.lastFetch = { lat: p.lat, lon: p.lon };
      facReg(r.students.map((s) => s.faculty));
      N.list = r.students;
      if (p.approx) { N.lastFetch = { lat: p.lat, lon: p.lon }; N.list = r.students; drawMarkers(); renderList(); return; }
      setStatus(p.manual ? "Around the chosen point" : p.acc > 150 ? `Approximate · within ${fmtDist(p.acc)} (sharpening…)` : `Live · accurate to ${Math.round(p.acc)} m`, !p.manual);
      drawMarkers(); renderList();
      if (N.current) { const s = N.list.find((x) => x.id === N.current.id); if (s) { N.current = s; fillDirection(s); } }
    } catch (e) { setStatus(e.message); }
    finally { N.busy = false; }
  }

  const miniZoom = () => N.map.getZoom() < 15;
  // Decide which students get a full name card and which show as a round avatar only, so cards
  // never pile up: nearest students (and the selected one) get cards first; any card that would
  // overlap one already placed becomes an avatar. Zooming in spreads them out and reveals more.
  function layoutPins() {
    const zoomedOut = miniZoom(), placed = [];
    const hit = (r) => placed.some((q) => r.x1 < q.x2 && r.x2 > q.x1 && r.y1 < q.y2 && r.y2 > q.y1);
    const order = [...N.list].sort((a, b) => ((N.current && b.id === N.current.id) - (N.current && a.id === N.current.id)) || a.distance - b.distance);
    for (const st of order) {
      const pt = N.map.latLngToContainerPoint([st.lat, st.lon]);
      const sel = N.current && N.current.id === st.id;
      const text = Math.max(cleanName(st.full_name).length * 7, ([st.faculty, st.group_name].filter(Boolean).join(" · ") || "Faculty not set").length * 6);
      const w = 56 + Math.min(170, text), card = { x1: pt.x - w / 2, x2: pt.x + w / 2, y1: pt.y - 56, y2: pt.y - 6 };
      let mini = zoomedOut && !sel;
      if (!mini && !sel && hit(card)) mini = true;
      placed.push(mini ? { x1: pt.x - 17, x2: pt.x + 17, y1: pt.y - 46, y2: pt.y - 8 } : card);
      if (st._mini !== mini || st._sel !== sel) {
        st._mini = mini; st._sel = sel;
        const m = N.markers[st.id];
        if (m) { m.setIcon(pinIcon(st, sel, mini)); m.setZIndexOffset(sel ? 1000 : mini ? 0 : 100); }
      }
    }
    drawRoute();
  }
  function drawMarkers() {
    N.layer.clearLayers(); N.markers = {};
    for (const s of N.list) {
      const sel = N.current && N.current.id === s.id;
      s._mini = undefined;
      const m = L.marker([s.lat, s.lon], { icon: pinIcon(s, sel, true), zIndexOffset: sel ? 1000 : 0, keyboard: false }).addTo(N.layer);
      m.on("click", () => openStudent(s));
      N.markers[s.id] = m;
    }
    const todo = N.list.filter((s) => !s.last_visit).length;
    $("#st-in").textContent = N.list.length; $("#st-todo").textContent = todo; $("#st-done").textContent = N.list.length - todo;
    layoutPins(); drawLegend();
  }
  function refreshPin(s) { if (s && N.markers[s.id]) layoutPins(); }
  function drawLegend() {
    const box = $("#legend"), counts = {};
    for (const s of N.list) counts[s.faculty || ""] = (counts[s.faculty || ""] || 0) + 1;
    const facs = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    if (!facs.length) { show(box, false); return; }
    const ring = (c) => { const r = el("span", { class: "ring" }); r.style.borderColor = c; return r; };
    box.replaceChildren(el("h4", null, icon("school"), "Faculties nearby"),
      ...facs.map((f) => el("div", null, facDot(f), f ? el("span", { class: "notranslate" }, f) : "Not set", ` · ${counts[f]}`)),
      el("div", { class: "st" }, el("span", { class: "row" }, ring("var(--todo)"), "To visit"), el("span", { class: "row" }, ring("var(--done)"), "Visited")));
    show(box);
  }

  function renderList() {
    const ul = $("#list"); ul.replaceChildren();
    const rows = N.list.filter((s) =>
      (N.filter === "all" || (N.filter === "done") === !!s.last_visit) &&
      (!N.q || [s.full_name, s.group_name, s.address, s.student_no].join(" ").toLowerCase().includes(N.q)));
    if (!rows.length) {
      ul.append(el("li", { class: "empty" }, icon("map-pin"),
        N.list.length ? "No one matches that filter." : (N.pos ? `No students within ${fmtDist(N.radius)}. Try a wider radius.` : "Waiting for a position…")));
      return;
    }
    rows.forEach((s, i) => {
      const hasDist = s.distance !== null && s.distance !== undefined;
      let distCell;
      if (hasDist) {
        const arrow = icon("navigation-2"); arrow.style.transform = `rotate(${s.bearing}deg)`;
        distCell = el("div", { class: "dist" }, el("b", null, fmtDist(s.distance)), el("span", { class: "dir" }, arrow, dirName(s.bearing)));
      } else {
        distCell = el("div", { class: "dist" }, el("span", { class: "chev" }, icon("chevron-right")));
      }
      const li = el("li", { tabindex: "0", class: N.current && N.current.id === s.id ? "sel" : "",
          onclick: () => openStudent(s), onkeydown: (e) => { if (e.key === "Enter") openStudent(s); },
          onmouseenter: () => { const m = N.markers[s.id]; if (m) m.setZIndexOffset(900); }, onmouseleave: () => { const m = N.markers[s.id]; if (m) m.setZIndexOffset(s._mini ? 0 : 100); } },
        avatar(cleanName(s.full_name), s.last_visit ? "done" : "todo", facColor(s.faculty)),
        el("div", { class: "who" },
          el("div", { class: "name" }, cleanName(s.full_name)),
          el("div", { class: "fac" }, facDot(s.faculty), [s.faculty || "Faculty not set", s.group_name].filter(Boolean).join(" · ")),
          el("div", { class: "sub" }, s.last_visit ? `Visited ${relTime(s.last_visit)}` : s.address || "")),
        distCell);
      li.style.animationDelay = Math.min(i, 12) * 25 + "ms";
      ul.append(li);
    });
  }

  // Zoom the map to show you and the student, draw the line between, and turn on the compass.
  function showTheWay(s) {
    startCompass();
    if (N.pos && !N.pos.approx) {
      N.userMoved = true;
      N.map.fitBounds([[N.pos.lat, N.pos.lon], [s.lat, s.lon]], { padding: [70, 70], maxZoom: 17, animate: true });
      drawRoute();
      if (mobile()) $("#v-map").classList.add("full");
    } else {
      N.map.setView([s.lat, s.lon], 16, { animate: true });
      toast("Turn on your location (or use your phone) to get directions");
      if (!DESKTOP) { locHelp(null); stopWatch(); startWatch(); }
    }
  }
  function fillDirection(s) {
    const hasDist = N.pos && !N.pos.approx && s.distance !== null && s.distance !== undefined;
    $("#d-direction").classList.toggle("nodist", !hasDist);
    if (!hasDist) {
      N.dirBearing = null;
      $("#d-dist").textContent = "—";
      $("#d-dir").textContent = "Share your location to get directions";
      drawRoute();
      return;
    }
    N.dirBearing = s.bearing;
    const mins = Math.max(1, Math.round(s.distance / 75));   // ~75 m per minute on foot
    $("#d-dist").textContent = fmtDist(s.distance);
    $("#d-dir").textContent = `${dirName(s.bearing)} · ${mins} min walk`;
    updateArrow();
    drawRoute();
  }

  async function openStudent(s) {
    N.current = s; layoutPins();
    try {
      const d = await api("GET", `/api/students/${s.id}`);
      const done = d.visits.length > 0;
      $("#d-avatar").replaceWith(Object.assign(avatar(cleanName(d.full_name), "xl " + (done ? "done" : "todo"), facColor(d.faculty)), { id: "d-avatar" }));
      $("#d-name").textContent = cleanName(d.full_name);
      const fac = $("#d-fac"); fac.style.color = facColor(d.faculty);
      fac.replaceChildren(icon("graduation-cap"), d.faculty || "Faculty not set");
      $("#d-group").textContent = d.group_name || "No group"; $("#d-no").textContent = d.student_no;
      const st = $("#d-status"); st.className = "status-pill " + (done ? "done" : "todo"); st.textContent = done ? "Visited" : "Not visited";
      fillDirection(s);
      $("#d-go").onclick = () => showTheWay(d);
      $("#d-address").textContent = d.address || "—";
      $("#d-phone").textContent = d.phone || "—";
      $("#d-notes").textContent = d.notes || "—";
      const call = $("#d-call");
      if (d.phone) call.href = "tel:" + d.phone.replace(/[^+\d]/g, ""); else call.removeAttribute("href");
      $("#d-copy").onclick = async () => {
        try { await navigator.clipboard.writeText(d.address); toast("Address copied"); } catch (_) { toast("Couldn't copy on this device"); }
      };
      const ol = $("#d-visits"); ol.replaceChildren();
      if (!d.visits.length) ol.append(el("li", { class: "none" }, el("small", null, "Nobody has visited yet")));
      for (const v of d.visits) ol.append(el("li", null, el("b", null, v.full_name || v.username), el("small", null, fmtTime(v.at)), v.note ? el("p", null, v.note) : null));
      show($("#p-list"), false); show($("#p-detail"));
      $("#p-detail").scrollTop = 0;
      if (mobile()) $("#v-map").classList.add("full");
      else if (!N.map.getBounds().pad(-0.1).contains([s.lat, s.lon])) N.map.panTo([s.lat, s.lon], { animate: true }); // only if off-screen
    } catch (e) { toast(e.message); }
  }
  $("#d-arrow").addEventListener("click", () => { startCompass(); if (!N.compass) toast("Compass isn't available on this device"); });
  $("#b-close").addEventListener("click", () => {
    N.current = null; layoutPins(); show($("#p-detail"), false); show($("#p-list")); renderList();
  });
  $("#f-visit").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!N.current) return;
    try {
      await api("POST", `/api/students/${N.current.id}/visit`, { note: ev.target.note.value });
      ev.target.reset(); toast("Visit saved");
      N.current.last_visit = Date.now() / 1000;
      await openStudent(N.current); fetchNearby(true);
    } catch (e) { toast(e.message); }
  });

  // ------------------------------------------------------------ location from your phone
  // For computers (no GPS) or browsers that can't locate: show a QR code, open it on the phone,
  // and the phone's GPS position appears here, updating as you move.
  const PH = { token: null, timer: null, last: 0 };
  async function startPhoneShare() {
    stopPhoneShare(true); stopWatch(); locHelp(null);
    const box = $("#phonebox");
    try {
      const r = await api("POST", "/api/share-start", {});
      PH.token = r.token;
      if (!window.qrcode) await loadScript("/static/vendor/qrcode-generator.js");
      const q = window.qrcode(0, "M"); q.addData(r.link); q.make();
      r.qr = q.createDataURL(5, 2);
      const linkInput = el("input", { value: r.link, readonly: "readonly", class: "linkbox" });
      box.replaceChildren(el("b", null, "Use your phone's location"),
        el("div", { class: "qrrow" }, el("img", { src: r.qr, alt: "QR code to open on your phone" }),
          el("ol", null, el("li", null, "Scan this with your phone's camera."), el("li", null, "Press Start sending my location and allow location."), el("li", null, "Your position appears here and follows you."))),
        el("p", { class: "fine" }, "No camera? Send yourself this link:"), linkInput,
        el("p", { class: "live", id: "ph-status" }, el("span", { class: "pulse" }), "Waiting for your phone…"),
        el("div", { class: "row" }, el("button", { class: "btn sm", type: "button", onclick: () => stopPhoneShare() }, icon("x"), "Stop")));
      show(box); if (mobile()) $("#v-map").classList.add("full");
      PH.timer = setInterval(pollPhone, 3000);
    } catch (e) { toast(e.message); }
  }
  async function pollPhone() {
    if (!PH.token) return;
    try {
      const r = await api("GET", `/api/share-poll/${PH.token}`);
      if (r.expired) { stopPhoneShare(); toast("Phone sharing ended"); return; }
      if (r.pos && r.pos.at !== PH.last) {
        PH.last = r.pos.at;
        const st = $("#ph-status");
        if (st) st.replaceChildren(el("span", { class: "pulse live" }), `Live from your phone · accurate to ${Math.round(r.pos.acc || 0)} m`);
        N.pick = false; N.pos = N.pos && N.pos.source === "phone" ? N.pos : null;
        setPos(r.pos.lat, r.pos.lon, r.pos.acc || 20, false);
        N.pos.source = "phone";
        setStatus(`Live from your phone · accurate to ${Math.round(r.pos.acc || 0)} m`, true);
      }
    } catch (_) {}
  }
  function stopPhoneShare(silent) {
    if (PH.timer) clearInterval(PH.timer);
    if (PH.token && !silent) api("POST", `/api/share-stop/${PH.token}`, {}).catch(() => {});
    PH.token = null; PH.timer = null; PH.last = 0;
    show($("#phonebox"), false);
  }
  $("#b-phone").addEventListener("click", () => startPhoneShare());

  // The phone's side: a page opened from the QR code. No sign-in; the code itself allows only
  // sending this person's position, for 2 hours.
  const SH = { token: null, watch: null, lastSent: 0, pending: null };
  async function showShare(token) {
    SH.token = token;
    showAuth("#f-share");
    try {
      const r = await api("GET", `/api/share/${encodeURIComponent(token)}`);
      $("#share-sub").textContent = `Your position will appear on ${r.name ? r.name + "'s" : "your"} computer, on the student map.`;
    } catch (e) {
      $("#share-sub").textContent = e.message; show($("#b-share"), false);
    }
  }
  function sendShare(p) {
    SH.pending = p;
    const nowMs = Date.now();
    if (nowMs - SH.lastSent < 3000) return;
    SH.lastSent = nowMs;
    const q = SH.pending; SH.pending = null;
    api("POST", `/api/share/${encodeURIComponent(SH.token)}`, { lat: q.coords.latitude, lon: q.coords.longitude, acc: q.coords.accuracy })
      .then(() => {
        const st = $("#share-state");
        st.replaceChildren(el("b", null, "Sending"), `Accurate to ${Math.round(q.coords.accuracy)} m · updated ${new Date().toLocaleTimeString(LOCALE)}`);
        show(st);
      })
      .catch((e) => { $("#e-share").textContent = e.message; if (/expired/.test(e.message)) stopShare(); });
  }
  function stopShare() {
    if (SH.watch !== null) navigator.geolocation.clearWatch(SH.watch);
    SH.watch = null; show($("#b-share")); show($("#b-share-stop"), false);
    const st = $("#share-state"); st.replaceChildren(el("b", null, "Stopped"), "Your computer no longer gets your position."); show(st);
  }
  $("#b-share").addEventListener("click", () => {
    $("#e-share").textContent = "";
    if (!("geolocation" in navigator)) { $("#e-share").textContent = "This browser can't share location. Open the link in Chrome or Safari."; return; }
    show($("#b-share"), false); show($("#b-share-stop"));
    const st = $("#share-state"); st.replaceChildren(el("b", null, "Finding you…"), "Allow location if your phone asks."); show(st);
    navigator.geolocation.getCurrentPosition(sendShare, () => {}, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
    SH.watch = navigator.geolocation.watchPosition(sendShare, (err) => {
      if (err.code === 1) {
        $("#e-share").textContent = IOS ? "Location is blocked. Settings → Privacy & Security → Location Services → Safari Websites → While Using, then try again."
          : "Location is blocked. Tap the icon left of the address → Permissions → Location → Allow, then try again.";
        stopShare();
      }
    }, { enableHighAccuracy: true, timeout: 30000, maximumAge: 3000 });
    if (!SH.flush) SH.flush = setInterval(() => { if (SH.pending && SH.watch !== null) sendShare(SH.pending); }, 3500);
  });
  $("#b-share-stop").addEventListener("click", stopShare);

  // ------------------------------------------------------------ to check (tutors)
  const R = { map: null, layer: null, markers: {}, sel: null };
  async function initReview() {
    show($("#v-review"));
    if (!R.map) {
      R.map = newMap("rv-map", 13, { zoomControl: true });
      R.layer = L.layerGroup().addTo(R.map);
    }
    setTimeout(() => R.map.invalidateSize(), 60);
    renderTgLink();
    loadReview();
  }
  function renderTgLink() {
    const box = $("#rv-tg");
    if (!ME.bot || ME.tg_linked) { show(box, false); return; }
    box.replaceChildren(el("b", null, "Get new registrations in Telegram"),
      el("p", { class: "muted" }, "Connect your Telegram to the bot and each new registration from your groups arrives there with Approve and Return buttons."),
      el("button", { class: "btn primary", type: "button", onclick: async () => {
        try {
          const r = await api("POST", "/api/me/telegram-code", {});
          const deep = r.bot ? `https://t.me/${r.bot}?start=tutor_${r.code}` : null;
          box.replaceChildren(el("b", null, "Connect your Telegram"),
            deep ? el("p", null, "Open this link on the phone where you use Telegram and press Start:") : null,
            deep ? el("p", null, el("a", { class: "btn primary", href: deep, target: "_blank", rel: "noopener" }, icon("send"), "Open the bot")) : null,
            el("p", { class: "muted" }, "Or send this message to the bot:"),
            el("p", { class: "code" }, `/tutor ${r.code}`),
            el("p", { class: "fine" }, "The code works for 10 minutes. Refresh this page afterwards."));
        } catch (e) { toast(e.message); } } }, icon("send"), "Connect my Telegram"));
    show(box);
  }
  async function loadReview() {
    try {
      const [r, er] = await Promise.all([api("GET", "/api/review"), api("GET", "/api/edits").catch(() => ({ pending: [] }))]);
      $("#rv-sub").textContent = r.all_groups ? "As an admin you can check every group. Only approved students appear on the map."
        : r.groups.length ? `Your groups: ${r.groups.join(", ")}. Only approved students appear on the map.` : "You aren't the tutor of any group yet. An admin can add your groups under Staff accounts.";
      renderEdits(er.pending || []);
      const ul = $("#rv-list"); ul.replaceChildren(); R.layer.clearLayers(); R.markers = {};
      setReviewBadge(r.pending.length + (er.pending || []).length);
      if (!r.pending.length) ul.append(el("li", { class: "rv-empty" }, icon("circle-check"), el("p", null, "Nothing waiting. New Telegram registrations will appear here.")));
      for (const st of r.pending) {
        if (st.lat !== null && st.lat !== undefined) {
          const m = L.marker([st.lat, st.lon], { icon: pinIcon(st, false, false) }).addTo(R.layer);
          m.on("click", () => selectReview(st.id)); R.markers[st.id] = m;
        }
        const reason = el("input", { placeholder: "Reason sent to the student (optional)", maxlength: "300", class: "reason hidden" });
        const decide = async (approve) => {
          if (!approve && reason.classList.contains("hidden")) { show(reason); reason.focus(); return; }
          try { await api("POST", `/api/review/${st.id}`, { approve, reason: reason.value }); toast(approve ? "Approved" : "Returned to the student"); loadReview(); }
          catch (e) { toast(e.message); loadReview(); }
        };
        ul.append(el("li", { class: "rv-card", id: "rv-" + st.id, onclick: (e) => { if (!e.target.closest("button,input,a")) selectReview(st.id); } },
          el("div", { class: "top" }, avatar(cleanName(st.full_name), "", facColor(st.faculty)),
            el("div", { class: "grow" }, el("b", null, st.full_name), el("div", { class: "fac" }, facDot(st.faculty), [st.faculty, st.field, st.group_name].filter(Boolean).join(" · "))),
            el("small", { class: "muted" }, relTime(st.submitted_at || 0))),
          el("dl", null,
            el("dt", null, "Student ID"), el("dd", null, st.student_no),
            el("dt", null, "Phone"), el("dd", null, st.phone ? el("a", { href: "tel:" + st.phone }, st.phone) : "—"),
            el("dt", null, "Address"), el("dd", null, st.address || "—"),
            el("dt", null, "Location"), el("dd", null, st.lat === null || st.lat === undefined ? "—" : "Pin on the map")),
          reason,
          el("div", { class: "row" },
            el("button", { class: "btn primary sm", type: "button", onclick: () => decide(true) }, icon("check"), "Approve"),
            el("button", { class: "btn sm", type: "button", onclick: () => decide(false) }, icon("x"), "Return to student"))));
      }
      const pts = r.pending.filter((x) => x.lat !== null && x.lat !== undefined).map((x) => [x.lat, x.lon]);
      if (pts.length) R.map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 }); else R.map.setView(CENTRE, 13);
      const rec = $("#rv-recent"); rec.replaceChildren();
      if (!r.recent.length) rec.append(el("li", { class: "muted" }, "Nothing yet"));
      for (const x of r.recent) rec.append(el("li", null, el("span", { class: "dot " + (x.status === "approved" ? "ok" : "warn") }),
        el("span", null, el("b", null, x.full_name), ` · ${x.status === "approved" ? "approved" : "returned"} by ${x.reviewed_by}`, x.reject_reason ? ` · “${x.reject_reason}”` : ""),
        el("span", { class: "when" }, relTime(x.reviewed_at))));
    } catch (e) { toast(e.message); }
  }
  function selectReview(id) {
    $$(".rv-card").forEach((c) => c.classList.toggle("sel", c.id === "rv-" + id));
    const m = R.markers[id];
    if (m) { R.map.setView(m.getLatLng(), Math.max(R.map.getZoom(), 16)); }
    const card = $("#rv-" + id); if (card && mobile()) card.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function setReviewBadge(n) {
    const b = $("#n-review-count"); b.textContent = n; show(b, n > 0);
  }
  async function refreshReviewBadge() {
    try {
      const [r, er] = await Promise.all([api("GET", "/api/review"), api("GET", "/api/edits").catch(() => ({ pending: [] }))]);
      setReviewBadge((r.pending ? r.pending.length : 0) + (er.pending ? er.pending.length : 0));
    } catch (_) {}
  }
  function renderEdits(edits) {
    show($("#rv-edits-wrap"), edits.length > 0);
    const ul = $("#rv-edits"); ul.replaceChildren();
    for (const e of edits) {
      const reason = el("input", { placeholder: "Reason sent to the student (optional)", maxlength: "300", class: "reason hidden" });
      const decide = async (approve) => {
        if (!approve && reason.classList.contains("hidden")) { show(reason); reason.focus(); return; }
        try { await api("POST", `/api/edits/${e.id}`, { approve, reason: reason.value }); toast(approve ? "Approved" : "Returned to the student"); loadReview(); }
        catch (err) { toast(err.message); loadReview(); }
      };
      ul.append(el("li", { class: "rv-card edit" },
        el("div", { class: "top" }, el("span", { class: "edit-ico" }, icon("pencil")),
          el("div", { class: "grow" }, el("b", null, e.full_name), el("div", { class: "fac" }, `${e.student_no} · ${e.group_name || "—"}`)),
          el("small", { class: "muted" }, relTime(e.created_at || 0))),
        el("div", { class: "edit-change" }, el("span", { class: "efield" }, e.label),
          el("div", { class: "ab" }, el("span", { class: "was" }, e.old || "—"), icon("chevron-right"),
            el("span", { class: "now" }, e.field === "location" ? "pin on the map" : e.new))),
        reason,
        el("div", { class: "row" },
          el("button", { class: "btn primary sm", type: "button", onclick: () => decide(true) }, icon("check"), "Approve"),
          el("button", { class: "btn sm", type: "button", onclick: () => decide(false) }, icon("x"), "Return to student"))));
    }
  }

  // ------------------------------------------------------------ admin: faculties and campus
  const S = { map: null, layer: null, campuses: [] };
  async function loadSettings() {
    try {
      const r = await api("GET", "/api/admin/settings");
      facReg(r.faculties.map((f) => f.name));
      $("#set-fac").value = r.faculties.map((f) => f.fields.length ? `${f.name}: ${f.fields.join("; ")}` : f.name).join("\n");
      S.campuses = r.campuses.map((c) => ({ ...c }));
      if (!S.map) {
        S.map = newMap("set-map", 15, { zoomControl: true });
        S.layer = L.layerGroup().addTo(S.map);
        S.map.on("click", (e) => { S.campuses.push({ name: "Campus " + (S.campuses.length + 1), lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6), r: 300 }); drawCampuses(); });
      }
      setTimeout(() => { S.map.invalidateSize(); drawCampuses(true); }, 60);
    } catch (e) { toast(e.message); }
  }
  function drawCampuses(fit) {
    S.layer.clearLayers();
    const ul = $("#set-camp"); ul.replaceChildren();
    S.campuses.forEach((c, i) => {
      L.circle([c.lat, c.lon], { radius: c.r, color: "#e4572e", weight: 2, fillColor: "#e4572e", fillOpacity: .12 }).addTo(S.layer).bindTooltip(c.name);
      const name = el("input", { value: c.name, maxlength: "60", "aria-label": "Name" });
      name.addEventListener("input", () => { c.name = name.value; });
      const r = el("input", { type: "number", min: "50", max: "3000", step: "50", value: String(c.r), "aria-label": "Radius in metres" });
      r.addEventListener("change", () => { c.r = Math.max(50, Math.min(3000, +r.value || 300)); drawCampuses(); });
      ul.append(el("li", null, name, el("span", { class: "row" }, r, el("small", null, "m")), el("small", null, `${c.lat.toFixed(4)}, ${c.lon.toFixed(4)}`),
        el("button", { class: "btn sm", type: "button", onclick: () => { S.campuses.splice(i, 1); drawCampuses(); } }, icon("trash-2"), "Remove")));
    });
    if (!S.campuses.length) ul.append(el("li", { class: "muted" }, "No campus areas. Click the map to add one."));
    if (fit && S.campuses.length) S.map.fitBounds(S.campuses.map((c) => [c.lat, c.lon]), { padding: [60, 60], maxZoom: 16 });
  }
  $("#b-settings").addEventListener("click", async () => {
    $("#set-fac-err").textContent = "";
    const faculties = [];
    for (const line of $("#set-fac").value.split("\n").map((l) => l.trim()).filter(Boolean)) {
      const i = line.indexOf(":");
      const name = (i < 0 ? line : line.slice(0, i)).trim();
      const fields = i < 0 ? [] : line.slice(i + 1).split(";").map((x) => x.trim()).filter(Boolean);
      if (!name) { $("#set-fac-err").textContent = `This line has no faculty name: ${line}`; return; }
      faculties.push({ name, fields });
    }
    try { await api("POST", "/api/admin/settings", { faculties, campuses: S.campuses }); toast("Saved"); loadSettings(); }
    catch (e) { toast(e.message); }
  });

  // ------------------------------------------------------------ admin
  const A = { map: null, pin: null, editing: null, timer: null };
  const ACTIONS = {
    login: "Signed in", login_failed: "Failed sign-in", nearby: "Searched nearby",
    view_student: "Opened student", view_all: "Viewed all students", visit: "Logged a visit", import: "Imported file", export: "Exported students",
    student_added: "Added student", student_updated: "Edited student", student_deleted: "Deleted student",
    user_created: "Created account", user_reset: "Reset account", user_disable: "Disabled account",
    user_enable: "Enabled account", user_link: "Made a setup link", setup: "First admin set up",
    passkey_added: "Added a passkey", admin_recovered: "Admin recovered (setup key)",
    telegram_added: "Registered via Telegram", telegram_updated: "Updated via Telegram", telegram_deleted: "Deleted own data via Telegram",
    telegram_connected: "Connected the Telegram bot", phone_location_link: "Used phone location",
    student_approved: "Approved a registration", student_rejected: "Returned a registration", tutor_telegram_linked: "Linked tutor Telegram",
    tutor_groups_set: "Set tutor groups", settings_changed: "Changed faculties/campus",
    device_trusted: "Trusted a device", device_removed: "Removed a trusted device"
  };
  const actionDot = (a) => /fail|block|delete|disable|reset/.test(a) ? "warn" : /visit|login$|added/.test(a) ? "ok" : "";

  function initAdmin() { show($("#v-admin")); loadStats(); }

  $$(".side button").forEach((t) => t.addEventListener("click", () => openTab(t.dataset.tab)));
  function openTab(tab) {
    $$(".side button").forEach((x) => x.classList.toggle("on", x.dataset.tab === tab));
    $$(".tabpane").forEach((p) => show(p, p.id === "t-" + tab));
    const load = ({ overview: loadStats, students: loadStudents, users: loadUsers, audit: loadAudit, settings: loadSettings, orders: loadOrders })[tab];
    if (load) load();
  }

  async function loadTelegram() {
    const body = $("#tg-body");
    try {
      const r = await api("GET", "/api/admin/telegram");
      if (!r.configured) {
        body.replaceChildren(el("p", null, "Students can register themselves, with their home location, through a Telegram bot."),
          el("ol", null,
            el("li", null, "In Telegram, open @BotFather, send /newbot and follow the steps. It gives you a token."),
            el("li", null, "In Cloudflare, add the token as a Secret named TELEGRAM_BOT_TOKEN, then retry the latest deployment."),
            el("li", null, "Come back here and press Connect bot.")));
        return;
      }
      if (!r.token_ok) { body.replaceChildren(el("p", { class: "err" }, "Telegram didn't accept TELEGRAM_BOT_TOKEN. Check the token in Cloudflare.")); return; }
      const link = `https://t.me/${r.bot}`;
      const connect = el("button", { class: "btn sm" + (r.connected ? "" : " primary"), type: "button", onclick: async () => {
        try { await api("POST", "/api/admin/telegram/connect", {}); toast("Bot connected"); loadTelegram(); } catch (e) { toast(e.message); } } },
        icon("rotate-ccw"), r.connected ? "Reconnect" : "Connect bot");
      body.replaceChildren(
        el("div", { class: "botlink" }, r.connected ? el("span", { class: "ok-text" }, icon("circle-check"), "Connected") : el("span", { class: "warn-text" }, "Not connected yet"),
          el("a", { href: link, target: "_blank", rel: "noopener" }, "@" + r.bot)),
        el("p", null, r.connected ? "Share this link with students. Each one answers a few questions and sends their home location; they then appear under Students with a Telegram tag." : "Press Connect bot so Telegram sends students' answers to this site."),
        r.last_error ? el("p", { class: "err" }, "Last Telegram error: " + r.last_error) : null,
        el("div", { class: "row" }, connect,
          el("button", { class: "btn sm", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch (_) { prompt("Bot link:", link); } } }, icon("copy"), "Copy bot link")));
    } catch (e) { body.textContent = e.message; }
  }

  async function loadStats() {
    loadTelegram();
    try {
      const r = await api("GET", "/api/admin/stats");
      $("#o-students").textContent = r.students; $("#o-missing").textContent = r.missing;
      $("#o-week").textContent = r.week_visits; $("#o-staff").textContent = r.staff;
      const placed = r.students - r.missing, pct = r.students ? Math.round(placed / r.students * 100) : 0;
      const vpct = r.students ? Math.round(r.visited / r.students * 100) : 0;
      requestAnimationFrame(() => { $("#o-bar").style.width = pct + "%"; $("#o-bar2").style.width = vpct + "%"; });
      $("#o-cov").textContent = `${placed} of ${r.students} students have a home location (${pct}%).`;
      $("#o-cov2").textContent = `${r.visited} of ${r.students} students (${vpct}%).`;
      const ul = $("#o-recent"); ul.replaceChildren();
      if (!r.recent.length) ul.append(el("li", { class: "muted" }, "Nothing yet"));
      for (const a of r.recent) ul.append(el("li", null, el("span", { class: "dot " + actionDot(a.action) }),
        el("span", null, el("b", null, a.username || "System"), " · ", ACTIONS[a.action] || a.action, a.detail && a.action !== "nearby" ? ` · ${a.detail}` : ""),
        el("span", { class: "when" }, relTime(a.at))));
    } catch (e) { toast(e.message); }
  }

  $("#s-q").addEventListener("input", () => { clearTimeout(A.timer); A.timer = setTimeout(loadStudents, 250); });
  async function loadStudents() {
    try {
      const r = await api("GET", "/api/admin/students?q=" + encodeURIComponent($("#s-q").value));
      $("#s-count").textContent = `${r.total} students · ${r.no_location} without a location`;
      A.facs = r.students.map((x) => x.faculty).filter(Boolean);
      facReg(A.facs);
      const tb = $("#s-rows"); tb.replaceChildren();
      if (!r.students.length) tb.append(el("tr", null, el("td", { colspan: "5", class: "empty" }, "No students found")));
      for (const s of r.students) {
        tb.append(el("tr", null,
          el("td", null, el("div", { class: "person" }, avatar(cleanName(s.full_name), "", facColor(s.faculty)),
            el("div", null, el("b", null, s.full_name,
              s.source === "telegram" ? el("span", { class: "tg-chip" + (s.status === "approved" ? "" : " new") },
                s.status === "pending" ? "Telegram · waiting for tutor" : s.status === "rejected" ? "Telegram · returned" : "Telegram") : null),
              el("small", null, s.student_no)))),
          el("td", null, el("div", { class: "fac-chip" }, facDot(s.faculty), s.faculty ? el("span", { class: "notranslate" }, s.faculty) : "—"),
            [s.field, s.group_name].filter(Boolean).length ? el("small", { class: "fac-sub notranslate" }, [s.field, s.group_name].filter(Boolean).join(" · ")) : null),
          el("td", { class: "muted" }, s.address || "—"),
          el("td", null, s.lat === null ? el("span", { class: "warn-text" }, icon("map-pin"), "Missing") : el("span", { class: "ok-text" }, icon("check"), "Placed")),
          el("td", { class: "td-actions" }, el("div", { class: "row end" },
            el("button", { class: "btn sm", onclick: () => editStudent(s) }, icon("pencil"), "Edit")))));
      }
    } catch (e) { toast(e.message); }
  }

  function openDrawer(on) { show($("#scrim"), on); show($("#f-student"), on); }
  function editStudent(s) {
    A.editing = s;
    const f = $("#f-student"); f.reset();
    $("#ed-title").textContent = s ? "Edit student" : "Add student";
    for (const k of ["student_no", "full_name", "faculty", "field", "group_name", "phone", "address", "lat", "lon", "notes"])
      f[k].value = s && s[k] !== null && s[k] !== undefined ? s[k] : "";
    $("#faculty-list").replaceChildren(...[...new Set(A.facs || [])].map((x) => el("option", { value: x })));
    f.student_no.readOnly = !!s;
    show($("#b-delete"), !!s); $("#e-student").textContent = "";
    openDrawer(true);
    if (!A.map) {
      A.map = newMap("edmap", 13, { zoomControl: true });
      A.map.on("click", (e) => { f.lat.value = e.latlng.lat.toFixed(6); f.lon.value = e.latlng.lng.toFixed(6); placePin(false); });
    }
    setTimeout(() => { A.map.invalidateSize(); placePin(true); }, 60);
    setTimeout(() => (s ? f.full_name : f.student_no).focus(), 80);
  }
  function placePin(centre) {
    const f = $("#f-student"), lat = parseFloat(f.lat.value), lon = parseFloat(f.lon.value);
    if (A.pin) { A.map.removeLayer(A.pin); A.pin = null; }
    if (isFinite(lat) && isFinite(lon)) {
      A.pin = L.marker([lat, lon], { icon: pinIcon({ full_name: f.full_name.value || "New student", faculty: f.faculty.value, group_name: f.group_name.value }, false, false) }).addTo(A.map);
      if (centre) A.map.setView([lat, lon], 16);
    } else if (centre) A.map.setView(CENTRE, 13);
  }
  ["lat", "lon"].forEach((k) => $("#f-student")[k].addEventListener("change", () => placePin(true)));
  $("#b-new").addEventListener("click", () => editStudent(null));
  ["#b-cancel", "#b-cancel2", "#scrim"].forEach((s) => $(s).addEventListener("click", () => openDrawer(false)));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#f-student").classList.contains("hidden")) openDrawer(false); });
  $("#f-student").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target, body = {};
    for (const k of ["student_no", "full_name", "faculty", "field", "group_name", "phone", "address", "lat", "lon", "notes"]) body[k] = f[k].value;
    try {
      const r = await api("POST", "/api/admin/students", body);
      toast(r.result === "added" ? "Student added" : "Changes saved"); openDrawer(false); loadStudents();
    } catch (e) { $("#e-student").textContent = e.message; }
  });
  $("#b-delete").addEventListener("click", async () => {
    if (!A.editing) return;
    const b = $("#b-delete");
    if (b.dataset.confirm !== "1") {
      b.dataset.confirm = "1"; b.lastChild.textContent = "Click again to delete";
      setTimeout(() => { b.dataset.confirm = ""; b.lastChild.textContent = "Delete"; }, 4000); return;
    }
    try {
      await api("DELETE", `/api/admin/students/${A.editing.id}`);
      b.dataset.confirm = ""; b.lastChild.textContent = "Delete";
      toast("Student deleted"); openDrawer(false); loadStudents();
    } catch (e) { toast(e.message); }
  });
  $("#b-export").addEventListener("click", () => { location.href = "/api/admin/export"; });

  $("#b-template").addEventListener("click", () => {
    const csv = "﻿student_no,full_name,faculty,field,group_name,phone,address,lat,lon,notes\nST-001,Karimov Aziz,Transport and logistics,Logistics,TL-21,+998 90 123 45 67,\"Bobur shoh ko'chasi, 54\",40.78361,72.34452,\n";
    const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "students-template.csv" });
    document.body.append(a); a.click(); a.remove();
  });
  const drop = $("#drop"), fileIn = $("#i-file");
  fileIn.addEventListener("change", () => { $("#drop-name").textContent = fileIn.files[0] ? fileIn.files[0].name : "Drop a spreadsheet here, or click to choose"; });
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) { fileIn.files = e.dataTransfer.files; fileIn.dispatchEvent(new Event("change")); } });
  function parseCsv(text) {
    const first = text.split(/\r?\n/, 1)[0];
    const delim = [";", "\t", ","].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
      else if (c === '"') q = true;
      else if (c === delim) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function loadScript(src) {
    return new Promise((ok, fail) => { const s = el("script", { src }); s.onload = ok; s.onerror = fail; document.head.append(s); });
  }
  async function readRows(file) {
    if (/\.(xlsx|xlsm)$/i.test(file.name)) {
      if (!window.readXlsxFile) await loadScript("/static/vendor/read-excel-file.min.js");
      let res = await window.readXlsxFile(file);
      if (res.length && !Array.isArray(res[0]) && res[0].data) res = res[0].data;   // newer versions return sheets
      return res.map((r) => r.map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v)));
    }
    return parseCsv((await file.text()).replace(/^\ufeff/, ""));
  }
  $("#b-import").addEventListener("click", async () => {
    const file = fileIn.files[0], out = $("#i-result");
    if (!file) { toast("Choose a file first"); return; }
    if (file.size > 10e6) { toast("That file is larger than 10 MB"); return; }
    try {
      const rows = await readRows(file);
      const r = await api("POST", "/api/admin/import", { filename: file.name, rows });
      out.replaceChildren(...[el("b", null, `${r.added} added · ${r.updated} updated · ${r.error_count} with problems`),
        r.errors.length ? el("ul", null, r.errors.map((x) => el("li", null, x))) : null].filter(Boolean));
      show(out); toast("Import finished");
    } catch (e) { out.replaceChildren(el("span", { class: "err" }, e.message || "Couldn't read that file. Use .xlsx or .csv.")); show(out); }
  });

  function showLink(who, link, note) {
    const box = $("#u-msg"), input = el("input", { value: link, readonly: "readonly", class: "linkbox" });
    box.replaceChildren(el("b", null, `Setup link for ${who}`),
      el("div", { class: "row" }, input, el("button", { class: "btn primary", type: "button", onclick: async () => {
        try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch (_) { input.select(); } } }, icon("copy"), "Copy")),
      el("p", { class: "muted" }, note || "Send it to them privately. They open it on their phone and confirm with fingerprint or face. It works once and won't be shown again."));
    show(box); box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  $("#f-user").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      const r = await api("POST", "/api/admin/users", { username: f.username.value, full_name: f.full_name.value, role: f.role.value, groups: f.groups.value });
      showLink(f.full_name.value.trim() || f.username.value.trim(), r.link); f.reset(); loadUsers();
    } catch (e) { toast(e.message); }
  });
  async function loadUsers() {
    try {
      const r = await api("GET", "/api/admin/users"), tb = $("#u-rows"); tb.replaceChildren();
      for (const u of r.users) {
        const who = u.full_name || u.username;
        const act = (action, label, ic, confirmText) => {
          const b = el("button", { class: "btn sm", onclick: async () => {
            if (confirmText && b.dataset.c !== "1") { b.dataset.c = "1"; b.lastChild.textContent = confirmText; setTimeout(() => { b.dataset.c = ""; b.lastChild.textContent = label; }, 4000); return; }
            try {
              const x = await api("POST", `/api/admin/users/${u.id}/${action}`);
              if (x.link) showLink(who, x.link, action === "reset" ? "Their old passkeys were removed and they were signed out. Send this new link privately." : "Send it privately. Opening it on another phone or computer adds a passkey for that device. It works once.");
              else toast("Done");
              loadUsers();
            } catch (e) { toast(e.message); } } }, icon(ic), label);
          return b;
        };
        const status = !u.active ? el("span", { class: "warn-text" }, icon("ban"), "Disabled")
          : !u.passkeys.length ? el("span", { class: "muted" }, "Waiting for setup")
          : el("span", { class: "ok-text" }, icon("shield-check"), "Active");
        const keys = u.passkeys.length
          ? el("div", { class: "keys" }, u.passkeys.map((k) => el("div", null, `${k.name} · ${k.last_used ? "used " + relTime(k.last_used) : "not used yet"}`)))
          : el("span", { class: "muted" }, u.setup_pending ? "Link sent" : "None");
        const gcell = el("td");
        const showGroups = () => gcell.replaceChildren(el("div", { class: "keys" }, u.groups.length ? u.groups.join(", ") : el("span", { class: "muted" }, "—")),
          u.tg_linked ? el("small", { class: "ok-text" }, icon("send"), "Telegram linked") : null,
          el("button", { class: "btn sm quiet", type: "button", onclick: editGroups }, icon("pencil"), "Edit"));
        const editGroups = () => {
          const inp = el("input", { value: u.groups.join(", "), placeholder: "TL-21, TL-22" });
          const saveG = async () => { try { const x = await api("POST", `/api/admin/users/${u.id}/groups`, { groups: inp.value }); u.groups = x.groups; toast("Saved"); showGroups(); } catch (e) { toast(e.message); } };
          inp.addEventListener("keydown", (e) => { if (e.key === "Enter") saveG(); if (e.key === "Escape") showGroups(); });
          gcell.replaceChildren(el("div", { class: "groups-edit" }, inp, el("button", { class: "btn sm primary", type: "button", onclick: saveG }, "Save")));
          inp.focus();
        };
        showGroups();
        tb.append(el("tr", null,
          el("td", null, el("div", { class: "person" }, avatar(who, "", hueFor(u.username)),
            el("div", null, el("b", null, who), el("small", null, u.username)))),
          el("td", null, el("span", { class: "chip" }, u.role)), gcell, el("td", null, keys), el("td", null, status),
          el("td", { class: "td-actions" }, el("div", { class: "row end" },
            act("link", "Add device", "plus"),
            act("reset", "Reset", "rotate-ccw", "Click again to reset"),
            u.active ? act("disable", "Disable", "ban", "Click again to disable") : act("enable", "Enable", "check")))));
      }
    } catch (e) { toast(e.message); }
  }
  $("#b-audit").addEventListener("click", loadAudit);
  async function loadAudit() {
    try {
      const r = await api("GET", "/api/admin/audit"), tb = $("#a-rows"); tb.replaceChildren();
      for (const a of r.audit) tb.append(el("tr", null, el("td", { class: "muted" }, fmtTime(a.at)), el("td", null, el("b", null, a.username || "—")),
        el("td", null, el("span", { class: "row" }, el("span", { class: "dot " + actionDot(a.action) }), ACTIONS[a.action] || a.action)),
        el("td", { class: "muted" }, a.detail), el("td", { class: "muted" }, a.ip || "")));
    } catch (e) { toast(e.message); }
  }

  // The street map is read in pieces; the site's host sends whole files only, so a small helper
  // (public/sw.js) keeps the map on the device and serves the pieces. Wait until it's active.
  async function mapHelperReady() {
    if (!("serviceWorker" in navigator)) return false;
    try {
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((res) => {
          navigator.serviceWorker.addEventListener("controllerchange", res, { once: true });
          setTimeout(res, 5000);
        });
      }
      return !!navigator.serviceWorker.controller;
    } catch (_) { return false; }
  }

  // ------------------------------------------------------------ start
  async function boot() {
    const sm = location.pathname.match(/^\/setup\/([\w-]+)$/);
    if (sm) { showSetup(sm[1]); return; }
    const shm = location.pathname.match(/^\/share\/([\w-]+)$/);
    if (shm) { showShare(shm[1]); return; }
    let me;
    try { me = await api("GET", "/api/me"); } catch (_) { showAuth("#f-login"); return; }
    ME = me;
    try { HAS_MAP = (await fetch("/map.pmtiles", { method: "HEAD", credentials: "same-origin" })).ok; } catch (_) {}
    if (HAS_MAP) HAS_MAP = await mapHelperReady();
    $$(".app-name").forEach((e) => (e.textContent = me.app_name));
    document.title = me.app_name;
    show($("#v-login"), false); show($("#topbar"));
    $("#me-avatar").replaceWith(Object.assign(avatar(me.full_name || me.username, "", hueFor(me.username)), { id: "me-avatar" }));
    $("#me-name").textContent = me.full_name || me.username; $("#me-role").textContent = me.role;
    show($("#n-admin"), me.role === "admin");
    show($("#n-review"), me.can_review);
    const isProfile = location.pathname === "/profile";
    const isAdmin = location.pathname === "/admin" && me.role === "admin";
    const isReview = location.pathname === "/review" && me.can_review;
    $("#n-map").classList.toggle("on", !isAdmin && !isReview && !isProfile); $("#n-admin").classList.toggle("on", isAdmin); $("#n-review").classList.toggle("on", isReview);
    if (me.can_review && !isReview) refreshReviewBadge();
    if (isProfile) initProfile(); else if (isAdmin) initAdmin(); else if (isReview) initReview(); else initNearby();
  }
  boot();
})();
