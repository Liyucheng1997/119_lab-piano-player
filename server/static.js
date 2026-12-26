// 静态文件:压缩、缓存校验、安全响应头。

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".musicxml": "application/vnd.recordare.musicxml+xml; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".mxl": "application/vnd.recordare.musicxml", ".mxl_": "application/vnd.recordare.musicxml",
  ".mp3": "audio/mpeg", ".mid": "audio/midi", ".bin": "application/octet-stream", ".svg": "image/svg+xml", ".webp": "image/webp", ".ico": "image/x-icon", ".md": "text/plain; charset=utf-8",
};
const COMPRESS = new Set([".html", ".css", ".js", ".json", ".musicxml", ".xml", ".svg"]);
const LONG = new Set([".mp3", ".mxl", ".mxl_", ".gp", ".mid", ".webp", ".bin"]); // 内容不会变的素材,放心长缓存

// 页面里存着用户自己的 Claude 密钥:只允许运行已知来源的脚本,只允许连已知的地址
const policyFor = (html) => {
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash("sha256").update(m[1]).digest("base64")}'`);
  return [
    "default-src 'self'",
    `script-src 'self' https://cdn.jsdelivr.net ${inline.join(" ")}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "connect-src 'self' data: blob: https://api.anthropic.com https://cdn.jsdelivr.net https://unpkg.com https://tonejs.github.io",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
};

function createStatic(root) {
  const cache = new Map(); // 文件 -> { mtime, size, etag, gzip?, policy? }
  return function serve(req, res, pathname) {
    const no = (status) => {
      res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(status === 404 ? "没有这个页面" : "请求不对");
    };
    if (req.method !== "GET" && req.method !== "HEAD") return no(405);
    let name;
    try {
      name = decodeURIComponent(pathname);
    } catch {
      return no(400);
    }
    if (name.includes("\0")) return no(400);
    const file = path.join(root, name === "/" ? "index.html" : name);
    if (!file.startsWith(root + path.sep)) return no(403);
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return no(404);
      const ext = path.extname(file).toLowerCase();
      let entry = cache.get(file);
      if (!entry || entry.mtime !== stat.mtimeMs || entry.size !== stat.size) {
        entry = { mtime: stat.mtimeMs, size: stat.size, etag: `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"` };
        cache.set(file, entry);
      }
      const headers = {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": LONG.has(ext) ? "public, max-age=2592000" : "no-cache",
        ETag: entry.etag, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", Vary: "Accept-Encoding",
      };
      if (req.headers["if-none-match"] === entry.etag) {
        res.writeHead(304, headers);
        return res.end();
      }
      fs.readFile(file, (readError, data) => {
        if (readError) return no(404);
        if (ext === ".html") headers["Content-Security-Policy"] = entry.policy ??= policyFor(data.toString("utf8"));
        let body = data;
        if (COMPRESS.has(ext) && data.length > 1024 && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
          body = entry.gzip ??= zlib.gzipSync(data);
          headers["Content-Encoding"] = "gzip";
        }
        headers["Content-Length"] = body.length;
        res.writeHead(200, headers);
        res.end(req.method === "HEAD" ? undefined : body);
      });
    });
  };
}

module.exports = { createStatic };
