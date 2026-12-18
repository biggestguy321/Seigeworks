import {
  SECTOR_COUNT, MAPS, TERRAIN, BASE, DESIGN, DESIGN_POINTS, MUSTER, MUSTER_POINTS, ENGINES,
  COMMANDERS, DEFAULT_SETTINGS, WEATHER, CP,
} from './data.js';
import { makeRng, hashSeed } from './rng.js';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const round1 = (v) => Math.round(v * 10) / 10;
export const clone = (o) => JSON.parse(JSON.stringify(o));

export function createGame(settings = {}, seedStr) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const map = MAPS[s.map] || MAPS.greenmoor;
  if (!s.reliefDay) s.reliefDay = map.relief;
  const seed = hashSeed(seedStr || String(Date.now()) + Math.random());
  const state = {
    v: 1,
    seed,
    rng: seed,
    settings: s,
    mapId: s.map in MAPS ? s.map : 'greenmoor',
    status: 'setup',
    day: 1,
    phase: 'day',
    reliefDay: s.reliefDay,
    reliefShift: 0,
    weather: 'clear',
    forecast: 'clear',
    nextUid: 1,
    sectors: map.terrain.map((terrain, i) => ({
      id: i,
      terrain,
      wall: { hp: BASE.wall, max: BASE.wall, breached: false, hoard: 0, hoardHp: 0 },
      moat: { depth: TERRAIN[terrain].fillable ? BASE.moat : 0, start: BASE.moat, wet: TERRAIN[terrain].moatWet },
      gate: false,
      gateHp: 0, gateMax: 0, portcullis: 0, gateOpen: false,
      postern: false, posternKnown: false,
      retrench: false,
      traps: 0,
      listen: false,
      captured: false,
      lodgement: 0,
      store: { hp: 4, burning: false, destroyed: false },
      building: null,
    })),
    towers: Array.from({ length: SECTOR_COUNT }, () => ({ hp: BASE.tower, max: BASE.tower, great: false })),
    keep: { hp: BASE.keep, max: BASE.keep },
    buildings: {},
    fires: [],
    att: null,
    def: null,
    setupDone: { att: false, def: false },
    orders: { att: null, def: null },
    winner: null,
    winReason: null,
    history: [],
    lastEvents: [],
  };
  // town buildings are public, one per bailey
  const town = map.town;
  town.forEach((b, i) => {
    state.sectors[i].building = b;
    state.buildings[b + '_' + i] = { type: b, sector: i, hp: 5, max: 5, destroyed: false };
  });
  const rng = makeRng(state);
  state.weather = rollWeather(state, rng, 'clear');
  state.forecast = rollWeather(state, rng, state.weather);
  return state;
}

export function rollWeather(state, rng, prev) {
  const table = { ...MAPS[state.mapId].weather };
  if (prev && table[prev] != null) table[prev] *= 1.8; // weather persists
  const keys = Object.keys(table);
  let total = keys.reduce((a, k) => a + table[k], 0);
  let r = rng.next() * total;
  for (const k of keys) {
    r -= table[k];
    if (r <= 0) return k;
  }
  return 'clear';
}

export function uid(state, prefix) {
  return prefix + state.nextUid++;
}

// ----------------------------------------------------------------- setup
export function designCost(design) {
  let pts = 0;
  for (const [k, def] of Object.entries(DESIGN)) {
    const v = design[k];
    if (v == null) continue;
    const n = Array.isArray(v) ? v.length : v;
    pts += n * def.pts;
  }
  return pts;
}

export function musterCost(muster) {
  let pts = 0;
  for (const [k, def] of Object.entries(MUSTER)) pts += (muster[k] || 0) * def.pts;
  return pts;
}

export function validateSetup(state, role, c) {
  if (!c || typeof c !== 'object') return 'No setup received.';
  if (!COMMANDERS[role][c.commander]) return 'Choose a commander.';
  if (role === 'def') {
    const d = c.design || {};
    if (designCost(d) > DESIGN_POINTS) return 'Too many design points spent.';
    for (const [k, def] of Object.entries(DESIGN)) {
      const v = d[k];
      if (v == null) continue;
      if (def.per === 'castle') {
        if (!Number.isInteger(v) || v < 0 || v > def.max) return `Invalid amount for ${def.name}.`;
      } else {
        if (!Array.isArray(v)) return `Invalid list for ${def.name}.`;
        const counts = {};
        for (const x of v) {
          if (!Number.isInteger(x) || x < 0 || x >= SECTOR_COUNT) return `Invalid target for ${def.name}.`;
          counts[x] = (counts[x] || 0) + 1;
          if (counts[x] > def.max) return `${def.name}: too many on one ${def.per}.`;
          if (def.per === 'sector') {
            const t = TERRAIN[state.sectors[x].terrain];
            if (k === 'deepen' && !t.fillable) return 'That moat cannot be deepened.';
          }
        }
      }
    }
    for (const k of ['gate', 'postern', 'granary', 'well']) {
      if (!Number.isInteger(c[k]) || c[k] < 0 || c[k] >= SECTOR_COUNT) return `Place the ${k}.`;
    }
    const gt = TERRAIN[state.sectors[c.gate].terrain];
    if (!gt.ram) return 'The gate must face ground a cart can cross (not river or cliff).';
    if (c.postern === c.gate) return 'The postern must be in a different wall from the gate.';
    return null;
  }
  const m = c.muster || {};
  if (musterCost(m) > MUSTER_POINTS) return 'Too many muster points spent.';
  for (const [k, def] of Object.entries(MUSTER)) {
    const v = m[k] || 0;
    if (!Number.isInteger(v) || v < 0 || v > def.max) return `Invalid amount for ${def.name}.`;
  }
  const dep = c.deploy || {};
  for (const v of Object.values(dep)) {
    if (!Number.isInteger(v) || v < 0 || v >= SECTOR_COUNT) return 'Invalid engine position.';
  }
  return null;
}

// list of engines an attacker muster produces, keyed so the deploy map can point at them
export function musterEngines(muster) {
  const list = [{ key: 'mangonel_base', type: 'mangonel' }];
  for (const type of ['mangonel', 'trebuchet', 'siegetower', 'ram']) {
    for (let i = 0; i < (muster[type] || 0); i++) list.push({ key: `${type}_${i}`, type });
  }
  return list;
}

export function applySetup(state, role, c) {
  const rng = makeRng(state);
  if (role === 'def') {
    const d = c.design || {};
    const def = {
      commander: c.commander,
      soldiers: 0, archers: 0, militia: 0,
      posture: [],
      reserve: { s: 0, a: 0, m: 0 },
      food: BASE.def.food + 20 * (d.food || 0),
      rations: 'full',
      arrows: BASE.def.arrows + 12 * (d.arrows || 0),
      oil: BASE.def.oil + 3 * (d.oil || 0),
      stone: BASE.def.stone + 5 * (d.materials || 0),
      timber: BASE.def.timber + 5 * (d.materials || 0),
      morale: BASE.def.morale,
      sick: 0,
      wellPoisoned: 0,
      works: [],
      upgrades: {},
      levies: 0,
      messengers: 0,
      rallyDay: 0,
      knownTunnels: [],
      intel: [],
      flags: {},
    };
    const soldiers = BASE.def.soldiers + 8 * (d.soldiers || 0);
    const archers = BASE.def.archers + 8 * (d.archers || 0);
    const militia = BASE.def.militia + 12 * (d.militia || 0);
    def.posture = autoPosture(state, soldiers, archers, militia, c.gate);
    def.reserve = {
      s: soldiers - def.posture.reduce((a, p) => a + p.s, 0),
      a: archers - def.posture.reduce((a, p) => a + p.a, 0),
      m: militia - def.posture.reduce((a, p) => a + p.m, 0),
    };
    state.def = def;
    syncDefTotals(def);
    for (const x of d.thicken || []) {
      state.sectors[x].wall.max += BASE.wallStep;
      state.sectors[x].wall.hp = state.sectors[x].wall.max;
    }
    for (const x of d.deepen || []) {
      state.sectors[x].moat.depth += 1;
      state.sectors[x].moat.start += 1;
    }
    for (const x of d.hoardings || []) {
      state.sectors[x].wall.hoard = 1;
      state.sectors[x].wall.hoardHp = 3;
    }
    for (const x of d.retrench || []) state.sectors[x].retrench = true;
    for (const t of d.greattower || []) {
      state.towers[t].great = true;
      state.towers[t].max = state.towers[t].hp = BASE.greatTower;
    }
    const g = state.sectors[c.gate];
    g.gate = true;
    g.gateHp = g.gateMax = BASE.gate;
    state.sectors[c.postern].postern = true;
    state.buildings.granary = { type: 'granary', sector: c.granary, hp: 6, max: 6, destroyed: false };
    state.buildings.well = { type: 'well', sector: c.well, hp: 99, max: 99, destroyed: false };
    if (c.posture) applyPosture(state, c.posture);
  } else {
    const m = c.muster || {};
    const att = {
      commander: c.commander,
      men: BASE.att.men + 16 * (m.men || 0),
      archers: BASE.att.archers + 10 * (m.archers || 0),
      sappers: BASE.att.sappers + 8 * (m.sappers || 0),
      mercs: 0,
      gold: BASE.att.gold + 15 * (m.gold || 0),
      timber: BASE.att.timber + 15 * (m.timber || 0),
      supplies: BASE.att.supplies + 12 * (m.supplies || 0),
      pitch: BASE.att.pitch + 4 * (m.pitch || 0),
      carcasses: BASE.att.carcasses,
      ladders: BASE.att.ladders + 6 * (m.ladders || 0),
      mantlets: BASE.att.mantlets,
      morale: BASE.att.morale,
      sick: 0,
      engines: [],
      workshop: [],
      upgrades: {},
      tunnels: [],
      traitor: false,
      known: { granary: false, well: false, postern: false },
      scouted: {},
      intel: [],
      foraging: 0,
      rallyDay: 0,
      heraldDay: -9,
      bribes: 0,
      flags: {},
    };
    const dep = c.deploy || {};
    const fallback = firstAssailable(state);
    for (const e of musterEngines(m)) {
      const sector = Number.isInteger(dep[e.key]) ? dep[e.key] : fallback;
      att.engines.push(newEngine(state, e.type, sector));
    }
    state.att = att;
  }
  state.setupDone[role] = true;
  if (state.setupDone.att && state.setupDone.def) startGame(state, rng);
}

function firstAssailable(state) {
  const i = state.sectors.findIndex((s) => TERRAIN[s.terrain].tower);
  return i < 0 ? 0 : i;
}

export function newEngine(state, type, sector) {
  const e = ENGINES[type];
  const eng = { id: uid(state, 'e'), type, sector, hp: e.hp, max: e.hp, moving: 0, step: 0 };
  return eng;
}

function startGame(state, rng) {
  // Schemer starts knowing one secret
  if (state.att.commander === 'schemer') {
    const k = rng.pick(['granary', 'well', 'postern']);
    state.att.known[k] = true;
    state.att.intel.push({ day: 1, text: `Your agents already know where the ${k} is.` });
  }
  if (state.att.commander === 'engineer') state.att.upgrades.secondshop = true;
  state.status = 'planning';
  state.day = 1;
  state.phase = 'day';
}

// Spread troops across walls, weighting the gate and walls that can be attacked.
export function autoPosture(state, soldiers, archers, militia, gateSector) {
  const weights = state.sectors.map((s, i) => {
    const t = TERRAIN[s.terrain];
    let w = t.tower ? 1.0 : t.ladder > 0.5 ? 0.55 : 0.3;
    if (i === gateSector) w += 0.35;
    return w;
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  const keepFrac = 0.22;
  const share = (n) => {
    const avail = Math.floor(n * (1 - keepFrac));
    const out = weights.map((w) => Math.floor((avail * w) / sum));
    return out;
  };
  const S = share(soldiers), A = share(archers), M = share(militia);
  return weights.map((_, i) => ({ s: S[i], a: A[i], m: M[i] }));
}

export function defTotals(def) {
  const t = { s: def.reserve.s, a: def.reserve.a, m: def.reserve.m };
  for (const p of def.posture) {
    t.s += p.s;
    t.a += p.a;
    t.m += p.m;
  }
  return t;
}

export function syncDefTotals(def) {
  const t = defTotals(def);
  def.soldiers = t.s;
  def.archers = t.a;
  def.militia = t.m;
  return t;
}

// Apply a requested posture (array of {s,a,m}); clamps to what exists, rest goes to reserve.
export function applyPosture(state, posture) {
  const def = state.def;
  const tot = defTotals(def);
  const left = { ...tot };
  const out = [];
  for (let i = 0; i < SECTOR_COUNT; i++) {
    const want = (posture && posture[i]) || { s: 0, a: 0, m: 0 };
    const cap = state.sectors[i].captured;
    const p = { s: 0, a: 0, m: 0 };
    for (const k of ['s', 'a', 'm']) {
      const n = cap ? 0 : clamp(Math.floor(Number(want[k]) || 0), 0, left[k]);
      p[k] = n;
      left[k] -= n;
    }
    out.push(p);
  }
  def.posture = out;
  def.reserve = left;
  syncDefTotals(def);
}

export function attFighting(att) {
  return att.men + att.mercs;
}

export function attTotal(att) {
  return att.men + att.mercs + att.archers + att.sappers;
}

export function cpFor(state, role) {
  let cp = CP[role][state.phase];
  if (role === 'def' && state.def.commander === 'firebrand' && state.phase === 'night') cp += 1;
  return cp;
}

export { WEATHER };
