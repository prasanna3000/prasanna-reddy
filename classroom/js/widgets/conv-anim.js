/* Lab: animated convolution. The filter slides over the (padded) input one position at a time;
   each step highlights the cells the filter touches, shows the multiply-and-add, and fills one cell of the feature map.
   With dilation r > 1 the filter's taps spread out (r − 1 skipped pixels between them): k_eff = k + (k − 1)(r − 1).
   config: { input: "rows", kernel: "rows", stride: 1, padding: 0, dilation: 1, speed: 900 } */
(function () {
  'use strict';
  const { esc, fmt, parseMatrix } = CU;

  Widgets.register('conv-anim', {
    mount(el, cfg) {
      const I = parseMatrix(cfg.input ?? '1 0 0 0 0 1\n0 1 0 0 1 0\n0 0 1 1 0 0\n1 0 0 0 1 0\n0 1 0 0 1 0\n0 0 1 0 1 0', 'Input');
      const K = parseMatrix(cfg.kernel ?? '1 -1 -1\n-1 1 -1\n-1 -1 1', 'Kernel');
      if (I.error || K.error) { el.innerHTML = `<div class="widget-missing">${esc(I.error || K.error)}</div>`; return; }
      let s = cfg.stride ?? 1, p = cfg.padding ?? 0, r = cfg.dilation ?? 1;
      const speed0 = cfg.speed ?? 900;
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      let pos = -1, timer = null, P, oh, ow, O, steps, keh, kew;

      el.innerHTML = `
        <div class="ca">
          <div class="ca-bar">
            <button type="button" class="btn small-btn" data-a="back" title="Previous position">◀ Back</button>
            <button type="button" class="btn small-btn ca-play" data-a="play">▶ Play</button>
            <button type="button" class="btn small-btn" data-a="step" title="Next position">Step ▶</button>
            <button type="button" class="btn small-btn" data-a="reset">↺ Reset</button>
            <label class="ca-opt">stride <select data-k="s"><option>1</option><option>2</option><option>3</option></select></label>
            <label class="ca-opt">padding <select data-k="p"><option>0</option><option>1</option><option>2</option></select></label>
            <label class="ca-opt">dilation r <select data-k="r"><option>1</option><option>2</option><option>3</option></select></label>
            <label class="ca-opt">speed <select data-k="v"><option value="1400">slow</option><option value="900">normal</option><option value="450">fast</option></select></label>
          </div>
          <div class="ca-stage">
            <div class="ca-panel"><div class="ca-lbl" data-k="inlbl"></div><div class="ca-grid" data-k="in"></div></div>
            <div class="ca-op">⋆</div>
            <div class="ca-panel"><div class="ca-lbl">filter ${K.m.length} × ${K.m[0].length}</div><div class="ca-grid ca-kernel" data-k="k"></div></div>
            <div class="ca-op">=</div>
            <div class="ca-panel"><div class="ca-lbl" data-k="outlbl"></div><div class="ca-grid ca-out" data-k="out"></div></div>
          </div>
          <p class="ca-calc" data-k="calc" aria-live="polite"></p>
          <p class="ca-size" data-k="size"></p>
        </div>`;
      const q = (k) => el.querySelector(`[data-k="${k}"]`);
      const setSel = (k, v) => { const sel = q(k); if (![...sel.options].some((o) => o.value === String(v))) sel.add(new Option(String(v))); sel.value = String(v); };
      setSel('s', s); setSel('p', p); setSel('r', r); q('v').value = String([1400, 900, 450].includes(speed0) ? speed0 : 900);
      const kh = K.m.length, kw = K.m[0].length, n = I.m.length, nw = I.m[0].length;

      function setup() {
        keh = kh + (kh - 1) * (r - 1); kew = kw + (kw - 1) * (r - 1);
        P = Array.from({ length: n + 2 * p }, (_, i) => Array.from({ length: nw + 2 * p }, (_, j) => (i >= p && i < n + p && j >= p && j < nw + p ? I.m[i - p][j - p] : 0)));
        oh = Math.floor((n + 2 * p - keh) / s) + 1; ow = Math.floor((nw + 2 * p - kew) / s) + 1;
        q('k').innerHTML = K.m.flat().map((v) => `<span class="ca-cell ca-kcell">${fmt(v)}</span>`).join('');
        q('k').style.setProperty('--c', kw);
        q('in').style.setProperty('--c', nw + 2 * p);
        q('inlbl').textContent = p ? `input ${n} × ${nw}, padded to ${n + 2 * p} × ${nw + 2 * p}` : `input ${n} × ${nw}`;
        const eff = r > 1 ? `, with k_eff = k + (k − 1)(r − 1) = ${kh} + ${kh - 1}·${r - 1} = ${keh} (📄 M6 slides 63–64)` : '';
        if (oh < 1 || ow < 1) {
          O = []; steps = []; q('out').innerHTML = ''; q('outlbl').textContent = 'no output';
          q('size').innerHTML = `The ${r > 1 ? 'dilated ' : ''}filter (${keh} × ${kew}) is bigger than the ${p ? 'padded ' : ''}input: add padding or lower the dilation.`;
          q('calc').textContent = ''; pos = -1; return;
        }
        O = Array.from({ length: oh }, (_, i) => Array.from({ length: ow }, (_, j) => {
          let sum = 0; for (let a = 0; a < kh; a++) for (let c = 0; c < kw; c++) sum += P[i * s + a * r][j * s + c * r] * K.m[a][c]; return sum; }));
        steps = []; for (let i = 0; i < oh; i++) for (let j = 0; j < ow; j++) steps.push([i, j]);
        q('outlbl').textContent = `feature map ${oh} × ${ow}`;
        q('size').innerHTML = `Output size (📄 M6 slide 59): ⌊(n + 2p − k${r > 1 ? '_eff' : ''})/s⌋ + 1 = ⌊(${n} + ${2 * p} − ${keh})/${s}⌋ + 1 = <b>${oh}</b>${eff}`;
        q('out').style.setProperty('--c', ow);
        pos = -1; draw();
      }

      function draw() {
        if (!steps.length) return;
        const cur = pos >= 0 ? steps[pos] : null;
        const r0 = cur ? cur[0] * s : -99, c0 = cur ? cur[1] * s : -99;
        q('in').innerHTML = P.map((row, i) => row.map((v, j) => {
          const pad = i < p || j < p || i >= n + p || j >= nw + p;
          const di = i - r0, dj = j - c0;
          const inSpan = cur && di >= 0 && di < keh && dj >= 0 && dj < kew;
          const tap = inSpan && di % r === 0 && dj % r === 0;
          const cls = `${pad ? ' ca-pad' : ''}${tap ? ' ca-win' : inSpan ? ' ca-gap' : ''}`;
          return `<span class="ca-cell${cls}">${fmt(v)}${tap ? `<small>×${fmt(K.m[di / r][dj / r])}</small>` : ''}</span>`;
        }).join('')).join('');
        q('out').innerHTML = O.map((row, i) => row.map((v, j) => {
          const idx = i * ow + j;
          const cls = idx < pos ? ' ca-done' : idx === pos ? ' ca-now' : ' ca-todo';
          return `<span class="ca-cell${cls}">${idx <= pos ? fmt(v) : ''}</span>`;
        }).join('')).join('');
        if (!cur) {
          q('calc').innerHTML = 'Press <b>▶ Play</b> or <b>Step ▶</b>: the filter starts at the top-left corner.' +
            (r > 1 ? ` With dilation r = ${r}, the 9 orange taps are ${r} pixels apart; the faded cells in between are <b>skipped</b>.` : '');
          return;
        }
        const terms = []; for (let a = 0; a < kh; a++) for (let c = 0; c < kw; c++) terms.push(`${fmt(P[r0 + a * r][c0 + c * r])}×${K.m[a][c] < 0 ? '(' + fmt(K.m[a][c]) + ')' : fmt(K.m[a][c])}`);
        q('calc').innerHTML = `Position ${pos + 1} of ${steps.length} (row ${cur[0] + 1}, column ${cur[1] + 1}): ${terms.join(' + ')} = <b>${fmt(O[cur[0]][cur[1]])}</b>` +
          (pos === steps.length - 1 ? ' · done: every position filled one cell.' : (cur[1] === ow - 1 ? ` · end of the row: jump down by s = ${s}.` : ` · next: slide right by s = ${s}.`));
      }

      const playBtn = el.querySelector('.ca-play');
      function stop() { clearInterval(timer); timer = null; playBtn.textContent = '▶ Play'; }
      function next() { if (pos < steps.length - 1) { pos++; draw(); } else stop(); }
      function play() {
        if (timer) return stop();
        if (!steps.length) return;
        if (pos >= steps.length - 1) pos = -1;
        playBtn.textContent = '⏸ Pause'; next();
        timer = setInterval(next, reduce ? 1600 : +q('v').value);
      }
      el.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
        if (a === 'play') play();
        if (a === 'step') { stop(); next(); }
        if (a === 'back') { stop(); if (pos > -1) { pos--; draw(); } }
        if (a === 'reset') { stop(); pos = -1; draw(); }
      });
      el.addEventListener('change', (e) => {
        const k = e.target.dataset.k; if (!k) return;
        stop();
        if (k === 's' || k === 'p' || k === 'r') { s = +q('s').value; p = +q('p').value; r = +q('r').value; setup(); }
      });
      setup();
    }
  });
})();
