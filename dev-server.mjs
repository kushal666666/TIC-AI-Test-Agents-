// Local test server: static site + the real API logic with an IN-MEMORY store and a fake mailer (prints emails to console).
// Run: node dev-server.mjs   -> http://localhost:5173   (admin: admin@test.local / dev-admin-pass)
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { makeApp } from "./netlify/functions/lib/core.mjs";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "site");
const data = new Map();
const store = { get: async k => data.has(k) ? JSON.parse(data.get(k)) : null, set: async (k, v) => void data.set(k, JSON.stringify(v)), delete: async k => void data.delete(k), list: async p => [...data.keys()].filter(k => k.startsWith(p)) };
const mail = { send: async m => { console.log("[FAKE EMAIL]", m.to, "\n" + m.text); } };
const env = { APP_SECRET: "dev-only-secret-".repeat(4), ADMIN_EMAIL: "admin@test.local", ADMIN_PASSWORD: "dev-admin-pass", SITE_URL: "http://localhost:5173" };
const app = makeApp({ store, mail, env });
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
http.createServer(async (req, res) => {
  const p = decodeURIComponent(req.url.split("?")[0]);
  if (p.startsWith("/api/")) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await app(new Request("http://localhost:5173" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) }));
    const h = {}; r.headers.forEach((v, k) => h[k] = v);
    res.writeHead(r.status, h); return res.end(Buffer.from(await r.arrayBuffer()));
  }
  const f = path.join(root, path.normalize(p === "/" ? "/index.html" : p));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res);
}).listen(5173, () => console.log("http://localhost:5173"));
