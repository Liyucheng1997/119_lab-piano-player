// 金色大厅的服务器。零依赖,只需 Node 22.13 以上。
//
//   node server.js                 本机使用:没有账号,曲子存在浏览器里
//   PUBLIC_URL=https://… node server.js   公开部署:启用账号,记录存进 DATA_DIR 里的 SQLite
//
// 其他环境变量:PORT(5173)、HOST、DATA_DIR(./data)、REGISTRATION=closed 关闭注册

const http = require("node:http");
const path = require("node:path");
const { createStatic } = require("./server/static");

function createServer({ publicUrl = "", dataDir = path.join(__dirname, "data"), registration = "open", store = null } = {}) {
  const serve = createStatic(path.join(__dirname, "public"));
  let api = null, ocr = null;
  if (publicUrl) {
    const { openStore } = require("./server/store");
    store ??= openStore(path.join(dataDir, "piano.db"));
    // 前面有 nginx:它把真实访客地址写在 X-Real-IP 里
    api = require("./server/api").createApi({ store, publicUrl, openRegistration: registration !== "closed", clientIp: (req) => req.headers["x-real-ip"] || req.socket.remoteAddress });
  } else ocr = require("./server/guitar-ocr"); // 会调用这台电脑上的 Claude 命令行,只接受本机访问

  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch {
      res.writeHead(400);
      return res.end();
    }
    const here = ocr && /^(::1|(::ffff:)?127\.)/.test(req.socket.remoteAddress || "");
    if (here && req.method === "POST" && url.pathname === "/api/recognize-guitar") return ocr.handleRecognizeGuitar(req, res);
    if (here && req.method === "GET" && url.pathname === "/api/recognize-guitar/status") return ocr.handleRecognizeStatus(req, res, url);
    if (url.pathname.startsWith("/api/")) {
      if (api) return api(req, res, url);
      res.writeHead(404, { "Content-Type": "application/json" });
      return res.end('{"error":"本机模式没有账号"}');
    }
    serve(req, res, url.pathname);
  });
  server.store = store;
  return server;
}

module.exports = { createServer };

if (require.main === module) {
  const { PORT = 5173, HOST, PUBLIC_URL = "", DATA_DIR, REGISTRATION } = process.env;
  const dataDir = DATA_DIR || path.join(__dirname, "data");
  const server = createServer({ publicUrl: PUBLIC_URL, dataDir, registration: REGISTRATION });
  server.listen(+PORT, HOST, () => console.log(`金色大厅:http://localhost:${PORT}${PUBLIC_URL ? `(对外 ${PUBLIC_URL})` : ""}`));
  if (server.store) {
    const daily = () => {
      try {
        server.store.purgeSessions();
        server.store.backup(path.join(dataDir, "..", "backups"));
      } catch (e) {
        console.error("[备份] 失败:", e.message);
      }
    };
    setInterval(daily, 864e5).unref();
    const stop = () => server.close(() => (server.store.close(), process.exit(0))) && setTimeout(() => process.exit(0), 3000).unref();
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
  }
}
