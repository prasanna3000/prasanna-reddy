/* The Classroom: a static, content-driven study site.
   Routes (hash based, so it works on any static host incl. GitHub Pages):
     #/                                   Academics: the selected semester's courses
     #/electives                          the AI/ML elective planning board (electives/board.html)
     #/research                           research papers (selected semester)
     #/<sem>/<course>[/papers|mocks|visuals]  a course: Academics (chapters) or one of its tabs
     #/<sem>/<course>/<chapter>/<tab>[/n] a lesson: lesson | worked | lab | cards | quiz | sheet
   All content comes from content/catalog.json and the chapter JSON files it points to. */
(function () {
  'use strict';
  const { esc, md, fmt, store, shuffle } = CU;
  const app = document.getElementById('app');
  const crumbs = document.getElementById('crumbs');

  const CATALOG_URL = 'content/catalog.json';
  const PKEY = 'classroom.progress.v1';
  const TABS = [
    { id: 'lesson', label: 'Lesson', icon: '✎', has: (c) => c.lesson?.length },
    { id: 'worked', label: 'Worked problems', icon: '✓', has: (c) => c.worked?.length },
    { id: 'lab', label: 'Lab bench', icon: '⚗', has: (c) => c.labs?.length },
    { id: 'cards', label: 'Flashcards', icon: '❏', has: (c) => c.flashcards?.length },
    { id: 'quiz', label: 'Pop quiz', icon: '?', has: (c) => c.quiz?.length },
    { id: 'sheet', label: 'Cheat sheet', icon: '≡', has: (c) => c.formulas?.length }
  ];


  /* Formulas written on one line ("a = …,  b = …", "x ← …;   y ← …", or one per line) are shown
     one equation per row, lined up on the first ←, =, ⇒ or ⇔. Text drawn as a picture with
     spaces (matrices, diagrams) is left exactly as written. */
  function alignedFormula(text) {
    /* √x and √(…) get a bar over what is under the root (the math font's √ alone looks broken) */
    const raw = String(text ?? '').replace(/√\(((?:[^()]|\([^()]*\))*)\)/g, '{{sqrt: $1}}').replace(/√([^\s()+−\-·/,;=]+)/g, '{{sqrt: $1}}');
    if (/\n[ \t]/.test(raw) || /\n\s*\n/.test(raw)) return md(raw);
    const keep = [];
    const prot = raw.replace(/\{\{(?:[^{}]|\{\{[^{}]*\}\})*\}\}|\([^()]*\)|\[[^\]]*\]/g, (m) => { keep.push(m); return `\u0000${keep.length - 1}\u0000`; });
    const back = (t) => t.replace(/\u0000(\d+)\u0000/g, (m, i) => keep[+i]);
    const segs = prot.split(/\n|;\s+|,\s{2,}|\s{3,}/).map((x) => x.trim().replace(/[;,]$/, '')).filter(Boolean);
    const OPS = [' ← ', ' += ', ' = ', ' ⇒ ', ' ⇔ '];
    const rows = segs.map((sg) => {
      let at = -1, op = '';
      for (const o of OPS) { const k = sg.indexOf(o); if (k > 0 && (at < 0 || k < at)) { at = k; op = o; } }
      return at < 0 ? { all: back(sg) } : { l: back(sg.slice(0, at)), o: op.trim(), r: back(sg.slice(at + op.length)) };
    });
    if (rows.length < 2 || rows.filter((r) => r.o).length < 2) return md(raw);
    return `<div class="eq-grid fx-grid">${rows.map((r) => r.o
      ? `<span class="eq-l">${md(r.l)}</span><span class="eq-o">${esc(r.o)}</span><span class="eq-r">${md(r.r)}</span>`
      : `<span class="eq-all">${md(r.all)}</span>`).join('')}</div>`;
  }

  let catalog = null;
  const chapterCache = {};
  let progress = store.get(PKEY, {});

  /* ---------- progress ---------- */
  const P = {
    of(key) { return (progress[key] ||= { seen: [], worked: [], known: [], quizBest: null }); },
    save() { store.set(PKEY, progress); },
    mark(key, field, idx) { const p = P.of(key); if (!p[field].includes(idx)) { p[field].push(idx); P.save(); } },
    unmark(key, field, idx) { const p = P.of(key); p[field] = p[field].filter((i) => i !== idx); P.save(); },
    /* 0..1 completion of a chapter, averaged over the parts it has */
    score(key, ch) {
      const p = progress[key]; if (!p || !ch) return 0;
      const parts = [];
      if (ch.lesson?.length) parts.push(p.seen.length / ch.lesson.length);
      if (ch.worked?.length) parts.push(p.worked.length / ch.worked.length);
      if (ch.flashcards?.length) parts.push(p.known.length / ch.flashcards.length);
      if (ch.quiz?.length) parts.push(p.quizBest ? p.quizBest.score / p.quizBest.total : 0);
      return parts.length ? Math.min(1, parts.reduce((a, b) => a + b, 0) / parts.length) : 0;
    }
  };
  const stars = (s) => {
    const n = s >= 0.95 ? 3 : s >= 0.6 ? 2 : s >= 0.25 ? 1 : 0;
    return `<span class="stars" title="${Math.round(s * 100)}% done" aria-label="${n} of 3 stars">${'★'.repeat(n)}<span class="off">${'★'.repeat(3 - n)}</span></span>`;
  };

  /* ---------- data ---------- */
  /* Opened straight from disk (file://), browsers block fetch(), so read the pre-built
     content/content-bundle.js instead (made by build-content.py). On a real web host,
     fetch the live .json first and only fall back to the bundle. */
  async function getJSON(url) {
    const bundled = window.CLASSROOM_CONTENT && window.CLASSROOM_CONTENT[url];
    if (location.protocol === 'file:') {
      if (bundled) return bundled;
      throw new Error(`${url} is not in content/content-bundle.js. Run: python3 build-content.py`);
    }
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (bundled) return bundled;
      throw err;
    }
  }
  async function loadCatalog() {
    if (!catalog) {
      catalog = await getJSON(CATALOG_URL);
      if (catalog.school?.name) { document.getElementById('school-name').textContent = catalog.school.name; }
      if (catalog.school?.tagline) document.getElementById('school-tag').textContent = catalog.school.tagline;
    }
    return catalog;
  }
  const chapterLoads = {};
  async function loadChapter(meta) {
    if (!meta.file) return null;
    /* one request per file, shared by every caller while it is in flight */
    if (!chapterCache[meta.file]) {
      chapterLoads[meta.file] = chapterLoads[meta.file] || getJSON(meta.file).finally(() => { delete chapterLoads[meta.file]; });
      chapterCache[meta.file] = await chapterLoads[meta.file];
    }
    return chapterCache[meta.file];
  }
  function find(semId, courseId, chId) {
    const sem = catalog.semesters.find((s) => s.id === semId);
    const course = sem?.courses.find((c) => c.id === courseId);
    const ch = course?.chapters.find((c) => c.id === chId);
    return { sem, course, ch };
  }

  /* ---------- rendering helpers ---------- */
  function setCrumbs(items) {
    if (items.length < 2) { crumbs.innerHTML = ''; return; } /* the dashboard needs no trail */
    crumbs.innerHTML = items.map((it, i) => (i < items.length - 1 && it.href
      ? `<a href="${it.href}">${esc(it.label)}</a>` : `<span aria-current="page">${esc(it.label)}</span>`)).join('<span class="sep">›</span>');
  }
  function setTitle(t) { document.title = t ? `${t} · ${catalog?.school?.name || 'The Classroom'}` : (catalog?.school?.name || 'The Classroom'); }

  /* Content blocks -> HTML. Widgets become placeholders that are mounted after insertion. */
  function renderBlocks(blocks, widgets) {
    return (blocks || []).map((b) => {
      switch (b.type) {
        case 'p': return `<p>${md(b.text)}</p>`;
        case 'h': return `<h3 class="chalk-h">${md(b.text)}</h3>`;
        case 'list': return `<ul class="chalk-list">${b.items.map((i) => `<li>${md(i)}</li>`).join('')}</ul>`;
        case 'steps': return `<ol class="chalk-list">${b.items.map((i) => `<li>${md(i)}</li>`).join('')}</ol>`;
        /* aligned equations: groups of lines [lhs, op, rhs] lined up on the operator;
           [[num || den]] draws a stacked fraction, x_f a subscript */
        case 'eqs': {
          const m = md;
          return `<div class="eqs"><div class="eq-grid eq-all-grid">${b.groups.map((g, gi) => `${gi ? '<span class="eq-sep"></span>' : ''}${g.label ? `<div class="eq-label">${md(g.label)}${g.ref ? ` <span class="eq-ref">${md(g.ref)}</span>` : ''}</div>` : ''}${g.lines.map(([l, o, r]) => `<span class="eq-l">${m(l)}</span><span class="eq-o">${esc(o)}</span><span class="eq-r">${m(r)}</span>`).join('')}${g.note ? `<div class="eq-note">${m(g.note)}</div>` : ''}`).join('')}</div>${b.caption ? `<div class="formula-cap">${md(b.caption)}</div>` : ''}</div>`;
        }
        case 'formula': return `<div class="formula">${alignedFormula(b.text)}${b.caption ? `<div class="formula-cap">${md(b.caption)}</div>` : ''}</div>`;
        case 'note': return `<aside class="sticky ${b.color || ''}"><div class="sticky-label">${esc(b.label || 'Note')}</div>${md(b.text)}</aside>`;
        case 'trap': return `<aside class="trap"><div class="trap-label">${esc(b.label || 'Exam trap')}</div>${md(b.text)}</aside>`;
        case 'table': {
          /* wide or wordy tables stack into one card per row on phones (see .stack-sm in the CSS);
             keep: true keeps a data table as a table there, in smaller type (.keep-sm) */
          const cells = b.rows.flat(); const avg = cells.reduce((s, c) => s + String(c).length, 0) / Math.max(1, cells.length);
          const stack = b.head.length >= 4 || (b.head.length >= 3 && avg > 22);
          const lbl = (j) => esc(String(b.head[j] ?? '').replace(/[*=_`]/g, ''));
          return `<div class="table-wrap"><table class="chalk-table${b.keep ? ' keep-sm' : stack ? ' stack-sm' : ''}"><thead><tr>${b.head.map((h) => `<th>${md(h)}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((c, j) => `<td data-label="${lbl(j)}">${md(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        }
        case 'tree': {
          const node = (n) => `<li class="tn${n.kind ? ' ' + n.kind : ''}"><div class="tn-box"><span class="tn-label">${md(n.label)}</span>${n.count != null ? `<span class="tn-count">×${n.count}</span>` : ''}${n.note ? `<span class="tn-note">${md(n.note)}</span>` : ''}</div>${n.children && n.children.length ? `<ul>${n.children.map(node).join('')}</ul>` : ''}</li>`;
          return `<div class="tree-wrap"><ul class="tree">${node(b.root)}</ul>${b.caption ? `<div class="formula-cap">${md(b.caption)}</div>` : ''}</div>`;
        }
        /* { type: 'chart', chart: { type: 'bars' | 'split' | ..., series, rows }, caption } (same shapes as course.weightage charts) */
        case 'chart': return `<div class="wt-panel block-chart">${chartHTML(b.chart)}${b.caption ? `<p class="wt-note">${md(b.caption)}</p>` : ''}</div>`;
        case 'widget': { widgets.push(b); return `<div class="widget-slot" data-wi="${widgets.length - 1}"></div>`; }
        /* small tabs inside a board: { type: 'tabs', tabs: [{ label, blocks: [...] }] } */
        case 'tabs': return `<div class="btabs"><div class="nb-mtabs" role="tablist">${b.tabs.map((t, k) => `<button class="nb-mtab${k ? '' : ' on'}" role="tab" aria-selected="${!k}" data-btab="${k}" type="button">${md(t.label)}</button>`).join('')}</div>${b.tabs.map((t, k) => `<div class="btab-pane" data-k="${k}"${k ? ' hidden' : ''}>${renderBlocks(t.blocks, widgets)}</div>`).join('')}</div>`;
        default: return b.text ? `<p>${md(b.text)}</p>` : '';
      }
    }).join('');
  }
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-btab]'); if (!btn) return;
    const box = btn.closest('.btabs');
    box.querySelectorAll(':scope > .nb-mtabs [data-btab]').forEach((x) => { const on = x === btn; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); });
    box.querySelectorAll(':scope > .btab-pane').forEach((p) => { p.hidden = p.dataset.k !== btn.dataset.btab; });
  });
  function mountWidgets(root, widgets) {
    root.querySelectorAll('.widget-slot').forEach((slot) => {
      const w = widgets[+slot.dataset.wi];
      Widgets.mount(w.widget, slot, w.config);
    });
  }

  /* ---------- views ---------- */
  function viewError(err) {
    const local = location.protocol === 'file:';
    app.innerHTML = `<section class="board big-board"><div class="board-inner">
      <h2 class="chalk-title">Oops: nothing here</h2>
      <p>${esc(err.message || err)}</p>
      ${local ? `<p>This page reads its lessons from <code>content/content-bundle.js</code>. If you just added or edited content, rebuild the bundle in the classroom folder:</p>
      <div class="formula">python3 build-content.py</div><p>Then reload this page.</p>` : '<p>Check that the file path in <code>content/catalog.json</code> is right and the JSON is valid.</p>'}
      <p><a class="btn btn-chalk" href="#/">Back to the home page</a></p></div></section>`;
  }

  /* helpers shared by the dashboard and course pages */
  const courseColor = (c) => esc(c.color || '#C2551A');
  function courseStats(sem, c) {
    const ready = c.chapters.filter((ch) => ch.file && !ch.comingSoon);
    const scores = ready.map((ch) => P.score(`${sem.id}/${c.id}/${ch.id}`, chapterCache[ch.file]));
    const pct = ready.length ? scores.reduce((a, b) => a + b, 0) / ready.length : 0;
    return { ready: ready.length, total: c.chapters.length, pct, done: scores.filter((s) => s >= 0.95).length };
  }
  const ring = (pct, label) => `<span class="ring" style="--p:${Math.round(pct * 100)}" role="img" aria-label="${Math.round(pct * 100)}% ${esc(label || 'done')}"><span>${Math.round(pct * 100)}%</span></span>`;
  function status(s, ready) {
    if (!ready) return '<span class="chip chip-soon">Coming soon</span>';
    if (s >= 0.95) return '<span class="chip chip-done">✓ Completed</span>';
    if (s > 0) return '<span class="chip chip-going">In progress</span>';
    return '<span class="chip">Not started</span>';
  }

  /* end-sem weightage of one chapter (catalog chapter.weight = { marks, outOf, papers, pattern, note }) */
  function weightInfo(course) {
    const ws = course.chapters.map((c) => c.weight).filter((w) => w && w.outOf);
    const maxShare = Math.max(0, ...ws.map((w) => w.marks / w.outOf));
    const ranked = [...ws].sort((x, y) => y.marks / y.outOf - x.marks / x.outOf);
    return { maxShare, rank: (w) => ranked.indexOf(w) + 1 };
  }
  function weightLevel(w) {
    if (!w.outOf) return { cls: 'lvl-qp', tag: 'Sample QP' };
    const s = w.marks / w.outOf;
    if (s >= 0.15) return { cls: 'lvl-high', tag: '🔥 High weightage' };
    if (s >= 0.06) return { cls: 'lvl-mid', tag: 'Medium weightage' };
    if (s > 0) return { cls: 'lvl-low', tag: 'Low weightage' };
    return { cls: 'lvl-none', tag: 'Not asked yet' };
  }
  function weightHTML(w, info) {
    if (!w) return '';
    const lvl = weightLevel(w);
    if (!w.outOf) {
      return `<span class="ch-weight ${lvl.cls}"><span class="cw-top"><span class="cw-tag">${lvl.tag}</span></span>
        <span class="cw-main"><span class="cw-big">${esc(w.pattern.split(' ')[0])}</span><span class="cw-info"><b>marks in the sample QP</b><span>${esc(w.pattern.split(' ').slice(1).join(' '))}</span></span></span></span>`;
    }
    const share = w.marks / w.outOf;
    const rank = info.rank(w);
    return `<span class="ch-weight ${lvl.cls}" title="End-sem weightage">
      <span class="cw-top"><span class="cw-tag">${lvl.tag}</span>${w.marks > 0 && rank <= 3 ? `<span class="cw-rank">#${rank} most asked</span>` : ''}</span>
      <span class="cw-main"><span class="cw-big">${w.marks}<small>/${w.outOf}</small></span>
        <span class="cw-info"><b>${Math.round(share * 1000) / 10}% of end-sem marks</b>${(() => { const n = +(String(w.papers || '').match(/of\s*(\d+)/)?.[1] || 0); return n ? `<span class="cw-avg">≈ ${Math.round(w.marks / n * 10) / 10} of ${Math.round(w.outOf / n)} marks per paper</span>` : ''; })()}<span>asked in ${esc(w.papers)} papers${w.note ? ` · ${esc(w.note)}` : ''}</span></span></span>
      <span class="cw-meter"><span style="width:${info.maxShare ? Math.round(share / info.maxShare * 100) : 0}%"></span></span>
      ${w.pattern ? `<span class="cw-qp">Sample QP: ${esc(w.pattern.replace(/^(\S+)/, '$1 marks'))}</span>` : ''}
    </span>`;
  }

  /* optional chapter.phase: "pre", "post" or { kind: "mixed", text: "…" } — mid-sem syllabus chip */
  function phaseHTML(ph) {
    if (!ph) return '';
    const kind = typeof ph === 'string' ? ph : ph.kind;
    const label = { pre: 'Pre-mid', post: 'Post-mid', mixed: 'Pre + post-mid' }[kind] || '';
    const tip = typeof ph === 'object' && ph.text ? ph.text : (kind === 'pre' ? 'In the mid-sem syllabus' : 'After the mid-sem');
    return label ? `<span class="ch-phase ph-${esc(kind)}" title="${esc(tip)}">${label}</span>` : '';
  }

  /* chapter.readme = { summary, sections: [{ title, items | head + rows }] }: shown in click-to-open ⓘ tooltips.
     readmeHTML(r, only) renders it; `only` (a RegExp) keeps just the sections whose title matches. */
  function readmeHTML(r, only) {
    const secs = (r.sections || []).filter((s) => !only || only.test(s.title || ''));
    return `${!only && r.summary ? `<p class="ip-sum">${md(r.summary)}</p>` : ''}${secs.map((s) => `<div class="ip-sec">${s.title ? `<h4>${md(s.title)}</h4>` : ''}${s.rows ? `<div class="md-table-wrap"><table class="md-table"><thead><tr>${s.head.map((h) => `<th>${md(h)}</th>`).join('')}</tr></thead><tbody>${s.rows.map((row) => `<tr>${row.map((x) => `<td>${md(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}${s.items ? `<ul class="md-list">${s.items.map((i) => `<li>${md(i)}</li>`).join('')}</ul>` : ''}</div>`).join('')}`;
  }
  function infoHTML(html, label) {
    return `<span class="info-wrap"><button type="button" class="info-i" aria-expanded="false" aria-label="${esc(label)}" title="${esc(label)}">i</button><span class="info-pop" role="dialog" hidden>${html}</span></span>`;
  }
  /* one handler for every ⓘ: click toggles its tooltip; a click elsewhere or Escape closes it */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('.info-i');
    if (btn) { e.preventDefault(); e.stopPropagation(); }
    if (e.target.closest && e.target.closest('.info-pop') && !btn) return;
    document.querySelectorAll('.info-pop:not([hidden])').forEach((p) => { if (!btn || p !== btn.nextElementSibling) { p.hidden = true; p.previousElementSibling.setAttribute('aria-expanded', 'false'); } });
    if (btn) { const pop = btn.nextElementSibling; pop.hidden = !pop.hidden; btn.setAttribute('aria-expanded', String(!pop.hidden)); }
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.info-pop:not([hidden])').forEach((p) => { p.hidden = true; p.previousElementSibling.setAttribute('aria-expanded', 'false'); }); });

  /* optional chapter.needs =["ch09", "aiml-zc416/ch11", …]: chapters to study first (same course, or "courseId/chapterId").
     Cards show them as badges; the chapter page shows them as links. No needs → nothing is shown. */
  function needsHTML(ch, sem, course, asLinks) {
    if (!ch.needs || !ch.needs.length) return '';
    const items = ch.needs.map((ref) => {
      const [cid, chid] = ref.includes('/') ? ref.split('/') : [course.id, ref];
      const c = sem.courses.find((x) => x.id === cid);
      const t = c && c.chapters.find((x) => x.id === chid);
      if (!t) return '';
      const name = (t.label || `Ch ${t.number ?? ''}`).replace(/^Lecture /, 'L');
      const text = (cid !== course.id ? `${c.short || c.code} · ` : '') + name;
      const tip = `${c.short || c.title}: ${t.title}`;
      return asLinks && t.file && !t.comingSoon
        ? `<a class="need-chip" href="#/${sem.id}/${cid}/${chid}/lesson" title="${esc(tip)}">${esc(text)}</a>`
        : `<span class="need-chip" title="${esc(tip)}">${esc(text)}</span>`;
    }).join('');
    return items ? `<span class="ch-needs"><span class="needs-label">Needs</span>${items}</span>` : '';
  }

  /* optional course.target = { score, outOf, text, points: [..] }: the big "aim for" card on the course page */
  /* Optional course.mocks: [{ title, blurb, href }]: standalone timed-mock pages (opened in a new tab). */
  function mocksHTML(list) {
    if (!Array.isArray(list) || !list.length) return '';
    return `<div class="mock-row">${list.map((m) => `<a class="mock-card" href="${esc(m.href)}" target="_blank" rel="noopener">
      <span class="mock-icon" aria-hidden="true">⏱️</span>
      <span class="mock-text"><b>${esc(m.title)}</b><span>${md(m.blurb || '')}</span></span>
      <span class="mock-go">Open ↗</span></a>`).join('')}</div>`;
  }

  function targetHTML(t) {
    if (!t) return '';
    return `<section class="target-card" aria-label="Target score">
      <div class="tg-score"><span class="tg-label">🎯 My target</span><span class="tg-num">${esc(String(t.score))}<small>/${esc(String(t.outOf))}</small></span></div>
      <div class="tg-body">${t.text ? `<p class="tg-text">${md(t.text)}</p>` : ''}
        ${(t.points || []).length ? `<ul class="tg-points">${t.points.map((p) => `<li>${md(p)}</li>`).join('')}</ul>` : ''}</div>
    </section>`;
  }

  /* green blinking "Current" badge for the semester in progress (catalog: "current": true) */
  const liveBadge = () => '<span class="live-badge" title="Current semester"><span class="live-dot" aria-hidden="true"></span>Current</span>';


  /* ---------- home page (#/): the story so far, with a ball that does gradient descent ---------- */
  const LN_QUOTES = [
    'You are not stuck. You are at a saddle point with great potential.',
    'Learning rate too high? Breathe. Too low? Take a bigger step.',
    'Even transformers need attention. Take a break, then come back.',
    'Dropout is a regulariser. Dropping out is not.',
    'You don’t need to see the whole mountain. Only the next step downhill.',
    'Underfitting today? Add more data: try again tomorrow.',
    'Regularise your sleep, not your dreams.',
    'p < 0.05: the evidence suggests you are doing great.',
    'Every epoch counts, especially the boring ones.',
    'Vanishing gradient? Add a skip connection back to why you started.'
  ];
  /* catalog.updates: [{ at: ISO time, items: [{ icon, text, href }] }], newest first: "Last added awesomeness" */
  function viewLanding() {
    setCrumbs([{ label: 'Home' }]); setTitle('');
    const p = profile();
    const all = Object.values(progress);
    const sum = (f) => all.reduce((a, x) => a + (x[f]?.length || 0), 0);
    const sems = catalog.semesters;
    const done = sems.find((s) => !s.current && s.courses.length) || sems[0];
    const next = sems.find((s) => s.current) || sems[sems.length - 1];
    const ready = done.courses.reduce((a, c) => a + courseStats(done, c).ready, 0);
    const now = new Date(), hr = now.getHours();
    const hello = hr < 5 ? 'Still up? Iconic' : hr < 12 ? 'GM' : hr < 17 ? 'Hey bestie' : 'Evening grind mode';
    const today = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const last = store.get('classroom.last', null);
    const stats = [['📖', ready, 'chapters cooked'], ['✅', sum('worked'), 'problems ate'], ['🃏', sum('known'), 'cards locked in'], ['🏆', all.filter((x) => x.quizBest).length, 'quizzes slayed']];
    const ref = done.courses.find((c) => c.chapters.some((ch) => ch.id === 'ref-tables'));
    const apps = [
      ['📚', 'Academics', `${done.title}: every course, no skips`, `#/${done.id}`, 'lav'],
      ['🎓', 'AI/ML electives', 'NLP + Cyber Security era 🛡️', 'electives/board.html', 'peach'],
      ['🔬', 'Research papers', 'Big-brain reads, by topic', '#/research', 'mint'],
      ...(ref ? [['📐', 'Stats tables', 'z, t, χ², F: the cheat codes', `#/${done.id}/${ref.id}/ref-tables/lesson`, 'sky']] : []),
      ['⏳', next.title, next.courses.length ? `${next.courses.length} courses` : 'Loading… don’t early-stop', `#/${next.id}`, 'pink']
    ];
    const loss = 'M 20 40 C 150 40, 220 210, 320 200 C 400 192, 420 130, 480 140 C 560 150, 620 270, 760 268 C 860 266, 920 228, 980 214';
    const ups = (catalog.updates || []).slice().sort((x, y) => String(y.at).localeCompare(String(x.at)));
    const when = (iso) => { const d = new Date(iso); return isNaN(d) ? esc(iso) : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
    const feed = (u) => u.items.map((x) => `<li><span class="pt-feed-ic" aria-hidden="true">${esc(x.icon || '✨')}</span>${x.href ? `<a href="${esc(x.href)}">${md(x.text)}</a>` : `<span>${md(x.text)}</span>`}</li>`).join('');
    const epochs = [
      ['Random initialisation', 'Weights at random, a calendar with no free slots, and four courses walking in.'],
      ['The vanishing-gradient nights', 'Eigenvalues that wouldn’t cooperate, a p-value of 0.06, and coffee that needed its own coffee.'],
      ['Momentum', 'Small steps, many epochs. Yesterday’s effort refusing to stop.'],
      ['The why', 'To teach machines to spot harassment, deepfakes and online abuse, so the internet is safer for women.'],
      ['Next epoch, please', `Loading ${next.title}… please do not early-stop.`]
    ];
    app.innerHTML = `<div class="portal">
      <section class="pt-welcome">
        <div class="pt-welcome-text">
          <p class="pt-date"><span class="pt-sticker pt-s1">main character arc 🎬</span> ${esc(today)}</p>
          <h1>${hello}, ${esc(p.name)} <span class="pt-wave" aria-hidden="true">👋</span></h1>
          <p class="pt-tag">Every expert was once a very confused gradient. ${done.title}: <b>trained ✓</b>. ${esc(next.title)}: <b>loading</b>. No cap. 🧢</p>
          <div class="pt-stats">${stats.map(([i, n, l]) => `<span class="pt-stat"><span aria-hidden="true">${i}</span><b data-n="${n}">${n}</b> ${l}</span>`).join('')}</div>
        </div>
        <figure class="pt-curve">
          <svg viewBox="0 0 1000 300" role="img" aria-label="A smiling ball rolls down a loss curve to the lowest point marked A+">
            
            <path id="lnPath" d="${loss}" fill="none" stroke="#B9A8F5" stroke-width="7" stroke-linecap="round"/>
            <g class="ln-flag"><line x1="760" y1="268" x2="760" y2="196" stroke="#2A1A10" stroke-width="3"/><path d="M760 196 l44 12 l-44 12 z" fill="#8FD6B4"/><text x="772" y="214" class="ln-flag-t">A+</text></g>
            <g class="ln-ball" tabindex="0" role="button" aria-label="Give the ball some momentum">
              <animateMotion dur="11s" repeatCount="indefinite" calcMode="linear" keyTimes="0;0.25;0.33;0.4;0.48;0.56;0.78;1" keyPoints="0;0.36;0.32;0.36;0.33;0.46;0.79;0.79"><mpath href="#lnPath"/></animateMotion>
              <g transform="translate(0,-21)"><circle r="20" fill="#FFD98A" stroke="#E8A33D" stroke-width="2"/>
                <circle cx="-7" cy="-4" r="3.2" fill="#2A1A10"/><circle cx="7" cy="-4" r="3.2" fill="#2A1A10"/>
                <path d="M-7 6 q7 7 14 0" fill="none" stroke="#2A1A10" stroke-width="2.4" stroke-linecap="round"/></g>
            </g>
          </svg>
          <figcaption><span class="ln-bubble" id="ln-bubble" hidden>Wheee! Momentum ✨</span>Click the ball: it’s doing gradient descent, just like you.</figcaption>
        </figure>
      </section>

      <div class="pt-ticker" aria-hidden="true"><div class="pt-ticker-in">${Array(2).fill(['p < 0.05 or it didn’t happen', 'gradient descent is my cardio', 'lowkey cracked at Bayes', 'touch grass after this chapter', 'it’s giving eigenvector', 'overfitting? not in this house', 'backprop and chill', 'σ is my love language']).flat().map((x) => `<span>✦ ${x}</span>`).join('')}</div></div>
      ${last ? `<a class="pt-resume" href="${esc(last.href)}" style="--door:${esc(last.color || '#C2551A')}">
        <span class="pt-resume-ic" aria-hidden="true">▶</span>
        <span class="pt-resume-t"><small>pick up where you ghosted it 👻</small><b>${esc(last.title)}</b><span>${esc(last.course)}${last.tab ? ` · ${esc(last.tab)}` : ''}</span></span>
        <span class="pt-resume-go">Let’s go →</span></a>` : ''}

      <section class="pt-block" aria-label="Quick launch">
        <h2 class="pt-h">Quick launch <span class="pt-sticker pt-s2">speedrun it ⚡</span></h2>
        <div class="pt-apps">${apps.map(([i, t, d, h, c]) => `<a class="pt-app pt-${c}" href="${esc(h)}"${h.startsWith('#') ? '' : ' target="_blank" rel="noopener"'}><span class="pt-app-ic" aria-hidden="true">${i}</span><b>${esc(t)}</b><span>${esc(d)}</span></a>`).join('')}</div>
      </section>

      <div class="pt-grid">
        <aside class="pt-side">
          ${ups.length ? `<section class="pt-block pt-notice" aria-label="Last added awesomeness">
            <h2 class="pt-h">📌 Last added awesomeness <span class="pt-sticker pt-s3">fresh drops</span></h2>
            <p class="pt-when">Updated ${when(ups[0].at)}</p>
            ${(() => { const its = ups.flatMap((u) => u.items); return `<ul class="pt-feed">${feed({ items: its.slice(0, 5) })}</ul>${its.length > 5 ? `<details class="pt-older"><summary>Show ${its.length - 5} more</summary><ul class="pt-feed">${feed({ items: its.slice(5) })}</ul></details>` : ''}`; })()}
          </section>` : ''}
          <section class="pt-block pt-quote"><h2 class="pt-h">💬 Vibe check</h2><p id="ln-q">“${esc(LN_QUOTES[now.getDate() % LN_QUOTES.length])}”</p><button type="button" class="btn" id="ln-more">🎲 Reroll</button></section>
        </aside>
      </div>

      <section class="pt-block" aria-label="My journey">
        <h2 class="pt-h">The lore <span class="pt-sticker pt-s4">5 epochs, 0 skips 📜</span></h2>
        <ol class="pt-journey">${epochs.map(([t, d], i) => `<li class="${i === 4 ? 'now' : ''}"><span class="pt-ep">Epoch ${i + 1}</span><b>${esc(t)}</b><span>${esc(d)}</span>${i === 3 ? '<a href="electives/board.html" target="_blank" rel="noopener">See the elective board →</a>' : ''}</li>`).join('')}</ol>
      </section>
    </div>`;
    let q = now.getDate() % LN_QUOTES.length;
    app.querySelector('#ln-more').addEventListener('click', () => { q = (q + 1 + Math.floor(Math.random() * (LN_QUOTES.length - 1))) % LN_QUOTES.length; const el = app.querySelector('#ln-q'); el.classList.remove('pop'); void el.offsetWidth; el.textContent = `“${LN_QUOTES[q]}”`; el.classList.add('pop'); });
    const ball = app.querySelector('.ln-ball'), bub = app.querySelector('#ln-bubble');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { ball.querySelector('animateMotion')?.remove(); ball.setAttribute('transform', 'translate(760 268)'); }
    const boing = () => { ball.classList.remove('boing'); void ball.getBoundingClientRect(); ball.classList.add('boing'); bub.hidden = false; clearTimeout(boing.t); boing.t = setTimeout(() => { bub.hidden = true; }, 1600); };
    ball.addEventListener('click', boing);
    ball.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); boing(); } });
  }

  function viewHome(sem0) {
    const sem = sem0 || selectedSem();
    setCrumbs([{ label: 'Home', href: '#/' }, { label: `Academics · ${sem.title}` }]); setTitle(`${sem.title} · Academics`);
    /* totals across every chapter you have touched */
    const all = Object.values(progress);
    const sum = (f) => all.reduce((a, p) => a + (p[f]?.length || 0), 0);
    const courses = sem.courses.map((c) => ({ sem, c, st: courseStats(sem, c) }));
    const chaptersReady = courses.reduce((a, x) => a + x.st.ready, 0);
    const overall = chaptersReady ? courses.reduce((a, x) => a + x.st.pct * x.st.ready, 0) / chaptersReady : 0;
    const last0 = store.get('classroom.last', null);
    const last = last0 && String(last0.href || '').startsWith(`#/${sem.id}/`) ? last0 : null;
    const tiles = [
      ['📚', courses.length, 'Courses'],
      ['📖', chaptersReady, 'Chapters cooked'],
      ['✅', sum('worked'), 'Problems ate'],
      ['🃏', sum('known'), 'Cards locked in'],
      ['🏆', all.filter((p) => p.quizBest).length, 'Quizzes slayed']
    ];
    app.innerHTML = `
      <section class="dash-hero">
        <div class="dash-hero-text">
          <p class="eyebrow light">${esc(catalog.school?.name || 'The Classroom')}</p>
          <h1>${esc(catalog.school?.welcome || 'Welcome to class')}</h1>
          <p>${esc(catalog.school?.intro || 'Pick a course. Every chapter has a lesson, worked problems, a lab bench, flashcards, a pop quiz and a cheat sheet.')}</p>
        </div>
        <div class="dash-hero-side">
          ${mascotHTML()}
          ${ring(overall, 'of all ready chapters done')}
          <span class="dash-hero-cap">overall progress</span>
        </div>
      </section>
      ${last ? `<a class="continue-card" href="${esc(last.href)}" style="--door:${esc(last.color || '#C2551A')}">
        <span class="cc-icon" aria-hidden="true">▶</span>
        <span class="cc-text"><span class="cc-label">pick up where you ghosted it 👻</span>
          <span class="cc-title">${esc(last.title)}</span><span class="cc-sub">${esc(last.course)}${last.tab ? ` · ${esc(last.tab)}` : ''}</span></span>
        <span class="cc-go">Let’s go →</span></a>` : ''}
      ${weightageHTML(sem.schedule, `${sem.id}-schedule`)}
      <section class="stat-tiles">
        ${tiles.map(([i, n, l]) => `<div class="stat-tile"><span class="st-icon" aria-hidden="true">${i}</span><span class="st-num">${n}</span><span class="st-label">${l}</span></div>`).join('')}
      </section>
      ${[sem].map((sem) => `
        <section class="dash-section">
          <div class="section-head"><h2>${esc(sem.title)}</h2>${sem.current ? liveBadge() : ''}${sem.subtitle ? `<span class="muted">${esc(sem.subtitle)}</span>` : ''}</div>
          ${weightageHTML(sem.overlap, `${sem.id}-overlap`)}
          ${sem.courses.length ? '' : emptyHTML(sem, 'courses')}
          <div class="course-grid">
            ${sem.courses.map((c) => {
              const st = courseStats(sem, c);
              return `<a class="course-card" href="#/${sem.id}/${c.id}" style="--door:${courseColor(c)}">
                <span class="cc-band"><span class="cc-code">${esc(c.code || '')}</span><span class="cc-room">${esc(c.room || '')}</span></span>
                <span class="cc-body">
                  <span class="cc-name">${esc(c.title)}</span>
                  ${c.teacher ? `<span class="cc-teacher">${esc(c.teacher)}</span>` : ''}
                  <span class="cc-meta"><span>${st.ready} of ${st.total} chapters ready</span><span>${Math.round(st.pct * 100)}%</span></span>
                  <span class="bar"><span style="width:${Math.round(st.pct * 100)}%"></span></span>
                  <span class="cc-open">Let’s go →</span>
                </span>
              </a>`;
            }).join('')}
          </div>
        </section>`).join('')}`;
    wireEmpty();
    /* optional catalog.school.schedule and sem.overlap (same shape as course.weightage) */
    app.querySelectorAll('details.weightage').forEach((d) => d.addEventListener('toggle', (ev) => {
      const all = store.get('classroom.wtOpen', {}) || {};
      all[ev.target.dataset.course] = ev.target.open;
      store.set('classroom.wtOpen', all);
    }));
    // warm the cache so the progress bars fill in
    warm(sem.courses.flatMap((c) => c.chapters), () => { if (location.hash === `#/${sem.id}`) viewHome(sem); });
  }

  /* Optional table.chart draws the table as a chart; the table itself then folds into "Show the numbers".
       { type: 'bars', series: [{ name, color }], max, rows: [{ label, values: [..], note }] }  grouped horizontal bars
       { type: 'split', series: [{ name, color }, { name, color }], rows: [{ label, values: [a, b] }] }  100% split bars */
  function chartHTML(c) {
    const fmt = (v) => (Math.round(v * 10) / 10).toString();
    /* { type: 'lists', groups: [{ name, color, items: [..] }] }: side-by-side cards of short lists */
    if (c.type === 'lists') {
      return `<div class="wc-lists">${c.groups.map((g) => `<div class="wc-list" style="--t:${esc(g.color)}"><h4>${md(g.name)} <span>${g.items.length}</span></h4><ul>${g.items.map((x) => `<li>${md(x)}</li>`).join('')}</ul></div>`).join('')}</div>`;
    }
    /* { type: 'coverage', series: [{ name, color }], groups: [{ name, rows: [{ label, has: [0|1, ..] }] }] }: who covers what */
    if (c.type === 'coverage') {
      const n = c.series.length;
      const only = (h) => (h.filter(Boolean).length === 1 ? c.series[h.findIndex(Boolean)] : null);
      return `<div class="wc-cov" style="--n:${n}"><div class="wc-cov-head"><span></span>${c.series.map((s) => `<span><i style="background:${esc(s.color)}"></i>${md(s.name)}</span>`).join('')}</div>
        ${c.groups.map((g) => `<div class="wc-cov-group">${md(g.name)}</div>${g.rows.map((r) => { const o = only(r.has); return `<div class="wc-cov-row${o ? ' is-only' : ''}"><span class="wc-cov-label">${md(r.label)}${o ? ` <em style="--t:${esc(o.color)}">only ${md(o.name)}</em>` : ''}</span>${r.has.map((h, k) => `<span class="wc-dot${h ? ' on' : ''}" style="--t:${esc(c.series[k].color)}" title="${esc(`${r.label} · ${c.series[k].name}: ${h ? 'yes' : 'no'}`)}"></span>`).join('')}</div>`; }).join('')}`).join('')}</div>`;
    }
    const legend = c.series.length > 1 ? `<div class="wc-legend">${c.series.map((s) => `<span><i style="background:${esc(s.color)}"></i>${md(s.name)}</span>`).join('')}</div>` : '';
    if (c.type === 'split') {
      return `<div class="wc wc-split">${legend}${c.rows.map((r) => {
        const tot = r.values.reduce((a, b) => a + b, 0) || 1;
        return `<div class="wc-row"><div class="wc-label">${md(r.label)}</div><div class="wc-track">${r.values.map((v, k) => {
          const pct = Math.round(v / tot * 1000) / 10;
          return `<span class="wc-seg" style="width:${pct}%;background:${esc(c.series[k].color)}" title="${esc(`${r.label.replace(/\*/g, '')} · ${c.series[k].name}: ${fmt(v)} marks (${pct}%)`)}">${pct >= 12 ? `${fmt(v)} · ${Math.round(pct)}%` : ''}</span>`;
        }).join('')}</div></div>`;
      }).join('')}</div>`;
    }
    const max = c.max || Math.max(...c.rows.flatMap((r) => r.values));
    return `<div class="wc wc-bars">${legend}${c.rows.map((r) => `<div class="wc-row"><div class="wc-label">${md(r.label)}${r.note ? `<small>${md(r.note)}</small>` : ''}</div><div class="wc-set">${r.values.map((v, k) => `
      <div class="wc-bar" title="${esc(`${r.label.replace(/\*/g, '')} · ${c.series[k].name}: ${fmt(v)}${c.unit ? ' ' + c.unit : ''}`)}"><span class="wc-fill" style="width:${max ? Math.max(v > 0 ? 1.5 : 0, v / max * 100) : 0}%;background:${esc(c.series[k].color)}"></span><span class="wc-val">${fmt(v)}</span></div>`).join('')}</div></div>`).join('')}</div>`;
  }

  /* optional course.weightage = { title, intro, tables: [{ title, head, rows, note, chart }], footnote } */
  function weightageHTML(w, courseId) {
    if (!w || !Array.isArray(w.tables)) return '';
    const grid = (t) => `<div class="md-table-wrap"><table class="md-table wt-table"><thead><tr>${t.head.map((h, k) => `<th${k < (t.leftCols || 1) ? ' class="wt-left"' : ''}>${md(h)}</th>`).join('')}</tr></thead>
      <tbody>${t.rows.map((r) => `<tr>${r.map((c, k) => `<td${k < (t.leftCols || 1) ? ' class="wt-left"' : ''}>${md(String(c))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    const table = (t) => `<div class="wt-block${t.chart ? ' wt-panel' : ''}">
      ${t.title ? `<h3 class="wt-sub">${md(t.title)}</h3>` : ''}
      ${t.chart ? `${chartHTML(t.chart)}${t.chart.caption ? `<p class="wt-note">${md(t.chart.caption)}</p>` : ''}<details class="wt-more"><summary>Show the numbers</summary>${grid(t)}${t.note ? `<p class="wt-note">${md(t.note)}</p>` : ''}</details>`
        : t.collapsed ? `<details class="wt-more"><summary>${md(t.collapsed === true ? 'Show the table' : t.collapsed)}</summary>${grid(t)}${t.note ? `<p class="wt-note">${md(t.note)}</p>` : ''}</details>`
        : `${grid(t)}${t.note ? `<p class="wt-note">${md(t.note)}</p>` : ''}`}</div>`;
    /* collapsible and minimised by default; opening it is remembered per course */
    /* minimised unless the course sets weightage.open, or you opened/closed it before */
    const opened = (store.get('classroom.wtOpen', {}) || {})[courseId] ?? !!w.open;
    return `<details class="weightage" data-course="${esc(courseId)}"${opened ? ' open' : ''}>
      <summary><h2 class="wt-title">${esc(w.title || 'Where the marks are')}</h2><span class="wt-toggle btn small-btn" aria-hidden="true"></span></summary>
      ${w.intro ? `<p class="wt-intro">${md(w.intro)}</p>` : ''}
      ${Array.isArray(w.tiles) ? `<div class="wt-tiles">${w.tiles.map((x) => `<div class="wt-tile"${x.color ? ` style="--t:${esc(x.color)}"` : ''}><b>${md(x.big)}</b><span>${md(x.label)}</span></div>`).join('')}</div>` : ''}
      ${w.tables.filter((t) => !t.more).map(table).join('')}
      ${w.tables.some((t) => t.more) ? `<details class="wt-moregroup"><summary>${md(w.moreLabel || 'More detail')}</summary>${w.tables.filter((t) => t.more).map(table).join('')}</details>` : ''}
      ${w.footnote ? `<p class="wt-note">${md(w.footnote)}</p>` : ''}</details>`;
  }

  /* Optional course.topics: [{ name, chapters: [ids], papers, note }]. Lecture cards stay one per
     lecture, but sit under a topic header with the combined weightage and all lecture numbers. */
  function viewCourse(sem, course) {
    const topics = course.topics || [];
    const byId = Object.fromEntries(course.chapters.map((c) => [c.id, c]));
    topicOf = (ch) => topics.find((t) => t.chapters.includes(ch.id));
    topicLectures = (t) => 'L' + t.chapters.map((id) => byId[id]?.number).filter((n) => n != null).join(' · L');
    topicSplit = (g) => {
      if (g.name !== 'Chapters' || !topics.length) return [{ items: g.items }];
      const out = topics.map((t) => {
        const items = t.chapters.map((id) => g.items.find((x) => x.ch.id === id)).filter(Boolean);
        const marks = items.reduce((a, x) => a + (x.ch.weight?.marks || 0), 0);
        const outOf = items.find((x) => x.ch.weight?.outOf)?.ch.weight.outOf || 0;
        return { topic: t, items, marks, outOf };
      }).filter((t) => t.items.length).sort((a, b) => b.marks - a.marks);
      const rest = g.items.filter((x) => !topicOf(x.ch));
      if (rest.length) out.push({ topic: { name: 'Other lectures', chapters: [] }, items: rest, marks: 0, outOf: 0, other: true });
      return out;
    };
    topicHeadHTML = (t) => {
      const n = +(String(t.topic.papers || '').match(/of\s*(\d+)/)?.[1] || 0);
      const per = n && t.outOf ? Math.round(t.marks / n * 10) / 10 : null;
      return `<div class="topic-head"><h3><span class="th-name">${esc(t.topic.name)}</span><span class="th-lec">${t.other ? '' : esc(topicLectures(t.topic).replace(/^L/, 'Lectures ').replace(/ · L/g, ' · '))}</span></h3>
        ${t.outOf ? `<p class="th-weight"><b>${t.marks} / ${t.outOf}</b> marks in the last ${n || 3} papers${per != null ? ` · <b>≈ ${per} of ${Math.round(t.outOf / n)}</b> per paper` : ''}${t.topic.papers ? ` · asked in ${esc(t.topic.papers)} papers` : ''}</p>` : ''}
        ${t.topic.note ? `<p class="th-note">${md(t.topic.note)}</p>` : ''}</div>`;
    };
    return viewCourseInner(sem, course);
  }
  let topicOf = () => null, topicLectures = () => '', topicSplit = (g) => [{ items: g.items }], topicHeadHTML = () => '';

  /* Optional course.layout = "plan": chapters become full-width study rows in catalog order, with
     chapter.asked (what past papers asked) and chapter.sourabh (which of sir's problems and pages). */
  function planHTML(g, sem, course, winfo) {
    const row = ({ ch }, k) => {
      const ready = ch.file && !ch.comingSoon;
      const s = ready ? P.score(`${sem.id}/${course.id}/${ch.id}`, chapterCache[ch.file]) : 0;
      const href = `#/${sem.id}/${course.id}/${ch.id}/lesson`;
      const col = (title, items, cls) => ((items || []).length ? `<div class="pr-col ${cls}"><h4>${title}</h4><ul>${items.map((x) => `<li>${md(x)}</li>`).join('')}</ul></div>` : '');
      return `<article class="plan-row${k < 5 ? ' pr-top' : ''}">
        <header class="pr-head"><span class="pr-rank">${k + 1}</span>
          <div class="pr-name"><span class="ch-label-row"><span class="ch-label">${esc(ch.label || '')}</span>${phaseHTML(ch.phase)}</span>
            <h3>${ready ? `<a href="${href}">${esc(ch.title)}</a>` : esc(ch.title)}</h3></div>
          ${ready ? `<a class="btn btn-chalk pr-open" href="${href}">${s > 0 ? 'Continue' : 'Start'} →</a>` : status(0, false)}</header>
        <div class="pr-body">
          <div class="pr-side">${weightHTML(ch.weight, winfo)}${needsHTML(ch, sem, course, true)}
            ${ready ? `<span class="ch-foot"><span class="bar"><span style="width:${Math.round(s * 100)}%"></span></span>${stars(s)}</span>` : ''}</div>
          ${col('Asked in past papers', ch.asked, 'pr-asked')}${col('Sourabh sir\'s material', ch.sourabh, 'pr-sir')}
        </div></article>`;
    };
    return `<div class="plan-list">${g.items.map((x, k) => `${k === 0 ? '<h3 class="plan-sub">Top five: study these first</h3>' : k === 5 ? '<h3 class="plan-sub">Then, if time is left</h3>' : ''}${row(x, k)}`).join('')}</div>`;
  }

  /* ---------- character: Gradi the mascot (the gradient-descent ball), confetti, sticker toasts ---------- */
  const GRADI_QUIPS = [
    'Lowkey proud of you rn ✨', 'One more step downhill 📉', 'Hydrate. Then derivate 💧', 'Main character study session 🎬',
    'We don’t skip steps in this house 🙅', 'Your loss is literally going down 📈', 'Stats? Easy. Vibes? Immaculate 💅',
    'Bestie, the exam fears YOU 😤', 'p-hacking is not self-care 🚫', 'Touch grass after this chapter 🌱',
    'Eigen-cute, eigen-smart 💜', 'Backprop and chill 🧊', 'Slay the formula, not the formatting 💯', 'No cap, you got this 🧢'
  ];
  const quip = () => GRADI_QUIPS[Math.floor(Math.random() * GRADI_QUIPS.length)];
  const gradiSVG = (size = 46) => `<svg viewBox="-24 -24 48 48" width="${size}" height="${size}" aria-hidden="true"><circle r="21" fill="#FFF0C9" stroke="#2A1A10" stroke-width="2.5"/><circle cx="-7" cy="-4" r="3.4" fill="#2A1A10"/><circle cx="7" cy="-4" r="3.4" fill="#2A1A10"/><circle cx="-5.8" cy="-5.2" r="1.1" fill="#fff"/><circle cx="8.2" cy="-5.2" r="1.1" fill="#fff"/><path d="M-7 6 q7 7 14 0" fill="none" stroke="#2A1A10" stroke-width="2.5" stroke-linecap="round"/><circle cx="-13" cy="4" r="3" fill="#FFD3A8"/><circle cx="13" cy="4" r="3" fill="#FFD3A8"/></svg>`;
  const mascotHTML = (say) => `<button type="button" class="gradi" title="Gradi says hi. Click for another one."><span class="gradi-bub">${esc(say || quip())}</span>${gradiSVG()}</button>`;
  document.addEventListener('click', (e) => {
    const g = e.target.closest?.('.gradi'); if (!g) return;
    g.querySelector('.gradi-bub').textContent = quip();
    g.classList.remove('hop'); void g.offsetWidth; g.classList.add('hop');
  });
  function confetti(n = 46) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const box = document.createElement('div'); box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
    const cols = ['#FFF0C9', '#FFD3A8', '#2A1A10', '#ffffff', '#F5B560', '#F5B560'];
    box.innerHTML = Array.from({ length: n }, (_, i) => `<i style="left:${Math.random() * 100}%;background:${cols[i % cols.length]};animation-delay:${Math.random() * .25}s;animation-duration:${1.1 + Math.random() * .9}s;--r:${Math.random() * 720 - 360}deg;--x:${Math.random() * 160 - 80}px;${i % 3 ? '' : 'border-radius:50%;'}"></i>`).join('');
    document.body.appendChild(box); setTimeout(() => box.remove(), 2400);
  }
  function toast(msg) {
    const el = document.createElement('div'); el.className = 'gz-toast'; el.setAttribute('role', 'status');
    el.innerHTML = `${gradiSVG(30)}<span>${esc(msg)}</span>`;
    document.body.appendChild(el); setTimeout(() => el.classList.add('out'), 2200); setTimeout(() => el.remove(), 2700);
  }

  /* chapter subtitle: source on line 1 (Module 9 · T1 Chapter 11), topics on line 2 */
  function subtitleHTML(s) {
    const parts = String(s).split(' · ');
    const i = parts.findIndex((x, k) => k > 0 && x.includes(',') && !/slides|Pages|\.pdf|Webinar/i.test(x));
    if (i < 1) return md(s);
    return `<span class="rs-src">${md(parts.slice(0, i).join(' · '))}</span><span class="rs-topics">${md(parts.slice(i).join(' · '))}</span>`;
  }

  function courseBannerHTML(sem, course) {
    const st = courseStats(sem, course);
    return `
      <section class="course-banner" style="--door:${courseColor(course)}">
        <div class="cb-text">
          <p class="eyebrow light">${esc([course.code, course.room, sem.title].filter(Boolean).join(' · '))}</p>
          <h1 class="room-title">${esc(course.title)}</h1>
          ${course.teacher ? `<p class="cb-teacher">Faculty: ${esc(course.teacher)}</p>` : ''}
          ${course.exam ? `<p class="cb-exam">${md(course.exam)}</p>` : ''}
        </div>
        <div class="cb-stats">
          ${mascotHTML()}
          ${ring(st.pct, 'of this course done')}
          <div class="cb-nums"><span><b>${st.ready}</b> / ${st.total} chapters ready</span><span><b>${st.done}</b> completed</span></div>
        </div>
      </section>`;
  }
  /* every course has four tabs: Academics, Previous papers, Mock tests, Visualisations */
  const COURSE_TABS = [
    { id: '', label: 'Academics', icon: '📚' },
    { id: 'papers', label: 'Previous papers', icon: '📝' },
    { id: 'mocks', label: 'Mock tests', icon: '⏱️' },
    { id: 'visuals', label: 'Visualisations', icon: '📊' }
  ];
  const COURSE_TAB_IDS = COURSE_TABS.map((t) => t.id).filter(Boolean);
  const coursePapers = (c) => c.chapters.filter((ch) => isPaperGroup(ch.group));
  const coursePractice = (c) => c.chapters.filter((ch) => isPracticeGroup(ch.group));
  function courseTabsHTML(sem, course, active) {
    const n = { papers: coursePapers(course).length, mocks: (course.mocks || []).length + coursePractice(course).length };
    return `<nav class="course-tabs" aria-label="${esc(course.title)} sections">${COURSE_TABS.map((t) => `<a class="course-tab${t.id === active ? ' on' : ''}" href="#/${sem.id}/${course.id}${t.id ? '/' + t.id : ''}"${t.id === active ? ' aria-current="page"' : ''}><span aria-hidden="true">${t.icon}</span><span>${esc(t.label)}</span>${n[t.id] ? `<span class="ct-n">${n[t.id]}</span>` : ''}</a>`).join('')}</nav>`;
  }
  function courseTabCrumbs(sem, course, tab) {
    const t = COURSE_TABS.find((x) => x.id === tab);
    setCrumbs([{ label: 'Academics', href: `#/${sem.id}` }, { label: course.title, href: `#/${sem.id}/${course.id}` }, { label: t.label }]);
    setTitle(`${t.label} · ${course.title}`);
  }

  function viewCourseInner(sem, course) {
    setCrumbs([{ label: 'Academics', href: `#/${sem.id}` }, { label: course.title }]); setTitle(course.title);
    /* chapters can set "group" (e.g. "Exam hall"); groups appear in order of first use.
       Past papers live in the Previous papers tab, practice papers in Mock tests. */
    const groups = [];
    course.chapters.forEach((ch, i) => {
      if (isPaperGroup(ch.group) || isPracticeGroup(ch.group)) return;
      const name = ch.group || 'Chapters';
      let g = groups.find((x) => x.name === name);
      if (!g) { g = { name, intro: (course.groupIntros || {})[name], items: [] }; groups.push(g); }
      g.items.push({ ch, i });
    });
    const winfo = weightInfo(course);
    app.innerHTML = `${courseBannerHTML(sem, course)}${courseTabsHTML(sem, course, '')}
      ${targetHTML(course.target)}
      ${weightageHTML(course.weightage, course.id)}
      ${course.description ? `<div class="info-card">${md(course.description)}</div>` : ''}
      ${groups.map((g) => `
      <section class="dash-section">
        <div class="section-head"><h2 class="cork-title">${esc(g.name === 'Chapters' ? 'Chapters' : g.name)}</h2>
          <span class="muted">${g.items.length} ${g.name === 'Chapters' ? (g.items.length === 1 ? 'chapter' : 'chapters') : /exam hall|try it|practice/i.test(g.name) ? (g.items.length === 1 ? 'paper' : 'papers') : (g.items.length === 1 ? 'page' : 'pages')}</span></div>
        ${g.intro ? `<p class="section-intro">${md(g.intro)}</p>` : ''}
        ${course.layout === 'plan' && g.name === 'Chapters' ? planHTML(g, sem, course, winfo) : topicSplit(g).map((t) => `${t.topic ? topicHeadHTML(t, winfo) : ''}
        <div class="chapter-grid">
          ${t.items.map(({ ch, i }) => {
            const ready = ch.file && !ch.comingSoon;
            const s = ready ? P.score(`${sem.id}/${course.id}/${ch.id}`, chapterCache[ch.file]) : 0;
            const inner = `
              <span class="ch-top"><span class="ch-num">${esc(ch.group ? '✎' : (ch.number ?? i + 1))}</span>${status(s, ready)}</span>
              ${weightHTML(ch.weight, winfo)}
              ${ch.label || ch.phase ? `<span class="ch-label-row">${ch.label ? `<span class="ch-label">${esc(ch.label)}</span>` : ''}${phaseHTML(ch.phase)}</span>` : ''}
              ${(() => { const t = topicOf(ch); return t ? `<span class="ch-topic" title="Grouped topic: combined weightage is on the topic header">${esc(t.name)} · ${esc(topicLectures(t))}</span>` : ''; })()}
              <span class="ch-title">${esc(ch.title)}</span>
              ${ch.blurb ? `<span class="ch-blurb">${esc(ch.blurb)}</span>` : ''}
              ${needsHTML(ch, sem, course, false)}
              ${ready ? `<span class="ch-foot"><span class="bar"><span style="width:${Math.round(s * 100)}%"></span></span>${stars(s)}</span>` : ''}`;
            return ready
              ? `<a class="chapter-card" style="--door:${courseColor(course)}" href="#/${sem.id}/${course.id}/${ch.id}/lesson">${inner}</a>`
              : `<div class="chapter-card soon">${inner}</div>`;
          }).join('')}
        </div>`).join('')}
      </section>`).join('')}`;
    app.querySelector('details.weightage')?.addEventListener('toggle', (ev) => {
      const all = store.get('classroom.wtOpen', {}) || {};
      all[ev.target.dataset.course] = ev.target.open;
      store.set('classroom.wtOpen', all);
    });
    warm(course.chapters, () => {
      const parts = location.hash.replace(/^#\/?/, '').split('/');
      if (parts.length === 2 && parts[1] === course.id) viewCourse(sem, course);
    });
  }

  /* Average marks per paper: weight.marks spread over the papers counted ("3 of 3" ⇒ 3). */
  function perPaperHTML(w) {
    const n = +(String(w.papers || '').match(/of\s*(\d+)/)?.[1] || 0);
    if (!n || !w.outOf) return '';
    const avg = Math.round(w.marks / n * 10) / 10;
    return ` <span class="eyebrow-weight per-paper" title="${w.marks} marks over the last ${n} papers ÷ ${n}">≈ ${avg} of ${Math.round(w.outOf / n)} marks per paper</span>`;
  }

  async function viewChapter(sem, course, meta, tab, sub) {
    const ch = await loadChapter(meta);
    const key = `${sem.id}/${course.id}/${meta.id}`;
    const base = `#/${sem.id}/${course.id}/${meta.id}`;
    const tabs = TABS.filter((t) => t.has(ch));
    const fam = (ch.families || []).map((f) => ({ id: 'f-' + f.id, label: f.label, icon: f.icon || '◆' }));
    if (fam.length) tabs.splice(Math.max(1, tabs.findIndex((t) => t.id === 'lesson') + 1), 0, ...fam);
    if (!tabs.find((t) => t.id === tab)) tab = tabs[0]?.id;
    setCrumbs([{ label: 'Academics', href: `#/${sem.id}` }, { label: course.title, href: `#/${sem.id}/${course.id}` }, { label: meta.label ? meta.title : `Ch ${meta.number ?? ''} · ${ch.title || meta.title}` }]);
    setTitle(ch.title || meta.title);
    store.set('classroom.last', { href: `${base}/${tab}`, title: ch.title || meta.title, course: course.title, color: course.color, tab: tabs.find((t) => t.id === tab)?.label });

    app.innerHTML = `
      <section class="lesson-head">
        <div>
          <p class="eyebrow"><a href="#/${sem.id}/${course.id}" style="--door:${courseColor(course)}" class="eyebrow-course">${esc(course.code || course.title)}</a> · ${esc(meta.label || `Chapter ${meta.number ?? ''}`)} ${phaseHTML(meta.phase)}${meta.weight?.outOf ? ` <span class="eyebrow-weight ${weightLevel(meta.weight).cls}">End-sem: ${meta.weight.marks}/${meta.weight.outOf} marks · ${Math.round(meta.weight.marks / meta.weight.outOf * 1000) / 10}%</span>${perPaperHTML(meta.weight)}` : ''}</p>
          <h1 class="room-title">${esc(ch.title || meta.title)}</h1>
          ${ch.subtitle ? `<div class="room-sub">${subtitleHTML(ch.subtitle)}${ch.readme ? ' ' + infoHTML(readmeHTML(ch.readme), 'How to read this chapter: pages, symbols, sources') : ''}</div>` : ''}
          ${needsHTML(meta, sem, course, true)}
        </div>
        <div class="lh-side">${mascotHTML()}<div class="report-card" title="Your progress on this chapter">${reportCard(P.score(key, ch))}</div></div>
      </section>
      <nav class="desk-tabs" role="tablist">
        ${tabs.map((t) => `<a role="tab" class="desk-tab ${t.cls || ''} ${t.id === tab ? 'on' : ''}" aria-selected="${t.id === tab}" href="${base}/${t.id}"><span class="ti">${t.icon}</span>${t.label}</a>`).join('')}
      </nav>
      <section id="tab-body" class="tab-body"></section>`;
    const body = document.getElementById('tab-body');
    const ctx = { ch, key, base, body, sub, course, meta };
    if (tab.startsWith('f-')) return tabFamily(ctx, ch.families.find((f) => 'f-' + f.id === tab));
    ({ lesson: tabLesson, worked: tabWorked, lab: tabLab, cards: tabCards, quiz: tabQuiz, sheet: tabSheet })[tab](ctx);
  }

  const reportCard = (s) => `${ring(s, 'of this chapter done')}<span class="rc-text"><span class="rc-label">Your progress</span>${stars(s)}</span>`;
  function refreshReportCard(ctx) {
    const rc = document.querySelector('.report-card');
    if (!rc) return;
    const s = P.score(ctx.key, ctx.ch);
    rc.innerHTML = reportCard(s);
  }

  /* --- Chalkboard lesson --- */
  function tabLesson(ctx) {
    const { ch, key, base, body } = ctx;
    const n = ch.lesson.length;
    let i = Math.min(Math.max(0, parseInt(ctx.sub, 10) || 0), n - 1);
    const seen = P.of(key).seen;
    const widgets = [];
    const sec = ch.lesson[i];
    body.innerHTML = `
      <div class="lesson-layout">
        <details class="clipboard" ${window.innerWidth > 860 ? 'open' : ''}>
          <div class="clip"></div>
          <summary><h3>Lesson plan <small class="muted">(${seen.length}/${n} seen)</small></h3></summary>
          <ol>${ch.lesson.map((s, j) => `<li class="${j === i ? 'on' : ''} ${seen.includes(j) ? 'done' : ''}"><a href="${base}/lesson/${j}">${esc(s.title)}</a></li>`).join('')}</ol>
        </details>
        <article class="board big-board">
          <div class="board-inner">
            <div class="board-count">Part ${i + 1} / ${n}</div>
            <h2 class="chalk-title">${md(sec.title)}</h2>
            ${sec.lead ? `<p class="chalk-sub">${md(sec.lead)}</p>` : ''}
            <div class="board-content">${renderBlocks(sec.blocks, widgets)}</div>
            ${partCheckHTML(ch, sec, base, P.of(key).known)}
          </div>
          <div class="board-ledge">
            ${i > 0 ? `<a class="btn" href="${base}/lesson/${i - 1}">← Previous</a>` : '<span></span>'}
            ${i < n - 1 ? `<a class="btn btn-chalk" href="${base}/lesson/${i + 1}">Next →</a>`
              : `<a class="btn btn-chalk" href="${base}/${ch.worked?.length ? 'worked' : ch.quiz?.length ? 'quiz' : 'lesson'}">Lesson done: practise →</a>`}
          </div>
        </article>
      </div>`;
    mountWidgets(body, widgets);
    wirePartCheck(ctx, body.querySelector('.part-check'));
    P.mark(key, 'seen', i); refreshReportCard(ctx);
    document.querySelector('.clipboard li.on')?.classList.add('done');
    ctx.keys = (e) => {
      if (e.key === 'ArrowRight' && i < n - 1) location.hash = `${base}/lesson/${i + 1}`;
      if (e.key === 'ArrowLeft' && i > 0) location.hash = `${base}/lesson/${i - 1}`;
    };
    keyHandler = ctx.keys;
  }

  /* --- Per-part check: a lesson part may list `check: { cards: [i…], quiz: [i…] }`, indexes into the
     chapter's flashcards and quiz. The Flashcards and Pop quiz tabs still hold every item (all topics). --- */
  function partCheckHTML(ch, sec, base, known) {
    const c = sec.check || {};
    const cards = (c.cards || []).filter((i) => ch.flashcards?.[i]);
    const qs = (c.quiz || []).filter((i) => ch.quiz?.[i]);
    if (!cards.length && !qs.length) return '';
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    return `<section class="part-check">
      ${cards.length ? `<h3 class="pc-h">❏ Flashcards for this part <small>${plural(cards.length, 'card')} · tap a card to see the answer</small></h3>
        <div class="pc-cards">${cards.map((fi) => { const f = ch.flashcards[fi]; return `
          <div class="mc" data-fi="${fi}">
            <button class="mc-face" type="button" aria-expanded="false"><span class="mc-tag">${esc(f.tag || 'Question')}</span><span class="mc-front">${md(f.front)}</span><span class="mc-back">${md(f.back)}</span></button>
            <button class="linkish mc-know" type="button" data-know="${fi}">${known.includes(fi) ? '✓ Known' : 'Mark as known'}</button>
          </div>`; }).join('')}</div>` : ''}
      ${qs.length ? `<h3 class="pc-h">? ${esc(sec.checkTitle || 'Pop quiz for this part')} <small>${plural(qs.length, 'question')}</small></h3>
        <div class="pc-quiz">${qs.map((qi, n) => { const q = ch.quiz[qi]; return `
          <div class="pq" data-qi="${qi}">
            <div class="pq-q"><span class="pq-n">Q${n + 1}</span> ${md(q.q)}</div>
            ${q.type === 'numeric'
              ? `<label class="num-ans">Answer: <input type="text" inputmode="decimal" autocomplete="off">${q.unit ? ` <span>${esc(q.unit)}</span>` : ''}</label>`
              : `<div class="pq-opts">${q.options.map((o, j) => `<label class="opt"><input type="radio" name="pq${qi}" value="${j}"> <span>${md(o)}</span></label>`).join('')}</div>`}
            <div class="btn-row"><button class="btn btn-chalk small-btn" type="button" data-pq="check">Check</button></div>
            <div class="feedback" hidden></div>
          </div>`; }).join('')}</div>` : ''}
      <p class="pc-more small muted">Every topic together: the <a href="${base}/cards">Flashcards</a> and <a href="${base}/quiz">Pop quiz</a> tabs.</p>
    </section>`;
  }

  function wirePartCheck(ctx, box) {
    if (!box) return;
    const { ch, key } = ctx;
    box.addEventListener('click', (ev) => {
      const face = ev.target.closest('.mc-face');
      if (face) { const on = face.parentElement.classList.toggle('flipped'); face.setAttribute('aria-expanded', on); return; }
      const kn = ev.target.closest('[data-know]');
      if (kn) {
        const fi = +kn.dataset.know; const has = P.of(key).known.includes(fi);
        if (has) P.unmark(key, 'known', fi); else P.mark(key, 'known', fi);
        kn.textContent = has ? 'Mark as known' : '✓ Known'; refreshReportCard(ctx); return;
      }
      if (!ev.target.closest('[data-pq="check"]')) return;
      const el = ev.target.closest('.pq'); const q = ch.quiz[+el.dataset.qi]; const fb = el.querySelector('.feedback');
      let ok = false; let given = '';
      if (q.type === 'numeric') {
        const raw = el.querySelector('input').value.trim().replace('−', '-'); const v = Number(raw); given = raw;
        const tol = q.tolerance ?? Math.max(Math.abs(q.answer) * 0.01, 0.005);
        ok = raw !== '' && Number.isFinite(v) && Math.abs(v - q.answer) <= tol;
      } else {
        const sel = el.querySelector('input:checked'); given = sel ? sel.value : '';
        ok = !!sel && Number(sel.value) === q.answer;
        el.querySelectorAll('.opt').forEach((lab) => {
          const v = Number(lab.querySelector('input').value);
          lab.classList.toggle('right', v === q.answer);
          lab.classList.toggle('wrong', !!sel && v === Number(sel.value) && v !== q.answer);
        });
      }
      el.classList.toggle('is-right', ok); el.classList.toggle('is-wrong', !ok);
      fb.hidden = false;
      fb.innerHTML = `<b>${ok ? '✓ Correct.' : given === '' ? '✗ Left blank.' : '✗ Not quite.'}</b> ${q.type === 'numeric' ? `Answer: <b>${fmt(q.answer)}</b>${q.unit ? ' ' + esc(q.unit) : ''}. ` : ''}${md(q.explain || '')}`;
    });
  }

  /* --- Worked problems: reveal one step at a time --- */
  /* The chapter's "which test do I use?" tree: the first `tree` block on any chalkboard. */
  function chapterTree(ch) {
    for (const b of ch.lesson || []) {
      const t = (b.blocks || []).find((x) => x.type === 'tree');
      if (t) return { board: b, tree: t };
    }
    return null;
  }
  function findNode(n, prefix) {
    if (n.label.startsWith(prefix)) return n;
    for (const c of n.children || []) { const hit = findNode(c, prefix); if (hit) return hit; }
    return null;
  }
  function treeMap(title, block, widgets) {
    return `<details class="board big-board tree-map" open><summary class="chalk-title">${md(title)}</summary>
      <div class="board-inner">${renderBlocks([block], widgets)}</div></details>`;
  }

  /* Worked-problem indexes a test-type tab (family) shows. */
  const familyProblems = (ch, f) => ch.worked.map((w, i) => (f.problems || []).some((t) => w.title.startsWith(t)) ? i : -1).filter((i) => i >= 0);

  function tabWorked(ctx) {
    const { ch, base } = ctx;
    const t = chapterTree(ch);
    const widgets = [];
    /* Problems that live in a test-type tab are shown there only, not repeated here. */
    const fams = ch.families || [];
    const inFamily = new Set(fams.flatMap((f) => familyProblems(ch, f)));
    const rest = ch.worked.map((_, i) => i).filter((i) => !inFamily.has(i));
    const picker = fams.length ? `<p class="tab-intro">The problems are grouped by test. Pick one:</p>
      <div class="btn-row family-links">${fams.map((f) => `<a class="btn btn-chalk" href="${base}/f-${f.id}">${esc(f.icon || '◆')} ${esc(f.label)} (${familyProblems(ch, f).length})</a>`).join('')}</div>` : '';
    ctx.body.innerHTML = `${t ? treeMap(t.board.title || 'Which test do I use?', t.tree, widgets) : ''}${picker}${rest.length ? '<div class="worked-list"></div>' : ''}`;
    if (rest.length) renderWorked(ctx, ctx.body.querySelector('.worked-list'), fams.length ? rest : null);
  }

  /* One solution (flowchart + steps + answer + reveal buttons). A worked problem with
     `methods` shows one of these per method, behind small Method tabs. */
  function solutionHTML(m, k, answer) {
    const lost = (s) => /^Where marks are lost/i.test(s.label || '') ? ' marks-lost' : '';
    return `<div class="nb-method" data-k="${k}"${k ? ' hidden' : ''}>
          ${m.intro ? `<div class="nb-mintro">${md(m.intro)}</div>` : ''}
          <nav class="nb-flow" aria-label="Solution flowchart">
            <span class="flow-title">Solution path</span>
            <ol>
              ${m.steps.map((s, j) => `<li><button class="fl-box${j === 0 ? ' next' : ''}${lost(s)}" data-act="upto" data-j="${j}" type="button" title="Reveal up to this step"><span class="fl-n">${j + 1}</span>${md((s.label || `Step ${j + 1}`).replace(/^[⓪①②③④⑤⑥⑦⑧⑨⑩]\s*/, ''))}</button></li>`).join('')}
              ${answer ? '<li><span class="fl-box fl-end">Answer</span></li>' : ''}
            </ol>
          </nav>
          <ol class="nb-steps">
            ${m.steps.map((s, j) => `<li class="nb-step${lost(s)}" data-j="${j}" hidden><span class="step-label">${md(s.label || `Step ${j + 1}`)}${/^Notation/.test(s.label || '') && solutionHTML.readme ? ' ' + infoHTML(readmeHTML(solutionHTML.readme, /Symbols|Short names/), 'Symbols: how this paper\'s letters map to the lecture boards') : ''}</span><div>${md(s.text)}</div></li>`).join('')}
          </ol>
          ${answer ? `<div class="nb-answer" hidden><b>Answer:</b> ${md(answer)}</div>` : ''}
          <div class="btn-row">
            <button class="btn btn-chalk" data-act="next" type="button">Reveal next step</button>
            <button class="btn" data-act="all" type="button">Show all</button>
            <button class="btn" data-act="hide" type="button">Hide again</button>
          </div>
        </div>`;
  }

  /* Time budget beside a problem: marks from the title "(4 marks)", else the [4M]s in the
     question, else an estimate in `w.marks`; minutes = marks × the course's minPerMark. */
  function timeHTML(w, course) {
    const rate = course?.minPerMark; if (!rate) return '';
    const t = (w.title || '').match(/\((\d+(?:\.\d+)?)\s*marks?\)/i);
    let marks = t ? +t[1] : 0, est = false;
    if (!marks) marks = (JSON.stringify(w.problem || '').match(/\[(\d+(?:\.\d+)?)\s*M\]/g) || []).reduce((a, x) => a + parseFloat(x.slice(1)), 0);
    if (!marks && w.marks) { marks = w.marks; est = true; }
    if (!marks) return '';
    const min = Math.round(marks * rate);
    return `<span class="tag tag-time" title="${est ? `Not an exam question: treated as about ${marks} marks. ` : ''}${marks} marks × ${rate} min per mark (150 min, 40 marks, 15 min kept for reading and checking)">⏱ ~${min} min${est ? ' (est.)' : ''}</span>`;
  }

  /* Priority badge: `priority: 'must'` (recent papers, one problem per question type) or
     'optional' (extra practice, only if there is time). The "Must do only" switch hides the rest. */
  function prioHTML(w) {
    if (w.priority === 'must') return `<span class="tag tag-must" title="${esc(w.priorityWhy || 'Recent-paper question, or the one problem to do for this question type')}">★ Must do</span>`;
    if (w.priority === 'optional') return `<span class="tag tag-optional" title="${esc(w.priorityWhy || 'Extra practice of a type already covered by a must-do problem: only if you have time')}">If time</span>`;
    return '';
  }

  /* Pre-mid / post-mid of one problem: from the lecture numbers in its tags ("Lecture 4–5",
     "Lecture 6, 8 · 9", "Part pre-mid (L8)"); lectures 1–8 are the mid-sem syllabus. With no
     lecture tag, the chapter's own phase is used. Returns 'pre', 'post', 'mixed' or ''. */
  function phaseOf(w, chPhase) {
    if (w.phase) return w.phase; /* set on the problem itself, for sets that mix both halves of the course */
    const nums = [];
    (w.tags || []).filter((t) => /lecture|\bL\d/i.test(t)).forEach((t) => {
      t.replace(/(\d+)\s*[–-]\s*(\d+)|(\d+)/g, (m, a, b, c) => {
        if (a) for (let k = +a; k <= +b; k++) nums.push(k); else nums.push(+c);
        return m;
      });
    });
    if (!nums.length) return typeof chPhase === 'string' ? chPhase : (chPhase?.kind === 'mixed' ? 'mixed' : '');
    const pre = nums.some((n) => n <= 8), post = nums.some((n) => n >= 9);
    return pre && post ? 'mixed' : pre ? 'pre' : 'post';
  }
  const PHASE_TAG = { pre: ['Pre-mid', 'Lectures 1–8: the mid-sem syllabus'], post: ['Post-mid', 'Lectures 9–16: after the mid-sem'], mixed: ['Pre + post-mid', 'Some parts from lectures 1–8, some from 9–16'] };
  const isPhaseTag = (t) => /^(pre-mid|part pre-mid)/i.test(t);

  function renderWorked(ctx, body, only) {
    const { ch, key } = ctx;
    const done = P.of(key).worked;
    const widgets = [];
    const idx = only || ch.worked.map((_, i) => i);
    solutionHTML.readme = ch.readme;
    const nMust = idx.filter((i) => ch.worked[i].priority === 'must').length;
    const nOpt = idx.filter((i) => ch.worked[i].priority === 'optional').length;
    /* ch.showAllByDefault: open with every problem shown, ignoring filters saved on other pages */
    const fresh = !!ch.showAllByDefault;
    const mustOnly = nMust && !fresh && localStorage.getItem('classroom.mustOnly') === '1';
    const phases = Object.fromEntries(idx.map((i) => [i, phaseOf(ch.worked[i], ctx.meta?.phase)]));
    const nPre = idx.filter((i) => phases[i] === 'pre' || phases[i] === 'mixed').length;
    const nPost = idx.filter((i) => phases[i] === 'post' || phases[i] === 'mixed').length;
    const showPhase = idx.some((i) => phases[i] === 'pre' || phases[i] === 'mixed') && idx.some((i) => phases[i] === 'post' || phases[i] === 'mixed') && idx.some((i) => phases[i] !== 'mixed');
    let phaseSel = showPhase && !fresh ? (localStorage.getItem('classroom.phase') || 'all') : 'all';
    /* topic filter: problems with `topic` (and optional `subtopic`) get a row of topic buttons, then a row of its sections */
    const topics = [...new Set(idx.map((i) => ch.worked[i].topic).filter(Boolean))];
    const tKey = `classroom.topic.${key}`;
    let [topSel, subSel] = (topics.length > 1 && !fresh ? (localStorage.getItem(tKey) || 'all|all') : 'all|all').split('|');
    if (topSel !== 'all' && !topics.includes(topSel)) { topSel = 'all'; subSel = 'all'; }
    const topicOK = (i) => { const w = ch.worked[i]; return topSel === 'all' || (w.topic === topSel && (subSel === 'all' || w.subtopic === subSel)); };
    /* the topic and section chips follow the filters above them: only topics (and sections) that still have problems
       under the chosen Show / Syllabus setting are offered, and every count is for that setting */
    let mustSel = !!mustOnly;
    const baseOK = (i) => (!mustSel || ch.worked[i].priority !== 'optional') && (phaseSel === 'all' || phases[i] === phaseSel || phases[i] === 'mixed');
    const cnt = (f) => idx.filter((i) => baseOK(i) && f(i)).length;
    const topicsNow = () => topics.filter((t) => cnt((i) => ch.worked[i].topic === t) > 0);
    const subsOf = (t) => [...new Set(idx.filter((i) => baseOK(i) && ch.worked[i].topic === t).map((i) => ch.worked[i].subtopic).filter(Boolean))];
    const fixTopic = () => {
      if (topSel !== 'all' && !topicsNow().includes(topSel)) { topSel = 'all'; subSel = 'all'; }
      if (subSel !== 'all' && !subsOf(topSel).includes(subSel)) subSel = 'all';
    };
    fixTopic();
    const topicBar = () => topics.length > 1 ? `<div class="fp-row topic-bar"><span class="pb-label">Topic</span>
        <div class="fp-chips"><button class="btn chip${topSel === 'all' ? ' btn-chalk' : ''}" type="button" data-topic="all">All <i>${cnt(() => true)}</i></button>
        ${topicsNow().map((t) => `<button class="btn chip${topSel === t ? ' btn-chalk' : ''}" type="button" data-topic="${esc(t)}">${md(t)} <i>${cnt((i) => ch.worked[i].topic === t)}</i></button>`).join('')}</div></div>
        ${topSel !== 'all' && subsOf(topSel).length > 1 ? `<div class="fp-row sub-row"><span class="pb-label">Section</span><div class="fp-chips">
          <button class="btn chip${subSel === 'all' ? ' btn-chalk' : ''}" type="button" data-sub="all">All</button>
          ${subsOf(topSel).map((x) => `<button class="btn chip${subSel === x ? ' btn-chalk' : ''}" type="button" data-sub="${esc(x)}">${md(x)} <i>${cnt((i) => ch.worked[i].topic === topSel && ch.worked[i].subtopic === x)}</i></button>`).join('')}</div></div>` : ''}` : '';
    const visible = (i) => (!mustOnly || ch.worked[i].priority !== 'optional') && (phaseSel === 'all' || phases[i] === phaseSel || phases[i] === 'mixed') && topicOK(i);
    /* `videos` on a chapter: a "Watch first" panel above the problems, one fold per topic */
    const nVid = (ch.videos || []).reduce((n, g) => n + g.items.length, 0);
    const videoHTML = nVid ? `<section class="video-panel" aria-label="Videos by topic">
      <h3>▶ Watch first <small>${nVid} videos by topic. Tap a topic to open it.</small></h3>
      <div class="vp-grid">${ch.videos.map((g) => `<details><summary>${esc(g.topic)} <i>${g.items.length}</i></summary><ul>
        ${g.items.map((v) => `<li><a href="https://www.youtube.com/watch?v=${esc(v.id)}" target="_blank" rel="noopener">${esc(v.by)} · ${esc(v.title)}</a>
          <span>${md(v.for)}</span><small>${v.min} min · Problem${/[,–]/.test(v.problems) ? 's' : ''} ${esc(v.problems)}</small></li>`).join('')}</ul></details>`).join('')}</div>
    </section>` : '';
    body.innerHTML = `${videoHTML}<p class="tab-intro">Try each step on paper first, then reveal it. A problem counts as done once every step is revealed.</p>
      ${nMust || showPhase || topics.length > 1 ? `<section class="filter-panel" aria-label="Filter the problems">
      ${nMust ? `<div class="fp-row prio-bar"><span class="pb-label">Show</span>
        <div class="fp-chips"><button class="btn chip${mustOnly ? '' : ' btn-chalk'}" type="button" data-prio="all">All <i>${idx.length}</i></button><button class="btn chip${mustOnly ? ' btn-chalk' : ''}" type="button" data-prio="must">★ Must do only <i>${nMust}</i></button>
        <span class="fp-key"><span class="tag tag-must">★ Must do</span> ${nMust} · <span class="tag tag-optional">If time</span> ${nOpt}</span></div>
        <details class="fp-help"><summary>What do the badges mean?</summary><p class="prio-def"><b>★ Must do</b> = a question from a recent paper (2025–2026) or Saurabh sir's Practice Paper, a question asked more than once, or the one problem picked to cover a question type. <b>If time</b> = extra practice of a type a must-do problem already covers, an older one-off question, or a sister-course paper. Hover a badge to see why that problem got it.</p></details></div>` : ''}
      ${showPhase ? `<div class="fp-row phase-bar"><span class="pb-label">Syllabus</span>
        <div class="fp-chips"><button class="btn chip${phaseSel === 'all' ? ' btn-chalk' : ''}" type="button" data-phase="all">All</button>
        <button class="btn chip${phaseSel === 'pre' ? ' btn-chalk' : ''}" type="button" data-phase="pre">Pre-mid (L1–8) <i>${nPre}</i></button>
        <button class="btn chip${phaseSel === 'post' ? ' btn-chalk' : ''}" type="button" data-phase="post">Post-mid (L9–16) <i>${nPost}</i></button></div>
        <p class="pb-note">A question with parts from both halves shows under both.</p></div>` : ''}
      <div class="topic-slot">${topicBar()}</div>
      </section>` : ''}
      <div class="notebooks${mustOnly ? ' must-only' : ''}">
      ${idx.map((i) => [ch.worked[i], i]).map(([w, i]) => `
        <article class="notebook${w.sirPick ? ' nb-sirpick' : ''}${w.priority === 'optional' ? ' nb-optional' : ''}" data-i="${i}" data-phase="${phases[i]}"${visible(i) ? '' : ' hidden'}>
          <header><span class="nb-num">Problem ${i + 1}</span>${prioHTML(w)}${phases[i] ? `<span class="tag tag-phase ph-${phases[i]}" title="${PHASE_TAG[phases[i]][1]}">${PHASE_TAG[phases[i]][0]}</span>` : ''}${timeHTML(w, ctx.course)}${w.sirPick ? '<span class="tag tag-sirpick" title="Saurabh sir asked the class to solve this">👨‍🏫 Sir\'s pick</span>' : ''}${done.includes(i) ? '<span class="tick">✓ done</span>' : ''}
            ${(w.tags || []).filter((t) => !isPhaseTag(t)).map((t) => `<span class="tag${/^uses pre-mid/i.test(t) ? ' tag-premid' : ''}">${esc(t)}</span>`).join('')}</header>
          <h3>${md(w.title)}</h3>
          ${w.sirPick ? `<p class="sirpick-note"><b>Sir's pick:</b> ${md(typeof w.sirPick === 'string' ? w.sirPick : 'Saurabh sir asked the class to solve this one.')}</p>` : ''}
          <div class="nb-problem">${renderBlocks(w.problem, widgets)}</div>
          ${w.methods ? `<div class="nb-mtabs" role="tablist">${w.methods.map((m, k) => `<button class="nb-mtab${k === 0 ? ' on' : ''}" role="tab" aria-selected="${k === 0}" data-act="method" data-k="${k}" type="button">${md(m.name)}</button>`).join('')}</div>` : ''}
          ${(w.methods || [{ steps: w.steps, answer: w.answer }]).map((m, k) => solutionHTML(m, k, w.methods ? m.answer : w.answer)).join('')}
        </article>`).join('')}
      </div>`;
    mountWidgets(body, widgets);
    /* a link like …/worked/5 or …/f-geometry/5 jumps to Problem 5 and highlights it */
    const target = parseInt(ctx.sub, 10);
    const hit = target > 0 && body.querySelector(`.notebook[data-i="${target - 1}"]`);
    if (hit) {
      hit.hidden = false; /* a direct link always shows its problem, whatever filter is on */
      hit.classList.add('nb-target');
      /* retry: on a slow first load (file://, big bundle) the layout and route() can still move the page after 150 ms */
      let userMoved = false;
      const stop = () => { userMoved = true; };
      ['wheel', 'touchstart', 'keydown'].forEach((e) => window.addEventListener(e, stop, { once: true, passive: true }));
      [150, 500, 1000, 1800].forEach((ms) => setTimeout(() => {
        if (userMoved || !hit.isConnected) return;
        if (Math.abs(hit.getBoundingClientRect().top) > 150) hit.scrollIntoView({ behavior: 'instant', block: 'start' });
      }, ms));
    }
    body.addEventListener('click', (ev) => {
      /* only the filter buttons; the notebooks themselves also carry data-phase */
      const pb = ev.target.closest('button[data-prio]');
      const ph = ev.target.closest('button[data-phase]');
      const tb = ev.target.closest('button[data-topic]');
      const sb = ev.target.closest('button[data-sub]');
      if (pb || ph || tb || sb) {
        if (tb || sb) {
          if (tb) { topSel = tb.dataset.topic; subSel = 'all'; } else subSel = sb.dataset.sub;
          localStorage.setItem(tKey, `${topSel}|${subSel}`);
          body.querySelector('.topic-slot').innerHTML = topicBar();
        }
        if (pb) {
          const on = pb.dataset.prio === 'must';
          mustSel = on;
          localStorage.setItem('classroom.mustOnly', on ? '1' : '0');
          body.querySelector('.notebooks').classList.toggle('must-only', on);
          body.querySelectorAll('[data-prio]').forEach((b) => b.classList.toggle('btn-chalk', b === pb));
        }
        if (ph) {
          phaseSel = ph.dataset.phase;
          localStorage.setItem('classroom.phase', phaseSel);
          body.querySelectorAll('[data-phase]').forEach((b) => { if (b.tagName === 'BUTTON') b.classList.toggle('btn-chalk', b === ph); });
        }
        if (pb || ph) { /* topics and sections depend on Show and Syllabus */
          fixTopic();
          localStorage.setItem(tKey, `${topSel}|${subSel}`);
          const slot = body.querySelector('.topic-slot'); if (slot) slot.innerHTML = topicBar();
        }
        const must = body.querySelector('.notebooks').classList.contains('must-only');
        body.querySelectorAll('.notebook').forEach((n) => {
          const i = +n.dataset.i;
          n.hidden = (must && ch.worked[i].priority === 'optional') || !(phaseSel === 'all' || phases[i] === phaseSel || phases[i] === 'mixed') || !topicOK(i);
        });
        return;
      }
      const btn = ev.target.closest('[data-act]'); if (!btn) return;
      const card = btn.closest('.notebook'); const i = +card.dataset.i;
      if (btn.dataset.act === 'method') {
        card.querySelectorAll('.nb-mtab').forEach((b) => { const on = b === btn; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
        card.querySelectorAll('.nb-method').forEach((m) => { m.hidden = m.dataset.k !== btn.dataset.k; });
        return;
      }
      const nb = btn.closest('.nb-method');
      const steps = [...nb.querySelectorAll('.nb-step')]; const ans = nb.querySelector('.nb-answer');
      if (btn.dataset.act === 'next') { const s = steps.find((x) => x.hidden); if (s) { s.hidden = false; s.classList.add('chalk-in'); } }
      if (btn.dataset.act === 'all') steps.forEach((s) => { s.hidden = false; });
      if (btn.dataset.act === 'upto') steps.forEach((s, j) => { if (j <= +btn.dataset.j && s.hidden) { s.hidden = false; s.classList.add('chalk-in'); } });
      if (btn.dataset.act === 'hide') { steps.forEach((s) => { s.hidden = true; }); if (ans) ans.hidden = true; }
      const all = steps.every((s) => !s.hidden);
      if (all && ans) ans.hidden = false;
      // Keep the flowchart in step: revealed boxes are "done", the first hidden one is "next".
      const firstHidden = steps.findIndex((s) => s.hidden);
      nb.querySelectorAll('.fl-box[data-j]').forEach((b) => {
        const j = +b.dataset.j;
        b.classList.toggle('done', !steps[j].hidden);
        b.classList.toggle('next', j === firstHidden);
      });
      nb.querySelector('.fl-end')?.classList.toggle('done', all);
      nb.querySelector('.btn-row [data-act="next"]').disabled = all;
      if (all && !P.of(key).worked.includes(i)) {
        P.mark(key, 'worked', i); refreshReportCard(ctx); confetti(); toast(['Problem ate ✅', 'Another one down 💅', 'Big brain move 🧠', 'Step marks secured 🔒'][Math.floor(Math.random() * 4)]);
        card.querySelector('header').insertAdjacentHTML('beforeend', '<span class="tick">✓ done</span>');
      }
    });
  }

  /* --- Family tab: intuition + steps + the problems of one test type --- */
  function tabFamily(ctx, f) {
    const { ch, body } = ctx;
    const widgets = [];
    const idx = familyProblems(ch, f);
    const t = f.treeBranch && chapterTree(ch);
    const branch = t && findNode(t.tree.root, f.treeBranch);
    body.innerHTML = `
      ${branch ? treeMap(`Where ${esc(f.label)} sit in the tree`, { type: 'tree', root: { ...branch, kind: 'root' }, caption: t.tree.caption }, widgets) : ''}
      <article class="board big-board">
        <div class="board-inner">
          <h2 class="chalk-title">${md(f.title)}</h2>
          ${f.lead ? `<p class="chalk-sub">${md(f.lead)}</p>` : ''}
          <div class="board-content">${renderBlocks(f.blocks, widgets)}</div>
        </div>
      </article>
      ${idx.length ? `<h3 class="tab-subhead">Practice problems for this test (${idx.length})</h3><div class="family-worked"></div>` : ''}
      ${f.check ? `<div class="family-check">${partCheckHTML(ch, f, ctx.base, P.of(ctx.key).known)}</div>` : ''}`;
    mountWidgets(body, widgets);
    if (idx.length) renderWorked(ctx, body.querySelector('.family-worked'), idx);
    wirePartCheck(ctx, body.querySelector('.family-check .part-check'));
  }

  /* --- Lab bench --- */
  function tabLab(ctx) {
    const { ch, body } = ctx;
    const widgets = [];
    body.innerHTML = `<div class="labs">${ch.labs.map((l) => `
      <section class="lab-card">
        <h2 class="lab-title">${md(l.title)}</h2>
        ${l.intro ? `<p class="tab-intro">${md(l.intro)}</p>` : ''}
        ${l.tryThis ? `<aside class="sticky"><div class="sticky-label">Try this</div><ul>${l.tryThis.map((t) => `<li>${md(t)}</li>`).join('')}</ul></aside>` : ''}
        ${renderBlocks([{ type: 'widget', widget: l.widget, config: l.config }], widgets)}
      </section>`).join('')}</div>`;
    mountWidgets(body, widgets);
  }

  /* --- Flashcards --- */
  function tabCards(ctx) {
    const { ch, key, body } = ctx;
    let order = ch.flashcards.map((_, i) => i);
    let pos = 0; let onlyLeft = false;
    const known = () => P.of(key).known;
    function deck() { return onlyLeft ? order.filter((i) => !known().includes(i)) : order; }
    function render() {
      const d = deck();
      if (!d.length) {
        body.innerHTML = `<div class="cards-wrap"><div class="flashcard done-card"><div class="face front"><p class="fc-q">You know every card in this deck. ★</p></div></div>
          <div class="btn-row center"><button class="btn btn-chalk" data-act="all" type="button">Study all cards again</button><button class="btn" data-act="clear" type="button">Forget my marks</button></div></div>`;
        return;
      }
      pos = Math.min(pos, d.length - 1);
      const c = ch.flashcards[d[pos]];
      body.innerHTML = `
        <div class="cards-wrap">
          <div class="cards-top"><span>Card ${pos + 1} of ${d.length}${onlyLeft ? ' (still learning)' : ''}</span><span>${known().length} / ${ch.flashcards.length} known</span></div>
          <button class="flashcard" type="button" aria-label="Flip card">
            <span class="face front"><span class="fc-tag">${esc(c.tag || 'Question')}</span><span class="fc-q">${md(c.front)}</span><span class="fc-hint">tap or press space to flip</span></span>
            <span class="face back"><span class="fc-tag">Answer</span><span class="fc-a">${md(c.back)}</span></span>
          </button>
          <div class="btn-row center">
            <button class="btn" data-act="prev" type="button">←</button>
            <button class="btn btn-again" data-act="again" type="button">Still learning</button>
            <button class="btn btn-chalk" data-act="know" type="button">Got it ✓</button>
            <button class="btn" data-act="next" type="button">→</button>
          </div>
          <div class="btn-row center small">
            <button class="linkish" data-act="shuffle" type="button">Shuffle</button>
            <button class="linkish" data-act="left" type="button">${onlyLeft ? 'Show all cards' : 'Only cards I am still learning'}</button>
          </div>
        </div>`;
    }
    body.onclick = (ev) => {
      if (ev.target.closest('.flashcard')) { body.querySelector('.flashcard').classList.toggle('flipped'); return; }
      const a = ev.target.closest('[data-act]')?.dataset.act; if (!a) return;
      const d = deck(); const idx = d[pos];
      if (a === 'next') pos = (pos + 1) % d.length;
      if (a === 'prev') pos = (pos - 1 + d.length) % d.length;
      if (a === 'know') { P.mark(key, 'known', idx); refreshReportCard(ctx); if (!onlyLeft) pos = (pos + 1) % d.length; }
      if (a === 'again') { P.unmark(key, 'known', idx); refreshReportCard(ctx); pos = (pos + 1) % d.length; }
      if (a === 'shuffle') { order = shuffle(order); pos = 0; }
      if (a === 'left') { onlyLeft = !onlyLeft; pos = 0; }
      if (a === 'all') { onlyLeft = false; pos = 0; }
      if (a === 'clear') { P.of(key).known = []; P.save(); refreshReportCard(ctx); onlyLeft = false; pos = 0; }
      render();
    };
    keyHandler = (e) => {
      if (e.key === ' ' && !e.target.closest('input,textarea')) { e.preventDefault(); body.querySelector('.flashcard')?.classList.toggle('flipped'); }
      if (e.key === 'ArrowRight') body.querySelector('[data-act="next"]')?.click();
      if (e.key === 'ArrowLeft') body.querySelector('[data-act="prev"]')?.click();
    };
    render();
  }

  /* --- Pop quiz --- */
  function tabQuiz(ctx) {
    const { ch, key, body } = ctx;
    const allQs = ch.quiz.map((q, i) => ({ ...q, _i: i, set: q.set || 'Chapter mix', _opts: q.options ? q.options.map((o, j) => ({ o, j })) : null }));
    const sets = [...new Set(allQs.map((q) => q.set))];
    let current = 'All';
    let qs = allQs;
    function render(shuffled) {
      if (shuffled) qs = shuffle(qs).map((q) => ({ ...q, _opts: q._opts ? shuffle(q._opts) : null }));
      const best = current === 'All' ? P.of(key).quizBest : (P.of(key).quizSetBest || {})[current];
      body.innerHTML = `
        ${sets.length > 1 ? `<div class="btn-row quiz-sets">${['All', ...sets].map((n) => `<button class="btn small-btn${n === current ? ' btn-chalk' : ''}" type="button" data-set="${esc(n)}">${esc(n)} (${n === 'All' ? allQs.length : allQs.filter((q) => q.set === n).length})</button>`).join('')}</div>` : ''}
        <form class="exam-paper" novalidate>
          <header class="exam-head"><div><b>Pop quiz</b>: ${esc(ch.title)}</div><div>Name: ____________ &nbsp; Marks: ___ / ${qs.length}</div></header>
          ${best ? `<p class="small muted">Your best so far: ${best.score} / ${best.total}</p>` : ''}
          ${qs.map((q, n) => `
            <fieldset class="exam-q" data-n="${n}">
              <legend><span class="qn">Q${n + 1}.</span> ${md(q.q)}</legend>
              ${q.type === 'numeric'
                ? `<label class="num-ans">Answer: <input type="text" inputmode="decimal" name="q${n}" autocomplete="off">${q.unit ? ` <span>${esc(q.unit)}</span>` : ''}</label>`
                : q._opts.map((o) => `<label class="opt"><input type="radio" name="q${n}" value="${o.j}"> <span>${md(o.o)}</span></label>`).join('')}
              <div class="feedback" hidden></div>
            </fieldset>`).join('')}
          <div class="btn-row"><button class="btn btn-chalk" type="submit">Hand in my paper</button>
            <button class="btn" type="button" data-act="shuffle">New paper (shuffled)</button></div>
          <div class="grade" hidden></div>
        </form>`;
    }
    body.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const form = ev.target; let score = 0;
      qs.forEach((q, n) => {
        const fs = form.querySelector(`[data-n="${n}"]`); const fb = fs.querySelector('.feedback');
        let ok = false; let given = '';
        if (q.type === 'numeric') {
          const raw = fs.querySelector('input').value.trim().replace('−', '-');
          const v = Number(raw); given = raw;
          const tol = q.tolerance ?? Math.max(Math.abs(q.answer) * 0.01, 0.005);
          ok = raw !== '' && Number.isFinite(v) && Math.abs(v - q.answer) <= tol;
        } else {
          const sel = fs.querySelector('input:checked'); given = sel ? sel.value : '';
          ok = sel && Number(sel.value) === q.answer;
          fs.querySelectorAll('.opt').forEach((lab) => {
            const v = Number(lab.querySelector('input').value);
            lab.classList.toggle('right', v === q.answer);
            lab.classList.toggle('wrong', sel && v === Number(sel.value) && v !== q.answer);
          });
        }
        if (ok) score++;
        fs.classList.toggle('is-right', !!ok); fs.classList.toggle('is-wrong', !ok);
        fb.hidden = false;
        fb.innerHTML = `<b>${ok ? '✓ Correct.' : given === '' ? '✗ Left blank.' : '✗ Not quite.'}</b> ${q.type === 'numeric' ? `Answer: <b>${fmt(q.answer)}</b>${q.unit ? ' ' + esc(q.unit) : ''}. ` : ''}${md(q.explain || '')}`;
      });
      const total = qs.length;
      if (current === 'All') {
        const prev = P.of(key).quizBest;
        if (!prev || score > prev.score) { P.of(key).quizBest = { score, total, at: Date.now() }; P.save(); refreshReportCard(ctx); }
      } else {
        const sb = (P.of(key).quizSetBest ||= {});
        if (!sb[current] || score > sb[current].score) { sb[current] = { score, total, at: Date.now() }; P.save(); }
      }
      const g = form.querySelector('.grade'); g.hidden = false;
      const pct = score / total;
      if (pct >= 0.8) { confetti(70); toast(pct === 1 ? 'Full marks. Iconic 🏆' : 'Quiz slayed 🔥'); } else toast(pct >= 0.5 ? 'Mid. Reroll and retry 🎲' : 'Plot twist incoming. Try again 🌱');
      g.innerHTML = `<div class="grade-circle">${score}/${total}</div><p>${pct === 1 ? 'Full marks! Gold star.' : pct >= 0.7 ? 'Good work. Read the red feedback and try a new paper.' : 'Back to the chalkboard for the red ones, then try again.'}</p>`;
      g.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    body.addEventListener('click', (ev) => {
      const sb = ev.target.closest('[data-set]');
      if (sb) { current = sb.dataset.set; qs = current === 'All' ? allQs : allQs.filter((q) => q.set === current); render(false); return; }
      if (ev.target.closest('[data-act="shuffle"]')) { render(true); window.scrollTo({ top: body.offsetTop - 20, behavior: 'smooth' }); } });
    render(false);
  }

  /* --- Cheat sheet --- */
  function tabSheet(ctx) {
    const { ch, body } = ctx;
    /* optional formula.svg: an inline diagram (authored content in content/*.json) */
    const row = (f) => `<tr><th>${md(f.name)}</th><td><div class="cs-f">${alignedFormula(f.formula)}</div>${f.note ? `<div class="cs-note">${md(f.note)}</div>` : ''}${f.svg ? `<figure class="cs-fig">${f.svg}${f.caption ? `<figcaption>${md(f.caption)}</figcaption>` : ''}</figure>` : ''}</td></tr>`;
    /* Optional formula.group: one tab per group (e.g. one per lecture), plus "All" (what Print uses). */
    const groups = [...new Set(ch.formulas.map((f) => f.group).filter(Boolean))];
    if (!groups.length) {
      body.innerHTML = `
      <div class="cheat-sheet">
        <div class="cs-head"><b>Cheat sheet</b> · ${esc(ch.title)} <button class="btn small-btn" type="button" onclick="window.print()">Print</button></div>
        <table class="cs-table"><tbody>${ch.formulas.map(row).join('')}</tbody></table>
      </div>`;
      return;
    }
    const KEY = `classroom.csTab.${ch.id}`;
    let cur = store.get(KEY, groups[0]);
    if (cur !== 'All' && !groups.includes(cur)) cur = groups[0];
    const inG = (g) => ch.formulas.filter((f) => f.group === g);
    const section = (g) => `<section class="cs-group" data-g="${esc(g)}"${cur !== 'All' && cur !== g ? ' hidden' : ''}>
        <h3 class="cs-gtitle">${md(g)} <span>${inG(g).length}</span></h3>
        <table class="cs-table"><tbody>${inG(g).map(row).join('')}</tbody></table></section>`;
    body.innerHTML = `
      <div class="cheat-sheet cs-grouped">
        <div class="cs-head"><b>Cheat sheet</b> · ${esc(ch.title)} <button class="btn small-btn" type="button" onclick="window.print()">Print all</button></div>
        <nav class="cs-tabs" aria-label="Cheat sheet sections">${[...groups, 'All'].map((g) => `<button type="button" class="cs-tab${g === cur ? ' on' : ''}" data-g="${esc(g)}" aria-pressed="${g === cur}">${md(g)}</button>`).join('')}</nav>
        ${groups.map(section).join('')}
      </div>`;
    const nav = body.querySelector('.cs-tabs');
    const onTab = nav.querySelector('.cs-tab.on');
    if (onTab) nav.scrollLeft = onTab.offsetLeft - nav.clientWidth / 2 + onTab.clientWidth / 2;
    nav.addEventListener('click', (ev) => {
      const b = ev.target.closest('.cs-tab'); if (!b) return;
      cur = b.dataset.g; store.set(KEY, cur);
      body.querySelectorAll('.cs-tab').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      body.querySelectorAll('.cs-group').forEach((s) => { s.hidden = cur !== 'All' && s.dataset.g !== cur; });
      b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    });
  }

  /* ---------- sections, semester picker and profile (header, right) ----------
     Root sections: Academics (#/) and Research papers (#/research), for the selected semester.
     Previous papers, Mock tests and Visualisations are tabs on each course page. */
  const SECTIONS = [
    { id: '', label: 'Home', icon: '🏠' },
    { id: '@sem', label: 'Academics', icon: '📚' },
    { id: 'electives', label: 'AI/ML electives', icon: '🎓', ext: 'electives/board.html', noSide: true },
    { id: 'research', label: 'Research papers', icon: '🔬' }
  ];
  const SECTION_IDS = SECTIONS.map((s) => s.id).filter((id) => id && id !== '@sem');
  /* Home is #/, Academics is the selected semester's page (#/sem1), the rest are #/<id> */
  /* ext: opens that standalone page in a new tab; noSide: not listed in the side menu */
  const secHref = (s) => (s.ext ? s.ext : s.id === '@sem' ? `#/${selectedSem().id}` : `#/${s.id}`);
  const secOnFor = (s, parts) => (s.id === '' ? !parts[0] : s.id === '@sem' ? catalog.semesters.some((x) => x.id === parts[0]) : parts[0] === s.id);
  const SEM_KEY = 'classroom.sem', PROFILE_KEY = 'classroom.profile', DEFAULT_SEM = 'sem2';
  /* chapter groups that are past papers move to "Previous papers"; everything else stays in Academics */
  const isPaperGroup = (g) => /exam hall|previous paper|past paper/i.test(g || '');
  const isPracticeGroup = (g) => /try it on your own/i.test(g || '');
  function selectedSem() {
    const id = store.get(SEM_KEY, DEFAULT_SEM);
    return catalog.semesters.find((s) => s.id === id) || catalog.semesters.find((s) => s.id === DEFAULT_SEM) || catalog.semesters[0];
  }
  const semOfRoute = (parts) => catalog.semesters.find((s) => s.id === parts[0]) || selectedSem();

  /* random "cool" avatars: a seeded little character (blob, cat, robot, alien or ghost) on a gradient */
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function avatarSVG(seed, size) {
    const r = rng(seed), pick = (a) => a[Math.floor(r() * a.length)];
    const h1 = Math.floor(r() * 360), h2 = (h1 + 40 + Math.floor(r() * 90)) % 360;
    const kind = pick(['blob', 'cat', 'robot', 'alien', 'ghost']);
    const skin = kind === 'robot' ? pick(['#cfd8e3', '#b9c6d6', '#e3e8f0'])
      : kind === 'alien' ? pick(['#8ee07a', '#6fd3b5', '#b18cf0'])
      : kind === 'ghost' ? '#f7f8ff' : pick(['#ffd8b5', '#f1c08f', '#d79a6b', '#a86b45', '#ffe3c9']);
    const eyes = pick(['dot', 'happy', 'shades', 'wink', 'big']);
    const mouth = pick(['smile', 'grin', 'o', 'tongue', 'smirk']);
    const acc = pick(['none', 'headphones', 'crown', 'beanie', 'sparkle', 'none']);
    const id = `av${seed}x${size}`, ink = '#2A1A10', ey = 48, my = 63;
    const head = {
      robot: `<rect x="22" y="26" width="56" height="50" rx="12" fill="${skin}"/><line x1="50" y1="26" x2="50" y2="14" stroke="${ink}" stroke-width="3"/><circle cx="50" cy="12" r="4" fill="hsl(${h2} 90% 60%)"/>`,
      cat: `<path d="M24 42 L27 15 L45 30 Z M76 42 L73 15 L55 30 Z" fill="${skin}"/><circle cx="50" cy="52" r="28" fill="${skin}"/>`,
      alien: `<ellipse cx="50" cy="50" rx="27" ry="31" fill="${skin}"/>`,
      ghost: `<path d="M24 80 V48 a26 26 0 0 1 52 0 V80 l-8.67 -6 l-8.67 6 l-8.67 -6 l-8.67 6 l-8.67 -6 l-8.65 6 Z" fill="${skin}"/>`,
      blob: `<circle cx="50" cy="52" r="28" fill="${skin}"/>`
    }[kind];
    const E = {
      dot: `<circle cx="40" cy="${ey}" r="3.6" fill="${ink}"/><circle cx="60" cy="${ey}" r="3.6" fill="${ink}"/>`,
      big: `<circle cx="40" cy="${ey}" r="7" fill="#fff"/><circle cx="60" cy="${ey}" r="7" fill="#fff"/><circle cx="41.5" cy="${ey + 1}" r="3.5" fill="${ink}"/><circle cx="61.5" cy="${ey + 1}" r="3.5" fill="${ink}"/>`,
      happy: `<path d="M35 ${ey + 1} q5 -6 10 0 M55 ${ey + 1} q5 -6 10 0" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
      wink: `<circle cx="40" cy="${ey}" r="3.6" fill="${ink}"/><path d="M55 ${ey} h10" stroke="${ink}" stroke-width="3" stroke-linecap="round"/>`,
      shades: `<rect x="31" y="${ey - 6}" width="16" height="10" rx="4" fill="${ink}"/><rect x="53" y="${ey - 6}" width="16" height="10" rx="4" fill="${ink}"/><path d="M47 ${ey - 2} h6" stroke="${ink}" stroke-width="2.5"/><path d="M34 ${ey - 3} h4 M56 ${ey - 3} h4" stroke="#fff" stroke-width="1.5" opacity=".7"/>`
    }[eyes];
    const M = {
      smile: `<path d="M41 ${my} q9 8 18 0" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
      grin: `<path d="M39 ${my - 2} h22 q-2 11 -11 11 q-9 0 -11 -11 z" fill="${ink}"/><path d="M42 ${my - 2} h16 v3 h-16z" fill="#fff"/>`,
      o: `<ellipse cx="50" cy="${my + 1}" rx="4.5" ry="5.5" fill="${ink}"/>`,
      tongue: `<path d="M41 ${my - 1} q9 9 18 0" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M47 ${my + 3} q3 6 6 0" fill="#ff6b8a"/>`,
      smirk: `<path d="M42 ${my + 1} q9 4 16 -3" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round"/>`
    }[mouth];
    const cheeks = kind === 'robot' ? '' : '<circle cx="33" cy="58" r="4" fill="#ff8fa3" opacity=".45"/><circle cx="67" cy="58" r="4" fill="#ff8fa3" opacity=".45"/>';
    const A = {
      none: '',
      headphones: `<path d="M22 50 a28 28 0 0 1 56 0" stroke="${ink}" stroke-width="5" fill="none"/><rect x="16" y="46" width="10" height="16" rx="4" fill="hsl(${h2} 85% 55%)"/><rect x="74" y="46" width="10" height="16" rx="4" fill="hsl(${h2} 85% 55%)"/>`,
      crown: '<path d="M34 27 l4 -12 l7 8 l5 -10 l5 10 l7 -8 l4 12 z" fill="#FFC83D" stroke="#E09A00" stroke-width="1.5"/>',
      beanie: `<path d="M24 40 a26 22 0 0 1 52 0 z" fill="hsl(${h2} 80% 55%)"/><rect x="22" y="36" width="56" height="7" rx="3.5" fill="hsl(${h2} 70% 42%)"/><circle cx="50" cy="16" r="5" fill="#fff"/>`,
      sparkle: '<path d="M80 22 l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2 l5 -2 z M20 74 l1.5 3.5 l3.5 1.5 l-3.5 1.5 l-1.5 3.5 l-1.5 -3.5 l-3.5 -1.5 l3.5 -1.5 z" fill="#fff"/>'
    }[acc];
    return `<svg class="avatar" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h1} 85% 62%)"/><stop offset="1" stop-color="hsl(${h2} 85% 52%)"/></linearGradient><clipPath id="${id}c"><circle cx="50" cy="50" r="50"/></clipPath></defs><g clip-path="url(#${id}c)"><rect width="100" height="100" fill="url(#${id})"/>${head}${cheeks}${E}${M}${A}</g></svg>`;
  }
  const newSeed = () => Math.floor(Math.random() * 2 ** 31);
  /* cool default usernames: vibe + maths/ML noun */
  const NAME_A = ['Sleepy', 'Caffeinated', 'Chaotic', 'Lowkey', 'Cosmic', 'Spicy', 'Sneaky', 'Turbo', 'Vibing', 'Feral', 'Iconic', 'Unbothered', 'Galaxy-brain', 'Overfitted', 'Stochastic', 'Cozy'];
  const NAME_B = ['Sigmoid', 'Gradient', 'Eigenvalue', 'Tensor', 'Kernel', 'Neuron', 'Bayesian', 'Outlier', 'Epoch', 'Softmax', 'Transformer', 'Centroid', 'Hessian', 'p-value', 'Perceptron', 'Logit'];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const coolName = () => `${pick(NAME_A)} ${pick(NAME_B)}`;
  function profile() {
    const p = store.get(PROFILE_KEY, null) || {};
    if (!p.seed || !p.name) { p.seed = p.seed || newSeed(); p.name = p.name || coolName(); store.set(PROFILE_KEY, p); }
    return p;
  }

  const sectionsNav = document.getElementById('sections');
  const hdrRight = document.getElementById('hdr-right');
  function renderHeader(parts) {
    if (!catalog) return;
    sectionsNav.innerHTML = SECTIONS.map((s) => { const on = secOnFor(s, parts); return `<a href="${secHref(s)}"${s.ext ? ' target="_blank" rel="noopener"' : ''} class="sec-tab${on ? ' on' : ''}"${on ? ' aria-current="page"' : ''}><span aria-hidden="true">${s.icon}</span><span>${esc(s.label)}</span></a>`; }).join('');
    const p = profile(), sem = semOfRoute(parts);
    const grid = () => Array.from({ length: 8 }, newSeed).map((s) => `<button type="button" class="wm-av" data-seed="${s}" title="Use this avatar">${avatarSVG(s, 46)}</button>`).join('');
    hdrRight.innerHTML = `<div class="who">
      <label class="sem-pick" title="Semester"><span class="visually-hidden">Semester</span>
        <select id="sem-select">${catalog.semesters.map((s) => `<option value="${esc(s.id)}"${s === sem ? ' selected' : ''}>${esc(s.title)}</option>`).join('')}</select></label>
      <button type="button" class="who-btn" id="who-btn" aria-haspopup="true" aria-expanded="false" aria-controls="who-menu" title="Profile">${avatarSVG(p.seed, 32)}<span class="who-name">${esc(p.name)}</span><span class="who-caret" aria-hidden="true">▾</span></button>
      <div class="who-menu" id="who-menu" hidden>
        <div class="wm-head"><span class="wm-big">${avatarSVG(p.seed, 64)}</span>
          <div class="wm-id"><span class="wm-namerow"><input class="wm-name" id="wm-name" value="${esc(p.name)}" maxlength="24" aria-label="Your username"><button type="button" class="wm-dice" id="wm-dice" title="Give me a random cool name" aria-label="Random username">🎲</button></span><span class="wm-sem">${esc(sem.title)}</span></div></div>
        <div class="wm-label">Pick an avatar</div>
        <div class="wm-grid" id="wm-grid">${grid()}</div>
        <div class="wm-foot"><button type="button" class="btn" id="wm-shuffle">🎲 Shuffle</button><span class="muted small">Saved in this browser</span></div>
      </div></div>`;
    const btn = hdrRight.querySelector('#who-btn'), menuEl = hdrRight.querySelector('#who-menu');
    const setOpen = (o) => { menuEl.hidden = !o; btn.setAttribute('aria-expanded', String(o)); };
    btn.addEventListener('click', (e) => { e.stopPropagation(); setOpen(menuEl.hidden); });
    menuEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const av = e.target.closest('.wm-av');
      if (av) { store.set(PROFILE_KEY, { ...profile(), seed: +av.dataset.seed }); renderHeader(parts); hdrRight.querySelector('#who-btn').click(); }
      if (e.target.closest('#wm-shuffle')) hdrRight.querySelector('#wm-grid').innerHTML = grid();
      if (e.target.closest('#wm-dice')) { const n = coolName(); store.set(PROFILE_KEY, { ...profile(), name: n }); hdrRight.querySelector('#wm-name').value = n; hdrRight.querySelector('.who-name').textContent = n; }
    });
    hdrRight.querySelector('#wm-name').addEventListener('input', (e) => {
      const name = e.target.value.trim() || profile().name;
      store.set(PROFILE_KEY, { ...profile(), name });
      hdrRight.querySelector('.who-name').textContent = name;
    });
    hdrRight.querySelector('#sem-select').addEventListener('change', (e) => {
      store.set(SEM_KEY, e.target.value);
      if (catalog.semesters.some((x) => x.id === parts[0])) location.hash = `#/${e.target.value}`; else route();
    });
  }
  document.addEventListener('click', () => { const m = document.getElementById('who-menu'); if (m && !m.hidden) { m.hidden = true; document.getElementById('who-btn')?.setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { const m = document.getElementById('who-menu'); if (m && !m.hidden) { m.hidden = true; document.getElementById('who-btn')?.focus(); } } });

  /* ---------- section pages ---------- */
  const SECTION_INTRO = {
    research: 'Papers worth reading: what each one is about, and the chapter it connects to.'
  };
  function sectionHero(id, sem) {
    const s = SECTIONS.find((x) => x.id === id);
    return `<section class="sec-hero"><span class="sec-hero-icon" aria-hidden="true">${s.icon}</span>
      <div><p class="eyebrow">${esc(sem.title)}${sem.subtitle ? ` · ${esc(sem.subtitle)}` : ''}</p><h1 class="room-title">${esc(s.label)}</h1>
      <p class="muted">${esc(SECTION_INTRO[id] || '')}</p></div></section>`;
  }
  function emptyHTML(sem, what) {
    const other = catalog.semesters.filter((s) => s !== sem && s.courses.length);
    return `<div class="empty-card"><span class="empty-icon" aria-hidden="true">🗂️</span><div><h3>No ${esc(what)} for ${esc(sem.title)} yet</h3>
      <p class="muted">They will show up here as soon as they are added.${other.length ? ' Switch semester to see earlier work:' : ''}</p>
      ${other.map((s) => `<button type="button" class="btn" data-sem="${esc(s.id)}">Open ${esc(s.title)}</button>`).join(' ')}</div></div>`;
  }
  function wireEmpty() {
    app.querySelectorAll('.empty-card [data-sem]').forEach((b) => b.addEventListener('click', () => { store.set(SEM_KEY, b.dataset.sem); if (location.hash.startsWith('#/sem')) location.hash = `#/${b.dataset.sem}`; else route(); }));
  }
  function paperCard(sem, c, ch) {
    const ready = ch.file && !ch.comingSoon;
    const s = ready ? P.score(`${sem.id}/${c.id}/${ch.id}`, chapterCache[ch.file]) : 0;
    const inner = `<span class="ch-top"><span class="ch-num">✎</span>${status(s, ready)}</span>
      ${ch.label ? `<span class="ch-label-row"><span class="ch-label">${esc(ch.label)}</span></span>` : ''}
      <span class="ch-title">${esc(ch.title)}</span>${ch.blurb ? `<span class="ch-blurb">${esc(ch.blurb)}</span>` : ''}
      ${ready ? `<span class="ch-foot"><span class="bar"><span style="width:${Math.round(s * 100)}%"></span></span>${stars(s)}</span>` : ''}`;
    return ready ? `<a class="chapter-card" style="--door:${courseColor(c)}" href="#/${sem.id}/${c.id}/${ch.id}/lesson">${inner}</a>` : `<div class="chapter-card soon">${inner}</div>`;
  }
  /* load the given chapters once; redraw a single time when they have all arrived */
  function warm(chs, again) {
    const todo = chs.filter((ch) => ch.file && !ch.comingSoon && !chapterCache[ch.file]);
    if (todo.length) Promise.allSettled(todo.map((ch) => loadChapter(ch))).then(again);
  }

  const tabEmpty = (what, tip) => `<div class="empty-card"><span class="empty-icon" aria-hidden="true">🗂️</span><div><h3>No ${esc(what)} for this course yet</h3><p class="muted">${esc(tip)}</p></div></div>`;
  const TAB_INTRO = {
    papers: 'Past end-sem and comprehensive papers for this course. Open one to see its questions and full solutions.',
    mocks: 'Sit a paper against the clock. Use the exam timer for any paper, or open a ready-made timed mock.',
    visuals: 'Every interactive lab and animation in this course, in one place. Play with it here or open it inside its chapter.'
  };
  const tabIntro = (tab) => `<p class="section-intro tab-intro">${esc(TAB_INTRO[tab])}</p>`;

  function viewCoursePapers(sem, course) {
    courseTabCrumbs(sem, course, 'papers');
    const chs = coursePapers(course);
    app.innerHTML = `${courseBannerHTML(sem, course)}${courseTabsHTML(sem, course, 'papers')}${tabIntro('papers')}
      ${chs.length ? `<section class="dash-section">${(course.groupIntros || {})['Exam hall'] ? `<p class="section-intro">${md(course.groupIntros['Exam hall'])}</p>` : ''}
        <div class="chapter-grid">${chs.map((ch) => paperCard(sem, course, ch)).join('')}</div></section>` : tabEmpty('previous papers', 'Past papers show up here as soon as they are added.')}`;
    warm(chs, () => { if (location.hash === `#/${sem.id}/${course.id}/papers`) viewCoursePapers(sem, course); });
  }

  /* exam timer: survives reloads (end time kept in localStorage); chime at 10 min left, bell at 0 */
  const TKEY = 'classroom.mockTimer';
  let timerTick = null;
  function tone(freqs, dur) {
    try {
      const ac = tone.ac || (tone.ac = new (window.AudioContext || window.webkitAudioContext)());
      freqs.forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain(), t0 = ac.currentTime + i * dur;
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(g).connect(ac.destination); o.start(t0); o.stop(t0 + dur);
      });
    } catch (e) { /* no audio: the clock still turns red */ }
  }
  const hms = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  function timerHTML() {
    const presets = [[30, '30 min'], [60, '1 h'], [90, '1 h 30'], [120, '2 h'], [150, '2 h 30'], [180, '3 h']];
    return `<section class="mock-timer" aria-label="Exam timer">
      <div class="mt-left"><h2 class="cork-title">Exam timer</h2>
        <p class="muted">Pick the paper length, press Start and write. A chime plays at 10 minutes left and a bell at the end. It keeps counting if you reload the page.</p>
        <div class="mt-presets">${presets.map(([m, l]) => `<button type="button" class="mt-preset" data-min="${m}">${l}</button>`).join('')}
          <label class="mt-custom">Custom <input type="number" min="1" max="600" step="1" id="mt-min" aria-label="Minutes"> min</label></div></div>
      <div class="mt-right"><div class="mt-clock" id="mt-clock" aria-live="off">0:00:00</div>
        <div class="bar mt-bar"><span id="mt-bar"></span></div>
        <div class="mt-meta muted" id="mt-meta"></div>
        <div class="mt-btns"><button type="button" class="btn btn-chalk" id="mt-start">Start</button><button type="button" class="btn" id="mt-reset">Reset</button></div></div>
    </section>`;
  }
  function wireTimer() {
    const read = () => ({ total: 9000, left: 9000, endAt: null, chimed: false, rang: false, ...(store.get(TKEY, null) || {}) });
    const save = (st) => store.set(TKEY, st);
    const remaining = (st) => (st.endAt ? Math.max(0, Math.round((st.endAt - Date.now()) / 1000)) : st.left);
    const $ = (id) => document.getElementById(id);
    const paint = () => {
      const st = read(), rem = remaining(st);
      if (!$('mt-clock')) return;
      $('mt-clock').textContent = hms(rem);
      $('mt-clock').classList.toggle('low', rem <= 600 && rem > 0);
      $('mt-clock').classList.toggle('done', rem === 0);
      $('mt-bar').style.width = `${st.total ? Math.round((1 - rem / st.total) * 1000) / 10 : 0}%`;
      $('mt-meta').textContent = rem === 0 ? 'Time is up. Pens down.' : `Elapsed ${hms(st.total - rem)} of ${hms(st.total)}`;
      $('mt-start').textContent = st.endAt ? 'Pause' : rem < st.total ? 'Resume' : 'Start';
      $('mt-min').value = Math.round(st.total / 60);
      document.querySelectorAll('.mt-preset').forEach((b) => b.classList.toggle('on', +b.dataset.min * 60 === st.total));
      if (st.endAt && rem <= 600 && !st.chimed) { st.chimed = true; save(st); tone([880, 1320], 0.35); }
      if (st.endAt && rem === 0 && !st.rang) { st.rang = true; st.left = 0; st.endAt = null; save(st); tone([660, 880, 660, 880, 660], 0.45); }
    };
    const setTotal = (min) => { const st = read(); if (st.endAt) return; const t = Math.max(1, Math.min(600, Math.round(min))) * 60; save({ total: t, left: t, endAt: null, chimed: false, rang: false }); paint(); };
    document.querySelectorAll('.mt-preset').forEach((b) => b.addEventListener('click', () => setTotal(+b.dataset.min)));
    $('mt-min').addEventListener('change', (e) => setTotal(+e.target.value || 1));
    $('mt-start').addEventListener('click', () => {
      const st = read();
      if (st.endAt) { st.left = remaining(st); st.endAt = null; } else if (remaining(st) > 0) { st.endAt = Date.now() + st.left * 1000; tone([660], 0.15); }
      save(st); paint();
    });
    $('mt-reset').addEventListener('click', () => { const st = read(); save({ total: st.total, left: st.total, endAt: null, chimed: false, rang: false }); paint(); });
    paint();
    timerTick = setInterval(paint, 500);
  }
  function viewCourseMocks(sem, course) {
    courseTabCrumbs(sem, course, 'mocks');
    const mocks = course.mocks || [], practice = coursePractice(course);
    app.innerHTML = `${courseBannerHTML(sem, course)}${courseTabsHTML(sem, course, 'mocks')}${tabIntro('mocks')}${timerHTML()}
      ${mocks.length ? `<section class="dash-section"><div class="section-head"><h2 class="cork-title">Timed mocks</h2><span class="muted">${mocks.length} ${mocks.length === 1 ? 'mock' : 'mocks'}</span></div>${mocksHTML(mocks)}</section>` : ''}
      ${practice.length ? `<section class="dash-section"><div class="section-head"><h2 class="cork-title">Try it on your own</h2><span class="muted">${practice.length} ${practice.length === 1 ? 'paper' : 'papers'}</span></div>
        <p class="section-intro">${md((course.groupIntros || {})['Try it on your own'] || 'Practice papers to sit with the timer above, then check the full solutions.')}</p>
        <div class="chapter-grid">${practice.map((ch) => paperCard(sem, course, ch)).join('')}</div></section>` : ''}
      ${mocks.length || practice.length ? '' : tabEmpty('mock tests', 'Use the timer above with any previous paper until mocks are added.')}`;
    wireTimer();
    warm(practice, () => { if (location.hash === `#/${sem.id}/${course.id}/mocks`) viewCourseMocks(sem, course); });
  }

  /* sem.research: [{ title, authors, year, venue, href, course (course id), note, list, num, tag, pre: [href, label], chapter: [hash, label] }]
     papers that share a "list" are grouped under one heading; catalog.researchLists[list] gives its intro and source */
  function viewResearch(sem) {
    const list = [...(catalog.research || []), ...(sem.research || [])]; // catalog.research: reading lists shown in every semester
    const byId = Object.fromEntries(catalog.semesters.flatMap((s) => s.courses).map((c) => [c.id, c]));
    const card = (r) => { const c = byId[r.course]; return `<article class="res-card"${c ? ` style="--door:${courseColor(c)}"` : ''}>
        <div class="res-top">${r.num ? `<span class="res-num">${r.num}</span>` : ''}${r.tag ? `<span class="res-tag">${esc(r.tag)}</span>` : ''}${c ? `<span class="res-course">${esc(c.short || c.code || c.title)}</span>` : ''}</div>
        <h3>${r.href ? `<a href="${esc(r.href)}" target="_blank" rel="noopener">${esc(r.title)}</a>` : esc(r.title)}</h3>
        <p class="res-meta">${esc([r.authors, r.venue, r.year].filter(Boolean).join(' · '))}</p>
        ${r.note ? `<p class="res-note">${md(r.note)}</p>` : ''}
        <div class="res-links">${r.pre ? `<a class="res-pre" href="${esc(r.pre[0])}" target="_blank" rel="noopener">▶ ${esc(r.pre[1])}</a>` : ''}${r.href ? `<a href="${esc(r.href)}" target="_blank" rel="noopener">📄 Read on arXiv</a>` : ''}${r.chapter ? `<a href="${esc(r.chapter[0])}">📚 ${esc(r.chapter[1])}</a>` : ''}</div></article>`; };
    /* quest mode: papers become ranked quests (E to S); clearing one earns XP, saved in this browser */
    const QKEY = 'classroom.quests';
    const cleared = () => { try { return JSON.parse(localStorage.getItem(QKEY)) || {}; } catch (e) { return {}; } };
    const RANKS = [['E', 'Rookie'], ['D', 'Apprentice'], ['C', 'Adept'], ['B', 'Elite'], ['A', 'Master'], ['S', 'Legend']];
    const statusHTML = (items) => {
      const done = cleared(), xp = items.reduce((s, r) => s + (done[r.href] ? r.xp || 0 : 0), 0), total = items.reduce((s, r) => s + (r.xp || 0), 0);
      const n = items.filter((r) => done[r.href]).length, lvl = 1 + Math.floor(xp / 100);
      const top = RANKS.filter(([k]) => items.some((r) => r.rank === k && done[r.href])).pop();
      const title = n === items.length ? 'S-rank Legend' : top ? `${top[0]}-rank ${top[1]}` : 'Unranked';
      return `<div class="q-status" role="status"><div class="q-st-head"><span class="q-st-tag">STATUS</span><span class="q-st-name">${esc(profile().name)}</span></div>
        <div class="q-st-grid"><div><small>Level</small><b>${lvl}</b></div><div><small>Title</small><b>${esc(title)}</b></div><div><small>Quests cleared</small><b>${n} / ${items.length}</b></div></div>
        <div class="q-xp"><span style="width:${total ? Math.round(xp / total * 100) : 0}%"></span></div><p class="q-xp-l">${xp} / ${total} XP</p></div>`;
    };
    const questCard = (r, items) => { const c = byId[r.course], done = cleared()[r.href];
      const needs = (r.needs || []).map((k) => items.find((x) => x.num === k)).filter(Boolean);
      const ready = needs.every((x) => cleared()[x.href]);
      return `<article class="q-card rk-${esc(r.rank)}${done ? ' cleared' : ''}${!ready && !done ? ' warn' : ''}">
        <div class="q-rank" aria-label="Rank ${esc(r.rank)}">${esc(r.rank)}</div>
        <div class="q-body"><div class="res-top"><span class="q-no">Quest ${r.num}</span>${r.tag ? `<span class="res-tag">${esc(r.tag)}</span>` : ''}${c ? `<span class="res-course">${esc(c.short || c.code || c.title)}</span>` : ''}<span class="q-reward">+${r.xp} XP</span></div>
        <h3><a href="${esc(r.href)}" target="_blank" rel="noopener">${esc(r.title)}</a></h3>
        <p class="res-meta">${esc([r.authors, r.venue, r.year].filter(Boolean).join(' · '))}</p>
        ${r.why ? `<p class="q-why"><b>Why ${esc(r.rank)}-rank:</b> ${md(r.why)}</p>` : ''}
        ${r.note ? `<p class="res-note">${md(r.note)}</p>` : ''}
        ${needs.length ? `<p class="q-needs">${ready ? '🔓' : '🔒'} Recommended first: ${needs.map((x) => `Quest ${x.num}${cleared()[x.href] ? ' ✓' : ''}`).join(', ')}</p>` : ''}
        <p class="q-skill">✨ Skill unlocked: <b>${esc(r.skill || '')}</b></p>
        ${r.videos?.length ? `<div class="q-vids"><span class="q-vids-h">🎬 Watch</span>${r.videos.map((v) => `<a href="${esc(v.href)}" target="_blank" rel="noopener">▶ ${esc(v.title)}</a>`).join('')}</div>` : ''}
        <div class="res-links">${r.pre ? `<a class="res-pre" href="${esc(r.pre[0])}" target="_blank" rel="noopener">▶ ${esc(r.pre[1])}</a>` : ''}<a href="${esc(r.href)}" target="_blank" rel="noopener">📄 Read on arXiv</a>${r.chapter ? `<a href="${esc(r.chapter[0])}">📚 ${esc(r.chapter[1])}</a>` : ''}
          <button type="button" class="q-clear" data-q="${esc(r.href)}" aria-pressed="${done ? 'true' : 'false'}">${done ? '✅ Cleared' : '⚔️ Mark as cleared'}</button></div></div></article>`; };
    const questHTML = (items) => `${statusHTML(items)}${RANKS.filter(([k]) => items.some((r) => r.rank === k)).map(([k, name]) => `<div class="q-gate rk-${k}"><span class="q-gate-badge">${k}</span><h3>${k}-rank gate <span class="muted">· ${name}</span></h3></div>
      <div class="q-list">${items.filter((r) => r.rank === k).map((r) => questCard(r, items)).join('')}</div>`).join('')}`;
    const groups = []; list.forEach((r) => { const k = r.list || ''; let g = groups.find((x) => x.k === k); if (!g) groups.push(g = { k, items: [] }); g.items.push(r); });
    const meta = catalog.researchLists || {};
    app.innerHTML = `${sectionHero('research', sem)}
      ${list.length ? groups.map((g) => `<section class="res-group">${g.k ? `<div class="section-head"><h2>${esc(g.k)}</h2>${meta[g.k]?.by ? `<span class="muted">list by ${esc(meta[g.k].by)}${meta[g.k].mode === 'quest' ? ', ranked by difficulty' : ''}</span>` : ''}</div>${meta[g.k]?.intro ? `<p class="section-intro">${md(meta[g.k].intro)}</p>` : ''}` : ''}
        ${meta[g.k]?.mode === 'quest' ? `<div class="q-wrap" data-list="${esc(g.k)}">${questHTML(g.items)}</div>` : `<div class="res-grid">${g.items.map(card).join('')}</div>`}</section>`).join('') : emptyHTML(sem, 'research papers')}`;
    wireEmpty();
    app.querySelectorAll('.q-wrap').forEach((w) => w.addEventListener('click', (e) => {
      const b = e.target.closest('.q-clear'); if (!b) return;
      const d = cleared(), k = b.dataset.q, items = groups.find((g) => g.k === w.dataset.list).items, before = statusHTML(items);
      if (d[k]) delete d[k]; else d[k] = Date.now();
      localStorage.setItem(QKEY, JSON.stringify(d));
      const y = window.scrollY; w.innerHTML = questHTML(items); window.scrollTo(0, y);
      if (d[k]) { const r = items.find((x) => x.href === k); const lvlUp = before.match(/<b>(\d+)<\/b>/)[1] !== statusHTML(items).match(/<b>(\d+)<\/b>/)[1];
        confetti(lvlUp ? 80 : 46); toast(Object.keys(d).length >= items.length ? 'All quests cleared. S-rank Legend 👑' : lvlUp ? `LEVEL UP! +${r.xp} XP ⬆️` : `Quest cleared! +${r.xp} XP ⚔️`); }
    }));
  }

  /* every lab and interactive lesson widget of the semester (static figures are left out) */
  const STATIC_WIDGETS = new Set(['plot-figure', 'tree-figure']);
  async function viewCourseVisuals(sem, course) {
    courseTabCrumbs(sem, course, 'visuals');
    const head = `${courseBannerHTML(sem, course)}${courseTabsHTML(sem, course, 'visuals')}${tabIntro('visuals')}`;
    const here = `#/${sem.id}/${course.id}/visuals`;
    app.innerHTML = `${head}<div class="loading">Gathering the visualisations…</div>`;
    const items = [];
    const chs = course.chapters.filter((ch) => ch.file && !ch.comingSoon);
    await Promise.allSettled(chs.map((ch) => loadChapter(ch)));
    if (location.hash !== here) return;
    for (const ch of chs) {
      const d = chapterCache[ch.file]; if (!d) continue;
      (d.labs || []).forEach((l) => items.push({ ch, kind: 'Lab bench', title: l.title, intro: l.intro, widget: l.widget, config: l.config, href: `#/${sem.id}/${course.id}/${ch.id}/lab` }));
      (d.lesson || []).forEach((b, i) => {
        const walk = (blocks) => (blocks || []).forEach((x) => {
          if (x.type === 'widget' && x.widget && !STATIC_WIDGETS.has(x.widget)) items.push({ ch, kind: 'In the lesson', title: x.title || b.title || ch.title, intro: x.caption || '', widget: x.widget, config: x.config, href: `#/${sem.id}/${course.id}/${ch.id}/lesson/${i}` });
          if (x.type === 'tabs') x.tabs.forEach((t) => walk(t.blocks));
        });
        walk(b.blocks);
      });
    }
    app.innerHTML = `${head}
      ${items.length ? `<div class="vis-grid">${items.map((x, k) => `<article class="vis-card" style="--door:${courseColor(course)}">
          <div class="vis-top"><span class="vis-kind">${esc(x.kind)}</span><span class="vis-course">${esc(x.ch.label || x.ch.title)}</span></div>
          <h3>${md(x.title)}</h3>${x.intro ? `<p class="muted small">${md(x.intro)}</p>` : ''}
          <div class="vis-btns"><button type="button" class="btn btn-chalk" data-play="${k}">▶ Play here</button><a class="btn" href="${x.href}">Open in chapter →</a></div>
          <div class="vis-slot" hidden></div></article>`).join('')}</div>` : tabEmpty('visualisations', 'Labs and animations from the chapters show up here.')}`;
    app.querySelectorAll('[data-play]').forEach((b) => b.addEventListener('click', () => {
      const card = b.closest('.vis-card'), slot = card.querySelector('.vis-slot'), x = items[+b.dataset.play];
      if (!slot.dataset.mounted) { slot.dataset.mounted = '1'; slot.hidden = false; try { Widgets.mount(x.widget, slot, x.config); } catch (e) { slot.textContent = 'This one only works inside its chapter.'; } }
      else slot.hidden = !slot.hidden;
      card.classList.toggle('open', !slot.hidden);
      b.textContent = slot.hidden ? '▶ Play here' : '✕ Close';
    }));
  }

  /* the elective planning board (electives/board.html, a standalone page) shown in a frame */
  function viewElectives() {
    app.innerHTML = `<section class="elective-frame">
      <div class="ef-bar"><span class="muted small">Sem II–IV plan: NLP track + Cyber Security. Drag cards between columns; your board is saved in this browser.</span>
        <a class="btn" href="electives/board.html" target="_blank" rel="noopener">Open full screen ↗</a></div>
      <iframe src="electives/board.html" title="AI/ML elective board" scrolling="no"></iframe></section>`;
  }
  /* the board reports its full height; the frame grows to fit, so the page scrolls instead of the frame */
  window.addEventListener('message', (e) => {
    const h = e.data && e.data.electiveBoardHeight, f = app.querySelector('.elective-frame iframe');
    if (f && h > 0 && e.source === f.contentWindow) f.style.height = `${h}px`;
  });

  function viewSection(id, sub) {
    const sem = selectedSem();
    setCrumbs([{ label: 'Home', href: '#/' }, { label: SECTIONS.find((s) => s.id === id).label }]);
    setTitle(SECTIONS.find((s) => s.id === id).label);
    if (id === 'electives') return viewElectives();
    return viewResearch(sem);
  }

  /* ---------- router ---------- */
  let keyHandler = null;
  document.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    keyHandler && keyHandler(e);
  });

  /* ---------- left navigation: semesters › courses › chapters ---------- */
  const sideNav = document.getElementById('side-nav');
  const navToggle = document.getElementById('nav-toggle');
  const scrim = document.getElementById('nav-scrim');
  const NAV_KEY = 'classroom.navOpen';
  const isWide = () => window.matchMedia('(min-width: 1100px)').matches;
  /* wide screens: a column that stays open (remembered); narrow screens: a drawer over the page */
  function setNav(open, remember) {
    const wide = isWide();
    document.body.classList.toggle('nav-open', open && wide);
    document.body.classList.toggle('nav-drawer', open && !wide);
    scrim.hidden = !(open && !wide);
    navToggle.setAttribute('aria-expanded', String(open));
    if (remember && wide) store.set(NAV_KEY, open);
  }
  const navIsOpen = () => document.body.classList.contains('nav-open') || document.body.classList.contains('nav-drawer');
  navToggle.addEventListener('click', () => setNav(!navIsOpen(), true));
  scrim.addEventListener('click', () => setNav(false));
  sideNav.addEventListener('click', (e) => { if (e.target.closest('a') && !isWide()) setNav(false); });
  window.matchMedia('(min-width: 1100px)').addEventListener('change', () => setNav(isWide() && store.get(NAV_KEY, true)));
  setNav(isWide() && store.get(NAV_KEY, true));

  /* Side-nav order: pages with a `group` (exam day, papers) first, as in the catalog; then the
     lectures under the course's topic headers (biggest combined weightage first), like the course page. */
  function sideNavOrder(c) {
    const topics = c.topics || [];
    if (!topics.length) return c.chapters;
    const byId = Object.fromEntries(c.chapters.map((x) => [x.id, x]));
    const out = c.chapters.filter((x) => x.group);
    const groups = topics.map((t) => {
      const chs = t.chapters.map((id) => byId[id]).filter(Boolean);
      const marks = chs.reduce((a, x) => a + (x.weight?.marks || 0), 0);
      const outOf = chs.find((x) => x.weight?.outOf)?.weight.outOf || 0;
      return { t, chs, marks, outOf };
    }).filter((g) => g.chs.length).sort((a, b) => b.marks - a.marks);
    groups.forEach((g) => {
      const nums = g.chs.map((x) => x.number).filter((n) => n != null);
      const range = nums.length > 1 && nums[nums.length - 1] - nums[0] === nums.length - 1 ? `L${nums[0]}–${nums[nums.length - 1]}` : 'L' + nums.join(', ');
      out.push({ topicHead: g.t.name, meta: `${range}${g.outOf ? ` · ${g.marks}/${g.outOf}` : ''}`,
        tip: `${g.t.name}: Lectures ${nums.join(', ')}${g.outOf ? ` · ${g.marks} of ${g.outOf} marks in the last ${String(g.t.papers || '').match(/of\s*(\d+)/)?.[1] || 3} papers` : ''}` });
      out.push(...g.chs);
    });
    const inTopic = new Set(topics.flatMap((t) => t.chapters));
    out.push(...c.chapters.filter((x) => !x.group && !inTopic.has(x.id)));
    return out;
  }

  function renderSideNav(parts) {
    if (!catalog) return;
    const [semId, courseId, chId] = parts;
    const sem = semOfRoute(parts);
    sideNav.innerHTML = `<div class="sn-sections">${SECTIONS.filter((x) => !x.noSide).map((x) => `<a class="sn-home${secOnFor(x, parts) ? ' on' : ''}" href="${secHref(x)}"><span aria-hidden="true">${x.icon}</span> ${esc(x.label)}</a>`).join('')}</div>
        <div class="sn-sem">${esc(sem.title)}${sem.current ? liveBadge() : ''}</div>
        ${sem.courses.length ? '' : '<p class="sn-empty">No courses added yet.</p>'}
        ${sem.courses.map((c) => {
          const here = sem.id === semId && c.id === courseId;
          return `<details class="sn-course"${here || !courseId ? ' open' : ''}>
            <summary title="Show or hide the chapters"><span class="sn-dot" style="--door:${esc(c.color || '#C2551A')}"></span>
              <span class="sn-name${here ? ' here' : ''}">${esc(c.title)}</span><span class="sn-caret" aria-hidden="true">▾</span></summary>
            <ol><li class="sn-acad"><a href="#/${sem.id}/${c.id}" class="sn-overview${here && !chId ? ' on' : ''}"${here && !chId ? ' aria-current="page"' : ''}><span class="sn-num" aria-hidden="true">📚</span><span>Academics</span></a>
              <ol class="sn-sub">${sideNavOrder(c).filter((ch) => ch.topicHead || !(isPaperGroup(ch.group) || isPracticeGroup(ch.group))).map((ch) => {
              if (ch.topicHead) return `<li class="sn-topic" title="${esc(ch.tip)}"><span class="sn-topic-name">${esc(ch.topicHead)}</span><span class="sn-topic-meta">${esc(ch.meta)}</span></li>`;
              const ready = ch.file && !ch.comingSoon;
              /* side nav shows just the number: "Lecture 11" → "11" */
              const label = (ch.label || (ch.number != null ? `${ch.number}` : '')).replace(/^Lecture\s+/, '');
              const inner = `<span class="sn-num">${esc(ch.group ? '✎' : label)}</span><span>${esc(ch.group ? `${ch.label || ''} ${ch.title}`.trim() : ch.title)}</span>`;
              return `<li>${ready
                ? `<a href="#/${sem.id}/${c.id}/${ch.id}/lesson" class="${here && ch.id === chId ? 'on' : ''}"${here && ch.id === chId ? ' aria-current="page"' : ''}>${inner}</a>`
                : `<span class="sn-soon" title="Coming soon">${inner}</span>`}</li>`;
            }).join('')}</ol></li>${COURSE_TABS.filter((t) => t.id).map((t) => `<li><a href="#/${sem.id}/${c.id}/${t.id}" class="sn-tab${here && chId === t.id ? ' on' : ''}"${here && chId === t.id ? ' aria-current="page"' : ''}><span class="sn-num" aria-hidden="true">${t.icon}</span><span>${esc(t.label)}</span></a></li>`).join('')}</ol>
          </details>`;
        }).join('')}`;
    sideNav.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }

  /* ---------- floating "on this page" button ---------- */
  const pageNav = document.getElementById('page-nav');
  const fab = document.getElementById('page-nav-fab');
  const menu = document.getElementById('page-nav-menu');
  const HEADINGS = '.room-title, .wt-title, .cork-title, .chalk-title, .chalk-h, .tab-subhead, .notebook > h3, .exam-head';
  function pageHeadings() {
    return [...app.querySelectorAll(HEADINGS)].filter((h) => h.offsetParent !== null && !h.closest('.lab, .widget-slot'));
  }
  function updateFab() {
    pageNav.hidden = document.documentElement.scrollHeight < window.innerHeight * 1.4;
    if (pageNav.hidden) closeMenu();
  }
  function closeMenu() { menu.hidden = true; fab.setAttribute('aria-expanded', 'false'); }
  function openMenu() {
    const hs = pageHeadings();
    const current = hs.filter((h) => h.getBoundingClientRect().top < 140).pop();
    menu.innerHTML = `<div class="pn-head">On this page</div>
      <button type="button" role="menuitem" data-go="top">↑ Top of page</button>
      ${hs.map((h, i) => {
        const nb = h.closest('.notebook');
        const prefix = nb ? `${nb.querySelector('.nb-num')?.textContent || ''} · ` : '';
        const text = (prefix + h.textContent).replace(/\s+/g, ' ').trim();
        const sub = h.matches('.chalk-h, .notebook > h3') ? ' sub' : '';
        return `<button type="button" role="menuitem" class="pn-item${sub}${h === current ? ' on' : ''}" data-go="${i}">${esc(text.length > 80 ? text.slice(0, 78) + '…' : text)}</button>`;
      }).join('')}
      <button type="button" role="menuitem" data-go="bottom">↓ Bottom of page</button>`;
    menu.hidden = false; fab.setAttribute('aria-expanded', 'true');
    menu.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    menu.onclick = (e) => {
      const b = e.target.closest('[data-go]'); if (!b) return;
      const go = b.dataset.go;
      if (go === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
      else if (go === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
      else {
        const h = hs[+go];
        h.closest('details:not([open])')?.setAttribute('open', '');
        h.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      closeMenu();
    };
  }
  fab.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
  document.addEventListener('click', (e) => { if (!menu.hidden && !pageNav.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!menu.hidden) { closeMenu(); fab.focus(); } else if (document.body.classList.contains('nav-drawer')) setNav(false);
  });
  window.addEventListener('resize', updateFab);
  /* tabs, reveals and quizzes change the page height without a route change */
  new MutationObserver(() => requestAnimationFrame(updateFab)).observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open'] });

  async function route() {
    keyHandler = null;
    closeMenu();
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
    try {
      await loadCatalog();
      const [semId, courseId, chId, tab, sub] = parts;
      if (timerTick) { clearInterval(timerTick); timerTick = null; }
      if (catalog.semesters.some((x) => x.id === semId)) store.set(SEM_KEY, semId);
      if (!semId) return viewLanding();
      if (!courseId && catalog.semesters.some((x) => x.id === semId)) return viewHome(catalog.semesters.find((x) => x.id === semId));
      if (SECTION_IDS.includes(semId)) return viewSection(semId, courseId);
      /* old links: #/papers/<course>, #/mocks, #/visuals → the course tab (or Academics) */
      if (COURSE_TAB_IDS.includes(semId)) {
        const c = courseId && catalog.semesters.flatMap((x) => x.courses.map((cc) => ({ x, cc }))).find((y) => y.cc.id === courseId);
        location.replace(c ? `#/${c.x.id}/${c.cc.id}/${semId}` : '#/'); return;
      }
      const { sem, course, ch } = find(semId, courseId, chId);
      if (!sem || !course) return viewLanding();
      if (!chId) return viewCourse(sem, course);
      if (chId === 'papers') return viewCoursePapers(sem, course);
      if (chId === 'mocks') return viewCourseMocks(sem, course);
      if (chId === 'visuals') return viewCourseVisuals(sem, course);
      if (!ch || !ch.file || ch.comingSoon) return viewCourse(sem, course);
      await viewChapter(sem, course, ch, tab || 'lesson', sub);
    } catch (err) {
      console.error(err); viewError(err);
    } finally {
      window.scrollTo({ top: 0 });
      renderHeader(parts);
      renderSideNav(parts);
      updateFab();
    }
  }

  /* two-click reset (no browser dialogs: they are blocked in some embeds) */
  const resetBtn = document.getElementById('reset-progress');
  let resetArmed = null;
  resetBtn.addEventListener('click', () => {
    if (!resetArmed) {
      resetBtn.textContent = 'Click again to wipe all stars, cards and quiz scores';
      resetArmed = setTimeout(() => { resetArmed = null; resetBtn.textContent = 'Reset my progress'; }, 4000);
      return;
    }
    clearTimeout(resetArmed); resetArmed = null;
    progress = {}; store.remove(PKEY);
    resetBtn.textContent = 'Progress cleared ✓';
    setTimeout(() => { resetBtn.textContent = 'Reset my progress'; }, 2500);
    route();
  });
  window.addEventListener('hashchange', route);
  route();

  /* ---------- floating quick-reference card: trig values, angles from cos, roots, small formulas ---------- */
  (function quickRef() {
    const trig = [
      ['0°', '0', '1', '0'], ['30°', '1/2', '√3/2 ≈ 0.866', '1/√3 ≈ 0.577'], ['45°', '1/√2 ≈ 0.707', '1/√2 ≈ 0.707', '1'],
      ['60°', '√3/2 ≈ 0.866', '1/2', '√3 ≈ 1.732'], ['90°', '1', '0', '–'], ['120°', '√3/2', '−1/2', '−√3'],
      ['135°', '1/√2', '−1/√2', '−1'], ['150°', '1/2', '−√3/2', '−1/√3'], ['180°', '0', '−1', '0'],
    ];
    const roots = [['√2', '1.4142'], ['√3', '1.7321'], ['√5', '2.2361'], ['√6', '2.4495'], ['√7', '2.6458'], ['√8 = 2√2', '2.8284'],
      ['√10', '3.1623'], ['√13', '3.6056'], ['√17', '4.1231'], ['√21', '4.5826'], ['1/√2', '0.7071'], ['1/√3', '0.5774']];
    const facts = [
      ['Angle between vectors', 'cos ω = ⟨x, y⟩ / (‖x‖‖y‖);  ⟨x, y⟩ = 0 ⇒ 90°'],
      ['Identity', 'sin²θ + cos²θ = 1'],
      ['2 × 2 determinant', 'det [[a, b], [c, d]] = ad − bc'],
      ['2 × 2 inverse', '(1/(ad − bc)) [[d, −b], [−c, a]]'],
      ['2 × 2 eigenvalues', 'λ² − (tr)λ + det = 0;  λ = tr/2 ± √((tr/2)² − det)'],
      ['Quadratic formula', 'x = (−b ± √(b² − 4ac)) / 2a'],
      ['Cross product', 'a × b = (a₂b₃ − a₃b₂, a₃b₁ − a₁b₃, a₁b₂ − a₂b₁)'],
      ['3 × 3 determinant', 'a(ei − fh) − b(di − fg) + c(dh − eg)'],
      ['Exponentials, logs', 'e ≈ 2.7183;  e^{0.1} ≈ 1.1052;  e^{−1} ≈ 0.3679;  ln 2 ≈ 0.6931'],
      ['Calculator mode', '**RAD** for calculus (Taylor, derivatives): sin 0.2 = 0.19867. DEG gives 0.00349 (that is sin 0.2°). Use DEG only for angles written with °.'],
      ['Sigmoid, tanh','σ(0) = 0.5, σ′ = σ(1 − σ);  tanh(0.5) ≈ 0.4621, tanh′ = 1 − tanh²'],
    ];
    const derivs = [
      ['xⁿ', 'n·xⁿ⁻¹'], ['c (constant)', '0'], ['eˣ', 'eˣ'], ['e^{ax}', 'a·e^{ax}'], ['aˣ', 'aˣ·ln a'],
      ['ln x', '1/x'], ['log_{a} x', '1/(x ln a)'], ['√x', '1/(2√x)'], ['1/x', '−1/x²'],
      ['sin x', 'cos x'], ['cos x', '−sin x'], ['tan x', 'sec²x = 1 + tan²x'],
      ['σ(x) = 1/(1 + e^{−x})', 'σ(x)(1 − σ(x))'], ['tanh x', '1 − tanh²x'], ['ReLU max(0, x)', '1 if x > 0, 0 if x < 0'],
    ];
    const rules = [
      ['Sum', '(f + g)′ = f′ + g′'], ['Product', '(fg)′ = f′g + fg′'], ['Quotient', '(f/g)′ = (f′g − fg′)/g²'],
      ['Chain', '(f(g(x)))′ = f′(g(x))·g′(x)'], ['Example', 'd/dx ln(1 + x²) = 2x/(1 + x²);  d/dx e^{x²} = 2x·e^{x²}'],
      ['Vector', '∇(aᵀx) = a;  ∇(xᵀx) = 2x;  ∇(xᵀAx) = (A + Aᵀ)x = 2Ax if A symmetric'],
      ['Least squares', '∇‖Ax − b‖² = 2Aᵀ(Ax − b)'],
    ];
    const box = document.createElement('div');
    box.className = 'qref';
    box.innerHTML = `
      <div class="qref-panel" id="qref-panel" role="dialog" aria-label="Quick reference" hidden>
        <div class="qref-head"><b>Quick reference</b><button type="button" class="qref-x" aria-label="Close">×</button></div>
        <h4>sin, cos, tan</h4>
        <table class="qref-t"><thead><tr><th>θ</th><th>sin</th><th>cos</th><th>tan</th></tr></thead>
          <tbody>${trig.map((r) => `<tr>${r.map((c, i) => `<${i ? 'td' : 'th'}>${esc(c)}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</tbody></table>
        <p class="qref-n">Angle from cos ω: 1 → 0°, 0.866 → 30°, 0.707 → 45°, 0.5 → 60°, 0 → 90°, −0.5 → 120°, −0.707 → 135°, −1 → 180°.</p>
        <h4>Derivatives</h4>
        <table class="qref-t"><thead><tr><th>f(x)</th><th>f′(x)</th></tr></thead>
          <tbody>${derivs.map(([a, b]) => `<tr><th>${md(a)}</th><td>${md(b)}</td></tr>`).join('')}</tbody></table>
        <dl class="qref-f">${rules.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${md(b)}</dd>`).join('')}</dl>
        <h4>Square roots</h4>
        <div class="qref-roots">${roots.map(([a, b]) => `<span><b>${esc(a)}</b> ${esc(b)}</span>`).join('')}</div>
        <h4>Small formulas</h4>
        <dl class="qref-f">${facts.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${md(b)}</dd>`).join('')}</dl>
      </div>
      <button type="button" class="qref-fab" aria-controls="qref-panel" aria-expanded="false" title="Quick reference: sin, cos, roots, small formulas">cos<span>√</span></button>`;
    document.body.appendChild(box);
    const panel = box.querySelector('.qref-panel'), btn = box.querySelector('.qref-fab');
    const set = (open) => { panel.hidden = !open; btn.setAttribute('aria-expanded', String(open)); };
    btn.addEventListener('click', () => set(panel.hidden));
    box.querySelector('.qref-x').addEventListener('click', () => set(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
    document.addEventListener('click', (e) => { if (!panel.hidden && !box.contains(e.target)) set(false); });
  })();
})();
