// Wyrmcourt — app controller: game flow, input, AI, clocks, persistence, UI wiring.
import * as R from './engine/rules.js';
import * as audio from './audio.js';
import { createView2D } from './view2d.js';
import { initPanels, renderTrays, renderPlayers, renderStatus, renderMoves, renderInspector, trayTarget, $, $$, cap } from './ui/panels.js';
import { tokenSVG } from './ui/glyphs.js';
import { rulesHTML } from './ui/rules-content.js';

const Q = new URLSearchParams(location.search);
const STILL = Q.has('still');
const LS_SAVE = 'wyrmcourt-save';
const LS_SET = 'wyrmcourt-settings';
const INFO = R.PIECE_INFO;
const other = (s) => (s === 'dawn' ? 'dusk' : 'dawn');

// ---------------------------------------------------------------- storage
const load = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };

const settings = Object.assign(
  { sound: true, view: '3d', autoFlip: false, threats: false, mode: 'local', human: 'dawn', level: 'normal', clock: 0 },
  load(LS_SET) || {},
);
if (Q.get('view') === '2d') settings.view = '2d';
const saveSettings = () => store(LS_SET, settings);
audio.setEnabled(settings.sound);

// ---------------------------------------------------------------- game model
const game = {
  id: 0,                 // bumped whenever the game is replaced, so stale async work can tell
  started: false,
  mode: 'local', human: 'dawn', level: 'normal', clockMin: 0,
  states: [R.initialState()], moves: [], notes: [],
  clocks: { dawn: 0, dusk: 0 }, clockRunning: false,
  result: null, startedAt: Date.now(),
  get state() { return this.states[this.states.length - 1]; },
};

let sel = null;            // { kind:'select', sq, moves } | { kind:'inspect', sq, squares }
let hoverSq = null;
let busy = false;          // a move is animating
let thinking = false;      // the computer is searching
let orientation = 'dawn';
let pickerOpen = null;     // { moves } while choosing a promotion
let aiToken = 0;
let view3d = null, view2d = null, view = null;

// ---------------------------------------------------------------- views
const stageEl = $('#stage');
function freeRect() {
  if (document.body.classList.contains('at-start') && innerWidth > 760) {
    // start screen: the board sits to the right of the title
    const x = innerWidth * 0.42;
    return { x, y: innerHeight * 0.06, w: innerWidth - x - innerWidth * 0.03, h: innerHeight * 0.88 };
  }
  const r = stageEl.getBoundingClientRect();
  return { x: r.left, y: r.top, w: Math.max(50, r.width), h: Math.max(50, r.height) };
}

async function initViews() {
  view2d = createView2D($('#scene2d'), { onSquareClick, onSquareHover });
  if (settings.view !== '2d' || !Q.has('no3d')) {
    try {
      const { createView3D } = await import('./view3d/scene.js');
      view3d = await createView3D($('#scene3d'), {
        still: STILL, onSquareClick, onSquareHover, getFreeRect: freeRect, overlay: $('#scene3d'),
        maxDpr: Q.get('dpr') ? +Q.get('dpr') : 1.75, preserve: Q.has('preserve'),
      });
    } catch (e) {
      console.error('[wyrmcourt] 3D view failed, using the flat board', e);
      view3d = null;
      settings.view = '2d';
    }
  }
  activateView(settings.view === '2d' || !view3d ? '2d' : '3d');
}

function activateView(kind) {
  settings.view = kind;
  view = kind === '3d' && view3d ? view3d : view2d;
  if (view3d) view3d.setActive(view === view3d);
  view2d.setActive(view === view2d);
  document.body.dataset.view = view.kind;
  $('[data-label="view"]').textContent = view.kind === '3d' ? 'Flat board' : '3D board';
  $('[data-act="view"]').setAttribute('aria-pressed', String(view.kind === '2d'));
  view.setPosition(game.state);
  view.setOrientation(orientation, false);
  layout();
  refresh();
}

function layout() {
  const r = freeRect();
  view2d.fit(r);
  if (view3d && view === view3d) view3d.refit();
}
window.addEventListener('resize', () => requestAnimationFrame(layout));

// ---------------------------------------------------------------- highlights
function monarchSq(st, side) { return st.board.findIndex((p) => p && p.type === 'monarch' && p.side === side); }

let hoverMove = null;
function computeHighlights() {
  const st = game.state;
  const hl = { moves: [], selected: null, inspect: null, threats: null, last: null, check: null, hover: null, hoverSq: null, preview: null, tag: null };
  if (st.last && !busy) hl.last = { from: st.last.from, to: st.last.to };
  if (st.check && !game.result) hl.check = monarchSq(st, st.turn);
  if (game.result && game.result.reason === 'checkmate') hl.check = monarchSq(st, st.turn);
  if (settings.threats && !game.result && game.started) hl.threats = R.attacksBy(st, other(st.turn));
  if (sel && !busy) {
    const p = st.board[sel.sq];
    if (sel.kind === 'select') {
      hl.selected = sel.sq; hl.moves = sel.moves;
    } else {
      hl.inspect = { sq: sel.sq, squares: sel.squares };
      hl.tag = p && { sq: sel.sq, html: `<span>${cap(p.side)}</span> <b>${INFO[p.type].name}</b>`, tone: 'enemy' };
    }
  }
  if (hoverMove) { hl.hover = hoverMove.to; hl.preview = hoverMove; }
  if (hoverSq != null && !busy && view.kind === '3d') hl.hoverSq = isClickable(hoverSq) ? hoverSq : null;
  return hl;
}

function refresh() {
  if (!view) return;
  const hl = computeHighlights();
  view.setHighlights(hl);
  if (view.setPreview) view.setPreview(hl.preview);
  game.threatsOn = !!settings.threats;
  renderInspector(sel, game.state, INFO, game);
  renderPlayers(game, { thinking, clocksOn: game.clockMin > 0, flippedTop: orientation === 'dusk' ? 'dawn' : null });
  renderStatus(game, { thinking });
  document.body.classList.toggle('mode-ai', game.mode === 'ai');
  document.body.classList.toggle('game-over', !!game.result);
  $('[data-act="threats"]').setAttribute('aria-pressed', String(!!settings.threats));
  $('[data-act="autoflip"]').setAttribute('aria-pressed', String(!!settings.autoFlip));
  $('[data-act="sound"]').setAttribute('aria-pressed', String(!!settings.sound));
  $('[data-act="undo"]').disabled = !canUndo();
  $('[data-act="resign"]').disabled = !!game.result || !game.started || busy;
  $('[data-act="view"]').disabled = busy;
  updateCursor();
}

function isClickable(sq) {
  if (sq == null) return false;
  const st = game.state;
  if (sel && sel.kind === 'select' && sel.moves.some((m) => m.to === sq)) return true;
  return !!st.board[sq];
}
function updateCursor() {
  const c = $('#scene3d canvas');
  if (c) c.style.cursor = hoverSq != null && isClickable(hoverSq) && !busy ? 'pointer' : '';
}

// ---------------------------------------------------------------- input
function humanCanAct() {
  if (!game.started || game.result || busy || thinking || pickerOpen) return false;
  return game.mode === 'local' || game.state.turn === game.human;
}

function onSquareClick(sq) {
  if (!game.started || overlayOpen()) return;
  audio.unlock();
  if (pickerOpen) { closePicker(); return; }
  if (sq == null) { deselect(); return; }
  const st = game.state;
  const piece = st.board[sq];
  if (sel && sel.kind === 'select' && humanCanAct()) {
    const ms = sel.moves.filter((m) => m.to === sq);
    if (ms.length) { commit(ms); return; }
    if (sel.sq === sq) { deselect(); return; }
  }
  if (piece && humanCanAct() && piece.side === st.turn) {
    sel = { kind: 'select', sq, moves: R.legalMoves(st, sq) };
    audio.play('select');
  } else if (piece) {
    if (sel && sel.kind === 'inspect' && sel.sq === sq) { deselect(); return; }
    sel = { kind: 'inspect', sq, squares: R.threatsFrom(st, sq) };
    audio.play('select');
  } else {
    sel = null;
  }
  hoverMove = null;
  refresh();
}

function onSquareHover(sq) {
  hoverSq = sq;
  let mv = null;
  if (sel && sel.kind === 'select' && sq != null) mv = sel.moves.find((m) => m.to === sq) || null;
  const changed = (mv && mv.to) !== (hoverMove && hoverMove.to);
  hoverMove = mv;
  if (changed || view.kind === '3d') refresh();
}

function deselect() { sel = null; hoverMove = null; refresh(); }

function commit(moves) {
  if (moves.length > 1 && moves.every((m) => m.promote)) { openPicker(moves); return; }
  play(moves[0]);
}

// ---------------------------------------------------------------- promotion picker
function openPicker(moves) {
  pickerOpen = { moves };
  const box = $('#picker');
  const side = moves[0].side;
  $('.picker-options', box).innerHTML = moves.map((m, i) => `
    <button class="pick" data-i="${i}">${tokenSVG(m.promote, side)}<span>${INFO[m.promote].name}</span></button>`).join('');
  box.hidden = false;
  requestAnimationFrame(() => box.classList.add('open'));
  $$('.pick', box).forEach((b) => b.addEventListener('click', () => {
    const mv = moves[+b.dataset.i];
    closePicker();
    play(mv);
  }));
  $('.pick', box)?.focus();
}
function closePicker() {
  pickerOpen = null;
  const box = $('#picker');
  box.classList.remove('open'); box.hidden = true;
  refresh();
}

// ---------------------------------------------------------------- playing moves
function sameMove(a, b) { return a.from === b.from && a.to === b.to && a.kind === b.kind && (a.promote || null) === (b.promote || null); }

async function play(move, { fromAI = false } = {}) {
  const prev = game.state;
  if (prev.result || game.result) return false;
  const legal = R.allLegalMoves(prev);
  let mv = legal.find((m) => sameMove(m, move));
  if (!mv) mv = legal.find((m) => m.from === move.from && m.to === move.to && (!move.kind || m.kind === move.kind) && (!move.promote || m.promote === move.promote));
  if (!mv) { console.warn('[wyrmcourt] illegal move ignored', move); return false; }
  busy = true;
  const gid = game.id;
  sel = null; hoverMove = null;
  const note = R.notation(prev, mv);
  const next = R.applyMove(prev, mv);
  refresh();

  // sounds at the start of the motion
  if (mv.kind === 'swap') audio.play('swap');
  else if (mv.kind === 'shoot') audio.play('arrow', 0.12);
  else if (mv.kind === 'bolt') audio.play('bolt', 0.15);
  else if (mv.type === 'dragon' || mv.type === 'griffin') audio.play('wings');

  let fresh = null;
  const onImpact = (sq, type, side) => {
    audio.play('capture');
    const taker = other(side);
    fresh = { side: taker, type };
    flyToTray(sq, type, side, taker);
  };
  const v = view;
  await v.animateMove(prev, mv, next, { onImpact });
  if (gid !== game.id || game.state !== prev) return false;     // the game was replaced meanwhile
  if (!mv.captured && mv.kind !== 'shoot' && mv.kind !== 'bolt') audio.play('setdown');
  if (mv.promote) audio.play('promote');

  game.states.push(next);
  game.moves.push(mv);
  game.notes.push(note);
  if (game.clockMin && !game.clockRunning && game.moves.length >= 1) { game.clockRunning = true; lastClock = performance.now(); }
  view.setPosition(next);
  const otherView = view === view3d ? view2d : view3d;
  if (otherView) otherView.setPosition(next);
  busy = false;
  renderTrays(next, INFO, { fresh });
  renderMoves(game, INFO);
  save();

  if (next.result) { finish(next.result); return true; }
  if (next.check) showCheck(next.turn);
  if (game.mode === 'local' && settings.autoFlip) setOrientation(next.turn, true);
  refresh();
  maybeAI();
  return true;
}

function flyToTray(sq, type, side, taker) {
  const from = view.screenPos(sq, 0.4);
  const to = trayTarget(taker);
  const el = document.createElement('div');
  el.className = 'tray-fly';
  el.innerHTML = tokenSVG(type, side);
  $('#fly-layer').appendChild(el);
  const anim = el.animate([
    { transform: `translate(${from.x}px, ${from.y}px) translate(-50%,-50%) scale(1.6)`, opacity: 0 },
    { transform: `translate(${from.x}px, ${from.y - 30}px) translate(-50%,-50%) scale(1.5)`, opacity: 1, offset: 0.25 },
    { transform: `translate(${to.x}px, ${to.y}px) translate(-50%,-50%) scale(0.85)`, opacity: 1 },
  ], { duration: 720, easing: 'cubic-bezier(.5,0,.2,1)', delay: 200, fill: 'both' });
  anim.onfinish = () => el.remove();
  setTimeout(() => el.remove(), 2000);
}

// ---------------------------------------------------------------- check banner / toast
let checkTimer = null;
function showCheck(side) {
  audio.play('check');
  const b = $('#check-banner');
  const who = game.mode === 'ai' ? (side === game.human ? 'Your monarch is under attack' : 'The computer\u2019s monarch is under attack') : `${cap(side)}\u2019s monarch is under attack`;
  $('.check-sub', b).textContent = who;
  b.hidden = false;
  b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  clearTimeout(checkTimer);
  checkTimer = setTimeout(() => { b.classList.remove('show'); setTimeout(() => { if (!b.classList.contains('show')) b.hidden = true; }, 500); }, 1900);
}
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('show'); setTimeout(() => { t.hidden = true; }, 400); }, 2200);
}

// ---------------------------------------------------------------- computer player
let worker = null, workerBroken = Q.has('noworker'), pending = null, workerTier = 0;
function getWorker() {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    worker = workerTier === 0 ? new Worker(new URL('./engine/ai-worker.js', import.meta.url), { type: 'module' }) : blobWorker();
    if (!worker) throw new Error('no worker');
    worker.onmessage = (e) => {
      const p = pending; pending = null;
      if (!p) return;
      const d = e.data || {};
      if (d.error) { p.reject(new Error(d.error)); return; }
      p.resolve(d.move !== undefined ? d.move : d);
    };
    worker.onerror = (e) => {
      e.preventDefault && e.preventDefault();
      const p = pending; pending = null;
      try { worker.terminate(); } catch (err) { /* already gone */ }
      worker = null;
      workerTier++;
      if (workerTier > 1) { workerBroken = true; console.warn('[wyrmcourt] no AI worker available; the computer thinks on the main thread'); }
      if (p) requestAIMove(p.state, p.level).then(p.resolve, p.reject);
    };
  } catch (e) {
    workerBroken = true; worker = null;
  }
  return worker;
}
// second tier: a module worker built from a blob that imports the engine's ai.js directly
function blobWorker() {
  try {
    const aiUrl = new URL('./engine/ai.js', import.meta.url).href;
    const src = `import { chooseMove } from ${JSON.stringify(aiUrl)};
      self.onmessage = (e) => { try { self.postMessage({ move: chooseMove(e.data.state, { level: e.data.level }) }); }
        catch (err) { self.postMessage({ error: String(err && err.message || err) }); } };`;
    return new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), { type: 'module' });
  } catch (e) { return null; }
}
let aiModule = null;
async function mainThreadMove(state, level) {
  if (!aiModule) aiModule = await import('./engine/ai.js');
  await new Promise((r) => setTimeout(r, 60));          // let "thinking" paint first
  return aiModule.chooseMove(state, { level });
}
function requestAIMove(state, level) {
  const w = getWorker();
  if (!w) return mainThreadMove(state, level);
  return new Promise((resolve, reject) => {
    pending = { resolve, reject, state, level };
    w.postMessage({ state, level });
  });
}
function cancelAI() {
  aiToken++;
  if (thinking) {
    thinking = false;
    if (worker && pending) { worker.terminate(); worker = null; }
    pending = null;
  }
}
function maybeAI() {
  if (game.mode !== 'ai' || game.result || !game.started) return;
  if (game.state.turn === game.human || thinking || busy) return;
  const token = ++aiToken;
  thinking = true;
  refresh();
  const t0 = performance.now();
  const st = game.state;
  requestAIMove(st, game.level).then((mv) => {
    if (token !== aiToken) return;
    const wait = Math.max(0, 520 - (performance.now() - t0));
    setTimeout(() => {
      if (token !== aiToken) return;
      thinking = false;
      if (!mv) { refresh(); return; }
      play(mv, { fromAI: true });
    }, wait);
  }).catch((e) => {
    console.error('[wyrmcourt] computer move failed', e);
    if (token !== aiToken) return;
    thinking = false;
    // last resort: any legal move
    const all = R.allLegalMoves(game.state);
    if (all.length) play(all[Math.floor(Math.random() * all.length)], { fromAI: true });
  });
}

// ---------------------------------------------------------------- clocks
let lastClock = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = now - lastClock; lastClock = now;
  if (!game.started || !game.clockMin || game.result || !game.clockRunning || busy || overlayOpen('start')) return;
  const side = game.state.turn;
  game.clocks[side] -= dt;
  if (game.clocks[side] <= 0) {
    game.clocks[side] = 0;
    cancelAI();
    finish({ winner: other(side), reason: 'timeout' });
    return;
  }
  renderPlayers(game, { thinking, clocksOn: true, flippedTop: orientation === 'dusk' ? 'dawn' : null });
}, 100);

// ---------------------------------------------------------------- undo / flip / resign
function canUndo() {
  if (!game.started || busy || game.moves.length === 0) return false;
  if (game.mode === 'ai') {
    // the computer's own opening move cannot be taken back on its own
    const humanMoves = game.moves.filter((m) => m.side === game.human).length;
    return humanMoves > 0;
  }
  return true;
}
function undo() {
  if (!canUndo()) return;
  cancelAI();
  let n = 1;
  if (game.mode === 'ai') {
    // go back to the last position where it was the human's turn, removing one human move
    n = 0;
    let i = game.moves.length - 1;
    while (i >= 0) { n++; if (game.moves[i].side === game.human) break; i--; }
  }
  for (let k = 0; k < n; k++) { game.states.pop(); game.moves.pop(); game.notes.pop(); }
  game.result = null;
  sel = null; hoverMove = null;
  hideEnd();
  for (const v of [view3d, view2d]) if (v) v.setPosition(game.state);
  if (view3d && view === view3d) view3d.resetCamera(true);
  renderTrays(game.state, INFO);
  renderMoves(game, INFO);
  save();
  refresh();
  maybeAI();
}

function setOrientation(side, animate = true) {
  orientation = side;
  if (view3d) view3d.setOrientation(side, animate && view === view3d);
  view2d.setOrientation(side);
  refresh();
}

function resign() {
  if (game.result || !game.started || busy) return;
  const side = game.mode === 'ai' ? game.human : game.state.turn;
  confirmBox(game.mode === 'ai' ? 'Resign this game?' : `Resign for ${cap(side)}?`, 'Resign', () => {
    cancelAI();
    finish({ winner: other(side), reason: 'resign' });
  });
}

// ---------------------------------------------------------------- end of game
const REASONS = {
  checkmate: (w, l) => `Checkmate. ${cap(l)}\u2019s monarch is under attack and no move can save it.`,
  stalemate: (w, l) => `${cap(l)} had no legal move on their turn, and in Wyrmcourt that loses.`,
  repetition: () => 'The same position came up for the third time with the same player to move, so the game is a draw.',
  bare: (w, l) => (w ? `${cap(l)} has only their monarch left, and a lone monarch loses.` : 'Both sides are down to a lone monarch, so the game is a draw.'),
  quiet: () => 'Fifty moves each went by with no capture and no soldier move, so the game is a draw.',
  timeout: (w, l) => `${cap(l)} ran out of time.`,
  resign: (w, l) => `${cap(l)} resigned.`,
};
let endTimer = null, endToken = null;
function finish(result) {
  game.result = result;
  thinking = false;
  sel = null; hoverMove = null;
  save();
  refresh();
  const loser = result.winner ? other(result.winner) : null;
  clearTimeout(endTimer);
  const token = {}; endToken = token;
  if (result.reason === 'checkmate') {
    audio.play('checkmate');
    if (view === view3d) {
      const st = game.state;
      const mSq = monarchSq(st, loser);
      const attacker = st.last ? (st.last.kind === 'shoot' || st.last.kind === 'bolt' || st.last.kind === 'swap' ? st.last.from : st.last.to) : null;
      view3d.topple(mSq, attacker).then(() => { if (endToken === token) endTimer = setTimeout(() => showEnd(result), 500); });
      return;
    }
  } else if (result.winner) audio.play(result.reason === 'resign' || result.reason === 'timeout' ? 'check' : 'checkmate');
  else audio.play('check');
  endTimer = setTimeout(() => { if (endToken === token) showEnd(result); }, result.reason === 'checkmate' ? 1400 : 700);
}
function showEnd(result) {
  const box = $('#end');
  const w = result.winner, l = w ? other(w) : null;
  let title;
  if (!w) title = 'A drawn game';
  else if (game.mode === 'ai') title = w === game.human ? 'Victory' : 'Defeat';
  else title = `${cap(w)} wins`;
  $('.end-title', box).textContent = title;
  let reason = REASONS[result.reason] ? REASONS[result.reason](w, l) : '';
  if (game.mode === 'ai' && w) reason += w === game.human ? ` You played ${cap(game.human)} and beat the computer.` : ` You played ${cap(game.human)}; the computer wins.`;
  $('.end-reason', box).textContent = reason;
  const mins = Math.max(1, Math.round((Date.now() - game.startedAt) / 60000));
  const nm = game.moves.length;
  $('.end-meta', box).textContent = `${nm} ${nm === 1 ? 'move' : 'moves'} · ${mins} min`;
  $('.end-emblem', box).innerHTML = w ? tokenSVG('monarch', w) : `<span class="draw-pair">${tokenSVG('monarch', 'dawn')}${tokenSVG('monarch', 'dusk')}</span>`;
  box.dataset.winner = w || 'none';
  box.hidden = false;
  requestAnimationFrame(() => box.classList.add('open'));
}
function hideEnd() { clearTimeout(endTimer); endToken = null; const b = $('#end'); b.classList.remove('open'); b.hidden = true; }

// ---------------------------------------------------------------- start / new game
function newGame(opts) {
  cancelAI();
  hideEnd();
  game.id++;
  Object.assign(game, {
    started: true, mode: opts.mode, human: opts.human || 'dawn', level: opts.level || 'normal', clockMin: +opts.clock || 0,
    states: [R.initialState()], moves: [], notes: [], result: null, startedAt: Date.now(), clockRunning: false,
  });
  game.clocks = { dawn: game.clockMin * 60000, dusk: game.clockMin * 60000 };
  sel = null; hoverMove = null; busy = false;
  closeOverlay('start');
  document.body.classList.remove('at-start');
  orientation = game.mode === 'ai' ? game.human : 'dawn';
  for (const v of [view3d, view2d]) if (v) v.setPosition(game.state);
  if (view3d) { view3d.setAttract(false); view3d.setInteractive(true); }
  view2d.setOrientation(orientation);
  if (view3d) view3d.setOrientation(orientation, view === view3d && !STILL);
  layout();
  renderTrays(game.state, INFO);
  renderMoves(game, INFO);
  save();
  refresh();
  setTimeout(maybeAI, 700);
}

function save() {
  if (!game.started) return;
  store(LS_SAVE, {
    v: 1, mode: game.mode, human: game.human, level: game.level, clockMin: game.clockMin,
    clocks: game.clocks, clockRunning: game.clockRunning, moves: game.moves, result: game.result, startedAt: game.startedAt,
    orientation,
  });
}

function resume(data) {
  let st = R.initialState();
  const states = [st], moves = [], notes = [];
  for (const m of data.moves || []) {
    try {
      const legal = R.allLegalMoves(st).find((x) => sameMove(x, m));
      if (!legal) break;
      notes.push(R.notation(st, legal));
      st = R.applyMove(st, legal);
      states.push(st); moves.push(legal);
    } catch (e) { break; }
  }
  newGame({ mode: data.mode, human: data.human, level: data.level, clock: data.clockMin });
  Object.assign(game, { states, moves, notes, startedAt: data.startedAt || Date.now(), clockRunning: !!data.clockRunning });
  if (data.clocks) game.clocks = data.clocks;
  game.result = data.result || st.result || null;
  for (const v of [view3d, view2d]) if (v) v.setPosition(game.state);
  if (data.orientation && game.mode === 'local') setOrientation(data.orientation, false);
  renderTrays(game.state, INFO);
  renderMoves(game, INFO);
  refresh();
  if (game.result) showEnd(game.result);
  else setTimeout(maybeAI, 600);
}

// ---------------------------------------------------------------- overlays
function overlayOpen(id) {
  if (id) return !$('#' + id).hidden;
  return ['start', 'end', 'rules', 'confirm'].some((k) => !$('#' + k).hidden);
}
function openOverlay(id) { const o = $('#' + id); o.hidden = false; requestAnimationFrame(() => o.classList.add('open')); }
function closeOverlay(id) { const o = $('#' + id); o.classList.remove('open'); o.hidden = true; }

function openStart() {
  cancelAI();
  const box = $('#start');
  const saved = load(LS_SAVE);
  const canResume = saved && !saved.result && saved.moves && saved.moves.length > 0 && !game.started;
  $('[data-act="resume"]', box).hidden = !canResume;
  if (canResume) {
    const who = saved.mode === 'ai' ? `against the computer` : 'two players';
    $('.resume-meta', box).textContent = `· ${who}, move ${Math.ceil(saved.moves.length / 2)}`;
  }
  $('[data-act="back"]', box).hidden = !(game.started && !game.result);
  syncStartForm();
  document.body.classList.add('at-start');
  if (view3d) { view3d.setAttract(true); }
  layout();
  openOverlay('start');
}
function syncStartForm() {
  const box = $('#start');
  for (const group of $$('[data-opt]', box)) {
    const key = group.dataset.opt;
    const val = String(settings[key]);
    for (const b of $$('button', group)) {
      const on = b.dataset.val === val;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }
  box.dataset.mode = settings.mode;
}
$$('#start [data-opt] button').forEach((b) => b.addEventListener('click', () => {
  const key = b.parentElement.dataset.opt;
  settings[key] = key === 'clock' ? +b.dataset.val : b.dataset.val;
  saveSettings(); syncStartForm(); audio.unlock(); audio.play('select');
}));
$$('#start [data-opt]').forEach((g) => g.addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  const bs = $$('button', g); const i = bs.findIndex((b) => b.getAttribute('aria-checked') === 'true');
  const n = bs[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? bs.length - 1 : 1)) % bs.length];
  n.click(); n.focus(); e.preventDefault();
}));
$('#start [data-act="begin"]').addEventListener('click', () => {
  audio.unlock();
  newGame({ mode: settings.mode, human: settings.human, level: settings.level, clock: settings.clock });
});
$('#start [data-act="resume"]').addEventListener('click', () => { audio.unlock(); const s = load(LS_SAVE); if (s) resume(s); });
$('#start [data-act="back"]').addEventListener('click', () => {
  closeOverlay('start'); document.body.classList.remove('at-start');
  if (view3d) { view3d.setAttract(false); view3d.setOrientation(orientation, true); }
  layout(); refresh(); maybeAI();
});
$('#start [data-act="rules"]').addEventListener('click', openRules);

$('#end [data-act="rematch"]').addEventListener('click', () => newGame({ mode: game.mode, human: game.human, level: game.level, clock: game.clockMin }));
$('#end [data-act="review"]').addEventListener('click', () => { hideEnd(); refresh(); });
$('#end [data-act="new"]').addEventListener('click', () => { hideEnd(); game.started = false; openStart(); });

let rulesBuilt = false;
function openRules() {
  if (!rulesBuilt) { $('#rules .rules-body').innerHTML = rulesHTML(); rulesBuilt = true; }
  openOverlay('rules');
  $('#rules .rules-sheet').scrollTop = 0;
  $('#rules .rules-close').focus();
}
$('#rules [data-act="close"]').addEventListener('click', () => closeOverlay('rules'));
$('#rules').addEventListener('click', (e) => { if (e.target.id === 'rules') closeOverlay('rules'); });

let confirmCb = null;
function confirmBox(text, yesLabel, cb) {
  $('#confirm .confirm-text').textContent = text;
  $('#confirm [data-act="yes"]').textContent = yesLabel;
  confirmCb = cb;
  openOverlay('confirm');
  $('#confirm [data-act="no"]').focus();
}
$('#confirm [data-act="yes"]').addEventListener('click', () => { closeOverlay('confirm'); const cb = confirmCb; confirmCb = null; cb && cb(); });
$('#confirm [data-act="no"]').addEventListener('click', () => { closeOverlay('confirm'); confirmCb = null; });

// ---------------------------------------------------------------- action buttons
const ACTIONS = {
  undo,
  flip: () => setOrientation(other(orientation), true),
  threats: () => { settings.threats = !settings.threats; saveSettings(); refresh(); },
  view: () => { if (busy) return; activateView(view.kind === '3d' ? '2d' : '3d'); saveSettings(); },
  autoflip: () => {
    settings.autoFlip = !settings.autoFlip; saveSettings();
    if (settings.autoFlip && game.mode === 'local' && !game.result) setOrientation(game.state.turn, true);
    refresh();
  },
  camera: () => { if (view3d && view === view3d) view3d.resetCamera(true); },
  sound: () => { settings.sound = !settings.sound; audio.setEnabled(settings.sound); saveSettings(); refresh(); if (settings.sound) audio.play('select'); },
  rules: openRules,
  new: () => {
    if (game.started && !game.result && game.moves.length > 0) openStart();
    else { game.started = game.started && !game.result; openStart(); }
  },
  resign,
};
$$('#right [data-act]').forEach((b) => b.addEventListener('click', () => { audio.unlock(); ACTIONS[b.dataset.act] && ACTIONS[b.dataset.act](); }));

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.key === 'Escape') {
    if (!$('#confirm').hidden) { closeOverlay('confirm'); return; }
    if (!$('#rules').hidden) { closeOverlay('rules'); return; }
    if (pickerOpen) { closePicker(); return; }
    if (!$('#start').hidden && game.started && !game.result) { $('#start [data-act="back"]').click(); return; }
    deselect();
    return;
  }
  if (overlayOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const map = { u: 'undo', f: 'flip', t: 'threats', v: 'view', m: 'sound', h: 'rules', c: 'camera' };
  if (map[k]) { ACTIONS[map[k]](); e.preventDefault(); }
});

// ---------------------------------------------------------------- test hooks
const flushMicro = () => new Promise((r) => setTimeout(r, 0));
window.__dm = {
  render() { if (view3d && view === view3d) view3d.render(); },
  async advance(ms = 16) {
    const steps = Math.max(1, Math.round(ms / (1000 / 60)));
    for (let i = 0; i < steps; i++) {
      if (view3d && view === view3d) view3d.advance(1000 / 60);
      await flushMicro();
    }
    if (view3d && view === view3d) view3d.render();
  },
  state() {
    return {
      state: game.state, mode: game.mode, human: game.human, level: game.level, started: game.started,
      selected: sel ? { kind: sel.kind, sq: sel.sq, moves: sel.moves || null, squares: sel.squares ? [...sel.squares] : null } : null,
      busy, thinking, result: game.result, plies: game.moves.length, notes: game.notes.slice(), view: view && view.kind,
      orientation, picker: !!pickerOpen, realPieces: !!(view3d && view3d.realPieces),
    };
  },
  select(sq) { onSquareClick(sq); return this.state().selected; },
  click(sq) { onSquareClick(sq); },
  hover(sq) { onSquareHover(sq); },
  play(move) { return play(move); },
  newGame(opts = {}) { newGame(Object.assign({ mode: 'local', human: 'dawn', level: 'normal', clock: 0 }, opts)); },
  undo, resign: () => { cancelAI(); finish({ winner: other(game.mode === 'ai' ? game.human : game.state.turn), reason: 'resign' }); },
  action(name) { ACTIONS[name] && ACTIONS[name](); },
  legal() { return R.allLegalMoves(game.state); },
  screenPos(sq, y = 0.4) { return view.screenPos(sq, y); },
  loadMoves(moves) { resume({ mode: game.mode, human: game.human, level: game.level, clockMin: game.clockMin, moves }); },
  setState(st) { game.id++; busy = false; game.states = [st]; game.moves = []; game.notes = []; game.result = st.result || null; for (const v of [view3d, view2d]) if (v) v.setPosition(st); renderTrays(st, INFO); renderMoves(game, INFO); refresh(); },
  pick(i) { const b = $$('#picker .pick')[i]; if (b) b.click(); },
  views: () => ({ view3d, view2d }),
  R,
};

// ---------------------------------------------------------------- boot
initPanels();
renderTrays(game.state, INFO);
renderMoves(game, INFO);
await initViews();
document.body.classList.remove('is-loading');
if (Q.get('autostart')) {
  const mode = Q.get('autostart');
  newGame({ mode: mode === 'ai' ? 'ai' : 'local', human: Q.get('side') || 'dawn', level: Q.get('level') || 'normal', clock: +(Q.get('clock') || 0) });
} else {
  openStart();
}
