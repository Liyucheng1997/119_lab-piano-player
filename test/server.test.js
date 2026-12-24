const assert = require("node:assert/strict");
const test = require("node:test");
const { createServer } = require("../server.js");
const { openStore } = require("../server/store");

async function start(options = {}) {
  const store = openStore(":memory:");
  const server = createServer({ publicUrl: "https://piano.example", store, ...options });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  /** 一个浏览器:自己记 Cookie */
  const browser = (ip = "10.0.0.1") => {
    let cookie = "";
    return async (method, url, body, headers = {}) => {
      const res = await fetch(base + url, {
        method, redirect: "manual",
        headers: { origin: "https://piano.example", "x-real-ip": ip, cookie, ...(body !== undefined && { "content-type": "application/json" }), ...headers },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, json, text, set, headers: res.headers, get cookie() { return cookie; } };
    };
  };
  return { browser, store, base, stop: () => new Promise((r) => server.close(r)) };
}
const work = (id = "abc1234") => ({ id, createdAt: 1, mood: "下雨", raw: { title: "雨", measures: [{ r: "C5:w", l: "C3:w" }] }, cost: 0.3, from: null });

test("注册、登录、退出;Cookie 安全,密码不落明文", async (t) => {
  const s = await start();
  t.after(s.stop);
  const a = s.browser();
  assert.deepEqual((await a("GET", "/api/session")).json, { user: null, registration: true });
  assert.equal((await a("POST", "/api/register", { name: "小雨", password: "short" })).status, 400);
  assert.equal((await a("POST", "/api/register", { name: "<b>", password: "long-enough" })).status, 400);
  const reg = await a("POST", "/api/register", { name: "小雨", password: "long-enough" });
  assert.equal(reg.status, 200);
  assert.match(reg.set, /^__Host-piano=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  assert.equal((await a("GET", "/api/session")).json.user.name, "小雨");
  const row = s.store.userByName("小雨");
  assert.match(row.password, /^scrypt\$/);
  assert.ok(!JSON.stringify(row).includes("long-enough"));
  assert.equal((await s.browser()("POST", "/api/register", { name: "小雨", password: "another-one" })).status, 409);

  const old = reg.cookie;
  await a("POST", "/api/logout", {});
  assert.equal((await s.browser()("GET", "/api/works", undefined, { cookie: old })).status, 401, "退出后旧令牌必须失效");
  assert.equal((await a("POST", "/api/login", { name: "小雨", password: "wrong-pass" })).status, 401);
  assert.equal((await a("POST", "/api/login", { name: "小雨", password: "long-enough" })).status, 200);
});

test("每个人只看得到自己的记录", async (t) => {
  const s = await start();
  t.after(s.stop);
  const a = s.browser(), b = s.browser("10.0.0.2"), guest = s.browser("10.0.0.3");
  await a("POST", "/api/register", { name: "aa", password: "password-a" });
  await b("POST", "/api/register", { name: "bb", password: "password-b" });
  assert.equal((await a("PUT", "/api/works", work())).status, 200);
  const guide = { intro: "x", tips: [], sections: [] };
  assert.equal((await a("PUT", "/api/guides", { key: "k.mxl", guide })).status, 200);
  assert.equal((await a("GET", "/api/works")).json.works[0].raw.title, "雨");
  assert.deepEqual((await a("GET", "/api/guides")).json.keys, ["k.mxl"]);
  assert.deepEqual((await a("GET", "/api/guides?key=k.mxl")).json, guide);

  assert.deepEqual((await b("GET", "/api/works")).json.works, []);
  assert.equal((await b("GET", "/api/guides?key=k.mxl")).status, 404);
  await b("POST", "/api/works/delete", { id: "abc1234" });
  assert.equal((await a("GET", "/api/works")).json.works.length, 1, "别人删不掉我的曲子");
  for (const [m, u, body] of [["GET", "/api/works"], ["PUT", "/api/works", work()], ["GET", "/api/guides"], ["PUT", "/api/guides", { key: "k", guide }], ["POST", "/api/password", {}], ["POST", "/api/account/delete", {}]]) {
    assert.equal((await guest(m, u, body)).status, 401, `游客不能 ${m} ${u}`);
  }
});

test("改密码会让其他设备下线;删账号清空记录", async (t) => {
  const s = await start();
  t.after(s.stop);
  const a = s.browser(), phone = s.browser("10.0.0.9");
  await a("POST", "/api/register", { name: "aa", password: "password-a" });
  await phone("POST", "/api/login", { name: "AA", password: "password-a" });
  await a("PUT", "/api/works", work());
  assert.equal((await a("POST", "/api/password", { password: "nope-nope", next: "password-new" })).status, 401);
  assert.equal((await a("POST", "/api/password", { password: "password-a", next: "password-new" })).status, 200);
  assert.equal((await a("GET", "/api/works")).status, 200);
  assert.equal((await phone("GET", "/api/works")).status, 401);
  assert.equal((await a("POST", "/api/account/delete", { password: "password-new" })).status, 200);
  assert.equal(s.store.listUsers().length, 0);
  assert.equal((await a("GET", "/api/works")).status, 401);
  const next = await a("POST", "/api/register", { name: "cc", password: "password-c" });
  assert.equal(next.json.user.id, 2, "删掉的编号不能分给新人");
});

test("挡住跨站请求、撞密码、超大与畸形内容", async (t) => {
  const s = await start();
  t.after(s.stop);
  const a = s.browser();
  await a("POST", "/api/register", { name: "aa", password: "password-a" });
  assert.equal((await a("PUT", "/api/works", work(), { origin: "https://evil.example" })).status, 403);
  assert.equal((await a("PUT", "/api/works", JSON.stringify(work()), { "content-type": "text/plain" })).status, 415);
  assert.equal((await a("PUT", "/api/works", { ...work(), mood: "x".repeat(500 * 1024) })).status, 413);
  assert.equal((await a("PUT", "/api/works", { ...work(), raw: { title: "x", measures: [1] } })).status, 400);
  assert.equal((await a("PUT", "/api/works", { ...work("../../etc") })).status, 400);
  assert.equal((await a("GET", "/api/__proto__")).status, 404);
  const thief = s.browser("10.6.6.6");
  let last;
  for (let i = 0; i < 11; i++) last = await thief("POST", "/api/login", { name: "aa", password: `guess-${i}-guess` });
  assert.equal(last.status, 429);
});

test("静态文件:不能越界、畸形网址不崩、页面带安全策略;公开部署时关掉识谱接口", async (t) => {
  const s = await start();
  t.after(s.stop);
  const a = s.browser();
  const home = await a("GET", "/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-security-policy"), /script-src 'self' https:\/\/cdn\.jsdelivr\.net 'sha256-/);
  assert.equal((await a("GET", "/", undefined, { "if-none-match": home.headers.get("etag") })).status, 304);
  for (const url of ["/%", "/%00", "/..%2fserver.js", "/..%2f..%2fdata%2fpiano.db", "/%2e%2e/package.json", "/originals"]) {
    const { status } = await a("GET", url);
    assert.ok([400, 403, 404].includes(status), `${url} → ${status}`);
  }
  assert.equal((await a("POST", "/api/recognize-guitar", {})).status, 404);
  assert.equal((await a("GET", "/api/health")).status, 200);
});

test("关闭注册;本机模式没有账号接口", async (t) => {
  const closed = await start({ registration: "closed" });
  t.after(closed.stop);
  assert.equal((await closed.browser()("POST", "/api/register", { name: "aa", password: "password-a" })).status, 403);
  const local = await start({ publicUrl: "" });
  t.after(local.stop);
  assert.equal((await local.browser()("GET", "/api/session")).status, 404);
});
