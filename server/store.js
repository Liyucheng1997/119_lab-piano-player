// 数据存储:一个 SQLite 文件(Node 自带的 node:sqlite,无需安装依赖)。

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const LIMITS = { works: 300, guides: 800 }; // 每个账号最多存多少

function openStore(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 4000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, -- 删号后编号不复用,浏览器里按编号存的东西不会串给别人
      name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, password TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS works (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE TABLE IF NOT EXISTS guides (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY (user_id, key)
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  `);
  const q = (sql) => db.prepare(sql);
  const sql = {
    addUser: q("INSERT INTO users (name, name_key, password, created_at) VALUES (?, ?, ?, ?)"),
    byName: q("SELECT * FROM users WHERE name_key = ?"),
    byId: q("SELECT * FROM users WHERE id = ?"),
    setPassword: q("UPDATE users SET password = ? WHERE id = ?"),
    dropUser: q("DELETE FROM users WHERE id = ?"),
    users: q("SELECT id, name, created_at, (SELECT count(*) FROM works WHERE user_id = users.id) AS works, (SELECT count(*) FROM guides WHERE user_id = users.id) AS guides FROM users ORDER BY id"),
    addSession: q("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)"),
    session: q("SELECT s.expires_at, u.id, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?"),
    extend: q("UPDATE sessions SET expires_at = ? WHERE token_hash = ?"),
    dropSession: q("DELETE FROM sessions WHERE token_hash = ?"),
    dropSessions: q("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?"),
    purge: q("DELETE FROM sessions WHERE expires_at <= ?"),
    works: q("SELECT data FROM works WHERE user_id = ? ORDER BY created_at DESC, id DESC"),
    hasWork: q("SELECT 1 FROM works WHERE user_id = ? AND id = ?"),
    countWorks: q("SELECT count(*) AS n FROM works WHERE user_id = ?"),
    putWork: q("INSERT INTO works (user_id, id, created_at, data) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data"),
    dropWork: q("DELETE FROM works WHERE user_id = ? AND id = ?"),
    guideKeys: q("SELECT key FROM guides WHERE user_id = ?"),
    guide: q("SELECT data FROM guides WHERE user_id = ? AND key = ?"),
    countGuides: q("SELECT count(*) AS n FROM guides WHERE user_id = ?"),
    putGuide: q("INSERT INTO guides (user_id, key, created_at, data) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data, created_at = excluded.created_at"),
  };
  return {
    LIMITS,
    /** 名字已被占用时返回 null */
    addUser(name, nameKey, password) {
      try {
        return Number(sql.addUser.run(name, nameKey, password, Date.now()).lastInsertRowid);
      } catch (e) {
        if (/UNIQUE/.test(e.message)) return null;
        throw e;
      }
    },
    userByName: (key) => sql.byName.get(key),
    userById: (id) => sql.byId.get(id),
    setPassword: (id, password) => sql.setPassword.run(password, id),
    dropUser: (id) => sql.dropUser.run(id),
    listUsers: () => sql.users.all(),
    addSession: (hash, userId, expires) => sql.addSession.run(hash, userId, expires),
    session: (hash) => sql.session.get(hash, Date.now()),
    extendSession: (hash, expires) => sql.extend.run(expires, hash),
    dropSession: (hash) => sql.dropSession.run(hash),
    dropOtherSessions: (userId, keepHash = "") => sql.dropSessions.run(userId, keepHash),
    purgeSessions: () => sql.purge.run(Date.now()),
    listWorks: (userId) => sql.works.all(userId).map((r) => r.data),
    /** 超出上限时返回 false */
    putWork(userId, work) {
      if (!sql.hasWork.get(userId, work.id) && sql.countWorks.get(userId).n >= LIMITS.works) return false;
      sql.putWork.run(userId, work.id, work.createdAt, JSON.stringify(work));
      return true;
    },
    dropWork: (userId, id) => sql.dropWork.run(userId, id),
    guideKeys: (userId) => sql.guideKeys.all(userId).map((r) => r.key),
    guide: (userId, key) => sql.guide.get(userId, key)?.data,
    putGuide(userId, key, guide) {
      if (!sql.guide.get(userId, key) && sql.countGuides.get(userId).n >= LIMITS.guides) return false;
      sql.putGuide.run(userId, key, Date.now(), JSON.stringify(guide));
      return true;
    },
    /** 整库备份到一个新文件,只留最近 keep 份 */
    backup(dir, keep = 14) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const target = path.join(dir, `piano-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
      db.prepare("VACUUM INTO ?").run(target);
      fs.chmodSync(target, 0o600);
      const old = fs.readdirSync(dir).filter((f) => /^piano-.*\.db$/.test(f)).sort().slice(0, -keep);
      old.forEach((f) => fs.unlinkSync(path.join(dir, f)));
      return target;
    },
    close: () => db.close(),
  };
}

module.exports = { openStore };
