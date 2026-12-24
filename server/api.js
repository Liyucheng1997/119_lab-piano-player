// 账号与记录接口。Claude 密钥不经过这里:它只在用户自己的浏览器里,直接发给 Anthropic。

const auth = require("./auth");

const MAX_BODY = 400 * 1024;
const WORK_ID = /^[a-z0-9]{6,24}$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return reject(new HttpError(415, "请求格式不对"));
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, "内容太大了"));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
        resolve(body);
      } catch {
        reject(new HttpError(400, "请求格式不对"));
      }
    });
    req.on("error", reject);
  });
}

const isText = (v, max) => typeof v === "string" && v.length <= max;
function readWork(body, id) {
  const { createdAt, mood, raw, cost, from } = body;
  const ok = body.id === id && Number.isFinite(createdAt) && isText(mood, 12000) && raw && typeof raw === "object" && isText(raw.title, 200) && raw.title
    && Array.isArray(raw.measures) && raw.measures.length > 0 && raw.measures.length <= 400 && raw.measures.every((m) => m && isText(m.r, 4000) && isText(m.l, 4000));
  if (!ok) fail(400, "曲子的内容不完整");
  return { id, createdAt, mood, raw, cost: Number.isFinite(cost) ? cost : 0, from: typeof from === "string" ? from : null };
}

/** publicUrl:正式网址,用来核对来源、决定 Cookie 是否只走 HTTPS;clientIp(req) 取访客地址 */
function createApi({ store, publicUrl, clientIp, openRegistration = true }) {
  const origin = publicUrl ? new URL(publicUrl).origin : null;
  const secure = !!origin && origin.startsWith("https:");
  const COOKIE = secure ? "__Host-piano" : "piano";
  const loginByIp = auth.createLimiter(30, 10 * 60e3), loginByName = auth.createLimiter(10, 10 * 60e3), registerByIp = auth.createLimiter(6, 60 * 60e3), writes = auth.createLimiter(400, 10 * 60e3);

  const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  const readToken = (req) => {
    for (const part of (req.headers.cookie || "").split(";")) {
      const [k, v] = part.trim().split("=");
      if (k === COOKIE && v) return v;
    }
    return null;
  };
  function open(res, userId) {
    const token = auth.newToken();
    store.addSession(auth.tokenHash(token), userId, auth.sessionExpiry());
    res.setHeader("Set-Cookie", cookie(token, auth.SESSION_DAYS * 86400));
  }
  function whoami(req, res) {
    const token = readToken(req);
    if (!token) return null;
    const hash = auth.tokenHash(token);
    const row = store.session(hash);
    if (!row) return null;
    // 常来的人一直保持登录:过了三分之一有效期就续上
    if (row.expires_at - Date.now() < (auth.SESSION_DAYS * 864e5 * 2) / 3) {
      store.extendSession(hash, auth.sessionExpiry());
      res.setHeader("Set-Cookie", cookie(token, auth.SESSION_DAYS * 86400));
    }
    return { id: row.id, name: row.name, hash };
  }
  // 只接受本站页面发来的修改请求
  function sameOrigin(req) {
    const from = req.headers.origin;
    if (from) return from === (origin || `http://${req.headers.host}`);
    return req.headers["sec-fetch-site"] === "same-origin";
  }
  async function verify(req, name, password) {
    const ip = clientIp(req);
    if (loginByIp.blocked(ip) || loginByName.blocked(name.key)) fail(429, "试得太多了，十分钟后再来");
    const user = store.userByName(name.key);
    const ok = user ? await auth.checkPassword(password, user.password) : (await auth.wasteTime(password), false);
    if (!ok) {
      loginByIp.hit(ip);
      loginByName.hit(name.key);
      fail(401, "名字或密码不对");
    }
    loginByName.clear(name.key);
    return user;
  }
  const publicUser = (u) => ({ id: u.id, name: u.name });

  const routes = {
    "GET /api/health": () => ({ ok: true }),
    "GET /api/session": (c) => ({ user: c.user ? publicUser(c.user) : null, registration: openRegistration }),
    "POST /api/register": async ({ req, res, body }) => {
      if (!openRegistration) fail(403, "现在不开放注册");
      const name = auth.readName(body.name);
      if (!name) fail(400, "名字用 2 到 20 个文字或数字");
      const problem = auth.passwordProblem(body.password);
      if (problem) fail(400, problem);
      const ip = clientIp(req);
      if (registerByIp.blocked(ip)) fail(429, "注册得太频繁了，过一小时再来");
      if (store.userByName(name.key)) fail(409, "这个名字已经有人用了");
      registerByIp.hit(ip);
      const id = store.addUser(name.name, name.key, await auth.hashPassword(body.password));
      if (id === null) fail(409, "这个名字已经有人用了");
      open(res, id);
      return { user: { id, name: name.name } };
    },
    "POST /api/login": async ({ req, res, body }) => {
      const name = auth.readName(body.name);
      if (!name || !isText(body.password, 200)) fail(401, "名字或密码不对");
      const user = await verify(req, name, body.password);
      open(res, user.id);
      return { user: publicUser(user) };
    },
    "POST /api/logout": ({ res, user }) => {
      if (user) store.dropSession(user.hash);
      res.setHeader("Set-Cookie", cookie("", 0));
      return { ok: true };
    },
    "POST /api/password": async ({ req, user, body }) => {
      const problem = auth.passwordProblem(body.next);
      if (problem) fail(400, problem);
      if (!isText(body.password, 200)) fail(401, "原来的密码不对");
      const { key } = auth.readName(user.name);
      await verify(req, { key }, body.password);
      store.setPassword(user.id, await auth.hashPassword(body.next));
      store.dropOtherSessions(user.id, user.hash); // 其他设备都要重新登录
      return { ok: true };
    },
    "POST /api/account/delete": async ({ req, res, user, body }) => {
      if (!isText(body.password, 200)) fail(401, "密码不对");
      await verify(req, { key: auth.readName(user.name).key }, body.password);
      store.dropUser(user.id);
      res.setHeader("Set-Cookie", cookie("", 0));
      return { ok: true };
    },
    "GET /api/works": ({ user }) => `{"works":[${store.listWorks(user.id).join(",")}]}`,
    "PUT /api/works": ({ user, body }) => {
      if (!WORK_ID.test(body.id || "")) fail(400, "曲子的内容不完整");
      if (!store.putWork(user.id, readWork(body, body.id))) fail(409, `每个账号最多存 ${store.LIMITS.works} 首，先删掉几首吧`);
      return { ok: true };
    },
    "POST /api/works/delete": ({ user, body }) => {
      store.dropWork(user.id, String(body.id));
      return { ok: true };
    },
    "GET /api/guides": ({ user, url }) => {
      const key = url.searchParams.get("key");
      if (key === null) return { keys: store.guideKeys(user.id) };
      return store.guide(user.id, key) || fail(404, "没有这份赏析");
    },
    "PUT /api/guides": ({ user, body }) => {
      const { key, guide } = body;
      if (!isText(key, 600) || !key || !guide || !isText(guide.intro, 8000) || !Array.isArray(guide.sections) || !Array.isArray(guide.tips)) fail(400, "赏析的内容不完整");
      if (!store.putGuide(user.id, key, guide)) fail(409, "存的赏析太多了");
      return { ok: true };
    },
  };
  const open_ = new Set(["GET /api/health", "GET /api/session", "POST /api/register", "POST /api/login", "POST /api/logout"]);

  return async function handle(req, res, url) {
    const send = (status, value) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(typeof value === "string" ? value : JSON.stringify(value));
    };
    try {
      const name = `${req.method} ${url.pathname}`;
      const route = Object.hasOwn(routes, name) ? routes[name] : fail(404, "没有这个接口");
      const changes = req.method !== "GET";
      if (changes && !sameOrigin(req)) fail(403, "请从网站页面操作");
      const user = whoami(req, res);
      if (!open_.has(name) && !user) fail(401, "请先登录");
      if (changes && user) {
        if (writes.blocked(user.id)) fail(429, "操作太频繁，歇一会儿");
        writes.hit(user.id);
      }
      const body = changes ? await readBody(req) : null;
      send(200, await route({ req, res, url, user, body }));
    } catch (e) {
      if (!e.status) console.error("[api]", req.method, url.pathname, e);
      if (!res.headersSent) send(e.status || 500, { error: e.status ? e.message : "服务器出错了，请稍后再试" });
    }
  };
}

module.exports = { createApi };
