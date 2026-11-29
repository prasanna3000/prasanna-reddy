/* Figure: a fixed chalk drawing for a board, drawn by ChalkPlot from the config.
   config: { title, caption, height, xlim, ylim, equal, xlabel, ylabel,
             series: [ ChalkPlot series: dots | line | path | fill | squares | text ] }
   A series may give a formula instead of points, so curves stay short in the content files:
     fx: "x*x - 1", domain: [a, b]            → y = f(x) sampled over [a, b]
     px: "2*cos(t)", py: "sin(t)"             → a closed curve, t from 0 to 2π (ellipses, circles)
   Formulas are plain JavaScript with Math's functions in scope (cos, sin, sqrt, …).
   It redraws when the board changes width, so it stays sharp on phones. */
(function () {
  'use strict';
  const { md } = CU;   /* title and caption use the site's markup: **bold**, [[a, b], [c, d]] matrices, x_{A} */

  Widgets.register('plot-figure', {
    mount(el, cfg) {
      el.innerHTML = `
        <figure class="fig">
          <div class="board mini">${cfg.title ? `<div class="board-title">${md(cfg.title)}</div>` : ''}<canvas></canvas></div>
          ${cfg.caption ? `<figcaption class="fig-cap">${md(cfg.caption)}</figcaption>` : ''}
        </figure>`;
      const cv = el.querySelector('canvas');
      const fn = (arg, expr) => new Function(arg, 'with (Math) { return (' + expr + '); }');
      const series = (cfg.series || []).map((s) => {
        if (s.fx) {
          const f = fn('x', s.fx), [a, b] = s.domain || cfg.xlim || [-1, 1], n = s.n || 160;
          return { ...s, points: Array.from({ length: n + 1 }, (_, i) => { const x = a + ((b - a) * i) / n; return [x, f(x)]; }) };
        }
        if (s.px && s.py) {
          const fx = fn('t', s.px), fy = fn('t', s.py), n = s.n || 180;
          return { ...s, points: Array.from({ length: n + 1 }, (_, i) => { const t = (2 * Math.PI * i) / n; return [fx(t), fy(t)]; }) };
        }
        return s;
      });
      const draw = () => ChalkPlot.draw(cv, {
        height: cfg.height || 260, xlim: cfg.xlim, ylim: cfg.ylim, equal: !!cfg.equal,
        xlabel: cfg.xlabel, ylabel: cfg.ylabel, series
      });
      draw();
      if (window.ResizeObserver) {
        let w = cv.parentElement.clientWidth;
        new ResizeObserver(() => { const n = cv.parentElement.clientWidth; if (n && n !== w) { w = n; draw(); } }).observe(cv.parentElement);
      }
    }
  });
})();
