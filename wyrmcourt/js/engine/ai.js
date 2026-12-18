// Wyrmcourt — computer opponent. Alpha-beta (PVS) with iterative deepening, transposition table
// (Zobrist), MVV-LVA + killer + history ordering, null-move pruning, late-move reductions, check
// extension and a capture quiescence search. Pure ES module (Node and Web Worker).

import * as C from './core.js';
import { toPos, moveFromCode, PIECE_INFO } from './rules.js';

const { MONARCH, DRAGON, WIZARD, ARCHER, GRIFFIN, GOLEM, SOLDIER } = C;
const { STEP, CAPTURE, SHOOT, BOLT, SWAP } = C;
const { KING, KINGN, ORTH, ORTHN, DIAG, DIAGN, GRIF, GRIFN, SOLD, SOLDN, RAY, RAYLEN } = C;

// ------------------------------------------------------------------ tunable evaluation
// Values in centipawns (soldier = 100).
export const W = {
  val: [0, 0, 620, 480, 430, 260, 270, 100],   // index by type code: -, monarch, dragon, wizard, archer, griffin, golem, soldier
  mob: [0, 0, 2, 3, 3, 5, 2, 0],                // per controlled square not holding an own piece
  zone: 10,          // per square next to the monarch that the enemy controls
  noEscape: 45,      // monarch has no free safe square next to it
  oneEscape: 15,
  tempo: 12,
  soldierRank: [0, 0, 6, 14, 26, 45, 80, 0],     // by rank counted from own side (index 1 = start rank)
  promoShare: [0, 0, 0, 0.03, 0.07, 0.15, 0.3, 0], // share of (best promotion value - soldier) credited by rank
  mopup: 2,
  contempt: 50,      // draws are scored as somewhat bad for the side to move at the root
};

const LEVELS = {
  easy: { timeMs: 250, maxDepth: 2, noise: 90, qLimit: 2, blunder: 0.2 },
  normal: { timeMs: 800, maxDepth: 64, noise: 8, qLimit: 12, blunder: 0 },
  hard: { timeMs: 2500, maxDepth: 64, noise: 0, qLimit: 16, blunder: 0 },
};

const INF = 32000, MATE = 30000, MATE_BOUND = MATE - 512;
const MAXPLY = 96;
const MAXMOVES = 512;

// ------------------------------------------------------------------ piece-square tables
const PST = [];
(function buildPst() {
  for (let t = 0; t < 8; t++) PST.push(new Int16Array(64));
  for (let sq = 0; sq < 64; sq++) {
    const f = sq & 7, r = sq >> 3;
    const cd = Math.max(Math.abs(f - 3.5), Math.abs(r - 3.5)) - 0.5;   // 0 centre .. 3 edge
    const centre = 3 - cd;
    PST[SOLDIER][sq] = W.soldierRank[r] + (f >= 2 && f <= 5 ? 4 : 0);
    PST[GRIFFIN][sq] = Math.round(centre * 7);
    PST[GOLEM][sq] = Math.round(centre * 3) + Math.min(r, 3) * 3;
    PST[ARCHER][sq] = Math.round(centre * 2);
    PST[WIZARD][sq] = Math.round(centre * 4);
    PST[DRAGON][sq] = Math.round(centre * 3);
  }
})();
const MON_MG = new Int16Array(64), MON_EG = new Int16Array(64);
for (let sq = 0; sq < 64; sq++) {
  const f = sq & 7, r = sq >> 3;
  const cd = Math.max(Math.abs(f - 3.5), Math.abs(r - 3.5)) - 0.5;
  MON_MG[sq] = (r === 0 ? 10 : r === 1 ? 0 : -12 * r) + (f === 3 || f === 4 ? -4 : 0);
  MON_EG[sq] = Math.round((3 - cd) * 10);
}

// ------------------------------------------------------------------ evaluation
const att0 = new Int8Array(64), att1 = new Int8Array(64);
let evalCalls = 0;

export function evaluate(pos) {
  evalCalls++;
  const b = pos.board, val = W.val, mobW = W.mob;
  att0.fill(0); att1.fill(0);
  let s = 0, np0 = 0, np1 = 0, mat0 = 0, mat1 = 0;
  const lost = pos.lost;
  let promo0 = val[GRIFFIN], promo1 = val[GRIFFIN];
  for (let t = DRAGON; t <= GOLEM; t++) {
    if (lost[t] > 0 && val[t] > promo0) promo0 = val[t];
    if (lost[t | 8] > 0 && val[t] > promo1) promo1 = val[t];
  }
  const share = W.promoShare;
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq];
    if (!p) continue;
    const t = p & 7, side = p >> 3;
    const rsq = side ? sq ^ 56 : sq;
    const att = side ? att1 : att0;
    let v = val[t] + (t === MONARCH ? 0 : PST[t][rsq]);
    let mob = 0;
    switch (t) {
      case MONARCH: {
        const o = sq * 8, n = KINGN[sq];
        for (let i = 0; i < n; i++) att[KING[o + i]]++;
        break;
      }
      case GRIFFIN: {
        const o = sq * 8, n = GRIFN[sq];
        for (let i = 0; i < n; i++) { const to = GRIF[o + i]; att[to]++; const q = b[to]; if (!q || (q >> 3) !== side) mob++; }
        break;
      }
      case GOLEM: {
        const o = sq * 4, n = ORTHN[sq];
        for (let i = 0; i < n; i++) { const to = ORTH[o + i]; att[to]++; const q = b[to]; if (!q || (q >> 3) !== side) mob++; }
        break;
      }
      case SOLDIER: {
        const idx = side * 64 + sq, n = SOLDN[idx];
        for (let i = 0; i < n; i++) att[SOLD[idx * 3 + i]]++;
        v += Math.round(share[rsq >> 3] * ((side ? promo1 : promo0) - 100));
        break;
      }
      case DRAGON: {
        const range = C.RULES.dragonRange, eg = GOLEM | ((side ^ 1) << 3);
        for (let d = 0; d < 8; d++) {
          let len = RAYLEN[sq * 8 + d]; if (len > range) len = range;
          const ro = (sq * 8 + d) * 8;
          for (let k = 0; k < len; k++) {
            const to = RAY[ro + k], q = b[to];
            if (q === eg) continue;
            att[to]++;
            if (!q || (q >> 3) !== side) mob++;
          }
        }
        break;
      }
      case WIZARD:
      case ARCHER: {
        const d0 = t === WIZARD ? 4 : 0, eg = GOLEM | ((side ^ 1) << 3);
        for (let d = d0; d < d0 + 4; d++) {
          const len = RAYLEN[sq * 8 + d], ro = (sq * 8 + d) * 8;
          for (let k = 0; k < len; k++) {
            const to = RAY[ro + k], q = b[to];
            if (!q) { att[to]++; mob++; continue; }
            if (k === 0 || q !== eg) { att[to]++; if ((q >> 3) !== side) mob++; }
            break;
          }
        }
        // the wizard's own diagonal steps are the first ray squares (already counted)
        break;
      }
    }
    v += mobW[t] * mob;
    if (side) { s -= v; if (t !== MONARCH && t !== SOLDIER) np1 += val[t]; mat1 += val[t]; }
    else { s += v; if (t !== MONARCH && t !== SOLDIER) np0 += val[t]; mat0 += val[t]; }
  }

  // phase: 1 = full armies, 0 = bare
  const full = 2 * (val[DRAGON] + val[WIZARD] + 2 * val[ARCHER] + 2 * val[GRIFFIN] + val[GOLEM]);
  let phase = (np0 + np1) / full; if (phase > 1) phase = 1;

  // monarch placement and safety
  for (let side = 0; side < 2; side++) {
    const m = pos.msq[side];
    const rsq = side ? m ^ 56 : m;
    let v = Math.round(MON_MG[rsq] * phase + MON_EG[rsq] * (1 - phase));
    const enemyAtt = side ? att0 : att1;
    const enemyNp = side ? np0 : np1;
    let zoneAtt = 0, esc = 0;
    const o = m * 8, n = KINGN[m];
    for (let i = 0; i < n; i++) {
      const k = KING[o + i];
      if (enemyAtt[k]) zoneAtt++;
      else { const q = b[k]; if (!q || (q >> 3) !== side) esc++; }
    }
    const danger = enemyNp > 0 ? (0.4 + 0.6 * Math.min(1, enemyNp / 1500)) : 0.3;
    let pen = zoneAtt * W.zone + (esc === 0 ? W.noEscape : esc === 1 ? W.oneEscape : 0);
    v -= Math.round(pen * danger);
    if (side) s -= v; else s += v;
  }

  // When clearly ahead: drive the weaker monarch to the edge and take its squares away (stalemate also
  // wins); with mopup 2 also reward trading down, scaled up as material comes off the board.
  const diff = mat0 - mat1;
  const adiff = diff < 0 ? -diff : diff;
  if (W.mopup === 1 ? (diff >= 250 && np1 <= 400 || diff <= -250 && np0 <= 400) : W.mopup === 2 && adiff >= 250) {
    const win = diff > 0 ? 0 : 1, lose = win ^ 1;
    const sgn = win ? -1 : 1;
    const late = 1 - phase;
    const lm = pos.msq[lose], wm = pos.msq[win];
    const lf = lm & 7, lr = lm >> 3, wf = wm & 7, wr = wm >> 3;
    const cdist = Math.max(Math.abs(lf - 3.5), Math.abs(lr - 3.5));
    const md = Math.max(Math.abs(lf - wf), Math.abs(lr - wr));
    const att = win ? att1 : att0;
    let free = 0;
    for (let i = 0, n = KINGN[lm]; i < n; i++) { const k = KING[lm * 8 + i]; if (!att[k] && (!b[k] || (b[k] >> 3) !== lose)) free++; }
    if (W.mopup === 1) {
      s += sgn * Math.round(cdist * 14 + (7 - md) * 6 + (8 - free) * 8);
    } else {
      s += sgn * Math.round(adiff * 0.12 * late);
      const scale = Math.min(1, (adiff - 150) / 400) * (0.35 + 0.65 * late);
      s += sgn * Math.round(scale * (cdist * 12 + (7 - md) * 5 + (8 - free) * 12));
    }
  }

  const res = pos.side ? -s : s;
  return res + W.tempo;
}

// ------------------------------------------------------------------ search state
const TT_BITS = 19, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
const ttLo = new Int32Array(TT_SIZE), ttHi = new Int32Array(TT_SIZE), ttMove = new Int32Array(TT_SIZE);
const ttScore = new Int32Array(TT_SIZE), ttDepth = new Int8Array(TT_SIZE), ttFlag = new Int8Array(TT_SIZE);
const ttAge = new Uint8Array(TT_SIZE);
let age = 0;
const F_EXACT = 1, F_LOWER = 2, F_UPPER = 3;

const moveBuf = new Int32Array(MAXPLY * MAXMOVES);
const scoreBuf = new Int32Array(MAXPLY * MAXMOVES);
const killers = new Int32Array(MAXPLY * 2);
const history = new Int32Array(16 * 64);
const pathLo = new Int32Array(MAXPLY + 2), pathHi = new Int32Array(MAXPLY + 2);

let nodes = 0, deadline = 0, stopped = false, rootSide = 0, qLimit = 16, hardNodeCap = Infinity;
let gameSeen = new Set();
const hkey = (lo, hi) => (hi & 0x1fffff) * 4294967296 + (lo >>> 0);

function drawScore(side) {
  // from the point of view of `side` (to move): the root side dislikes draws a little
  return side === rootSide ? -W.contempt : W.contempt;
}

function isRepetition(pos, ply) {
  const lo = pos.hlo, hi = pos.hhi;
  const lim = Math.min(ply, pos.quiet);
  for (let j = ply - 2; j >= ply - lim && j >= 0; j -= 2) {
    if (pathLo[j] === lo && pathHi[j] === hi) return true;
  }
  return gameSeen.has(hkey(lo, hi));
}

function victimVal(t) { return W.val[t]; }

// Order moves: fill scoreBuf for moves in [start, end)
function scoreMoves(pos, start, end, ttm, ply) {
  const b = pos.board;
  const k1 = killers[ply * 2], k2 = killers[ply * 2 + 1];
  for (let i = start; i < end; i++) {
    const m = moveBuf[i];
    let sc;
    if (m === ttm) sc = 10000000;
    else {
      const kind = (m >> 12) & 7, from = m & 63, to = (m >> 6) & 63;
      const promo = (m >> 15) & 7;
      if (kind === CAPTURE || kind === SHOOT || kind === BOLT) {
        const victim = victimVal(b[to] & 7);
        const attacker = kind === CAPTURE ? W.val[b[from] & 7] / 10 : 0;
        sc = 5000000 + victim * 10 - attacker + (promo ? W.val[promo] : 0);
      } else if (promo) sc = 4000000 + W.val[promo];
      else if (m === k1) sc = 3000000;
      else if (m === k2) sc = 2900000;
      else {
        sc = history[b[from] * 64 + to];
        if (kind === SWAP) sc -= 2000;
      }
    }
    scoreBuf[i] = sc;
  }
}

function pickNext(i, end) {
  let best = i, bs = scoreBuf[i];
  for (let j = i + 1; j < end; j++) if (scoreBuf[j] > bs) { bs = scoreBuf[j]; best = j; }
  if (best !== i) {
    const tm = moveBuf[i]; moveBuf[i] = moveBuf[best]; moveBuf[best] = tm;
    const ts = scoreBuf[i]; scoreBuf[i] = scoreBuf[best]; scoreBuf[best] = ts;
  }
  return moveBuf[i];
}

function checkTime() {
  if ((++nodes & 1023) === 0) {
    if (Date.now() > deadline || nodes > hardNodeCap) stopped = true;
  }
}

function qsearch(pos, alpha, beta, ply, qd) {
  checkTime();
  if (stopped) return 0;
  if (ply >= MAXPLY - 2) return evaluate(pos);
  const us = pos.side;
  if (pos.lone(us)) return pos.lone(us ^ 1) ? drawScore(us) : -MATE + ply;  // lone monarch loses
  const inCheck = pos.inCheck(us);
  const start = ply * MAXMOVES;
  let best = -INF, stand = 0;
  if (inCheck && qd < 3) {
    // evasions: all moves
    const end = C.genMoves(pos, moveBuf, start, false);
    scoreMoves(pos, start, end, 0, ply);
    let legal = 0;
    for (let i = start; i < end; i++) {
      const m = pickNext(i, end);
      pos.make(m);
      if (!pos.lastMoveLegal()) { pos.unmake(m); continue; }
      legal++;
      pathLo[ply + 1] = pos.hlo; pathHi[ply + 1] = pos.hhi;
      const sc = -qsearch(pos, -beta, -alpha, ply + 1, qd + 1);
      pos.unmake(m);
      if (stopped) return 0;
      if (sc > best) { best = sc; if (sc > alpha) { alpha = sc; if (sc >= beta) return sc; } }
    }
    if (!legal) return -MATE + ply;
    return best;
  }
  stand = evaluate(pos);
  if (stand >= beta) return stand;
  if (qd >= qLimit) return stand;
  if (stand > alpha) alpha = stand;
  best = stand;
  const end = C.genMoves(pos, moveBuf, start, true);
  if (end === start) return stand;
  scoreMoves(pos, start, end, 0, ply);
  const b = pos.board, them = us ^ 1;
  const themDragons = pos.count[DRAGON | (them << 3)] > 0;
  for (let i = start; i < end; i++) {
    const m = pickNext(i, end);
    const kind = (m >> 12) & 7, from = m & 63, to = (m >> 6) & 63, promo = (m >> 15) & 7;
    const victim = b[to] ? W.val[b[to] & 7] : 0;
    const gain = victim + (promo ? W.val[promo] - 100 : 0);
    if (stand + gain + 150 < alpha) continue;   // delta pruning
    if (kind === CAPTURE && !promo) {
      const at = b[from] & 7;
      const av = W.val[at];
      if (av > victim + 50 && at !== MONARCH) {
        // cheap SEE: skip captures by a more valuable piece onto a defended square
        if (C.attacked(b, to, them, themDragons, at === GOLEM)) continue;
      }
    }
    pos.make(m);
    if (!pos.lastMoveLegal()) { pos.unmake(m); continue; }
    pathLo[ply + 1] = pos.hlo; pathHi[ply + 1] = pos.hhi;
    const sc = -qsearch(pos, -beta, -alpha, ply + 1, qd + 1);
    pos.unmake(m);
    if (stopped) return 0;
    if (sc > best) { best = sc; if (sc > alpha) { alpha = sc; if (sc >= beta) return sc; } }
  }
  return best;
}

function hasNonSoldierMaterial(pos, side) {
  const o = side << 3;
  return pos.count[o | DRAGON] + pos.count[o | WIZARD] + pos.count[o | ARCHER] + pos.count[o | GRIFFIN] + pos.count[o | GOLEM] > 0;
}

function search(pos, depth, alpha, beta, ply, allowNull) {
  checkTime();
  if (stopped) return 0;
  pathLo[ply] = pos.hlo; pathHi[ply] = pos.hhi;
  if (ply > 0) {
    if (pos.quiet >= C.RULES.quietLimit) return drawScore(pos.side);
    if (isRepetition(pos, ply)) return drawScore(pos.side);
    if (pos.lone(pos.side)) return pos.lone(pos.side ^ 1) ? drawScore(pos.side) : -MATE + ply;  // lone monarch loses
    // mate distance pruning
    const ma = -MATE + ply, mb = MATE - ply - 1;
    if (ma > alpha) { alpha = ma; if (alpha >= beta) return alpha; }
    if (mb < beta) { beta = mb; if (alpha >= beta) return beta; }
  }
  if (ply >= MAXPLY - 4) return evaluate(pos);
  const us = pos.side;
  const inCheck = pos.inCheck(us);
  if (inCheck && ply < 40) depth++;
  if (depth <= 0) return qsearch(pos, alpha, beta, ply, 0);

  const pv = beta - alpha > 1;
  // transposition table
  const ti = pos.hlo & TT_MASK;
  let ttm = 0;
  if (ttLo[ti] === pos.hlo && ttHi[ti] === pos.hhi) {
    ttm = ttMove[ti];
    if (!pv && ttDepth[ti] >= depth && ply > 0) {
      let sc = ttScore[ti];
      if (sc > MATE_BOUND) sc -= ply; else if (sc < -MATE_BOUND) sc += ply;
      const fl = ttFlag[ti];
      if (fl === F_EXACT || (fl === F_LOWER && sc >= beta) || (fl === F_UPPER && sc <= alpha)) return sc;
    }
  }

  let staticEval = -INF;
  if (!inCheck && !pv) {
    staticEval = evaluate(pos);
    // reverse futility
    if (depth <= 2 && staticEval - 120 * depth >= beta && Math.abs(beta) < MATE_BOUND) return staticEval;
    // null move
    if (allowNull && depth >= 3 && staticEval >= beta && hasNonSoldierMaterial(pos, us)) {
      const R = depth >= 6 ? 3 : 2;
      pos.makeNull();
      const sc = -search(pos, depth - 1 - R, -beta, -beta + 1, ply + 1, false);
      pos.unmakeNull();
      if (stopped) return 0;
      if (sc >= beta) return sc >= MATE_BOUND ? beta : sc;
    }
  }

  const start = ply * MAXMOVES;
  const end = C.genMoves(pos, moveBuf, start, false);
  scoreMoves(pos, start, end, ttm, ply);
  let best = -INF, bestMove = 0, legal = 0;
  const alpha0 = alpha;
  const b = pos.board;
  for (let i = start; i < end; i++) {
    const m = pickNext(i, end);
    const kind = (m >> 12) & 7;
    const isQuiet = (kind === STEP || kind === SWAP) && !((m >> 15) & 7);
    const pieceCode = b[m & 63];
    pos.make(m);
    if (!pos.lastMoveLegal()) { pos.unmake(m); continue; }
    legal++;
    const givesCheck = pos.inCheck(pos.side);
    let sc;
    if (legal === 1) {
      sc = -search(pos, depth - 1, -beta, -alpha, ply + 1, true);
    } else {
      let red = 0;
      if (depth >= 3 && isQuiet && !inCheck && !givesCheck && legal > 3 && scoreBuf[i] < 2900000) {
        red = legal > 10 ? 2 : 1;
        if (red > depth - 2) red = depth - 2;
      }
      sc = -search(pos, depth - 1 - red, -alpha - 1, -alpha, ply + 1, true);
      if (!stopped && sc > alpha && red) sc = -search(pos, depth - 1, -alpha - 1, -alpha, ply + 1, true);
      if (!stopped && sc > alpha && sc < beta) sc = -search(pos, depth - 1, -beta, -alpha, ply + 1, true);
    }
    pos.unmake(m);
    if (stopped) return 0;
    if (sc > best) {
      best = sc; bestMove = m;
      if (sc > alpha) {
        alpha = sc;
        if (sc >= beta) {
          if (isQuiet) {
            if (killers[ply * 2] !== m) { killers[ply * 2 + 1] = killers[ply * 2]; killers[ply * 2] = m; }
            const hi = pieceCode * 64 + ((m >> 6) & 63);
            history[hi] += depth * depth;
            if (history[hi] > 1000000) for (let h = 0; h < history.length; h++) history[h] >>= 1;
          }
          break;
        }
      }
    }
  }
  if (!legal) return -MATE + ply;   // checkmate or stalemate: both lose

  // store
  let flag = best >= beta ? F_LOWER : best > alpha0 ? F_EXACT : F_UPPER;
  if (ttAge[ti] !== age || ttDepth[ti] <= depth || flag === F_EXACT) {
    let st = best;
    if (st > MATE_BOUND) st += ply; else if (st < -MATE_BOUND) st -= ply;
    ttLo[ti] = pos.hlo; ttHi[ti] = pos.hhi; ttMove[ti] = bestMove; ttScore[ti] = st;
    ttDepth[ti] = depth; ttFlag[ti] = flag; ttAge[ti] = age;
  }
  return best;
}

// ------------------------------------------------------------------ root
function keyToHash(key) {
  const pos = new C.Pos();
  const map = { M: MONARCH, D: DRAGON, W: WIZARD, A: ARCHER, G: GRIFFIN, O: GOLEM, S: SOLDIER };
  for (let i = 0; i < 64; i++) {
    const ch = key[i];
    if (ch === '.') continue;
    const up = ch.toUpperCase();
    pos.board[i] = map[up] | (ch === up ? 0 : 8);
  }
  pos.side = key[64] === 'b' ? 1 : 0;
  pos.refresh();
  return hkey(pos.hlo, pos.hhi);
}

export let lastInfo = null;

/**
 * chooseMove(state, { level: 'easy'|'normal'|'hard', timeMs, depth, noise, rng, nodes })
 * Returns a legal Move object (rules.js shape), or null if the game is over.
 */
export function chooseMove(state, opts = {}) {
  if (state.result) return null;
  const L = LEVELS[opts.level] || LEVELS.normal;
  const rng = opts.rng || Math.random;
  const timeMs = opts.timeMs !== undefined ? opts.timeMs : L.timeMs;
  const maxDepth = opts.depth || L.maxDepth;
  const noise = opts.noise !== undefined ? opts.noise : L.noise;
  qLimit = opts.qLimit || L.qLimit;
  hardNodeCap = opts.nodes || Infinity;
  const pos = toPos(state);
  const legal = C.legalList(pos);
  if (!legal.length) return null;
  const t0 = Date.now();
  deadline = t0 + Math.max(10, timeMs);
  stopped = false; nodes = 0; evalCalls = 0;
  rootSide = pos.side;
  age = (age + 1) & 255;
  killers.fill(0);
  for (let h = 0; h < history.length; h++) history[h] >>= 2;
  gameSeen = new Set();
  for (const k in state.keys || {}) gameSeen.add(keyToHash(k));
  gameSeen.delete(hkey(pos.hlo, pos.hhi)); // root itself is handled by the path

  if (legal.length === 1) {
    lastInfo = { depth: 0, nodes: 0, score: 0, ms: 0, forced: true };
    return moveFromCode(state, legal[0]);
  }

  // per-move noise offsets (fixed for this search)
  const n = legal.length;
  const offs = new Int32Array(n);
  for (let i = 0; i < n; i++) offs[i] = noise ? Math.round((rng() * 2 - 1) * noise) : 0;
  const rootScores = new Int32Array(n).fill(-INF);
  let order = legal.map((m, i) => i);
  // initial ordering: captures first
  const b = pos.board;
  const pre = legal.map((m) => {
    const kind = (m >> 12) & 7;
    if (kind === CAPTURE || kind === SHOOT || kind === BOLT) return 100000 + W.val[b[(m >> 6) & 63] & 7] * 10 - (kind === CAPTURE ? W.val[b[m & 63] & 7] / 10 : 0);
    if ((m >> 15) & 7) return 90000;
    if (kind === SWAP) return -1000;
    return 0;
  });
  order.sort((x, y) => pre[y] - pre[x]);

  let bestIdx = order[0], bestScore = -INF, depthDone = 0;
  // easy level: score every root move exactly (cheap at depth 2) so its slips pick genuinely close moves
  const exact = !!L.blunder && !opts.depth;
  const ply = 0;
  pathLo[0] = pos.hlo; pathHi[0] = pos.hhi;
  for (let depth = 1; depth <= maxDepth; depth++) {
    let alpha = -INF, beta = INF;
    let iterBest = -1, iterScore = -INF;
    const scores = new Int32Array(n).fill(-INF);
    for (let oi = 0; oi < order.length; oi++) {
      const i = order[oi];
      const m = legal[i];
      pos.make(m);
      // no noise once a forced win is known (keeps the search window inside the mate bounds)
      const off = alpha > MATE_BOUND ? 0 : offs[i];
      let sc;
      if (oi === 0 || exact) {
        sc = -search(pos, depth - 1, -INF, INF, ply + 1, true) + off;
      } else {
        const a = alpha - off;
        sc = -search(pos, depth - 1, -a - 1, -a, ply + 1, true) + off;
        if (!stopped && sc > alpha) sc = -search(pos, depth - 1, -beta, -(alpha - off), ply + 1, true) + off;
      }
      pos.unmake(m);
      if (stopped) break;
      // never let noise reorder forced wins/losses (a mate in 2 must not beat a mate in 1)
      if (off && (sc - off > MATE_BOUND || sc - off < -MATE_BOUND)) sc -= off;
      scores[i] = sc;
      if (sc > iterScore) { iterScore = sc; iterBest = i; }
      if (sc > alpha) alpha = sc;
    }
    // Moves are searched previous-best first, so in an interrupted iteration the best fully searched
    // move is either the previous best or one that beat it at this depth: safe to take.
    if (iterBest !== -1) {
      bestIdx = iterBest; bestScore = iterScore;
      if (!stopped) depthDone = depth;
    }
    if (!stopped) {
      for (let i = 0; i < n; i++) rootScores[i] = scores[i];
      // re-order: best first, then by score
      order.sort((x, y) => scores[y] - scores[x]);
      if (Math.abs(iterScore) > MATE_BOUND && depth > 2) break;  // mate found
    }
    if (stopped) break;
    if (Date.now() - t0 > timeMs * 0.55 && depth >= 2) break;  // next iteration would not finish
  }

  // easy level: sometimes take a plausible but worse move (human-like slip)
  let pick = bestIdx;
  if (L.blunder && !opts.depth && rng() < L.blunder && depthDone >= 1) {
    const best = rootScores[bestIdx];
    const cands = best > MATE_BOUND ? [] : order.filter((i) => i !== bestIdx && rootScores[i] > -MATE_BOUND && rootScores[i] >= best - 250);
    if (cands.length) pick = cands[Math.floor(rng() * Math.min(3, cands.length))];
  }
  lastInfo = { depth: depthDone, nodes, evals: evalCalls, score: bestScore, ms: Date.now() - t0 };
  return moveFromCode(state, legal[pick]);
}

export function clearMemory() {
  ttLo.fill(0); ttHi.fill(0); ttMove.fill(0); ttDepth.fill(0); ttFlag.fill(0); history.fill(0);
}

export const AI_LEVELS = LEVELS;
export { PIECE_INFO };
