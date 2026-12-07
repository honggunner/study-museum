/* ═══════════ CERT LAB — 자격증 모의고사 엔진 (SAA · SAP · CKA 공용) ═══════════
 * app.js의 전역 헬퍼($, $$, esc, app, NOTES, observeReveal)를 사용한다.
 * 시험마다 Lab({...}) 설정으로 인스턴스를 만들고 window.LABS[key]에 등록한다.
 * 기록은 이 브라우저의 localStorage에만 저장된다(키: "<key>:session|stats|last").
 * cfg.track으로 허브(#/lab)에서 트랙별로 묶는다(TRACKS 순서 = 화면 순서).
 */
window.LABS = window.LABS || {};
window.LAB_TRACKS = {
  aws: { label: "AWS Certification Track", title: "AWS", desc: "Associate로 기초를 다지고, Professional로 넘어가세요." },
  k8s: { label: "Kubernetes Certification Track · CNCF", title: "Kubernetes", desc: "AWS와 별개인 CNCF·Linux Foundation 자격증이에요. 실제 시험은 터미널 실습형이라, 여기서는 명령어와 YAML을 고르는 문제로 개념을 다집니다." },
};

window.Lab = (cfg) => {
  const { key, domains: DOMAINS, exam: EXAM, perSet: PER_SET } = cfg;
  const R = `#/${key}`;
  const K = { session: `${key}:session`, stats: `${key}:stats`, last: `${key}:last` };
  const LETTERS = "ABCDE";
  const DKEYS = Object.keys(DOMAINS).map(Number);

  /* ── 저장소 ── */
  const ls = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  const stats = () => { const s = ls.get(K.stats, {}); return { q: (s && typeof s.q === "object" && s.q) || {}, history: Array.isArray(s?.history) ? s.history : [] }; };
  const saveStats = (s) => ls.set(K.stats, s);

  /* ── 데이터 ── */
  const ALL = () => cfg.questions() || [];
  let index;
  const byId = (id) => (index ||= Object.fromEntries(ALL().map((q) => [q.id, q])))[id];
  const ofDomain = (d) => ALL().filter((q) => q.d === d).sort((a, b) => a.id.localeCompare(b.id));
  const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const isCorrect = (q, ans = []) => ans.length === q.a.length && [...ans].sort().join() === [...q.a].sort().join();
  // ```블록``` → <pre>(YAML·셸 출력), `인라인` → <code>, **굵게** → <b>, 줄바꿈 → <br/>
  const rich = (s) => esc(s).split(/```\n?([\s\S]*?)\n?```\n?/).map((part, i) => (i % 2
    ? `<pre class="lab-code">${part}</pre>`
    : part.replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br/>"))).join("");
  const wrongIds = () => Object.entries(stats().q).filter(([id, v]) => v.last === false && byId(id)).map(([id]) => id);
  // 도메인 비율을 지키면서 겹치지 않게 만들 수 있는 고정 세트 수
  const setCount = () => Math.min(...DKEYS.map((d) => Math.floor(ofDomain(d).length / PER_SET[d])));

  /* ── 모드 ── */
  function modes() {
    const m = {
      "exam-r": () => ({ title: "랜덤 모의고사", timed: true, ids: DKEYS.flatMap((d) => shuffle(ofDomain(d)).slice(0, PER_SET[d]).map((q) => q.id)) }),
      quick: () => ({ title: "10문제 바로 풀기", ids: shuffle(ALL()).slice(0, 10).map((q) => q.id) }),
      wrong: () => ({ title: "오답노트 다시 풀기", ids: wrongIds() }),
      unseen: () => { const s = stats().q; return { title: "안 푼 문제만", ids: ALL().filter((q) => !s[q.id]).map((q) => q.id) }; },
    };
    for (let n = 1; n <= setCount(); n++)
      m[`exam-${n}`] = () => ({ title: `모의고사 ${n}회`, timed: true, ids: DKEYS.flatMap((d) => ofDomain(d).slice(PER_SET[d] * (n - 1), PER_SET[d] * n).map((q) => q.id)) });
    for (const d of DKEYS) m[`d-${d}`] = () => ({ title: `도메인 ${d} · ${DOMAINS[d].name}`, ids: ofDomain(d).map((q) => q.id) });
    return m;
  }

  function start(mode, ids, { direct = false } = {}) {
    const go = (h) => (direct ? location.replace(h) : (location.hash = h));
    const M = modes();
    if (!ids && !M[mode]) { go(R); return; }
    const cur = ls.get(K.session);
    if (cur && direct) { go(`${R}/run`); return; } // 바로가기 링크: 풀던 게 있으면 이어서
    if (cur && !confirm(`진행 중인 「${cur.title}」이(가) 있습니다. 버리고 새로 시작할까요?`)) return;
    const base = ids ? { title: "틀린 문제 다시 풀기", ids } : M[mode]();
    if (!base.ids.length) { alert(mode === "wrong" ? "오답노트가 비어 있어요. 먼저 문제를 풀어 보세요." : "풀 문제가 없어요."); if (direct) go(R); return; }
    const order = shuffle(base.ids);
    ls.set(K.session, {
      mode, title: base.title, timed: !!base.timed, instant: !base.timed,
      ids: order,
      perm: Object.fromEntries(order.map((id) => [id, shuffle(byId(id).o.map((_, i) => i))])),
      ans: {}, flag: {}, checked: {}, idx: 0, used: 0, startedAt: Date.now(),
    });
    go(`${R}/run`);
  }

  /* ── 기록 ── */
  function record(s, id, ok) {
    const e = (s.q[id] ||= { c: 0, w: 0 });
    ok ? e.c++ : e.w++;
    e.last = ok;
    e.at = Date.now();
  }

  function finish(sess) {
    const st = stats();
    const ids = sess.instant ? sess.ids.filter((id) => sess.checked[id]) : sess.ids;
    const byDomain = {};
    let correct = 0;
    const items = ids.map((id) => {
      const q = byId(id), ok = isCorrect(q, sess.ans[id]);
      if (ok) correct++;
      const bd = (byDomain[q.d] ||= [0, 0]); bd[1]++; if (ok) bd[0]++;
      if (!sess.instant) record(st, id, ok);
      return { id, ans: sess.ans[id] || [], ok };
    });
    const result = {
      title: sess.title, mode: sess.mode, timed: sess.timed, date: Date.now(),
      total: ids.length, correct, pct: ids.length ? Math.round((correct / ids.length) * 100) : 0,
      byDomain, items, used: sess.used,
    };
    if (ids.length) {
      st.history.unshift({ title: result.title, mode: result.mode, timed: result.timed, date: result.date, total: result.total, correct, pct: result.pct });
      st.history = st.history.slice(0, 30);
    }
    saveStats(st);
    ls.set(K.last, result);
    ls.del(K.session);
    location.hash = `${R}/result`;
  }

  /* ── 요약(허브 화면용) ── */
  function summary() {
    const st = stats(), all = ALL();
    const seen = all.filter((q) => st.q[q.id]);
    const exams = st.history.filter((h) => h.timed);
    return {
      total: all.length, solved: seen.length,
      best: exams.length ? Math.max(...exams.map((h) => h.pct)) : null,
      wrong: wrongIds().length, session: ls.get(K.session),
    };
  }

  /* ── 공통 조각 ── */
  const fmtTime = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; return (h ? `${h}:` : "") + `${String(m).padStart(h ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`; };
  const fmtDay = (t) => { const d = new Date(t); return `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const bar = (pct, color) => `<div class="saa-bar"><i style="width:${pct}%;background:${color};box-shadow:0 0 8px ${color}"></i></div>`;
  const noteLink = (slug, text) => (slug && NOTES.some((n) => n.slug === slug) ? `<a class="saa-notelink" href="#/note/${encodeURIComponent(slug)}">${text}</a>` : "");
  const switcher = () => `<nav class="lab-switch">${Object.values(window.LABS).filter((L) => L.cfg.track === cfg.track).map((L) => `<a href="#/${L.cfg.key}" class="${L.cfg.key === key ? "on" : ""}" style="--c:${L.cfg.color}">${L.cfg.short}</a>`).join("")}<a href="#/lab">ALL</a></nav>`;

  /* ═════════ 대시보드 ═════════ */
  function renderHome() {
    const st = stats(), all = ALL(), sess = ls.get(K.session);
    const seen = all.filter((q) => st.q[q.id]);
    const tries = seen.reduce((s, q) => s + st.q[q.id].c + st.q[q.id].w, 0);
    const rights = seen.reduce((s, q) => s + st.q[q.id].c, 0);
    const acc = tries ? Math.round((rights / tries) * 100) : 0;
    const wrong = wrongIds().length;
    const exams = st.history.filter((h) => h.timed);
    const best = exams.length ? Math.max(...exams.map((h) => h.pct)) : null;
    const materials = NOTES.filter((n) => n.category === cfg.noteCategory).sort((a, b) => a.file.localeCompare(b.file));
    const sets = setCount();

    const dom = DKEYS.map((d) => {
      const D = DOMAINS[d], qs = ofDomain(d), done = qs.filter((q) => st.q[q.id]);
      const ok = done.filter((q) => st.q[q.id].last).length;
      const pct = done.length ? Math.round((ok / done.length) * 100) : 0;
      return `<div class="saa-dom" style="--accent:${D.color}">
        <div class="saa-dom-head"><span class="label">D${d} · ${D.weight}%</span><b>${D.name}</b><em>${done.length ? pct + "%" : "—"}</em></div>
        ${bar(pct, D.color)}
        <small>푼 문제 ${done.length}/${qs.length} · 최근 정답 ${ok}</small>
      </div>`;
    }).join("");

    const mode = (m, title, desc, color, tag = "") => `
      <button class="saa-mode hud" type="button" data-start="${m}" style="--accent:${color}">
        ${tag ? `<span class="saa-tag">${tag}</span>` : ""}
        <b>${title}</b><small>${desc}</small><span class="go">START →</span>
      </button>`;

    app.innerHTML = `
      <section class="saa">
        ${switcher()}
        <div class="saa-hero">
          <span class="label">${esc(cfg.code)} · ${esc(cfg.level)} 모의고사</span>
          <h1>${esc(cfg.short)} <span class="grad" style="background-image:linear-gradient(100deg, var(--cyan), ${cfg.color})">LAB</span></h1>
          <p class="sub">${esc(cfg.intro)}</p>
        </div>

        ${sess ? `<a class="saa-resume hud" href="${R}/run" style="--accent:#ffb547">
          <span class="label">풀던 문제가 있어요</span><b>${esc(sess.title)}</b>
          <small>${Object.keys(sess.ans).length}/${sess.ids.length} 응답 · ${sess.timed ? "남은 시간 " + fmtTime(EXAM.minutes * 60000 - sess.used) : "연습 모드"}</small>
          <span class="go">이어서 풀기 →</span></a>` : ""}

        <div class="saa-cta">
          <button class="saa-cta-btn main" type="button" data-start="exam-r" style="background:linear-gradient(120deg, rgba(56,225,255,.95), ${cfg.color})">
            <b>▶ 모의고사 시작</b><small>실전처럼 ${EXAM.count}문항 · ${EXAM.minutes}분 · 끝나고 채점</small>
          </button>
          <button class="saa-cta-btn" type="button" data-start="quick">
            <b>⚡ 10문제 바로 풀기</b><small>한 문제씩 바로 정답·해설 확인</small>
          </button>
        </div>

        <h2 class="saa-h reveal"><span class="label">01</span> 모의고사 <small>실전 모드 · 끝나고 채점 · 시간 제한 ${EXAM.minutes}분</small></h2>
        <div class="saa-modes">
          ${Array.from({ length: sets }, (_, i) => mode(`exam-${i + 1}`, `모의고사 ${i + 1}회`, `${EXAM.count}문항 · 도메인 비율 고정 세트${i ? ` · ${i}회와 겹치지 않음` : ""}`, ["#38e1ff", "#4da3ff", "#7a8cff"][i % 3], `SET ${"ABC"[i] || i + 1}`)).join("")}
          ${mode("exam-r", "랜덤 모의고사", `${all.length}문항 중 도메인 비율대로 무작위 ${EXAM.count}문항`, "#b48cff", "RANDOM")}
        </div>

        <h2 class="saa-h reveal"><span class="label">02</span> 연습 <small>한 문제씩 바로 채점 · 해설 확인</small></h2>
        <div class="saa-modes">
          ${mode("quick", "10문제 바로 풀기", "전체에서 무작위 10문제", "#ffb547", "QUICK")}
          ${mode("wrong", "오답노트", `최근에 틀린 문제 ${wrong}개 다시 풀기`, "#ff4d6a", wrong ? String(wrong) : "")}
          ${mode("unseen", "안 푼 문제만", `아직 안 푼 ${all.length - seen.length}문제`, "#3dffa8")}
          ${DKEYS.map((d) => mode(`d-${d}`, `D${d} ${DOMAINS[d].name}`, `${DOMAINS[d].en} · ${ofDomain(d).length}문제 · 시험 비중 ${DOMAINS[d].weight}%`, DOMAINS[d].color)).join("")}
        </div>

        <h2 class="saa-h reveal"><span class="label">03</span> 내 실력</h2>
        <div class="stats">
          ${[["QUESTION BANK", all.length, "#38e1ff"], ["SOLVED", `${seen.length}/${all.length}`, "#4da3ff"], ["ACCURACY", tries ? acc + "%" : "—", "#b48cff"], ["BEST MOCK", best == null ? "—" : best + "%", best != null && best >= EXAM.pass ? "#3dffa8" : "#ffb547"]]
            .map(([k, v, c]) => `<div class="stat hud reveal" style="--accent:${c}"><small>${k}</small><b>${v}</b></div>`).join("")}
        </div>
        <div class="saa-doms hud reveal" style="margin-top:14px">${dom}</div>

        ${materials.length ? `
        <h2 class="saa-h reveal"><span class="label">04</span> 학습 자료 <small>Study Museum 노트</small></h2>
        <div class="saa-materials">
          ${materials.map((n) => `<a class="saa-mat hud reveal" href="#/note/${encodeURIComponent(n.slug)}"><b>${esc(n.title)}</b><small>${esc(n.summary)}</small><span class="go">READ · ${n.minutes} MIN →</span></a>`).join("")}
        </div>` : ""}

        ${st.history.length ? `
        <h2 class="saa-h reveal"><span class="label">05</span> 최근 기록</h2>
        <div class="term hud reveal saa-history">
          ${st.history.slice(0, 10).map((h) => `<div class="saa-hrow"><time>${fmtDay(h.date)}</time><span class="t">${esc(h.title)}</span><span class="n">${h.correct}/${h.total}</span><b style="color:${h.pct >= EXAM.pass ? "#3dffa8" : "#ff4d6a"}">${h.pct}%</b></div>`).join("")}
        </div>` : ""}

        <div class="saa-hero" style="padding-top:28px">
          <div class="saa-facts">${cfg.facts.map((f) => `<span>${f}</span>`).join("")}</div>
        </div>
        <div class="saa-foot reveal">
          <p>${cfg.foot.map(esc).join("<br/>")}</p>
          <button class="btn" type="button" id="saa-reset">풀이 기록 초기화</button>
        </div>
      </section>`;

    $$("[data-start]").forEach((b) => (b.onclick = () => start(b.dataset.start)));
    $("#saa-reset").onclick = () => {
      if (!confirm(`${cfg.short}의 모든 풀이 기록, 오답노트, 진행 중인 시험을 지울까요?`)) return;
      Object.values(K).forEach(ls.del); renderHome(); observeReveal();
    };
    observeReveal();
    scrollTo(0, 0);
  }

  /* ═════════ 문제 풀이 ═════════ */
  let timer;
  function renderRun() {
    const sess = ls.get(K.session);
    if (!sess) { location.hash = R; return; }
    sess.ids = sess.ids.filter(byId); // 문제은행이 바뀌어도 깨지지 않게
    if (!sess.ids.length) { ls.del(K.session); location.hash = R; return; }
    sess.idx = Math.min(sess.idx, sess.ids.length - 1);
    clearInterval(timer);
    const limit = EXAM.minutes * 60000;
    let showNav = false;
    let last = Date.now();
    const save = () => ls.set(K.session, sess);

    function draw() {
      const id = sess.ids[sess.idx], q = byId(id), D = DOMAINS[q.d];
      const ans = sess.ans[id] || [], checked = !!sess.checked[id];
      const multi = q.a.length > 1;
      const answered = Object.keys(sess.ans).filter((k) => sess.ans[k]?.length).length;
      const ok = checked && isCorrect(q, ans);

      app.innerHTML = `
        <section class="saa saa-run">
          <div class="saa-runbar hud">
            <a href="${R}" class="saa-exit" title="나가기(진행 상황은 저장됩니다)">←</a>
            <div class="saa-runtitle"><b>${esc(cfg.short)} · ${esc(sess.title)}</b><small>${sess.idx + 1} / ${sess.ids.length} · 응답 ${answered}</small></div>
            ${sess.timed ? `<div class="saa-timer" id="saa-timer">${fmtTime(limit - sess.used)}</div>` : ""}
            <button class="saa-iconbtn" type="button" id="saa-grid" aria-label="문제 목록">☰</button>
          </div>
          <div class="saa-progress"><i style="width:${((sess.idx + 1) / sess.ids.length) * 100}%"></i></div>

          <div class="saa-navgrid hud" id="saa-navgrid" ${showNav ? "" : "hidden"}>
            ${sess.ids.map((x, i) => {
              const a = sess.ans[x]?.length, c = sess.checked[x];
              const cls = [i === sess.idx && "cur", a && "ans", sess.flag[x] && "flag", c && (isCorrect(byId(x), sess.ans[x]) ? "ok" : "ng")].filter(Boolean).join(" ");
              return `<button type="button" class="${cls}" data-go="${i}">${i + 1}</button>`;
            }).join("")}
            <div class="saa-legend"><span class="ans">응답</span><span class="flag">검토 표시</span>${sess.instant ? '<span class="ok">정답</span><span class="ng">오답</span>' : ""}</div>
          </div>

          <article class="saa-q hud" style="--accent:${D.color}">
            <span class="label">D${q.d} ${D.name} · ${esc(q.t)} · #${esc(q.id)}</span>
            <div class="saa-stem">${rich(q.q)}</div>
            ${multi ? `<p class="saa-multi">정답 ${q.a.length}개를 고르세요</p>` : ""}
            <div class="saa-opts">
              ${sess.perm[id].map((oi, k) => {
                const sel = ans.includes(oi);
                const st = checked ? (q.a.includes(oi) ? "right" : sel ? "wrong" : "") : "";
                return `<button type="button" class="saa-opt ${sel ? "sel" : ""} ${st}" data-oi="${oi}" ${checked ? "disabled" : ""}>
                  <span class="k">${LETTERS[k]}</span><span class="v">${rich(q.o[oi])}</span></button>`;
              }).join("")}
            </div>
            ${checked ? `
              <div class="saa-explain ${ok ? "ok" : "ng"}">
                <b>${ok ? "✓ 정답" : "✗ 오답"}</b> <span>정답: ${sess.perm[id].map((oi, k) => (q.a.includes(oi) ? LETTERS[k] : null)).filter(Boolean).join(", ")}</span>
                <div class="saa-e-body">${rich(q.e)}</div>
                ${noteLink(D.note, `📘 ${D.name} 정리 노트 보기`)}
              </div>` : ""}
          </article>

          <div class="saa-actions">
            <button class="btn" type="button" id="saa-prev" ${sess.idx === 0 ? "disabled" : ""}>◀ 이전</button>
            <button class="btn saa-flag ${sess.flag[id] ? "on" : ""}" type="button" id="saa-flagbtn">⚑ ${sess.flag[id] ? "표시됨" : "검토"}</button>
            ${sess.instant && !checked
              ? `<button class="btn primary" type="button" id="saa-check" ${ans.length === q.a.length ? "" : "disabled"}>정답 확인</button>`
              : sess.idx < sess.ids.length - 1
                ? `<button class="btn primary" type="button" id="saa-next">다음 ▶</button>`
                : `<button class="btn primary" type="button" id="saa-submit">${sess.instant ? "결과 보기" : "제출하기"}</button>`}
          </div>
          <div class="saa-actions2">
            <button class="saa-link" type="button" id="saa-submit2">${sess.instant ? "여기까지 하고 결과 보기" : "지금 제출하기"}</button>
          </div>
        </section>`;

      $$(".saa-opt").forEach((b) => (b.onclick = () => {
        const oi = +b.dataset.oi;
        let cur = [...(sess.ans[id] || [])];
        if (multi) cur = cur.includes(oi) ? cur.filter((x) => x !== oi) : cur.length < q.a.length ? [...cur, oi] : [...cur.slice(1), oi];
        else cur = [oi];
        sess.ans[id] = cur; save(); draw();
      }));
      $$("[data-go]").forEach((b) => (b.onclick = () => { sess.idx = +b.dataset.go; showNav = false; save(); draw(); scrollTo(0, 0); }));
      $("#saa-grid").onclick = () => { showNav = !showNav; $("#saa-navgrid").hidden = !showNav; };
      $("#saa-prev").onclick = () => { sess.idx--; save(); draw(); scrollTo(0, 0); };
      $("#saa-flagbtn").onclick = () => { sess.flag[id] = !sess.flag[id]; save(); draw(); };
      const next = $("#saa-next");
      if (next) next.onclick = () => { sess.idx++; save(); draw(); scrollTo(0, 0); };
      const check = $("#saa-check");
      if (check) check.onclick = () => {
        sess.checked[id] = true;
        const st = stats(); record(st, id, isCorrect(q, sess.ans[id])); saveStats(st);
        save(); draw();
        $(".saa-explain")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };
      const submit = () => {
        if (sess.instant) {
          if (!Object.keys(sess.checked).length) { ls.del(K.session); location.hash = R; return; }
          finish(sess); return;
        }
        const left = sess.ids.length - answered, flagged = Object.values(sess.flag).filter(Boolean).length;
        const msg = [left && `아직 응답하지 않은 문제가 ${left}개`, flagged && `검토 표시한 문제가 ${flagged}개`].filter(Boolean).join(", ");
        if (confirm(`${msg ? msg + " 있습니다.\n" : ""}제출하고 채점할까요?`)) finish(sess);
      };
      const sb = $("#saa-submit"); if (sb) sb.onclick = submit;
      $("#saa-submit2").onclick = submit;
    }

    draw();
    scrollTo(0, 0);

    // 화면을 보고 있는 동안만 시간을 잰다(앱을 닫거나 다른 화면으로 가면 일시정지).
    timer = setInterval(() => {
      const now = Date.now();
      if (!location.hash.startsWith(`${R}/run`) || !ls.get(K.session)) { clearInterval(timer); return; }
      if (!document.hidden) sess.used += Math.min(now - last, 5000);
      last = now;
      if (sess.timed) {
        const t = $("#saa-timer");
        if (t) { t.textContent = fmtTime(limit - sess.used); t.classList.toggle("low", limit - sess.used < 10 * 60000); }
        if (sess.used >= limit) { clearInterval(timer); alert("시험 시간이 끝났습니다. 자동으로 제출합니다."); finish(sess); return; }
      }
      save();
    }, 1000);
  }

  /* ═════════ 결과 ═════════ */
  function renderResult() {
    const r = ls.get(K.last);
    if (!r) { location.hash = R; return; }
    const pass = r.pct >= EXAM.pass;
    const wrongs = r.items.filter((x) => !x.ok).map((x) => x.id);
    const C = 2 * Math.PI * 54;
    let filter = "wrong";

    const item = (x, i) => {
      const q = byId(x.id); if (!q) return "";
      const D = DOMAINS[q.d];
      return `<details class="saa-review ${x.ok ? "ok" : "ng"}" style="--accent:${D.color}">
        <summary><span class="mark">${x.ok ? "✓" : "✗"}</span><span class="n">${i + 1}</span><span class="t">${esc(q.t)}</span><small>D${q.d}</small></summary>
        <div class="saa-review-body">
          <div class="saa-stem">${rich(q.q)}</div>
          <ul>${q.o.map((o, oi) => `<li class="${q.a.includes(oi) ? "right" : x.ans.includes(oi) ? "wrong" : ""}">${q.a.includes(oi) ? "✓" : x.ans.includes(oi) ? "✗" : "·"} ${rich(o)}</li>`).join("")}</ul>
          ${x.ans.length ? "" : `<p class="saa-noans">미응답</p>`}
          <div class="saa-e">${rich(q.e)}</div>
          ${noteLink(D.note, `📘 ${D.name} 정리 노트`)}
        </div>
      </details>`;
    };

    app.innerHTML = `
      <section class="saa">
        <a class="back" href="${R}">← ${esc(cfg.short)} LAB</a>
        <div class="saa-result hud reveal" style="--accent:${r.timed ? (pass ? "#3dffa8" : "#ff4d6a") : "#38e1ff"}">
          <div class="saa-ring">
            <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" class="bg"/><circle cx="60" cy="60" r="54" class="fg" stroke-dasharray="${(r.pct / 100) * C} ${C}"/></svg>
            <div><b>${r.pct}%</b><small>${r.correct}/${r.total}</small></div>
          </div>
          <div class="saa-result-text">
            <span class="label">${esc(cfg.short)} · ${esc(r.title)} · ${fmtDay(r.date)}${r.used ? " · " + fmtTime(r.used) : ""}</span>
            <h1>${r.timed ? (pass ? "PASS 라인 통과" : "조금만 더!") : "연습 완료"}</h1>
            <p>${r.timed ? `기준선 ${EXAM.pass}% ${pass ? `이상입니다. ${EXAM.target}%를 꾸준히 넘기면 실전도 안정권이에요.` : "미만입니다. 틀린 도메인의 정리 노트를 먼저 보고 다시 풀어 보세요."}` : "틀린 문제는 오답노트에 자동으로 쌓였어요."}</p>
            <div class="saa-result-actions">
              ${wrongs.length ? `<button class="btn primary" type="button" id="saa-retry">틀린 ${wrongs.length}문제 다시 풀기</button>` : ""}
              <a class="btn" href="${R}">대시보드</a>
            </div>
          </div>
        </div>

        <div class="saa-doms hud reveal">
          ${Object.entries(r.byDomain).sort().map(([d, [c, t]]) => {
            const D = DOMAINS[d], p = Math.round((c / t) * 100);
            return `<div class="saa-dom" style="--accent:${D.color}"><div class="saa-dom-head"><span class="label">D${d}</span><b>${D.name}</b><em>${c}/${t} · ${p}%</em></div>${bar(p, D.color)}</div>`;
          }).join("")}
        </div>

        <div class="saa-filter reveal">
          <button type="button" data-f="wrong" class="on">오답 ${wrongs.length}</button>
          <button type="button" data-f="all">전체 ${r.items.length}</button>
        </div>
        <div id="saa-reviews"></div>
      </section>`;

    const drawList = () => {
      const list = r.items.map((x, i) => [x, i]).filter(([x]) => filter === "all" || !x.ok);
      $("#saa-reviews").innerHTML = list.length ? list.map(([x, i]) => item(x, i)).join("") : `<div class="empty">// ALL CORRECT ✓</div>`;
    };
    $$(".saa-filter button").forEach((b) => (b.onclick = () => {
      filter = b.dataset.f; $$(".saa-filter button").forEach((x) => x.classList.toggle("on", x === b)); drawList();
    }));
    const retry = $("#saa-retry"); if (retry) retry.onclick = () => start("retry", wrongs);
    drawList();
    observeReveal();
    scrollTo(0, 0);
  }

  function render(path) {
    const sub = path.slice(key.length + 1); // "/saa/run" → "/run"
    if (sub === "/run") renderRun();
    else if (sub === "/result") renderResult();
    else if (sub.startsWith("/go/")) start(sub.slice(4), null, { direct: true }); // 예: #/saa/go/exam-r
    else renderHome();
  }

  const lab = { cfg, render, summary };
  window.LABS[key] = lab;
  return lab;
};

/* ═════════ 허브: #/lab ═════════ */
window.renderLabHub = () => {
  const labs = Object.values(window.LABS);
  const tracks = [...Object.keys(window.LAB_TRACKS), ...new Set(labs.map((L) => L.cfg.track).filter((t) => !window.LAB_TRACKS[t]))];
  const card = (L, i) => {
    const c = L.cfg, s = L.summary();
    return `<div class="lab-card hud reveal" style="--accent:${c.color}">
      <span class="label">STEP ${i + 1} · ${esc(c.code)}</span>
      <h2>${esc(c.short)} <small>${esc(c.level)}</small></h2>
      <p>${esc(c.name)}</p>
      <div class="lab-meta"><span><b>${c.exam.count}</b>문항</span><span><b>${c.exam.minutes}</b>분</span><span>문제은행 <b>${s.total}</b></span><span>푼 문제 <b>${s.solved}</b></span><span>최고 <b>${s.best == null ? "—" : s.best + "%"}</b></span></div>
      ${s.session ? `<a class="saa-cta-btn" href="#/${c.key}/run"><b>▶ 풀던 문제 이어서</b><small>${esc(s.session.title)}</small></a>` : `<a class="saa-cta-btn main" href="#/${c.key}/go/exam-r" style="background:linear-gradient(120deg, rgba(56,225,255,.95), ${c.color})"><b>▶ 모의고사 시작</b><small>${c.exam.count}문항 · ${c.exam.minutes}분</small></a>`}
      <a class="lab-open" href="#/${c.key}">${esc(c.short)} LAB 열기 →</a>
    </div>`;
  };
  app.innerHTML = `
    <section class="saa">
      <div class="saa-hero">
        <span class="label">Certification Tracks</span>
        <h1>CERT <span class="grad">LAB</span></h1>
        <p class="sub">시험마다 도메인 비중에 맞춘 모의고사와 한 문제씩 푸는 연습 모드가 있어요. AWS와 Kubernetes는 서로 다른 트랙으로 나눠 두었습니다.</p>
      </div>
      ${tracks.map((t) => {
        const T = window.LAB_TRACKS[t] || { label: "Certification Track", title: t, desc: "" };
        const list = labs.filter((L) => L.cfg.track === t);
        if (!list.length) return "";
        return `<div class="lab-track">
          <h2 class="saa-h reveal"><span class="label">${esc(T.label)}</span> ${esc(T.title)}${T.desc ? ` <small>${esc(T.desc)}</small>` : ""}</h2>
          <div class="lab-cards">${list.map(card).join("")}</div>
        </div>`;
      }).join("")}
    </section>`;
  observeReveal();
  scrollTo(0, 0);
};
