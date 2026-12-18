// Content of the "How to play" overlay, with small move diagrams drawn as SVG.
import { tokenMarkup, GLYPHS } from './glyphs.js';
import { RULE_SETTINGS } from '../engine/rules.js';

const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];
const RANGE = Math.max(1, Math.min(7, (RULE_SETTINGS && RULE_SETTINGS.dragonRange) || 7));
const DRAGON_REACH = RANGE >= 7 ? 'any distance' : `up to ${NUM[RANGE]} squares`;

const CELL = 40;

function mark(kind, cx, cy) {
  switch (kind) {
    case 'step': return `<circle class="dg-step" cx="${cx}" cy="${cy}" r="5.5"/>`;
    case 'capture': return `<circle class="dg-capture" cx="${cx}" cy="${cy}" r="17.5"/>`;
    case 'shoot': case 'bolt':
      return `<g class="dg-${kind}"><circle cx="${cx}" cy="${cy}" r="15"/><path d="M${cx} ${cy - 19}v7M${cx} ${cy + 12}v7M${cx - 19} ${cy}h7M${cx + 12} ${cy}h7"/></g>`;
    case 'swap': {
      let d = '';
      for (let arm = 0; arm < 3; arm++) for (let i = 0; i <= 16; i++) {
        const t = i / 16, a = arm * 2.094 + t * 5, r = 2.5 + t * 11;
        d += (i ? 'L' : 'M') + (cx + Math.cos(a) * r).toFixed(1) + ' ' + (cy + Math.sin(a) * r).toFixed(1);
      }
      return `<path class="dg-swap" d="${d}"/>`;
    }
    case 'no': return `<path class="dg-no" d="M${cx - 7} ${cy - 7}l14 14M${cx + 7} ${cy - 7}l-14 14"/>`;
    case 'far': return '';
    default: return '';
  }
}

/** n x n diagram. pieces: [f, r, type, side]; marks: [f, r, kind]; lines: [f1, r1, f2, r2, kind]; rows: highlighted ranks */
function diagram({ n = 5, pieces = [], marks = [], lines = [], rows = [] }) {
  const W = n * CELL;
  const X = (f) => f * CELL + CELL / 2, Y = (r) => (n - 1 - r) * CELL + CELL / 2;
  let s = `<svg class="diagram" viewBox="-2 -2 ${W + 4} ${W + 4}" role="img">`;
  for (let r = 0; r < n; r++) for (let f = 0; f < n; f++) {
    s += `<rect x="${f * CELL}" y="${(n - 1 - r) * CELL}" width="${CELL}" height="${CELL}" class="${(f + r) % 2 ? 'dg-light' : 'dg-dark'}"/>`;
  }
  for (const r of rows) s += `<rect x="0" y="${(n - 1 - r) * CELL}" width="${W}" height="${CELL}" class="dg-row"/>`;
  s += `<rect x="0" y="0" width="${W}" height="${W}" class="dg-edge"/>`;
  for (const [f1, r1, f2, r2, kind] of lines) {
    const dx = X(f2) - X(f1), dy = Y(r2) - Y(r1), L = Math.hypot(dx, dy);
    s += `<line class="dg-line dg-line-${kind}" x1="${X(f1) + dx / L * 15}" y1="${Y(r1) + dy / L * 15}" x2="${X(f2) - dx / L * 17}" y2="${Y(r2) - dy / L * 17}"/>`;
  }
  for (const [f, r, type, side] of pieces) {
    s += `<g transform="translate(${f * CELL + 3} ${(n - 1 - r) * CELL + 3}) scale(${(CELL - 6) / 100})">${tokenMarkup(type, side)}</g>`;
  }
  for (const [f, r, kind] of marks) s += mark(kind, X(f), Y(r));
  return s + '</svg>';
}

function lineMarks(f0, r0, dirs, n, skip = []) {
  const out = [];
  for (const [df, dr] of dirs) {
    for (let k = 1; k < n && k <= RANGE; k++) {
      const f = f0 + df * k, r = r0 + dr * k;
      if (f < 0 || r < 0 || f >= n || r >= n) break;
      if (!skip.some(([a, b]) => a === f && b === r)) out.push([f, r, 'step']);
    }
  }
  return out;
}
const EIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

const PIECES = [
  {
    type: 'monarch', name: 'Monarch',
    text: 'Steps one square in any direction. It is never actually captured: if it is attacked and cannot escape, the game ends.',
    dia: diagram({ n: 5, pieces: [[2, 2, 'monarch', 'dawn']], marks: EIGHT.map(([a, b]) => [2 + a, 2 + b, 'step']) }),
  },
  {
    type: 'dragon', name: 'Dragon',
    text: `Flies ${DRAGON_REACH} in a straight line or along a diagonal, over anything in the way, and lands on an empty square or on an enemy to take it. Because it flies, its attacks cannot be blocked. It can never land on a golem.`,
    dia: diagram({
      n: 7,
      pieces: [[3, 3, 'dragon', 'dawn'], [3, 5, 'soldier', 'dusk'], [5, 5, 'golem', 'dusk'], [1, 3, 'soldier', 'dawn']],
      marks: [...lineMarks(3, 3, EIGHT, 7, [[3, 5], [5, 5], [1, 3]]), [3, 5, 'capture'], [5, 5, 'no']],
    }),
  },
  {
    type: 'wizard', name: 'Wizard',
    text: 'Steps one square diagonally. Instead of moving it can swap places with any of its own pieces, anywhere on the board, or cast a bolt along a diagonal that destroys the first piece it meets, if that piece is an enemy at least two squares away. The wizard stays where it is when it casts.',
    dia: diagram({
      n: 7,
      pieces: [[3, 3, 'wizard', 'dawn'], [5, 5, 'griffin', 'dusk'], [2, 2, 'soldier', 'dusk'], [6, 1, 'golem', 'dawn'], [0, 6, 'monarch', 'dawn']],
      marks: [[4, 4, 'step'], [2, 4, 'step'], [4, 2, 'step'], [2, 2, 'capture'], [5, 5, 'bolt'], [6, 1, 'swap'], [0, 6, 'swap']],
      lines: [[3, 3, 5, 5, 'bolt']],
    }),
  },
  {
    type: 'archer', name: 'Archer',
    text: 'Steps one square straight. Instead of moving it can shoot along a straight line: the first piece in that line is taken if it is an enemy at least two squares away. The archer stays where it is when it shoots.',
    dia: diagram({
      n: 7,
      pieces: [[3, 3, 'archer', 'dawn'], [3, 6, 'dragon', 'dusk'], [6, 3, 'soldier', 'dusk'], [1, 3, 'golem', 'dusk'], [3, 2, 'soldier', 'dusk']],
      marks: [[3, 4, 'step'], [2, 3, 'step'], [4, 3, 'step'], [3, 2, 'capture'], [3, 6, 'shoot'], [6, 3, 'shoot'], [1, 3, 'no']],
      lines: [[3, 3, 3, 6, 'shoot'], [3, 3, 6, 3, 'shoot']],
    }),
  },
  {
    type: 'griffin', name: 'Griffin',
    text: 'Leaps exactly two squares in any of the eight directions, straight or diagonal, jumping over whatever is between.',
    dia: diagram({
      n: 5,
      pieces: [[2, 2, 'griffin', 'dawn'], [2, 3, 'soldier', 'dawn'], [3, 3, 'soldier', 'dusk'], [4, 4, 'archer', 'dusk']],
      marks: [[0, 0, 'step'], [2, 0, 'step'], [4, 0, 'step'], [0, 2, 'step'], [4, 2, 'step'], [0, 4, 'step'], [2, 4, 'step'], [4, 4, 'capture']],
    }),
  },
  {
    type: 'golem', name: 'Golem',
    text: 'Steps one square straight. Dragons cannot land on it, and arrows and bolts cannot hurt it, so it is a living shield that blocks shots and bolts. Any other piece can take it by stepping onto it.',
    dia: diagram({
      n: 5,
      pieces: [[2, 2, 'golem', 'dawn'], [2, 4, 'archer', 'dusk'], [2, 1, 'monarch', 'dawn']],
      marks: [[1, 2, 'step'], [3, 2, 'step'], [2, 3, 'step']],
      lines: [[2, 4, 2, 2, 'blocked']],
    }),
  },
  {
    type: 'soldier', name: 'Soldier',
    text: 'Steps one square forward, or diagonally forward, both to move and to take. When it ends its own move on the far rank it is promoted (see below).',
    dia: diagram({
      n: 5,
      rows: [4],
      pieces: [[2, 1, 'soldier', 'dawn'], [3, 2, 'archer', 'dusk']],
      marks: [[1, 2, 'step'], [2, 2, 'step'], [3, 2, 'capture']],
    }),
  },
];

export function rulesHTML() {
  const legend = `
    <ul class="legend">
      <li><svg viewBox="0 0 40 40">${mark('step', 20, 20)}</svg>Move to an empty square</li>
      <li><svg viewBox="0 0 40 40">${mark('capture', 20, 20)}</svg>Move there and take the piece</li>
      <li><svg viewBox="0 0 40 40">${mark('shoot', 20, 20)}</svg>Shoot, staying put</li>
      <li><svg viewBox="0 0 40 40">${mark('bolt', 20, 20)}</svg>Cast a bolt, staying put</li>
      <li><svg viewBox="0 0 40 40">${mark('swap', 20, 20)}</svg>Swap places</li>
    </ul>`;
  const start = ['griffin', 'archer', 'golem', 'dragon', 'monarch', 'wizard', 'archer', 'griffin'];
  const setup = diagram({
    n: 8,
    pieces: [
      ...start.map((t, f) => [f, 0, t, 'dawn']), ...start.map((t, f) => [f, 1, 'soldier', 'dawn']),
      ...start.map((t, f) => [f, 7, t, 'dusk']), ...start.map((t, f) => [f, 6, 'soldier', 'dusk']),
    ],
  });
  return `
    <h2 id="rules-title" class="rules-title">How to play</h2>
    <div class="rules-intro">
      <div>
        <p>Wyrmcourt is played like chess, on an eight by eight board. <b>Dawn</b> moves first, then the players take turns, one move each. There are no dice and nothing is hidden.</p>
        <p><b>Win by checkmate.</b> Your monarch is <em>in check</em> when an enemy piece could take it on its next move, by stepping, flying, leaping, shooting or casting a bolt. You may never make a move that leaves your own monarch in check. If the enemy monarch is in check and has no way out, that is <em>checkmate</em> and you win.</p>
        <p><b>No moves means you lose.</b> Unlike chess, if it is your turn and you have no legal move at all, you lose the game.</p>
      </div>
      <figure class="setup">${setup}<figcaption>The starting position. Dragons face dragons.</figcaption></figure>
    </div>
    <h3 class="rules-sub">The pieces</h3>
    ${legend}
    <div class="piece-rules">
      ${PIECES.map((p) => `
        <article class="piece-rule">
          ${p.dia}
          <div>
            <h4><svg class="glyph glyph-dawn" viewBox="0 0 100 100">${GLYPHS[p.type]}</svg>${p.name}</h4>
            <p>${p.text}</p>
          </div>
        </article>`).join('')}
    </div>
    <h3 class="rules-sub">Good to know</h3>
    <div class="rules-notes">
      <p><b>Shots need a gap.</b> Arrows and bolts only hit a target at least two squares away. An enemy right next to an archer or a wizard has to be taken by stepping onto it.</p>
      <p><b>Promotion.</b> A soldier that ends its own move on the far rank becomes any type of piece you have already lost, apart from a monarch or a soldier. If you have lost none of those, it becomes a griffin. A soldier carried to the far rank by a wizard's swap does not promote.</p>
      <p><b>Swapping out of trouble.</b> A wizard may swap with its own monarch. That is a legal way out of check, as long as the monarch's new square is safe.</p>
      <p><b>Lone monarch.</b> If your move leaves the enemy with nothing but their monarch, you win. If both sides are down to a lone monarch, the game is a draw.</p>
      <p><b>Draws.</b> The game is also drawn if the same position comes up for the third time with the same player to move, or if fifty moves each go by with no capture and no soldier move.</p>
      <p><b>Clocks.</b> With a clock on, running out of time loses. The clocks start after Dawn's first move.</p>
    </div>
    <h3 class="rules-sub">Using the board</h3>
    <div class="rules-notes">
      <p>Click one of your pieces to see where it can go, then click a marked square to play. Click an enemy piece to see which squares it threatens. <b>Threats</b> shades every square your opponent attacks. Drag to turn the camera, scroll or pinch to zoom, and use <b>Flat board</b> for a top-down view. Keys: <kbd>Esc</kbd> deselects, <kbd>U</kbd> undo, <kbd>F</kbd> flip, <kbd>T</kbd> threats, <kbd>V</kbd> flat board, <kbd>M</kbd> sound.</p>
    </div>`;
}
