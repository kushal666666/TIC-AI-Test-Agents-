(function () {
  "use strict";
  var API = "https://api.groq.com/openai/v1";
  var AGENTS = window.AGENTS;
  var $ = function (id) { return document.getElementById(id); };

  var PROFILE_FIELDS = [
    ["Business name", "text"], ["Owner name", "text"],
    ["City / areas we serve", "text", "e.g. Vijayawada, Guntur"],
    ["What we sell", "area", "Top 5 products / services with prices", true],
    ["Who buys from us", "text", "Age, type of customer, B2B or B2C"],
    ["Why customers choose us", "text", "3 reasons"],
    ["Main competitors", "text"],
    ["How customers reach us", "text", "Walk-in, WhatsApp, Instagram, JustDial, referrals"],
    ["Team size", "text"], ["Monthly sales target (approx)", "text"],
    ["Language of customers", "text", "Telugu / English / Tenglish"],
    ["Brand tone", "text", "friendly, premium, traditional, youthful"],
    ["Things we NEVER do or say", "area", "", true],
    ["GST registered", "text", "Yes / No"],
    ["Delivery, payment and return terms", "area", "In your own words", true]
  ];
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

  var APP_NOTES = "\n\nAPP NOTES (this chat runs in a simple web app):\n" +
    "- You have no web search, no code execution and no file tools here. Never claim to browse, check live sources or run code. If a task needs current facts, say 'please verify' and tell the owner what to check.\n" +
    "- Files the owner attaches arrive as text inside the message. Images, if any, arrive as images.\n" +
    "- Do all arithmetic step by step and re-check totals before answering.\n" +
    "- Write Telugu carefully and simply. If unsure of a Telugu word, use the common Tenglish word instead.";

  // ---------- storage ----------
  var store = {
    get: function (k) { try { return localStorage.getItem("aibt_" + k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem("aibt_" + k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem("aibt_" + k); } catch (e) {} }
  };
  var state = {
    key: "",
    user: null,
    model: store.get("model") || "",
    profile: {},
    agent: null,
    chats: {},
    pending: [],
    busy: false,
    abort: null,
    models: []
  };
  function chatsKey() { return "chats:" + (state.user ? state.user.email : ""); }
  function loadChats() { try { state.chats = JSON.parse(store.get(chatsKey()) || "{}"); } catch (e) { state.chats = {}; } }

  function saveChats() {
    var slim = {};
    Object.keys(state.chats).forEach(function (k) {
      slim[k] = state.chats[k].slice(-30).map(function (m) { return { role: m.role, content: typeof m.content === "string" ? m.content : m.display || "[image]", display: m.display }; });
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

  // ---------- views ----------
  var views = ["viewLogin", "viewChange", "viewSetup", "viewProfile", "viewChat", "viewAdmin"];
  function show(v) { views.forEach(function (x) { $(x).classList.toggle("hidden", x !== v); }); renderNav(v); }
  function renderNav(v) {
    var nav = $("nav"); nav.innerHTML = "";
    if (!state.user || state.user.mustChange) return;
    if (state.user.role === "admin") {
      var ad = document.createElement("button"); ad.textContent = "🛠 Admin";
      if (v === "viewAdmin") ad.className = "active";
      ad.onclick = function () { openAdmin(); }; nav.appendChild(ad);
    }
    var p = document.createElement("button"); p.textContent = "📝 Profile";
    if (v === "viewProfile") p.className = "active";
    p.onclick = function () { show("viewProfile"); }; nav.appendChild(p);
    AGENTS.forEach(function (a) {
      var b = document.createElement("button"); b.textContent = a.emoji + " " + a.short;
      if (v === "viewChat" && state.agent && state.agent.id === a.id) b.className = "active";
      b.onclick = function () { openAgent(a.id); }; nav.appendChild(b);
    });
  }

  // ---------- api + auth ----------
  async function api(method, path, body) {
    var res = await fetch(path, {
      method: method, credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Tic": "1" },
      body: body ? JSON.stringify(body) : undefined
    });
    var data = {}; try { data = await res.json(); } catch (e) {}
    if (!res.ok) { var err = new Error(data.error || ("Error " + res.status)); err.status = res.status; throw err; }
    return data;
  }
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
    say("loginStatus", "Checking...");
    try {
      await api("POST", "/api/login", { email: $("loginEmail").value, password: $("loginPass").value });
      $("loginPass").value = ""; say("loginStatus", "");
      await afterLogin(await api("GET", "/api/me"));
    } catch (e) { say("loginStatus", e.message, "err"); }
  };
  $("loginPass").addEventListener("keydown", function (e) { if (e.key === "Enter") $("btnLogin").click(); });
  $("btnChangePw").onclick = async function () {
    if ($("pwNew").value !== $("pwNew2").value) { say("pwStatus", "Rendu passwords match avvaledu.", "err"); return; }
    try {
      await api("POST", "/api/password", { current: $("pwCur").value, next: $("pwNew").value });
      ["pwCur", "pwNew", "pwNew2"].forEach(function (i) { $(i).value = ""; });
      say("pwStatus", "");
      await afterLogin(await api("GET", "/api/me"));
    } catch (e) { say("pwStatus", e.message, "err"); }
  };
  async function logout() {
    try { await api("POST", "/api/logout"); } catch (e) {}
    state.user = null; state.key = ""; state.profile = {}; state.chats = {}; state.agent = null; state.models = [];
    if ($("dlgSettings").open) $("dlgSettings").close();
    show("viewLogin");
  }
  $("btnSaveKey").onclick = async function () {
    var k = $("keyInput").value.trim();
    if (!/^gsk_[A-Za-z0-9]{20,}$/.test(k)) { say("keyStatus", "Key correct ga ledu. 'gsk_' tho start avvali.", "err"); return; }
    try {
      await api("PUT", "/api/key", { key: k });
      state.key = k; $("keyInput").value = ""; say("keyStatus", "");
      loadModels(true);
      if (hasProfile()) openAgent(AGENTS[0].id); else show("viewProfile");
    } catch (e) { say("keyStatus", e.message, "err"); }
  };

  // ---------- admin ----------
  function fmtDate(d) { return d ? new Date(d).toLocaleString() : "-"; }
  async function openAdmin() {
    show("viewAdmin"); await refreshUsers();
  }
  async function refreshUsers() {
    var box = $("userTable"); box.textContent = "Loading...";
    try {
      var d = await api("GET", "/api/admin/users");
      box.innerHTML = "";
      if (!d.users.length) { box.textContent = "Inka users levu."; return; }
      var t = document.createElement("table"); t.className = "tbl";
      var hr = t.insertRow(); ["Email", "Added", "Last login", "Status", "Profile", "Key", ""].forEach(function (x) { var th = document.createElement("th"); th.textContent = x; hr.appendChild(th); });
      d.users.forEach(function (u) {
        var r = t.insertRow();
        [u.email, fmtDate(u.added), fmtDate(u.lastLogin), u.pending ? "Password pending" : "Active", u.hasProfile ? "✔" : "-", u.hasKey ? "✔" : "-"].forEach(function (x) { r.insertCell().textContent = x; });
        var c = r.insertCell();
        var rs = document.createElement("button"); rs.className = "btn small"; rs.textContent = "Reset password";
        rs.onclick = async function () {
          if (!confirm(u.email + " ki kotha temporary password generate cheyyala?")) return;
          try { var x = await api("POST", "/api/admin/reset", { email: u.email });
            showResult(x.emailed ? "Reset email pampamu: " + u.email : "Email pampaledu. " + u.email + " temporary password: " + x.tempPassword + " (ippude copy cheyandi, malli chupinchadu)", !x.emailed);
            refreshUsers(); } catch (e) { showResult(e.message, true); }
        };
        var rm = document.createElement("button"); rm.className = "btn small danger"; rm.textContent = "Remove";
        rm.onclick = async function () {
          if (!confirm(u.email + " ni remove cheste valla profile, key anni delete avutayi. Sare aa?")) return;
          try { await api("DELETE", "/api/admin/users", { email: u.email }); refreshUsers(); } catch (e) { showResult(e.message, true); }
        };
        c.appendChild(rs); c.appendChild(document.createTextNode(" ")); c.appendChild(rm);
      });
      box.appendChild(t);
    } catch (e) { box.textContent = e.message; }
  }
  function showResult(text, warn) {
    var r = $("adminResult"); r.innerHTML = ""; var d = document.createElement("div");
    d.className = "result" + (warn ? " warn" : ""); d.style.whiteSpace = "pre-wrap"; d.textContent = text; r.appendChild(d);
  }
  $("btnAddUsers").onclick = async function () {
    say("adminStatus", "Adding...");
    try {
      var d = await api("POST", "/api/admin/users", { emails: $("adminEmails").value, notify: $("adminNotify").checked });
      say("adminStatus", "");
      var lines = [];
      if (d.added.length) lines.push("Added: " + d.added.join(", "));
      if (d.emailed.length) lines.push("Welcome email sent: " + d.emailed.join(", "));
      if (d.manual.length) lines.push("Email POYINDI LEDU - ee temporary passwords manually pampandi (ippude copy cheyandi):\n" + d.manual.map(function (m) { return m.email + "  ->  " + m.tempPassword; }).join("\n"));
      if (d.skipped.length) lines.push("Already unnaru: " + d.skipped.join(", "));
      if (d.invalid.length) lines.push("Invalid emails: " + d.invalid.join(", "));
      showResult(lines.join("\n\n") || "Emi add avvaledu.", d.manual.length || d.invalid.length);
      $("adminEmails").value = ""; refreshUsers();
    } catch (e) { say("adminStatus", e.message, "err"); }
  };

  // ---------- profile ----------
  function buildProfileForm() {
    var f = $("profileForm"); f.innerHTML = "";
    PROFILE_FIELDS.forEach(function (d) {
      var lab = document.createElement("label"); lab.className = "field" + (d[3] ? " full" : "");
      lab.appendChild(document.createTextNode(d[0]));
      if (d[2]) { var s = document.createElement("small"); s.textContent = d[2]; lab.appendChild(s); }
      var inp = document.createElement(d[1] === "area" ? "textarea" : "input");
      if (d[1] === "area") inp.rows = 2;
      inp.dataset.f = d[0]; inp.value = state.profile[d[0]] || ""; inp.maxLength = 600;
      lab.appendChild(inp); f.appendChild(lab);
    });
  }
  function readProfile() {
    var p = {}; document.querySelectorAll("#profileForm [data-f]").forEach(function (e) { if (e.value.trim()) p[e.dataset.f] = e.value.trim(); });
    return p;
  }
  $("btnExample").onclick = function () {
    document.querySelectorAll("#profileForm [data-f]").forEach(function (e) { e.value = EXAMPLE[e.dataset.f] || ""; });
    $("profileStatus").textContent = "Example filled. Mee details tho marchi Save cheyandi."; $("profileStatus").className = "status";
  };
  $("btnSaveProfile").onclick = function () {
    var p = readProfile(), st = $("profileStatus");
    if (!p["Business name"] || !p["What we sell"]) { st.textContent = "Business name and What we sell must fill cheyandi."; st.className = "status err"; return; }
    state.profile = p;
    api("PUT", "/api/profile", { profile: p }).then(function () {
      st.textContent = "Saved ✔ (mee account lo save ayindi)"; st.className = "status ok";
      openAgent((state.agent || AGENTS[0]).id);
    }).catch(function (e) { st.textContent = e.message; st.className = "status err"; });
  };
  function profileText() {
    var keys = Object.keys(state.profile);
    if (!keys.length) return "(No Business Profile provided yet. Ask the owner to fill it in the Profile tab.)";
    return "MY BUSINESS PROFILE\n" + PROFILE_FIELDS.map(function (d) { return state.profile[d[0]] ? d[0] + ": " + state.profile[d[0]] : ""; }).filter(Boolean).join("\n");
  }

  // ---------- chat ----------
  function openAgent(id) {
    if (!state.key) { show("viewSetup"); return; }
    state.agent = AGENTS.filter(function (a) { return a.id === id; })[0];
    var a = state.agent;
    $("agentHead").style.borderLeftColor = a.color;
    $("agentHead").innerHTML = "";
    var em = document.createElement("div"); em.className = "em"; em.textContent = a.emoji;
    var tx = document.createElement("div"); var s = document.createElement("strong"); s.textContent = a.name;
    var p = document.createElement("p"); p.textContent = a.description; tx.appendChild(s); tx.appendChild(p);
    $("agentHead").appendChild(em); $("agentHead").appendChild(tx);
    var st = $("starters"); st.innerHTML = "";
    a.starters.forEach(function (t) {
      var b = document.createElement("button"); b.type = "button"; b.textContent = t; b.style.borderColor = a.color;
      b.onclick = function () { $("msgInput").value = t; $("msgInput").focus(); };
      st.appendChild(b);
    });
    state.pending = []; renderAttachments();
    renderMessages(); show("viewChat");
  }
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
      var x = document.createElement("button"); x.type = "button"; x.textContent = "✕";
      x.onclick = function () { state.pending.splice(i, 1); renderAttachments(); };
      c.appendChild(x); box.appendChild(c);
    });
  }
  $("fileInput").onchange = function (e) {
    var f = e.target.files[0]; e.target.value = ""; if (!f) return;
    var r = new FileReader();
    if (f.type.indexOf("image/") === 0) {
      if (f.size > 3 * 1024 * 1024) { addBubble("assistant", "Image 3MB kante takkuva undali.", true); return; }
      r.onload = function () { state.pending.push({ name: f.name, image: r.result }); renderAttachments(); };
      r.readAsDataURL(f);
    } else {
      if (f.size > 400 * 1024) { addBubble("assistant", "File 400KB kante takkuva undali. Chinna CSV upload cheyandi.", true); return; }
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
    if (!state.model) { addBubble("assistant", "Settings lo model select cheyandi.", true); return; }
    var textParts = state.pending.filter(function (a) { return a.text != null; });
    var images = state.pending.filter(function (a) { return a.image; });
    var body = text;
    textParts.forEach(function (a) { body += "\n\n[Attached file: " + a.name + "]\n" + a.text.slice(0, 30000) + (a.text.length > 30000 ? "\n[...truncated...]" : ""); });
    var display = text + (state.pending.length ? "\n📎 " + state.pending.map(function (a) { return a.name; }).join(", ") : "");
    var content = body;
    if (images.length) {
      content = [{ type: "text", text: body || "Please look at this image." }];
      images.slice(0, 1).forEach(function (a) { content.push({ type: "image_url", image_url: { url: a.image } }); });
    }
    history().push({ role: "user", content: content, display: display });
    addBubble("user", display);
    $("msgInput").value = ""; $("msgInput").style.height = "auto";
    state.pending = []; renderAttachments();
    send();
  };

  function buildMessages() {
    var a = state.agent;
    var sys = a.instructions.replace("[PASTE MY BUSINESS PROFILE HERE]", profileText()) + APP_NOTES;
    var msgs = history().slice(-20).map(function (m, idx, arr) {
      // only the latest user turn keeps image data to save tokens
      var c = m.content;
      if (Array.isArray(c) && idx !== arr.length - 1) c = (m.display || "[image]");
      return { role: m.role, content: c };
    });
    return [{ role: "system", content: sys }].concat(msgs);
  }

  function friendlyError(status, msg) {
    if (status === 401) return "API key tappu (invalid) la undi. Settings lo correct key paste cheyandi.";
    if (status === 403) return "Access ledu. Groq account / key permissions check cheyandi.";
    if (status === 413 || /too large|context/i.test(msg)) return "Message / file chala pedda undi. Chinna file try cheyandi leda New chat start cheyandi.";
    if (status === 429) return "Groq free limit ayipoyindi. Konchem sepu aagi malli try cheyandi.";
    if (status === 400 && /model/i.test(msg)) return "Ee model ippudu available ledu leda idi image support cheyyadu. Settings lo vere model select cheyandi. (" + msg + ")";
    if (status >= 500) return "Groq server lo problem. Konchem sepu tarvata try cheyandi.";
    return "Error " + status + ": " + msg;
  }

  function restoreLastUser() {
    var m = history().pop(), box = $("messages"), last = box.lastChild;
    if (last && last.classList.contains("user")) last.remove();
    if (m && m.role === "user") $("msgInput").value = String(m.display || "").split("\n📎")[0];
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
        bubble.remove(); restoreLastUser();
        addBubble("assistant", friendlyError(res.status, msg), true);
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
      if (acc) history().push({ role: "assistant", content: acc }); else { bubble.remove(); addBubble("assistant", "Empty answer vachindi. Malli try cheyandi.", true); history().pop(); }
      saveChats();
    } catch (e) {
      if (e.name === "AbortError") {
        if (acc) { history().push({ role: "assistant", content: acc }); saveChats(); } else { bubble.remove(); }
      } else {
        bubble.remove(); restoreLastUser();
        addBubble("assistant", "Network problem: Groq ki connect avvaledu. Internet check cheyandi.", true);
      }
    } finally { setBusy(false); state.abort = null; }
  }

  $("btnNewChat").onclick = function () { if (!state.agent) return; state.chats[state.agent.id] = []; saveChats(); renderMessages(); };
  $("btnCopyLast").onclick = function () {
    var h = history(), t = ""; for (var i = h.length - 1; i >= 0; i--) if (h[i].role === "assistant") { t = h[i].content; break; }
    if (t && navigator.clipboard) navigator.clipboard.writeText(t);
  };

  // ---------- models + settings ----------
  var PREFER = [/gpt-oss-120b/, /llama-3\.3-70b/, /qwen/, /llama-4/, /llama-3\.1-70b/, /gpt-oss-20b/, /llama-3\.1-8b/];
  var SKIP = /whisper|tts|guard|playai|distil-whisper|orpheus|embed|prompt-guard|safeguard/i;
  async function loadModels(autoPick) {
    var st = $("settingsStatus");
    try {
      var res = await fetch(API + "/models", { headers: { Authorization: "Bearer " + state.key } });
      if (!res.ok) { st.textContent = res.status === 401 ? "Key tappu la undi." : "Models load avvaledu (" + res.status + ")."; st.className = "status err"; return; }
      var j = await res.json();
      state.models = (j.data || []).map(function (m) { return m.id; }).filter(function (id) { return !SKIP.test(id); }).sort();
      fillModelSelect();
      if (autoPick || !state.model || state.models.indexOf(state.model) < 0) {
        var pick = null;
        for (var i = 0; i < PREFER.length && !pick; i++) pick = state.models.filter(function (m) { return PREFER[i].test(m); })[0];
        state.model = pick || state.models[0] || ""; store.set("model", state.model); fillModelSelect();
      }
      st.textContent = state.models.length + " models loaded."; st.className = "status ok";
    } catch (e) { st.textContent = "Network problem."; st.className = "status err"; }
  }
  function fillModelSelect() {
    var sel = $("setModel"); sel.innerHTML = "";
    var list = state.models.length ? state.models : (state.model ? [state.model] : []);
    list.forEach(function (m) { var o = document.createElement("option"); o.value = m; o.textContent = m; if (m === state.model) o.selected = true; sel.appendChild(o); });
  }
  $("btnSettings").onclick = function () {
    $("setKey").value = ""; $("setKey").placeholder = state.key ? "(key saved - paste new to change)" : "gsk_...";
    fillModelSelect(); $("settingsStatus").textContent = "";
    $("dlgSettings").showModal();
    if (state.key && !state.models.length) loadModels(false);
  };
  $("btnRefreshModels").onclick = function () { loadModels(false); };
  $("btnSaveSettings").onclick = async function () {
    var k = $("setKey").value.trim();
    if (k) {
      if (!/^gsk_[A-Za-z0-9]{20,}$/.test(k)) { say("settingsStatus", "Key correct ga ledu.", "err"); return; }
      try { await api("PUT", "/api/key", { key: k }); state.key = k; } catch (e) { say("settingsStatus", e.message, "err"); return; }
    }
    state.model = $("setModel").value || state.model; store.set("model", state.model);
    say("settingsStatus", "Saved ✔", "ok");
    if (k) loadModels(false);
  };
  $("btnClearAll").onclick = async function () {
    if (!confirm("Mee saved Groq key delete avutundi. Sare aa?")) return;
    try { await api("DELETE", "/api/key"); } catch (e) {}
    state.key = ""; state.models = []; $("dlgSettings").close(); show("viewSetup");
  };
  $("btnLogout").onclick = logout;

  // ---------- init ----------
  (async function init() {
    try { await afterLogin(await api("GET", "/api/me")); }
    catch (e) { show("viewLogin"); }
  })();
})();
