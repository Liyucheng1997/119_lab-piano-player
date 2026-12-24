// 站长工具(在服务器上运行):
//   node server/admin.js list                 列出账号
//   node server/admin.js reset <名字>         重设密码,打印一个新的临时密码
//   node server/admin.js delete <名字>        删除账号和它的全部记录
//   node server/admin.js backup               立即备份

const crypto = require("node:crypto");
const path = require("node:path");
const { openStore } = require("./store");
const { hashPassword, readName } = require("./auth");

const DATA = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const store = openStore(path.join(DATA, "piano.db"));
const [command, who] = process.argv.slice(2);

async function main() {
  if (command === "list") return console.table(store.listUsers().map((u) => ({ ...u, created_at: new Date(u.created_at).toLocaleString("zh-CN") })));
  if (command === "backup") return console.log(store.backup(path.join(DATA, "..", "backups")));
  const user = store.userByName(readName(who)?.key || "");
  if (!["reset", "delete"].includes(command)) return console.log("用法:node server/admin.js list | reset <名字> | delete <名字> | backup");
  if (!user) return console.log("没有这个账号");
  if (command === "delete") {
    store.dropUser(user.id);
    return console.log(`已删除 ${user.name}`);
  }
  const password = crypto.randomBytes(9).toString("base64url");
  store.setPassword(user.id, await hashPassword(password));
  store.dropOtherSessions(user.id);
  console.log(`${user.name} 的临时密码:${password}(登录后请他自己改掉)`);
}
main().finally(() => store.close());
