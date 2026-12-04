/* Lab: animated ravine. Two balls roll down L(w1, w2) = a·w1² + b·w2² one step at a time:
   plain gradient descent (zig-zags across the steep w2, crawls along the flat w1) and momentum (smooths it out).
   config: { a: 1, b: 20, w: "4, 1", eta: 0.045, beta: 0.5, steps: 25, speed: 600 } */
(function () {
  'use strict';
  const { fmt, parseNums } = CU;
  const GD = '#1B2559', MOM = '#C98A00';

  Widgets.register('ravine-anim', {
    mount(el, cfg) {
      const a = cfg.a ?? 1, b = cfg.b ?? 20, eta = cfg.eta ?? 0.045, N = cfg.steps ?? 25;
      const w0 = parseNums(cfg.w ?? '4, 1') || [4, 1];
      let beta = cfg.beta ?? 0.5, pos = 0, timer = null, paths;
      el.innerHTML = `
        <div class="ca">
          <div class="ca-bar">
            <button type="button" class="btn small-btn ca-play" data-a="play">▶ Play</button>
            <button type="button" class="btn small-btn" data-a="step">Step ▶</button>
            <button type="button" class="btn small-btn" data-a="reset">↺ Reset</button>
            <label class="ca-opt">momentum β <select data-k="beta"><option>0.5</option><option>0.9</option></select></label>
            <span class="ca-opt"><b style="color:${GD}">● gradient descent</b>&nbsp; <b style="color:${MOM}">● momentum</b></span>
          </div>
          <canvas data-k="cv" style="width:100%;height:270px;display:block"></canvas>
          <p class="ca-calc" data-k="txt" aria-live="polite"></p>
        </div>`;
      const q = (k) => el.querySelector(`[data-k="${k}"]`);
      q('beta').value = String(beta);
      const cv = q('cv');

      function simulate() {
        const run = (mom) => { let w = w0.slice(), v = [0, 0]; const out = [w.slice()];
          for (let t = 0; t < N; t++) { const g = [2 * a * w[0], 2 * b * w[1]];
            if (mom) { v = [beta * v[0] + g[0], beta * v[1] + g[1]]; w = [w[0] - eta * v[0], w[1] - eta * v[1]]; }
            else w = [w[0] - eta * g[0], w[1] - eta * g[1]];
            out.push(w.slice()); }
          return out; };
        paths = { gd: run(false), mom: run(true) };
      }
      const L = (w) => a * w[0] ** 2 + b * w[1] ** 2;

      function draw() {
        const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = 270;
        cv.width = W * dpr; cv.height = H * dpr;
        const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
        const xr = [-0.6, w0[0] + 0.6], yr = [-Math.abs(w0[1]) * 1.4, Math.abs(w0[1]) * 1.4];
        const X = (x) => 40 + (x - xr[0]) / (xr[1] - xr[0]) * (W - 60), Y = (y) => 15 + (yr[1] - y) / (yr[1] - yr[0]) * (H - 45);
        /* contour ellipses of the valley */
        c.strokeStyle = 'rgba(27,37,89,0.13)'; c.lineWidth = 1;
        [0.02, 0.08, 0.2, 0.45, 0.8, 1.3].forEach((f) => { const lv = L(w0) * f; c.beginPath();
          for (let i = 0; i <= 120; i++) { const th = 2 * Math.PI * i / 120; const x = Math.sqrt(lv / a) * Math.cos(th), y = Math.sqrt(lv / b) * Math.sin(th); i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)); }
          c.stroke(); });
        c.fillStyle = '#2F9E44'; c.font = '13px sans-serif'; c.fillText('★', X(0) - 6, Y(0) + 5); c.fillText('minimum', X(0) - 22, Y(0) + 22);
        c.fillStyle = 'rgba(27,37,89,0.6)';
        c.fillText('w₁ → flat direction (crawl)', W - 200, H - 8);
        c.save(); c.translate(14, H / 2 + 60); c.rotate(-Math.PI / 2); c.fillText('w₂ → steep (zig-zag)', 0, 0); c.restore();
        /* trails and balls */
        [['gd', GD], ['mom', MOM]].forEach(([k, col]) => {
          const p = paths[k].slice(0, pos + 1);
          c.strokeStyle = col; c.lineWidth = 2; c.beginPath(); p.forEach((w, i) => (i ? c.lineTo(X(w[0]), Y(w[1])) : c.moveTo(X(w[0]), Y(w[1])))); c.stroke();
          c.fillStyle = col; p.forEach((w) => { c.beginPath(); c.arc(X(w[0]), Y(w[1]), 2.5, 0, 7); c.fill(); });
          const e = p[p.length - 1]; c.beginPath(); c.arc(X(e[0]), Y(e[1]), 7, 0, 7); c.fill();
        });
        const g = paths.gd[pos], m = paths.mom[pos];
        const flip = pos > 0 && Math.sign(g[1]) !== Math.sign(paths.gd[pos - 1][1]);
        q('txt').innerHTML = pos === 0
          ? `Both balls start at (${fmt(w0[0])}, ${fmt(w0[1])}), loss ${fmt(L(w0), 3)}. Press <b>▶ Play</b>.`
          : `Step ${pos} of ${N} · <b style="color:${GD}">GD</b> at (${fmt(g[0], 3)}, ${fmt(g[1], 3)}), loss ${fmt(L(g), 3)}${flip ? ' (w₂ flipped sign: <b>zig-zag</b>)' : ''} · <b style="color:${MOM}">momentum</b> at (${fmt(m[0], 3)}, ${fmt(m[1], 3)}), loss ${fmt(L(m), 3)}` +
            (pos === N ? (L(m) < L(g) ? ' · momentum got lower.' : ` · with β = ${beta} momentum <b>overshot</b>: too much memory.`) : '');
      }
      const playBtn = el.querySelector('.ca-play');
      function stop() { clearInterval(timer); timer = null; playBtn.textContent = '▶ Play'; }
      function next() { if (pos < N) { pos++; draw(); } else stop(); }
      el.addEventListener('click', (e) => {
        const act = e.target.closest('[data-a]')?.dataset.a; if (!act) return;
        if (act === 'play') { if (timer) return stop(); if (pos >= N) pos = 0; playBtn.textContent = '⏸ Pause'; next(); timer = setInterval(next, cfg.speed ?? 600); }
        if (act === 'step') { stop(); next(); }
        if (act === 'reset') { stop(); pos = 0; draw(); }
      });
      q('beta').addEventListener('change', () => { stop(); beta = +q('beta').value; pos = 0; simulate(); draw(); });
      simulate(); draw();
      let lastW = 0; new ResizeObserver(() => { const w = el.clientWidth; if (Math.abs(w - lastW) > 2) { lastW = w; draw(); } }).observe(el);
    }
  });
})();
