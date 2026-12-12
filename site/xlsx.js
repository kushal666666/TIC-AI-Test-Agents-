// Tiny dependency-free reader for .xlsx and .csv (browser + Node 20+). Exposes XlsxLite.readFile(file).
// Why not SheetJS: it is not distributed via npm any more and the CSP only allows our own scripts.
// Limits: 5 MB file, 20 MB unzipped, 5000 rows x 60 columns. Legacy .xls is not supported.
(function (root) {
  "use strict";
  var MAX_FILE = 5 * 1024 * 1024, MAX_UNZIPPED = 20 * 1024 * 1024, MAX_ROWS = 5000, MAX_COLS = 60;
  var u16 = function (d, o) { return d[o] | (d[o + 1] << 8); };
  var u32 = function (d, o) { return (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0; };
  var utf8 = function (u8) { return new TextDecoder("utf-8").decode(u8); };

  async function inflateRaw(u8) {
    var rd = new Blob([u8]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    var chunks = [], total = 0;
    for (;;) {
      var r = await rd.read(); if (r.done) break;
      total += r.value.length; if (total > MAX_UNZIPPED) throw new Error("too_big");
      chunks.push(r.value);
    }
    var out = new Uint8Array(total), p = 0;
    chunks.forEach(function (c) { out.set(c, p); p += c.length; });
    return out;
  }

  function openZip(buf) {
    var d = new Uint8Array(buf), eocd = -1;
    for (var i = d.length - 22; i >= Math.max(0, d.length - 65557); i--) if (u32(d, i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("not_xlsx");
    var count = u16(d, eocd + 10), p = u32(d, eocd + 16), entries = {};
    for (var n = 0; n < count; n++) {
      if (u32(d, p) !== 0x02014b50) break;
      var nlen = u16(d, p + 28), elen = u16(d, p + 30), clen = u16(d, p + 32);
      entries[utf8(d.subarray(p + 46, p + 46 + nlen))] = { method: u16(d, p + 10), csize: u32(d, p + 20), usize: u32(d, p + 24), off: u32(d, p + 42) };
      p += 46 + nlen + elen + clen;
    }
    return {
      has: function (name) { return !!entries[name]; },
      read: async function (name) {
        var e = entries[name]; if (!e) return null;
        if (e.usize > MAX_UNZIPPED) throw new Error("too_big");
        var start = e.off + 30 + u16(d, e.off + 26) + u16(d, e.off + 28);
        var raw = d.subarray(start, start + e.csize);
        var data = e.method === 0 ? raw : e.method === 8 ? await inflateRaw(raw) : null;
        if (!data) throw new Error("not_xlsx");
        return utf8(data);
      }
    };
  }

  function unesc(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, function (m, g) {
      if (g[0] === "#") { var c = g[1] === "x" || g[1] === "X" ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10); try { return String.fromCodePoint(c); } catch (e) { return ""; } }
      return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[g.toLowerCase()];
    });
  }
  function textOf(xml) {
    var out = "", re = /<t\b[^>]*>([\s\S]*?)<\/t>/g, m;
    xml = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
    while ((m = re.exec(xml))) out += unesc(m[1]);
    return out;
  }
  function colIndex(ref) {
    var m = /^([A-Z]+)/i.exec(ref); if (!m) return -1;
    var n = 0, s = m[1].toUpperCase();
    for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }
  function attr(attrs, name) { var m = new RegExp("(?:^|\\s)" + name + '="([^"]*)"').exec(attrs); return m ? unesc(m[1]) : ""; }

  function parseSheet(xml, shared) {
    var rows = [], re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, m, rowRe = /<row\b([^>]*)>/g;
    var rowNum = 0;
    // walk through the xml sequentially so cells without r= still land in the right row
    var tokens = /<row\b([^>]*)>|<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, t;
    while ((t = tokens.exec(xml))) {
      if (t[0].indexOf("<row") === 0) { var rn = parseInt(attr(t[1], "r"), 10); rowNum = rn ? rn - 1 : rowNum + 1; continue; }
      var a = t[2], inner = t[3] || "", ref = attr(a, "r"), type = attr(a, "t"), ci = colIndex(ref), v;
      if (ci < 0 || ci >= MAX_COLS || rowNum >= MAX_ROWS) continue;
      if (type === "s") { var vm = /<v>([\s\S]*?)<\/v>/.exec(inner); v = vm ? shared[parseInt(vm[1], 10)] || "" : ""; }
      else if (type === "inlineStr") v = textOf(inner);
      else { var v2 = /<v>([\s\S]*?)<\/v>/.exec(inner); v = v2 ? unesc(v2[1]) : ""; }
      (rows[rowNum] = rows[rowNum] || [])[ci] = String(v);
    }
    var out = [];
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r] || [], dense = [];
      for (var c = 0; c < row.length; c++) dense.push(row[c] == null ? "" : row[c]);
      out.push(dense);
    }
    return out;
  }

  async function readXlsx(buf) {
    var zip = openZip(buf);
    if (!zip.has("xl/workbook.xml")) throw new Error("not_xlsx");
    var shared = [];
    var ss = await zip.read("xl/sharedStrings.xml");
    if (ss) { var sre = /<si\b[^>]*>([\s\S]*?)<\/si>/g, sm; while ((sm = sre.exec(ss))) shared.push(textOf(sm[1])); }
    var wb = await zip.read("xl/workbook.xml"), rels = (await zip.read("xl/_rels/workbook.xml.rels")) || "";
    var relMap = {}, rm, rre = /<Relationship\b([^>]*)\/?>/g;
    while ((rm = rre.exec(rels))) relMap[attr(rm[1], "Id")] = attr(rm[1], "Target");
    var sheets = [], shre = /<sheet\b([^>]*)\/?>/g, sh;
    while ((sh = shre.exec(wb))) {
      var rid = attr(sh[1], "r:id"), target = relMap[rid] || "";
      var path = target.charAt(0) === "/" ? target.slice(1) : "xl/" + target;
      var xml = await zip.read(path);
      if (xml) sheets.push({ name: attr(sh[1], "name") || "Sheet" + (sheets.length + 1), rows: parseSheet(xml, shared) });
    }
    if (!sheets.length) throw new Error("not_xlsx");
    return sheets;
  }

  function parseCsv(text) {
    text = text.replace(/^﻿/, "");
    var first = text.split(/\r?\n/, 1)[0] || "", delim = ",";
    var best = 0; [",", ";", "\t"].forEach(function (d) { var n = first.split(d).length; if (n > best) { best = n; delim = d; } });
    var rows = [], row = [], cur = "", q = false;
    for (var i = 0; i < text.length && rows.length < MAX_ROWS; i++) {
      var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cur); cur = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); cur = ""; if (row.some(function (x) { return x !== ""; })) rows.push(row.slice(0, MAX_COLS)); row = []; }
      else cur += ch;
    }
    if (cur !== "" || row.length) { row.push(cur); if (row.some(function (x) { return x !== ""; })) rows.push(row.slice(0, MAX_COLS)); }
    return rows;
  }

  async function readFile(file) {
    if (file.size > MAX_FILE) throw new Error("too_big");
    var name = (file.name || "").toLowerCase();
    if (/\.(csv|txt|tsv)$/.test(name)) return [{ name: "CSV", rows: parseCsv(await file.text()) }];
    if (/\.xlsx$/.test(name) || /\.xlsm$/.test(name)) return readXlsx(await file.arrayBuffer());
    if (/\.xls$/.test(name)) throw new Error("xls");
    throw new Error("unsupported");
  }

  var EMAIL = /^[^\s@,;]{1,64}@[^\s@,;]{1,255}\.[^\s@,;]{2,}$/;
  // Pick the column with the most email-looking values (ignoring a header row).
  function detectEmailColumn(rows) {
    var best = -1, bestN = 0, width = 0;
    rows.slice(0, 200).forEach(function (r) { width = Math.max(width, r.length); });
    for (var c = 0; c < width; c++) {
      var n = 0; rows.slice(0, 200).forEach(function (r) { if (EMAIL.test(String(r[c] || "").trim())) n++; });
      if (n > bestN) { bestN = n; best = c; }
    }
    return best;
  }
  function extractEmails(rows, col, hasHeader) {
    var seen = {}, valid = [], invalid = 0, dup = 0;
    rows.slice(hasHeader ? 1 : 0).forEach(function (r) {
      var v = String(r[col] || "").trim().toLowerCase(); if (!v) return;
      if (!EMAIL.test(v)) { invalid++; return; }
      if (seen[v]) { dup++; return; }
      seen[v] = 1; valid.push(v);
    });
    return { valid: valid, invalid: invalid, duplicates: dup };
  }
  root.XlsxLite = { readFile: readFile, detectEmailColumn: detectEmailColumn, extractEmails: extractEmails, parseCsv: parseCsv };
})(typeof window !== "undefined" ? window : globalThis);
