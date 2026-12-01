/* Study Museum — md 노트를 작품처럼 전시 */
const app = document.getElementById("app");
document.getElementById("year").textContent = new Date().getFullYear();

let NOTES = [];
let currentHall = "전체";
let query = "";

/* ───── 유틸 ───── */
const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ───── 노트마다 고유한 추상화 생성 ───── */
const PALETTES = [
  ["#1f3a5f", "#c9a45c", "#d9573b", "#efe8da", "#2b2b2b"],
  ["#264653", "#2a9d8f", "#e9c46a", "#f4a261", "#e76f51"],
  ["#3d405b", "#e07a5f", "#f2cc8f", "#81b29a", "#f4f1de"],
  ["#14213d", "#fca311", "#e5e5e5", "#7a8b99", "#000000"],
  ["#5f0f40", "#9a031e", "#fb8b24", "#e36414", "#0f4c5c"],
  ["#283618", "#606c38", "#dda15e", "#bc6c25", "#fefae0"],
  ["#22223b", "#4a4e69", "#9a8c98", "#c9ada7", "#f2e9e4"],
  ["#0b3954", "#087e8b", "#bfd7ea", "#ff5a5f", "#c81d25"],
];

/* 전시관 소개 + 전시관마다 고유 색감 (순서 = 전시 순서) */
const HALLS = {
  AWS: {
    en: "Cloud Infrastructure",
    desc: "VPC, IAM, EKS… 클라우드 위에 쌓아 올린 인프라의 설계도",
    palettes: [["#232f3e", "#ff9900", "#f2e6d0", "#146eb4", "#0f1a26"], ["#161e2d", "#ff9900", "#d5dbdb", "#527fff", "#ec7211"]],
  },
  Kubernetes: {
    en: "Container Orchestration",
    desc: "파드가 태어나고 스케일되고 사라지는, 클러스터의 생태계",
    palettes: [["#326ce5", "#0b1f4d", "#e8eefc", "#7fa3f0", "#f4b942"], ["#1a3d8f", "#326ce5", "#dfe7f7", "#ffffff", "#0d1b3a"]],
  },
  ArgoCD: {
    en: "GitOps Delivery",
    desc: "Git이 곧 진실이 되는 선언적 배포의 세계",
    palettes: [["#ef7b4d", "#1e3a4c", "#f6e8dc", "#e9573f", "#5bb5a2"], ["#2b4a5e", "#ef7b4d", "#f3d9c4", "#18aab1", "#1a2a35"]],
  },
  Jenkins: {
    en: "CI Pipelines",
    desc: "코드가 빌드되고 테스트되어 이미지가 되기까지의 파이프라인",
    palettes: [["#335061", "#d33833", "#f0d6b7", "#81b0c4", "#1b2a33"], ["#d33833", "#4b6b7a", "#efe2cf", "#e7a33e", "#22313a"]],
  },
  "AI & Claude": {
    en: "AI Engineering",
    desc: "LLM과 Claude로 운영을 자동화하는 새로운 도구들",
    palettes: [["#d97757", "#2b2621", "#f0e6d8", "#b5a48b", "#6a8caf"], ["#c96442", "#1f1d1a", "#e8dcc8", "#8a9a5b", "#d4a27f"]],
  },
};
const hallOrder = (c) => {
  const i = Object.keys(HALLS).indexOf(c);
  return i === -1 ? 99 : i;
};

function artwork(seedStr, hall) {
  const r = rng(hash(seedStr));
  const own = HALLS[hall]?.palettes;
  const pal = own ? own[Math.floor(r() * own.length)] : PALETTES[Math.floor(r() * PALETTES.length)];
  const pick = () => pal[Math.floor(r() * pal.length)];
  const W = 400, H = 300;
  const style = Math.floor(r() * 4);
  let bg = pick();
  let shapes = "";

  if (style === 0) {
    // 바우하우스 원과 사각형
    for (let i = 0; i < 7; i++) {
      const c = pick();
      if (c === bg) continue;
      if (r() < 0.5) {
        const rad = 20 + r() * 90;
        shapes += `<circle cx="${r() * W}" cy="${r() * H}" r="${rad}" fill="${c}" opacity="${0.75 + r() * 0.25}"/>`;
      } else {
        const w = 30 + r() * 160, h = 30 + r() * 120;
        shapes += `<rect x="${r() * (W - w)}" y="${r() * (H - h)}" width="${w}" height="${h}" fill="${c}" transform="rotate(${(r() - 0.5) * 30} ${W / 2} ${H / 2})"/>`;
      }
    }
  } else if (style === 1) {
    // 수평 지평선 레이어 (로스코풍)
    let y = 0;
    const bands = 3 + Math.floor(r() * 3);
    for (let i = 0; i < bands; i++) {
      const h = H / bands + (r() - 0.5) * 30;
      shapes += `<rect x="${16 + r() * 10}" y="${y + 8}" width="${W - 40}" height="${h - 14}" rx="6" fill="${pick()}" opacity=".9"/>`;
      y += h;
    }
  } else if (style === 2) {
    // 동심 아크
    const cx = r() * W, cy = H * (0.4 + r() * 0.6);
    for (let i = 9; i > 0; i--) {
      shapes += `<circle cx="${cx}" cy="${cy}" r="${i * (22 + r() * 8)}" fill="${pick()}"/>`;
    }
  } else {
    // 그리드 타일
    const n = 4 + Math.floor(r() * 3), s = W / n;
    for (let x = 0; x < n; x++)
      for (let y = 0; y < Math.ceil(H / s); y++) {
        const c = pick(), k = Math.floor(r() * 4);
        const px = x * s, py = y * s;
        if (k === 0) shapes += `<rect x="${px}" y="${py}" width="${s}" height="${s}" fill="${c}"/>`;
        else if (k === 1) shapes += `<circle cx="${px + s / 2}" cy="${py + s / 2}" r="${s / 2.4}" fill="${c}"/>`;
        else if (k === 2) shapes += `<path d="M${px} ${py}h${s}v${s}z" fill="${c}"/>`;
        else shapes += `<path d="M${px} ${py + s}a${s} ${s} 0 0 1 ${s} -${s}v${s}z" fill="${c}"/>`;
      }
  }
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="${W}" height="${H}" fill="${bg}"/>${shapes}
    <rect width="${W}" height="${H}" fill="url(#grain)" opacity=".18"/>
  </svg>`;
}

/* 캔버스 질감 (한 번만 정의) */
document.body.insertAdjacentHTML(
  "afterbegin",
  `<svg width="0" height="0" style="position:absolute"><defs>
    <filter id="noise"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .6 0"/></filter>
    <pattern id="grain" width="200" height="200" patternUnits="userSpaceOnUse"><rect width="200" height="200" filter="url(#noise)"/></pattern>
  </defs></svg>`
);

/* ───── 데이터 ───── */
async function loadNotes() {
  const res = await fetch("notes.json", { cache: "no-store" });
  if (!res.ok) throw new Error("notes.json을 불러오지 못했습니다");
  NOTES = await res.json();
  NOTES.forEach((n, i) => (n.no = NOTES.length - i));
}

function stripFrontmatter(md) {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

const fmtDate = (d) => d.replaceAll("-", ". ");

/* ───── 화면: 전시실(홈) ───── */
function renderHome() {
  const halls = ["전체", ...[...new Set(NOTES.map((n) => n.category))].sort((a, b) => hallOrder(a) - hallOrder(b))];
  const tagCount = new Set(NOTES.flatMap((n) => n.tags)).size;

  app.innerHTML = `
    <section class="hero">
      <div class="eyebrow">DevOps × AI Collection</div>
      <h1>인프라의 <em>전시실</em></h1>
      <p>AWS · Kubernetes · ArgoCD · Jenkins, 그리고 AI와 Claude.<br/>운영하며 배운 것들을 한 점씩 걸어둡니다.</p>
      <div class="stats">
        <div class="stat"><b>${NOTES.length}</b><span>작품</span></div>
        <div class="stat"><b>${halls.length - 1}</b><span>전시관</span></div>
        <div class="stat"><b>${tagCount}</b><span>키워드</span></div>
      </div>
    </section>
    <div class="halls">
      ${halls.map((h) => `<button class="hall-btn ${h === currentHall ? "active" : ""}" data-hall="${esc(h)}">${esc(h)}</button>`).join("")}
    </div>
    <input class="search" type="search" placeholder="작품 검색 — 제목, 태그, 내용" value="${esc(query)}" />
    <div id="wall"></div>
  `;

  app.querySelectorAll(".hall-btn").forEach((b) =>
    b.addEventListener("click", () => {
      currentHall = b.dataset.hall;
      app.querySelectorAll(".hall-btn").forEach((x) => x.classList.toggle("active", x === b));
      renderWall();
    })
  );
  app.querySelector(".search").addEventListener("input", (e) => {
    query = e.target.value.trim().toLowerCase();
    renderWall();
  });
  renderWall();
}

function exhibitCard(n) {
  return `
    <a class="exhibit reveal" href="#/note/${encodeURIComponent(n.slug)}">
      <div class="spot"><div class="frame"><div class="mat">${artwork(n.slug, n.category)}</div></div></div>
      <div class="plaque">
        <div class="no">No. ${String(n.no).padStart(3, "0")}</div>
        <h3>${esc(n.title)}</h3>
        <div class="meta">${esc(n.category)} · ${fmtDate(n.date)} · ${n.minutes}분 감상</div>
        <p>${esc(n.summary)}</p>
      </div>
    </a>`;
}

function renderWall() {
  const wall = document.getElementById("wall");
  const list = NOTES.filter(
    (n) =>
      (currentHall === "전체" || n.category === currentHall) &&
      (!query || [n.title, n.summary, n.category, ...n.tags].join(" ").toLowerCase().includes(query))
  );
  if (!list.length) {
    wall.innerHTML = `<div class="empty">아직 이 전시관에 걸린 작품이 없습니다.</div>`;
    return;
  }
  if (currentHall === "전체" && !query) {
    // 전시관(카테고리)별로 구분해서 걸기
    const groups = {};
    list.forEach((n) => (groups[n.category] ||= []).push(n));
    wall.innerHTML = Object.entries(groups)
      .sort((a, b) => hallOrder(a[0]) - hallOrder(b[0]))
      .map(
        ([cat, items], i) => `
        <h2 class="hall-title"><small>HALL ${String.fromCharCode(65 + i)}${HALLS[cat] ? ` · ${HALLS[cat].en.toUpperCase()}` : ""}</small>${esc(cat)}</h2>
        ${HALLS[cat] ? `<p class="hall-desc">${esc(HALLS[cat].desc)}</p>` : ""}
        <div class="gallery">${items.map(exhibitCard).join("")}</div>`
      )
      .join("");
  } else {
    wall.innerHTML = `<div class="gallery">${list.map(exhibitCard).join("")}</div>`;
  }
  observeReveal();
}

/* ───── 화면: 작품 상세 ───── */
async function renderNote(slug) {
  const idx = NOTES.findIndex((n) => n.slug === slug);
  const n = NOTES[idx];
  if (!n) {
    app.innerHTML = `<div class="empty">작품을 찾을 수 없습니다. <a href="#/" style="color:var(--gold)">전시실로 돌아가기</a></div>`;
    return;
  }
  const res = await fetch(`notes/${n.file.split("/").map(encodeURIComponent).join("/")}`, { cache: "no-store" });
  const md = stripFrontmatter(await res.text());
  const html = marked.parse(md, { gfm: true });

  const newer = NOTES[idx - 1], older = NOTES[idx + 1];
  app.innerHTML = `
    <article class="room">
      <a class="back" href="#/">← 전시실로</a>
      <header class="room-head reveal">
        <div class="cat">${esc(n.category).toUpperCase()} · No. ${String(n.no).padStart(3, "0")}</div>
        <h1>${esc(n.title)}</h1>
        <div class="meta">${fmtDate(n.date)} · ${n.minutes}분 감상</div>
        ${n.tags.length ? `<div class="tags">${n.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join("")}</div>` : ""}
      </header>
      <div class="room-hero reveal"><div class="frame"><div class="mat">${artwork(n.slug, n.category)}</div></div></div>
      <div class="room-body">
        <div class="paper reveal">${html}</div>
        <aside class="toc"></aside>
      </div>
      <nav class="neighbors">
        ${older ? `<a href="#/note/${encodeURIComponent(older.slug)}"><small>← 이전 작품</small><div>${esc(older.title)}</div></a>` : "<span></span>"}
        ${newer ? `<a class="next" href="#/note/${encodeURIComponent(newer.slug)}"><small>다음 작품 →</small><div>${esc(newer.title)}</div></a>` : ""}
      </nav>
    </article>`;

  // 본문의 상대경로 이미지를 notes/ 기준으로 보정
  const base = `notes/${n.file.includes("/") ? n.file.slice(0, n.file.lastIndexOf("/") + 1) : ""}`;
  app.querySelectorAll(".paper img").forEach((img) => {
    const src = img.getAttribute("src");
    if (src && !/^(https?:|data:|\/)/.test(src)) img.src = base + src;
  });
  app.querySelectorAll(".paper a[href^='http']").forEach((a) => (a.target = "_blank"));
  if (window.hljs) app.querySelectorAll(".paper pre code").forEach((el) => hljs.highlightElement(el));

  buildToc();
  observeReveal();
  window.scrollTo(0, 0);
}

function buildToc() {
  const heads = [...app.querySelectorAll(".paper h2, .paper h3")];
  const toc = app.querySelector(".toc");
  if (heads.length < 2) return toc.remove();
  heads.forEach((h, i) => (h.id = `sec-${i}`));
  toc.innerHTML =
    `<b>CONTENTS</b>` +
    heads.map((h) => `<a class="${h.tagName.toLowerCase()}" href="#${h.id}" data-id="${h.id}">${esc(h.textContent)}</a>`).join("");
  toc.querySelectorAll("a").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      document.getElementById(a.dataset.id).scrollIntoView({ behavior: "smooth" });
    })
  );
  const io = new IntersectionObserver(
    (entries) =>
      entries.forEach((en) => {
        if (en.isIntersecting)
          toc.querySelectorAll("a").forEach((a) => a.classList.toggle("on", a.dataset.id === en.target.id));
      }),
    { rootMargin: "-20% 0px -70% 0px" }
  );
  heads.forEach((h) => io.observe(h));
}

/* ───── 화면: 소장품 목록 ───── */
function renderArchive() {
  const byYear = {};
  NOTES.forEach((n) => (byYear[n.date.slice(0, 4)] ||= []).push(n));
  app.innerHTML = `
    <section class="archive">
      <h2>Catalogue</h2>
      ${Object.entries(byYear)
        .sort((a, b) => b[0] - a[0])
        .map(
          ([y, items]) => `
          <div class="year">${y}</div>
          ${items
            .map(
              (n) => `<a class="row" href="#/note/${encodeURIComponent(n.slug)}">
                <time>${n.date.slice(5).replace("-", ". ")}</time>
                <span class="t">${esc(n.title)}</span>
                <span class="c">${esc(n.category)}</span>
              </a>`
            )
            .join("")}`
        )
        .join("") || `<div class="empty">아직 소장품이 없습니다.</div>`}
    </section>`;
}

/* ───── 등장 애니메이션 ───── */
let revealIO;
function observeReveal() {
  revealIO?.disconnect();
  revealIO = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("in");
          revealIO.unobserve(e.target);
        }
      }),
    { threshold: 0.08 }
  );
  app.querySelectorAll(".reveal:not(.in)").forEach((el, i) => {
    el.style.transitionDelay = `${(i % 3) * 90}ms`;
    revealIO.observe(el);
  });
}

/* ───── 라우터 ───── */
async function route() {
  const h = location.hash.slice(1) || "/";
  document.querySelectorAll(".topnav a").forEach((a) =>
    a.classList.toggle("active", a.getAttribute("href") === "#" + h)
  );
  try {
    if (!NOTES.length) await loadNotes();
    if (h.startsWith("/note/")) await renderNote(decodeURIComponent(h.slice(6)));
    else if (h === "/archive") { renderArchive(); window.scrollTo(0, 0); }
    else renderHome();
  } catch (err) {
    app.innerHTML = `<div class="empty">${esc(err.message)}<br/><small>로컬에서는 <code>npm run dev</code>로 열어주세요.</small></div>`;
  }
}
window.addEventListener("hashchange", route);
route();
