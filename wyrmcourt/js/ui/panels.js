// Side panels: players, clocks, trays, status, inspector, move list.
import { glyphSVG, tokenSVG } from './glyphs.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function fmtClock(ms) {
  ms = Math.max(0, ms);
  const s = Math.ceil(ms / 1000);
  if (ms < 10000) return `0:${(ms / 1000).toFixed(1).padStart(4, '0')}`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function initPanels() {
  for (const side of ['dawn', 'dusk']) {
    $(`[data-token="${side}"]`).innerHTML = tokenSVG('monarch', side);
  }
}

/** Trays show the pieces each side has taken (i.e. the other side's losses). */
export function renderTrays(state, info, { fresh = null } = {}) {
  const val = (list) => list.reduce((a, t) => a + (info[t]?.value || 0), 0);
  const order = ['dragon', 'wizard', 'archer', 'griffin', 'golem', 'soldier'];
  for (const side of ['dawn', 'dusk']) {
    const enemy = side === 'dawn' ? 'dusk' : 'dawn';
    const taken = state.lost[enemy].slice();
    const tray = $(`[data-tray="${side}"]`);
    const sorted = taken.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b));
    tray.innerHTML = sorted.map((t) => `<span class="tray-piece" data-type="${t}" title="${info[t]?.name || t}">${tokenSVG(t, enemy)}</span>`).join('');
    if (fresh && fresh.side === side) {
      const el = [...tray.children].reverse().find((e) => e.dataset.type === fresh.type);
      if (el) el.classList.add('fresh');
    }
    const diff = val(taken) - val(state.lost[side]);
    const m = $(`[data-material="${side}"]`);
    m.textContent = diff > 0 ? `+${Math.round(diff * 10) / 10}` : '';
  }
}

export function trayTarget(side) {
  const tray = $(`[data-tray="${side}"]`);
  const r = tray.getBoundingClientRect();
  const n = tray.children.length;
  const w = 22;
  return { x: Math.min(r.right - 10, r.left + n * w + 11), y: r.top + r.height / 2 };
}

export function renderPlayers(game, { thinking, clocksOn, flippedTop }) {
  const st = game.state;
  for (const side of ['dawn', 'dusk']) {
    const el = $(`.player[data-side="${side}"]`);
    let role;
    if (game.mode === 'ai') role = side === game.human ? 'You' : `Computer, ${game.level}`;
    else role = side === 'dawn' ? 'Player one' : 'Player two';
    $('.player-role', el).textContent = role;
    const toMove = !game.result && st.turn === side;
    el.classList.toggle('to-move', toMove);
    el.classList.toggle('in-check', toMove && st.check);
    el.classList.toggle('winner', !!game.result && game.result.winner === side);
    $('.thinking', el).hidden = !(thinking && st.turn === side);
    const clock = $(`[data-clock="${side}"]`);
    clock.hidden = !clocksOn;
    if (clocksOn) {
      clock.textContent = fmtClock(game.clocks[side]);
      clock.classList.toggle('low', game.clocks[side] < 30000);
      clock.classList.toggle('running', toMove && game.clockRunning);
    }
  }
  // the player whose side the camera is on sits at the bottom
  $('.players').classList.toggle('flipped', flippedTop === 'dawn');
}

export function renderStatus(game, { thinking }) {
  const st = game.state;
  const el = $('#status'), txt = $('.status-text', el);
  el.dataset.side = st.turn;
  el.classList.toggle('check', !game.result && st.check);
  el.classList.toggle('over', !!game.result);
  const name = cap(st.turn);
  let s;
  if (game.result) {
    const r = game.result;
    s = r.winner ? `${cap(r.winner)} wins` : 'Drawn game';
  } else if (game.mode === 'ai') {
    const mine = st.turn === game.human;
    if (st.check) s = mine ? 'You are in check' : 'The computer is in check';
    else s = mine ? 'Your move' : (thinking ? 'The computer is thinking' : 'The computer to move');
  } else {
    s = st.check ? `${name} is in check` : `${name} to move`;
  }
  txt.textContent = s;
}

/** notation() text with piece names shown as small glyphs (full text kept as a tooltip). */
function noteHTML(note, side, info) {
  if (!note) return '';
  let html = esc(note);
  for (const [type, meta] of Object.entries(info)) {
    const g = `<span class="mv-glyph" aria-label="${meta.name}">${glyphSVG(type, side)}</span>`;
    if (html.startsWith(meta.name + ' ')) html = g + html.slice(meta.name.length + 1);
    html = html.replace('=' + meta.name, '=' + g);
  }
  return `<span title="${esc(note)}">${html}</span>`;
}

export function renderMoves(game, info) {
  const ol = $('#move-list');
  const notes = game.notes;
  const rows = [];
  // ply 0 is dawn's first move
  for (let i = 0; i < notes.length; i += 2) {
    const n = i / 2 + 1;
    const a = notes[i], b = notes[i + 1];
    const last = notes.length - 1;
    rows.push(`<li><span class="mv-n">${n}</span><span class="mv mv-dawn${i === last ? ' current' : ''}">${noteHTML(a, 'dawn', info)}</span><span class="mv mv-dusk${i + 1 === last ? ' current' : ''}">${b ? noteHTML(b, 'dusk', info) : ''}</span></li>`);
  }
  ol.innerHTML = rows.join('') || '<li class="mv-empty">No moves yet. Dawn opens.</li>';
  ol.scrollTop = ol.scrollHeight;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const LEGEND = {
  step: ['dot', 'move'], capture: ['ring', 'take'], shoot: ['cross-shoot', 'shoot'], bolt: ['cross-bolt', 'bolt'], swap: ['swirl', 'swap'],
};

export function renderInspector(sel, state, info, game) {
  const box = $('#inspector');
  if (!sel) {
    const st = state;
    const hint = game.result
      ? 'The game is over. Click any piece to look at what it could reach.'
      : (game.mode === 'ai' && st.turn !== game.human)
        ? 'Waiting for the computer. You can click any piece to see what it threatens.'
        : 'Click one of your pieces to see where it can go. Click an enemy piece to see what it threatens.';
    const threatNote = game.threatsOn && !game.result
      ? `<p class="insp-threat"><span class="lg lg-threat"><i></i></span>Shaded squares: everywhere ${cap(st.turn === 'dawn' ? 'dusk' : 'dawn')} could capture next move.</p>` : '';
    box.innerHTML = `<div class="insp-empty"><div><p>${hint}</p>${threatNote}</div></div>`;
    box.dataset.state = 'empty';
    return;
  }
  const p = state.board[sel.sq];
  if (!p) { box.innerHTML = ''; return; }
  const meta = info[p.type];
  const sq = 'abcdefgh'[sel.sq % 8] + ((sel.sq >> 3) + 1);
  let line, legend = '';
  if (sel.kind === 'select') {
    const kinds = [...new Set(sel.moves.map((m) => m.kind))];
    const n = new Set(sel.moves.map((m) => m.to)).size;
    line = n ? `${sq} · ${n} ${n === 1 ? 'move' : 'moves'}` : `${sq} · no legal moves right now`;
    legend = kinds.map((k) => `<span class="lg lg-${LEGEND[k][0]}"><i></i>${LEGEND[k][1]}</span>`).join('');
  } else {
    const n = sel.squares.size;
    line = `${sq} · threatens ${n} ${n === 1 ? 'square' : 'squares'}`;
    legend = `<span class="lg lg-threat"><i></i>threatened</span>`;
  }
  box.dataset.state = sel.kind;
  box.innerHTML = `
    <div class="insp-head">
      <span class="insp-token">${tokenSVG(p.type, p.side)}</span>
      <div>
        <h2 class="insp-name">${meta.name}</h2>
        <p class="insp-side"><span class="swatch swatch-${p.side}"></span>${cap(p.side)} · ${line}</p>
      </div>
    </div>
    <p class="insp-blurb">${meta.blurb}</p>
    <div class="insp-legend">${legend}</div>`;
}

export { $, $$, cap, glyphSVG };
