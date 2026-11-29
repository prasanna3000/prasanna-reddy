/* Lab: a linear SVM you can steer. Pick a past-paper dataset, set w₁, w₂ and b,
   and watch the line f(x) = wᵀx + b = 0, the margin lines f = ±1 and the band between them.
   Every point is checked against its constraint yᵢ(wᵀxᵢ + b) ≥ 1:
     outside the band (fine) · on the margin (a support vector) · inside the band · wrong side.
   Soft margin adds the hinge loss max(0, 1 − yᵢf(xᵢ)) of each point and the objective ½‖w‖² + C·Σ hinge.
   config: { data: 'feb2026' | 'pp6' | 'sep2025' | 'mar2026' | 'ds2023' | 'y2022', soft: bool } */
(function () {
  'use strict';
  const { fmt, esc } = CU;

  const SETS = {
    feb2026: { name: 'Feb 2026 Q5', soft: false, C: 1,
      pts: [[2, 2, 1], [4, 4, 1], [2, 0, -1], [4, 0, -1]],
      models: [['Line (b): x₂ = 1', [0, 1, -1]], ['Line (c): x₂ − x₁ = −1', [-1, 1, 1]]] },
    pp6: { name: 'Practice Paper Q6', soft: false, C: 1,
      pts: [[2, 2, 1], [4, 3, 1], [0, 0, -1], [-1, 0, -1]],
      models: [['Solver: w = (½, ½), b = −1', [0.5, 0.5, -1]]] },
    sep2025: { name: 'Sep 2025 Q5', soft: true, C: 1,
      pts: [[0, 0, -1], [2, 2, 1], [2, 0, -1], [0, 2, 1]],
      models: [['Model A: w = (1, 1), b = −1.5', [1, 1, -1.5]], ['Model B: w = (1, −1), b = 0', [1, -1, 0]]] },
    mar2026: { name: 'Mar 2026 Q6', soft: true, C: 1,
      pts: [[3, 3, 1], [5, 5, 1], [3, 0, -1], [5, 0, -1]],
      models: [['Given: w = (1, −1), b = 0', [1, -1, 0]]] },
    ds2023: { name: '2023 DS makeup Q2A', soft: false, C: 1,
      pts: [[2, 2, 1], [4, 3, 1], [5, 3, 1], [5, 6, 1], [-1, -1, -1], [-3, -3, -1], [-4, -2, -1]],
      models: [['SVM: w = (⅓, ⅓), b = −⅓', [1 / 3, 1 / 3, -1 / 3]]] },
    y2022: { name: '2022 regular Q1c', soft: false, C: 1,
      pts: [[-1, 3, 1], [1, 3, -1], [-1, 1, -1]],
      models: [['From the dual: w = (−1, 1), b = −3', [-1, 1, -3]]] }
  };
  const EPS = 1e-9;
  const SUB = ['₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];

  function status(z) {
    if (z > 1 + 1e-6) return { k: 'out', txt: 'beyond the margin ✓', col: 'green' };
    if (Math.abs(z - 1) <= 1e-6) return { k: 'sv', txt: 'on the margin: support vector', col: 'yellow' };
    if (z > EPS) return { k: 'in', txt: 'inside the band (margin error)', col: 'orange' };
    if (Math.abs(z) <= EPS) return { k: 'line', txt: 'on the line', col: 'pink' };
    return { k: 'wrong', txt: 'wrong side: misclassified', col: 'pink' };
  }

  Widgets.register('svm-margin', {
    mount(el, cfg) {
      let set = SETS[cfg.data] ? cfg.data : 'feb2026';
      const slider = (k, lab, min, max) => `<label class="field"><span>${lab} = <input data-k="${k}n" type="number" step="0.05" style="width:6.5em"></span>
        <input data-k="${k}" type="range" min="${min}" max="${max}" step="0.05"></label>`;
      el.innerHTML = `
        <div class="lab">
          <div class="lab-controls paper">
            <div class="btn-row" data-k="sets">${Object.entries(SETS).map(([k, s]) => `<button class="btn" type="button" data-set="${k}">${s.name}</button>`).join('')}</div>
            <div class="btn-row" data-k="models"></div>
            <div class="field-row">${slider('w1', 'w₁', -3, 3)}${slider('w2', 'w₂', -3, 3)}${slider('b', 'b', -8, 8)}</div>
            <div class="field-row">
              <label class="field" style="flex-direction:row;align-items:center"><input data-k="soft" type="checkbox"> Soft margin (hinge loss)</label>
              <label class="field"><span>C = <input data-k="C" type="number" step="0.1" min="0" style="width:6em"></span></label>
            </div>
            <div class="readout" data-k="read"></div>
          </div>
          <div class="board mini"><div class="board-title">● = +1 · ▢ = −1 · solid line f = 0 · dashed lines f = ±1 · shaded band = margin</div><canvas data-k="cv"></canvas></div>
        </div>`;
      const q = (k) => el.querySelector(`[data-k="${k}"]`);
      const st = { w1: 0, w2: 0, b: 0 };   /* exact values; the sliders only mirror them (a range input snaps to its step) */
      const val = (k) => (k in st ? st[k] : Number(q(k).value) || 0);

      function linePts(w1, w2, b, c, lim) {
        const [x0, x1, y0, y1] = lim, big = 1e3;
        if (Math.abs(w2) >= Math.abs(w1)) return [[x0 - big, (c - b - w1 * (x0 - big)) / w2], [x1 + big, (c - b - w1 * (x1 + big)) / w2]];
        return [[(c - b - w2 * (y0 - big)) / w1, y0 - big], [(c - b - w2 * (y1 + big)) / w1, y1 + big]];
      }

      function render() {
        const S = SETS[set];
        const w1 = val('w1'), w2 = val('w2'), b = val('b'), C = Math.max(0, val('C')), soft = q('soft').checked;
        const nw = Math.hypot(w1, w2);
        const xs = S.pts.map((p) => p[0]), ys = S.pts.map((p) => p[1]);
        const lim = [Math.min(...xs) - 1.5, Math.max(...xs) + 1.5, Math.min(...ys) - 1.5, Math.max(...ys) + 1.5];
        const rows = S.pts.map((p, i) => {
          const f = w1 * p[0] + w2 * p[1] + b, z = p[2] * f;
          return { p, i, f, z, st: status(z), hinge: Math.max(0, 1 - z) };
        });
        const series = [];
        if (nw > EPS) {
          const lo = linePts(w1, w2, b, -1, lim), hi = linePts(w1, w2, b, 1, lim);
          series.push({ points: [lo[0], lo[1], hi[1], hi[0]], kind: 'fill', color: 'blue', alpha: 0.14 });
          series.push({ points: lo, kind: 'line', color: 'blue', width: 1.6, dash: [6, 5] });
          series.push({ points: hi, kind: 'line', color: 'blue', width: 1.6, dash: [6, 5] });
          series.push({ points: linePts(w1, w2, b, 0, lim), kind: 'line', color: 'white', width: 2.6 });
        }
        rows.forEach((r) => {
          series.push({ points: [[r.p[0], r.p[1]]], kind: r.p[2] > 0 ? 'dots' : 'squares', color: r.st.col, radius: 7, size: 6.5, width: 2.6 });
          series.push({ points: [[r.p[0], r.p[1]]], kind: 'text', text: 'X' + SUB[r.i], color: 'white', dx: 10, dy: -12, size: 14 });
        });
        ChalkPlot.draw(q('cv'), { height: 300, equal: true, xlim: [lim[0], lim[1]], ylim: [lim[2], lim[3]], xlabel: 'x₁', ylabel: 'x₂', series });

        const minz = Math.min(...rows.map((r) => r.z));
        const sumH = rows.reduce((a, r) => a + r.hinge, 0);
        const half = 0.5 * (w1 * w1 + w2 * w2);
        const table = `<div class="table-wrap"><table class="chalk-table"><thead><tr><th>Point</th><th>y</th><th>f = wᵀx + b</th><th>y·f</th><th>Status</th>${soft ? '<th>Hinge max(0, 1 − y·f)</th>' : ''}</tr></thead><tbody>
          ${rows.map((r) => `<tr><td>X${SUB[r.i]} (${r.p[0]}, ${r.p[1]})</td><td>${r.p[2] > 0 ? '+1' : '−1'}</td><td>${fmt(r.f, 3)}</td><td>${fmt(r.z, 3)}</td><td>${r.st.txt}</td>${soft ? `<td>${fmt(r.hinge, 3)}</td>` : ''}</tr>`).join('')}
          </tbody></table></div>`;
        let msg;
        if (nw <= EPS) msg = `<p class="lab-msg bad">w = 0 is not a line. Move w₁ or w₂.</p>`;
        else if (soft) {
          msg = `<p>½‖w‖² = ½(${fmt(w1, 3)}² + ${fmt(w2, 3)}²) = <b>${fmt(half, 4)}</b> · Σ hinge = <b>${fmt(sumH, 4)}</b></p>
            <p class="lab-msg ${sumH < EPS ? 'good' : 'warn'}">Objective ½‖w‖² + C·Σ hinge = ${fmt(half, 4)} + ${fmt(C, 3)} × ${fmt(sumH, 4)} = <b>${fmt(half + C * sumH, 4)}</b>. Smaller is better: compare models with the buttons above.</p>`;
        } else if (minz >= 1 - 1e-6) {
          const canon = Math.abs(minz - 1) <= 1e-6;
          msg = `<p class="lab-msg good">Every constraint yᵢ(wᵀxᵢ + b) ≥ 1 holds.</p>
            <p>‖w‖ = ${fmt(nw, 4)} · margin 1/‖w‖ = <b>${fmt(1 / nw, 4)}</b> · full width 2/‖w‖ = ${fmt(2 / nw, 4)}${canon ? ' · the closest point sits on f = ±1, so 1/‖w‖ is the true margin.' : `. No point touches f = ±1 yet (smallest y·f = ${fmt(minz, 3)}): shrink w and b together to widen the band.`}</p>`;
        } else if (minz > EPS) {
          msg = `<p class="lab-msg warn">The line separates the data, but some point has y·f < 1, so it is not in the SVM's scaled form.</p>
            <p>True distance of the closest point = (smallest y·f)/‖w‖ = ${fmt(minz, 3)}/${fmt(nw, 3)} = <b>${fmt(minz / nw, 4)}</b>. Scale w and b by 1/${fmt(minz, 3)} to make it canonical.</p>`;
        } else msg = `<p class="lab-msg bad">Not a separating line: at least one point is on the wrong side (y·f ≤ 0).</p>`;
        q('read').innerHTML = table + msg;
        ['w1', 'w2', 'b'].forEach((k) => { q(k).value = st[k]; if (document.activeElement !== q(k + 'n')) q(k + 'n').value = +st[k].toFixed(4); });
      }

      function setModel(m) { st.w1 = m[0]; st.w2 = m[1]; st.b = m[2]; render(); }
      function setData(k) {
        set = k; const S = SETS[k];
        q('sets').querySelectorAll('[data-set]').forEach((b) => b.classList.toggle('btn-chalk', b.dataset.set === k));
        q('models').innerHTML = S.models.map(([n], i) => `<button class="btn" type="button" data-m="${i}">${esc(n)}</button>`).join('');
        q('soft').checked = cfg.soft ?? S.soft; q('C').value = S.C;
        setModel(S.models[0][1]);
      }
      q('sets').addEventListener('click', (e) => { const b = e.target.closest('[data-set]'); if (b) { cfg.soft = undefined; setData(b.dataset.set); } });
      q('models').addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) setModel(SETS[set].models[+b.dataset.m][1]); });
      ['w1', 'w2', 'b'].forEach((k) => {
        q(k).addEventListener('input', () => { st[k] = Number(q(k).value); render(); });
        q(k + 'n').addEventListener('input', () => { const v = Number(q(k + 'n').value); if (q(k + 'n').value !== '' && Number.isFinite(v)) { st[k] = v; render(); } });
      });
      q('soft').addEventListener('change', render);
      q('C').addEventListener('input', render);
      setData(set);
    }
  });
})();
