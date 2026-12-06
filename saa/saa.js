/* ═══════════ SAA LAB — AWS SAA 모의고사 / 연습 / 오답노트 ═══════════
 * app.js의 전역 헬퍼($, $$, esc, app, NOTES, observeReveal)를 사용한다.
 * 문제 데이터: saa/q*.js 가 window.SAA_Q 에 push 한다.
 * 기록은 이 브라우저의 localStorage 에만 저장된다(서버 없음).
 */
window.SAA = (() => {
  const DOMAINS = {
    1: { name: "보안 아키텍처", en: "Secure", weight: 30, color: "#ff4d6a", note: "SAA-02-secure-architectures" },
    2: { name: "복원력 아키텍처", en: "Resilient", weight: 26, color: "#4da3ff", note: "SAA-03-resilient-architectures" },
    3: { name: "고성능 아키텍처", en: "High-Performing", weight: 24, color: "#b48cff", note: "SAA-04-high-performing-architectures" },
    4: { name: "비용 최적화", en: "Cost-Optimized", weight: 20, color: "#3dffa8", note: "SAA-05-cost-optimized-architectures" },
  };
  const EXAM = { count: 65, minutes: 130, pass: 72 };
  const PER_SET = { 1: 20, 2: 17, 3: 15, 4: 13 }; // 65문항 = 도메인 가중치 비율
  const K = { session: "saa:session", stats: "saa:stats", last: "saa:last" };
  const LETTERS = "ABCDE";

  /* ── 저장소 ── */
  const ls = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  const stats = () => ls.get(K.stats, { q: {}, history: [] });
  const saveStats = (s) => ls.set(K.stats, s);

  /* ── 데이터 ── */
  const ALL = () => window.SAA_Q || [];
  let index;
  const byId = (id) => (index ||= Object.fromEntries(ALL().map((q) => [q.id, q])))[id];
  const ofDomain = (d) => ALL().filter((q) => q.d === d).sort((a, b) => a.id.localeCompare(b.id));
  const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const isCorrect = (q, ans = []) => ans.length === q.a.length && [...ans].sort().join() === [...q.a].sort().join();
  const rich = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\n/g, "<br/>");
  const wrongIds = () => Object.entries(stats().q).filter(([id, v]) => v.last === false && byId(id)).map(([id]) => id);

  /* ── 세션(시험/연습) 만들기 ── */
  const MODES = {
    "exam-1": () => ({ title: "모의고사 1회", timed: true, ids: [1, 2, 3, 4].flatMap((d) => ofDomain(d).slice(0, PER_SET[d]).map((q) => q.id)) }),
    "exam-2": () => ({ title: "모의고사 2회", timed: true, ids: [1, 2, 3, 4].flatMap((d) => ofDomain(d).slice(PER_SET[d], PER_SET[d] * 2).map((q) => q.id)) }),
    "exam-r": () => ({ title: "랜덤 모의고사", timed: true, ids: [1, 2, 3, 4].flatMap((d) => shuffle(ofDomain(d)).slice(0, PER_SET[d]).map((q) => q.id)) }),
    quick: () => ({ title: "출퇴근 10문제", ids: shuffle(ALL()).slice(0, 10).map((q) => q.id) }),
    "d-1": () => ({ title: `도메인 1 · ${DOMAINS[1].name}`, ids: ofDomain(1).map((q) => q.id) }),
    "d-2": () => ({ title: `도메인 2 · ${DOMAINS[2].name}`, ids: ofDomain(2).map((q) => q.id) }),
    "d-3": () => ({ title: `도메인 3 · ${DOMAINS[3].name}`, ids: ofDomain(3).map((q) => q.id) }),
    "d-4": () => ({ title: `도메인 4 · ${DOMAINS[4].name}`, ids: ofDomain(4).map((q) => q.id) }),
    wrong: () => ({ title: "오답노트 다시 풀기", ids: wrongIds() }),
    unseen: () => { const s = stats().q; return { title: "안 푼 문제만", ids: ALL().filter((q) => !s[q.id]).map((q) => q.id) }; },
  };

  function start(mode, ids, { direct = false } = {}) {
    const go = (h) => (direct ? location.replace(h) : (location.hash = h));
    if (!ids && !MODES[mode]) { go("#/saa"); return; }
    const cur = ls.get(K.session);
    if (cur && direct) { go("#/saa/run"); return; } // 바로가기 링크: 풀던 게 있으면 이어서
    if (cur && !confirm(`진행 중인 「${cur.title}」이(가) 있습니다. 버리고 새로 시작할까요?`)) return;
    const base = ids ? { title: "틀린 문제 다시 풀기", ids } : MODES[mode]();
    if (!base.ids.length) { alert(mode === "wrong" ? "오답노트가 비어 있어요. 먼저 문제를 풀어 보세요." : "풀 문제가 없어요."); if (direct) go("#/saa"); return; }
    const order = shuffle(base.ids);
    ls.set(K.session, {
      mode, title: base.title, timed: !!base.timed, instant: !base.timed,
      ids: order,
      perm: Object.fromEntries(order.map((id) => [id, shuffle(byId(id).o.map((_, i) => i))])),
      ans: {}, flag: {}, checked: {}, idx: 0, used: 0, startedAt: Date.now(),
    });
    go("#/saa/run");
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
    location.hash = "#/saa/result";
  }

  /* ── 공통 조각 ── */
  const fmtTime = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; return (h ? `${h}:` : "") + `${String(m).padStart(h ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`; };
  const fmtDay = (t) => { const d = new Date(t); return `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const bar = (pct, color) => `<div class="saa-bar"><i style="width:${pct}%;background:${color};box-shadow:0 0 8px ${color}"></i></div>`;
  const noteLink = (slug, text) => (NOTES.some((n) => n.slug === slug) ? `<a class="saa-notelink" href="#/note/${encodeURIComponent(slug)}">${text}</a>` : "");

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
    const materials = NOTES.filter((n) => n.category === "AWS SAA").sort((a, b) => a.file.localeCompare(b.file));

    const dom = Object.entries(DOMAINS).map(([d, D]) => {
      const qs = all.filter((q) => q.d === +d), done = qs.filter((q) => st.q[q.id]);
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
        <div class="saa-hero">
          <span class="label">AWS SAA-C03 · 모의고사</span>
          <h1>SAA <span class="grad">LAB</span></h1>
          <p class="sub">문제를 풀고 답을 고르면 채점과 해설이 나옵니다. 실전처럼 65문항·130분으로 풀거나, 한 문제씩 바로 정답을 확인하세요.</p>
        </div>

        ${sess ? `<a class="saa-resume hud" href="#/saa/run" style="--accent:#ffb547">
          <span class="label">풀던 문제가 있어요</span><b>${esc(sess.title)}</b>
          <small>${Object.keys(sess.ans).length}/${sess.ids.length} 응답 · ${sess.timed ? "남은 시간 " + fmtTime(EXAM.minutes * 60000 - sess.used) : "연습 모드"}</small>
          <span class="go">이어서 풀기 →</span></a>` : ""}

        <div class="saa-cta">
          <button class="saa-cta-btn main" type="button" data-start="exam-r">
            <b>▶ 모의고사 시작</b><small>실전처럼 65문항 · 130분 · 끝나고 채점</small>
          </button>
          <button class="saa-cta-btn" type="button" data-start="quick">
            <b>⚡ 10문제 바로 풀기</b><small>한 문제씩 바로 정답·해설 확인</small>
          </button>
        </div>

        <h2 class="saa-h reveal"><span class="label">01</span> 모의고사 <small>실전 모드 · 끝나고 채점 · 시간 제한 130분</small></h2>
        <div class="saa-modes">
          ${mode("exam-1", "모의고사 1회", "65문항 · 도메인 비율 고정 세트", "#38e1ff", "SET A")}
          ${mode("exam-2", "모의고사 2회", "65문항 · 1회와 겹치지 않는 세트", "#4da3ff", "SET B")}
          ${mode("exam-r", "랜덤 모의고사", "130문항 중 도메인 비율대로 무작위 65문항", "#b48cff", "RANDOM")}
        </div>

        <h2 class="saa-h reveal"><span class="label">02</span> 연습 <small>한 문제씩 바로 채점 · 해설 확인</small></h2>
        <div class="saa-modes">
          ${mode("quick", "출퇴근 10문제", "전체에서 무작위 10문제", "#ffb547", "QUICK")}
          ${mode("wrong", "오답노트", `최근에 틀린 문제 ${wrong}개 다시 풀기`, "#ff4d6a", wrong ? String(wrong) : "")}
          ${mode("unseen", "안 푼 문제만", `아직 안 푼 ${all.length - seen.length}문제`, "#3dffa8")}
          ${Object.entries(DOMAINS).map(([d, D]) => mode(`d-${d}`, `D${d} ${D.name}`, `${D.en} · ${all.filter((q) => q.d === +d).length}문제 · 시험 비중 ${D.weight}%`, D.color)).join("")}
        </div>

        <h2 class="saa-h reveal"><span class="label">03</span> 내 실력</h2>
        <div class="stats">
          ${[["QUESTION BANK", all.length, "#38e1ff"], ["SOLVED", `${seen.length}/${all.length}`, "#4da3ff"], ["ACCURACY", tries ? acc + "%" : "—", "#b48cff"], ["BEST MOCK", best == null ? "—" : best + "%", best != null && best >= EXAM.pass ? "#3dffa8" : "#ffb547"]]
            .map(([k, v, c]) => `<div class="stat hud reveal" style="--accent:${c}"><small>${k}</small><b>${v}</b></div>`).join("")}
        </div>
        <div class="saa-doms hud reveal">${dom}</div>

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

        <div class="saa-foot reveal">
          <p>※ 합격선 720점은 환산 점수라 정답률과 정확히 같지 않아요. 여기서는 정답률 ${EXAM.pass}%를 기준선으로 표시하고, 실전 대비로는 모의고사 80% 이상을 목표로 잡으세요.<br/>
          ※ 실제 시험 버전·출제 범위는 응시 전에 AWS 공식 시험 가이드에서 확인하세요.</p>
          <button class="btn" type="button" id="saa-reset">풀이 기록 초기화</button>
        </div>
      </section>`;

    $$("[data-start]").forEach((b) => (b.onclick = () => start(b.dataset.start)));
    $("#saa-reset").onclick = () => {
      if (!confirm("모든 풀이 기록, 오답노트, 진행 중인 시험을 지울까요?")) return;
      Object.values(K).forEach(ls.del); renderHome(); observeReveal();
    };
    observeReveal();
    scrollTo(0, 0);
  }

  /* ═════════ 문제 풀이 ═════════ */
  let timer;
  function renderRun() {
    const sess = ls.get(K.session);
    if (!sess) { location.hash = "#/saa"; return; }
    sess.ids = sess.ids.filter(byId); // 문제은행이 바뀌어도 깨지지 않게
    if (!sess.ids.length) { ls.del(K.session); location.hash = "#/saa"; return; }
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
            <a href="#/saa" class="saa-exit" title="나가기(진행 상황은 저장됩니다)">←</a>
            <div class="saa-runtitle"><b>${esc(sess.title)}</b><small>${sess.idx + 1} / ${sess.ids.length} · 응답 ${answered}</small></div>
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
            <p class="saa-stem">${rich(q.q)}</p>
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
                <p>${rich(q.e)}</p>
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
          if (!Object.keys(sess.checked).length) { location.hash = "#/saa"; ls.del(K.session); return; }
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
      if (!location.hash.startsWith("#/saa/run") || !ls.get(K.session)) { clearInterval(timer); return; }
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
    if (!r) { location.hash = "#/saa"; return; }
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
          <p class="saa-stem">${rich(q.q)}</p>
          <ul>${q.o.map((o, oi) => `<li class="${q.a.includes(oi) ? "right" : x.ans.includes(oi) ? "wrong" : ""}">${q.a.includes(oi) ? "✓" : x.ans.includes(oi) ? "✗" : "·"} ${rich(o)}</li>`).join("")}</ul>
          ${x.ans.length ? "" : `<p class="saa-noans">미응답</p>`}
          <p class="saa-e">${rich(q.e)}</p>
          ${noteLink(D.note, `📘 ${D.name} 정리 노트`)}
        </div>
      </details>`;
    };

    app.innerHTML = `
      <section class="saa">
        <a class="back" href="#/saa">← SAA LAB</a>
        <div class="saa-result hud reveal" style="--accent:${r.timed ? (pass ? "#3dffa8" : "#ff4d6a") : "#38e1ff"}">
          <div class="saa-ring">
            <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" class="bg"/><circle cx="60" cy="60" r="54" class="fg" stroke-dasharray="${(r.pct / 100) * C} ${C}"/></svg>
            <div><b>${r.pct}%</b><small>${r.correct}/${r.total}</small></div>
          </div>
          <div class="saa-result-text">
            <span class="label">${esc(r.title)} · ${fmtDay(r.date)}${r.used ? " · " + fmtTime(r.used) : ""}</span>
            <h1>${r.timed ? (pass ? "PASS 라인 통과" : "조금만 더!") : "연습 완료"}</h1>
            <p>${r.timed ? `기준선 ${EXAM.pass}% ${pass ? "이상입니다. 80%를 꾸준히 넘기면 실전도 안정권이에요." : "미만입니다. 틀린 도메인의 정리 노트를 먼저 보고 다시 풀어 보세요."}` : "틀린 문제는 오답노트에 자동으로 쌓였어요."}</p>
            <div class="saa-result-actions">
              ${wrongs.length ? `<button class="btn primary" type="button" id="saa-retry">틀린 ${wrongs.length}문제 다시 풀기</button>` : ""}
              <a class="btn" href="#/saa">대시보드</a>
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
    if (path === "/saa/run") renderRun();
    else if (path === "/saa/result") renderResult();
    else if (path.startsWith("/saa/go/")) start(path.slice(8), null, { direct: true }); // 예: #/saa/go/exam-r
    else renderHome();
  }

  return { render, DOMAINS };
})();
