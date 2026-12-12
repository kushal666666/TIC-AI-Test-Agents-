(function () {
  "use strict";
  var API = "https://api.groq.com/openai/v1";
  var AGENTS = window.AGENTS, t = window.I18N.t;
  var $ = function (id) { return document.getElementById(id); };

  // ---------- constants ----------
  // Profile keys stay in English (they are what the agents read); labels are translated by index.
  var PROFILE_KEYS = ["Business name", "Owner name", "City / areas we serve", "What we sell", "Who buys from us", "Why customers choose us", "Main competitors", "How customers reach us", "Team size", "Monthly sales target (approx)", "Language of customers", "Brand tone", "Things we NEVER do or say", "GST registered", "Delivery, payment and return terms"];
  var AREA = { 3: 1, 12: 1, 14: 1 };
  var EXAMPLE = {
    "Business name": "Sri Lakshmi Textiles", "Owner name": "Lakshmi Devi",
    "City / areas we serve": "Vijayawada, Benz Circle, Governorpet",
    "What we sell": "Kanchi silk sarees (Rs 4,500-18,000), Pochampally cotton (Rs 1,200-3,500), Dress materials (Rs 800-2,000), Bridal sarees (Rs 15,000+), Blouse stitching (Rs 450)",
    "Who buys from us": "Women 25-55, B2C, wedding shoppers, repeat family customers",
    "Why customers choose us": "30 years of trust, genuine handloom, free fall-pico",
    "Main competitors": "Two large saree showrooms on MG Road",
    "How customers reach us": "Shop walk-in, WhatsApp, Instagram",
    "Team size": "6", "Monthly sales target (approx)": "Rs 12 lakh",
    "Language of customers": "Telugu, some Tenglish", "Brand tone": "Traditional, warm, respectful",
    "Things we NEVER do or say": "No 'cheapest in town', no fake discounts, no delivery date promises",
    "GST registered": "Yes",
    "Delivery, payment and return terms": "City delivery after owner confirms; exchange within 7 days with bill; no cash refund on sarees"
  };
  var REPLY_LANG = {
    te: "LANGUAGE: Reply in Telugu script (తెలుగు) unless the owner asks for another language. Keep brand names, product names and numbers in English where that is natural.",
    en: "LANGUAGE: Reply in simple English unless the owner asks for another language.",
    tg: "LANGUAGE: Reply in Tenglish (Telugu written in English letters) unless the owner asks for another language."
  };
  var APP_NOTES = "\n\nAPP NOTES (this chat runs in a simple web app):\n" +
    "- You have no web search, no code execution and no file tools here. Never claim to browse, check live sources or run code. If a task needs current facts, say 'please verify' and tell the owner what to check.\n" +
    "- Files the owner attaches arrive as text inside the message. Images, if any, arrive as images.\n" +
    "- Do all arithmetic step by step and re-check totals before answering.\n" +
    "- Write Telugu carefully and simply. If unsure of a Telugu word, use the common English word instead.\n" +
    "- Messages meant for the owner's customers must still follow the rule about using the customer's language.";
  var ICONS = {
    marketing: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg>',
    sales: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>',
    legal: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>',
    operations: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4M12 16h4M8 11h.01M8 16h.01"/></svg>'
  };
  function iconTile(a) { var d = document.createElement("span"); d.className = "ico"; d.innerHTML = ICONS[a.id] || ""; return d; }

  // ---------- storage + state ----------
  var store = {
    get: function (k) { try { return localStorage.getItem("aibt_" + k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem("aibt_" + k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem("aibt_" + k); } catch (e) {} }
  };
  var state = { key: "", user: null, model: store.get("model") || "", reply: store.get("reply") || "auto", profile: {}, agent: null, chats: {}, pending: [], busy: false, abort: null, models: [], bulk: null, view: "viewLogin" };
  function chatsKey() { return "chats:" + (state.user ? state.user.email : ""); }
  function loadChats() { try { state.chats = JSON.parse(store.get(chatsKey()) || "{}"); } catch (e) { state.chats = {}; } }
  function saveChats() {
    var slim = {};
    Object.keys(state.chats).forEach(function (k) {
      slim[k] = state.chats[k].slice(-30).map(function (m) { return { role: m.role, content: typeof m.content === "string" ? m.content : m.display || "[image]", display: m.display, text: m.text }; });
    });
    store.set(chatsKey(), JSON.stringify(slim));
  }

  // ---------- safe markdown ----------
  function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function inline(s) {
    s = esc(s);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
    return s;
  }
  function cells(line) { return line.trim().replace(/^\||\|$/g, "").split("|").map(function (c) { return c.trim(); }); }
  function md(text) {
    var lines = text.replace(/\r/g, "").split("\n"), out = [], i = 0;
    while (i < lines.length) {
      var l = lines[i];
      if (/^```/.test(l)) {
        var buf = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++; out.push("<pre>" + esc(buf.join("\n")) + "</pre>"); continue;
      }
      if (/^\s*\|/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        var head = cells(l); i += 2; var rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
        out.push("<table><thead><tr>" + head.map(function (c) { return "<th>" + inline(c) + "</th>"; }).join("") + "</tr></thead><tbody>" +
          rows.map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + inline(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table>");
        continue;
      }
      var h = l.match(/^(#{1,4})\s+(.*)/);
      if (h) { out.push("<p><strong>" + inline(h[2]) + "</strong></p>"); i++; continue; }
      if (/^\s*[-*]\s+/.test(l)) {
        var li = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) li.push("<li>" + inline(lines[i++].replace(/^\s*[-*]\s+/, "")) + "</li>");
        out.push("<ul>" + li.join("") + "</ul>"); continue;
      }
      if (/^\s*\d+[.)]\s+/.test(l)) {
        var ol = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) ol.push("<li>" + inline(lines[i++].replace(/^\s*\d+[.)]\s+/, "")) + "</li>");
        out.push("<ol>" + ol.join("") + "</ol>"); continue;
      }
      if (l.trim() === "") { i++; continue; }
      var para = [];
      while (i < lines.length && lines[i].trim() !== "" && !/^(```|\s*\||\s*[-*]\s+|\s*\d+[.)]\s+|#{1,4}\s)/.test(lines[i])) para.push(lines[i++]);
      if (!para.length) { para.push(lines[i++]); }
      out.push("<p>" + inline(para.join("\n")).replace(/\n/g, "<br>") + "</p>");
    }
    return out.join("");
  }

  // ---------- views + nav ----------
  var views = ["viewLogin", "viewChange", "viewSetup", "viewProfile", "viewChat", "viewAdmin"];
  function show(v) {
    state.view = v;
    views.forEach(function (x) { $(x).classList.toggle("hidden", x !== v); });
    $("btnSettings").classList.toggle("hidden", !state.user);
    renderNav(); window.scrollTo(0, 0);
    if (v === "viewLogin") observeReveal();
  }
  function navBtn(label, active, onclick, icon) {
    var b = document.createElement("button"); b.type = "button";
    if (icon) { var s = document.createElement("span"); s.innerHTML = icon; b.appendChild(s.firstChild); }
    b.appendChild(document.createTextNode(label));
    if (active) b.className = "active";
    b.onclick = onclick; $("nav").appendChild(b);
  }
  function renderNav() {
    $("nav").innerHTML = "";
    if (!state.user || state.user.mustChange) return;
    var v = state.view;
    if (state.user.role === "admin") navBtn(t("nav.admin"), v === "viewAdmin", openAdmin);
    navBtn(t("nav.profile"), v === "viewProfile", function () { show("viewProfile"); });
    AGENTS.forEach(function (a) { navBtn(t("agent." + a.id), v === "viewChat" && state.agent && state.agent.id === a.id, function () { openAgent(a.id); }, ICONS[a.id]); });
  }

  // ---------- landing ----------
  function renderLanding() {
    var box = $("agentCards"); box.innerHTML = "";
    AGENTS.forEach(function (a) {
      var c = document.createElement("div"); c.className = "tile surface";
      c.appendChild(iconTile(a));
      var h = document.createElement("h3"); h.textContent = t("agent." + a.id);
      var p = document.createElement("p"); p.textContent = t("agent." + a.id + ".d");
      c.appendChild(h); c.appendChild(p); box.appendChild(c);
    });
  }
  var io = null;
  function observeReveal() {
    var els = document.querySelectorAll(".reveal:not(.in)");
    if (!("IntersectionObserver" in window)) { els.forEach(function (e) { e.classList.add("in"); }); return; }
    if (!io) io = new IntersectionObserver(function (en) { en.forEach(function (x) { if (x.isIntersecting) { x.target.classList.add("in"); io.unobserve(x.target); } }); }, { threshold: 0.12 });
    els.forEach(function (e) { io.observe(e); });
  }

  // ---------- api + auth ----------
  async function api(method, path, body) {
    var res = await fetch(path, { method: method, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Tic": "1" }, body: body ? JSON.stringify(body) : undefined });
    var data = {}; try { data = await res.json(); } catch (e) {}
    if (!res.ok) { var err = new Error(data.error || ("Error " + res.status)); err.status = res.status; err.code = data.code; throw err; }
    return data;
  }
  function errText(e) { var k = "err." + e.code; var s = e.code ? t(k) : k; return s !== k ? s : t("err.generic", { m: e.message }); }
  function say(id, msg, cls) { var e = $(id); e.textContent = msg || ""; e.className = "status" + (cls ? " " + cls : ""); }
  function hasProfile() { return !!(state.profile["Business name"] && state.profile["What we sell"]); }

  async function afterLogin(me) {
    state.user = { email: me.email, role: me.role, mustChange: !!me.mustChange };
    state.profile = me.profile || {};
    loadChats(); buildProfileForm();
    if (state.user.mustChange) { show("viewChange"); return; }
    state.key = "";
    if (me.hasKey) { try { state.key = (await api("GET", "/api/key")).key || ""; } catch (e) {} }
    if (!state.key) { show("viewSetup"); return; }
    loadModels(!state.model);
    if (hasProfile()) openAgent(AGENTS[0].id); else show("viewProfile");
  }
  $("btnLogin").onclick = async function () {
    say("loginStatus", t("login.checking"));
    try {
      await api("POST", "/api/login", { email: $("loginEmail").value, password: $("loginPass").value });
      $("loginPass").value = ""; say("loginStatus", "");
      await afterLogin(await api("GET", "/api/me"));
    } catch (e) { say("loginStatus", errText(e), "err"); }
  };
  $("loginPass").addEventListener("keydown", function (e) { if (e.key === "Enter") $("btnLogin").click(); });
  $("btnChangePw").onclick = async function () {
    if ($("pwNew").value !== $("pwNew2").value) { say("pwStatus", t("change.mismatch"), "err"); return; }
    try {
      await api("POST", "/api/password", { current: $("pwCur").value, next: $("pwNew").value });
      ["pwCur", "pwNew", "pwNew2"].forEach(function (i) { $(i).value = ""; });
      say("pwStatus", "");
      await afterLogin(await api("GET", "/api/me"));
    } catch (e) { say("pwStatus", errText(e), "err"); }
  };
  async function logout() {
    try { await api("POST", "/api/logout"); } catch (e) {}
    state.user = null; state.key = ""; state.profile = {}; state.chats = {}; state.agent = null; state.models = []; state.bulk = null;
    if ($("dlgSettings").open) $("dlgSettings").close();
    show("viewLogin");
  }
  $("btnSaveKey").onclick = async function () {
    var k = $("keyInput").value.trim();
    if (!/^gsk_[A-Za-z0-9]{20,}$/.test(k)) { say("keyStatus", t("err.bad_key"), "err"); return; }
    try {
      await api("PUT", "/api/key", { key: k });
      state.key = k; $("keyInput").value = ""; say("keyStatus", "");
      loadModels(true);
      if (hasProfile()) openAgent(AGENTS[0].id); else show("viewProfile");
    } catch (e) { say("keyStatus", errText(e), "err"); }
  };

  // ---------- admin ----------
  function fmtDate(d) { return d ? new Date(d).toLocaleString() : "-"; }
  async function openAdmin() { show("viewAdmin"); await refreshUsers(); }
  async function refreshUsers() {
    var box = $("userTable"); box.textContent = "…";
    try {
      var d = await api("GET", "/api/admin/users");
      box.innerHTML = "";
      if (!d.users.length) { box.textContent = t("adm.none"); return; }
      var tb = document.createElement("table"); tb.className = "tbl";
      var hr = tb.insertRow(); t("adm.cols").forEach(function (x) { var th = document.createElement("th"); th.textContent = x; hr.appendChild(th); });
      d.users.forEach(function (u) {
        var r = tb.insertRow();
        [u.email, fmtDate(u.added), fmtDate(u.lastLogin), u.pending ? t("adm.pending") : t("adm.active"), u.hasProfile ? t("adm.yes") : "-", u.hasKey ? t("adm.yes") : "-"].forEach(function (x) { r.insertCell().textContent = x; });
        var c = r.insertCell();
        var rs = document.createElement("button"); rs.className = "btn small"; rs.textContent = t("adm.reset");
        rs.onclick = async function () {
          if (!confirm(t("adm.confirmReset", { e: u.email }))) return;
          try {
            var x = await api("POST", "/api/admin/reset", { email: u.email });
            showResult(x.emailed ? t("adm.resetEmailed", { e: u.email }) : t("adm.resetManual", { e: u.email, p: x.tempPassword }), !x.emailed);
            refreshUsers();
          } catch (e) { showResult(errText(e), true); }
        };
        var rm = document.createElement("button"); rm.className = "btn small danger"; rm.textContent = t("adm.remove");
        rm.onclick = async function () {
          if (!confirm(t("adm.confirmRemove", { e: u.email }))) return;
          try { await api("DELETE", "/api/admin/users", { email: u.email }); refreshUsers(); } catch (e) { showResult(errText(e), true); }
        };
        c.appendChild(rs); c.appendChild(document.createTextNode(" ")); c.appendChild(rm);
      });
      box.appendChild(tb);
    } catch (e) { box.textContent = errText(e); }
  }
  function showResult(text, warn) {
    var r = $("adminResult"); r.innerHTML = ""; var d = document.createElement("div");
    d.className = "result" + (warn ? " warn" : ""); d.textContent = text; r.appendChild(d);
  }
  function formatAdd(d) {
    var lines = [];
    if (d.added.length) lines.push(t("adm.added", { l: d.added.join(", ") }));
    if (d.emailed.length) lines.push(t("adm.emailed", { l: d.emailed.join(", ") }));
    if (d.manual.length) lines.push(t("adm.manual") + "\n" + d.manual.map(function (m) { return m.email + "  ->  " + m.tempPassword; }).join("\n"));
    if (d.skipped.length) lines.push(t("adm.skipped", { l: d.skipped.join(", ") }));
    if (d.invalid.length) lines.push(t("adm.invalid", { l: d.invalid.join(", ") }));
    return lines.join("\n\n") || t("adm.nothing");
  }
  $("btnAddUsers").onclick = async function () {
    say("adminStatus", t("adm.adding"));
    try {
      var d = await api("POST", "/api/admin/users", { emails: $("adminEmails").value, notify: $("adminNotify").checked });
      say("adminStatus", ""); showResult(formatAdd(d), d.manual.length || d.invalid.length);
      $("adminEmails").value = ""; refreshUsers();
    } catch (e) { say("adminStatus", errText(e), "err"); }
  };

  // ----- bulk upload (Excel / CSV) -----
  function colLetter(i) { var s = ""; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  async function bulkLoad(file) {
    $("bulkError").textContent = "";
    if (!file) return;
    try {
      var sheets = await window.XlsxLite.readFile(file);
      state.bulk = { sheets: sheets, sheetIdx: 0, file: file.name };
      var sel = $("bulkSheet"); sel.innerHTML = "";
      sheets.forEach(function (s, i) { var o = document.createElement("option"); o.value = i; o.textContent = s.name + " (" + s.rows.length + ")"; sel.appendChild(o); });
      $("bulkSheetWrap").classList.toggle("hidden", sheets.length < 2);
      // prefer the first sheet that contains emails
      for (var i = 0; i < sheets.length; i++) if (window.XlsxLite.detectEmailColumn(sheets[i].rows) >= 0) { state.bulk.sheetIdx = i; break; }
      sel.value = state.bulk.sheetIdx;
      $("bulkLoaded").textContent = t("bulk.loaded", { f: file.name });
      $("bulkConfig").classList.remove("hidden");
      bulkSheetChanged(true);
    } catch (e) {
      $("bulkConfig").classList.add("hidden");
      var map = { xls: "bulk.err.xls", too_big: "bulk.err.big", unsupported: "bulk.err.unsupported" };
      $("bulkError").textContent = t(map[e.message] || "bulk.err.bad");
    }
  }
  function bulkRows() { return state.bulk ? state.bulk.sheets[state.bulk.sheetIdx].rows : []; }
  function bulkSheetChanged(autoCol) {
    var rows = bulkRows(), X = window.XlsxLite;
    if (autoCol) {
      var guess = X.detectEmailColumn(rows), first = rows[0] || [];
      // a first-row cell that is not an email means row 1 is a header
      $("bulkHeader").checked = !(guess >= 0 && /@/.test(String(first[guess] || "")));
      state.bulk.col = guess >= 0 ? guess : 0;
    }
    renderBulk();
  }
  function renderBulk() {
    var rows = bulkRows(), X = window.XlsxLite, hdr = $("bulkHeader").checked, width = 0;
    rows.slice(0, 200).forEach(function (r) { width = Math.max(width, r.length); });
    var sel = $("bulkCol"); sel.innerHTML = "";
    for (var c = 0; c < width; c++) {
      var o = document.createElement("option"); o.value = c;
      var h = hdr && rows[0] && rows[0][c] ? String(rows[0][c]).slice(0, 30) : "";
      o.textContent = h ? colLetter(c) + ": " + h : t("bulk.colN", { c: colLetter(c) }); sel.appendChild(o);
    }
    if (state.bulk.col >= width) state.bulk.col = 0;
    sel.value = state.bulk.col;
    var res = X.extractEmails(rows, state.bulk.col, hdr);
    state.bulk.emails = res.valid;
    $("bulkSummary").textContent = res.valid.length ? t("bulk.found", { v: res.valid.length, d: res.duplicates, i: res.invalid }) : t("bulk.noemail");
    $("bulkSummary").className = "status" + (res.valid.length ? "" : " err");
    var btn = $("btnBulkGo"); btn.textContent = t("bulk.go", { n: res.valid.length }); btn.disabled = !res.valid.length;
    var pv = $("bulkPreview"); pv.innerHTML = "";
    var tb = document.createElement("table");
    rows.slice(0, 6).forEach(function (r, ri) {
      var tr = tb.insertRow();
      for (var c2 = 0; c2 < Math.min(width, 8); c2++) {
        var td = document.createElement(hdr && ri === 0 ? "th" : "td"); td.textContent = r[c2] || "";
        if (c2 === state.bulk.col) td.className = "sel"; tr.appendChild(td);
      }
    });
    pv.appendChild(tb);
  }
  $("bulkFile").onchange = function (e) { var f = e.target.files[0]; e.target.value = ""; bulkLoad(f); };
  ["dragenter", "dragover"].forEach(function (ev) { $("bulkDrop").addEventListener(ev, function (e) { e.preventDefault(); $("bulkDrop").classList.add("drag"); }); });
  ["dragleave", "drop"].forEach(function (ev) { $("bulkDrop").addEventListener(ev, function (e) { e.preventDefault(); $("bulkDrop").classList.remove("drag"); }); });
  $("bulkDrop").addEventListener("drop", function (e) { bulkLoad(e.dataTransfer.files[0]); });
  $("bulkSheet").onchange = function () { state.bulk.sheetIdx = parseInt($("bulkSheet").value, 10); bulkSheetChanged(true); };
  $("bulkCol").onchange = function () { state.bulk.col = parseInt($("bulkCol").value, 10); renderBulk(); };
  $("bulkHeader").onchange = renderBulk;
  $("btnBulkGo").onclick = async function () {
    var list = state.bulk && state.bulk.emails ? state.bulk.emails.slice() : [];
    if (!list.length) return;
    var notify = $("adminNotify").checked;
    if (notify && list.length > 400 && !confirm(t("bulk.limit", { n: list.length }))) return;
    var BATCH = 5, agg = { added: [], skipped: [], invalid: [], emailed: [], manual: [] };
    $("btnBulkGo").disabled = true; $("bulkBar").classList.remove("hidden");
    try {
      for (var i = 0; i < list.length; i += BATCH) {
        say("bulkStatus", t("bulk.progress", { done: Math.min(i, list.length), total: list.length }));
        var d = await api("POST", "/api/admin/users", { emails: list.slice(i, i + BATCH).join(","), notify: notify });
        Object.keys(agg).forEach(function (k) { agg[k] = agg[k].concat(d[k] || []); });
        $("bulkBarFill").style.width = Math.round(Math.min(i + BATCH, list.length) / list.length * 100) + "%";
      }
      say("bulkStatus", t("bulk.done"), "ok");
      showResult(formatAdd(agg), agg.manual.length > 0);
      refreshUsers();
    } catch (e) { say("bulkStatus", errText(e), "err"); showResult(formatAdd(agg), true); }
    $("btnBulkGo").disabled = false;
  };

  // ---------- profile ----------
  function buildProfileForm() {
    var f = $("profileForm"), labels = t("f.labels"), hints = t("f.hints");
    var cur = {}; f.querySelectorAll("[data-f]").forEach(function (e) { cur[e.dataset.f] = e.value; });
    f.innerHTML = "";
    PROFILE_KEYS.forEach(function (key, i) {
      var lab = document.createElement("label"); lab.className = "field" + (AREA[i] ? " full" : "");
      lab.appendChild(document.createTextNode(labels[i]));
      if (hints[i]) { var s = document.createElement("small"); s.textContent = hints[i]; lab.appendChild(s); }
      var inp = document.createElement(AREA[i] ? "textarea" : "input");
      if (AREA[i]) inp.rows = 2; else inp.type = "text";
      inp.dataset.f = key; inp.maxLength = 600;
      inp.value = cur[key] != null && cur[key] !== "" ? cur[key] : (state.profile[key] || "");
      lab.appendChild(inp); f.appendChild(lab);
    });
  }
  function readProfile() { var p = {}; document.querySelectorAll("#profileForm [data-f]").forEach(function (e) { if (e.value.trim()) p[e.dataset.f] = e.value.trim(); }); return p; }
  $("btnExample").onclick = function () {
    document.querySelectorAll("#profileForm [data-f]").forEach(function (e) { e.value = EXAMPLE[e.dataset.f] || ""; });
    say("profileStatus", t("profile.exFilled"));
  };
  $("btnSaveProfile").onclick = function () {
    var p = readProfile();
    if (!p["Business name"] || !p["What we sell"]) { say("profileStatus", t("profile.needs"), "err"); return; }
    state.profile = p;
    api("PUT", "/api/profile", { profile: p }).then(function () {
      say("profileStatus", t("profile.saved"), "ok"); openAgent((state.agent || AGENTS[0]).id);
    }).catch(function (e) { say("profileStatus", errText(e), "err"); });
  };
  function profileText() {
    if (!Object.keys(state.profile).length) return "(No Business Profile provided yet. Ask the owner to fill it in the Profile tab.)";
    return "MY BUSINESS PROFILE\n" + PROFILE_KEYS.map(function (k) { return state.profile[k] ? k + ": " + state.profile[k] : ""; }).filter(Boolean).join("\n");
  }

  // ---------- chat ----------
  function renderAgentHead() {
    var a = state.agent; if (!a) return;
    var hd = $("agentHead"); hd.innerHTML = "";
    var tx = document.createElement("div"); var s = document.createElement("strong"); s.textContent = t("agent." + a.id);
    var p = document.createElement("p"); p.textContent = t("agent." + a.id + ".d"); tx.appendChild(s); tx.appendChild(p);
    hd.appendChild(iconTile(a)); hd.appendChild(tx);
  }
  function openAgent(id) {
    if (!state.key) { show("viewSetup"); return; }
    state.agent = AGENTS.filter(function (a) { return a.id === id; })[0];
    var a = state.agent;
    renderAgentHead();
    var st = $("starters"); st.innerHTML = "";
    a.starters.forEach(function (x) {
      var b = document.createElement("button"); b.type = "button"; b.textContent = x;
      b.onclick = function () { $("msgInput").value = x; $("msgInput").focus(); };
      st.appendChild(b);
    });
    $("replySel").value = state.reply;
    state.pending = []; renderAttachments(); renderMessages(); show("viewChat");
  }
  $("replySel").onchange = function () { state.reply = $("replySel").value; store.set("reply", state.reply); };
  function history() { return state.chats[state.agent.id] || (state.chats[state.agent.id] = []); }
  function renderMessages() {
    var box = $("messages"); box.innerHTML = "";
    history().forEach(function (m) { addBubble(m.role, m.role === "user" ? (m.display || m.content) : m.content); });
    box.scrollTop = box.scrollHeight;
  }
  function addBubble(role, text, isErr) {
    var d = document.createElement("div");
    d.className = "msg " + (role === "user" ? "user" : "bot") + (isErr ? " err" : "");
    if (role === "user" || isErr) d.textContent = text; else d.innerHTML = md(text);
    $("messages").appendChild(d); $("messages").scrollTop = $("messages").scrollHeight;
    return d;
  }
  function renderAttachments() {
    var box = $("attachments"); box.innerHTML = "";
    state.pending.forEach(function (a, i) {
      var c = document.createElement("span"); c.className = "chip"; c.textContent = a.name + " ";
      var x = document.createElement("button"); x.type = "button"; x.textContent = "\u00d7";
      x.onclick = function () { state.pending.splice(i, 1); renderAttachments(); };
      c.appendChild(x); box.appendChild(c);
    });
  }
  $("fileInput").onchange = function (e) {
    var f = e.target.files[0]; e.target.value = ""; if (!f) return;
    var r = new FileReader();
    if (f.type.indexOf("image/") === 0) {
      if (f.size > 3 * 1024 * 1024) { addBubble("assistant", t("err.imgBig"), true); return; }
      r.onload = function () { state.pending.push({ name: f.name, image: r.result }); renderAttachments(); };
      r.readAsDataURL(f);
    } else {
      if (f.size > 400 * 1024) { addBubble("assistant", t("err.fileBig"), true); return; }
      r.onload = function () { state.pending.push({ name: f.name, text: String(r.result) }); renderAttachments(); };
      r.readAsText(f);
    }
  };
  $("msgInput").addEventListener("input", function () { this.style.height = "auto"; this.style.height = Math.min(this.scrollHeight, 160) + "px"; });
  $("msgInput").addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); } });
  function setBusy(b) { state.busy = b; $("btnSend").classList.toggle("hidden", b); $("btnStop").classList.toggle("hidden", !b); }
  $("btnStop").onclick = function () { if (state.abort) state.abort.abort(); };

  $("composer").onsubmit = function (e) {
    e.preventDefault();
    if (state.busy) return;
    var text = $("msgInput").value.trim();
    if (!text && !state.pending.length) return;
    if (!state.model) { addBubble("assistant", t("err.noModel"), true); return; }
    var textParts = state.pending.filter(function (a) { return a.text != null; });
    var images = state.pending.filter(function (a) { return a.image; });
    var body = text;
    textParts.forEach(function (a) { body += "\n\n[Attached file: " + a.name + "]\n" + a.text.slice(0, 30000) + (a.text.length > 30000 ? "\n[...truncated...]" : ""); });
    var display = text + (state.pending.length ? "\n+ " + state.pending.map(function (a) { return a.name; }).join(", ") : "");
    var content = body;
    if (images.length) {
      content = [{ type: "text", text: body || "Please look at this image." }];
      images.slice(0, 1).forEach(function (a) { content.push({ type: "image_url", image_url: { url: a.image } }); });
    }
    history().push({ role: "user", content: content, display: display, text: text });
    addBubble("user", display);
    $("msgInput").value = ""; $("msgInput").style.height = "auto";
    state.pending = []; renderAttachments();
    send();
  };
  function buildMessages() {
    var eff = state.reply === "auto" ? window.I18N.lang : state.reply;
    var sys = state.agent.instructions.replace("[PASTE MY BUSINESS PROFILE HERE]", profileText()) + APP_NOTES + "\n\n" + REPLY_LANG[eff];
    var msgs = history().slice(-20).map(function (m, idx, arr) {
      var c = m.content;
      if (Array.isArray(c) && idx !== arr.length - 1) c = (m.display || "[image]");
      return { role: m.role, content: c };
    });
    return [{ role: "system", content: sys }].concat(msgs);
  }
  function groqError(status, msg) {
    if (status === 401) return t("err.groq401");
    if (status === 403) return t("err.groq403");
    if (status === 413 || /too large|context/i.test(msg)) return t("err.groq413");
    if (status === 429) return t("err.groq429");
    if (status === 400 && /model/i.test(msg)) return t("err.groqModel", { m: msg });
    if (status >= 500) return t("err.groq5xx");
    return t("err.groqGeneric", { s: status, m: msg });
  }
  function restoreLastUser() {
    var m = history().pop(), last = $("messages").lastChild;
    if (last && last.classList.contains("user")) last.remove();
    if (m && m.role === "user") $("msgInput").value = m.text != null ? m.text : String(m.display || "");
  }
  async function send() {
    setBusy(true);
    var bubble = addBubble("assistant", "…"); bubble.classList.add("typing");
    var acc = "";
    state.abort = new AbortController();
    try {
      var res = await fetch(API + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + state.key },
        body: JSON.stringify({ model: state.model, messages: buildMessages(), stream: true, temperature: 0.6, max_tokens: 4096 }),
        signal: state.abort.signal
      });
      if (!res.ok) {
        var msg = ""; try { var j = await res.json(); msg = (j.error && j.error.message) || ""; } catch (e) {}
        bubble.remove(); restoreLastUser(); addBubble("assistant", groqError(res.status, msg), true);
        return;
      }
      var reader = res.body.getReader(), dec = new TextDecoder(), buf = "";
      bubble.classList.remove("typing");
      while (true) {
        var r = await reader.read(); if (r.done) break;
        buf += dec.decode(r.value, { stream: true });
        var parts = buf.split("\n"); buf = parts.pop();
        for (var k = 0; k < parts.length; k++) {
          var line = parts[k].trim();
          if (line.indexOf("data:") !== 0) continue;
          var data = line.slice(5).trim(); if (data === "[DONE]") continue;
          try {
            var d = JSON.parse(data), delta = d.choices && d.choices[0] && d.choices[0].delta;
            if (delta && delta.content) { acc += delta.content; bubble.innerHTML = md(acc); $("messages").scrollTop = $("messages").scrollHeight; }
          } catch (e) {}
        }
      }
      if (acc) history().push({ role: "assistant", content: acc }); else { bubble.remove(); restoreLastUser(); addBubble("assistant", t("err.empty"), true); }
      saveChats();
    } catch (e) {
      if (e.name === "AbortError") {
        if (acc) { history().push({ role: "assistant", content: acc }); saveChats(); } else { bubble.remove(); }
      } else { bubble.remove(); restoreLastUser(); addBubble("assistant", t("err.network"), true); }
    } finally { setBusy(false); state.abort = null; }
  }
  $("btnNewChat").onclick = function () { if (!state.agent) return; state.chats[state.agent.id] = []; saveChats(); renderMessages(); };
  $("btnCopyLast").onclick = function () {
    var h = history(), x = ""; for (var i = h.length - 1; i >= 0; i--) if (h[i].role === "assistant") { x = h[i].content; break; }
    if (x && navigator.clipboard) navigator.clipboard.writeText(x);
  };

  // ---------- models + settings ----------
  var PREFER = [/gpt-oss-120b/, /llama-3\.3-70b/, /qwen/, /llama-4/, /llama-3\.1-70b/, /gpt-oss-20b/, /llama-3\.1-8b/];
  var SKIP = /whisper|tts|guard|playai|distil-whisper|orpheus|embed|prompt-guard|safeguard/i;
  async function loadModels(autoPick) {
    try {
      var res = await fetch(API + "/models", { headers: { Authorization: "Bearer " + state.key } });
      if (!res.ok) { say("settingsStatus", res.status === 401 ? t("err.groq401") : t("err.groqGeneric", { s: res.status, m: "" }), "err"); return; }
      var j = await res.json();
      state.models = (j.data || []).map(function (m) { return m.id; }).filter(function (id) { return !SKIP.test(id); }).sort();
      fillModelSelect();
      if (autoPick || !state.model || state.models.indexOf(state.model) < 0) {
        var pick = null;
        for (var i = 0; i < PREFER.length && !pick; i++) pick = state.models.filter(function (m) { return PREFER[i].test(m); })[0];
        state.model = pick || state.models[0] || ""; store.set("model", state.model); fillModelSelect();
      }
      say("settingsStatus", t("set.loaded", { n: state.models.length }), "ok");
    } catch (e) { say("settingsStatus", t("err.network"), "err"); }
  }
  function fillModelSelect() {
    var sel = $("setModel"); sel.innerHTML = "";
    var list = state.models.length ? state.models : (state.model ? [state.model] : []);
    list.forEach(function (m) { var o = document.createElement("option"); o.value = m; o.textContent = m; if (m === state.model) o.selected = true; sel.appendChild(o); });
  }
  $("btnSettings").onclick = function () {
    $("setKey").value = ""; $("setKey").placeholder = state.key ? t("set.keySaved") : "gsk_...";
    fillModelSelect(); $("settingsStatus").textContent = ""; $("dlgSettings").showModal();
    if (state.key && !state.models.length) loadModels(false);
  };
  $("btnRefreshModels").onclick = function () { loadModels(false); };
  $("btnSaveSettings").onclick = async function () {
    var k = $("setKey").value.trim();
    if (k) {
      if (!/^gsk_[A-Za-z0-9]{20,}$/.test(k)) { say("settingsStatus", t("err.bad_key"), "err"); return; }
      try { await api("PUT", "/api/key", { key: k }); state.key = k; } catch (e) { say("settingsStatus", errText(e), "err"); return; }
    }
    state.model = $("setModel").value || state.model; store.set("model", state.model);
    say("settingsStatus", t("set.saved"), "ok");
    if (k) loadModels(false);
  };
  $("btnClearAll").onclick = async function () {
    if (!confirm(t("set.confirmDel"))) return;
    try { await api("DELETE", "/api/key"); } catch (e) {}
    state.key = ""; state.models = []; $("dlgSettings").close(); show("viewSetup");
  };
  $("btnLogout").onclick = logout;

  // ---------- language + theme ----------
  function syncThemeButton() { var s = t("theme." + window.Theme.get()); $("btnTheme").setAttribute("title", s); $("btnTheme").setAttribute("aria-label", s); }
  $("btnTheme").onclick = function () { window.Theme.cycle(); syncThemeButton(); };
  $("langSel").value = window.I18N.lang;
  $("langSel").onchange = function () { window.I18N.setLang($("langSel").value); };
  document.addEventListener("langchange", function () {
    buildProfileForm(); renderLanding(); renderNav(); renderAgentHead(); syncThemeButton();
    if (state.bulk && !$("bulkConfig").classList.contains("hidden")) { $("bulkLoaded").textContent = t("bulk.loaded", { f: state.bulk.file }); renderBulk(); }
    if (state.view === "viewAdmin") refreshUsers();
    $("setKey").placeholder = state.key ? t("set.keySaved") : "gsk_...";
  });

  // ---------- brand typewriter ----------
  (function typeBrand() {
    var el = $("brandTw"), full = "Abhivruddhi AI", i = 0;
    if (!el) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) { el.textContent = full; return; }
    function step() {
      i++; el.textContent = full.slice(0, i);
      if (i < full.length) setTimeout(step, 70 + Math.random() * 70);
      else el.classList.add("done");
    }
    setTimeout(step, 350);
  })();

  // ---------- init ----------
  window.I18N.setLang(window.I18N.lang, true);
  renderLanding(); syncThemeButton(); buildProfileForm(); observeReveal();
  $("ctaLogin").addEventListener("click", function () { setTimeout(function () { $("loginEmail").focus({ preventScroll: true }); }, 400); });
  (async function init() {
    try { await afterLogin(await api("GET", "/api/me")); }
    catch (e) { show("viewLogin"); }
  })();
})();
