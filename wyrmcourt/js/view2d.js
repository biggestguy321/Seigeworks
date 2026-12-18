// Crisp SVG board with piece tokens; same highlight model as the 3D view.
import { tokenMarkup, SVG_NS } from './ui/glyphs.js';

const S = 100;              // square size in SVG units
const M = 34;               // margin for coordinates
const SIZE = S * 8 + M * 2;

const el = (name, attrs = {}, parent) => {
  const e = document.createElementNS(SVG_NS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
};

export function createView2D(container, opts = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'board2d';
  container.appendChild(wrap);
  const svg = el('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: 'board2d-svg', role: 'img', 'aria-label': 'Board' });
  wrap.appendChild(svg);

  const defs = el('defs', {}, svg);
  defs.innerHTML = `
    <pattern id="hatch2d" patternUnits="userSpaceOnUse" width="16" height="16" patternTransform="rotate(45)">
      <rect width="16" height="16" fill="rgba(224,70,106,0.16)"/><rect width="6" height="16" fill="rgba(224,70,106,0.5)"/>
    </pattern>
    <radialGradient id="check2d"><stop offset="0" stop-color="#ff3a2a" stop-opacity="0.95"/><stop offset="0.6" stop-color="#ff3a2a" stop-opacity="0.45"/><stop offset="1" stop-color="#ff3a2a" stop-opacity="0"/></radialGradient>
    <filter id="soft2d" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.2"/></filter>
    <linearGradient id="frame2d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2d2a25"/><stop offset="1" stop-color="#1d1b18"/></linearGradient>`;

  el('rect', { x: 0, y: 0, width: SIZE, height: SIZE, rx: 10, fill: 'url(#frame2d)', class: 'b2-frame' }, svg);
  el('rect', { x: M - 5, y: M - 5, width: S * 8 + 10, height: S * 8 + 10, rx: 3, fill: 'none', stroke: '#b08043', 'stroke-width': 3 }, svg);
  const gSquares = el('g', {}, svg);
  const gCoords = el('g', { class: 'b2-coords' }, svg);
  const gHl = el('g', {}, svg);
  const gPieces = el('g', {}, svg);
  const gMarks = el('g', {}, svg);            // above the tokens so rings, crosshairs and swirls stay visible
  const gFx = el('g', {}, svg);
  const gHit = el('g', {}, svg);

  let flipped = false;
  const pos = (sq) => {
    const f = sq % 8, r = sq >> 3;
    const x = flipped ? 7 - f : f, y = flipped ? r : 7 - r;
    return { x: M + x * S, y: M + y * S };
  };

  const squares = [];
  for (let sq = 0; sq < 64; sq++) {
    const light = ((sq % 8) + (sq >> 3)) % 2 === 1;
    squares.push(el('rect', { width: S, height: S, class: light ? 'b2-light' : 'b2-dark' }, gSquares));
  }
  const hits = [];
  for (let sq = 0; sq < 64; sq++) {
    const r = el('rect', { width: S, height: S, fill: 'transparent', 'data-sq': sq, class: 'b2-hit' }, gHit);
    hits.push(r);
  }
  gHit.addEventListener('click', (e) => {
    const t = e.target.closest('[data-sq]');
    if (t && opts.onSquareClick) opts.onSquareClick(+t.dataset.sq);
  });
  let hoverSq = null;
  gHit.addEventListener('pointermove', (e) => {
    const t = e.target.closest('[data-sq]');
    const sq = t ? +t.dataset.sq : null;
    if (sq !== hoverSq) { hoverSq = sq; opts.onSquareHover && opts.onSquareHover(sq); }
  });
  gHit.addEventListener('pointerleave', () => { hoverSq = null; opts.onSquareHover && opts.onSquareHover(null); });

  function layout() {
    for (let sq = 0; sq < 64; sq++) {
      const p = pos(sq);
      squares[sq].setAttribute('x', p.x); squares[sq].setAttribute('y', p.y);
      hits[sq].setAttribute('x', p.x); hits[sq].setAttribute('y', p.y);
    }
    gCoords.innerHTML = '';
    for (let i = 0; i < 8; i++) {
      const f = flipped ? 7 - i : i, r = flipped ? i : 7 - i;
      const t1 = el('text', { x: M + i * S + S / 2, y: SIZE - M / 2 + 2 }, gCoords); t1.textContent = 'abcdefgh'[f];
      const t2 = el('text', { x: M / 2, y: M + i * S + S / 2 + 2 }, gCoords); t2.textContent = String(r + 1);
    }
    for (const [id, g] of tokens) place(g, g.__sq, false);
  }

  // pieces
  const tokens = new Map();
  function place(g, sq, animate) {
    const p = pos(sq);
    g.__sq = sq;
    g.style.transition = animate ? 'transform 300ms cubic-bezier(.45,.05,.3,1), opacity 300ms' : 'none';
    g.style.transform = `translate(${p.x + 6}px, ${p.y + 6}px) scale(0.88)`;
  }
  function makeToken(p) {
    const g = el('g', { class: `b2-piece b2-${p.side}` }, gPieces);
    g.innerHTML = tokenMarkup(p.type, p.side);
    g.__type = p.type; g.__side = p.side;
    return g;
  }
  function setPosition(state) {
    const seen = new Set();
    for (let sq = 0; sq < 64; sq++) {
      const p = state.board[sq];
      if (!p) continue;
      let g = tokens.get(p.id);
      if (g && (g.__type !== p.type || g.__side !== p.side)) { g.remove(); tokens.delete(p.id); g = null; }
      if (!g) { g = makeToken(p); tokens.set(p.id, g); }
      g.style.opacity = '1';
      place(g, sq, false);
      seen.add(p.id);
    }
    for (const [id, g] of tokens) if (!seen.has(id)) { g.remove(); tokens.delete(id); }
  }

  const center = (sq) => { const p = pos(sq); return { x: p.x + S / 2, y: p.y + S / 2 }; };

  function setHighlights(hl) {
    gHl.innerHTML = ''; gMarks.innerHTML = '';
    const sqRect = (sq, cls, extra = {}) => { const p = pos(sq); return el('rect', { x: p.x, y: p.y, width: S, height: S, class: cls, 'data-sq': sq, ...extra }, gHl); };
    if (hl.threats) for (const sq of hl.threats) sqRect(sq, 'b2-threat');
    if (hl.last) { sqRect(hl.last.from, 'b2-last'); sqRect(hl.last.to, 'b2-last'); }
    if (hl.inspect) { for (const sq of hl.inspect.squares) sqRect(sq, 'b2-inspect', { fill: 'url(#hatch2d)' }); sqRect(hl.inspect.sq, 'b2-insrim'); }
    if (hl.selected != null) sqRect(hl.selected, 'b2-selected');
    if (hl.check != null) { const c = center(hl.check); el('circle', { cx: c.x, cy: c.y, r: S * 0.62, fill: 'url(#check2d)', class: 'b2-check' }, gHl); }
    if (hl.hoverSq != null) sqRect(hl.hoverSq, 'b2-hover');
    const seen = new Set();
    for (const mv of hl.moves || []) {
      const key = mv.kind + mv.to; if (seen.has(key)) continue; seen.add(key);
      const c = center(mv.to);
      const hot = hl.hover === mv.to;
      const g = el('g', { class: `b2-mark b2-${mv.kind}${hot ? ' hot' : ''}`, 'data-sq': mv.to, 'data-kind': mv.kind }, gMarks);
      if (mv.kind === 'step') el('circle', { cx: c.x, cy: c.y, r: hot ? 17 : 13 }, g);
      else if (mv.kind === 'capture') el('circle', { cx: c.x, cy: c.y, r: 45, fill: 'none' }, g);
      else if (mv.kind === 'shoot' || mv.kind === 'bolt') {
        const a = center(mv.from);
        const dx = c.x - a.x, dy = c.y - a.y, L = Math.hypot(dx, dy) || 1;
        el('line', { x1: a.x + dx / L * 36, y1: a.y + dy / L * 36, x2: c.x - dx / L * 40, y2: c.y - dy / L * 40, class: 'b2-aim' }, g);
        el('circle', { cx: c.x, cy: c.y, r: 40, fill: 'none' }, g);
        el('path', { d: `M${c.x} ${c.y - 48}V${c.y - 30}M${c.x} ${c.y + 30}V${c.y + 48}M${c.x - 48} ${c.y}H${c.x - 30}M${c.x + 30} ${c.y}H${c.x + 48}`, fill: 'none' }, g);
      } else if (mv.kind === 'swap') {
        el('circle', { cx: c.x, cy: c.y, r: 45, fill: 'none', 'stroke-dasharray': '7 6', class: 'b2-swapring' }, g);
        const bx = c.x + 33, by = c.y - 33;
        el('circle', { cx: bx, cy: by, r: 14, class: 'b2-badge' }, g);
        let d = '';
        for (let arm = 0; arm < 3; arm++) {
          for (let i = 0; i <= 14; i++) {
            const t = i / 14, ang = arm * 2.094 + t * 4.4, r = 2 + t * 9;
            d += (i ? 'L' : 'M') + (bx + Math.cos(ang) * r).toFixed(1) + ' ' + (by + Math.sin(ang) * r).toFixed(1);
          }
        }
        el('path', { d, fill: 'none' }, g);
      }
    }
    if (hl.preview) {
      // ghost token at destination
      const mv = hl.preview;
      const src = [...tokens.values()].find((g) => g.__sq === mv.from);
      if (src && (mv.kind === 'step' || mv.kind === 'capture' || mv.kind === 'swap')) {
        const ghost = el('g', { class: 'b2-ghost' }, gMarks);
        ghost.innerHTML = tokenMarkup(src.__type, src.__side);
        const p = pos(mv.to);
        ghost.setAttribute('transform', `translate(${p.x + 6} ${p.y + 6}) scale(0.88)`);
      }
    }
  }

  function setPreview(move) { /* handled through setHighlights(hl.preview) */ }

  function animateMove(prev, move, next, cb = {}) {
    const mover = prev.board[move.from];
    const g = mover && tokens.get(mover.id);
    const victimP = (move.kind === 'capture' || move.kind === 'shoot' || move.kind === 'bolt') ? prev.board[move.to] : null;
    const victim = victimP && tokens.get(victimP.id);
    return new Promise((resolve) => {
      if (!g) { setPosition(next); resolve(); return; }
      if (move.kind === 'swap') {
        const other = prev.board[move.to] && tokens.get(prev.board[move.to].id);
        place(g, move.to, true); if (other) place(other, move.from, true);
      } else if (move.kind === 'shoot' || move.kind === 'bolt') {
        const a = center(move.from), b = center(move.to);
        const line = el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `b2-shot b2-shot-${move.kind}` }, gFx);
        setTimeout(() => line.remove(), 420);
      } else {
        place(g, move.to, true);
        gPieces.appendChild(g);
      }
      if (victim) {
        setTimeout(() => {
          victim.style.transition = 'opacity 260ms, transform 260ms';
          victim.style.opacity = '0';
          cb.onImpact && cb.onImpact(move.to, victimP.type, victimP.side);
        }, 180);
      }
      setTimeout(() => { setPosition(next); resolve(); }, 340);
    });
  }

  function setOrientation(side) { flipped = side === 'dusk'; layout(); }

  function screenPos(sq) {
    const r = svg.getBoundingClientRect();
    const c = center(sq);
    return { x: r.left + (c.x / SIZE) * r.width, y: r.top + (c.y / SIZE) * r.height };
  }

  function fit(rect) {
    const size = Math.max(160, Math.min(rect.w, rect.h) * 0.94);
    wrap.style.width = wrap.style.height = size + 'px';
    wrap.style.left = rect.x + (rect.w - size) / 2 + 'px';
    wrap.style.top = rect.y + (rect.h - size) / 2 + 'px';
  }

  layout();
  return {
    kind: '2d', setPosition, setHighlights, setPreview, animateMove, setOrientation, screenPos, fit,
    setActive(on) { wrap.hidden = !on; },
    get viewSide() { return flipped ? 'dusk' : 'dawn'; },
  };
}
