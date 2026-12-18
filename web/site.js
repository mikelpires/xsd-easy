/* xsd-easy.com: tabs of the tools, enlarged screenshots and the remembered language.
   The content is already in the page (Spanish at /, English at /en/); nothing here writes it. */
(function () {
  "use strict";
  var KEY = "xsdeasy.web.idioma";
  var lang = document.documentElement.lang === "en" ? "en" : "es";
  var BOT = /bot|crawl|spider|slurp|lighthouse|preview|facebookexternalhit|embedly/i.test(navigator.userAgent || "");
  function get() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function set(v) { try { localStorage.setItem(KEY, v); } catch (e) { /* storage unavailable */ } }

  /* Language: the one chosen with ES / EN; the first time on the home page, the one of the browser */
  var twin = document.querySelector('.lang a[data-lang="' + (lang === "es" ? "en" : "es") + '"]');
  Array.prototype.forEach.call(document.querySelectorAll(".lang a[data-lang]"), function (a) {
    a.addEventListener("click", function () { set(a.getAttribute("data-lang")); });
  });
  if (!BOT && twin) {
    var saved = get();
    var browser = /^es\b/i.test(String((navigator.languages && navigator.languages[0]) || navigator.language || "")) ? "es" : "en";
    var want = saved === "es" || saved === "en" ? saved : (location.pathname === "/" ? browser : null);
    if (want && want !== lang) { location.replace(twin.getAttribute("href") + location.hash); return; }
  }

  /* Tools: one panel at a time */
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".tbtn"));
  function pick(i, focus) {
    tabs.forEach(function (b, k) {
      var on = k === i;
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
      document.getElementById(b.getAttribute("aria-controls")).hidden = !on;
    });
    if (focus) tabs[i].focus();
  }
  tabs.forEach(function (b, i) {
    b.addEventListener("click", function () { pick(i); });
    b.addEventListener("keydown", function (e) {
      var k = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
      if (!k) return;
      e.preventDefault();
      pick((i + k + tabs.length) % tabs.length, true);
    });
  });

  /* Screenshots, full size */
  var lb = document.getElementById("lb");
  if (lb) {
    var img = document.getElementById("lbimg"), cap = document.getElementById("lbcap"), last = null;
    var close = function () { lb.hidden = true; if (last) last.focus(); };
    Array.prototype.forEach.call(document.querySelectorAll("img.zoomable"), function (im) {
      im.addEventListener("click", function () {
        last = document.activeElement;
        img.src = im.currentSrc || im.src; img.alt = im.alt; cap.textContent = im.alt;
        lb.hidden = false; document.getElementById("lbx").focus();
      });
    });
    document.getElementById("lbx").addEventListener("click", close);
    lb.addEventListener("click", function (e) { if (e.target === lb) close(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !lb.hidden) close(); });
  }
})();
