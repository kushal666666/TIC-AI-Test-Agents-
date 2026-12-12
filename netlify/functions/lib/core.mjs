// Backend logic, independent of Netlify so it can be unit-tested.
// Dependencies (store, mail, env) are injected by api.mjs (real) or tests (fake).
// Users: admin adds an email -> server makes a random temporary password -> user must set their own on first login.
import crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);
const sha = (s) => crypto.createHash("sha256").update(s).digest();
const b64u = (buf) => Buffer.from(buf).toString("base64url");
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const GROQ_KEY_RE = /^gsk_[A-Za-z0-9]{20,}$/;
const WEEK = 7 * 24 * 3600;
const MAX_FAILS = 8;
const WINDOW_MS = 15 * 60 * 1000;
const PW_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}
const err = (code, message, status) => json({ error: message, code }, status);
const safeEqual = (a, b) => crypto.timingSafeEqual(sha(String(a)), sha(String(b)));
export const normEmail = (e) => String(e || "").trim().toLowerCase();

export function tempPassword() {
  let p = "";
  for (let i = 0; i < 10; i++) p += PW_ALPHABET[crypto.randomInt(PW_ALPHABET.length)];
  return p;
}
async function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  const h = await scrypt(pw, salt, 64);
  return { salt: b64u(salt), hash: b64u(h) };
}
async function checkPw(pw, rec) {
  if (!rec || !rec.salt) return false;
  const h = await scrypt(pw, Buffer.from(rec.salt, "base64url"), 64);
  const want = Buffer.from(rec.hash, "base64url");
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}

export function makeApp({ store, mail, env, now = () => Date.now() }) {
  const secret = env.APP_SECRET || "";
  const sessKey = sha("session:" + secret);
  const encKey = sha("enc:" + secret);
  const adminEmail = normEmail(env.ADMIN_EMAIL);

  function encrypt(plain) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", encKey, iv);
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return b64u(Buffer.concat([iv, c.getAuthTag(), ct]));
  }
  function decrypt(token) {
    const raw = Buffer.from(token, "base64url");
    const d = crypto.createDecipheriv("aes-256-gcm", encKey, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  }
  function makeToken(email, role) {
    const payload = b64u(JSON.stringify({ e: email, r: role, x: Math.floor(now() / 1000) + WEEK }));
    return payload + "." + b64u(crypto.createHmac("sha256", sessKey).update(payload).digest());
  }
  function readToken(token) {
    const [payload, sig] = String(token || "").split(".");
    if (!payload || !sig) return null;
    const want = b64u(crypto.createHmac("sha256", sessKey).update(payload).digest());
    if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
    try {
      const p = JSON.parse(Buffer.from(payload, "base64url").toString());
      if (!p.e || p.x < Math.floor(now() / 1000)) return null;
      return { email: p.e, role: p.r };
    } catch {
      return null;
    }
  }
  const cookieHeader = (v, maxAge) => `session=${v}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
  function getSession(req) {
    const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)session=([^;]+)/);
    return m ? readToken(m[1]) : null;
  }

  async function rlKey(req, email) {
    const ip = (req.headers.get("x-nf-client-connection-ip") || req.headers.get("x-forwarded-for") || "?").split(",")[0].trim();
    return "rl/" + sha(ip + "|" + email).toString("hex").slice(0, 32);
  }
  async function rlBlocked(key) {
    const r = await store.get(key);
    return !!(r && now() - r.first < WINDOW_MS && r.n >= MAX_FAILS);
  }
  async function rlFail(key) {
    const r = await store.get(key);
    if (!r || now() - r.first >= WINDOW_MS) await store.set(key, { n: 1, first: now() });
    else await store.set(key, { n: r.n + 1, first: r.first });
  }
  const body = async (req) => {
    try {
      return await req.json();
    } catch {
      return {};
    }
  };

  async function setTemp(email) {
    const pw = tempPassword();
    const u = (await store.get("user/" + email)) || {};
    u.pw = await hashPw(pw);
    u.mustChange = true;
    await store.set("user/" + email, u);
    return pw;
  }
  async function sendWelcome(to, pw, reset) {
    await mail.send({
      to,
      subject: reset ? "Mee AI Business Team password reset" : "Mee AI Business Team access ready",
      text:
        "Namaste!\n\n" + (reset ? "Mee password reset chesamu.\n\n" : "Meeku AI Business Team (Marketing, Sales, Legal, Operations agents) access ichamu.\n\n") +
        "Site: " + (env.SITE_URL || "(host ni adagandi)") + "\nEmail: " + to + "\nTemporary password: " + pw +
        "\n\nFirst login lo mee kosam kotha password pettukovali. Mee Groq API key tho start cheyandi.\n",
    });
  }

  async function handle(req) {
    if (secret.length < 32) return err("not_configured", "Server not configured (APP_SECRET missing or too short).", 500);
    const path = new URL(req.url).pathname.replace(/\/+$/, "");
    const method = req.method;
    if (method !== "GET" && req.headers.get("x-tic") !== "1") return err("bad_request", "Bad request", 400);

    if (path === "/api/login" && method === "POST") {
      const b = await body(req);
      const email = normEmail(b.email);
      const password = String(b.password || "");
      const generic = () => err("bad_login", "Wrong email or password, or no access yet.", 401);
      if (!EMAIL_RE.test(email) || !password) return generic();
      const rk = await rlKey(req, email);
      if (await rlBlocked(rk)) return err("rate_limited", "Too many attempts. Try again in 15 minutes.", 429);
      let role = null, mustChange = false;
      if (email === adminEmail) {
        if (env.ADMIN_PASSWORD && safeEqual(password, env.ADMIN_PASSWORD)) role = "admin";
      } else if (await store.get("allow/" + email)) {
        const u = await store.get("user/" + email);
        if (u && (await checkPw(password, u.pw))) {
          role = "user";
          mustChange = !!u.mustChange;
        }
      }
      if (!role) {
        await rlFail(rk);
        return generic();
      }
      await store.delete(rk);
      const u = (await store.get("user/" + email)) || {};
      u.lastLogin = new Date(now()).toISOString();
      await store.set("user/" + email, u);
      return json({ ok: true, email, role, mustChange }, 200, { "set-cookie": cookieHeader(makeToken(email, role), WEEK) });
    }
    if (path === "/api/logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": cookieHeader("", 0) });

    const s = getSession(req);
    if (!s) return err("need_login", "Please log in.", 401);
    if (s.role === "admin" && s.email !== adminEmail) return err("forbidden", "Forbidden", 403);
    if (s.role !== "admin" && !(await store.get("allow/" + s.email))) return err("removed", "Your access was removed.", 403);
    const u0 = (await store.get("user/" + s.email)) || {};
    const mustChange = s.role !== "admin" && !!u0.mustChange;

    if (path === "/api/me" && method === "GET") {
      return json({ email: s.email, role: s.role, mustChange, profile: u0.profile || {}, hasKey: !!u0.keyEnc });
    }
    if (path === "/api/password" && method === "POST") {
      if (s.role === "admin") return err("admin_pw", "Admin password is set in Netlify settings.", 400);
      const b = await body(req);
      const next = String(b.next || "");
      if (!(await checkPw(String(b.current || ""), u0.pw))) return err("wrong_current", "Current password is wrong.", 400);
      if (next.length < 8 || next.length > 100) return err("pw_short", "New password needs at least 8 characters.", 400);
      if (next === String(b.current)) return err("pw_same", "New password must be different.", 400);
      u0.pw = await hashPw(next);
      u0.mustChange = false;
      await store.set("user/" + s.email, u0);
      return json({ ok: true });
    }
    if (mustChange) return err("mustChange", "mustChange", 403);

    if (path === "/api/profile" && method === "PUT") {
      const src = (await body(req)).profile;
      const p = {};
      if (src && typeof src === "object") {
        for (const k of Object.keys(src).slice(0, 25)) if (typeof src[k] === "string") p[String(k).slice(0, 80)] = src[k].slice(0, 600);
      }
      u0.profile = p;
      await store.set("user/" + s.email, u0);
      return json({ ok: true });
    }
    if (path === "/api/key") {
      if (method === "GET") {
        if (!u0.keyEnc) return json({ key: "" });
        try {
          return json({ key: decrypt(u0.keyEnc) });
        } catch {
          return json({ key: "" });
        }
      }
      if (method === "PUT") {
        const k = String((await body(req)).key || "").trim();
        if (!GROQ_KEY_RE.test(k)) return err("bad_key", "Key must start with gsk_.", 400);
        u0.keyEnc = encrypt(k);
        await store.set("user/" + s.email, u0);
        return json({ ok: true });
      }
      if (method === "DELETE") {
        delete u0.keyEnc;
        await store.set("user/" + s.email, u0);
        return json({ ok: true });
      }
    }

    if (path.startsWith("/api/admin/")) {
      if (s.role !== "admin") return err("admin_only", "Admin only", 403);
      if (path === "/api/admin/users" && method === "GET") {
        const users = [];
        for (const k of await store.list("allow/")) {
          const email = k.slice(6);
          const a = (await store.get(k)) || {};
          const u = (await store.get("user/" + email)) || {};
          users.push({ email, added: a.added || "", lastLogin: u.lastLogin || "", pending: !!u.mustChange, hasProfile: !!(u.profile && Object.keys(u.profile).length), hasKey: !!u.keyEnc });
        }
        users.sort((x, y) => x.email.localeCompare(y.email));
        return json({ users });
      }
      if (path === "/api/admin/users" && method === "POST") {
        const b = await body(req);
        const list = String(b.emails || "").split(/[\s,;]+/).map(normEmail).filter(Boolean);
        const added = [], skipped = [], invalid = [], emailed = [], manual = [];
        const created = [];
        for (const email of [...new Set(list)].slice(0, 100)) {
          if (!EMAIL_RE.test(email)) { invalid.push(email); continue; }
          if (email === adminEmail || (await store.get("allow/" + email))) { skipped.push(email); continue; }
          await store.set("allow/" + email, { added: new Date(now()).toISOString() });
          created.push({ email, pw: await setTemp(email) });
          added.push(email);
        }
        const results = await Promise.allSettled(
          created.map((c) => (b.notify !== false && mail ? sendWelcome(c.email, c.pw, false) : Promise.reject(new Error("no mail"))))
        );
        results.forEach((r, i) => {
          if (r.status === "fulfilled") emailed.push(created[i].email);
          else manual.push({ email: created[i].email, tempPassword: created[i].pw });
        });
        return json({ added, skipped, invalid, emailed, manual });
      }
      if (path === "/api/admin/reset" && method === "POST") {
        const email = normEmail((await body(req)).email);
        if (!email || !(await store.get("allow/" + email))) return err("no_user", "User not found", 404);
        const pw = await setTemp(email);
        if (mail) { try { await sendWelcome(email, pw, true); return json({ ok: true, emailed: true }); } catch {} }
        return json({ ok: true, emailed: false, tempPassword: pw });
      }
      if (path === "/api/admin/users" && method === "DELETE") {
        const email = normEmail((await body(req)).email);
        if (!EMAIL_RE.test(email)) return err("bad_email", "Bad email", 400);
        await store.delete("allow/" + email);
        await store.delete("user/" + email);
        return json({ ok: true });
      }
    }
    return err("not_found", "Not found", 404);
  }
  return handle;
}
