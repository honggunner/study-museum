// 배포 전에 실행: notes.json 생성
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { buildManifest, ROOT } from "./manifest.mjs";

const notes = await buildManifest();
await writeFile(path.join(ROOT, "notes.json"), JSON.stringify(notes, null, 2));
console.log(`✓ notes.json — 작품 ${notes.length}점 등록`);
