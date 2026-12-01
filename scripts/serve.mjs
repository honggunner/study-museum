// 로컬 미리보기 서버: md 파일을 추가/수정하면 새로고침만으로 반영된다.
import http from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildManifest, ROOT } from "./manifest.mjs";

const PORT = Number(process.env.PORT) || 4000;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".svg": "image/svg+xml", ".webp": "image/webp",
};

http
  .createServer(async (req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
    try {
      if (urlPath === "/notes.json") {
        const json = JSON.stringify(await buildManifest(), null, 2);
        await writeFile(path.join(ROOT, "notes.json"), json);
        res.writeHead(200, { "Content-Type": TYPES[".json"], "Cache-Control": "no-store" });
        return res.end(json);
      }
      const file = path.join(ROOT, urlPath === "/" ? "index.html" : urlPath);
      if (!file.startsWith(ROOT)) throw new Error("forbidden");
      const data = await readFile(file);
      res.writeHead(200, {
        "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(data);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 — 작품을 찾을 수 없습니다");
    }
  })
  .listen(PORT, () => console.log(`🏛  Study Museum 개관: http://localhost:${PORT}`));
