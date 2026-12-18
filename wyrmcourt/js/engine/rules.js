// Wyrmcourt — public rules API (pure ES module, no DOM; Node >= 18 and browsers).
// See SPEC.md sections 1 and 2. Internally uses the fast core in core.js.
// Extra exports beyond SPEC section 2: squareName, parseSquare, otherSide, positionKey, makeState,
// toPos/moveFromCode (used by ai.js), RULE_SETTINGS (live rule knobs, e.g. dragonRange).

import * as C from './core.js';

export const TYPES = ['monarch', 'dragon', 'wizard', 'archer', 'griffin', 'golem', 'soldier'];
export const SIDES = ['dawn', 'dusk'];

export const PIECE_INFO = {
  monarch: {
    name: 'Monarch', short: 'M', value: 0,
    blurb: 'Steps 1 square in any direction; you lose if it is checkmated, if you have no legal move on your turn, or if it is your last piece.',
  },
  dragon: {
    name: 'Dragon', short: 'D', value: 6,
    blurb: 'Flies up to 3 squares in a straight or diagonal line, over any pieces in the way, but can never land on a golem.',
  },
  wizard: {
    name: 'Wizard', short: 'W', value: 5,
    blurb: 'Steps 1 square diagonally, or swaps places with any friendly piece, or casts a bolt that takes the first piece along a diagonal at least 2 squares away without moving.',
  },
  archer: {
    name: 'Archer', short: 'A', value: 4.5,
    blurb: 'Steps 1 square straight, or shoots the first piece in a straight line at least 2 squares away without moving.',
  },
  griffin: {
    name: 'Griffin', short: 'G', value: 2.5,
    blurb: 'Jumps exactly 2 squares in any of the 8 directions, over anything in between.',
  },
  golem: {
    name: 'Golem', short: 'O', value: 2.5,
    blurb: 'Steps 1 square straight; dragons, arrows and bolts cannot harm it, and it blocks arrows and bolts.',
  },
  soldier: {
    name: 'Soldier', short: 'S', value: 1,
    blurb: 'Steps 1 square forward or diagonally forward, both to move and to capture, and is promoted when it reaches the far rank.',
  },
};

const TYPE_CODE = { monarch: C.MONARCH, dragon: C.DRAGON, wizard: C.WIZARD, archer: C.ARCHER, griffin: C.GRIFFIN, golem: C.GOLEM, soldier: C.SOLDIER };
const CODE_TYPE = [null, 'monarch', 'dragon', 'wizard', 'archer', 'griffin', 'golem', 'soldier'];
const KIND_NAME = ['step', 'capture', 'shoot', 'bolt', 'swap'];
const KIND_CODE = { step: C.STEP, capture: C.CAPTURE, shoot: C.SHOOT, bolt: C.BOLT, swap: C.SWAP };
const SIDE_CODE = { dawn: C.DAWN, dusk: C.DUSK };

const BACK_RANK = ['griffin', 'archer', 'golem', 'dragon', 'monarch', 'wizard', 'archer', 'griffin'];

export const squareName = (i) => 'abcdefgh'[i & 7] + ((i >> 3) + 1);
export const parseSquare = (s) => (s.charCodeAt(0) - 97) + (parseInt(s.slice(1), 10) - 1) * 8;

export function sideToMove(state) { return state.turn; }
export function otherSide(side) { return side === 'dawn' ? 'dusk' : 'dawn'; }

// Position identity for repetition: board (types + sides) and side to move.
export function positionKey(state) { return boardKey(state.board, state.turn); }
function boardKey(board, turn) {
  let s = '';
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p) { s += '.'; continue; }
    const ch = PIECE_INFO[p.type].short;
    s += p.side === 'dawn' ? ch : ch.toLowerCase();
  }
  return s + (turn === 'dawn' ? 'a' : 'b');
}

export function initialState() {
  const board = new Array(64).fill(null);
  for (let f = 0; f < 8; f++) {
    const file = 'abcdefgh'[f];
    board[f] = { type: BACK_RANK[f], side: 'dawn', id: `dawn-${file}1` };
    board[8 + f] = { type: 'soldier', side: 'dawn', id: `dawn-${file}2` };
    board[48 + f] = { type: 'soldier', side: 'dusk', id: `dusk-${file}7` };
    board[56 + f] = { type: BACK_RANK[f], side: 'dusk', id: `dusk-${file}8` };
  }
  const state = {
    board, turn: 'dawn', ply: 0, quiet: 0,
    lost: { dawn: [], dusk: [] },
    keys: {}, last: null, check: false, result: null,
  };
  state.keys[positionKey(state)] = 1;
  return state;
}

// ---- conversion between public State and core Pos ----

export function toPos(state) {
  const pos = new C.Pos();
  for (let i = 0; i < 64; i++) {
    const p = state.board[i];
    pos.board[i] = p ? (TYPE_CODE[p.type] | (SIDE_CODE[p.side] << 3)) : 0;
  }
  pos.side = SIDE_CODE[state.turn];
  pos.quiet = state.quiet | 0;
  pos.ply = state.ply | 0;
  for (const side of SIDES) {
    const lost = (state.lost && state.lost[side]) || [];
    for (const t of lost) pos.lost[TYPE_CODE[t] | (SIDE_CODE[side] << 3)]++;
  }
  pos.refresh();
  return pos;
}

function moveObj(pos, m) {
  const from = m & 63, to = (m >> 6) & 63, kind = (m >> 12) & 7, promo = (m >> 15) & 7;
  const p = pos.board[from];
  const mv = { kind: KIND_NAME[kind], from, to, type: CODE_TYPE[p & 7], side: SIDES[p >> 3] };
  if (kind === C.CAPTURE || kind === C.SHOOT || kind === C.BOLT) mv.captured = CODE_TYPE[pos.board[to] & 7];
  if (promo) mv.promote = CODE_TYPE[promo];
  return mv;
}

export function moveFromCode(state, m) { return moveObj(toPos(state), m); }

function sameMove(mv, m) {
  if ((m & 63) !== mv.from || ((m >> 6) & 63) !== mv.to) return false;
  if (mv.kind !== undefined && KIND_CODE[mv.kind] !== ((m >> 12) & 7)) return false;
  const promo = (m >> 15) & 7;
  if (promo || mv.promote) return promo === TYPE_CODE[mv.promote];
  return true;
}

// ---- public queries ----

export function legalMoves(state, from) {
  if (state.result) return [];
  const p = state.board[from];
  if (!p || p.side !== state.turn) return [];
  const pos = toPos(state);
  const buf = new Int32Array(512);
  const n = C.genPiece(pos, from, TYPE_CODE[p.type], buf, 0, false, pos.side ^ 1);
  const res = [];
  for (let i = 0; i < n; i++) {
    const m = buf[i];
    const mv = moveObj(pos, m);
    pos.make(m);
    if (pos.lastMoveLegal()) res.push(mv);
    pos.unmake(m);
  }
  return res;
}

export function allLegalMoves(state) {
  if (state.result) return [];
  const pos = toPos(state);
  const buf = new Int32Array(512);
  const n = C.genMoves(pos, buf, 0, false);
  const res = [];
  for (let i = 0; i < n; i++) {
    const m = buf[i];
    const mv = moveObj(pos, m);
    pos.make(m);
    if (pos.lastMoveLegal()) res.push(mv);
    pos.unmake(m);
  }
  return res;
}

export function inCheck(state, side) {
  const pos = toPos(state);
  return pos.inCheck(SIDE_CODE[side]);
}

// Squares where a piece of the other side would be capturable by `side`:
// empty squares, enemy pieces `side` can take now (golems only by moving onto them),
// and `side`'s own pieces that it defends. Pins and whose turn it is are ignored.
export function attacksBy(state, side) {
  const pos = toPos(state);
  const res = new Set();
  const mark = (sq) => res.add(sq);
  const s = SIDE_CODE[side];
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (p && (p >> 3) === s) C.controlFrom(pos.board, sq, mark);
  }
  return res;
}

// Squares the piece on sq attacks (same meaning as attacksBy, for one piece of either side).
export function threatsFrom(state, sq) {
  const res = new Set();
  if (!state.board[sq]) return res;
  const pos = toPos(state);
  C.controlFrom(pos.board, sq, (t) => res.add(t));
  return res;
}

// Find the legal internal move matching a Move object (kind/promote optional if unambiguous).
function findMove(state, pos, move) {
  const legal = C.legalList(pos);
  let found = -1;
  for (const m of legal) {
    if (sameMove(move, m)) {
      if (found !== -1 && move.promote === undefined) throw new Error('Ambiguous move: choose a promotion');
      found = m;
      if (move.kind !== undefined) break;
    }
  }
  return found;
}

export function applyMove(state, move) {
  if (state.result) throw new Error('Game is over');
  const pos = toPos(state);
  const m = findMove(state, pos, move);
  if (m === -1) throw new Error(`Illegal move: ${JSON.stringify(move)}`);
  const mv = moveObj(pos, m);
  const us = state.turn, them = otherSide(us);

  const board = state.board.map((p) => (p ? { type: p.type, side: p.side, id: p.id } : null));
  const lost = { dawn: state.lost.dawn.slice(), dusk: state.lost.dusk.slice() };
  const { from, to } = mv;
  let irreversible = false;
  if (mv.kind === 'swap') {
    const a = board[from]; board[from] = board[to]; board[to] = a;
  } else if (mv.kind === 'shoot' || mv.kind === 'bolt') {
    lost[them].push(board[to].type);
    board[to] = null;
    irreversible = true;
  } else {
    if (board[to]) { lost[them].push(board[to].type); irreversible = true; }
    const piece = board[from];
    board[from] = null;
    if (mv.promote) {
      piece.type = mv.promote;
      const idx = lost[us].indexOf(mv.promote);
      if (idx !== -1) lost[us].splice(idx, 1);   // the promoted piece returns from the captured pool
      irreversible = true;
    }
    board[to] = piece;
  }

  pos.make(m);
  const turn = them;
  const keys = irreversible ? {} : Object.assign({}, state.keys);
  const key = boardKey(board, turn);
  keys[key] = (keys[key] || 0) + 1;
  const check = pos.inCheck(pos.side);
  let result = null;
  if (!C.hasLegalMove(pos, new Int32Array(512))) {
    result = check ? { winner: us, reason: 'checkmate' } : { winner: us, reason: 'stalemate' };
  } else if (pos.lone(pos.side)) {
    // the side to move has only its monarch left: it loses, unless the mover is down to a lone monarch too
    result = pos.lone(pos.side ^ 1) ? { winner: null, reason: 'bare' } : { winner: us, reason: 'bare' };
  } else if (keys[key] >= 3) {
    result = { winner: null, reason: 'repetition' };
  } else if (pos.quiet >= C.RULES.quietLimit) {
    result = { winner: null, reason: 'quiet' };
  }
  return {
    board, turn, ply: (state.ply | 0) + 1, quiet: pos.quiet,
    lost, keys, last: mv, check, result,
  };
}

export function notation(state, move) {
  const name = (t) => PIECE_INFO[t].name;
  const f = squareName(move.from), t = squareName(move.to);
  const type = move.type || (state.board[move.from] && state.board[move.from].type) || 'soldier';
  let s;
  switch (move.kind) {
    case 'capture': s = `${name(type)} ${f}×${t}`; break;
    case 'shoot': s = `${name(type)} ${f} shoots ${t}`; break;
    case 'bolt': s = `${name(type)} ${f} bolts ${t}`; break;
    case 'swap': s = `${name(type)} ${f} ⇄ ${t}`; break;
    default: s = `${name(type)} ${f}→${t}`;
  }
  if (move.promote) s += `=${name(move.promote)}`;
  try {
    const next = applyMove(state, move);
    if (next.result && next.result.reason === 'checkmate') s += '#';
    else if (next.check) s += '+';
  } catch (e) { /* not legal in this state: plain text only */ }
  return s;
}

export function serialize(state) { return JSON.stringify(state); }

export function deserialize(str) {
  const s = typeof str === 'string' ? JSON.parse(str) : str;
  if (!s || !Array.isArray(s.board) || s.board.length !== 64) throw new Error('Bad saved game');
  s.lost = s.lost || { dawn: [], dusk: [] };
  s.lost.dawn = s.lost.dawn || []; s.lost.dusk = s.lost.dusk || [];
  s.keys = s.keys || { [positionKey(s)]: 1 };
  s.ply = s.ply | 0; s.quiet = s.quiet | 0;
  if (s.last === undefined) s.last = null;
  if (s.result === undefined) s.result = null;
  if (s.check === undefined) s.check = inCheck(s, s.turn);
  return s;
}

// Build a state from a simple placement (handy for tests, puzzles and the UI).
// pieces: [{ sq | at: 'e4', type, side, id? }], opts: { turn, lost, quiet }
export function makeState(pieces, opts = {}) {
  const board = new Array(64).fill(null);
  let n = 0;
  for (const p of pieces) {
    const sq = p.sq !== undefined ? p.sq : parseSquare(p.at);
    board[sq] = { type: p.type, side: p.side, id: p.id || `${p.side}-${p.type}-${n++}` };
  }
  const state = {
    board, turn: opts.turn || 'dawn', ply: opts.ply || 0, quiet: opts.quiet || 0,
    lost: { dawn: (opts.lost && opts.lost.dawn) || [], dusk: (opts.lost && opts.lost.dusk) || [] },
    keys: {}, last: null, check: false, result: null,
  };
  state.keys[positionKey(state)] = 1;
  state.check = inCheck(state, state.turn);
  return state;
}

export const RULE_SETTINGS = C.RULES;
