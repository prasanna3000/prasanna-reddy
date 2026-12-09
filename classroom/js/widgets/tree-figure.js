/* Figure: a fixed decision tree, drawn as SVG from the config.
   config: { title, caption, tree }
   A question node: { q: "Outlook", n: "9 Yes, 5 No", kids: [["Sunny", node], ["Rain", node]] }
   A leaf:          { leaf: "Yes", n: "4 of 4" }        (n is optional, a small second line)
   "tone": "good" | "bad" | "cut" colours a leaf; Yes/Allow and No/Reject are coloured by default. */
(function () {
  'use strict';
  const { md, esc } = CU;
  const SLOT = 86, LEVEL = 92, PAD = 8;
  const TONES = { good: ['#E6FAF5', '#05A677', '#05704F'], bad: ['#FDECEC', '#E0524D', '#A52521'], cut: ['#FFF6DA', '#E0A100', '#7A5600'], plain: ['#F4F7FE', '#A3AED0', '#2B3674'] };
  const toneOf = (t) => t.tone || (/^(yes|allow|\+)/i.test(t.leaf) ? 'good' : /^(no|reject|−)/i.test(t.leaf) ? 'bad' : 'plain');

  function layout(node, depth, st) {
    const label = node.leaf || node.q;
    const w = Math.max(44, label.length * 7.6 + 18, (node.n || '').length * 5.6 + 14);
    const kids = (node.kids || []).map(([edge, k]) => ({ edge, at: layout(k, depth + 1, st) }));
    const x = kids.length ? (kids[0].at.x + kids[kids.length - 1].at.x) / 2 : PAD + SLOT * (st.leaves++ + 0.5);
    st.depth = Math.max(st.depth, depth);
    return { node, label, w, h: node.n ? 40 : 28, x, y: PAD + depth * LEVEL, kids };
  }
  const say = (t) => t.leaf ? t.leaf : t.q + ': ' + t.kids.map(([e, k]) => e + ' → ' + (k.leaf ? k.leaf : '(' + say(k) + ')')).join('; ');

  function paint(p, out) {
    p.kids.forEach(({ edge, at }) => {
      const y1 = p.y + p.h, y2 = at.y, mx = p.x + (at.x - p.x) * 0.6, my = y1 + (y2 - y1) * 0.6;
      out.lines.push(`<line x1="${p.x}" y1="${y1}" x2="${at.x}" y2="${y2}" stroke="#A3AED0" stroke-width="1.5"/>`);
      out.text.push(`<text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="12" fill="#4A5785" stroke="#fff" stroke-width="5" paint-order="stroke">${esc(edge)}</text>`);
      paint(at, out);
    });
    const [bg, bd, fg] = p.node.leaf ? TONES[toneOf(p.node)] : ['#E9E3FF', '#4318FF', '#2B1A99'];
    out.text.push(`<rect x="${p.x - p.w / 2}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${p.node.leaf ? 6 : 14}" fill="${bg}" stroke="${bd}" stroke-width="1.5"/>
      <text x="${p.x}" y="${p.y + 18}" text-anchor="middle" font-size="13" font-weight="700" fill="${fg}">${esc(p.label)}</text>
      ${p.node.n ? `<text x="${p.x}" y="${p.y + 33}" text-anchor="middle" font-size="10.5" fill="${fg}">${esc(p.node.n)}</text>` : ''}`);
  }

  Widgets.register('tree-figure', {
    mount(el, cfg) {
      const st = { leaves: 0, depth: 0 }, root = layout(cfg.tree, 0, st), out = { lines: [], text: [] };
      paint(root, out);
      const W = 2 * PAD + st.leaves * SLOT, H = 2 * PAD + st.depth * LEVEL + 40;
      el.innerHTML = `
        <figure class="fig">
          <div class="board mini">${cfg.title ? `<div class="board-title">${md(cfg.title)}</div>` : ''}
            <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(say(cfg.tree))}" style="display:block;width:100%;max-width:${Math.round(W * 1.2)}px;margin:10px auto;font-family:inherit">${out.lines.join('')}${out.text.join('')}</svg>
          </div>
          ${cfg.caption ? `<figcaption class="fig-cap">${md(cfg.caption)}</figcaption>` : ''}
        </figure>`;
    }
  });
})();
