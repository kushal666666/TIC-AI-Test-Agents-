import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../netlify/functions/lib/core.mjs";

function setup(mailFails = false) {
  const data = new Map();
  const store = {
    get: async (k) => (data.has(k) ? JSON.parse(data.get(k)) : null),
    set: async (k, v) => void data.set(k, JSON.stringify(v)),
    delete: async (k) => void data.delete(k),
    list: async (p) => [...data.keys()].filter((k) => k.startsWith(p)),
  };
  const sent = [];
  const mail = { send: async (m) => { if (mailFails) throw new Error("smtp"); sent.push(m); } };
  const env = { APP_SECRET: "x".repeat(40), ADMIN_EMAIL: "Admin@Example.com", ADMIN_PASSWORD: "adminpass-123", SITE_URL: "https://site.test" };
  let t = 1_700_000_000_000;
  const app = makeApp({ store, mail, env, now: () => t });
  const call = async (method, path, b, cookie) => {
    const h = { "x-tic": "1", "content-type": "application/json" };
    if (cookie) h.cookie = cookie;
    const r = await app(new Request("https://site.test" + path, { method, headers: h, body: b ? JSON.stringify(b) : undefined }));
    return { status: r.status, body: await r.json(), cookie: (r.headers.get("set-cookie") || "").split(";")[0] };
  };
  return { call, sent, data, advance: (ms) => (t += ms) };
}
const KEY = "gsk_" + "A1b2C3d4".repeat(5);

test("full flow: admin adds user, temp password, forced change, profile + key persist encrypted", async () => {
  const { call, sent, data } = setup();
  const a = await call("POST", "/api/login", { email: "admin@example.com", password: "adminpass-123" });
  assert.equal(a.status, 200); assert.equal(a.body.role, "admin");
  const add = await call("POST", "/api/admin/users", { emails: "Raju@Shop.in, bad-email\nraju@shop.in" }, a.cookie);
  assert.deepEqual(add.body.added, ["raju@shop.in"]); assert.deepEqual(add.body.invalid, ["bad-email"]);
  assert.equal(sent.length, 1); assert.equal(add.body.manual.length, 0);
  const temp = sent[0].text.match(/Temporary password: (\S+)/)[1];
  assert.equal(temp.length, 10);
  assert.equal((await call("POST", "/api/login", { email: "raju@shop.in", password: "wrong" })).status, 401);
  const u = await call("POST", "/api/login", { email: "raju@shop.in", password: temp });
  assert.equal(u.status, 200); assert.equal(u.body.mustChange, true);
  assert.equal((await call("PUT", "/api/profile", { profile: { "Business name": "X" } }, u.cookie)).status, 403);
  assert.equal((await call("POST", "/api/password", { current: temp, next: "short" }, u.cookie)).status, 400);
  assert.equal((await call("POST", "/api/password", { current: temp, next: "MyNewPass99" }, u.cookie)).status, 200);
  assert.equal((await call("POST", "/api/login", { email: "raju@shop.in", password: temp })).status, 401);
  const u2 = await call("POST", "/api/login", { email: "raju@shop.in", password: "MyNewPass99" });
  assert.equal(u2.body.mustChange, false);
  assert.equal((await call("PUT", "/api/profile", { profile: { "Business name": "Sri Lakshmi", "What we sell": "Sarees", bad: 5 } }, u2.cookie)).status, 200);
  assert.equal((await call("PUT", "/api/key", { key: "nope" }, u2.cookie)).status, 400);
  assert.equal((await call("PUT", "/api/key", { key: KEY }, u2.cookie)).status, 200);
  const me = await call("GET", "/api/me", null, u2.cookie);
  assert.equal(me.body.profile["Business name"], "Sri Lakshmi"); assert.equal(me.body.profile.bad, undefined); assert.equal(me.body.hasKey, true);
  assert.equal((await call("GET", "/api/key", null, u2.cookie)).body.key, KEY);
  assert.ok(!data.get("user/raju@shop.in").includes(KEY), "key must not be stored in plaintext");
  assert.equal((await call("GET", "/api/admin/users", null, u2.cookie)).status, 403);
  const list = await call("GET", "/api/admin/users", null, a.cookie);
  assert.equal(list.body.users[0].hasKey, true);
  // removal takes effect immediately
  await call("DELETE", "/api/admin/users", { email: "raju@shop.in" }, a.cookie);
  assert.equal((await call("GET", "/api/me", null, u2.cookie)).status, 403);
  assert.equal((await call("POST", "/api/login", { email: "raju@shop.in", password: "MyNewPass99" })).status, 401);
});

test("email failure returns temp password to admin; reset works", async () => {
  const { call } = setup(true);
  const a = await call("POST", "/api/login", { email: "admin@example.com", password: "adminpass-123" });
  const add = await call("POST", "/api/admin/users", { emails: "a@b.in" }, a.cookie);
  assert.equal(add.body.emailed.length, 0); assert.equal(add.body.manual[0].email, "a@b.in");
  const reset = await call("POST", "/api/admin/reset", { email: "a@b.in" }, a.cookie);
  assert.equal(reset.body.emailed, false);
  assert.equal((await call("POST", "/api/login", { email: "a@b.in", password: reset.body.tempPassword })).status, 200);
});

test("not-allowed email, admin impersonation, rate limit, CSRF header, expiry", async () => {
  const { call, advance } = setup();
  assert.equal((await call("POST", "/api/login", { email: "ghost@x.in", password: "anything123" })).status, 401);
  let r;
  for (let i = 0; i < 8; i++) r = await call("POST", "/api/login", { email: "admin@example.com", password: "bad" + i });
  assert.equal((await call("POST", "/api/login", { email: "admin@example.com", password: "adminpass-123" })).status, 429);
  advance(16 * 60 * 1000);
  const ok = await call("POST", "/api/login", { email: "admin@example.com", password: "adminpass-123" });
  assert.equal(ok.status, 200);
  assert.equal((await call("GET", "/api/me", null, "session=forged.token")).status, 401);
  advance(8 * 24 * 3600 * 1000);
  assert.equal((await call("GET", "/api/me", null, ok.cookie)).status, 401);
  const { call: _c } = setup();
});

test("rejects POST without x-tic header and unconfigured secret", async () => {
  const { call } = setup();
  const app2 = makeApp({ store: {}, mail: null, env: { APP_SECRET: "short" } });
  assert.equal((await app2(new Request("https://s.test/api/me"))).status, 500);
  const app3 = makeApp({ store: { get: async () => null, set: async () => {}, delete: async () => {} }, mail: null, env: { APP_SECRET: "x".repeat(40) } });
  assert.equal((await app3(new Request("https://s.test/api/login", { method: "POST", body: "{}" }))).status, 400);
});
