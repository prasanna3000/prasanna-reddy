/* Portfolio desktop: a small macOS-style window manager. Works from file:// too.
   Wide screens: floating windows (open from the Dock, drag by the title bar, close, minimise, zoom).
   Phones, or Settings › Appearance › Scroll: one long page. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  $('#year').textContent = new Date().getFullYear();

  /* ---------- clock, calendar icon, last login ---------- */
  const clock = $('#clock');
  const tick = () => {
    const d = new Date();
    clock.textContent = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + '  ' +
      d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  };
  tick(); setInterval(tick, 15000);
  const now = new Date();
  $('#dock-mon').textContent = now.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  $('#dock-day').textContent = now.getDate();
  $('#lastlogin').textContent = now.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).replace(/,/g, '');

  /* ---------- HUD (small notice, top right) ---------- */
  const hud = $('#wp-hud');
  let hudT;
  const notify = (title, sub, ms = 1800) => {
    hud.innerHTML = `<b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}`;
    hud.classList.add('show'); clearTimeout(hudT); hudT = setTimeout(() => hud.classList.remove('show'), ms);
  };

  /* ---------- wallpapers ---------- */
  const WALLS = [
    ['ino-halo', 'Inosuke · Halo'], ['ino-lanterns', 'Inosuke · Lanterns'],
    ['ino-rest', 'Inosuke · Rest'], ['ino-waves', 'Inosuke · Waves'], ['ino-moon', 'Inosuke · Moon'],
    ['ino-ceiling', 'Inosuke · Ceiling'],
    ['ino-swords', 'Inosuke · Twin swords'], ['ino-starry', 'Inosuke · Starry night'],
    ['ino-chibi', 'Inosuke · Chibi'], ['ino-bloodmoon', 'Inosuke · Blood moon'], ['ino-beast', 'Inosuke · Beast mode'], ['loki-roots', 'Loki · Yggdrasil'], ['loki-lightning', 'Loki · Lightning'],
  ];
  const WALL_V = 2; /* bump when a wallpaper image is replaced, so browsers fetch the new file */
  const wallFile = (id) => `wp-${id}.jpg?v=${WALL_V}`;
  const wallName = (id) => (WALLS.find((w) => w[0] === id) || WALLS[0])[1];
  const wallEl = $('#wallpaper');
  let wallRatio = 0;
  /* cover only when the photo's shape is close to the screen's; otherwise show it whole
     at full height and fill the sides with a blurred copy, so it is never zoomed in a lot */
  const applyFit = () => {
    if (!wallRatio) return;
    const k = wallRatio / (innerWidth / innerHeight);
    const fit = k > 0.82 && k < 1.25 ? 'cover' : 'contain';
    wallEl.dataset.fit = fit; wallEl.style.setProperty('--fit', fit);
  };
  const fitWall = (src) => { const im = new Image(); im.onload = () => { wallRatio = im.naturalWidth / im.naturalHeight; applyFit(); }; im.src = src; };
  addEventListener('resize', applyFit);
  const grid = $('#wall-grid');
  grid.innerHTML = WALLS.map(([id, name]) => `<button type="button" class="wall" data-wall="${id}" title="${name}"><span style="background-image:url('assets/thumbs/${wallFile(id)}')"></span><small>${name}</small></button>`).join('');
  const setWall = (id, announce) => {
    document.body.dataset.wp = id;
    wallEl.style.setProperty('--wp', `url("assets/${wallFile(id)}")`);
    fitWall(`assets/${wallFile(id)}`);
    $('#wall-now-img').style.backgroundImage = `url('assets/thumbs/${wallFile(id)}')`;
    $('#wall-now-name').textContent = wallName(id);
    $$('.wall', grid).forEach((b) => b.classList.toggle('on', b.dataset.wall === id));
    store.set('pr-wallpaper', id);
    if (announce) notify(wallName(id), `Wallpaper ${WALLS.findIndex((w) => w[0] === id) + 1} of ${WALLS.length}`);
  };
  const loadWall = (id, announce) => { const img = new Image(); img.onload = () => setWall(id, announce); img.src = `assets/${wallFile(id)}`; };
  /* a random wallpaper on every visit, never the same one twice in a row */
  const lastWall = store.get('pr-wallpaper');
  const pool = WALLS.filter((w) => w[0] !== lastWall);
  setWall(pool[Math.floor(Math.random() * pool.length)][0]);
  const nextWall = () => {
    const cur = document.body.dataset.wp || 'ino-halo';
    loadWall(WALLS[(WALLS.findIndex((w) => w[0] === cur) + 1) % WALLS.length][0], true);
  };
  $('#wp-btn').addEventListener('click', nextWall);
  grid.addEventListener('click', (e) => { const b = e.target.closest('.wall'); if (b) loadWall(b.dataset.wall); });

  /* ---------- full screen (browser Fullscreen API; not on iPhone Safari) ---------- */
  const fsBtn = $('#fs-btn');
  const root = document.documentElement;
  const canFs = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const toggleFs = () => {
    if (!canFs) return false;
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else {
      const p = (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
      if (p && p.catch) p.catch(() => notify('Full screen got blocked 😤', /Mac/.test(navigator.platform) ? 'Press Ctrl + Cmd + F instead.' : 'Press F11 instead.', 3000));
    }
    return true;
  };
  const syncFs = () => {
    const on = !!fsEl();
    fsBtn.querySelector('use').setAttribute('href', on ? '#s-fs-out' : '#s-fs-in');
    fsBtn.title = on ? 'Exit full screen (Esc)' : 'Enter full screen (Ctrl+Cmd+F or F)';
    fsBtn.setAttribute('aria-label', on ? 'Exit full screen' : 'Enter full screen');
  };
  if (canFs) {
    fsBtn.hidden = false;
    fsBtn.addEventListener('click', toggleFs);
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    /* browsers only allow full screen after a click or key press, so the first one
       anywhere on the desktop switches it on (Esc leaves it) */
    if (matchMedia('(min-width: 900px)').matches && (store.get('pr-layout') || 'desktop') === 'desktop') {
      const auto = (e) => {
        document.removeEventListener('pointerdown', auto, true);
        document.removeEventListener('keydown', auto, true);
        if (e.target.closest && e.target.closest('#fs-btn')) return;
        if (!fsEl()) toggleFs();
      };
      document.addEventListener('pointerdown', auto, true);
      document.addEventListener('keydown', auto, true);
    }
    document.addEventListener('keydown', (e) => {
      const typing = e.target.closest && e.target.closest('input, textarea');
      if ((e.key === 'f' || e.key === 'F') && ((e.ctrlKey && e.metaKey) || (!typing && !e.ctrlKey && !e.metaKey && !e.altKey))) { e.preventDefault(); toggleFs(); }
    });
  }

  /* ---------- accent colours (the real macOS set) ---------- */
  const ACCENTS = [['Orange', '#F7821B'], ['Red', '#FF5257'], ['Pink', '#F74F9E'], ['Purple', '#A550A7'], ['Blue', '#007AFF'], ['Green', '#62BA46'], ['Yellow', '#FFC600'], ['Graphite', '#8C8C8C']];
  const sw = $('#swatches');
  sw.innerHTML = ACCENTS.map(([n, c]) => `<button type="button" class="swatch" data-acc="${c}" title="${n}" aria-label="${n}" style="--c:${c}"></button>`).join('');
  const setAccent = (c) => {
    document.documentElement.style.setProperty('--acc', c);
    $$('.swatch', sw).forEach((b) => b.classList.toggle('on', b.dataset.acc === c));
    store.set('pr-accent', c);
  };
  setAccent(store.get('pr-accent') || '#F7821B');
  sw.addEventListener('click', (e) => { const b = e.target.closest('.swatch'); if (b) setAccent(b.dataset.acc); });

  /* ---------- layout: desktop windows or one scrolling page ---------- */
  const wide = matchMedia('(min-width: 900px)');
  const layoutPref = store.get('pr-layout') || 'desktop';
  const os = wide.matches && layoutPref === 'desktop';
  $$('#layout-seg button').forEach((b) => {
    b.classList.toggle('on', b.dataset.layout === (os ? 'desktop' : 'scroll'));
    b.disabled = !wide.matches;
    b.addEventListener('click', () => { if (b.dataset.layout !== layoutPref) { store.set('pr-layout', b.dataset.layout); location.reload(); } });
  });
  if (os) document.body.classList.add('os');

  const wins = $$('.win');
  const app = $('#mb-app');
  const dockFor = (win) => $(`.dock a[data-dock="${win.dataset.dock}"]`);
  const updateDock = () => wins.forEach((w) => { const d = dockFor(w); if (d) d.classList.toggle('open', w.classList.contains('open')); });

  /* panes inside split windows (Journey, Settings) */
  const showPane = (win, id) => {
    $$('.sb-item[data-pane]', win).forEach((x) => x.classList.toggle('on', x.dataset.pane === id));
    $$('.pane', win).forEach((p) => p.classList.toggle('on', p.id === id));
    const t = $('.pane-title', win), p = $('#' + id);
    if (t && p && p.dataset.title) t.textContent = p.dataset.title;
  };
  $$('.sb-item[data-pane]').forEach((b) => b.addEventListener('click', () => showPane(b.closest('.win'), b.dataset.pane)));

  /* ---------- window manager ---------- */
  let z = 10, cascade = 0;
  const desk = $('.desktop');
  const deskH = () => desk.clientHeight;

  const focusWin = (win) => {
    if (!os) return;
    win.style.zIndex = ++z;
    wins.forEach((w) => w.classList.toggle('active', w === win));
    app.textContent = win.dataset.app || 'Finder';
  };
  const topWin = () => wins.filter((w) => w.classList.contains('open') && !w.classList.contains('minimized'))
    .sort((a, b) => (+b.style.zIndex || 0) - (+a.style.zIndex || 0))[0];
  const refocus = () => { const t = topWin(); if (t) focusWin(t); else { wins.forEach((w) => w.classList.remove('active')); app.textContent = 'Finder'; } };

  const place = (win) => {
    const w = Math.min(+win.dataset.w || 720, innerWidth - 24);
    win.style.width = w + 'px';
    const step = (cascade++ % 7) * 28;
    win.style.left = Math.max(12, Math.round((innerWidth - w) / 2) - 84 + step) + 'px';
    win.style.top = Math.max(10, 18 + step) + 'px';
  };

  const openWin = (win, paneId) => {
    if (!win) return;
    if (paneId) showPane(win, paneId);
    if (!os) {
      win.classList.remove('min');
      win.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      win.classList.add('focus'); setTimeout(() => win.classList.remove('focus'), 1100);
      return;
    }
    if (!win.classList.contains('open')) {
      place(win);
      win.classList.add('open', 'opening');
      setTimeout(() => win.classList.remove('opening'), 260);
    } else if (win.classList.contains('minimized')) {
      win.classList.remove('minimized');
      win.classList.add('opening');
      setTimeout(() => win.classList.remove('opening'), 260);
    }
    focusWin(win);
    updateDock();
  };
  const closeWin = (win) => {
    win.classList.remove('open', 'active', 'zoomed', 'minimized');
    updateDock(); refocus();
  };
  const minimiseWin = (win) => {
    const d = dockFor(win);
    if (d) {
      const r = win.getBoundingClientRect(), q = d.getBoundingClientRect();
      win.style.setProperty('--mx', `${q.left + q.width / 2 - (r.left + r.width / 2)}px`);
      win.style.setProperty('--my', `${q.top - (r.top + r.height / 2)}px`);
    }
    win.classList.add('minimizing');
    setTimeout(() => { win.classList.remove('minimizing', 'active'); win.classList.add('minimized'); refocus(); }, 360);
  };

  wins.forEach((win) => {
    const [red, yel, grn] = $$('.lights button', win);
    red.addEventListener('click', (e) => { e.stopPropagation(); os ? closeWin(win) : win.classList.toggle('min'); });
    yel.addEventListener('click', (e) => { e.stopPropagation(); os ? minimiseWin(win) : win.classList.toggle('min'); });
    grn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (os) { win.classList.toggle('zoomed'); focusWin(win); return; }
      win.classList.remove('min'); win.classList.toggle('zoom');
      document.body.style.overflow = win.classList.contains('zoom') ? 'hidden' : '';
    });
    if (!os) return;
    win.addEventListener('pointerdown', () => focusWin(win));
    // drag by the title bar or the sidebar's empty space
    $$('.toolbar, .sidebar', win).forEach((h) => h.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, a, input, label, .sb-item, .set-user, .mini-stats')) return;
      if (win.classList.contains('zoomed')) return;
      const sx = e.clientX, sy = e.clientY, ox = win.offsetLeft, oy = win.offsetTop;
      win.classList.add('dragging');
      h.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const x = Math.min(innerWidth - 90, Math.max(90 - win.offsetWidth, ox + ev.clientX - sx));
        const y = Math.min(deskH() - 50, Math.max(0, oy + ev.clientY - sy));
        win.style.left = x + 'px'; win.style.top = y + 'px';
      };
      const up = () => { win.classList.remove('dragging'); h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    }));
    win.querySelector('.toolbar')?.addEventListener('dblclick', (e) => { if (!e.target.closest('button, a, input')) win.classList.toggle('zoomed'); });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    $$('.win.zoom').forEach((w) => w.classList.remove('zoom'));
    $$('.win.zoomed').forEach((w) => w.classList.remove('zoomed'));
    document.body.style.overflow = os ? 'hidden' : '';
  });

  /* every in-page link (#projects, #contact, #set-about…) opens its window */
  const winFor = (id) => {
    const el = document.getElementById(id);
    if (!el) return [null];
    if (el.classList.contains('win')) return [el];
    return [el.closest('.win'), el.classList.contains('pane') ? id : null];
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href').slice(1);
    if (!id || id === 'top') { if (os) e.preventDefault(); return; }
    const [win, pane] = winFor(id);
    if (!win) return;
    e.preventDefault();
    const d = a.closest('.dock a');
    if (d) { d.classList.remove('bounce'); void d.offsetWidth; d.classList.add('bounce'); }
    openWin(win, pane);
  });

  if (os) {
    openWin($('#about'));
    if (!store.get('pr-tip')) { setTimeout(() => notify('Welcome to my corner of the internet ✨', 'Tap the Dock to open apps. Drag windows around, go wild.', 5200), 700); store.set('pr-tip', '1'); }
  } else {
    /* scrolling layout: menu bar name follows the window in view, windows slide in */
    const seen = new Map();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        const d = dockFor(en.target);
        if (d) d.classList.toggle('open', en.isIntersecting);
        seen.set(en.target, en.isIntersecting ? en.intersectionRect.height : 0);
      });
      let best = null, h = 0;
      seen.forEach((v, w) => { if (v > h) { h = v; best = w; } });
      if (best) app.textContent = best.dataset.app || 'Finder';
    }, { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] });
    wins.forEach((w) => io.observe(w));
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const rev = new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.remove('reveal'); rev.unobserve(en.target); } }), { threshold: 0.08 });
      wins.forEach((w, i) => { if (i > 0) { w.classList.add('reveal'); rev.observe(w); } });
    }
  }

  /* ---------- Finder ---------- */
  const count = $('#f-count'), search = $('#f-search'), ftitle = $('#f-title');
  let filter = 'all';
  const applyFinder = () => {
    const q = search.value.trim().toLowerCase();
    let n = 0;
    $$('#projects .file').forEach((el) => {
      const show = (filter === 'all' || el.dataset.k.split(' ').includes(filter)) && (!q || (el.textContent + ' ' + el.title).toLowerCase().includes(q));
      el.classList.toggle('hide', !show);
      if (show) n++;
    });
    count.textContent = `${n} item${n === 1 ? '' : 's'}`;
  };
  $$('#projects .sb-item').forEach((b) => b.addEventListener('click', () => {
    $$('#projects .sb-item').forEach((x) => x.classList.toggle('on', x === b));
    filter = b.dataset.f; ftitle.textContent = b.textContent.trim(); applyFinder();
  }));
  search.addEventListener('input', applyFinder);

  /* ---------- Terminal: a tiny zsh ---------- */
  const out = $('#term-out'), input = $('#term-in'), ps = $('#term-ps'), term = $('#term');
  const TOOLKIT = [...out.textContent.matchAll(/^(frontend|backend|data|cloud|security|testing):.*$/gm)].map((m) => m[0]);
  let cwd = '~';
  const hist = []; let hi = 0;
  const print = (html) => { out.insertAdjacentHTML('beforeend', html + '\n'); term.scrollTop = term.scrollHeight; };
  const prompt = () => `prasanna@MacBook-Pro ${cwd} %`;
  const projects = () => $$('#projects .file').map((f) => ({ name: f.querySelector('b').textContent.trim(), tag: f.querySelector('small').textContent, desc: f.title, href: f.href }));
  const roles = () => $$('#journey .pane').map((p) => ({ name: p.querySelector('h2').textContent, when: p.querySelector('.p-when').firstChild.textContent.trim(), role: p.querySelector('.p-role').textContent, text: p.querySelector('p:not(.p-when):not(.p-role):not(.kv)').textContent }));
  const posts = () => $$('#writing .li').map((a) => ({ name: a.querySelector('b').textContent, when: a.querySelector('small').textContent, desc: a.querySelector('em').textContent, href: a.href }));
  const slug = (t) => t.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const APPS = { about: 'about', me: 'about', notes: 'notes', preview: 'spotlight', photos: 'spotlight', journey: 'journey', career: 'journey', projects: 'projects', finder: 'projects', terminal: 'toolkit', education: 'education', writing: 'writing', life: 'life', fitness: 'life', mail: 'contact', contact: 'contact', settings: 'settings', wallpaper: 'settings' };
  const DIRS = { projects: 'projects', journey: 'journey', writing: 'writing' };
  const listing = (items) => items.map((i) => `<span class="dir">${esc(i)}</span>`).join('   ');
  const link = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noreferrer">${esc(text)}</a>`;

  const CMDS = {
    help: () => [
      'Commands you can try:',
      '  <b>ls</b>, <b>cd</b> projects | journey | writing | ..   look around',
      '  <b>cat</b> about.txt | contact.txt | toolkit.yml | &lt;name&gt;',
      '  <b>open</b> projects | journey | mail | settings | &lt;project&gt;',
      '  <b>whoami</b>   <b>skills</b>   <b>neofetch</b>   <b>japanese</b>',
      '  <b>wallpaper</b> [next | name]   <b>accent</b> &lt;colour&gt;',
      '  <b>fullscreen</b>   <b>github</b>   <b>linkedin</b>   <b>date</b>   <b>history</b>   <b>clear</b>   <b>exit</b>',
      'Tip: Tab completes, ↑ ↓ walk through history.'
    ].join('\n'),
    whoami: () => 'prasanna: Senior DevSecOps Full-Stack Security Engineer, Standard Chartered GBS, Chennai',
    ls: (a) => {
      const d = a[0] ? a[0].replace(/\/$/, '').replace(/^~\/?/, '') : cwd.replace(/^~\/?/, '');
      if (d === '') return listing(['about.txt', 'contact.txt', 'toolkit.yml', 'projects/', 'journey/', 'writing/', 'classroom/']);
      if (d === 'projects') return listing(projects().map((p) => slug(p.name)));
      if (d === 'journey') return listing(roles().map((r) => slug(r.name)));
      if (d === 'writing') return listing(posts().map((p) => slug(p.name) + '.md'));
      if (d === 'classroom') return listing(['index.html', 'courses/', 'research-papers/']);
      return `ls: ${esc(d)}: No such file or directory`;
    },
    cd: (a) => {
      const d = (a[0] || '~').replace(/\/$/, '').replace(/^~\//, '');
      if (d === '~' || d === '..' || d === '/') { cwd = '~'; return ''; }
      if (d === 'classroom') { location.href = 'classroom/index.html#/'; return 'Opening The Classroom…'; }
      if (DIRS[d]) { cwd = '~/' + d; return ''; }
      return `cd: no such file or directory: ${esc(d)}`;
    },
    pwd: () => cwd.replace('~', '/Users/prasanna'),
    cat: (a) => {
      const f = (a[0] || '').toLowerCase();
      if (!f) return 'usage: cat &lt;file&gt;';
      if (f === 'about.txt') return esc($('#about .lead').textContent.trim());
      if (f === 'contact.txt') return `email     ${link('mailto:iprasannareddy536@gmail.com', 'iprasannareddy536@gmail.com')}\nlinkedin  ${link('https://www.linkedin.com/in/prasanna3000/', 'linkedin.com/in/prasanna3000')}\ngithub    ${link('https://github.com/prasanna3000', 'github.com/prasanna3000')}`;
      if (f === 'toolkit.yml') return CMDS.skills();
      const key = f.replace(/\.md$/, '').replace(/^.*\//, '');
      const p = projects().find((x) => slug(x.name) === key);
      if (p) return `<b>${esc(p.name)}</b>  (${esc(p.tag)})\n${esc(p.desc)}\n${link(p.href, p.href.replace('https://', ''))}`;
      const r = roles().find((x) => slug(x.name) === key);
      if (r) return `<b>${esc(r.name)}</b>  ${esc(r.when)}\n${esc(r.role)}\n${esc(r.text)}`;
      const w = posts().find((x) => slug(x.name) === key);
      if (w) return `<b>${esc(w.name)}</b>  ${esc(w.when)}\n${esc(w.desc)}\n${link(w.href, 'Read on Substack')}`;
      return `cat: ${esc(f)}: No such file or directory`;
    },
    open: (a) => {
      const t = (a[0] || '').toLowerCase().replace(/\/$/, '').replace(/\.md$/, '');
      if (!t) return 'usage: open &lt;app | project&gt;';
      if (APPS[t]) { openWin($('#' + APPS[t])); return ''; }
      if (t === 'classroom') { location.href = 'classroom/index.html#/'; return 'Opening The Classroom…'; }
      const hit = [...projects(), ...posts()].find((x) => slug(x.name) === t);
      if (hit) { window.open(hit.href, '_blank', 'noopener'); return `Opening ${esc(hit.name)}…`; }
      return `The file /Users/prasanna/${esc(t)} does not exist.`;
    },
    skills: () => TOOLKIT.map(esc).join('\n'),
    neofetch: () => [
      `<span class="acc">   .--.      </span> <b>prasanna</b>@<b>MacBook-Pro</b>`,
      `<span class="acc">  |o_o |     </span> -----------------------`,
      `<span class="acc">  |:_/ |     </span> <b>Role</b>: Senior DevSecOps Full-Stack Security Engineer`,
      `<span class="acc"> //   \\ \\    </span> <b>Uptime</b>: 6 years of shipping`,
      `<span class="acc">(|     | )   </span> <b>Stack</b>: React, Spring Boot, Node.js, AWS, Kafka`,
      `<span class="acc">/'\\_   _/\`\\  </span> <b>Studying</b>: M.Tech AI &amp; ML, BITS Pilani`,
      `<span class="acc">\\___)=(___/  </span> <b>Languages</b>: Telugu, Hindi, English, Tamil, <span lang="ja">日本語</span>`
    ].join('\n'),
    japanese: () => ['<span lang="ja">こんにちは！</span>          konnichiwa: hello', '<span lang="ja">七転び八起き</span>        nana korobi ya oki: fall seven times, stand up eight', '<span lang="ja">継続は力なり</span>        keizoku wa chikara nari: consistency is strength', '<span lang="ja">よろしくお願いします</span>  yoroshiku onegaishimasu'].join('\n'),
    wallpaper: (a) => {
      const t = (a.join(' ') || 'next').toLowerCase();
      if (t === 'next') { nextWall(); return 'Wallpaper changed.'; }
      const w = WALLS.find(([id, n]) => id === t || n.toLowerCase() === t);
      if (w) { loadWall(w[0], true); return `Wallpaper: ${w[1]}`; }
      return 'wallpapers: ' + WALLS.map((x) => x[0]).join(', ');
    },
    accent: (a) => {
      const c = ACCENTS.find(([n]) => n.toLowerCase() === (a[0] || '').toLowerCase());
      if (c) { setAccent(c[1]); return `Accent colour: ${c[0]}`; }
      return 'accents: ' + ACCENTS.map((x) => x[0].toLowerCase()).join(', ');
    },
    github: () => { window.open('https://github.com/prasanna3000', '_blank', 'noopener'); return 'Opening GitHub…'; },
    linkedin: () => { window.open('https://www.linkedin.com/in/prasanna3000/', '_blank', 'noopener'); return 'Opening LinkedIn…'; },
    fullscreen: () => (toggleFs() ? (fsEl() ? 'Leaving full screen.' : 'Entering full screen. Press Esc to leave.') : 'Full screen is not supported in this browser.'),
    date: () => new Date().toString(),
    echo: (a) => esc(a.join(' ').replace(/^\$MOTTO_JA$/, '七転び八起き').replace(/^\$MOTTO$/, 'build → break → repeat')),
    history: () => hist.map((h, i) => `  ${i + 1}  ${esc(h)}`).join('\n'),
    clear: () => { out.innerHTML = ''; return null; },
    sudo: () => 'Nice try. Security is built into the system, not bolted on.',
    exit: () => { if (os) closeWin($('#toolkit')); return '[Process completed]'; }
  };
  CMDS.dir = CMDS.ls; CMDS.ll = CMDS.ls; CMDS.man = CMDS.help;

  const run = (line) => {
    print(`<span class="pr">${esc(prompt())}</span> ${esc(line)}`);
    const [cmd, ...args] = line.trim().split(/\s+/);
    if (!cmd) return;
    hist.push(line.trim()); hi = hist.length;
    const fn = CMDS[cmd.toLowerCase()];
    const res = fn ? fn(args) : `zsh: command not found: ${esc(cmd)}. not the vibe, try <b>help</b>`;
    if (res) print(res);
    ps.textContent = prompt();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { run(input.value); input.value = ''; }
    else if (e.key === 'ArrowUp') { if (hi > 0) input.value = hist[--hi]; e.preventDefault(); }
    else if (e.key === 'ArrowDown') { hi = Math.min(hist.length, hi + 1); input.value = hist[hi] || ''; e.preventDefault(); }
    else if (e.key === 'Tab') {
      e.preventDefault();
      const parts = input.value.split(' '), last = parts.pop().toLowerCase();
      const pool = parts.length ? [...Object.keys(APPS), ...Object.keys(DIRS), 'about.txt', 'contact.txt', 'toolkit.yml', ...projects().map((p) => slug(p.name)), ...roles().map((r) => slug(r.name))] : Object.keys(CMDS);
      const hit = [...new Set(pool.filter((x) => x.startsWith(last)))];
      if (hit.length === 1) input.value = [...parts, hit[0]].join(' ') + ' ';
      else if (hit.length > 1) print(`<span class="pr">${esc(prompt())}</span> ${esc(input.value)}\n${listing(hit)}`);
    } else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); out.innerHTML = ''; }
  });
  term.addEventListener('click', (e) => { if (!e.target.closest('a') && !getSelection().toString()) input.focus(); });

  /* ---------- cursor: a glowing accent ring that trails the pointer ---------- */
  if (matchMedia('(pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const ring = document.createElement('div'); ring.className = 'cursor-ring'; document.body.appendChild(ring);
    let x = -100, y = -100, rx = x, ry = y, raf = 0;
    const HOT = 'a, button, .file, .wall, .swatch, .sb-item, summary, [role="button"]';
    const tick = () => { rx += (x - rx) * 0.22; ry += (y - ry) * 0.22; ring.style.transform = `translate(${rx}px, ${ry}px)`;
      raf = Math.abs(x - rx) + Math.abs(y - ry) > 0.3 ? requestAnimationFrame(tick) : 0; };
    addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      x = e.clientX; y = e.clientY; ring.classList.add('on');
      const t = e.target.closest ? e.target : null;
      ring.classList.toggle('hot', !!(t && t.closest(HOT)));
      ring.classList.toggle('typing', !!(t && t.closest('input, textarea, .term')));
      if (!raf) raf = requestAnimationFrame(tick);
    }, { passive: true });
    addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') return;
      ring.classList.add('down');
      const p = document.createElement('i'); p.className = 'cursor-pop'; p.style.left = e.clientX + 'px'; p.style.top = e.clientY + 'px';
      document.body.appendChild(p); setTimeout(() => p.remove(), 520);
    });
    addEventListener('pointerup', () => ring.classList.remove('down'));
    document.documentElement.addEventListener('mouseleave', () => ring.classList.remove('on'));
  }
})();
