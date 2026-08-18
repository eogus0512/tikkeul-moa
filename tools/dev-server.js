"use strict";

/**
 * 의존성 없는 정적 파일 서버.
 * public/ 폴더를 http://localhost:8123 으로 서빙합니다.
 *
 *   npm run dev
 *   PORT=3000 npm run dev
 *
 * localhost 는 브라우저가 보안 컨텍스트로 취급하므로
 * 서비스 워커와 PWA 설치 기능이 그대로 동작합니다.
 */

const http = require("http");
const fs = require("fs");
const path = require("path");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const DEFAULT_ROOT = path.resolve(__dirname, "..", "public");
const DEFAULT_PORT = Number(process.env.PORT) || 8123;

function createServer(root = DEFAULT_ROOT) {
  const rootResolved = path.resolve(root);

  return http.createServer((req, res) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent(req.url.split("?")[0].split("#")[0]);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("400 Bad Request");
    }

    let filePath = path.resolve(rootResolved, "." + urlPath);

    // 루트 밖으로 나가는 경로 차단
    if (filePath !== rootResolved && !filePath.startsWith(rootResolved + path.sep)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("403 Forbidden");
    }

    fs.stat(filePath, (err, stat) => {
      if (!err && stat.isDirectory()) filePath = path.join(filePath, "index.html");

      fs.readFile(filePath, (readErr, data) => {
        if (readErr) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          return res.end("404 Not Found: " + urlPath);
        }
        res.writeHead(200, {
          "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
          // 개발 중에는 항상 최신 파일을 받도록
          "Cache-Control": "no-cache, no-store, must-revalidate",
        });
        res.end(data);
      });
    });
  });
}

function start(port = DEFAULT_PORT, root = DEFAULT_ROOT) {
  return new Promise((resolve, reject) => {
    const server = createServer(root);
    server.on("error", reject);
    server.listen(port, () => resolve(server));
  });
}

module.exports = { createServer, start, DEFAULT_ROOT, DEFAULT_PORT };

if (require.main === module) {
  start()
    .then(() => {
      console.log("");
      console.log("  🐷 용돈모아 개발 서버");
      console.log("  → http://localhost:" + DEFAULT_PORT);
      console.log("");
      console.log("  종료: Ctrl+C");
      console.log("");
    })
    .catch((err) => {
      if (err.code === "EADDRINUSE") {
        console.error(`포트 ${DEFAULT_PORT} 가 이미 사용 중입니다. PORT=3000 npm run dev 처럼 다른 포트를 지정하세요.`);
      } else {
        console.error("서버 시작 실패:", err.message);
      }
      process.exit(1);
    });
}
