// Minimal Telegram Mini App bridge — self-hosted, so the app loads no third-party script and keeps
// its strict Content-Security-Policy. It reads the signed launch data Telegram puts in the URL
// fragment, and talks to the Telegram host over the three transports Telegram clients use.
(function () {
  "use strict";
  var W = window;

  function parseLaunch() {
    // Telegram puts launch params in location.hash on first open. We also stash them, because the
    // app's own router replaces the URL (dropping the hash) as the person moves between pages.
    var raw = "";
    try {
      var h = (location.hash || "").replace(/^#/, "");
      if (h && h.indexOf("tgWebAppData") !== -1) raw = h;
    } catch (e) {}
    if (!raw) { try { raw = sessionStorage.getItem("sv_tg_launch") || ""; } catch (e) {} }
    else { try { sessionStorage.setItem("sv_tg_launch", raw); } catch (e) {} }
    if (!raw) return null;
    try { return new URLSearchParams(raw); } catch (e) { return null; }
  }

  var lp = parseLaunch();
  var initData = lp ? (lp.get("tgWebAppData") || "") : "";
  var user = null, theme = null, platform = lp ? (lp.get("tgWebAppPlatform") || "") : "";
  if (initData) { try { user = JSON.parse(new URLSearchParams(initData).get("user") || "null"); } catch (e) {} }
  if (lp) { try { theme = JSON.parse(lp.get("tgWebAppThemeParams") || "null"); } catch (e) {} }

  // Guess the host colour scheme from the theme background, so we can match it when the person is on "system".
  var colorScheme = null;
  if (theme && typeof theme.bg_color === "string" && /^#?[0-9a-f]{6}$/i.test(theme.bg_color)) {
    var n = parseInt(theme.bg_color.replace("#", ""), 16);
    var lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
    colorScheme = lum < 128 ? "dark" : "light";
  }

  function postEvent(type, data) {
    data = data || {};
    try {
      if (W.TelegramWebviewProxy && W.TelegramWebviewProxy.postEvent) return W.TelegramWebviewProxy.postEvent(type, JSON.stringify(data));
      if (W.external && typeof W.external.notify === "function") return W.external.notify(JSON.stringify({ eventType: type, eventData: data }));
      if (W.parent && W.parent !== W) W.parent.postMessage(JSON.stringify({ eventType: type, eventData: data }), "https://web.telegram.org");
    } catch (e) {}
  }

  var inTelegram = !!initData || !!W.TelegramWebviewProxy || !!(W.external && W.external.notify) || /Telegram/i.test(navigator.userAgent || "");

  W.TG = {
    inTelegram: inTelegram,
    initData: initData,
    user: user,
    platform: platform,
    colorScheme: colorScheme,
    ready: function () { postEvent("web_app_ready"); },
    expand: function () { postEvent("web_app_expand"); },
    setHeaderColor: function (c) { postEvent("web_app_set_header_color", { color: c }); },
    setBackgroundColor: function (c) { postEvent("web_app_set_background_color", { color: c }); },
    haptic: function (style) { postEvent("web_app_trigger_haptic_feedback", { type: "impact", impact_style: style || "light" }); },
    notification: function (type) { postEvent("web_app_trigger_haptic_feedback", { type: "notification", notification_type: type || "success" }); },
    // Stop the pull-down gesture from minimising/closing the app, so scrolling a long page works.
    disableSwipes: function () { postEvent("web_app_setup_swipe_behavior", { allow_vertical_swipe: false }); },
    close: function () { postEvent("web_app_close"); }
  };

  // Tell Telegram we're alive, take the full height straight away (no grey gap), and keep the
  // pull-down gesture from closing the app while the person scrolls.
  W.TG.ready();
  W.TG.expand();
  W.TG.disableSwipes();
})();
