// Applies the person's saved theme before the page renders, so there's no flash.
try { var t = localStorage.getItem("sv_theme"); if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t); } catch (e) {}
