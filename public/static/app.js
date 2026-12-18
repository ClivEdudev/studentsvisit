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
      else if (k === "style" && v && typeof v === "object") Object.assign(e.style, v); // CSSOM — never setAttribute("style") (CSP forbids it)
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
    if (r.status === 401 && path !== "/api/me" && !path.startsWith("/api/tg/")) { location.href = "/"; throw new Error("Signed out"); }
    if (!r.ok) { const err = new Error((data && data.error) || "Something went wrong. Try again."); err.status = r.status; err.data = data; throw err; }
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

  // Roles. "admin"/"staff" are the old names kept working as rektor/tyutor.
  const ROLE_LABEL = { rektor: "Rektor", admin: "Rektor", dekan: "Dekan", masul: "Mas'ul shaxs", tyutor: "Tyutor", staff: "Tyutor" };
  const roleLabel = (r) => ROLE_LABEL[r] || "Tyutor";
  const amAdmin = () => !!ME && (ME.role === "admin" || ME.role === "rektor");   // rektor runs the institute
  const amDean = () => !!ME && (ME.role === "dekan" || ME.role === "masul");
  const roleIsAdmin = (r) => r === "admin" || r === "rektor";

  let ME = null, HAS_MAP = false, MAP_DIAG = "", MAP_TILE_ERR = "";
  // Capture the native gzip/deflate decoder now: the map code hides the global one to force
  // the renderer's pure-JS fallback, but the .xlsx importer still needs it to unzip files.
  const NATIVE_DS = (typeof DecompressionStream !== "undefined") ? DecompressionStream : null;

  // IndexedDB cache for the street-map file, so it downloads once per device and then loads
  // instantly from local storage on every later open (survives restarts; works in the
  // Telegram webview, where service workers don't). Bump MAP_KEY if the map file changes.
  const MAP_KEY = "pmtiles-v1";
  const mapCache = {
    _db: null,
    open() {
      if (this._db) return this._db;
      this._db = new Promise((res) => {
        let req; try { req = indexedDB.open("sv-map", 1); } catch (_) { return res(null); }
        req.onupgradeneeded = () => { try { req.result.createObjectStore("files"); } catch (_) {} };
        req.onsuccess = () => res(req.result);
        req.onerror = () => res(null);
        req.onblocked = () => res(null);
      });
      return this._db;
    },
    async get(k) {
      const db = await this.open(); if (!db) return null;
      return new Promise((res) => { try { const r = db.transaction("files").objectStore("files").get(k); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); } catch (_) { res(null); } });
    },
    async put(k, v) {
      const db = await this.open(); if (!db) return;
      return new Promise((res) => { try { const tx = db.transaction("files", "readwrite"); tx.objectStore("files").put(v, k); tx.oncomplete = () => res(); tx.onerror = () => res(); tx.onabort = () => res(); } catch (_) { res(); } });
    },
  };
  function mapLoading(on) { const e = document.getElementById("maploading"); if (e) e.hidden = !on; }

  // ------------------------------------------------------------ Telegram Mini App sign-in
  const UA = navigator.userAgent;
  const ANDROID = /Android/i.test(UA), IOS = /iPhone|iPad|iPod/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  const TGB = window.TG || { inTelegram: false, initData: "", user: null, colorScheme: null,
    ready() {}, expand() {}, setHeaderColor() {}, setBackgroundColor() {}, haptic() {}, notification() {} };

  function showAuth(which) {
    $$("#topbar, #tabbar, #v-map, #v-admin, #v-review, #v-profile, #v-home").forEach((e) => e && show(e, false));
    show($("#v-login"));
    ["#f-signing", "#f-opentg", "#f-notreg"].forEach((f) => show($(f), f === which));
  }

  async function botLink() {
    try { const r = await api("GET", "/api/tg/bot"); if (r.username) return "https://t.me/" + r.username + "?startapp"; } catch (_) {}
    return null;
  }

  // Sign in with the signed data Telegram handed the Mini App. Runs whenever there is no live session.
  async function tgLogin() {
    if (!TGB.initData) {                                  // opened in a normal browser, not Telegram
      showAuth("#f-opentg");
      const link = await botLink(), a = $("#b-opentg");
      if (link) a.href = link; else { a.removeAttribute("href"); $("#e-login").textContent = "Ask your admin for the bot link."; }
      return;
    }
    showAuth("#f-signing");
    try {
      await api("POST", "/api/tg/login", { initData: TGB.initData });
      TGB.notification("success");
      boot();
    } catch (e) {
      const d = e.data || {};
      if (d.not_registered) {
        showAuth("#f-notreg");
        $("#my-tgid").textContent = d.tg_id || (TGB.user && TGB.user.id) || "—";
      } else {
        showAuth("#f-opentg");
        const link = await botLink(); if (link) $("#b-opentg").href = link;
        $("#e-login").textContent = d.error || e.message || "Couldn't sign you in.";
      }
    }
  }

  const copyIdBtn = $("#b-copy-id");
  if (copyIdBtn) copyIdBtn.addEventListener("click", async () => {
    const id = $("#my-tgid").textContent;
    try { await navigator.clipboard.writeText(id); toast("ID copied"); } catch (_) { prompt("Your Telegram ID:", id); }
  });

  // What each role can do, shown in the "Me" tab so everyone knows their own powers.
  function renderAbilities() {
    $("#pf-role-badge").textContent = roleLabel(ME.role);
    const common = [
      ["map-pin", "See students near you on the map and open any student's card"],
      ["circle-check", "Log a visit with a star rating, a note and proof photos"],
      ["navigation-2", "Get walking or driving directions to a student's home"],
    ];
    const extra = amAdmin() ? [
      ["school", "See every student in the whole institute"],
      ["shield-check", "Admin panel: import the roster, add staff and set faculties/groups, settings and the activity log"],
      ["users", "The institute leaderboard — who has made the most verified visits, deans and rektor included"],
    ] : amDean() ? [
      ["school", "See every student in your faculties"],
      ["check", "Check Telegram registrations and location fixes for your faculties"],
    ] : [
      ["users", "See and check the students in your groups"],
      ["check", "Approve or return Telegram self-registrations from your groups"],
    ];
    const note = amAdmin()
      ? "A visit joins the leaderboard only when it has a photo, a star rating and a note — so the ranking reflects real home checks."
      : "To count on the institute leaderboard, add a photo, a star rating and a note to each visit.";
    const ul = $("#pf-abilities"); ul.replaceChildren();
    for (const [ic, t] of [...common, ...extra]) ul.append(el("li", null, el("span", { class: "ab-ic" }, icon(ic)), el("span", null, t)));
    ul.append(el("li", { class: "ab-note" }, icon("star-fill"), el("span", null, note)));
  }

  const PF = { students: [], period: "30" };
  function initProfile() {
    show($("#v-profile"));
    $("#pf-name").textContent = ME.full_name || ME.username;
    $("#pf-role").textContent = roleLabel(ME.role);
    renderAbilities();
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
      el("dt", null, "Full name"), el("dd", { class: "notranslate" }, ME.full_name || "—"),
      el("dt", null, "Role"), el("dd", { class: "notranslate" }, roleLabel(ME.role)),
      el("dt", null, "Telegram ID"), el("dd", null, el("code", { class: "notranslate" }, String(ME.tg_id || "—"))));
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
      if (!r.groups.length) g.append(el("li", { class: "muted" }, amAdmin() ? "You can see every group." : amDean() ? "Your faculties are set under Staff accounts." : "No groups yet."));
      for (const x of r.groups) g.append(el("li", null, el("span", { class: "gname" }, icon("users"), x.name), el("b", null, x.count)));
      const v = $("#pf-visits"); v.replaceChildren();
      $("#pf-vh").textContent = `Students I visited · ${r.distinct_visited}`;
      if (!r.visits.length) v.append(el("li", { class: "muted" }, "No visits in this period."));
      for (const x of r.visits) v.append(el("li", null, el("span", { class: "dot ok" }),
        el("span", { class: "grow" }, el("b", { class: "notranslate" }, x.full_name), x.group_name ? ` · ${x.group_name}` : "",
          x.note ? el("small", { class: "vnote" }, x.note) : null),
        el("span", { class: "vmeta" }, x.rating ? starRow(x.rating) : null,
          x.photos ? el("span", { class: "phcount" }, icon("image"), String(x.photos)) : null,
          el("span", { class: "when" }, relTime(x.at)))));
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
      ORD.tutorStudents = (r.students || []).filter((s) => roleIsAdmin(u.role) || groups.includes(String(s.group_name || "").toUpperCase().replace(/\s+/g, "")));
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
    // Smooth, momentum-y feel for surfing the map: finer zoom steps, lighter wheel, longer glide.
    const smooth = { zoomControl: false, attributionControl: true, zoomSnap: 0.5, zoomDelta: 0.5,
      wheelPxPerZoomLevel: 110, wheelDebounceTime: 30, inertia: true, inertiaDeceleration: 2600,
      easeLinearity: 0.22, zoomAnimation: true, bounceAtZoomLimits: false, tapTolerance: 18 };
    const m = L.map(id, Object.assign(smooth, opts || {})).setView(CENTRE, zoom || 14);
    m.attributionControl.setPrefix(false);
    if (HAS_MAP && window.protomapsL) {
      try {
        const forced = document.documentElement.getAttribute("data-theme");
        const dark = forced ? forced === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
        protomapsL.leafletLayer({ url: "/map.pmtiles", flavor: dark ? "dark" : "light", lang: "en",
          attribution: "© OpenStreetMap contributors" }).addTo(m);
      } catch (e) { MAP_DIAG = "map render error: " + (e && e.message || e); m.getContainer().classList.add("blank"); }
    } else m.getContainer().classList.add("blank");
    return m;
  }
  // Show the "no street map" notice, and — when something went wrong — say what, so a
  // blank map can be diagnosed instead of guessed at.
  function showNomap() {
    const n = $("#nomap");
    if (!n) return;
    const reason = MAP_DIAG || MAP_TILE_ERR;
    const broken = !HAS_MAP || !!reason;
    show(n, broken);
    const why = n.querySelector(".nomap-why");
    if (why) why.remove();
    if (broken && reason) {
      const s = el("small", { class: "nomap-why notranslate" }, reason);
      n.appendChild(s);
    }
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
    show($("#v-map"));
    if (!N.map) {
      N.map = newMap("map", 14);
      L.control.zoom({ position: "topright" }).addTo(N.map);
      N.layer = L.layerGroup().addTo(N.map);
      N.clusterLayer = L.layerGroup().addTo(N.map);     // cluster badges + spider legs live here
      N.map.on("click", (e) => { if (N.pick) setPos(e.latlng.lat, e.latlng.lng, 0, true); else if (N.spiderKey) { N.spiderKey = null; layoutPins(); } });
      N.map.on("zoomstart movestart", () => { if (N.spiderKey) { N.spiderKey = null; } });
      N.map.on("zoomend moveend", () => layoutPins());
      // Touches that start on the sheet or the floating controls must not drag the map behind them.
      ["panel", "routebar", "legend", "lochelp", "maploading"].forEach((id) => {
        const e = document.getElementById(id);
        if (e) { L.DomEvent.disableClickPropagation(e); L.DomEvent.disableScrollPropagation(e); }
      });
      const fabs = document.querySelector("#v-map .fabs"); if (fabs) L.DomEvent.disableClickPropagation(fabs);
      // When the person drags the map themselves, stop auto-following so they can look around; the
      // location button turns into a "Re-center" button to resume guidance when they want it.
      const userMoved = () => { N.userMoved = true; if (N.routeActive && N.follow) { N.follow = false; updateFollowBtn(); } };
      N.map.on("dragstart", userMoved);
      N.map.getContainer().addEventListener("wheel", userMoved, { passive: true });
      N.map.getContainer().addEventListener("touchstart", (e) => { if (e.touches.length > 1) userMoved(); }, { passive: true });
      N.map.getContainer().addEventListener("dblclick", userMoved);
      $$(".leaflet-control-zoom a").forEach((a) => a.addEventListener("click", userMoved));
    }
    showNomap();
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
          el("p", null, "On a computer, show every student at once, or open the app on your phone to see who's around you. Nothing about you is saved."),
          Object.assign(allBtn, { className: "btn primary block" }));
      } else {
        box.replaceChildren(el("b", null, "Find where you are"),
          el("p", null, "Tap the button and allow location when your phone asks. It's only used to list the students around you and is never saved."),
          el("button", { class: "btn primary block", type: "button", onclick: () => { locHelp(null); stopWatch(); startWatch(); } }, icon("locate-fixed"), "Find me"),
          allBtn);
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
        el("button", { class: "btn sm", type: "button", onclick: () => showAllStudents() }, icon("users"), "Show all"),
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
    N.started = true; N.pick = false; $("#b-pick").classList.remove("on"); show($("#pickhint"), false);
    if (N.routeActive) {                         // during guidance: resume following and re-center
      N.follow = true; N.userMoved = false; N.followAt = null; updateFollowBtn();
      if (N.pos && !N.pos.approx) { rotateMap(); N.map.setView([N.pos.lat, N.pos.lon], Math.max(N.map.getZoom(), 16), { animate: true, duration: 0.8, easeLinearity: 0.2 }); }
      return;
    }
    $("#b-locate").classList.add("on");
    stopWatch(); startWatch();
    if (N.pos && !N.pos.manual && !N.pos.approx) N.map.setView([N.pos.lat, N.pos.lon], Math.max(N.map.getZoom(), 15), { animate: true, duration: 0.7 });
  });
  $("#b-all").addEventListener("click", () => showAllStudents());
  $("#b-pick").addEventListener("click", () => {
    N.pick = true; $("#b-pick").classList.add("on"); $("#b-locate").classList.remove("on");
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
  // The bottom sheet toggles between a peek (map in full view) and the list; a detail view
  // expands it on its own.
  $("#handle").addEventListener("click", () => {
    const m = $("#v-map").classList;
    m.remove("full");
    m.toggle("collapsed");
  });
  $("#rb-car").addEventListener("click", () => { if (N.routeMode === "car") return; N.routeMode = "car"; requestRoute({ fit: true }); });
  $("#rb-foot").addEventListener("click", () => { if (N.routeMode === "foot") return; N.routeMode = "foot"; requestRoute({ fit: true }); });
  $("#rb-close").addEventListener("click", stopRoute);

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
    navTick();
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
  const metersBetween = (a, b, c, d) => {
    const R = 6371000, p = Math.PI / 180, dLa = (c - a) * p, dLo = (d - b) * p;
    const x = Math.sin(dLa / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin(dLo / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  };
  function clearRoute() { for (const k of ["route", "routeCase"]) if (N[k]) { N[k].remove(); N[k] = null; } }
  function drawRoute() {
    // The route follows its own target, not whichever student card is open, so the line stays
    // while guiding even if you go back to the list.
    const road = N.routeActive && N.routeCoords && N.routeCoords.length > 1;
    const tgt = N.routeActive ? N.routeTarget : N.current;
    const haveEnds = N.pos && !N.pos.approx && tgt && tgt.lat !== null && tgt.lat !== undefined;
    if (!road && !haveEnds) { clearRoute(); return; }
    const pts = road ? N.routeCoords : [[N.pos.lat, N.pos.lon], [tgt.lat, tgt.lon]];
    // Draw the route on a dedicated canvas renderer sized to the map — the default SVG overlay
    // mis-sizes itself here (protomaps is the only other layer) and hides the line off-screen.
    if (!N.vren) N.vren = L.canvas({ padding: 0.6 }).addTo(N.map);
    const ren = N.vren;
    if (road) {
      if (!N.routeCase) N.routeCase = L.polyline(pts, { renderer: ren, color: "#15307a", weight: 12, opacity: .55, lineCap: "round", lineJoin: "round", interactive: false }).addTo(N.map);
      else N.routeCase.setLatLngs(pts);
    } else if (N.routeCase) { N.routeCase.remove(); N.routeCase = null; }
    const style = road ? { color: "#2b6bff", weight: 7, opacity: 1, dashArray: null } : { color: "#1f5c46", weight: 4, opacity: .95, dashArray: "1 11" };
    if (!N.route) N.route = L.polyline(pts, { renderer: ren, className: "routeline", lineCap: "round", lineJoin: "round", interactive: false, ...style }).addTo(N.map);
    else { N.route.setLatLngs(pts); N.route.setStyle(style); }
    N.routeCase && N.routeCase.bringToFront && N.routeCase.bringToFront();
    N.route.bringToFront && N.route.bringToFront();
    // Recompute the street path as you move far enough along it.
    if (N.routeActive && N.routeFrom && N.pos && !N.routeBusy && metersBetween(N.pos.lat, N.pos.lon, N.routeFrom.lat, N.routeFrom.lon) > 45 && Date.now() - (N.routeAt || 0) > 8000) requestRoute({});
  }
  // Update the turn banner: pick the maneuver being approached and show it with the distance to it.
  function updateNavBar() {
    const bar = $("#routebar"); if (!bar || !N.routeActive) return;
    bar.hidden = false;
    $("#rb-car").classList.toggle("on", N.routeMode !== "foot");
    $("#rb-foot").classList.toggle("on", N.routeMode === "foot");
    const eta = N.routeDur != null ? Math.max(1, Math.round(N.routeDur / 60)) + " min" : null;
    const total = N.routeDist != null ? fmtDist(N.routeDist) : "";
    if (N.routeFallback || !N.routeSteps || !N.routeSteps.length) {
      $("#rb-eta").textContent = N.routeFallback ? "Direct line" : (eta || "…");
      $("#rb-dist").textContent = [eta, total].filter(Boolean).join(" · ");
      return;
    }
    let idx = N.stepIdx || 0;
    while (idx < N.routeSteps.length - 1 && N.pos && N.routeSteps[idx].lat != null && metersBetween(N.pos.lat, N.pos.lon, N.routeSteps[idx].lat, N.routeSteps[idx].lon) < 22) idx++;
    N.stepIdx = idx;
    const step = N.routeSteps[idx];
    const dTo = (step && step.lat != null && N.pos) ? metersBetween(N.pos.lat, N.pos.lon, step.lat, step.lon) : null;
    $("#rb-eta").textContent = step ? step.text : (eta || "…");
    $("#rb-dist").textContent = [dTo != null ? "in " + fmtDist(dTo) : null, eta, total].filter(Boolean).join(" · ");
  }
  // Per position/heading update while guiding: step the banner, follow the user, rotate to heading.
  function navTick() {
    if (!N.routeActive) return;
    updateNavBar();
    if (N.follow && N.pos && !N.pos.approx) {
      // Glide toward the new position instead of snapping to it, and ignore GPS jitter under a few
      // metres so the map holds still when the person is standing still.
      const moved = N.followAt ? metersBetween(N.followAt.lat, N.followAt.lon, N.pos.lat, N.pos.lon) : 999;
      if (moved >= 4 || N.map.getZoom() < 16) {
        N.followAt = { lat: N.pos.lat, lon: N.pos.lon };
        const ll = [N.pos.lat, N.pos.lon], ease = { animate: true, duration: 1.1, easeLinearity: 0.2 };
        if (N.map.getZoom() < 16) N.map.setView(ll, 16, ease); else N.map.panTo(ll, ease);
      }
    }
    rotateMap();
  }
  function rotateMap() {
    const el = $("#map"); if (!el) return;
    if (!(N.routeActive && N.follow && N.heading != null)) {
      if (el.classList.contains("rotated")) { el.classList.remove("rotated"); el.style.transform = ""; N.lastRot = null; N.map.invalidateSize(false); }
      return;
    }
    if (!el.classList.contains("rotated")) { el.classList.add("rotated"); N.map.invalidateSize(false); if (N.pos) N.map.setView([N.pos.lat, N.pos.lon], Math.max(N.map.getZoom(), 16), { animate: false }); }
    // Only re-rotate on a meaningful heading change, so compass noise doesn't make the map wobble.
    let d = Math.abs(N.heading - (N.lastRot == null ? 999 : N.lastRot)); if (d > 180) d = 360 - d;
    if (d < 6) return;
    N.lastRot = N.heading;
    el.style.transform = "rotate(" + (-N.heading).toFixed(1) + "deg)";
  }
  // Keep the location button in sync: a plain follow toggle normally, a highlighted "Re-center"
  // button once the person has panned away during guidance.
  function updateFollowBtn() {
    const b = $("#b-locate"); if (!b) return;
    b.classList.toggle("on", N.follow || !N.routeActive);
    b.classList.toggle("recenter", N.routeActive && !N.follow);
    b.title = (N.routeActive && !N.follow) ? "Re-center" : "Follow my location";
  }
  async function requestRoute(opts) {
    const s = N.routeTarget || N.current; if (!s || !N.pos || N.pos.approx || s.lat == null) return;
    N.routeTarget = s;
    N.routeActive = true; N.routeMode = N.routeMode || "car"; N.routeBusy = true; N.routeAt = Date.now();
    N.follow = true; N.userMoved = false; N.followAt = null; updateFollowBtn();
    N.routeFrom = { lat: N.pos.lat, lon: N.pos.lon };
    const bar = $("#routebar"); if (bar) bar.hidden = false;
    if (!N.routeCoords) { $("#rb-eta").textContent = "…"; $("#rb-dist").textContent = ""; }
    try {
      const r = await api("GET", `/api/route?from=${N.pos.lat},${N.pos.lon}&to=${s.lat},${s.lon}&mode=${N.routeMode}`);
      if (r && r.ok && Array.isArray(r.coords) && r.coords.length > 1) {
        N.routeCoords = r.coords; N.routeSteps = Array.isArray(r.steps) ? r.steps : []; N.stepIdx = N.routeSteps.length > 1 ? 1 : 0;
        N.routeDur = r.duration; N.routeDist = r.distance; N.routeFallback = false;
      } else { N.routeCoords = null; N.routeSteps = null; N.routeFallback = true; N.routeDur = null; N.routeDist = metersBetween(N.pos.lat, N.pos.lon, s.lat, s.lon); }
    } catch (_) { N.routeCoords = null; N.routeSteps = null; N.routeFallback = true; N.routeDur = null; N.routeDist = metersBetween(N.pos.lat, N.pos.lon, s.lat, s.lon); }
    N.routeBusy = false;
    drawRoute(); updateNavBar();
    // Start guidance centred on the user's own pin (like a car navigator), not on the
    // midpoint of the route — follow mode then keeps them centred as they move.
    if (opts && opts.fit && N.pos && !N.pos.approx) N.map.setView([N.pos.lat, N.pos.lon], Math.max(N.map.getZoom(), 17), { animate: true, duration: 0.8, easeLinearity: 0.2 });
  }
  function stopRoute() {
    N.routeActive = false; N.routeCoords = null; N.routeSteps = null; N.routeFrom = null; N.routeTarget = null; N.follow = false;
    clearRoute(); const b = $("#routebar"); if (b) b.hidden = true;
    const el = $("#map"); if (el && el.classList.contains("rotated")) { el.classList.remove("rotated"); el.style.transform = ""; N.map.invalidateSize(false); }
    N.followAt = null; updateFollowBtn();
  }

  // Precise, real-world directing: a compass heading (where the phone points) turns the card's
  // arrow so it aims at the student's home as you turn. Without a compass it falls back to the
  // geographic bearing, which already matches the north-up map.
  // Shortest-path interpolation between two compass angles (handles the 0/360 wrap).
  const lerpAngle = (a, b, t) => { let d = ((b - a + 540) % 360) - 180; return (a + d * t + 360) % 360; };
  let _orientAt = 0;
  function onOrient(e) {
    const t = Date.now(); if (t - _orientAt < 120) return; _orientAt = t;   // Android fires this ~60×/s — throttle to spare the CPU
    let h = e.webkitCompassHeading != null ? e.webkitCompassHeading
      : (e.absolute && e.alpha != null ? 360 - e.alpha : null);
    if (h == null || !isFinite(h)) return;
    // Ease toward the new reading instead of jumping to it, so compass noise doesn't make the
    // map (and the direction arrow) twitch and spin.
    N.heading = N.heading == null ? h : lerpAngle(N.heading, h, 0.22);
    updateArrow(); if (N.routeActive) rotateMap();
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
  const CLUSTER_R = 42;                       // students whose pins fall within this many px group together
  const EMPTY_ICON = L.divIcon({ className: "", html: "", iconSize: [0, 0] });
  // Change a student marker's look only when it actually changes (cheap on Android).
  function setMarkerIcon(s, kind, sel, mini) {
    const m = N.markers[s.id]; if (!m) return;
    const sig = kind + (sel ? "S" : "") + (mini ? "M" : "");
    if (s._sig === sig) return; s._sig = sig;
    if (kind === "hidden") { m.setIcon(EMPTY_ICON); m.setZIndexOffset(-1000); }
    else { m.setIcon(pinIcon(s, sel, mini)); m.setZIndexOffset(sel ? 1000 : mini ? 0 : 100); }
  }
  // A cluster badge: a round count, tinted by the group's main faculty, with a ring that is green
  // when everyone in it has been visited and amber otherwise.
  function clusterIcon(members) {
    const done = members.filter((m) => m.last_visit).length, all = done === members.length;
    const w = el("div", { class: "cl" + (all ? " done" : done ? " part" : "") }, el("b", null, String(members.length)));
    w.style.setProperty("--cl", facColor(members[0].faculty));
    return L.divIcon({ className: "", html: w, iconSize: [0, 0], iconAnchor: [0, 0] });
  }
  function spiderAvatarIcon(s) {
    const a = el("div", { class: "sp-spider" + (s.last_visit ? " done" : "") }, initials(cleanName(s.full_name)));
    a.style.background = facColor(s.faculty);
    return L.divIcon({ className: "", html: a, iconSize: [0, 0], iconAnchor: [0, 0] });
  }
  const clusterKey = (g) => g.map((x) => x.s.id).sort((a, b) => a - b).join(",");
  // Group nearby pins, draw a single count badge for each group, and lay the rest out as cards or
  // mini avatars so nothing piles up. Clicking a badge zooms in to split it, or — when its students
  // share one spot (same building/QR) — fans them out so each can be read and tapped.
  function layoutPins() {
    // While guiding and following the user the map re-centres every GPS tick; skip the costly
    // layout then and just keep the route drawn.
    if (N.routeActive && N.follow) { drawRoute(); return; }
    if (!N.clusterLayer) N.clusterLayer = L.layerGroup().addTo(N.map);
    N.clusterLayer.clearLayers();
    const zoomedOut = miniZoom(), z = N.map.getZoom();
    const maxZoom = (N.map.getMaxZoom && N.map.getMaxZoom()) || 19;
    const pts = N.list.map((s) => ({ s, pt: N.map.latLngToContainerPoint([s.lat, s.lon]) }));
    pts.sort((a, b) => ((N.current && b.s.id === N.current.id) - (N.current && a.s.id === N.current.id)) || a.s.distance - b.s.distance);
    const isSel = (s) => N.current && N.current.id === s.id;
    // 1) greedy proximity clustering (the selected student is never hidden in a cluster)
    const assigned = new Set(), clusters = [];
    for (const it of pts) {
      if (assigned.has(it.s.id) || isSel(it.s)) continue;
      const group = [it];
      for (const jt of pts) {
        if (jt === it || assigned.has(jt.s.id) || isSel(jt.s)) continue;
        const dx = jt.pt.x - it.pt.x, dy = jt.pt.y - it.pt.y;
        if (dx * dx + dy * dy <= CLUSTER_R * CLUSTER_R) group.push(jt);
      }
      if (group.length >= 2) { group.forEach((g) => assigned.add(g.s.id)); clusters.push(group); }
    }
    const placed = [];
    const hit = (r) => placed.some((q) => r.x1 < q.x2 && r.x2 > q.x1 && r.y1 < q.y2 && r.y2 > q.y1);
    let spiderStillHere = false;
    // 2) clustered students: hide their markers; draw a badge, or fan them out if this is the open spider
    for (const g of clusters) {
      g.forEach((m) => setMarkerIcon(m.s, "hidden"));
      const cx = g.reduce((t, m) => t + m.pt.x, 0) / g.length, cy = g.reduce((t, m) => t + m.pt.y, 0) / g.length;
      let spread = 0;
      for (const m of g) spread = Math.max(spread, Math.abs(m.pt.x - cx) + Math.abs(m.pt.y - cy));
      const key = clusterKey(g), center = N.map.containerPointToLatLng([cx, cy]);
      if (N.spiderKey === key) { spiderStillHere = true; spiderfy(g, cx, cy); continue; }
      const badge = L.marker(center, { icon: clusterIcon(g.map((m) => m.s)), zIndexOffset: 600, keyboard: false }).addTo(N.clusterLayer);
      badge.on("click", () => {
        if (spread > 12 && z < maxZoom) { N.spiderKey = null; N.userMoved = true; N.map.setView(center, Math.min(maxZoom, z + 2), { animate: true }); }
        else { N.spiderKey = key; layoutPins(); }                 // same spot (or max zoom): fan them out
      });
      placed.push({ x1: cx - 20, x2: cx + 20, y1: cy - 20, y2: cy + 20 });
    }
    if (N.spiderKey && !spiderStillHere) N.spiderKey = null;       // the spidered group is gone (zoom/filter changed)
    // 3) singletons: a name card, or a mini avatar when zoomed out or where a card would overlap
    for (const it of pts) {
      if (assigned.has(it.s.id)) continue;
      const st = it.s, pt = it.pt, sel = isSel(st);
      const text = Math.max(cleanName(st.full_name).length * 7, ([st.faculty, st.group_name].filter(Boolean).join(" · ") || "Faculty not set").length * 6);
      const w = 56 + Math.min(170, text), card = { x1: pt.x - w / 2, x2: pt.x + w / 2, y1: pt.y - 56, y2: pt.y - 6 };
      let mini = zoomedOut && !sel;
      if (!mini && !sel && hit(card)) mini = true;
      placed.push(mini ? { x1: pt.x - 17, x2: pt.x + 17, y1: pt.y - 46, y2: pt.y - 8 } : card);
      setMarkerIcon(st, "shown", sel, mini);
    }
    drawRoute();
  }
  // Fan a cluster's students out around its centre on short leader lines so each is readable and tappable.
  function spiderfy(g, cx, cy) {
    const n = g.length, R = Math.min(118, Math.max(40, 15 * n));
    g.forEach((m) => setMarkerIcon(m.s, "hidden"));
    g.forEach((m, i) => {
      const ang = (2 * Math.PI * i) / n - Math.PI / 2;
      const px = cx + R * Math.cos(ang), py = cy + R * Math.sin(ang);
      const at = N.map.containerPointToLatLng([px, py]);
      N.clusterLayer.addLayer(L.polyline([N.map.containerPointToLatLng([cx, cy]), at],
        { color: "#8a93a3", weight: 1.5, opacity: .6, interactive: false }));
      const a = L.marker(at, { icon: spiderAvatarIcon(m.s), zIndexOffset: 700, keyboard: false }).addTo(N.clusterLayer);
      a.on("click", (ev) => { L.DomEvent.stop(ev); openStudent(m.s); });
    });
  }
  function drawMarkers() {
    N.layer.clearLayers(); N.markers = {}; N.spiderKey = null;
    for (const s of N.list) {
      const sel = N.current && N.current.id === s.id;
      s._sig = undefined;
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
      if (mobile()) { $("#v-map").classList.remove("full"); $("#v-map").classList.add("collapsed"); } // drop the sheet so the route is visible
      N.routeTarget = s;
      requestRoute({ fit: true });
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
    if (N.current && N.current.id !== s.id) stopRoute();   // dropping an active route when moving to another student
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
      // Roster details — each row hides itself when the student has no value for it.
      for (const k of ["residence", "course", "tutor", "professor", "landlord", "housing", "notes"]) {
        const v = d[k]; const cell = $("#d-" + k), row = $("#d-row-" + k);
        if (cell) cell.textContent = v || "—";
        if (row) show(row, !!v);
      }
      const call = $("#d-call");
      if (d.phone) call.href = "tel:" + d.phone.replace(/[^+\d]/g, ""); else call.removeAttribute("href");
      $("#d-copy").onclick = async () => {
        try { await navigator.clipboard.writeText(d.address); toast("Address copied"); } catch (_) { toast("Couldn't copy on this device"); }
      };
      const latest = d.visits[0] && d.visits[0].rating ? d.visits[0].rating : 0;
      $("#d-stars").replaceChildren(latest ? starRow(latest) : el("span", { class: "muted fine" }, done ? "Not rated" : ""));
      resetVisitForm();
      const ol = $("#d-visits"); ol.replaceChildren();
      if (!d.visits.length) ol.append(el("li", { class: "none" }, el("small", null, "Nobody has visited yet")));
      for (const v of d.visits) ol.append(el("li", null,
        el("div", { class: "tl-head" }, el("b", { class: "notranslate" }, v.full_name || v.username), el("small", null, fmtTime(v.at)), v.rating ? starRow(v.rating) : null),
        v.note ? el("p", null, v.note) : null,
        v.photos && v.photos.length ? el("div", { class: "thumbs" }, v.photos.map((k) =>
          el("button", { class: "thumb", type: "button", onclick: () => openPhoto("/api/photos/" + k) }, el("img", { src: "/api/photos/" + k, alt: "Visit photo", loading: "lazy" })))) : null));
      show($("#p-list"), false); show($("#p-detail"));
      $("#p-detail").scrollTop = 0;
      if (mobile()) { $("#v-map").classList.remove("collapsed"); $("#v-map").classList.add("full"); }
      else if (!N.map.getBounds().pad(-0.1).contains([s.lat, s.lon])) N.map.panTo([s.lat, s.lon], { animate: true }); // only if off-screen
    } catch (e) { toast(e.message); }
  }
  $("#d-arrow").addEventListener("click", () => { startCompass(); if (!N.compass) toast("Compass isn't available on this device"); });
  $("#b-close").addEventListener("click", () => {
    stopRoute();
    N.current = null; layoutPins(); $("#v-map").classList.remove("full", "collapsed"); show($("#p-detail"), false); show($("#p-list")); renderList();
  });
  // ---- visit form: living-conditions rating + proof photos
  const VISIT = { rating: 0, photos: [], busy: 0 };
  const RATE_WORDS = ["", "Needs urgent help", "Difficult", "Modest", "Comfortable", "Very good"];

  function renderStarPicker() {
    const box = $("#v-stars"); box.replaceChildren();
    for (let i = 1; i <= 5; i++) {
      const on = i <= VISIT.rating;
      const b = el("button", { type: "button", class: "star" + (on ? " on" : ""), role: "radio",
        "aria-checked": i === VISIT.rating ? "true" : "false", "aria-label": i + " of 5", onclick: () => {
          VISIT.rating = i;   // a tap always sets this rating (no toggle — avoids iOS double-tap clearing it)
          renderStarPicker(); TGB.haptic("light");
        } }, icon(on ? "star-fill" : "star"));
      box.append(b);
    }
    const hint = $("#v-rate-hint");
    hint.replaceChildren(document.createTextNode(RATE_WORDS[VISIT.rating] || "Tap to rate"));
    if (VISIT.rating) hint.append(el("button", { type: "button", class: "rate-clear", onclick: () => { VISIT.rating = 0; renderStarPicker(); } }, "Clear"));
  }
  function resetVisitForm() {
    VISIT.rating = 0; VISIT.photos = []; VISIT.busy = 0;
    const f = $("#f-visit"); if (f) f.reset();
    renderStarPicker();
    $("#v-photos").replaceChildren();
    const inp = $("#v-photo-input"); if (inp) inp.value = "";
  }

  function compressImage(file, maxDim = 1600, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);          // re-encoding drops EXIF/GPS metadata
        c.toBlob((b) => b ? resolve(b) : reject(new Error("Couldn't process that image")), "image/jpeg", quality);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't read that image")); };
      img.src = url;
    });
  }

  async function addPhotos(files) {
    const room = 8 - VISIT.photos.length;
    const list = [...files].slice(0, Math.max(0, room));
    if (files.length > room) toast("Up to 8 photos per visit");
    for (const file of list) {
      if (!/^image\//.test(file.type)) continue;
      const card = el("div", { class: "thumb up" }, el("span", { class: "spin" }));
      $("#v-photos").append(card); VISIT.busy++;
      try {
        const blob = await compressImage(file);
        const r = await api("POST", "/api/photos", blob, true);
        VISIT.photos.push(r.key);
        const localUrl = URL.createObjectURL(blob);
        card.classList.remove("up");
        card.replaceChildren(
          el("img", { src: localUrl, alt: "Visit photo" }),
          el("button", { type: "button", class: "rm", "aria-label": "Remove photo", onclick: () => {
            VISIT.photos = VISIT.photos.filter((k) => k !== r.key); card.remove();
          } }, icon("x")));
      } catch (e) { card.remove(); toast(e.message || "Upload failed"); }
      finally { VISIT.busy--; }
    }
  }

  $("#v-photo-input").addEventListener("change", (ev) => { addPhotos(ev.target.files); ev.target.value = ""; });

  // simple full-screen photo viewer
  function openPhoto(url) {
    const ov = el("div", { class: "lightbox", onclick: () => ov.remove() },
      el("img", { src: url, alt: "Visit photo" }),
      el("button", { class: "lb-close", type: "button", "aria-label": "Close" }, icon("x")));
    document.body.append(ov);
  }

  $("#f-visit").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!N.current) return;
    if (VISIT.busy) { toast("Hold on — photos still uploading"); return; }
    try {
      await api("POST", `/api/students/${N.current.id}/visit`, { note: ev.target.note.value, rating: VISIT.rating, photos: VISIT.photos });
      toast("Visit saved"); TGB.notification("success");
      N.current.last_visit = Date.now() / 1000; N.current.rating = VISIT.rating;
      await openStudent(N.current); fetchNearby(true);
    } catch (e) { toast(e.message); }
  });

  // ------------------------------------------------------------ location from your phone
  // For computers (no GPS) or browsers that can't locate: show a QR code, open it on the phone,
  // and the phone's GPS position appears here, updating as you move.
  // (The old phone-to-computer location sharing was removed: on a phone the Mini App has GPS directly,
  // and on a computer "Show all students" lists everyone without a location.)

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
      if (!r.pending.length) ul.append(el("li", { class: "rv-empty" }, icon("circle-check"), el("p", null, "Nothing waiting. Telegram registrations and students missing a location will appear here.")));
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
        const noLoc = st.lat === null || st.lat === undefined;
        ul.append(el("li", { class: "rv-card", id: "rv-" + st.id, onclick: (e) => { if (!e.target.closest("button,input,a")) selectReview(st.id); } },
          el("div", { class: "top" }, avatar(cleanName(st.full_name), "", facColor(st.faculty)),
            el("div", { class: "grow" }, el("b", null, st.full_name), el("div", { class: "fac" }, facDot(st.faculty), [st.faculty, st.field, st.group_name].filter(Boolean).join(" · "))),
            el("small", { class: "muted" }, relTime(st.submitted_at || 0))),
          st.needs_review ? el("div", { class: "rv-flag" }, icon("map-pin"), st.review_reason || "Needs a location") : null,
          el("dl", null,
            el("dt", null, "Student ID"), el("dd", null, st.student_no),
            el("dt", null, "Phone"), el("dd", null, st.phone ? el("a", { href: "tel:" + st.phone }, st.phone) : "—"),
            el("dt", null, "Address"), el("dd", null, st.address || "—"),
            el("dt", null, "Location"), el("dd", null, noLoc ? "—" : "Pin on the map")),
          reason,
          el("div", { class: "row" }, ...(st.needs_review ? [
            amAdmin() ? el("button", { class: "btn primary sm", type: "button", onclick: () => editStudent(st) }, icon("map-pin"), "Add location") : null,
            el("button", { class: "btn sm", type: "button", onclick: () => decide(true) }, icon("check"), "Mark as checked"),
          ].filter(Boolean) : [
            el("button", { class: "btn primary sm", type: "button", onclick: () => decide(true) }, icon("check"), "Approve"),
            el("button", { class: "btn sm", type: "button", onclick: () => decide(false) }, icon("x"), "Return to student"),
          ]))));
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
      renderLeaderboard($("#o-leaderboard"), r, 50);
      $("#o-lead-sub").textContent = `${r.qualified_total || 0} verified · ${r.visits_total || 0} logged in total`;
      const ul = $("#o-recent"); ul.replaceChildren();
      if (!r.recent.length) ul.append(el("li", { class: "muted" }, "Nothing yet"));
      for (const a of r.recent) ul.append(el("li", null, el("span", { class: "dot " + actionDot(a.action) }),
        el("span", null, el("b", null, a.username || "System"), " · ", ACTIONS[a.action] || a.action,
          a.detail && a.action !== "nearby" ? " · " : null, a.detail && a.action !== "nearby" ? el("span", null, a.detail) : null),
        el("span", { class: "when" }, relTime(a.at))));
    } catch (e) { toast(e.message); }
  }

  $("#s-q").addEventListener("input", () => { clearTimeout(A.timer); A.timer = setTimeout(loadStudents, 250); });
  $("#s-missing").addEventListener("change", loadStudents);
  async function loadStudents() {
    try {
      const r = await api("GET", "/api/admin/students?q=" + encodeURIComponent($("#s-q").value));
      $("#s-count").textContent = `${r.total} students · ${r.no_location} without a location`;
      A.facs = r.students.map((x) => x.faculty).filter(Boolean);
      facReg(A.facs);
      const onlyMissing = $("#s-missing") && $("#s-missing").checked;
      const list = onlyMissing ? r.students.filter((s) => s.lat === null) : r.students;
      const tb = $("#s-rows"); tb.replaceChildren();
      if (!list.length) tb.append(el("tr", null, el("td", { colspan: "5", class: "empty" },
        onlyMissing ? "Every student has a location." : "No students found")));
      for (const s of list) {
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
  // Refresh whichever page is open after a student is saved or deleted (the editor is shared by
  // the Admin list and the Review queue).
  function afterStudentChange() {
    if (!$("#v-review").classList.contains("hidden")) loadReview();
    if (!$("#v-admin").classList.contains("hidden")) loadStudents();
  }
  function editStudent(s) {
    A.editing = s;
    const f = $("#f-student"); f.reset();
    $("#ed-title").textContent = s ? "Edit student" : "Add student";
    for (const k of ["student_no", "full_name", "residence", "faculty", "field", "group_name", "course", "phone", "tutor", "professor", "address", "landlord", "housing", "lat", "lon", "notes"])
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
    for (const k of ["student_no", "full_name", "residence", "faculty", "field", "group_name", "course", "phone", "tutor", "professor", "address", "landlord", "housing", "lat", "lon", "notes"]) body[k] = f[k].value;
    try {
      const r = await api("POST", "/api/admin/students", body);
      toast(r.result === "added" ? "Student added" : "Changes saved"); openDrawer(false); afterStudentChange();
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
      toast("Student deleted"); openDrawer(false); afterStudentChange();
    } catch (e) { toast(e.message); }
  });
  $("#b-export").addEventListener("click", async () => {
    const b = $("#b-export"); if (b.dataset.busy) return; b.dataset.busy = "1";
    try {
      const r = await fetch("/api/admin/export", { credentials: "same-origin" });
      if (!r.ok) throw new Error("Export failed (" + r.status + ")");
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = el("a", { href: url, download: "ijara_talabalari.xlsx" });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { toast(e.message || "Couldn't export"); }
    finally { b.dataset.busy = ""; }
  });

  $("#b-template").addEventListener("click", () => {
    const csv = "﻿student_no,full_name,residence,faculty,field,group_name,course,phone,tutor,professor,address,landlord,housing,lat,lon,notes\nST-001,Karimov Aziz,\"Andijon viloyati, Paxtaobod tumani\",Transport and logistics,Logistics,TL-21,1,+998 90 123 45 67,Alijonov Ismoiljon,Prof. Soliyev +998901112233,\"Bobur shoh ko'chasi, 54\",Dadaxonov Nasriddin +998907738383,ko'p qavatli,40.78361,72.34452,\n";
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
  // ---- importing the institute's QR roster: read the QR images (the student's location)
  // straight out of the .xlsx and turn them into map coordinates, all in the browser.
  async function inflateRaw(bytes) {
    if (!NATIVE_DS) throw new Error("This browser can't unzip the file");
    const ds = new NATIVE_DS("deflate-raw"), w = ds.writable.getWriter();
    w.write(bytes); w.close();
    const chunks = [], r = ds.readable.getReader();
    for (;;) { const { done, value } = await r.read(); if (done) break; chunks.push(value); }
    let n = 0; for (const c of chunks) n += c.length;
    const out = new Uint8Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }
  // Minimal ZIP reader (central directory), inflating only the entries we want.
  async function unzipXlsx(ab, want) {
    const b = new Uint8Array(ab), dv = new DataView(ab);
    let eocd = -1;
    for (let i = b.length - 22; i >= 0 && i > b.length - 22 - 65536; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("Not a valid .xlsx file");
    let off = dv.getUint32(eocd + 16, true); const count = dv.getUint16(eocd + 10, true);
    const files = {};
    const td = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
      const fnl = dv.getUint16(off + 28, true), efl = dv.getUint16(off + 30, true), cml = dv.getUint16(off + 32, true);
      const lho = dv.getUint32(off + 42, true);
      const name = td.decode(b.subarray(off + 46, off + 46 + fnl));
      off += 46 + fnl + efl + cml;
      if (!want(name)) continue;
      const lfnl = dv.getUint16(lho + 26, true), lefl = dv.getUint16(lho + 28, true);
      const dstart = lho + 30 + lfnl + lefl, raw = b.subarray(dstart, dstart + csize);
      files[name] = method === 0 ? raw.slice() : await inflateRaw(raw);
    }
    return files;
  }
  async function decodeQrPng(bytes) {
    if (!window.jsQR) await loadScript("/static/vendor/jsQR.js");
    const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    for (const scale of [2, 3, 4]) {
      const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
      const cv = el("canvas"); cv.width = w; cv.height = h;
      const cx = cv.getContext("2d"); cx.imageSmoothingEnabled = false; cx.drawImage(bmp, 0, 0, w, h);
      const res = window.jsQR(cx.getImageData(0, 0, w, h).data, w, h);
      if (res && res.data) { bmp.close && bmp.close(); return res.data; }
    }
    bmp.close && bmp.close();
    return null;
  }
  function coordsFromLink(t) {
    if (!t) return null;
    const m = /[?&](?:q|ll|daddr|destination)=(-?\d{1,3}\.\d+)[,%2C+\s]+(-?\d{1,3}\.\d+)/i.exec(t)
      || /@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(t)
      || /(-?\d{1,2}\.\d{3,}),\s*(-?\d{2,3}\.\d{3,})/.exec(t);
    if (!m) return null;
    const lat = +m[1], lon = +m[2];
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  }
  // Map each data row (0-based Excel row) to coordinates decoded from its QR image.
  async function rosterCoords(file) {
    const files = await unzipXlsx(await file.arrayBuffer(),
      (n) => /^xl\/drawings\/drawing\d+\.xml$/.test(n) || /^xl\/drawings\/_rels\//.test(n) || /^xl\/media\//.test(n));
    const td = new TextDecoder();
    const byRow = new Map(); const linkCache = new Map();
    for (const name of Object.keys(files)) {
      const dm = /^xl\/drawings\/(drawing\d+)\.xml$/.exec(name); if (!dm) continue;
      const xml = td.decode(files[name]);
      const rels = files[`xl/drawings/_rels/${dm[1]}.xml.rels`];
      const relMap = {};
      if (rels) for (const r of td.decode(rels).matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g)) relMap[r[1]] = r[2].replace(/^\.\.\//, "xl/");
      for (const a of xml.split("<xdr:oneCellAnchor>").slice(1)) {
        const row = /<xdr:row>(\d+)<\/xdr:row>/.exec(a.split("</xdr:from>")[0] || "");
        const embed = /r:embed="([^"]+)"/.exec(a);
        if (!row || !embed) continue;
        const r0 = +row[1], media = relMap[embed[1]];
        if (byRow.has(r0) || !media || !files[media]) continue;
        if (!linkCache.has(media)) linkCache.set(media, await decodeQrPng(files[media]).catch(() => null));
        const link = linkCache.get(media); if (!link) continue;
        const co = coordsFromLink(link);
        // Coordinates straight from the QR, or the short link for the server to resolve.
        byRow.set(r0, co || { link });
      }
    }
    return byRow;
  }
  const norm = (s) => String(s == null ? "" : s).toLowerCase().replace(/[\s\n._'`’‘]/g, "");
  // The official roster may have Latin or Cyrillic headers, so match both scripts.
  const isHeaderCell = (c) => { const n = norm(c); return n.includes("fish") || n.includes("фиш") || n.includes("fakultet") || n.includes("факультет"); };
  function isRosterFormat(rows) { return rows.slice(0, 6).some((r) => Array.isArray(r) && r.some(isHeaderCell)); }
  const headerIndex = (rows) => rows.findIndex((r) => Array.isArray(r) && r.some(isHeaderCell));
  function autoStudentId(name, group) {
    const s = norm(name) + "|" + norm(group);
    let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return "A" + h.toString(36).toUpperCase();
  }
  // Map the roster's columns by header text (Latin OR Cyrillic) so the institute's file
  // imports whatever order its columns are in, and nothing (group, course…) is lost.
  function rosterColMap(headerRow) {
    const H = (headerRow || []).map(norm);
    const one = (...pats) => { for (let i = 0; i < H.length; i++) if (pats.some((p) => H[i].includes(p))) return i; return -1; };
    const many = (...pats) => H.map((h, i) => [h, i]).filter(([h]) => pats.some((p) => h.includes(p))).map(([, i]) => i);
    return {
      no:         one("№", "т/р", "номер"),
      full_name:  one("fish", "фиш"),
      residence:  many("doimiyyashash", "yashash", "яшаш"),              // permanent home region + MFY
      faculty:    one("fakultet", "факультет"),
      field:      one("nalish", "налиш", "yonalish"),
      course:     one("kurs", "курс"),
      group_name: one("guruh", "гуруҳ", "гурух"),
      phone:      one("telefon", "телефон", "raqam", "рақам"),
      address:    many("ijaradaturgan", "ижарадатурган").length ? many("ijaradaturgan", "ижарадатурган") : [one("manzil", "address", "turarjoy")].filter((i) => i >= 0),
      housing:    one("toifa", "тоифа", "hovli", "qavatli"),
      tutor:      one("tyutor", "tutor", "тютор", "mentor"),
      professor:  one("professor", "профессор", "oqituvchi"),
      landlord:   one("uyegasi", "ijarabergan", "landlord"),
    };
  }
  // Build canonical import rows from the official roster, filling lat/lon from the QR codes
  // (or carrying the short link for the server to resolve).
  async function buildRosterImport(file, allRows) {
    const coords = await rosterCoords(file).catch(() => new Map());
    const hi = Math.max(0, headerIndex(allRows));
    const cm = rosterColMap(allRows[hi] || []);
    const header = ["student_no", "full_name", "residence", "faculty", "field", "group_name", "course", "phone", "tutor", "professor", "address", "landlord", "housing", "lat", "lon", "maplink"];
    const out = [header]; let withCoords = 0, links = 0, people = 0;
    const noCol = cm.no >= 0 ? cm.no : 0;
    const nameCol = cm.full_name >= 0 ? cm.full_name : 1;
    const cell = (r, i) => (i >= 0 && r[i] != null ? String(r[i]).trim() : "");
    const join = (r, idxs) => (idxs || []).map((i) => cell(r, i)).filter(Boolean).join(", ");
    for (let k = hi + 1; k < allRows.length; k++) {
      const r = allRows[k]; if (!Array.isArray(r)) continue;
      // Only numbered rows are students; the title, header and dean/deputy signature rows
      // have no sequence number in the first column.
      if (!/^\d+$/.test(cell(r, noCol))) continue;
      const name = cell(r, nameCol);
      if (!name || norm(name).length < 2) continue;
      people++;
      const co = coords.get(k);                                   // anchor row == array index (both 0-based Excel rows)
      if (co && co.lat != null) withCoords++;
      else if (co && co.link) links++;
      const group = cell(r, cm.group_name), course = cell(r, cm.course);
      out.push([autoStudentId(name, group || course), name, join(r, cm.residence), cell(r, cm.faculty), cell(r, cm.field),
        group, course, cell(r, cm.phone), cell(r, cm.tutor), cell(r, cm.professor), join(r, cm.address), cell(r, cm.landlord), cell(r, cm.housing),
        co && co.lat != null ? co.lat : "", co && co.lat != null ? co.lon : "", co && co.link ? co.link : ""]);
    }
    return { rows: out, withCoords, links, people };
  }

  $("#b-import").addEventListener("click", async () => {
    const file = fileIn.files[0], out = $("#i-result");
    if (!file) { toast("Choose a file first"); return; }
    if (file.size > 10e6) { toast("That file is larger than 10 MB"); return; }
    const btn = $("#b-import"); if (btn.dataset.busy) return; btn.dataset.busy = "1";
    show(out); out.replaceChildren(el("span", { class: "muted" }, "Reading the file…"));
    try {
      let rows = await readRows(file), note = null;
      let built = null;
      if (/\.(xlsx|xlsm)$/i.test(file.name) && isRosterFormat(rows)) {
        out.replaceChildren(el("span", { class: "muted" }, "Reading QR locations…"));
        built = await buildRosterImport(file, rows);
        rows = built.rows;
      }
      const r = await api("POST", "/api/admin/import", { filename: file.name, rows });
      const pending = r.pending_links || 0;
      if (built) {
        const placed = built.people - (r.flagged || 0);
        const manual = (r.flagged || 0) - pending;
        note = `Placed ${placed} of ${built.people} student locations straight from the QR codes` +
          (pending > 0 ? ` · ${pending} more have a QR link still to resolve` : "") +
          (manual > 0 ? ` · ${manual} need a location added by hand` : "") + ".";
      }
      let tutorNote = null;
      if (r.tutors_total) {
        tutorNote = `Distributed to tutors by name: ${r.tutors_matched} of ${r.tutors_total} named tutors have an account` +
          (r.tutors_matched < r.tutors_total ? " — add the rest under Staff accounts and their students appear automatically." : ".");
      }
      out.replaceChildren(...[
        el("b", null, `${r.added} added · ${r.updated} updated · ${r.error_count} with problems`),
        note ? el("p", { class: "muted fine" }, note) : null,
        tutorNote ? el("p", { class: "muted fine" }, icon("users"), " " + tutorNote) : null,
        r.errors.length ? el("ul", null, r.errors.map((x) => el("li", null, x))) : null].filter(Boolean));
      show(out); toast("Import finished"); loadStudents();
      if (pending > 0) resolveLocations();   // follow the QR short links in the background, a batch at a time
    } catch (e) { out.replaceChildren(el("span", { class: "err" }, e.message || "Couldn't read that file. Use .xlsx or .csv.")); show(out); }
    finally { btn.dataset.busy = ""; }
  });

  // Follow stored QR short links into coordinates, a small batch per request (keeps each call
  // within Cloudflare's limits), looping until none are left. Safe to run anytime.
  let resolving = false;
  async function resolveLocations() {
    if (resolving) return; resolving = true;
    const box = $("#i-resolve"), btn = $("#b-resolve");
    if (btn) btn.disabled = true;
    show(box); box.replaceChildren(el("span", { class: "muted" }, el("span", { class: "spin" }), " Reading QR locations…"));
    let total = 0;
    try {
      for (let i = 0; i < 400; i++) {                 // hard safety cap on loops
        const r = await api("POST", "/api/admin/resolve-locations", { batch: 8 });
        total += r.resolved || 0;
        box.replaceChildren(el("span", null, r.remaining > 0 ? el("span", { class: "spin" }) : icon("circle-check"),
          ` ${total} location${total === 1 ? "" : "s"} found` + (r.remaining > 0 ? ` · ${r.remaining} left…` : " · done")));
        if (!r.remaining || (!r.attempted)) break;
      }
      if (total) { loadStudents(); }
    } catch (e) {
      box.replaceChildren(el("span", { class: "err" }, "Couldn't resolve locations: " + (e.message || "")));
    } finally { resolving = false; if (btn) btn.disabled = false; }
  }
  $("#b-resolve").addEventListener("click", resolveLocations);

  // Show the groups field for a tutor, the faculties field for a dean/responsible person.
  function syncRoleFields() {
    const r = $("#uf-role").value, dean = r === "dekan" || r === "masul";
    show($("#uf-groups-f"), r === "tyutor"); show($("#uf-faculties-f"), dean);
  }
  $("#uf-role").addEventListener("change", syncRoleFields); syncRoleFields();
  $("#f-user").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      await api("POST", "/api/admin/users", { full_name: f.full_name.value, tg_id: f.tg_id.value, role: f.role.value, groups: f.groups.value, faculties: f.faculties.value });
      f.reset(); syncRoleFields(); toast("Staff added"); loadUsers();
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
            try { await api("POST", `/api/admin/users/${u.id}/${action}`); toast("Done"); loadUsers(); }
            catch (e) { toast(e.message); } } }, icon(ic), label);
          return b;
        };
        const status = !u.active ? el("span", { class: "warn-text" }, icon("ban"), "Disabled")
          : u.last_login ? el("span", { class: "ok-text" }, icon("shield-check"), "Active")
          : el("span", { class: "muted" }, "Not signed in yet");
        // Telegram ID cell, with inline edit
        const tgcell = el("td");
        const showTg = () => tgcell.replaceChildren(
          el("div", { class: "keys" }, el("code", { class: "notranslate" }, String(u.tg_id || "—")),
            u.tg_username ? el("small", { class: "muted notranslate" }, "@" + u.tg_username) : null),
          el("button", { class: "btn sm quiet", type: "button", onclick: editTg }, icon("pencil"), "Edit"));
        const editTg = () => {
          const inp = el("input", { value: u.tg_id || "", placeholder: "123456789", inputmode: "numeric" });
          const save = async () => { try { await api("POST", `/api/admin/users/${u.id}/tgid`, { tg_id: inp.value }); u.tg_id = inp.value.replace(/[^0-9]/g, ""); toast("Saved"); loadUsers(); } catch (e) { toast(e.message); } };
          inp.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); if (e.key === "Escape") showTg(); });
          tgcell.replaceChildren(el("div", { class: "groups-edit" }, inp, el("button", { class: "btn sm primary", type: "button", onclick: save }, "Save")));
          inp.focus();
        };
        showTg();
        // "Covers" cell: groups for a tutor, faculties for a dean/responsible, everyone for a rektor.
        const gcell = el("td");
        const dean = u.role === "dekan" || u.role === "masul";
        const scopeAction = dean ? "faculties" : "groups";
        const scopeVals = () => (dean ? (u.faculties || []) : (u.groups || []));
        const showScope = () => {
          if (roleIsAdmin(u.role)) { gcell.replaceChildren(el("span", { class: "muted" }, "Every student")); return; }
          gcell.replaceChildren(el("div", { class: "keys notranslate" }, scopeVals().length ? scopeVals().join(", ") : el("span", { class: "muted" }, "—")),
            el("button", { class: "btn sm quiet", type: "button", onclick: editScope }, icon("pencil"), "Edit"));
        };
        const editScope = () => {
          const inp = el("input", { value: scopeVals().join(", "), placeholder: dean ? "Energy, Construction" : "TL-21, TL-22" });
          const saveS = async () => { try { const x = await api("POST", `/api/admin/users/${u.id}/${scopeAction}`, { [scopeAction]: inp.value }); u[scopeAction] = x[scopeAction]; toast("Saved"); showScope(); } catch (e) { toast(e.message); } };
          inp.addEventListener("keydown", (e) => { if (e.key === "Enter") saveS(); if (e.key === "Escape") showScope(); });
          gcell.replaceChildren(el("div", { class: "groups-edit" }, inp, el("button", { class: "btn sm primary", type: "button", onclick: saveS }, "Save")));
          inp.focus();
        };
        showScope();
        const roleSel = el("select", { class: "role-sel notranslate", disabled: u.id === ME.id ? "" : false, title: u.id === ME.id ? "You can't change your own role" : "Role",
          onchange: async () => { try { await api("POST", `/api/admin/users/${u.id}/role`, { role: roleSel.value }); loadUsers(); } catch (e) { toast(e.message); loadUsers(); } } },
          ...["tyutor", "dekan", "masul", "rektor"].map((rv) => el("option", { value: rv, selected: (u.role === rv || (rv === "rektor" && u.role === "admin") || (rv === "tyutor" && u.role === "staff")) ? "" : false }, roleLabel(rv))));
        const roleCell = el("td", null, roleSel);
        tb.append(el("tr", null,
          el("td", null, el("div", { class: "person" }, avatar(who, "", hueFor(u.username)),
            el("div", null, el("b", { class: "notranslate" }, who), u.last_login ? el("small", null, "Last in " + relTime(u.last_login)) : null))),
          roleCell, gcell, tgcell, el("td", null, status),
          el("td", { class: "td-actions" }, el("div", { class: "row end" },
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
  // ------------------------------------------------------------ home dashboard
  function greeting() {
    const h = new Date().getHours();
    return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  }
  function statCard(ic, tone, value, label) {
    return el("div", { class: "hcard" }, el("span", { class: "ic " + tone }, icon(ic)), el("b", null, String(value)), el("small", null, label));
  }
  async function initHome() {
    show($("#v-home"));
    $("#home-greet").replaceChildren(greeting(), el("span", { class: "notranslate" }, ", " + (ME.full_name || ME.username)));
    const mine = $("#home-mine"); mine.replaceChildren(el("div", { class: "hcard skel" }), el("div", { class: "hcard skel" }));
    try {
      const r = await api("GET", "/api/me/profile?period=30");
      const assigned = r.students.length, visited = r.distinct_visited;
      mine.replaceChildren(
        statCard("circle-check", "green", visited, amAdmin() ? "Students you visited" : "Of your students, visited"),
        statCard("map-pin", "blue", r.visit_count, "Visits in 30 days"),
        statCard("users", "violet", assigned, "Your students"));
      const pct = assigned ? Math.round((visited / assigned) * 100) : 0;
      $("#home-bar").style.width = pct + "%";
      $("#home-progress").textContent = assigned ? `${visited} of ${assigned} visited · ${pct}%` : "No students assigned to your groups yet.";
      show($("#home-progress-box"), assigned > 0);
      const rec = $("#home-recent"); rec.replaceChildren();
      if (!r.visits.length) rec.append(el("li", { class: "muted" }, "No visits yet. Open the map and go say hello."));
      for (const v of r.visits.slice(0, 8)) rec.append(visitFeedRow(v));
    } catch (_) { mine.replaceChildren(el("p", { class: "muted" }, "Couldn't load your stats.")); }

    if (amAdmin()) {
      show($("#home-admin"));
      try {
        const s = await api("GET", "/api/admin/stats");
        renderLeaderboard($("#home-tutors"), s, 12);
      } catch (_) {}
    } else show($("#home-admin"), false);
  }

  // The institute leaderboard: everyone who visits students, ranked by proof-backed visits
  // (a visit counts only with a photo, a star rating and a note). Shown to the rektor.
  function renderLeaderboard(board, s, limit) {
    board.replaceChildren();
    const rows = (s.leaderboard || s.tutors || []);
    if (!rows.length) { board.append(el("li", { class: "muted" }, "No staff yet.")); return; }
    const max = Math.max(1, ...rows.map((t) => t.qualified || 0));
    rows.slice(0, limit).forEach((t, i) => {
      const pct = Math.round(((t.qualified || 0) / max) * 100);
      const medal = i < 3 ? ["#d4af37", "#9aa3ad", "#b06a39"][i] : null;
      const rank = el("span", { class: "lb-rank" + (medal ? " medal" : "") }, String(i + 1));
      if (medal) rank.style.background = medal;
      board.append(el("li", null, rank,
        avatar(t.name, "", hueFor(t.name)),
        el("div", { class: "grow" },
          el("b", { class: "notranslate" }, t.name),
          el("small", null, el("span", { class: "role-tag notranslate" }, roleLabel(t.role)),
            (t.scope && t.scope.length) ? el("span", { class: "notranslate" }, " · " + t.scope.join(", ")) : null),
          el("div", { class: "mini-bar" }, el("i", { style: { width: pct + "%" } }))),
        el("div", { class: "tally" }, el("b", null, String(t.qualified || 0)),
          el("small", null, (t.visits || 0) > (t.qualified || 0) ? `${t.visits} logged` : "verified"))));
    });
  }

  function visitFeedRow(v) {
    return el("li", null, icon("circle-check"),
      el("div", { class: "grow" },
        el("b", { class: "notranslate" }, v.full_name || "—"),
        el("small", null, [v.group_name, relTime(v.at)].filter(Boolean).join(" · ")),
        v.note ? el("small", { class: "note" }, v.note) : null),
      el("div", { class: "vmeta" },
        v.rating ? starRow(v.rating) : null,
        v.photos ? el("span", { class: "phcount" }, icon("image"), String(v.photos)) : null));
  }

  // a small read-only star row (1–5)
  function starRow(n) {
    const w = el("span", { class: "stars sm", title: n + "/5" });
    for (let i = 1; i <= 5; i++) w.append(el("span", { class: "star" + (i <= n ? " on" : "") }, icon(i <= n ? "star-fill" : "star")));
    return w;
  }

  // ------------------------------------------------------------ navigation + boot
  function applyTgTheme() {
    try { if (!localStorage.getItem("sv_theme") && TGB.colorScheme) document.documentElement.setAttribute("data-theme", TGB.colorScheme); } catch (_) {}
  }
  function setNav(view) {
    document.body.dataset.view = view;
    const top = { home: "#n-home", map: "#n-map", review: "#n-review", admin: "#n-admin" };
    $$("#topbar .seg a").forEach((a) => a.classList.remove("on"));
    if (top[view] && $(top[view])) $(top[view]).classList.add("on");
    show($("#tabbar"));
    show($("#t-review"), ME && ME.can_review);
    show($("#t-admin"), amAdmin());
    const tab = { home: "#t-home", map: "#t-map", review: "#t-review", admin: "#t-admin", profile: "#t-profile" };
    $$("#tabbar a").forEach((a) => a.classList.remove("on"));
    if (tab[view] && $(tab[view])) $(tab[view]).classList.add("on");
  }

  // Tile loading happens asynchronously inside the renderer; when it fails (a bad Range
  // response, a broken DecompressionStream) the error only reaches the console, which is
  // invisible in the Telegram webview. Capture the first map-related error so the notice
  // can show it, turning a silently-blank map into something diagnosable.
  function captureMapErrors() {
    // iOS WebKit (Telegram's in-app webview) can hang inside the streaming gzip decoder
    // the tile renderer uses — the promise never resolves or rejects, so the map stays
    // blank with nothing logged. The renderer falls back to a bundled pure-JS gzip
    // decoder whenever the native one is absent, so hide the native one to force it.
    try { globalThis.DecompressionStream = undefined; } catch (_) {}
    // iOS WebKit (Telegram's in-app webview) mishandles HTTP Range requests on cached
    // assets, so the renderer's per-tile range reads of the map file silently fail. Fetch
    // the whole file once and answer every range read from an in-memory copy, so tile
    // reads never touch the network again. The browser HTTP cache keeps the one download.
    try {
      const of = window.fetch.bind(window);
      let bufP = null;
      const loadBuf = () => {
        if (bufP) return bufP;
        bufP = (async () => {
          const cached = await mapCache.get(MAP_KEY).catch(() => null);
          if (cached) return new Uint8Array(cached);           // instant: already on this device
          mapLoading(true);
          try {
            const r = await of("/map.pmtiles", { credentials: "same-origin" });
            if (!r.ok) throw new Error("map file HTTP " + r.status);
            const ab = await r.arrayBuffer();
            mapCache.put(MAP_KEY, ab).catch(() => {});          // keep it for next time
            return new Uint8Array(ab);
          } finally { mapLoading(false); }
        })().catch((e) => { bufP = null; mapLoading(false); if (!MAP_TILE_ERR) { MAP_TILE_ERR = "tiles: " + (e && e.message || e); try { showNomap(); } catch (_) {} } throw e; });
        return bufP;
      };
      window.fetch = function (input, init) {
        const url = (typeof input === "string" ? input : (input && input.url)) || "";
        const method = ((init && init.method) || (input && input.method) || "GET").toUpperCase();
        if (method !== "GET" || !/map\.pmtiles(\?|$)/.test(url)) return of(input, init);
        let range = "";
        try {
          const h = (init && init.headers) || (input && input.headers);
          range = h ? (h.get ? h.get("range") : new Headers(h).get("range")) || "" : "";
        } catch (_) {}
        return loadBuf().then((buf) => {
          let start = 0, end = buf.length - 1, status = 200, partial = false;
          const mm = /bytes=(\d+)-(\d*)/.exec(range);
          if (mm) { start = +mm[1]; end = mm[2] ? Math.min(+mm[2], buf.length - 1) : buf.length - 1; status = 206; partial = true; }
          const slice = buf.slice(start, end + 1);
          const headers = { "content-type": "application/octet-stream", "content-length": String(slice.length), "accept-ranges": "bytes" };
          if (partial) headers["content-range"] = "bytes " + start + "-" + end + "/" + buf.length;
          return new Response(slice, { status, headers });
        });
      };
    } catch (_) {}
    const rel = /pmtiles|protomaps|decompress|gunzip|gzip|\btile\b|zxy|range|FetchSource|DecompressionStream|Failed to fetch/i;
    const note = (src, raw, extra) => {
      const msg = String(raw == null ? "" : (raw.message || raw));
      const hay = (msg + " " + (extra || "")).trim();
      if (MAP_TILE_ERR || !rel.test(hay)) return;
      MAP_TILE_ERR = src + ": " + msg.slice(0, 180);
      try { showNomap(); } catch (_) {}
    };
    const oe = console.error.bind(console);
    console.error = function () { try { note("render", Array.prototype.join.call(arguments, " ")); } catch (_) {} return oe.apply(null, arguments); };
    addEventListener("unhandledrejection", (e) => { const r = e && e.reason; note("async", r, r && r.stack); });
    addEventListener("error", (e) => { const er = e && e.error; note("load", er || (e && e.message), (er && er.stack) || (e && e.filename)); });
  }

  async function boot() {
    applyTgTheme();
    captureMapErrors();
    let me;
    try { me = await api("GET", "/api/me"); } catch (_) { tgLogin(); return; }
    ME = me;
    try {
      const r = await fetch("/map.pmtiles", { method: "HEAD", credentials: "same-origin" });
      HAS_MAP = r.ok;
      if (!r.ok) MAP_DIAG = "map file HTTP " + r.status;
    } catch (e) { MAP_DIAG = "map file unreachable: " + (e && e.message || e); }
    // The map file is served with Range support, so protomaps can read it directly.
    // The service worker is only a caching optimization — don't require it (it fails
    // in Telegram's in-app webview on iOS, which would otherwise hide the map).
    if (HAS_MAP) {
      if (!window.protomapsL) { HAS_MAP = false; MAP_DIAG = "map renderer not loaded"; }
      mapHelperReady().catch(() => {});
    }
    $$(".app-name").forEach((e) => (e.textContent = me.app_name));
    document.title = me.app_name;
    TGB.ready(); TGB.expand();
    show($("#v-login"), false); show($("#topbar"));
    $("#me-avatar").replaceWith(Object.assign(avatar(me.full_name || me.username, "", hueFor(me.username)), { id: "me-avatar" }));
    $("#me-name").textContent = me.full_name || me.username; $("#me-role").textContent = roleLabel(me.role);
    show($("#n-admin"), roleIsAdmin(me.role));
    show($("#n-review"), me.can_review);
    const path = location.pathname;
    const view = path === "/map" ? "map" : path === "/profile" ? "profile"
      : (path === "/admin" && roleIsAdmin(me.role)) ? "admin"
      : (path === "/review" && me.can_review) ? "review" : "home";
    setNav(view);
    if (me.can_review && view !== "review") refreshReviewBadge();
    if (view === "profile") initProfile();
    else if (view === "admin") initAdmin();
    else if (view === "review") initReview();
    else if (view === "map") initNearby();
    else initHome();
  }
  boot();
})();
