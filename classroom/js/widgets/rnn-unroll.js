/* Lab: an RNN unrolled through time, animated one small step at a time in the slides' notation (📄 M7 slides 20–21, 33–38).
   Each time step is drawn as:  x → [sum z = W_hh·h_prev + W_hx·x] → (tanh) → h → [o = W_ho·h] → loss
   Forward fills the boxes in blue. Backward walks the same boxes in red, one "level" per click, and says in plain words
   what is being multiplied and why (product rule or tanh's slope 1 − h²). Finally the shared-weight pieces are added up.
   config: { Whh: "0.5", Whx: "1", Who: "2", b: "", xs: "1; 0.5; -1", loss: "mse-last" | "ce" | "none",
             target: "0.5" (mse-last), ys: "1 0; 0 1; 1 0" (ce), speed: 1600 } */
(function () {
  'use strict';
  const { esc, fmt, parseMatrix, parseNums } = CU;
  const mv = (M, v) => M.map((r) => r.reduce((s, w, j) => s + w * v[j], 0));
  const T_ = (M) => M[0].map((_, j) => M.map((r) => r[j]));
  const add = (a, b) => a.map((v, i) => v + b[i]);
  const had = (a, b) => a.map((v, i) => v * b[i]);
  const outer = (a, b) => a.map((x) => b.map((y) => x * y));
  const addM = (A, B) => A.map((r, i) => r.map((v, j) => v + B[i][j]));
  const zeros = (r, c) => Array.from({ length: r }, () => Array(c).fill(0));
  const V = (v, d = 4) => (v.length === 1 ? fmt(v[0], d) : `[${v.map((x) => fmt(x, d)).join(', ')}]`);
  const Mx = (M, d = 4) => (M.length === 1 && M[0].length === 1 ? fmt(M[0][0], d) : `[${M.map((r) => `[${r.map((x) => fmt(x, d)).join(', ')}]`).join(', ')}]`);
  const softmax = (z) => { const m = Math.max(...z); const e = z.map((v) => Math.exp(v - m)); const s = e.reduce((a, b) => a + b, 0); return e.map((v) => v / s); };
  const P = (v) => (v.length === 1 && v[0] < 0 ? `(${fmt(v[0], 4)})` : V(v));

  Widgets.register('rnn-unroll', {
    mount(el, cfg) {
      const pm = (k, def) => parseMatrix(cfg[k] ?? def, k);
      const A = pm('Whh', '0.5'), B = pm('Whx', '1'), xsM = pm('xs', '1; 0.5; -1');
      const C = cfg.Who ? pm('Who', cfg.Who) : null;
      const bad = [A, B, xsM, C].find((m) => m && m.error);
      if (bad) { el.innerHTML = `<div class="widget-missing">${esc(bad.error)}</div>`; return; }
      const Whh = A.m, Whx = B.m, Who = C ? C.m : null, xs = xsM.m, T = xs.length, h = Whh.length;
      const scalar = h === 1 && Whx[0].length === 1 && (!Who || Who.length === 1);
      const bh = cfg.b ? parseNums(cfg.b) : Array(h).fill(0);
      const loss = Who ? (cfg.loss || 'ce') : 'none';
      const ys = loss === 'ce' ? parseMatrix(cfg.ys || '', 'ys').m : null;
      const target = loss === 'mse-last' ? parseNums(cfg.target ?? '0') : null;
      const hasLoss = (t) => loss === 'ce' || (loss === 'mse-last' && t === T);

      /* ---------- the numbers ---------- */
      const H = [Array(h).fill(0)], Z = [null], O = [null], Pp = [null], Lt = [null];
      for (let t = 1; t <= T; t++) {
        const a = mv(Whh, H[t - 1]), b = mv(Whx, xs[t - 1]); const z = add(add(a, b), bh);
        Z.push({ a, b, z }); H.push(z.map(Math.tanh));
        if (Who) { const o = mv(Who, H[t]); O.push(o);
          if (loss === 'ce' && ys) { const p = softmax(o); Pp.push(p); const k = ys[t - 1].indexOf(Math.max(...ys[t - 1])); Lt.push(-Math.log(p[k])); } else { Pp.push(null); Lt.push(null); } }
      }
      let Ltot = null; const gO = Array(T + 1).fill(null);
      if (loss === 'ce') { Ltot = Lt.slice(1).reduce((s, v) => s + v, 0); for (let t = 1; t <= T; t++) gO[t] = Pp[t].map((p, k) => p - ys[t - 1][k]); }
      if (loss === 'mse-last') { Ltot = 0.5 * O[T].reduce((s, v, k) => s + (v - target[k]) ** 2, 0); for (let t = 1; t <= T; t++) gO[t] = t === T ? O[T].map((v, k) => v - target[k]) : O[T].map(() => 0); }
      const local = [], fut = [], dH = [], D = [], back = [], slope = [];
      if (loss !== 'none') for (let t = T; t >= 1; t--) {
        local[t] = hasLoss(t) ? mv(T_(Who), gO[t]) : Array(h).fill(0);
        fut[t] = t === T ? Array(h).fill(0) : back[t + 1];
        dH[t] = add(local[t], fut[t]); slope[t] = H[t].map((v) => 1 - v * v); D[t] = had(dH[t], slope[t]);
        back[t] = mv(T_(Whh), D[t]);
      }
      const pWhh = [], pWhx = [], pWho = [];
      for (let t = 1; t <= T && loss !== 'none'; t++) { pWhh[t] = outer(D[t], H[t - 1]); pWhx[t] = outer(D[t], xs[t - 1]); pWho[t] = hasLoss(t) ? outer(gO[t], H[t]) : null; }
      const sum = (arr) => arr.slice(1).filter(Boolean).reduce((S, M) => addM(S, M));

      /* ---------- the script: one entry per click ---------- */
      const S = []; let lvl = 0;
      const step = (ph, t, on, title, plain, rule, calc, grads) => S.push({ ph, t, on, title, plain, rule, calc, grads: grads || {} });
      const mul = scalar ? '×' : '·';
      /* forward = the handwritten standard: ② each time step z → h → o (row × column, write the products, add),
         ③ output probabilities, ④ loss. */
      const f4 = (x) => fmt(x, 4);
      const term = (w, v) => `${f4(w)}(${f4(v)})`;
      const joinS = (arr) => arr.join(' + ').replace(/\+ [−-]/g, '− ');
      const rowsCalc = (lhs, parts, bias) => {          // parts: [[W, v], ...]
        const n = parts[0][0].length;
        return Array.from({ length: n }, (_, i) => {
          const bt = bias ? [f4(bias[i])] : [];
          const ex = parts.flatMap(([W, v]) => W[i].map((w, j) => term(w, v[j])));
          const pr = parts.flatMap(([W, v]) => W[i].map((w, j) => f4(w * v[j])));
          const tot = parts.reduce((s0, [W, v]) => s0 + W[i].reduce((s1, w, j) => s1 + w * v[j], 0), 0) + (bias ? bias[i] : 0);
          return `${n > 1 ? `row ${i + 1}: ` : `${lhs} = `}${joinS([...ex, ...bt])}${ex.length + bt.length > 1 ? ` = ${joinS([...pr, ...bt])}` : ''} = <b>${f4(tot)}</b>`;
        }).join('<br>');
      };
      const bo = Who ? Array(Who.length).fill(0) : null;
      for (let t = 1; t <= T; t++) {
        step('f', t, [`x${t}`, `h${t - 1}`, `z${t}`, `ex${t}`, `eh${t}`], `② Time step ${t} · z${t} (the sum)`,
          `The cell takes the previous memory h${t - 1} and today's input x${t}, multiplies each by its weight (row × column) and adds the bias.`,
          `z${t} = W_hh·h${t - 1} + W_hx·x${t} + b_h (📄 M7 slide 20)`,
          (scalar ? '' : `W_hh (${Whh.length}×${Whh[0].length}) · h${t - 1} (${h}×1) + W_hx (${Whx.length}×${Whx[0].length}) · x${t} (${xs[t - 1].length}×1) + b_h<br>`)
            + rowsCalc(`z${t}`, [[Whh, H[t - 1]], [Whx, xs[t - 1]]], bh) + (scalar ? '' : `<br>→ z${t} = <b>${V(Z[t].z)}</b>`));
        step('f', t, [`z${t}`, `tanh${t}`, `h${t}`], `② Time step ${t} · h${t} (tanh)`,
          'tanh squeezes each number into the range −1 … 1. The result is the new memory h.',
          `h${t} = tanh(z${t}) (📄 M7 slide 20)`,
          Z[t].z.map((v, i) => `tanh(${f4(v)}) = ${f4(H[t][i])}`).join(', ') + ` → h${t} = <b>${V(H[t])}</b>`);
        if (Who) step('f', t, [`h${t}`, `o${t}`, `eo${t}`], `② Time step ${t} · o${t} (the output)`,
          'The output layer multiplies h by W_ho (row × column) and adds the output bias.',
          `o${t} = W_ho·h${t} + b_o (📄 M7 slide 21)`,
          rowsCalc(`o${t}`, [[Who, H[t]]], bo) + (Who.length > 1 ? `<br>→ o${t} = <b>${V(O[t])}</b>` : ''));
      }
      step('f', T, [], '② Summary table',
        'Collect the results of every time step in one table before moving on.',
        '',
        `<table class="rnn-u-tbl"><tr><th>Time</th><th>zₜ</th><th>hₜ</th>${Who ? '<th>oₜ</th>' : ''}</tr>`
          + Array.from({ length: T }, (_, i) => i + 1).map((t) => `<tr><td>${t}</td><td>${V(Z[t].z)}</td><td>${V(H[t])}</td>${Who ? `<td>${V(O[t])}</td>` : ''}</tr>`).join('') + '</table>');
      if (loss === 'ce') {
        for (let t = 1; t <= T; t++) {
          const e = O[t].map(Math.exp), se = e.reduce((a0, b0) => a0 + b0, 0);
          step('f', t, [`o${t}`, `L${t}`], `③ Output probabilities · P${t}`,
            'Softmax turns the output scores into probabilities: e to the power of each score, divided by the total.',
            'p_i = e^(o_i) / Σ_j e^(o_j) (📄 M7 slide 31)',
            O[t].map((v, i) => `e^${f4(v)} = ${f4(e[i])}`).join(', ') + ` · total = ${f4(se)}<br>`
              + `P${t} = [${e.map((v) => `${f4(v)}/${f4(se)}`).join(', ')}] = <b>${V(Pp[t])}</b>`);
        }
        for (let t = 1; t <= T; t++) {
          step('f', t, [`L${t}`], `④ Loss · L${t}`,
            'Cross-entropy: −log of the probability given to the right answer (log = natural log).',
            'L_t = −Σ_i y_t,i · log p_t,i (📄 M7 slides 31, 34)',
            `target y${t} = ${V(ys[t - 1])}: L${t} = −[${ys[t - 1].map((y, i) => `(${f4(y)})log(${f4(Pp[t][i])})`).join(' + ')}] = <b>${f4(Lt[t])}</b>`);
        }
      }
      if (loss === 'mse-last') step('f', T, [`o${T}`, `L${T}`], '④ Loss',
        'The loss measures how far the last output is from the target.',
        'L = ½(o_T − target)² (the loss the question gives)',
        `L = ½(${V(O[T])} − ${V(target)})² = <b>${f4(Ltot)}</b>`);
      if (loss !== 'none') {
        if (loss === 'ce') step('f', T, [], '④ Loss · total sequence loss', loss === 'ce' ? 'Add the losses of all steps. Now walk backwards to find the gradient of each weight.' : 'Now walk backwards from the loss to find the gradient of each weight.',
          '', loss === 'ce' ? `Total sequence loss L = Σ Lₜ = ${Lt.slice(1).map((v) => fmt(v, 4)).join(' + ')} = <b>${fmt(Ltot, 4)}</b>` : `L = <b>${fmt(Ltot, 4)}</b>`);
        /* ⑤ output gradients */
        for (let t = T; t >= 1; t--) if (hasLoss(t))
          step('b', t, [`L${t}`, `o${t}`], `⑤ Output gradients · ∂L/∂o${t}`,
            loss === 'ce' ? 'Start at the loss. How should the output scores change? For softmax + cross-entropy the slope is simply (predicted probabilities − the true one-hot answer).'
              : 'Start at the loss. How should the output change? For L = ½(o − target)² the slope is simply (o − target). The other steps have no loss, so their output gradient is 0.',
            loss === 'ce' ? '∂Lₜ/∂oₜ = Pₜ − yₜ (P from step ③; 📄 M7 slides 34, 37)' : '∂L/∂o_T = o_T − target',
            `∂L/∂o${t} = ${loss === 'ce' ? `${V(Pp[t])} − ${V(ys[t - 1])}` : `${V(O[t])} − ${V(target)}`} = <b>${V(gO[t])}</b>`, { [`o${t}`]: gO[t] });
        /* ⑥ back through time */
        const WhoT = T_(Who), WhhT = T_(Whh);
        for (let t = T; t >= 1; t--) {
          const parts = [[WhoT, hasLoss(t) ? gO[t] : Array(Who.length).fill(0)], [WhhT, t < T ? D[t + 1] : Array(h).fill(0)]];
          const formula = `W_hoᵀ·∂L/∂o${t} (local${hasLoss(t) ? '' : ' = 0, no loss here'}) + W_hhᵀ·∂L/∂z${t + 1} (future${t < T ? '' : ` = 0, no step ${t + 1}`})`;
          step('b', t, [`h${t}`, ...(hasLoss(t) ? [`o${t}`, `eo${t}`] : []), ...(t < T ? [`z${t + 1}`, `eh${t + 1}`] : [])], `⑥ Back through time · t = ${t} · ∂L/∂h${t}`,
            t === T ? 'This is the last step, so nothing comes back from the future. h gets only the LOCAL part: the gradient from its own output, (gradient on o) × W_ho.'
              : (hasLoss(t) ? `h${t} was used twice: by its own output o${t} (LOCAL part) and by the next step's sum z${t + 1} (FUTURE part). Add both.`
                : `There is no loss at t = ${t}, so the local part is 0. h${t} only gets the FUTURE part: the gradient on z${t + 1} × W_hh.`),
            `∂L/∂h${t} = ${formula} (📄 M7 slide 34, eq. 18)`,
            (scalar ? '' : `${formula}<br>`) + rowsCalc(`∂L/∂h${t}`, parts, null) + (scalar ? '' : `<br>→ ∂L/∂h${t} = <b>${V(dH[t])}</b>`), { [`h${t}`]: dH[t] });
          step('b', t, [`h${t}`, `tanh${t}`, `z${t}`], `⑥ Back through time · t = ${t} · ∂L/∂z${t}`,
            'h was made by tanh(z). Going backwards through tanh, multiply by tanh\'s slope at this point, 1 − h². If |h| is close to 1 the slope is close to 0 and the gradient shrinks: that is the vanishing gradient.',
            'tanh rule: ∂L/∂zₜ = ∂L/∂hₜ × (1 − hₜ²), entry by entry',
            dH[t].map((g, i) => `${f4(g)} × (1 − ${H[t][i] < 0 ? `(${f4(H[t][i])})` : f4(H[t][i])}²) = ${f4(g)} × ${f4(slope[t][i])} = ${f4(D[t][i])}`).join('<br>') + (scalar ? '' : `<br>→ ∂L/∂z${t} = <b>${V(D[t])}</b>`), { [`z${t}`]: D[t] });
        }
        /* ⑦ parameter gradients */
        const tbl = (pc) => pc.slice(1).filter(Boolean).map((m) => Mx(m)).join(' + ');
        const pieces = (pc, g, v, name, vname) => Array.from({ length: T }, (_, i) => i + 1).filter((t) => pc[t])
          .map((t) => `t = ${t}: ${name}${t} · ${vname(t)}ᵀ = ${P(g(t))} ${mul} ${P(v(t))} = `
            + (scalar ? '' : `[${g(t).map((a0) => `[${v(t).map((b0) => `${f4(a0)}(${f4(b0)})`).join(', ')}]`).join(', ')}] = `) + Mx(pc[t])).join('<br>');
        const all = (k) => Array.from({ length: T }, (_, i) => `${k}${i + 1}`);
        const trainWho = cfg.trainWho !== false, biases = cfg.biases !== false;
        if (trainWho) step('g', T, all('eo'), '⑦ Parameter gradients · ∂L/∂W_ho',
          'W_ho is the SAME weight at every step, so add its piece from every step. Piece = (gradient on the output) × (the h it multiplied).',
          '∂L/∂W_ho = Σₜ ∂L/∂oₜ · hₜᵀ (📄 M7 slide 38, eq. 20)',
          pieces(pWho, (t) => gO[t], (t) => H[t], '∂L/∂o', (t) => `h${t}`) + `<br>sum = ${tbl(pWho)} = <b>${Mx(sum(pWho))}</b>`);
        step('g', T, all('eh'), '⑦ Parameter gradients · ∂L/∂W_hh',
          'Same idea for W_hh. It multiplied the PREVIOUS memory hₜ₋₁, so piece = (gradient on z) × hₜ₋₁.',
          '∂L/∂W_hh = Σₜ ∂L/∂zₜ · hₜ₋₁ᵀ (📄 M7 slide 38, eq. 21)',
          pieces(pWhh, (t) => D[t], (t) => H[t - 1], '∂L/∂z', (t) => `h${t - 1}`) + `<br>sum = ${tbl(pWhh)} = <b>${Mx(sum(pWhh))}</b>`);
        step('g', T, all('ex'), '⑦ Parameter gradients · ∂L/∂W_hx',
          'W_hx multiplied the input xₜ, so piece = (gradient on z) × xₜ.',
          '∂L/∂W_hx = Σₜ ∂L/∂zₜ · xₜᵀ (📄 M7 slide 38, eq. 22)',
          pieces(pWhx, (t) => D[t], (t) => xs[t - 1], '∂L/∂z', (t) => `x${t}`) + `<br>sum = ${tbl(pWhx)} = <b>${Mx(sum(pWhx))}</b>`);
        const vsum = (arr) => arr.reduce((a0, v) => a0.map((x, i) => x + v[i]));
        const lossTs = Array.from({ length: T }, (_, i) => i + 1).filter(hasLoss);
        if (biases) step('g', T, [...all('z'), ...(trainWho ? all('o') : [])], '⑦ Parameter gradients · biases',
          'A bias is added (it multiplies 1), so its piece is just the gradient at that box. Add over all steps.',
          '∂L/∂b_h = Σₜ ∂L/∂zₜ · ∂L/∂b_o = Σₜ ∂L/∂oₜ',
          `∂L/∂b_h = ${Array.from({ length: T }, (_, i) => V(D[i + 1])).join(' + ')} = <b>${V(vsum(D.slice(1, T + 1)))}</b><br>`
            + (trainWho ? `∂L/∂b_o = ${lossTs.map((t) => V(gO[t])).join(' + ')} = <b>${V(vsum(lossTs.map((t) => gO[t])))}</b>` : ''));
        const eta = cfg.eta ? +cfg.eta : null;
        if (eta !== null) step('g', T, [], '⑧ Update the weights',
          'Move every weight a small step against its gradient. The learning rate η says how big the step is.',
          'W_new = W_old − η · ∂L/∂W (📄 M7 slide 38)',
          eta === null ? 'No η is given, so we stop at the gradients. With an η: subtract η × each gradient from its weight, entry by entry.'
            : `W_hh = ${Mx(Whh)} − ${eta}·${Mx(sum(pWhh))} = <b>${Mx(Whh.map((r, i) => r.map((w, j) => w - eta * sum(pWhh)[i][j])))}</b><br>`
              + `W_hx = ${Mx(Whx)} − ${eta}·${Mx(sum(pWhx))} = <b>${Mx(Whx.map((r, i) => r.map((w, j) => w - eta * sum(pWhx)[i][j])))}</b><br>`
              + (trainWho ? `W_ho = ${Mx(Who)} − ${eta}·${Mx(sum(pWho))} = <b>${Mx(Who.map((r, i) => r.map((w, j) => w - eta * sum(pWho)[i][j])))}</b>` : ''));
      }

      if (cfg.backwardOnly) { const keep = S.filter((x) => x.ph !== 'f'); S.length = 0; S.push(...keep); }  // the question asks only for the backward pass

      /* ---------- layout ---------- */
      el.innerHTML = `<div class="ca rnn-u">
        <div class="ca-bar">
          <button type="button" class="btn small-btn" data-a="back">◀ Back</button>
          <button type="button" class="btn small-btn ca-play" data-a="play">▶ Play all</button>
          <button type="button" class="btn small-btn" data-a="step">Step ▶</button>
          <button type="button" class="btn small-btn" data-a="reset">↺ Reset</button>
          <label class="ca-opt">speed <select data-k="v"><option value="2600">slow</option><option value="1600" selected>normal</option><option value="900">fast</option></select></label>
          <span class="ca-opt" data-k="ph"></span>
        </div>
        <div style="overflow-x:auto"><svg data-k="svg" role="img" aria-label="RNN unrolled through time"></svg></div>
        <div class="rnn-u-explain" data-k="txt" aria-live="polite"></div>
      </div>`;
      const q = (k) => el.querySelector(`[data-k="${k}"]`);
      const svg = q('svg');
      const colW = 170, W = 50 + colW * (T + 1);
      const yL = 34, yO = 104, yH = 190, yTan = 246, yZ = 302, yX = 380, Hh = 420;
      const X = (t) => 80 + colW * t;
      svg.setAttribute('viewBox', `0 ${Who ? 0 : 150} ${W} ${Who ? Hh : Hh - 150}`); svg.setAttribute('width', W); svg.setAttribute('height', Who ? Hh : Hh - 150);
      let pos = -1, timer = null;
      const COL = { f: '#4318FF', b: '#D6336C', g: '#2F9E44' };

      function draw() {
        const st = pos >= 0 ? S[pos] : null; const on = new Set(st ? st.on : []); const col = st ? COL[st.ph] : COL.f;
        const known = {}; S.slice(0, pos + 1).forEach((s) => Object.assign(known, s.grads));
        const fDone = (t) => cfg.backwardOnly || st && (st.ph !== 'f' || S.slice(0, pos + 1).some((s) => s.ph === 'f' && s.t >= t));
        const box = (id, x, y, label, val, shown, w = 128) => {
          const hi = on.has(id); const g = known[id]; const hgt = g ? 54 : 40;
          return `<g><rect x="${x - w / 2}" y="${y - 20}" width="${w}" height="${hgt}" rx="9" fill="${hi ? col : '#fff'}" fill-opacity="${hi ? 0.13 : 1}" stroke="${hi ? col : '#c9cfe3'}" stroke-width="${hi ? 2.6 : 1.2}"/>
            <text x="${x}" y="${y - 4}" text-anchor="middle" font-size="12" font-weight="700" fill="#1B2559">${label}</text>
            <text x="${x}" y="${y + 12}" text-anchor="middle" font-size="11" fill="#5a6380">${shown ? esc(val) : '?'}</text>
            ${g ? `<text x="${x}" y="${y + 26}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#D6336C">∂L = ${esc(V(g, 3))}</text>` : ''}</g>`;
        };
        const op = (id, x, y, label) => { const hi = on.has(id); return `<g><circle cx="${x}" cy="${y}" r="17" fill="${hi ? col : '#f4f5fb'}" fill-opacity="${hi ? 0.18 : 1}" stroke="${hi ? col : '#c9cfe3'}" stroke-width="${hi ? 2.6 : 1.2}"/><text x="${x}" y="${y + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#1B2559">${label}</text></g>`; };
        const edge = (id, x1, y1, x2, y2, label, lx, ly) => {
          const hi = on.has(id); const c = hi ? col : '#b9c0d6'; const rev = hi && st.ph === 'b';
          const [a1, b1, a2, b2] = rev ? [x2, y2, x1, y1] : [x1, y1, x2, y2];
          return `<line x1="${a1}" y1="${b1}" x2="${a2}" y2="${b2}" stroke="${c}" stroke-width="${hi ? 3 : 1.4}" ${rev ? 'stroke-dasharray="6 4"' : ''} marker-end="url(#rar${hi ? st.ph : 'n'})"/>
            ${label ? `<text x="${lx}" y="${ly}" font-size="11.5" fill="${hi ? c : '#8a93ad'}" font-weight="${hi ? 700 : 500}">${label}</text>` : ''}`;
        };
        const line = (x1, y1, x2, y2, hiId) => { const hi = on.has(hiId); if (hi && st.ph === 'b') [x1, y1, x2, y2] = [x2, y2, x1, y1]; return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${hi ? col : '#b9c0d6'}" stroke-width="${hi ? 3 : 1.4}" marker-end="url(#rar${hi ? st.ph : 'n'})" ${hi && st.ph === 'b' ? 'stroke-dasharray="6 4"' : ''}/>`; };
        let s = `<defs>${[['n', '#b9c0d6'], ['f', COL.f], ['b', COL.b], ['g', COL.g]].map(([k, c]) => `<marker id="rar${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${c}"/></marker>`).join('')}</defs>`;
        s += box('h0', X(0), yH, 'h0', V(H[0]), true, 110);
        for (let t = 1; t <= T; t++) {
          s += edge(`eh${t}`, X(t - 1) + 56, yH + 10, X(t) - 60, yZ - 8, 'W_hh', (X(t - 1) + X(t)) / 2 - 6, (yH + yZ) / 2 - 6);
          s += edge(`ex${t}`, X(t), yX - 21, X(t), yZ + 22, 'W_hx', X(t) + 8, (yX + yZ) / 2 + 4);
          s += line(X(t), yZ - 21, X(t), yTan + 18, `tanh${t}`);
          s += line(X(t), yTan - 18, X(t), yH + 22, `tanh${t}`);
          if (Who) { s += edge(`eo${t}`, X(t), yH - 21, X(t), yO + 22, 'W_ho', X(t) + 8, (yH + yO) / 2 + 4);
            if (hasLoss(t)) { s += line(X(t), yO - 21, X(t), yL + 20, `L${t}`);
              s += box(`L${t}`, X(t), yL, loss === 'ce' ? `L${t} (softmax + CE)` : 'L = ½(o − target)²', loss === 'ce' ? fmt(Lt[t], 4) : fmt(Ltot, 4), fDone(t) && (cfg.backwardOnly || S.slice(0, pos + 1).some((x) => x.on.includes(`L${t}`))), 150); } }
          s += box(`x${t}`, X(t), yX, `x${t}`, V(xs[t - 1]), true);
          s += box(`z${t}`, X(t), yZ, `z${t} (sum)`, V(Z[t].z), fDone(t) || (st && st.ph === 'f' && st.t === t));
          s += op(`tanh${t}`, X(t), yTan, 'tanh');
          s += box(`h${t}`, X(t), yH, `h${t}`, V(H[t]), fDone(t) && (cfg.backwardOnly || S.slice(0, pos + 1).some((x) => x.on.includes(`h${t}`) || x.ph !== 'f')));
          if (Who) s += box(`o${t}`, X(t), yO, `o${t}`, V(O[t]), fDone(t) && (cfg.backwardOnly || S.slice(0, pos + 1).some((x) => x.on.includes(`o${t}`) || x.ph !== 'f')));
        }
        svg.innerHTML = s;
        q('txt').innerHTML = st ? `<div class="rx-title" style="color:${col}">${st.title}</div>
            <div class="rx-plain"><b>In simple words:</b> ${st.plain}</div>
            ${st.rule ? `<div class="rx-rule"><b>Rule:</b> ${st.rule}</div>` : ''}
            <div class="rx-calc"><b>Calculation:</b> ${st.calc}</div>`
          : `<div class="rx-plain">${cfg.backwardOnly ? '<b>Backward pass only:</b> the forward values are already filled in. ' : ''}Press <b>▶ Play all</b> to watch everything, or <b>Step ▶</b> to go one small step at a time (<b>◀ Back</b> to go back).<br>
             The clicks follow the solution's steps: ${[cfg.backwardOnly ? '' : `<b>②</b> each time step z → h${Who ? ' → o' : ''}, then the summary table`, !cfg.backwardOnly && loss === 'ce' ? '<b>③</b> output probabilities' : '', !cfg.backwardOnly && loss !== 'none' ? '<b>④</b> loss' : '', loss !== 'none' ? '<b>⑤</b> output gradients, <b>⑥</b> back through time (∂L/∂hₜ, then ∂L/∂zₜ), <b>⑦</b> parameter gradients' : ''].filter(Boolean).join(' → ')}.<br>
             <span style="color:${COL.f}">Blue</span> = forward, <span style="color:${COL.b}">red (dashed, arrows reversed)</span> = backward, <span style="color:${COL.g}">green</span> = adding up. The red "∂L =" under a box is its gradient once computed.<br>
             ${loss !== 'none' ? '<b>Only two rules are used backwards:</b> (1) product: a factor gets (gradient on the result) × (the other factor); (2) tanh: multiply by 1 − h².' : ''}</div>`;
        q('ph').innerHTML = st ? `step ${pos + 1} / ${S.length} · ${st.ph === 'f' ? 'forward' : st.ph === 'b' ? 'backward' : 'adding up'}` : `${S.length} steps`;
      }
      const playBtn = el.querySelector('.ca-play');
      const stop = () => { clearInterval(timer); timer = null; playBtn.textContent = '▶ Play all'; };
      const next = () => { if (pos < S.length - 1) { pos++; draw(); } else stop(); };
      el.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
        if (a === 'play') { if (timer) return stop(); if (pos >= S.length - 1) pos = -1; playBtn.textContent = '⏸ Pause'; next(); timer = setInterval(next, +q('v').value); }
        if (a === 'step') { stop(); next(); }
        if (a === 'back') { stop(); if (pos > -1) { pos--; draw(); } }
        if (a === 'reset') { stop(); pos = -1; draw(); }
      });
      draw();
    }
  });
})();
