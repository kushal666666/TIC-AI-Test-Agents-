// Loaded in <head> (blocking) so the right theme is applied before first paint: no flash.
(function () {
  "use strict";
  var KEY = "aibt_theme", mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function pref() { try { return localStorage.getItem(KEY) || "auto"; } catch (e) { return "auto"; } }
  function resolve(p) { return p === "auto" ? (mq && mq.matches ? "dark" : "light") : p; }
  function apply(p) {
    var h = document.documentElement;
    h.setAttribute("data-theme", resolve(p));
    h.setAttribute("data-theme-pref", p);
  }
  apply(pref());
  if (mq && mq.addEventListener) mq.addEventListener("change", function () { if (pref() === "auto") apply("auto"); });
  window.Theme = {
    get: pref,
    set: function (p) {
      var h = document.documentElement;
      h.classList.add("theme-anim");
      try { localStorage.setItem(KEY, p); } catch (e) {}
      apply(p);
      setTimeout(function () { h.classList.remove("theme-anim"); }, 500);
    },
    cycle: function () { var o = ["light", "dark", "auto"]; this.set(o[(o.indexOf(pref()) + 1) % 3]); }
  };
})();
