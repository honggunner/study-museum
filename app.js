/* ═══════════ STUDY//MUSEUM — Holographic HUD ═══════════ */
const app = document.getElementById("app");
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
$("#year").textContent = new Date().getFullYear();

let NOTES = [];
let currentHall = "ALL";
let query = "";
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const FINE = matchMedia("(pointer: fine)").matches;

/* ───── 전시관 정의 (순서 = 전시 순서) ───── */
const HALLS = {
  AWS:          { en: "Cloud Infrastructure",    color: "#ffb547", art: ["globe", "radar"],  desc: "VPC, IAM, EKS… 클라우드 위에 쌓아 올린 인프라의 설계도" },
  "AWS SAA":    { en: "Certification Track",     color: "#3dffa8", art: ["radar", "hex", "eq"], desc: "Solutions Architect – Associate 합격을 위한 도메인별 정리. 문제는 SAA LAB에서" },
  "AWS SAP":    { en: "Professional Track",      color: "#ffd166", art: ["globe", "nodes", "eq"], desc: "Solutions Architect – Professional(SAP-C03) 도메인별 정리. 문제는 SAP LAB에서" },
  Kubernetes:   { en: "Container Orchestration", color: "#4da3ff", art: ["hex", "nodes"],    desc: "파드가 태어나고 스케일되고 사라지는, 클러스터의 생태계" },
  CKA:          { en: "Kubernetes Certification", color: "#7aa2ff", art: ["hex", "nodes", "eq"], desc: "Certified Kubernetes Administrator 도메인별 정리와 kubectl 치트시트. 문제는 CKA LAB에서" },
  ArgoCD:       { en: "GitOps Delivery",         color: "#ff7a45", art: ["nodes", "radar"],  desc: "Git이 곧 진실이 되는 선언적 배포의 세계" },
  Jenkins:      { en: "CI Pipelines",            color: "#ff4d6a", art: ["eq", "hex"],       desc: "코드가 빌드되고 테스트되어 이미지가 되기까지의 파이프라인" },
  Develop:      { en: "Software Development",    color: "#ff6ad5", art: ["nodes", "eq", "hex"], desc: "FE와 BE, API를 직접 설계하고 만드는 개발자의 작업대 — React, Spring Boot" },
  "AI & Claude":{ en: "AI Engineering",          color: "#b48cff", art: ["radar", "globe", "eq"], desc: "AI를 더 잘 쓰는 법을 연구하는 실험실 — 프롬프트, 스킬, 에이전트" },
};
const hallOrder = (c) => { const i = Object.keys(HALLS).indexOf(c); return i < 0 ? 99 : i; };
const colorOf = (c) => HALLS[c]?.color || "#38e1ff";

/* ───── 유틸 ───── */
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n, w = 3) => String(n).padStart(w, "0");
const fmtDate = (d) => d.replaceAll("-", ".");
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0; }
function rng(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const store = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch {} },
};

/* ───── 홀로그램 아트 (노트마다 고유) ───── */
function holo(seedStr, hall, W = 400, H = 170) {
  const r = rng(hash(seedStr));
  const c = colorOf(hall);
  const kinds = HALLS[hall]?.art || ["radar", "hex", "globe", "eq", "nodes"];
  const kind = kinds[Math.floor(r() * kinds.length)];
  const cx = W * (0.55 + r() * 0.25), cy = H / 2;
  let g = "";

  if (kind === "radar") {
    for (let i = 1; i <= 4; i++) g += `<circle cx="${cx}" cy="${cy}" r="${i * 18}" fill="none" stroke="${c}" stroke-opacity="${0.15 + i * 0.08}"/>`;
    g += `<line x1="${cx - 80}" y1="${cy}" x2="${cx + 80}" y2="${cy}" stroke="${c}" stroke-opacity=".25"/>
          <line x1="${cx}" y1="${cy - 80}" x2="${cx}" y2="${cy + 80}" stroke="${c}" stroke-opacity=".25"/>
          <g class="rot"><path d="M${cx} ${cy} L${cx + 72} ${cy} A72 72 0 0 0 ${cx + 72 * Math.cos(-0.7)} ${cy + 72 * Math.sin(-0.7)} Z" fill="${c}" fill-opacity=".22"/>
          <circle cx="${cx}" cy="${cy}" r="72" fill="none" stroke="transparent"/></g>`;
    for (let i = 0; i < 5; i++) {
      const a = r() * Math.PI * 2, d = 15 + r() * 55;
      g += `<circle class="blink" style="animation-delay:${(r() * 2).toFixed(2)}s" cx="${cx + Math.cos(a) * d}" cy="${cy + Math.sin(a) * d}" r="2.5" fill="${c}"/>`;
    }
  } else if (kind === "hex") {
    const s = 16, hw = s * Math.sqrt(3);
    for (let row = -1; row < H / (s * 1.5) + 1; row++)
      for (let col = -1; col < W / hw + 1; col++) {
        const x = col * hw + (row % 2 ? hw / 2 : 0), y = row * s * 1.5;
        const dist = Math.hypot(x - cx, y - cy);
        if (dist > 150) continue;
        const pts = [...Array(6)].map((_, k) => { const a = Math.PI / 3 * k + Math.PI / 6; return `${(x + s * .92 * Math.cos(a)).toFixed(1)},${(y + s * .92 * Math.sin(a)).toFixed(1)}`; }).join(" ");
        const on = r() < 0.18;
        g += `<polygon points="${pts}" fill="${on ? c : "none"}" fill-opacity="${on ? 0.35 : 0}" stroke="${c}" stroke-opacity="${(0.5 - dist / 340).toFixed(2)}" ${on ? `class="blink" style="animation-delay:${(r() * 2).toFixed(2)}s"` : ""}/>`;
      }
  } else if (kind === "globe") {
    const R = 62;
    g += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${c}" fill-opacity=".06" stroke="${c}" stroke-opacity=".7"/>`;
    for (let i = -2; i <= 2; i++) { const y = cy + i * R / 3; const rx = Math.sqrt(R * R - (i * R / 3) ** 2); g += `<ellipse cx="${cx}" cy="${y}" rx="${rx}" ry="${rx * 0.12}" fill="none" stroke="${c}" stroke-opacity=".3"/>`; }
    g += `<g class="rot-r">`;
    for (let i = 0; i < 4; i++) g += `<ellipse cx="${cx}" cy="${cy}" rx="${R * (0.2 + i * 0.27)}" ry="${R}" fill="none" stroke="${c}" stroke-opacity=".35"/>`;
    g += `</g><ellipse cx="${cx}" cy="${cy}" rx="${R + 22}" ry="16" fill="none" stroke="${c}" stroke-opacity=".5" class="flow" transform="rotate(-18 ${cx} ${cy})"/>`;
  } else if (kind === "eq") {
    const n = 26, bw = (W * 0.62) / n, x0 = W * 0.33;
    for (let i = 0; i < n; i++) {
      const h = 18 + r() * 90;
      g += `<rect class="eq" style="animation-delay:${(-r() * 1.6).toFixed(2)}s;animation-duration:${(0.9 + r()).toFixed(2)}s" x="${x0 + i * bw}" y="${H - 22 - h}" width="${bw * 0.55}" height="${h}" fill="${c}" fill-opacity="${(0.35 + r() * 0.5).toFixed(2)}"/>`;
    }
    g += `<line x1="${x0 - 6}" y1="${H - 20}" x2="${W - 10}" y2="${H - 20}" stroke="${c}" stroke-opacity=".5"/>`;
  } else {
    const pts = [...Array(9)].map(() => [W * 0.3 + r() * W * 0.65, 22 + r() * (H - 44)]);
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        if (Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) < 120)
          g += `<line class="flow" x1="${pts[i][0]}" y1="${pts[i][1]}" x2="${pts[j][0]}" y2="${pts[j][1]}" stroke="${c}" stroke-opacity=".45"/>`;
    pts.forEach(([x, y], i) => {
      g += `<circle cx="${x}" cy="${y}" r="${i === 0 ? 9 : 5}" fill="#03070d" stroke="${c}" stroke-width="1.5"/>
            <circle class="blink" style="animation-delay:${(r() * 2).toFixed(2)}s" cx="${x}" cy="${y}" r="${i === 0 ? 3.5 : 2}" fill="${c}"/>`;
    });
  }
  // 좌측 데이터 텍스트
  const hex = hash(seedStr).toString(16).toUpperCase().padStart(8, "0");
  g += `<g font-family="JetBrains Mono, monospace" font-size="9" fill="${c}" fill-opacity=".55">
        <text x="14" y="${H - 34}">SIG ${hex.slice(0, 4)}-${hex.slice(4)}</text>
        <text x="14" y="${H - 20}">SYNC ${(80 + r() * 19.9).toFixed(1)}%</text></g>`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${g}</svg>`;
}

/* ───── 리액터 코어 (전시관 분포 링) ───── */
function reactor() {
  const counts = {};
  NOTES.forEach((n) => (counts[n.category] = (counts[n.category] || 0) + 1));
  const R = 132, C = 2 * Math.PI * R, gap = 6;
  let acc = 0, arcs = "";
  Object.entries(counts).sort((a, b) => hallOrder(a[0]) - hallOrder(b[0])).forEach(([cat, k]) => {
    const len = (k / NOTES.length) * C;
    arcs += `<circle cx="200" cy="200" r="${R}" fill="none" stroke="${colorOf(cat)}" stroke-width="10"
      stroke-dasharray="${Math.max(len - gap, 2)} ${C}" stroke-dashoffset="${-acc}" transform="rotate(-90 200 200)"
      style="filter:drop-shadow(0 0 6px ${colorOf(cat)})"><title>${esc(cat)} · ${k}</title></circle>`;
    acc += len;
  });
  let ticks = "";
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2, r1 = 182, r2 = i % 6 ? 188 : 196;
    ticks += `<line x1="${200 + Math.cos(a) * r1}" y1="${200 + Math.sin(a) * r1}" x2="${200 + Math.cos(a) * r2}" y2="${200 + Math.sin(a) * r2}" stroke="#38e1ff" stroke-opacity="${i % 6 ? 0.25 : 0.7}"/>`;
  }
  return `
    <div class="reactor reveal">
      <svg viewBox="0 0 400 400" aria-hidden="true">
        <defs><radialGradient id="coreGrad"><stop offset="0" stop-color="#bff7ff" stop-opacity=".9"/><stop offset=".35" stop-color="#38e1ff" stop-opacity=".35"/><stop offset="1" stop-color="#38e1ff" stop-opacity="0"/></radialGradient></defs>
        <g class="ring spin-d">${ticks}</g>
        <circle class="ring spin-a" cx="200" cy="200" r="166" stroke-width="2" stroke-dasharray="180 40 30 40 90 60" stroke-opacity=".6"/>
        <circle class="ring" cx="200" cy="200" r="150" stroke-width="1" stroke-opacity=".25"/>
        <g class="spin-b" style="transform-origin:200px 200px">${arcs}</g>
        <circle class="ring spin-c" cx="200" cy="200" r="110" stroke-width="1.5" stroke-dasharray="3 7" stroke-opacity=".7"/>
        <circle class="ring spin-a" cx="200" cy="200" r="96" stroke-width="4" stroke-dasharray="60 20" stroke-opacity=".35"/>
        <circle class="core-glow" cx="200" cy="200" r="88"/>
        <text x="200" y="40" text-anchor="middle">KNOWLEDGE CORE</text>
        <text x="200" y="368" text-anchor="middle">${Object.keys(counts).length} HALLS ONLINE</text>
      </svg>
      <div class="reactor-center"><b>${NOTES.length}</b><span>MODULES</span></div>
    </div>`;
}

/* ───── 큐레이터 홀로그램 ───── */
const CURATOR = "홍구너";
function holoId() {
  return `
    <div class="holo-id reveal" aria-label="큐레이터 ${CURATOR}">
      <div class="holo-id-tag"><i></i>CURATOR · ID 0x4847</div>
      <div class="holo-id-name" data-text="${CURATOR}">${CURATOR}</div>
      <div class="holo-id-en">HONG · GUNNER</div>
      <div class="holo-id-beam" aria-hidden="true"></div>
      <div class="holo-id-base" aria-hidden="true"></div>
    </div>`;
}

/* ───── 데이터 ───── */
async function loadNotes() {
  const res = await fetch("notes.json", { cache: "no-store" });
  if (!res.ok) throw new Error("notes.json을 불러오지 못했습니다");
  NOTES = await res.json();
  NOTES.forEach((n, i) => (n.no = NOTES.length - i));
  $("#sb-count").textContent = `${NOTES.length} MODULES LOADED`;
}
const stripFrontmatter = (md) => md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");

/* ───── 부팅 시퀀스 ───── */
function boot() {
  const el = $("#boot");
  // CERT LAB으로 바로 들어오면(폰에서 문제 풀기) 부팅 연출을 건너뛴다
  if (REDUCED || store.get("booted") || /^#\/(saa|sap|cka|lab)(\/|$)/.test(location.hash)) { el.remove(); return Promise.resolve(); }
  store.set("booted", "1");
  return new Promise((resolve) => {
    const log = $("#boot-log"), pct = $("#boot-pct");
    const halls = [...new Set(NOTES.map((n) => n.category))].sort((a, b) => hallOrder(a) - hallOrder(b));
    const lines = [
      "> initializing knowledge core ...",
      "> mounting /notes volume ...",
      ...halls.map((h) => `> loading module [${h}] ... <span class="ok">OK</span>`),
      `> indexing ${NOTES.length} records ... <span class="ok">OK</span>`,
      "> calibrating holographic display ...",
      `> authenticating curator [${CURATOR}] ... <span class="ok">VERIFIED</span>`,
      '> <span class="ok">ALL SYSTEMS ONLINE.</span>',
    ];
    let i = 0, done = false;
    const finish = () => {
      if (done) return; done = true;
      el.classList.add("done");
      removeEventListener("keydown", finish); el.removeEventListener("click", finish);
      setTimeout(() => el.remove(), 700);
      resolve();
    };
    addEventListener("keydown", finish); el.addEventListener("click", finish);
    const tick = () => {
      if (done) return;
      if (i < lines.length) {
        log.innerHTML += lines[i++] + "\n";
        log.scrollTop = log.scrollHeight;
        pct.textContent = Math.round((i / lines.length) * 100) + "%";
        setTimeout(tick, 150 + Math.random() * 120);
      } else setTimeout(finish, 450);
    };
    tick();
  });
}

/* ───── 홈 ───── */
function greeting() {
  const h = new Date().getHours();
  const hi = h < 6 ? "Working late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  return `${hi}. 오늘은 어떤 모듈을 복습할까요?`;
}
function typeText(el, text, speed = 32) {
  if (REDUCED) { el.textContent = text; return; }
  let i = 0; el.textContent = "";
  const t = setInterval(() => { el.textContent = text.slice(0, ++i); if (i >= text.length || !el.isConnected) clearInterval(t); }, speed);
}

function renderHome() {
  const halls = [...new Set(NOTES.map((n) => n.category))].sort((a, b) => hallOrder(a) - hallOrder(b));
  const tags = new Set(NOTES.flatMap((n) => n.tags)).size;
  const minutes = NOTES.reduce((s, n) => s + n.minutes, 0);
  const latest = NOTES[0]?.date;
  const days = latest ? Math.max(0, Math.round((Date.now() - new Date(latest)) / 864e5)) : 0;

  app.innerHTML = `
    <section class="hero">
      <div class="hero-text reveal">
        <span class="label">DevOps × AI · Knowledge System</span>
        <h1 class="motto" lang="la">Verba volant,<br/><span class="grad">scripta manent.</span></h1>
        <p class="motto-ko">말은 날아가고, 기록은 남는다.</p>
        <div class="greet" id="greet"></div>
        <p class="sub">AWS · Kubernetes · ArgoCD · Jenkins, 그리고 AI와 Claude.<br/>운영하며 배운 것들을 하나의 모듈로 저장합니다.</p>
        <div class="hero-actions">
          <a class="btn primary" href="#exhibits" id="go-exhibits">모듈 탐색 ↓</a>
          <button class="btn" type="button" id="hero-cmdk">빠른 검색 <kbd>⌘K</kbd></button>
          <a class="btn" href="#/lab" style="border-color:#3dffa8;color:#3dffa8">자격증 모의고사 →</a>
        </div>
      </div>
      <div class="hero-visual">
        ${reactor()}
        ${holoId()}
      </div>
    </section>

    <div class="stats">
      ${[
        ["MODULES", NOTES.length, 1, "#38e1ff"],
        ["HALLS", halls.length, halls.length / 6, "#4da3ff"],
        ["KEYWORDS", tags, Math.min(1, tags / 60), "#b48cff"],
        ["LAST SYNC", days === 0 ? "TODAY" : `${days}D AGO`, Math.max(0.08, 1 - days / 30), "#3dffa8"],
      ].map(([k, v, p, c]) => `<div class="stat hud reveal" style="--accent:${c}"><small>${k}</small><b>${v}</b><div class="bar"><i data-w="${Math.round(p * 100)}"></i></div></div>`).join("")}
    </div>

    <div class="controls" id="exhibits">
      <div class="halls">
        ${["ALL", ...halls].map((h) => {
          const n = h === "ALL" ? NOTES.length : NOTES.filter((x) => x.category === h).length;
          return `<button class="hall-btn ${h === currentHall ? "active" : ""}" data-hall="${esc(h)}" style="--c:${h === "ALL" ? "#38e1ff" : colorOf(h)}"><i></i>${esc(h)} <em>${n}</em></button>`;
        }).join("")}
      </div>
      <label class="search"><span>&gt;</span><input type="search" placeholder="grep — 제목, 태그, 내용" value="${esc(query)}" aria-label="모듈 검색" /></label>
    </div>
    <div id="wall"></div>`;

  typeText($("#greet"), greeting());
  $("#hero-cmdk").onclick = openCmdk;
  $("#go-exhibits").onclick = (e) => { e.preventDefault(); $("#exhibits").scrollIntoView({ behavior: "smooth" }); };
  $$(".hall-btn").forEach((b) => (b.onclick = () => {
    currentHall = b.dataset.hall;
    $$(".hall-btn").forEach((x) => x.classList.toggle("active", x === b));
    renderWall();
  }));
  $(".search input").addEventListener("input", (e) => { query = e.target.value.trim().toLowerCase(); renderWall(); });
  setTimeout(() => $$(".stat .bar i").forEach((i) => (i.style.width = i.dataset.w + "%")), 300);
  renderWall();
}

function card(n) {
  return `
    <a class="card hud reveal" href="#/note/${encodeURIComponent(n.slug)}" style="--accent:${colorOf(n.category)}">
      <div class="spot"></div>
      <div class="holo">
        ${holo(n.slug, n.category)}
        <span class="id label">MOD-${pad(n.no)} · ${esc(n.category)}</span>
        <span class="min">${n.minutes} MIN</span>
      </div>
      <div class="body">
        <h3>${esc(n.title)}</h3>
        <p>${esc(n.summary)}</p>
        ${n.tags.length ? `<div class="chips">${n.tags.slice(0, 4).map((t) => `<span class="chip">#${esc(t)}</span>`).join("")}</div>` : ""}
        <div class="foot"><span class="date">${fmtDate(n.date)}</span><span class="go">ACCESS →</span></div>
      </div>
    </a>`;
}

function renderWall() {
  const wall = $("#wall");
  const list = NOTES.filter((n) =>
    (currentHall === "ALL" || n.category === currentHall) &&
    (!query || [n.title, n.summary, n.category, ...n.tags].join(" ").toLowerCase().includes(query)));
  if (!list.length) { wall.innerHTML = `<div class="empty">// NO MATCHING MODULES</div>`; return; }

  const groups = {};
  list.forEach((n) => (groups[n.category] ||= []).push(n));
  const entries = Object.entries(groups).sort((a, b) => hallOrder(a[0]) - hallOrder(b[0]));
  wall.innerHTML = entries.map(([cat, items], i) => `
    <section class="section" style="--accent:${colorOf(cat)}">
      <div class="hall-head reveal">
        <span class="idx">${pad(i + 1, 2)}</span>
        <div><span class="label">${esc(HALLS[cat]?.en || "Collection")}</span><h2>${esc(cat)}</h2>${HALLS[cat] ? `<p>${esc(HALLS[cat].desc)}</p>` : ""}</div>
        <span class="rule"></span>
      </div>
      <div class="grid">${items.map(card).join("")}</div>
    </section>`).join("");
  bindCards();
  observeReveal();
}

function bindCards() {
  if (!FINE || REDUCED) return;
  $$(".card").forEach((el) => {
    el.addEventListener("mousemove", (e) => {
      const b = el.getBoundingClientRect();
      const x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
      el.style.setProperty("--mx", `${x * 100}%`); el.style.setProperty("--my", `${y * 100}%`);
      el.style.setProperty("--rx", `${(0.5 - y) * 6}deg`); el.style.setProperty("--ry", `${(x - 0.5) * 8}deg`);
    });
    el.addEventListener("mouseleave", () => { el.style.setProperty("--rx", "0deg"); el.style.setProperty("--ry", "0deg"); });
  });
}

/* ───── 상세 ───── */
async function renderNote(slug) {
  const idx = NOTES.findIndex((n) => n.slug === slug);
  const n = NOTES[idx];
  if (!n) { app.innerHTML = `<div class="empty">// MODULE NOT FOUND — <a href="#/" style="color:var(--cyan)">RETURN</a></div>`; return; }
  const res = await fetch(`notes/${n.file.split("/").map(encodeURIComponent).join("/")}`, { cache: "no-store" });
  const html = marked.parse(stripFrontmatter(await res.text()), { gfm: true });
  const newer = NOTES[idx - 1], older = NOTES[idx + 1];
  const c = colorOf(n.category);

  app.innerHTML = `
    <article class="room" style="--accent:${c}">
      <a class="back" href="#/">← RETURN TO EXHIBITS</a>
      <header class="room-head hud reveal">
        <div>
          <span class="label">MOD-${pad(n.no)} · ${esc(HALLS[n.category]?.en || n.category)}</span>
          <h1>${esc(n.title)}</h1>
          <p class="summary">${esc(n.summary)}</p>
          <div class="meta-grid">
            <div><small>HALL</small>${esc(n.category)}</div>
            <div><small>DATE</small>${fmtDate(n.date)}</div>
            <div><small>READ</small>${n.minutes} MIN</div>
            <div><small>STATUS</small><span style="color:#3dffa8">● ARCHIVED</span></div>
          </div>
        </div>
        <div class="holo">${holo(n.slug, n.category, 300, 200)}</div>
      </header>
      <div class="room-body">
        <div class="doc hud reveal">${html}</div>
        <aside class="side">
          ${n.tags.length ? `<div class="hud reveal"><span class="label">TAGS</span><div class="chips">${n.tags.map((t) => `<span class="chip">#${esc(t)}</span>`).join("")}</div></div>` : ""}
          <div class="hud toc-box reveal"><span class="label">NAVIGATION</span><nav class="toc"></nav></div>
        </aside>
      </div>
      <nav class="neighbors">
        ${older ? `<a class="hud" style="--accent:${colorOf(older.category)}" href="#/note/${encodeURIComponent(older.slug)}"><span class="label">← PREV MODULE</span><div>${esc(older.title)}</div></a>` : "<span></span>"}
        ${newer ? `<a class="hud next" style="--accent:${colorOf(newer.category)}" href="#/note/${encodeURIComponent(newer.slug)}"><span class="label">NEXT MODULE →</span><div>${esc(newer.title)}</div></a>` : ""}
      </nav>
    </article>`;

  const base = `notes/${n.file.includes("/") ? n.file.slice(0, n.file.lastIndexOf("/") + 1) : ""}`;
  $$(".doc img").forEach((img) => { const s = img.getAttribute("src"); if (s && !/^(https?:|data:|\/)/.test(s)) img.src = base + s; });
  $$(".doc a[href^='http']").forEach((a) => { a.target = "_blank"; a.rel = "noopener"; });
  $$(".doc pre").forEach((pre) => {
    const code = pre.querySelector("code");
    const lang = (code?.className.match(/language-(\S+)/) || [])[1] || "text";
    if (window.hljs && code) hljs.highlightElement(code);
    const box = document.createElement("div");
    box.className = "codebox";
    box.innerHTML = `<div class="bar"><span class="dots"><i></i><i></i><i></i></span><span class="lang">${esc(lang)}</span><button class="copy" type="button">COPY</button></div>`;
    pre.replaceWith(box); box.appendChild(pre);
    box.querySelector(".copy").onclick = async (e) => {
      try { await navigator.clipboard.writeText(code.innerText); e.target.textContent = "COPIED ✓"; }
      catch { e.target.textContent = "FAILED"; }
      setTimeout(() => (e.target.textContent = "COPY"), 1400);
    };
  });
  buildToc();
  observeReveal();
  scrollTo(0, 0);
}

function buildToc() {
  const heads = $$(".doc h2, .doc h3");
  const toc = $(".toc");
  if (heads.length < 2) { $(".toc-box")?.remove(); return; }
  heads.forEach((h, i) => (h.id = `sec-${i}`));
  toc.innerHTML = heads.map((h) => `<a class="${h.tagName.toLowerCase()}" href="#${h.id}" data-id="${h.id}">${esc(h.textContent)}</a>`).join("");
  $$("a", toc).forEach((a) => (a.onclick = (e) => { e.preventDefault(); document.getElementById(a.dataset.id).scrollIntoView({ behavior: "smooth" }); }));
  const io = new IntersectionObserver((es) => es.forEach((en) => {
    if (en.isIntersecting) $$("a", toc).forEach((a) => a.classList.toggle("on", a.dataset.id === en.target.id));
  }), { rootMargin: "-15% 0px -75% 0px" });
  heads.forEach((h) => io.observe(h));
}

/* ───── 아카이브 ───── */
function renderArchive() {
  const byYear = {};
  NOTES.forEach((n) => (byYear[n.date.slice(0, 4)] ||= []).push(n));
  app.innerHTML = `
    <section class="archive">
      <span class="label reveal">$ ls -la /notes --sort=date</span>
      <h1 class="reveal">ARCHIVE</h1>
      <div class="term hud reveal">
        <div class="tbar"><span style="color:var(--cyan)">●</span> total ${NOTES.length} modules</div>
        ${Object.entries(byYear).sort((a, b) => b[0] - a[0]).map(([y, items]) => `
          <div class="year">## ${y}</div>
          ${items.map((n) => `<a class="row" href="#/note/${encodeURIComponent(n.slug)}" style="--accent:${colorOf(n.category)}">
              <time>${n.date.slice(5).replace("-", ".")}</time><span class="c">[${esc(n.category)}]</span>
              <span class="t">${esc(n.title)}</span><span class="arrow">→</span></a>`).join("")}`).join("")}
      </div>
    </section>`;
  observeReveal();
  scrollTo(0, 0);
}

/* ───── 커맨드 팔레트 ───── */
const cmdk = $("#cmdk"), cmdkQ = $("#cmdk-q"), cmdkList = $("#cmdk-list");
let sel = 0, results = [];
function openCmdk() {
  cmdk.hidden = false; cmdkQ.value = ""; sel = 0; drawCmdk(); cmdkQ.focus();
}
function closeCmdk() { cmdk.hidden = true; }
function drawCmdk() {
  const q = cmdkQ.value.trim().toLowerCase();
  results = NOTES.filter((n) => !q || [n.title, n.category, n.summary, ...n.tags].join(" ").toLowerCase().includes(q)).slice(0, 8);
  sel = Math.min(sel, Math.max(results.length - 1, 0));
  cmdkList.innerHTML = results.length
    ? results.map((n, i) => `<li class="${i === sel ? "sel" : ""}"><a href="#/note/${encodeURIComponent(n.slug)}" style="--c:${colorOf(n.category)}"><i></i><span>${esc(n.title)}</span><small>${esc(n.category)}</small></a></li>`).join("")
    : `<li class="none">// NO RESULTS</li>`;
  $$("li.sel", cmdkList)[0]?.scrollIntoView({ block: "nearest" });
}
cmdkQ.addEventListener("input", () => { sel = 0; drawCmdk(); });
cmdkQ.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); sel = (sel + 1) % Math.max(results.length, 1); drawCmdk(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); sel = (sel - 1 + results.length) % Math.max(results.length, 1); drawCmdk(); }
  else if (e.key === "Enter" && results[sel]) { location.hash = `#/note/${encodeURIComponent(results[sel].slug)}`; closeCmdk(); }
});
cmdk.addEventListener("click", (e) => { if (e.target === cmdk || e.target.closest("a")) closeCmdk(); });
$("#cmdk-open").onclick = openCmdk;
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); cmdk.hidden ? openCmdk() : closeCmdk(); }
  else if (e.key === "Escape" && !cmdk.hidden) closeCmdk();
  else if (e.key === "/" && cmdk.hidden && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); openCmdk(); }
});

/* ───── 배경 파티클 ───── */
function particles() {
  const cv = $("#bg"), ctx = cv.getContext("2d");
  let W, H, pts = [], dpr = Math.min(devicePixelRatio || 1, 2);
  const resize = () => {
    W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.min(70, Math.round((W * H) / 22000));
    pts = [...Array(n)].map(() => ({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - .5) * .25, vy: (Math.random() - .5) * .25 }));
  };
  resize(); addEventListener("resize", resize);
  const draw = () => {
    ctx.clearRect(0, 0, W, H);
    for (const p of pts) {
      p.x += p.vx; p.y += p.vy;
      if (p.x < 0 || p.x > W) p.vx *= -1;
      if (p.y < 0 || p.y > H) p.vy *= -1;
    }
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      ctx.fillStyle = "rgba(56,225,255,.55)"; ctx.fillRect(a.x - 1, a.y - 1, 2, 2);
      for (let j = i + 1; j < pts.length; j++) {
        const b = pts[j], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < 130) { ctx.strokeStyle = `rgba(56,225,255,${(1 - d / 130) * 0.14})`; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
      }
    }
    if (!document.hidden) requestAnimationFrame(draw);
  };
  if (REDUCED) { draw(); return; }
  document.addEventListener("visibilitychange", () => !document.hidden && requestAnimationFrame(draw));
  requestAnimationFrame(draw);
}

/* ───── 스크롤 진행바 / 시계 ───── */
addEventListener("scroll", () => {
  const p = location.hash.startsWith("#/note/") ? scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight) : 0;
  $("#progress").style.width = `${Math.min(100, p * 100)}%`;
}, { passive: true });
const clock = () => ($("#sb-clock").textContent = new Date().toLocaleTimeString("en-GB"));
clock(); setInterval(clock, 1000);

/* ───── 라이브 파비콘: 탭에서도 리액터 코어가 돈다. 색은 보고 있는 전시관을 따라간다 ───── */
const favicon = (() => {
  const link = $('link[rel="icon"][type="image/svg+xml"]') || $('link[rel="icon"]');
  if (!link) return { setColor() {} };
  const S = 64, C = S / 2;
  const cv = Object.assign(document.createElement("canvas"), { width: S, height: S });
  const g = cv.getContext("2d");
  const tint = (hex, k) => { // k>0: 흰색 쪽으로, k<0: 검정 쪽으로
    const n = parseInt(hex.slice(1), 16), ch = [n >> 16, (n >> 8) & 255, n & 255];
    return `rgb(${ch.map((v) => Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k))).join(",")})`;
  };
  let color = "#38e1ff", hi = tint(color, 0.45), deep = tint(color, -0.82);
  const t0 = performance.now();
  const arc = (r, a0, a1, w, c) => { g.beginPath(); g.arc(C, C, r, a0, a1); g.lineWidth = w; g.strokeStyle = c; g.stroke(); };
  function draw() {
    const t = REDUCED ? 0 : (performance.now() - t0) / 1000;
    g.clearRect(0, 0, S, S);
    // 배경 패널
    const bg = g.createRadialGradient(C, C, 2, C, C, 40);
    bg.addColorStop(0, deep); bg.addColorStop(1, "#03070d");
    g.fillStyle = bg; g.beginPath(); g.roundRect(0, 0, S, S, 14); g.fill();
    g.lineCap = "round"; g.shadowColor = color; g.shadowBlur = 6;
    // 바깥 링 + 역회전 눈금
    arc(26, 0, Math.PI * 2, 3.2, color);
    g.setLineDash([2, 8.9]); g.lineDashOffset = t * 14; arc(26, 0, Math.PI * 2, 3.2, hi); g.setLineDash([]);
    // 회전 아크 두 개 (사이트 로고의 위/아래 호)
    const a = t * Math.PI * 2 / 3 - Math.PI / 2;
    arc(19, a, a + 1.1, 4.4, hi); arc(19, a + Math.PI, a + Math.PI + 1.1, 4.4, hi);
    // 맥동하는 코어
    const r = 10.5 + Math.sin(t * Math.PI * 2 / 2.4) * 1.8;
    const core = g.createRadialGradient(C, C, 0, C, C, r);
    core.addColorStop(0, "#fff"); core.addColorStop(0.45, hi); core.addColorStop(1, "rgba(0,0,0,0)");
    g.shadowBlur = 10; g.fillStyle = core; g.beginPath(); g.arc(C, C, r, 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0; g.fillStyle = "#fff"; g.beginPath(); g.arc(C, C, 4.6, 0, Math.PI * 2); g.fill();
    link.type = "image/png"; link.href = cv.toDataURL("image/png");
  }
  draw();
  if (!REDUCED) setInterval(draw, 80); // ~12fps. 백그라운드 탭에서는 브라우저가 알아서 늦춘다
  return { setColor(c) { if (c === color) return; color = c; hi = tint(c, 0.45); deep = tint(c, -0.82); draw(); } };
})();
const LAB_HALL = { saa: "AWS SAA", sap: "AWS SAP", cka: "CKA" };

/* ───── 등장 애니메이션 ───── */
let revealIO;
function observeReveal() {
  revealIO?.disconnect();
  revealIO = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add("in"); revealIO.unobserve(e.target); }
  }), { threshold: 0.06 });
  $$(".reveal:not(.in)").forEach((el, i) => { el.style.transitionDelay = `${(i % 4) * 70}ms`; revealIO.observe(el); });
}

/* ───── 라우터 ───── */
async function route() {
  const h = location.hash.slice(1) || "/";
  if (!h.startsWith("/")) return; // 페이지 내 앵커
  closeCmdk();
  const lab = h.match(/^\/(saa|sap|cka|lab)(\/|$)/);
  const nav = h.startsWith("/note/") ? "" : lab ? "/lab" : h;
  $$(".topnav a").forEach((a) => a.classList.toggle("active", a.dataset.nav === nav));
  $("#progress").style.width = "0";
  const hall = h.startsWith("/note/") ? NOTES.find((n) => n.slug === decodeURIComponent(h.slice(6)))?.category : lab && LAB_HALL[lab[1]];
  favicon.setColor(colorOf(hall));
  try {
    if (h.startsWith("/note/")) await renderNote(decodeURIComponent(h.slice(6)));
    else if (h === "/archive") renderArchive();
    else if (lab) {
      if (!window.LABS || !window.renderLabHub) throw new Error("CERT LAB 스크립트를 불러오지 못했습니다");
      if (lab[1] === "lab") window.renderLabHub();
      else if (window.LABS[lab[1]]) window.LABS[lab[1]].render(h);
      else throw new Error(`${lab[1].toUpperCase()} LAB 스크립트를 불러오지 못했습니다`);
    }
    else { renderHome(); }
  } catch (err) {
    app.innerHTML = `<div class="empty">// ERROR: ${esc(err.message)}<br/><small>로컬에서는 npm run dev 로 열어주세요.</small></div>`;
  }
}

(async () => {
  particles();
  try { await loadNotes(); } catch (err) { $("#boot")?.remove(); app.innerHTML = `<div class="empty">// ERROR: ${esc(err.message)}</div>`; return; }
  const booting = boot();
  await route();
  await booting;
  observeReveal();
  addEventListener("hashchange", route);
})();
