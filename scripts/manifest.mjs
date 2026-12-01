// notes/ 폴더의 .md 파일을 읽어 전시 목록(notes.json)을 만든다.
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
export const NOTES_DIR = path.join(ROOT, "notes");

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: text };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    let [, key, value] = kv;
    value = value.trim();
    if (value.startsWith("[") && value.endsWith("]")) {
      value = value.slice(1, -1).split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    } else {
      value = value.replace(/^["']|["']$/g, "");
    }
    data[key] = value;
  }
  return { data, body: text.slice(m[0].length) };
}

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

function plainText(md) {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#+\s.*$/gm, " ")
    .replace(/[*_`>#|-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function buildManifest() {
  const files = await walk(NOTES_DIR).catch(() => []);
  const notes = [];
  for (const file of files) {
    const raw = await readFile(file, "utf8");
    const { data, body } = parseFrontmatter(raw);
    const rel = path.relative(NOTES_DIR, file).split(path.sep).join("/");
    const slug = rel.replace(/\.md$/, "").replace(/[\/\s]+/g, "-");
    const folder = rel.includes("/") ? rel.split("/")[0] : "";
    const heading = body.match(/^#\s+(.+)$/m)?.[1];
    const text = plainText(body);
    const date = data.date || (await stat(file)).mtime.toISOString().slice(0, 10);
    notes.push({
      slug,
      file: rel,
      title: data.title || heading || slug,
      date,
      category: data.category || folder || "기타",
      tags: Array.isArray(data.tags) ? data.tags : data.tags ? [data.tags] : [],
      summary: data.summary || text.slice(0, 110) + (text.length > 110 ? "…" : ""),
      minutes: Math.max(1, Math.round(text.length / 500)),
    });
  }
  notes.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.title.localeCompare(b.title)));
  return notes;
}
