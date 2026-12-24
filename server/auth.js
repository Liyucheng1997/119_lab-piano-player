// 账号:密码用 scrypt 加盐存储;登录态是随机令牌,库里只存它的哈希。

const crypto = require("node:crypto");
const { promisify } = require("node:util");
const scrypt = promisify(crypto.scrypt);

const COST = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const SESSION_DAYS = 60;

// scrypt 每次占 32 MB 内存:同时最多算两个,排队太长就让客户端稍后再试
let running = 0;
const queue = [];
async function limited(job) {
  if (running >= 2) {
    if (queue.length >= 40) throw Object.assign(new Error("现在人有点多，请稍后再试"), { status: 503 });
    await new Promise((resolve) => queue.push(resolve));
  }
  running++;
  try {
    return await job();
  } finally {
    running--;
    queue.shift()?.();
  }
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await limited(() => scrypt(password.normalize("NFKC"), salt, 32, COST));
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

async function checkPassword(password, stored) {
  const [, N, r, p, salt, key] = stored.split("$");
  const expected = Buffer.from(key, "base64");
  const actual = await limited(() => scrypt(password.normalize("NFKC"), Buffer.from(salt, "base64"), expected.length, { N: +N, r: +r, p: +p, maxmem: COST.maxmem }));
  return crypto.timingSafeEqual(actual, expected);
}

// 名字不存在时也照样算一遍,免得从响应快慢看出哪些名字注册过
let decoy = null;
const wasteTime = async (password) => {
  decoy ??= await hashPassword(crypto.randomBytes(12).toString("hex"));
  await checkPassword(password, decoy);
};

const newToken = () => crypto.randomBytes(32).toString("base64url");
const tokenHash = (token) => crypto.createHash("sha256").update(token).digest("hex");
const sessionExpiry = () => Date.now() + SESSION_DAYS * 864e5;

/** 名字规则:2 到 20 个文字、数字、下划线或短横线;大小写与全半角视为相同 */
function readName(value) {
  const name = String(value ?? "").normalize("NFKC").trim();
  if (!/^[\p{L}\p{N}_-]{2,20}$/u.test(name)) return null;
  return { name, key: name.toLowerCase() };
}
const passwordProblem = (value) =>
  typeof value !== "string" || value.length < 8 ? "密码至少 8 位" : value.length > 200 ? "密码太长了" : null;

/** 固定时间窗内的次数限制 */
function createLimiter(max, windowMs) {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    hits.forEach((h, k) => h.until <= now && hits.delete(k));
  }, windowMs);
  sweep.unref();
  const get = (key) => {
    const h = hits.get(key);
    return h && h.until > Date.now() ? h : null;
  };
  return {
    blocked: (key) => (get(key)?.n || 0) >= max,
    hit(key) {
      const h = get(key);
      if (h) h.n++;
      else hits.set(key, { n: 1, until: Date.now() + windowMs });
    },
    clear: (key) => hits.delete(key),
  };
}

module.exports = { hashPassword, checkPassword, wasteTime, newToken, tokenHash, sessionExpiry, readName, passwordProblem, createLimiter, SESSION_DAYS };
