// Wyrmcourt — fast rules core (internal). Pure ES module, no DOM.
// Board: Int8Array(64), square i = rank * 8 + file. Piece code = type | (side << 3), 0 = empty.
// Used by rules.js (public API) and ai.js (search). Not meant for UI code.

export const MONARCH = 1, DRAGON = 2, WIZARD = 3, ARCHER = 4, GRIFFIN = 5, GOLEM = 6, SOLDIER = 7;
export const DAWN = 0, DUSK = 1;
export const STEP = 0, CAPTURE = 1, SHOOT = 2, BOLT = 3, SWAP = 4;

// Rule knobs (balance). Kept here so tests/tools can read them.
export const RULES = {
  dragonRange: 3,        // max flight distance in squares (balance change; 7 would be the whole board)
  quietLimit: 100,       // plies without capture or soldier move -> draw
};

// Directions: 0 N, 1 S, 2 E, 3 W (orthogonal), 4 NE, 5 NW, 6 SE, 7 SW (diagonal)
export const DF = [0, 0, 1, -1, 1, -1, 1, -1];
export const DR = [1, -1, 0, 0, 1, 1, -1, -1];

export const RAY = new Int8Array(64 * 8 * 8);   // [(sq*8+dir)*8 + k] = square at distance k+1
export const RAYLEN = new Int8Array(64 * 8);
export const KING = new Int8Array(64 * 8), KINGN = new Int8Array(64);
export const ORTH = new Int8Array(64 * 4), ORTHN = new Int8Array(64);
export const DIAG = new Int8Array(64 * 4), DIAGN = new Int8Array(64);
export const GRIF = new Int8Array(64 * 8), GRIFN = new Int8Array(64);
export const SOLD = new Int8Array(2 * 64 * 3), SOLDN = new Int8Array(128); // [(side*64+sq)*3 + i]
// SOLDIER_HITS[by*8 + d]: a soldier of side `by`, adjacent to the target in direction d, attacks it.
export const SOLDIER_HITS = new Uint8Array(16);

(function buildTables() {
  for (let sq = 0; sq < 64; sq++) {
    const f = sq & 7, r = sq >> 3;
    for (let d = 0; d < 8; d++) {
      let k = 0, nf = f + DF[d], nr = r + DR[d];
      while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
        RAY[(sq * 8 + d) * 8 + k] = nr * 8 + nf;
        k++; nf += DF[d]; nr += DR[d];
      }
      RAYLEN[sq * 8 + d] = k;
      if (k > 0) {
        const t = RAY[(sq * 8 + d) * 8];
        KING[sq * 8 + KINGN[sq]++] = t;
        if (d < 4) ORTH[sq * 4 + ORTHN[sq]++] = t;
        else DIAG[sq * 4 + DIAGN[sq]++] = t;
      }
      const gf = f + 2 * DF[d], gr = r + 2 * DR[d];
      if (gf >= 0 && gf < 8 && gr >= 0 && gr < 8) GRIF[sq * 8 + GRIFN[sq]++] = gr * 8 + gf;
    }
    for (let side = 0; side < 2; side++) {
      const nr = r + (side === DAWN ? 1 : -1);
      if (nr < 0 || nr > 7) continue;
      for (const df of [0, -1, 1]) {
        const nf = f + df;
        if (nf < 0 || nf > 7) continue;
        const idx = side * 64 + sq;
        SOLD[idx * 3 + SOLDN[idx]++] = nr * 8 + nf;
      }
    }
  }
  // Dawn soldiers attack upward, so they sit below the target: S, SE, SW. Dusk: N, NE, NW.
  SOLDIER_HITS[0 * 8 + 1] = SOLDIER_HITS[0 * 8 + 6] = SOLDIER_HITS[0 * 8 + 7] = 1;
  SOLDIER_HITS[1 * 8 + 0] = SOLDIER_HITS[1 * 8 + 4] = SOLDIER_HITS[1 * 8 + 5] = 1;
})();

// Zobrist keys (deterministic PRNG). Two 32-bit halves.
export const ZLO = new Int32Array(16 * 64), ZHI = new Int32Array(16 * 64);
export let ZSIDE_LO = 0, ZSIDE_HI = 0;
(function buildZobrist() {
  let s = 0x9E3779B9 | 0;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s | 0; };
  for (let i = 0; i < 16 * 64; i++) { ZLO[i] = rnd(); ZHI[i] = rnd(); }
  ZSIDE_LO = rnd(); ZSIDE_HI = rnd();
})();

export const PROMO_ORDER = [DRAGON, WIZARD, ARCHER, GRIFFIN, GOLEM];
export const MAXSTACK = 1024;

export const mFrom = (m) => m & 63;
export const mTo = (m) => (m >> 6) & 63;
export const mKind = (m) => (m >> 12) & 7;
export const mPromo = (m) => (m >> 15) & 7;
export const encode = (from, to, kind, promo) => from | (to << 6) | (kind << 12) | ((promo || 0) << 15);

export class Pos {
  constructor() {
    this.board = new Int8Array(64);
    this.side = DAWN;
    this.msq = new Int8Array(2);
    this.lost = new Int8Array(16);   // indexed by piece code: captured pieces still off the board
    this.count = new Int8Array(16);  // pieces on board, indexed by piece code
    this.quiet = 0;
    this.ply = 0;
    this.hlo = 0; this.hhi = 0;
    this.sp = 0;
    this.uCap = new Int8Array(MAXSTACK);
    this.uFlag = new Int8Array(MAXSTACK);
    this.uQuiet = new Int16Array(MAXSTACK);
    this.uHlo = new Int32Array(MAXSTACK);
    this.uHhi = new Int32Array(MAXSTACK);
  }

  // Recompute hash, monarch squares and counts from the board.
  refresh() {
    let lo = 0, hi = 0;
    this.count.fill(0);
    for (let sq = 0; sq < 64; sq++) {
      const p = this.board[sq];
      if (!p) continue;
      lo ^= ZLO[p * 64 + sq]; hi ^= ZHI[p * 64 + sq];
      this.count[p]++;
      if ((p & 7) === MONARCH) this.msq[p >> 3] = sq;
    }
    if (this.side === DUSK) { lo ^= ZSIDE_LO; hi ^= ZSIDE_HI; }
    this.hlo = lo; this.hhi = hi;
  }

  clone() {
    const p = new Pos();
    p.board.set(this.board); p.side = this.side; p.msq.set(this.msq);
    p.lost.set(this.lost); p.count.set(this.count);
    p.quiet = this.quiet; p.ply = this.ply; p.hlo = this.hlo; p.hhi = this.hhi;
    return p;
  }

  make(m) {
    const b = this.board, from = m & 63, to = (m >> 6) & 63, kind = (m >> 12) & 7;
    const us = this.side;
    const sp = this.sp++;
    this.uQuiet[sp] = this.quiet; this.uHlo[sp] = this.hlo; this.uHhi[sp] = this.hhi; this.uFlag[sp] = 0;
    let lo = this.hlo, hi = this.hhi, cap = 0;
    const p = b[from];
    if (kind === SWAP) {
      const q = b[to];
      b[from] = q; b[to] = p;
      lo ^= ZLO[p * 64 + from] ^ ZLO[p * 64 + to] ^ ZLO[q * 64 + to] ^ ZLO[q * 64 + from];
      hi ^= ZHI[p * 64 + from] ^ ZHI[p * 64 + to] ^ ZHI[q * 64 + to] ^ ZHI[q * 64 + from];
      if ((p & 7) === MONARCH) this.msq[us] = to;
      else if ((q & 7) === MONARCH) this.msq[us] = from;
      this.quiet++;
    } else if (kind === SHOOT || kind === BOLT) {
      cap = b[to]; b[to] = 0;
      lo ^= ZLO[cap * 64 + to]; hi ^= ZHI[cap * 64 + to];
      this.count[cap]--; this.lost[cap]++;
      this.quiet = 0;
    } else {
      cap = b[to];
      if (cap) { lo ^= ZLO[cap * 64 + to]; hi ^= ZHI[cap * 64 + to]; this.count[cap]--; this.lost[cap]++; }
      b[from] = 0; lo ^= ZLO[p * 64 + from]; hi ^= ZHI[p * 64 + from];
      let np = p;
      const promo = (m >> 15) & 7;
      if (promo) {
        np = promo | (us << 3);
        this.count[p]--; this.count[np]++;
        if (this.lost[np] > 0) { this.lost[np]--; this.uFlag[sp] = 1; }
      }
      b[to] = np; lo ^= ZLO[np * 64 + to]; hi ^= ZHI[np * 64 + to];
      const t = p & 7;
      if (t === MONARCH) this.msq[us] = to;
      this.quiet = (cap || t === SOLDIER) ? 0 : this.quiet + 1;
    }
    this.uCap[sp] = cap;
    this.side = us ^ 1;
    this.hlo = lo ^ ZSIDE_LO; this.hhi = hi ^ ZSIDE_HI;
    this.ply++;
  }

  unmake(m) {
    const b = this.board, from = m & 63, to = (m >> 6) & 63, kind = (m >> 12) & 7;
    const sp = --this.sp;
    this.side ^= 1;
    const us = this.side;
    this.ply--;
    const cap = this.uCap[sp];
    if (kind === SWAP) {
      const p = b[to], q = b[from];
      b[from] = p; b[to] = q;
      if ((p & 7) === MONARCH) this.msq[us] = from;
      else if ((q & 7) === MONARCH) this.msq[us] = to;
    } else if (kind === SHOOT || kind === BOLT) {
      b[to] = cap; this.count[cap]++; this.lost[cap]--;
    } else {
      const np = b[to];
      let p = np;
      const promo = (m >> 15) & 7;
      if (promo) {
        p = SOLDIER | (us << 3);
        this.count[np]--; this.count[p]++;
        if (this.uFlag[sp]) this.lost[np]++;
      }
      b[from] = p; b[to] = cap;
      if (cap) { this.count[cap]++; this.lost[cap]--; }
      if ((p & 7) === MONARCH) this.msq[us] = from;
    }
    this.quiet = this.uQuiet[sp]; this.hlo = this.uHlo[sp]; this.hhi = this.uHhi[sp];
  }

  // Pass the turn (null move, AI only).
  makeNull() {
    const sp = this.sp++;
    this.uQuiet[sp] = this.quiet; this.uHlo[sp] = this.hlo; this.uHhi[sp] = this.hhi;
    this.side ^= 1; this.hlo ^= ZSIDE_LO; this.hhi ^= ZSIDE_HI; this.ply++; this.quiet++;
  }
  unmakeNull() {
    const sp = --this.sp;
    this.side ^= 1; this.ply--;
    this.quiet = this.uQuiet[sp]; this.hlo = this.uHlo[sp]; this.hhi = this.uHhi[sp];
  }

  inCheck(side) {
    return attacked(this.board, this.msq[side], side ^ 1, this.count[DRAGON | ((side ^ 1) << 3)] > 0, false);
  }

  // After make(m): was the move legal for the side that just moved?
  lastMoveLegal() {
    const mover = this.side ^ 1;
    return !attacked(this.board, this.msq[mover], this.side, this.count[DRAGON | (this.side << 3)] > 0, false);
  }

  // `side` has nothing left but its monarch
  lone(side) {
    const o = side << 3;
    return !(this.count[o | DRAGON] || this.count[o | WIZARD] || this.count[o | ARCHER] ||
      this.count[o | GRIFFIN] || this.count[o | GOLEM] || this.count[o | SOLDIER]);
  }

  bare() {
    // only the two monarchs left
    for (let c = 2; c < 8; c++) if (this.count[c] || this.count[c | 8]) return false;
    return true;
  }
}

// Could side `by` capture on `sq`? (check test when golemTarget = false)
// golemTarget = the piece standing on sq is a golem (immune to dragons, shots and bolts).
export function attacked(b, sq, by, dragons, golemTarget) {
  const base = sq * 8;
  for (let d = 0; d < 8; d++) {
    const len = RAYLEN[base + d];
    if (len === 0) continue;
    const ro = (base + d) * 8;
    let k = 0, p = 0;
    for (; k < len; k++) { p = b[RAY[ro + k]]; if (p) break; }
    if (k === len) continue;
    if ((p >> 3) === by) {
      const t = p & 7;
      if (k === 0) {
        if (t === MONARCH) return true;
        if (d < 4) { if (t === ARCHER || t === GOLEM) return true; }
        else if (t === WIZARD) return true;
        if (t === SOLDIER && SOLDIER_HITS[by * 8 + d]) return true;
        if (t === DRAGON && !golemTarget && k < RULES.dragonRange) return true;
      } else if (!golemTarget) {
        if (t === DRAGON && k < RULES.dragonRange) return true;
        if (d < 4 ? t === ARCHER : t === WIZARD) return true;
      }
    }
    if (dragons && !golemTarget) {
      const dc = DRAGON | (by << 3);
      const lim = len < RULES.dragonRange ? len : RULES.dragonRange;
      for (k++; k < lim; k++) if (b[RAY[ro + k]] === dc) return true;
    }
  }
  const gc = GRIFFIN | (by << 3);
  const go = sq * 8, gn = GRIFN[sq];
  for (let i = 0; i < gn; i++) if (b[GRIF[go + i]] === gc) return true;
  return false;
}

// Pseudo-legal move generation into out[start..]. Returns the new end index.
// capsOnly: only captures, shots, bolts and promotions.
export function genMoves(pos, out, start, capsOnly) {
  const b = pos.board, us = pos.side, them = us ^ 1;
  let n = start;
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq];
    if (!p || (p >> 3) !== us) continue;
    n = genPiece(pos, sq, p & 7, out, n, capsOnly, them);
  }
  return n;
}

export function genPiece(pos, sq, t, out, n, capsOnly, them) {
  const b = pos.board, us = them ^ 1;
  switch (t) {
    case MONARCH: {
      const o = sq * 8, c = KINGN[sq];
      for (let i = 0; i < c; i++) {
        const to = KING[o + i], q = b[to];
        if (!q) { if (!capsOnly) out[n++] = sq | (to << 6); }
        else if ((q >> 3) === them) out[n++] = sq | (to << 6) | (CAPTURE << 12);
      }
      break;
    }
    case DRAGON: {
      const range = RULES.dragonRange;
      for (let d = 0; d < 8; d++) {
        let len = RAYLEN[sq * 8 + d];
        if (len > range) len = range;
        const ro = (sq * 8 + d) * 8;
        for (let k = 0; k < len; k++) {
          const to = RAY[ro + k], q = b[to];
          if (!q) { if (!capsOnly) out[n++] = sq | (to << 6); }
          else if ((q >> 3) === them && (q & 7) !== GOLEM) out[n++] = sq | (to << 6) | (CAPTURE << 12);
        }
      }
      break;
    }
    case WIZARD:
    case ARCHER: {
      const isW = t === WIZARD;
      const tab = isW ? DIAG : ORTH, tn = isW ? DIAGN[sq] : ORTHN[sq];
      for (let i = 0; i < tn; i++) {
        const to = tab[sq * 4 + i], q = b[to];
        if (!q) { if (!capsOnly) out[n++] = sq | (to << 6); }
        else if ((q >> 3) === them) out[n++] = sq | (to << 6) | (CAPTURE << 12);
      }
      const d0 = isW ? 4 : 0, kind = isW ? BOLT : SHOOT;
      for (let d = d0; d < d0 + 4; d++) {
        const len = RAYLEN[sq * 8 + d], ro = (sq * 8 + d) * 8;
        for (let k = 0; k < len; k++) {
          const to = RAY[ro + k], q = b[to];
          if (!q) continue;
          if (k >= 1 && (q >> 3) === them && (q & 7) !== GOLEM) out[n++] = sq | (to << 6) | (kind << 12);
          break;
        }
      }
      if (isW && !capsOnly) {
        for (let to = 0; to < 64; to++) {
          const q = b[to];
          if (q && to !== sq && (q >> 3) === us) out[n++] = sq | (to << 6) | (SWAP << 12);
        }
      }
      break;
    }
    case GRIFFIN: {
      const o = sq * 8, c = GRIFN[sq];
      for (let i = 0; i < c; i++) {
        const to = GRIF[o + i], q = b[to];
        if (!q) { if (!capsOnly) out[n++] = sq | (to << 6); }
        else if ((q >> 3) === them) out[n++] = sq | (to << 6) | (CAPTURE << 12);
      }
      break;
    }
    case GOLEM: {
      const o = sq * 4, c = ORTHN[sq];
      for (let i = 0; i < c; i++) {
        const to = ORTH[o + i], q = b[to];
        if (!q) { if (!capsOnly) out[n++] = sq | (to << 6); }
        else if ((q >> 3) === them) out[n++] = sq | (to << 6) | (CAPTURE << 12);
      }
      break;
    }
    case SOLDIER: {
      const idx = us * 64 + sq, c = SOLDN[idx];
      const farRank = us === DAWN ? 7 : 0;
      for (let i = 0; i < c; i++) {
        const to = SOLD[idx * 3 + i], q = b[to];
        let kind;
        if (!q) kind = STEP;
        else if ((q >> 3) === them) kind = CAPTURE;
        else continue;
        if ((to >> 3) === farRank) {
          let any = false;
          for (let j = 0; j < 5; j++) {
            const pt = PROMO_ORDER[j];
            if (pos.lost[pt | (us << 3)] > 0) { out[n++] = sq | (to << 6) | (kind << 12) | (pt << 15); any = true; }
          }
          if (!any) out[n++] = sq | (to << 6) | (kind << 12) | (GRIFFIN << 15);
        } else if (kind === CAPTURE || !capsOnly) {
          out[n++] = sq | (to << 6) | (kind << 12);
        }
      }
      break;
    }
  }
  return n;
}

// Squares the piece on sq controls (could capture an enemy on), "control" semantics:
// empty squares, enemy pieces it could take (golems only by non-immune means), own pieces it defends.
// Calls mark(square) for each. Ignores whose turn it is and pins.
export function controlFrom(b, sq, mark) {
  const p = b[sq];
  if (!p) return;
  const t = p & 7, side = p >> 3, them = side ^ 1;
  const enemyGolem = GOLEM | (them << 3);
  switch (t) {
    case MONARCH: for (let i = 0; i < KINGN[sq]; i++) mark(KING[sq * 8 + i]); break;
    case GRIFFIN: for (let i = 0; i < GRIFN[sq]; i++) mark(GRIF[sq * 8 + i]); break;
    case GOLEM: for (let i = 0; i < ORTHN[sq]; i++) mark(ORTH[sq * 4 + i]); break;
    case SOLDIER: { const idx = side * 64 + sq; for (let i = 0; i < SOLDN[idx]; i++) mark(SOLD[idx * 3 + i]); break; }
    case DRAGON: {
      for (let d = 0; d < 8; d++) {
        let len = RAYLEN[sq * 8 + d]; if (len > RULES.dragonRange) len = RULES.dragonRange;
        const ro = (sq * 8 + d) * 8;
        for (let k = 0; k < len; k++) { const to = RAY[ro + k]; if (b[to] !== enemyGolem) mark(to); }
      }
      break;
    }
    case WIZARD:
    case ARCHER: {
      const d0 = t === WIZARD ? 4 : 0;
      for (let d = d0; d < d0 + 4; d++) {
        const len = RAYLEN[sq * 8 + d], ro = (sq * 8 + d) * 8;
        for (let k = 0; k < len; k++) {
          const to = RAY[ro + k], q = b[to];
          if (!q) { mark(to); continue; }
          if (k === 0 || q !== enemyGolem) mark(to);
          break;
        }
      }
      break;
    }
  }
}

export function hasLegalMove(pos, buf) {
  const n = genMoves(pos, buf, 0, false);
  for (let i = 0; i < n; i++) {
    const m = buf[i];
    pos.make(m);
    const ok = pos.lastMoveLegal();
    pos.unmake(m);
    if (ok) return true;
  }
  return false;
}

export function legalList(pos) {
  const buf = new Int32Array(512);
  const n = genMoves(pos, buf, 0, false);
  const res = [];
  for (let i = 0; i < n; i++) {
    const m = buf[i];
    pos.make(m);
    if (pos.lastMoveLegal()) res.push(m);
    pos.unmake(m);
  }
  return res;
}
