/* The Classroom: a static, content-driven study site.
   Routes (hash based, so it works on any static host incl. GitHub Pages):
     #/                                   dashboard: all semesters and courses
     #/<sem>/<course>                     a classroom: the course's syllabus board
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
  async function loadChapter(meta) {
    if (!meta.file) return null;
    if (!chapterCache[meta.file]) chapterCache[meta.file] = await getJSON(meta.file);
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
      <p><a class="btn btn-chalk" href="#/">Back to the dashboard</a></p></div></section>`;
  }

  /* helpers shared by the dashboard and course pages */
  const courseColor = (c) => esc(c.color || '#4318FF');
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

  /* Dashboard: every problem flagged `revisit` in any loaded chapter, so nothing pending is missed */
  function homePendingHTML(only) {
    const items = [];
    catalog.semesters.forEach((sem) => sem.courses.filter((c) => !only || c === only).forEach((c) => c.chapters.forEach((ch) => {
      const data = ch.file && chapterCache[ch.file];
      (data?.worked || []).forEach((w, i) => {
        if (w.revisit) items.push({ course: c, href: `#/${sem.id}/${c.id}/${ch.id}/pending/${i + 1}`, where: ch.label || (ch.number != null ? `L${ch.number}` : ch.title), w });
      });
    })));
    if (!items.length) return '';
    const courses = [...new Set(items.map((x) => x.course))];
    const opened = store.get('classroom.homePendingOpen', {}) || {};
    return `<section class="pending-box home-pending" aria-label="Pending: problems to revisit">
        <h3>Pending · revisit (${items.length})</h3>
        ${courses.map((c) => { const its = items.filter((x) => x.course === c); return `<details class="hp-course" data-c="${esc(c.id)}"${only || opened[c.id] ? ' open' : ''}>
          <summary><b>${esc(c.code || '')}</b> ${esc(c.title)} · ${its.length}</summary>
          <ul>${its.map((x) => `<li><a href="${x.href}">${esc(x.where)} · ${md(x.w.title)}</a>${x.w.revisit.note ? `<span class="pending-why">${md(x.w.revisit.note)}</span>` : ''}</li>`).join('')}</ul></details>`; }).join('')}
      </section>`;
  }

  function viewHome() {
    setCrumbs([{ label: 'Dashboard' }]); setTitle('');
    /* totals across every chapter you have touched */
    const all = Object.values(progress);
    const sum = (f) => all.reduce((a, p) => a + (p[f]?.length || 0), 0);
    const courses = catalog.semesters.flatMap((sem) => sem.courses.map((c) => ({ sem, c, st: courseStats(sem, c) })));
    const chaptersReady = courses.reduce((a, x) => a + x.st.ready, 0);
    const overall = chaptersReady ? courses.reduce((a, x) => a + x.st.pct * x.st.ready, 0) / chaptersReady : 0;
    const last = store.get('classroom.last', null);
    const tiles = [
      ['📚', courses.length, 'Courses'],
      ['📖', chaptersReady, 'Chapters ready'],
      ['✓', sum('worked'), 'Problems solved'],
      ['🃏', sum('known'), 'Flashcards known'],
      ['★', all.filter((p) => p.quizBest).length, 'Quizzes taken']
    ];
    app.innerHTML = `
      <section class="dash-hero">
        <div class="dash-hero-text">
          <p class="eyebrow light">${esc(catalog.school?.name || 'The Classroom')}</p>
          <h1>${esc(catalog.school?.welcome || 'Welcome to class')}</h1>
          <p>${esc(catalog.school?.intro || 'Pick a course. Every chapter has a lesson, worked problems, a lab bench, flashcards, a pop quiz and a cheat sheet.')}</p>
        </div>
        <div class="dash-hero-side">
          ${ring(overall, 'of all ready chapters done')}
          <span class="dash-hero-cap">overall progress</span>
        </div>
      </section>
      ${last ? `<a class="continue-card" href="${esc(last.href)}" style="--door:${esc(last.color || '#4318FF')}">
        <span class="cc-icon" aria-hidden="true">▶</span>
        <span class="cc-text"><span class="cc-label">Continue where you left off</span>
          <span class="cc-title">${esc(last.title)}</span><span class="cc-sub">${esc(last.course)}${last.tab ? ` · ${esc(last.tab)}` : ''}</span></span>
        <span class="cc-go">Resume →</span></a>` : ''}
      ${weightageHTML(catalog.school?.schedule, 'home-schedule')}
      <section class="stat-tiles">
        ${tiles.map(([i, n, l]) => `<div class="stat-tile"><span class="st-icon" aria-hidden="true">${i}</span><span class="st-num">${n}</span><span class="st-label">${l}</span></div>`).join('')}
      </section>
      ${catalog.semesters.map((sem) => `
        <section class="dash-section">
          <div class="section-head"><h2>${esc(sem.title)}</h2>${sem.current ? liveBadge() : ''}${sem.subtitle ? `<span class="muted">${esc(sem.subtitle)}</span>` : ''}</div>
          ${weightageHTML(sem.overlap, `${sem.id}-overlap`)}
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
                  <span class="cc-open">Open course →</span>
                </span>
              </a>`;
            }).join('')}
          </div>
        </section>`).join('')}`;
    app.querySelectorAll('details.hp-course').forEach((d) => d.addEventListener('toggle', () => {
      const o = store.get('classroom.homePendingOpen', {}) || {}; o[d.dataset.c] = d.open; store.set('classroom.homePendingOpen', o);
    }));
    /* optional catalog.school.schedule and sem.overlap (same shape as course.weightage) */
    app.querySelectorAll('details.weightage').forEach((d) => d.addEventListener('toggle', (ev) => {
      const all = store.get('classroom.wtOpen', {}) || {};
      all[ev.target.dataset.course] = ev.target.open;
      store.set('classroom.wtOpen', all);
    }));
    // warm the cache so the progress bars fill in
    catalog.semesters.forEach((s) => s.courses.forEach((c) => c.chapters.forEach((ch) => {
      if (ch.file && !ch.comingSoon && !chapterCache[ch.file]) loadChapter(ch).then(() => { if (location.hash.replace(/^#\/?/, '') === '') viewHome(); }).catch(() => {});
    })));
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

  function viewCourseInner(sem, course) {
    setCrumbs([{ label: 'Dashboard', href: '#/' }, { label: course.title }]); setTitle(course.title);
    /* chapters can set "group" (e.g. "Exam hall"); groups appear in order of first use */
    const groups = [];
    course.chapters.forEach((ch, i) => {
      const name = ch.group || 'Chapters';
      let g = groups.find((x) => x.name === name);
      if (!g) { g = { name, intro: (course.groupIntros || {})[name], items: [] }; groups.push(g); }
      g.items.push({ ch, i });
    });
    const st = courseStats(sem, course);
    const winfo = weightInfo(course);
    app.innerHTML = `
      <section class="course-banner" style="--door:${courseColor(course)}">
        <div class="cb-text">
          <p class="eyebrow light">${esc([course.code, course.room, sem.title].filter(Boolean).join(' · '))}</p>
          <h1 class="room-title">${esc(course.title)}</h1>
          ${course.teacher ? `<p class="cb-teacher">Faculty: ${esc(course.teacher)}</p>` : ''}
          ${course.exam ? `<p class="cb-exam">${md(course.exam)}</p>` : ''}
        </div>
        <div class="cb-stats">
          ${ring(st.pct, 'of this course done')}
          <div class="cb-nums"><span><b>${st.ready}</b> / ${st.total} chapters ready</span><span><b>${st.done}</b> completed</span></div>
        </div>
      </section>
      ${homePendingHTML(course)}
      ${targetHTML(course.target)}
      ${mocksHTML(course.mocks)}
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
    course.chapters.forEach((ch) => {
      if (ch.file && !ch.comingSoon && !chapterCache[ch.file]) loadChapter(ch).then(() => {
        const parts = location.hash.replace(/^#\/?/, '').split('/');
        if (parts.length === 2 && parts[1] === course.id) viewCourse(sem, course);
      }).catch(() => {});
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
    /* a red "Pending" tab first in the row while any problem is flagged `revisit` (not the default landing tab) */
    const nPending = (ch.worked || []).filter((w) => w.revisit).length;
    if (nPending) tabs.unshift({ id: 'pending', label: `Pending (${nPending})`, icon: '↻', cls: 'tab-pending' });
    if (!tabs.find((t) => t.id === tab)) tab = tabs.find((t) => t.id !== 'pending')?.id;
    setCrumbs([{ label: 'Dashboard', href: '#/' }, { label: course.title, href: `#/${sem.id}/${course.id}` }, { label: meta.label ? meta.title : `Ch ${meta.number ?? ''} · ${ch.title || meta.title}` }]);
    setTitle(ch.title || meta.title);
    store.set('classroom.last', { href: `${base}/${tab}`, title: ch.title || meta.title, course: course.title, color: course.color, tab: tabs.find((t) => t.id === tab)?.label });

    app.innerHTML = `
      <section class="lesson-head">
        <div>
          <p class="eyebrow"><a href="#/${sem.id}/${course.id}" style="--door:${courseColor(course)}" class="eyebrow-course">${esc(course.code || course.title)}</a> · ${esc(meta.label || `Chapter ${meta.number ?? ''}`)} ${phaseHTML(meta.phase)}${meta.weight?.outOf ? ` <span class="eyebrow-weight ${weightLevel(meta.weight).cls}">End-sem: ${meta.weight.marks}/${meta.weight.outOf} marks · ${Math.round(meta.weight.marks / meta.weight.outOf * 1000) / 10}%</span>${perPaperHTML(meta.weight)}` : ''}</p>
          <h1 class="room-title">${esc(ch.title || meta.title)}</h1>
          ${ch.subtitle ? `<div class="room-sub">${md(ch.subtitle)}${ch.readme ? ' ' + infoHTML(readmeHTML(ch.readme), 'How to read this chapter: pages, symbols, sources') : ''}</div>` : ''}
          ${needsHTML(meta, sem, course, true)}
        </div>
        <div class="report-card" title="Your progress on this chapter">${reportCard(P.score(key, ch))}</div>
      </section>
      <nav class="desk-tabs" role="tablist">
        ${tabs.map((t) => `<a role="tab" class="desk-tab ${t.cls || ''} ${t.id === tab ? 'on' : ''}" aria-selected="${t.id === tab}" href="${base}/${t.id}"><span class="ti">${t.icon}</span>${t.label}</a>`).join('')}
      </nav>
      <section id="tab-body" class="tab-body"></section>`;
    const body = document.getElementById('tab-body');
    const ctx = { ch, key, base, body, sub, course, meta };
    if (tab.startsWith('f-')) return tabFamily(ctx, ch.families.find((f) => 'f-' + f.id === tab));
    ({ pending: tabPending, lesson: tabLesson, worked: tabWorked, lab: tabLab, cards: tabCards, quiz: tabQuiz, sheet: tabSheet })[tab](ctx);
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
    ctx.body.innerHTML = `${pendingHTML(ch, rest, (i) => `${base}/worked/${i + 1}`)}${t ? treeMap(t.board.title || 'Which test do I use?', t.tree, widgets) : ''}${picker}${rest.length ? '<div class="worked-list"></div>' : ''}`;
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
        <article class="notebook${w.revisit ? ' nb-revisit' : ''}${w.sirPick ? ' nb-sirpick' : ''}${w.priority === 'optional' ? ' nb-optional' : ''}" data-i="${i}" data-phase="${phases[i]}"${visible(i) ? '' : ' hidden'}>
          <header><span class="nb-num">Problem ${i + 1}</span>${prioHTML(w)}${phases[i] ? `<span class="tag tag-phase ph-${phases[i]}" title="${PHASE_TAG[phases[i]][1]}">${PHASE_TAG[phases[i]][0]}</span>` : ''}${timeHTML(w, ctx.course)}${w.revisit ? '<span class="tag tag-revisit">↻ Revisit</span>' : ''}${w.sirPick ? '<span class="tag tag-sirpick" title="Saurabh sir asked the class to solve this">👨‍🏫 Sir\'s pick</span>' : ''}${done.includes(i) ? '<span class="tick">✓ done</span>' : ''}
            ${(w.tags || []).filter((t) => !isPhaseTag(t)).map((t) => `<span class="tag${/^uses pre-mid/i.test(t) ? ' tag-premid' : ''}">${esc(t)}</span>`).join('')}</header>
          <h3>${md(w.title)}</h3>
          ${w.sirPick ? `<p class="sirpick-note"><b>Sir's pick:</b> ${md(typeof w.sirPick === 'string' ? w.sirPick : 'Saurabh sir asked the class to solve this one.')}</p>` : ''}
          ${w.revisit?.note ? `<p class="revisit-note"><b>Revisit:</b> ${md(w.revisit.note)}</p>` : ''}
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
        P.mark(key, 'worked', i); refreshReportCard(ctx);
        card.querySelector('header').insertAdjacentHTML('beforeend', '<span class="tick">✓ done</span>');
      }
    });
  }

  /* --- Family tab: intuition + steps + the problems of one test type --- */
  /* Problems flagged `revisit` in the chapter JSON: a red "Pending" list at the top of the tab. */
  function pendingHTML(ch, idx, href) {
    const list = idx.filter((i) => ch.worked[i].revisit);
    if (!list.length) return '';
    return `<section class="pending-box" aria-label="Pending: problems to revisit">
        <h3>Pending · revisit (${list.length})</h3>
        <ul>${list.map((i) => { const w = ch.worked[i]; return `<li><a href="${href(i)}">Problem ${i + 1} · ${md(w.title)}</a>${w.revisit.note ? `<span class="pending-why">${md(w.revisit.note)}</span>` : ''}</li>`; }).join('')}</ul>
      </section>`;
  }

  /* --- Pending tab: every problem flagged to revisit, with its full solution --- */
  function tabPending(ctx) {
    const { ch, body } = ctx;
    const idx = ch.worked.map((w, i) => (w.revisit ? i : -1)).filter((i) => i >= 0);
    body.innerHTML = `${pendingHTML(ch, idx, (i) => `${ctx.base}/pending/${i + 1}`)}<div class="family-worked"></div>`;
    renderWorked(ctx, body.querySelector('.family-worked'), idx);
  }

  function tabFamily(ctx, f) {
    const { ch, body } = ctx;
    const widgets = [];
    const idx = familyProblems(ch, f);
    const t = f.treeBranch && chapterTree(ch);
    const branch = t && findNode(t.tree.root, f.treeBranch);
    body.innerHTML = `
      ${pendingHTML(ch, idx, (i) => `${ctx.base}/f-${f.id}/${i + 1}`)}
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
    sideNav.innerHTML = `<a class="sn-home${!semId ? ' on' : ''}" href="#/">⌂ Dashboard</a>
      ${catalog.semesters.map((sem) => `
        <div class="sn-sem">${esc(sem.title)}${sem.current ? liveBadge() : ''}</div>
        ${sem.courses.map((c) => {
          const here = sem.id === semId && c.id === courseId;
          return `<details class="sn-course"${here || !courseId ? ' open' : ''}>
            <summary title="Show or hide the chapters"><span class="sn-dot" style="--door:${esc(c.color || '#4318FF')}"></span>
              <span class="sn-name${here ? ' here' : ''}">${esc(c.title)}</span><span class="sn-caret" aria-hidden="true">▾</span></summary>
            <ol><li><a href="#/${sem.id}/${c.id}" class="sn-overview${here && !chId ? ' on' : ''}"${here && !chId ? ' aria-current="page"' : ''}><span class="sn-num">⌂</span><span>Course overview</span></a></li>${sideNavOrder(c).map((ch) => {
              if (ch.topicHead) return `<li class="sn-topic" title="${esc(ch.tip)}"><span class="sn-topic-name">${esc(ch.topicHead)}</span><span class="sn-topic-meta">${esc(ch.meta)}</span></li>`;
              const ready = ch.file && !ch.comingSoon;
              /* side nav shows just the number: "Lecture 11" → "11" */
              const label = (ch.label || (ch.number != null ? `${ch.number}` : '')).replace(/^Lecture\s+/, '');
              const inner = `<span class="sn-num">${esc(ch.group ? '✎' : label)}</span><span>${esc(ch.group ? `${ch.label || ''} ${ch.title}`.trim() : ch.title)}</span>`;
              return `<li>${ready
                ? `<a href="#/${sem.id}/${c.id}/${ch.id}/lesson" class="${here && ch.id === chId ? 'on' : ''}"${here && ch.id === chId ? ' aria-current="page"' : ''}>${inner}</a>`
                : `<span class="sn-soon" title="Coming soon">${inner}</span>`}</li>`;
            }).join('')}</ol>
          </details>`;
        }).join('')}`).join('')}`;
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
      if (!semId) return viewHome();
      const { sem, course, ch } = find(semId, courseId, chId);
      if (!sem || !course) return viewHome();
      if (!chId) return viewCourse(sem, course);
      if (!ch || !ch.file || ch.comingSoon) return viewCourse(sem, course);
      await viewChapter(sem, course, ch, tab || 'lesson', sub);
    } catch (err) {
      console.error(err); viewError(err);
    } finally {
      window.scrollTo({ top: 0 });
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
