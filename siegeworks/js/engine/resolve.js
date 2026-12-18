// Resolves one phase (day or night) once both sides have locked orders.
// Produces an ordered event list; each event says who may see it.
import {
  SECTOR_COUNT, SECTOR_NAMES, TOWER_NAMES, TERRAIN, ENGINES, WORKSHOP, WORKS, BUILDINGS, WEATHER, EVENTS,
  towerLeftOf, towerRightOf, ringDist,
} from './data.js';
import { makeRng } from './rng.js';
import {
  clamp, uid, newEngine, defTotals, syncDefTotals, applyPosture, rollWeather, attFighting,
} from './state.js';
import { viewFor, tunnelStage, tunnelNeed, dailyFood, dailySupplies, postureStrength } from './views.js';
import { validateOrders, ACTIONS } from './actions.js';

const W_ = (s) => SECTOR_NAMES[s] + ' wall';
// 'a trebuchet', 'wet hides', 'naphtha': a project's name as it reads in a sentence
const MASS = new Set(['naphtha']);
const thing = (name) => {
  const n = name.toLowerCase();
  if (MASS.has(n) || /s$/.test(n)) return n;
  return (/^[aeiou]/.test(n) ? 'an ' : 'a ') + n;
};
const andList = (xs) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
const plural = (label) => /^The (hoardings|townhouses)/.test(label);
const r1 = (x) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- submitting
export function submitOrders(state, role, payload) {
  if (state.status !== 'planning') return { ok: false, errors: ['Not taking orders now.'] };
  payload = payload || {};
  if (role === 'def') {
    if (payload.posture) applyPosture(state, payload.posture);
    if (['full', 'half', 'quarter'].includes(payload.rations)) state.def.rations = payload.rations;
  }
  const v = viewFor(state, role);
  const { ok, errors } = validateOrders(v, role, payload.orders || []);
  state.orders[role] = ok;
  return { ok: true, accepted: ok, errors };
}

export function unlockOrders(state, role) {
  if (state.status !== 'planning') return false;
  state.orders[role] = null;
  return true;
}

export function bothLocked(state) {
  return !!(state.orders.att && state.orders.def);
}

// ---------------------------------------------------------------- helpers
function moraleMult(m) {
  return 0.75 + clamp(m, 0, 100) / 200;
}

function addMorale(state, side, n) {
  const o = state[side];
  o.morale = clamp(o.morale + n, 0, 100);
  if (side === 'def' && o.commander === 'stalwart' && !o.flags.starving) o.morale = Math.max(15, o.morale);
}

function killAtt(state, n, pool = 'men') {
  const a = state.att;
  n = Math.round(n);
  if (n <= 0) return 0;
  if (pool === 'men') {
    const tot = a.men + a.mercs;
    if (tot <= 0) return 0;
    n = Math.min(n, tot);
    const fromMercs = Math.round((n * a.mercs) / tot);
    a.mercs -= fromMercs;
    a.men -= n - fromMercs;
  } else {
    n = Math.min(n, a[pool]);
    a[pool] -= n;
  }
  a.carcasses += n / 6;
  return n;
}

// kill n defenders from a {s,a,m} group, weighting militia first then soldiers
function killGroup(g, n, order = ['m', 's', 'a']) {
  n = Math.round(n);
  let killed = 0;
  const total = g.s + g.a + g.m;
  if (total <= 0 || n <= 0) return 0;
  n = Math.min(n, total);
  // proportional with rounding
  const share = {};
  for (const k of ['s', 'a', 'm']) share[k] = Math.floor((n * g[k]) / total);
  let rest = n - share.s - share.a - share.m;
  for (const k of order) {
    while (rest > 0 && g[k] - share[k] > 0) {
      share[k]++;
      rest--;
    }
  }
  for (const k of ['s', 'a', 'm']) {
    g[k] -= share[k];
    killed += share[k];
  }
  return killed;
}

function towerSupport(state, s) {
  let v = 0;
  for (const t of [towerLeftOf(s), towerRightOf(s)]) {
    const tw = state.towers[t];
    if (tw.hp > 0) v += (tw.great ? 5 : 3) * (tw.hp / tw.max);
  }
  return v;
}

function hasBuilding(state, type) {
  return Object.values(state.buildings).some((b) => b.type === type && !b.destroyed);
}

function ignite(state, f, ev, intensity = 2) {
  const existing = state.fires.find((x) => x.kind === f.kind && x.ref === f.ref);
  if (existing) {
    existing.intensity = Math.min(5, existing.intensity + 1);
    return existing;
  }
  const fire = { id: uid(state, 'f'), intensity, ...f };
  state.fires.push(fire);
  ev({ k: 'fire', sector: f.sector, fire: fire.kind, ref: f.ref, text: `${f.label} ${plural(f.label) ? 'catch' : 'catches'} fire.` });
  return fire;
}

function removeEngine(state, id, ev, how) {
  const a = state.att;
  const i = a.engines.findIndex((e) => e.id === id);
  if (i < 0) return;
  const e = a.engines[i];
  a.engines.splice(i, 1);
  state.fires = state.fires.filter((f) => !(f.kind === 'engine' && f.ref === id));
  ev({ k: 'destroyed', engine: id, type: e.type, sector: e.sector, text: `The ${ENGINES[e.type].name.toLowerCase()} facing the ${W_(e.sector)} is ${how}.` });
}

function defArchersEff(state, s, ctx) {
  const d = state.def;
  const p = d.posture[s];
  const W = WEATHER[state.weather];
  let a = p.a * (1 - d.sick) * W.archers * (ctx.night ? 0.55 : 1) * (1 - (ctx.supp[s] || 0));
  if (d.arrows <= 0) a *= 0.35;
  return a;
}

function volleyPower(state, s, ctx) {
  return defArchersEff(state, s, ctx) + towerSupport(state, s) * 0.5;
}

function useArrows(state, s) {
  const p = state.def.posture[s];
  state.def.arrows = Math.max(0, state.def.arrows - Math.ceil(p.a / 6));
}

function triggerTraps(state, s, ev) {
  const sec = state.sectors[s];
  if (!sec.traps) return 0;
  const n = sec.traps;
  sec.traps = 0;
  ev({ k: 'trap', sector: s, text: `Attackers run into hidden traps in front of the ${W_(s)}.` });
  return n;
}

function useMantlet(state, ctx) {
  if (ctx.mantletsUsed < state.att.mantlets) {
    ctx.mantletsUsed++;
    return true;
  }
  return false;
}

function captureSector(state, s, survivors, ev) {
  const sec = state.sectors[s];
  const d = state.def;
  const a = state.att;
  sec.captured = true;
  sec.lodgement += survivors;
  // move survivors out of the field army into the lodgement
  const tot = a.men + a.mercs;
  const fromMercs = tot > 0 ? Math.round((survivors * a.mercs) / tot) : 0;
  a.mercs -= fromMercs;
  a.men -= survivors - fromMercs;
  // defenders on the wall: half fall back to the keep
  const p = d.posture[s];
  const back = { s: Math.floor(p.s / 2), a: Math.floor(p.a / 2), m: Math.floor(p.m / 2) };
  d.reserve.s += back.s;
  d.reserve.a += back.a;
  d.reserve.m += back.m;
  d.posture[s] = { s: 0, a: 0, m: 0 };
  sec.listen = false;
  sec.traps = 0;
  if (sec.postern) {
    sec.posternKnown = true;
    a.known.postern = true;
  }
  if (sec.wall.hoard) sec.wall.hoardHp = 0;
  const lost = [];
  const g = state.buildings.granary;
  if (g && g.sector === s && !g.destroyed) {
    g.destroyed = true;
    const taken = Math.round(d.food * 0.6);
    d.food -= taken;
    a.supplies += Math.round(taken * 0.5);
    a.known.granary = true;
    lost.push('granary');
    ev({ k: 'granary', sector: s, vis: 'both', text: `The granary was behind the ${W_(s)}, so the enemy takes it. ${taken} food is lost.` });
  }
  const w = state.buildings.well;
  if (w && w.sector === s && !w.destroyed) {
    w.destroyed = true;
    a.known.well = true;
    ev({ k: 'well', sector: s, vis: 'both', text: `The well was behind the ${W_(s)}, so the enemy takes it.${d.upgrades.cistern ? ' The cistern still gives the garrison water.' : ' Without clean water, sickness will spread faster.'}` });
  }
  for (const b of Object.values(state.buildings)) {
    if (b.sector === s && b.type !== 'granary' && b.type !== 'well' && !b.destroyed) b.destroyed = true;
  }
  sec.store.destroyed = true;
  state.fires = state.fires.filter((f) => !(f.sector === s && f.side === 'def'));
  addMorale(state, 'def', -10);
  addMorale(state, 'att', 8);
  syncDefTotals(d);
  ev({ k: 'capture', sector: s, text: `The ${W_(s)} has fallen. ${survivors} attackers now hold it.` });
}

// ---------------------------------------------------------------- resolve
export function resolvePhase(state) {
  const rng = makeRng(state);
  const events = [];
  const ev = (e) => {
    events.push({ vis: 'all', ...e });
  };
  const A = state.orders.att || [];
  const D = state.orders.def || [];
  const W = WEATHER[state.weather];
  const night = state.phase === 'night';
  const a = state.att;
  const d = state.def;
  const ctx = { night, supp: Array(SECTOR_COUNT).fill(0), oil: new Set(), mantletsUsed: 0, doused: new Set(), threats: [], vigil: false, quarantine: false, pickets: new Set(), reserveUsed: { s: 0, a: 0, m: 0 } };
  const byId = (list, id) => list.filter((o) => o.id === id);

  ev({ k: 'phase', day: state.day, phase: state.phase, weather: state.weather, text: `${night ? 'Night' : 'Day'} ${state.day}. ${W.name}.` });

  for (const o of byId(A, 'pickets')) ctx.pickets.add(o.sector);
  // reserve committed to other tasks is not available to react to assaults
  for (const o of D) {
    if (o.id === 'sally') ctx.reserveUsed.s += o.troops;
    if (o.id === 'retake') {
      ctx.reserveUsed.s += o.troops;
      ctx.reserveUsed.m += o.militia || 0;
    }
    if (o.id === 'countermine') ctx.reserveUsed.m += o.troops;
  }

  // ---------------------------------------------------------- 1. intrigue
  if (byId(D, 'vigil').length) {
    ctx.vigil = true;
    if (a.traitor && rng.chance(0.4)) {
      a.traitor = false;
      addMorale(state, 'def', 4);
      ev({ k: 'traitor_caught', vis: 'both', text: 'The watch catches a traitor signalling to the enemy camp.' });
    }
  }
  for (const o of byId(A, 'bribe')) {
    a.gold -= a.commander === 'schemer' ? 6 : 10;
    let p = 0.28 + (state.def.morale < 40 ? 0.2 : 0) + (a.commander === 'schemer' ? 0.15 : 0) - (ctx.vigil ? 0.25 : 0) - 0.04 * a.bribes;
    a.bribes++;
    if (rng.chance(clamp(p, 0.05, 0.9))) {
      a.traitor = true;
      ev({ k: 'bribe', vis: 'att', ok: true, text: 'A guard takes your gold. You have a traitor inside.' });
    } else {
      ev({ k: 'bribe', vis: 'att', ok: false, text: 'The bribe fails. The gold is spent and no one inside will turn traitor.' });
    }
  }
  for (const o of byId(A, 'traitor')) {
    if (!a.traitor) continue;
    if (o.deed === 'report') {
      for (let s = 0; s < SECTOR_COUNT; s++) a.scouted[s] = scoutRecord(state, s, true);
      a.flags.foodIntelDay = night ? state.day + 1 : state.day;
      revealSecret(state, rng, ev, 'Your traitor');
      ev({ k: 'traitor_report', vis: 'att', text: 'Your traitor reports how many defenders are on every wall and how much food is left.' });
    } else if (o.deed === 'poison') {
      if (d.upgrades.cistern) ev({ k: 'poison', vis: 'att', text: 'The castle\u2019s water is in a sealed cistern. Your traitor can\u2019t poison it.' });
      else {
        d.wellPoisoned = 4;
        d.sick = clamp(d.sick + 0.05, 0, 0.6);
        ev({ k: 'poison', vis: 'both', sector: state.buildings.well.sector, text: 'The well has been poisoned. The garrison will fall sick for several days.' });
      }
    } else if (o.deed === 'arson') {
      const g = state.buildings.granary;
      if (!g.destroyed) ignite(state, { kind: 'store', ref: 'store' + g.sector, sector: g.sector, side: 'def', label: 'A storehouse' }, ev, 3);
    }
    if (rng.chance(0.5)) {
      a.traitor = false;
      addMorale(state, 'def', 4);
      ev({ k: 'traitor_caught', vis: 'both', text: 'The traitor is caught in the act. The enemy no longer has anyone inside.' });
    }
  }
  for (const o of byId(A, 'herald')) {
    a.heraldDay = state.day;
    if (d.morale < 35) {
      addMorale(state, 'def', a.commander === 'butcher' ? -12 : -8);
      ev({ k: 'herald', ok: true, text: 'A herald offers terms below the walls. The garrison is shaken and loses morale.' });
    } else {
      addMorale(state, 'att', -3);
      addMorale(state, 'def', 2);
      ev({ k: 'herald', ok: false, text: 'A herald offers terms. The garrison jeers him away, and their morale rises while the attackers\u2019 falls.' });
    }
  }

  // ---------------------------------------------------------- 2. camp & keep business
  for (const o of byId(A, 'rally')) {
    a.gold -= 6;
    a.rallyDay = state.day;
    addMorale(state, 'att', 8);
    ev({ k: 'rally', side: 'att', vis: 'att', text: 'Your army cheers the promise of plunder. +8 morale.' });
  }
  for (const o of byId(A, 'hire')) {
    a.gold -= 12;
    a.mercs += 12;
    ev({ k: 'hire', text: 'Twelve mercenaries join the siege camp.' });
  }
  for (const o of byId(A, 'butcher')) {
    a.supplies -= 4;
    a.carcasses += 3;
    ev({ k: 'butcher', vis: 'att', text: 'Livestock is slaughtered for the engines. +3 carcasses.' });
  }
  for (const o of byId(D, 'rallyD')) {
    d.rallyDay = state.day;
    d.food = Math.max(0, d.food - 3);
    let n = 4 + (hasBuilding(state, 'chapel') ? 2 : 0) + (d.commander === 'stalwart' ? 3 : 0);
    addMorale(state, 'def', n);
    ev({ k: 'rally', side: 'def', text: `The garrison rallies. +${n} morale.` });
  }
  for (const o of byId(D, 'levy')) {
    d.levies++;
    d.reserve.m += 10;
    addMorale(state, 'def', -3);
    syncDefTotals(d);
    ev({ k: 'levy', vis: 'def', text: 'Ten townsfolk take up spears. +10 militia.' });
  }
  for (const o of byId(D, 'quarantine')) {
    ctx.quarantine = true;
    d.flags.quarantined = state.day;
    d.sick = clamp(d.sick - (d.upgrades.infirmary ? 0.12 : 0.06), 0, 1);
    ev({ k: 'quarantine', vis: 'def', text: 'The sick are kept apart and cared for. Sickness falls.' });
  }
  for (const o of byId(D, 'demolish')) {
    const b = state.buildings[o.building];
    if (!b || b.destroyed) continue;
    b.destroyed = true;
    d.timber += 4;
    d.stone += 3;
    state.fires = state.fires.filter((f) => f.ref !== o.building);
    ev({ k: 'demolish', sector: b.sector, building: o.building, text: `The ${BUILDINGS[b.type].name.toLowerCase()} behind the ${W_(b.sector)} is pulled down for stone and timber.` });
  }

  // ---------------------------------------------------------- 3. projects
  for (const o of byId(A, 'build')) {
    const w = WORKSHOP[o.item];
    for (const [k, n] of Object.entries(w.cost)) a[k] -= n;
    let t = w.time;
    if (a.commander === 'engineer' && w.kind === 'engine') t = Math.max(1, t - 1);
    a.workshop.push({ item: o.item, sector: o.sector, remaining: t });
    ev({ k: 'commission', vis: 'att', text: `The workshop starts work on ${thing(w.name)}.` });
  }
  for (const o of byId(D, 'works')) {
    const w = WORKS[o.item];
    for (const [k, n] of Object.entries(w.cost)) d[k] -= n;
    const t = Math.max(1, w.time - (d.commander === 'architect' ? 1 : 0));
    d.works.push({ item: o.item, sector: o.sector, tower: o.tower, remaining: t });
    ev({ k: 'works', vis: 'def', text: `The masons start work on ${thing(w.name)}.` });
  }
  for (const o of byId(A, 'move')) {
    const e = a.engines.find((x) => x.id === o.engine);
    if (!e || e.moving) continue;
    const from = e.sector;
    e.sector = o.sector;
    e.moving = ENGINES[e.type].moveTime;
    e.step = 0;
    ev({ k: 'move', engine: e.id, type: e.type, from, to: o.sector, text: `A ${ENGINES[e.type].name.toLowerCase()} is moved from the ${W_(from)} to face the ${W_(o.sector)}.` });
  }

  // ---------------------------------------------------------- 4. defender preparations
  for (const o of byId(D, 'oil')) {
    d.oil -= 1;
    ctx.oil.add(o.sector);
    ev({ k: 'oil_ready', sector: o.sector, vis: 'def', text: `Oil is heated above the ${W_(o.sector)}.` });
  }
  for (const o of byId(D, 'hoard')) {
    d.timber -= 2;
    const w = state.sectors[o.sector].wall;
    w.hoard = 1;
    w.hoardHp = 3;
    ev({ k: 'hoard', sector: o.sector, text: `New hoardings are built along the ${W_(o.sector)}.` });
  }
  for (const o of byId(D, 'listen')) {
    const max = d.upgrades.bowls ? 3 : 2;
    d.listenOrder = (d.listenOrder || []).filter((s) => state.sectors[s].listen && s !== o.sector);
    d.listenOrder.push(o.sector);
    state.sectors[o.sector].listen = true;
    while (d.listenOrder.length > max) state.sectors[d.listenOrder.shift()].listen = false;
    ev({ k: 'listen', vis: 'def', sector: o.sector, text: `A listening post is set up under the ${W_(o.sector)}.` });
  }
  for (const o of byId(D, 'traps')) {
    d.timber -= 1;
    state.sectors[o.sector].traps = Math.min(2, state.sectors[o.sector].traps + 1);
    ev({ k: 'traps_laid', vis: 'def', sector: o.sector, text: `Traps are laid in front of the ${W_(o.sector)}.` });
  }
  // ---------------------------------------------------------- 5. bombardment & counter-battery
  for (const o of byId(A, 'bombard')) {
    if (!W.bombard) continue;
    resolveBombard(state, o, ctx, rng, ev);
  }
  for (const o of byId(D, 'battery')) {
    const e = a.engines.find((x) => x.id === o.engine);
    const tw = state.towers[o.tower];
    if (!e || tw.hp <= 0) continue;
    const hit = rng.chance((night ? 0.3 : 0.5) * Math.max(0.4, W.acc));
    if (hit) e.hp -= 4;
    ev({ k: 'battery', tower: o.tower, engine: e.id, sector: e.sector, hit, text: hit ? `The mangonel on ${TOWER_NAMES[o.tower]} hits the enemy ${ENGINES[e.type].name.toLowerCase()}.` : `The mangonel on ${TOWER_NAMES[o.tower]} misses the enemy ${ENGINES[e.type].name.toLowerCase()}.` });
    if (e.hp <= 0) removeEngine(state, e.id, ev, 'smashed to kindling');
  }

  // ---------------------------------------------------------- 6. arrow storms
  for (const o of byId(A, 'volley')) {
    const s = o.sector;
    const n = o.troops * (1 - a.sick) * W.archers * (night ? 0.5 : 1) * (a.upgrades.pavises ? 1.5 : 1);
    const defA = state.def.posture[s].a * (1 - d.sick) * W.archers;
    const supp = Math.min(0.75, (0.7 * n) / (n + defA * 1.5 + 4));
    ctx.supp[s] = supp;
    const hoard = state.sectors[s].wall.hoard && state.sectors[s].wall.hoardHp > 0;
    const kills = killGroup(d.posture[s], n * 0.06 * (hoard ? 0.5 : 1) * rng.float(0.7, 1.3), ['a', 'm', 's']);
    const lost = killAtt(state, defA * 0.07 * (1 - supp) * (a.upgrades.pavises ? 0.6 : 1) * rng.float(0.7, 1.3), 'archers');
    useArrows(state, s);
    ev({ k: 'volley', sector: s, troops: o.troops, supp, text: `${o.troops} archers shoot at the ${W_(s)}. ${kills ? `${kills} defender${kills === 1 ? ' is' : 's are'} killed` : 'No defenders are killed'}${lost ? ` and ${lost} archer${lost === 1 ? ' is' : 's are'} hit in return` : ''}.`, textDef: `Enemy archers shoot at the ${W_(s)}. ${kills ? `${kills} of our men ${kills === 1 ? 'is' : 'are'} killed.` : 'No one is killed.'}` });
  }
  syncDefTotals(d);

  // ---------------------------------------------------------- 7. sallies
  for (const o of byId(D, 'sally')) resolveSally(state, o, ctx, rng, ev);

  // ---------------------------------------------------------- 8. siegeworks under fire
  for (const o of byId(A, 'fill')) {
    const s = o.sector;
    const sec = state.sectors[s];
    a.timber -= 2;
    let troops = o.troops;
    const trap = triggerTraps(state, s, ev);
    if (trap) troops -= killAtt(state, trap * rng.int(3, 5), 'sappers');
    const vp = volleyPower(state, s, ctx);
    const cover = useMantlet(state, ctx);
    const lost = killAtt(state, vp * 0.16 * (cover ? 0.35 : 1) * (night ? 0.4 : 1) * rng.float(0.7, 1.3), 'sappers');
    if (vp > 0.5) useArrows(state, s);
    const prog = Math.max(0, troops - lost) * 0.09 * (sec.moat.wet ? 0.7 : 1);
    sec.moat.depth = Math.max(0, sec.moat.depth - prog);
    if (sec.moat.depth < 0.25) sec.moat.depth = 0;
    ev({ k: 'fill', sector: s, depth: sec.moat.depth, losses: lost, text: `Sappers throw brushwood into the moat at the ${W_(s)}${lost ? `, losing ${lost} men` : ''}. ${sec.moat.depth <= 0.25 ? 'The moat there is now filled.' : `Its depth is now ${sec.moat.depth.toFixed(1)}.`}` });
  }
  for (const o of byId(A, 'push')) {
    const e = a.engines.find((x) => x.id === o.engine);
    if (!e || e.moving) continue;
    const s = e.sector;
    const sec = state.sectors[s];
    const t = TERRAIN[sec.terrain];
    const trap = triggerTraps(state, s, ev);
    if (trap) e.hp -= 3 * trap;
    const bog = rng.chance(Math.max(t.towerBog ? 0.35 : 0, W.bog));
    const vp = volleyPower(state, s, ctx);
    if (e.step >= 1) {
      e.hp -= vp * 0.06 * rng.float(0.7, 1.3);
      killAtt(state, vp * 0.05, 'men');
    }
    if (ctx.oil.has(s) && e.step >= 2) {
      e.hp -= a.upgrades.wethides ? 1.5 : 3;
      ignite(state, { kind: 'engine', ref: e.id, sector: s, side: 'att', label: 'The siege tower' }, ev, a.upgrades.wethides ? 1 : 2);
    }
    let moved = false;
    if (!bog && (e.step < 2 || sec.moat.depth <= 0.25)) {
      e.step = Math.min(3, e.step + 1);
      moved = true;
    }
    ev({ k: 'push', engine: e.id, sector: s, step: e.step, bogged: bog, text: bog ? `The siege tower facing the ${W_(s)} gets stuck in the mud and doesn\u2019t move.` : moved ? (e.step === 3 ? `The siege tower reaches the ${W_(s)} and drops its bridge. Men can now attack from it.` : `The siege tower moves forward ${['', 'into the field', 'to the edge of the moat'][e.step]}.`) : 'The siege tower can\u2019t go further until the moat is filled.' });
    if (e.hp <= 0) removeEngine(state, e.id, ev, 'wrecked');
  }
  for (const o of byId(A, 'ram')) {
    const e = a.engines.find((x) => x.id === o.engine);
    if (!e || e.moving) continue;
    const s = e.sector;
    const sec = state.sectors[s];
    const trap = triggerTraps(state, s, ev);
    if (trap) killAtt(state, trap * rng.int(3, 5));
    let dmg = ENGINES.ram.dmg * (a.upgrades.ironram ? 1.5 : 1) * rng.float(0.8, 1.2);
    if (ctx.oil.has(s)) {
      e.hp -= a.upgrades.wethides ? 1.5 : 3;
      killAtt(state, rng.int(3, 5));
      ignite(state, { kind: 'engine', ref: e.id, sector: s, side: 'att', label: 'The ram\u2019s roof' }, ev, a.upgrades.wethides ? 1 : 2);
      dmg *= 0.6;
      ev({ k: 'oil', sector: s, target: 'ram', text: `Boiling oil is poured on the ram and its crew.` });
    }
    killAtt(state, volleyPower(state, s, ctx) * 0.04);
    const res = damageGate(state, s, dmg);
    ev({ k: 'ram', engine: e.id, sector: s, dmg: r1(dmg), open: res, text: res ? 'The ram breaks the gate open!' : `The ram batters the gate. It has ${Math.ceil(sec.gateHp + sec.portcullis)} strength left.` });
    if (e.hp <= 0) removeEngine(state, e.id, ev, 'burned out');
  }
  // mangonels within bowshot wear down by day
  if (!night) {
    for (const e of a.engines) {
      if (e.type !== 'mangonel' || e.moving) continue;
      if (state.sectors[e.sector].captured) continue;
      const vp = defArchersEff(state, e.sector, ctx);
      if (vp > 3) e.hp -= vp * 0.025;
    }
    for (const e of a.engines.slice()) if (e.hp <= 0) removeEngine(state, e.id, ev, 'abandoned, its crew shot down');
  }

  // ---------------------------------------------------------- 9. underground
  resolveTunnels(state, A, D, ctx, rng, ev);

  // ---------------------------------------------------------- 10. assaults
  resolveAssaults(state, A, ctx, rng, ev);
  for (const o of byId(D, 'retake')) resolveRetake(state, o, ctx, rng, ev);
  for (const o of byId(A, 'storm')) resolveStorm(state, o, ctx, rng, ev);

  // ---------------------------------------------------------- 11. night movement & scouting
  for (const o of byId(D, 'rider')) {
    let p = ctx.pickets.has(o.sector) ? 0.75 : [...ctx.pickets].some((s) => ringDist(s, o.sector) === 1) ? 0.4 : 0.28;
    p = clamp(p + W.catch, 0.02, 0.95);
    if (rng.chance(p)) {
      addMorale(state, 'def', -4);
      const sec = revealSecret(state, rng, null);
      ev({ k: 'rider', ok: false, vis: 'both', sector: o.sector, textAtt: `Your pickets catch a rider leaving past the ${W_(o.sector)}. ${sec ? `He tells you where the ${sec} is.` : 'He tells you nothing new.'}`, textDef: `Your rider is caught by enemy pickets. Relief will not come any sooner.`, text: '' });
    } else {
      state.reliefShift = Math.min(2, state.reliefShift + 1);
      addMorale(state, 'def', 6);
      ev({ k: 'rider', ok: true, text: `A rider gets through to the king. Relief will now arrive on day ${state.reliefDay - state.reliefShift}, a day sooner.` });
    }
  }
  for (const o of byId(D, 'scouts')) {
    if (ctx.pickets.has(o.sector) && rng.chance(0.6)) {
      killGroup(d.reserve, 2, ['s', 'm', 'a']);
      syncDefTotals(d);
      ev({ k: 'scouts', ok: false, vis: 'both', textAtt: `Your pickets catch enemy scouts outside the ${W_(o.sector)}.`, textDef: `Your scouts outside the ${W_(o.sector)} are caught and don\u2019t come back.`, text: '' });
      continue;
    }
    const found = a.tunnels.filter((t) => t.sector === o.sector);
    for (const t of found) t.detected = true;
    const shop = a.workshop.map((q) => thing(WORKSHOP[q.item].name));
    ev({ k: 'scouts', ok: true, vis: 'def', text: `Your scouts return from outside the ${W_(o.sector)}. ${found.length ? 'They found an enemy tunnel being dug!' : 'They found no sign of tunnelling there.'} ${shop.length ? `The enemy workshop is building ${andList(shop)}.` : 'The enemy workshop is not building anything.'}` });
  }
  for (const o of byId(A, 'scout')) {
    if (state.weather === 'fog' && rng.chance(0.5)) {
      ev({ k: 'scout', vis: 'att', ok: false, text: `Your scouts get lost in the fog outside the ${W_(o.sector)} and learn nothing.` });
      continue;
    }
    a.scouted[o.sector] = scoutRecord(state, o.sector, night);
    let extra = '';
    if (night) {
      const sec = state.sectors[o.sector];
      if (sec.traps) {
        extra += ` They find and clear ${sec.traps === 1 ? 'a set' : 'two sets'} of traps.`;
        sec.traps = 0;
      }
      if (sec.listen) extra += ' They find a listening post under this wall, so a tunnel here would be heard.';
    }
    const sc = a.scouted[o.sector];
    ev({ k: 'scout', vis: 'att', ok: true, sector: o.sector, text: `Your scouts count ${sc.s} soldiers, ${sc.a} archers and ${sc.m} militia on the ${W_(o.sector)}.${extra}` });
  }
  for (const o of byId(A, 'forage')) {
    a.foraging = o.troops;
    ev({ k: 'forage', troops: o.troops, text: `${o.troops} men go out to forage. They return at dawn.` });
  }

  // ---------------------------------------------------------- 12. repairs, fire-fighting
  for (const o of byId(D, 'douse')) {
    const foul = d.wellPoisoned > 0 && !d.upgrades.cistern;
    for (const f of state.fires) {
      if (f.sector !== o.sector || f.side !== 'def') continue;
      f.intensity -= foul ? 1 : f.naphtha ? 1.5 : 3;
      ctx.doused.add(f.id);
    }
    ev({ k: 'douse', sector: o.sector, text: `Defenders fight the fires on the ${W_(o.sector)}.` });
  }
  for (const o of byId(D, 'repair')) {
    const sec = state.sectors[o.sector];
    if (sec.captured) continue;
    let amt = (night ? 3 : 1.5) * (d.commander === 'architect' ? 1.6 : 1);
    if (o.target === 'gate') {
      d.timber -= 2;
      sec.gateHp = Math.min(sec.gateMax, sec.gateHp + amt);
      if (sec.gateOpen && sec.gateHp >= 3) sec.gateOpen = false;
    } else {
      d.stone -= 2;
      if (o.target === 'wall') {
        sec.wall.hp = Math.min(sec.wall.max, sec.wall.hp + amt);
        if (sec.wall.breached && sec.wall.hp >= 3) sec.wall.breached = false;
      } else if (o.target === 'keep') {
        state.keep.hp = Math.min(state.keep.max, state.keep.hp + amt);
      } else {
        const t = state.towers[o.target === 'towerL' ? towerLeftOf(o.sector) : towerRightOf(o.sector)];
        t.hp = Math.min(t.max, t.hp + amt);
      }
    }
    ev({ k: 'repair', sector: o.sector, target: o.target, text: `Masons repair the ${o.target === 'wall' ? W_(o.sector) : o.target === 'gate' ? 'gate' : o.target === 'keep' ? 'keep' : TOWER_NAMES[o.target === 'towerL' ? towerLeftOf(o.sector) : towerRightOf(o.sector)]}.` });
  }

  for (const o of byId(D, 'clear')) {
    const m = state.sectors[o.sector].moat;
    m.depth = Math.min(m.start, m.depth + 0.45);
    ev({ k: 'clear', sector: o.sector, text: `Militia pull brushwood out of the moat at the ${W_(o.sector)}.` });
  }

  // lodgements are shot at from the neighbouring towers and walls
  for (const sec of state.sectors) {
    if (!sec.captured || sec.lodgement <= 0) continue;
    let fire = towerSupport(state, sec.id) * 0.25;
    for (const n of [(sec.id + 1) % SECTOR_COUNT, (sec.id + SECTOR_COUNT - 1) % SECTOR_COUNT]) if (!state.sectors[n].captured) fire += defArchersEff(state, n, ctx) * 0.06;
    const k = Math.min(sec.lodgement, Math.round(fire * rng.float(0.6, 1.4)));
    if (k > 0) {
      sec.lodgement -= k;
      a.carcasses += k / 6;
    }
  }
  // ---------------------------------------------------------- 13. fire, projects, movement
  burnFires(state, ctx, rng, ev);
  advanceProjects(state, ev);
  for (const e of a.engines) {
    if (e.moving > 0) {
      e.moving--;
      if (e.moving === 0) ev({ k: 'arrive', engine: e.id, type: e.type, sector: e.sector, text: `A ${ENGINES[e.type].name.toLowerCase()} is now in place facing the ${W_(e.sector)}.` });
    }
  }

  syncDefTotals(d);
  checkVictory(state, ev);
  // ---------------------------------------------------------- 14. advance the clock
  state.orders = { att: null, def: null };
  state.turn = (state.turn || 0) + 1;
  if (!state.winner) {
    if (night) {
      dawn(state, rng, ev);
      state.phase = 'day';
      state._dawn = true;
      checkVictory(state, ev);
      state._dawn = false;
    } else {
      state.phase = 'night';
    }
  }
  if (state.winner) state.status = 'over';
  state.lastEvents = events;
  state.history.push({ day: state.day, phase: state.phase, n: events.length });
  return events;
}

// ---------------------------------------------------------------- bombardment
function resolveBombard(state, o, ctx, rng, ev) {
  const a = state.att, d = state.def;
  const s = o.sector;
  const sec = state.sectors[s];
  const W = WEATHER[state.weather];
  const shooters = a.engines.filter((e) => !e.moving && e.sector === s && (e.type === 'trebuchet' || (e.type === 'mangonel' && TERRAIN[sec.terrain].mangonel)));
  if (o.ammo === 'fire') a.pitch -= shooters.length;
  if (o.ammo === 'carcass') {
    a.carcasses -= shooters.length;
    a.sick = clamp(a.sick + 0.012 * shooters.length * (a.upgrades.limepits ? 0.5 : 1), 0, 0.6);
  }
  const shots = [];
  let total = 0;
  let notes = [];
  for (const e of shooters) {
    const base = ENGINES[e.type];
    const cw = e.type === 'trebuchet' && a.upgrades.counterweight;
    let acc = (base.acc + (cw ? 0.1 : 0)) * (ctx.night ? 0.55 : 1) * W.acc;
    const hit = rng.chance(acc);
    shots.push({ id: e.id, type: e.type, hit });
    if (!hit) continue;
    const dmg = (base.dmg + (cw ? 1 : 0)) * rng.float(0.8, 1.2);
    if (o.ammo === 'stone') {
      if (o.target === 'wall' && !sec.captured) {
        sec.wall.hp = Math.max(0, sec.wall.hp - dmg);
        if (sec.wall.hoard === 1) sec.wall.hoardHp = Math.max(0, sec.wall.hoardHp - 0.3);
        total += dmg;
      } else if (o.target === 'towerL' || o.target === 'towerR') {
        const t = state.towers[o.target === 'towerL' ? towerLeftOf(s) : towerRightOf(s)];
        t.hp = Math.max(0, t.hp - dmg * 0.8);
        total += dmg * 0.8;
      } else if (o.target === 'gate') {
        damageGate(state, s, dmg * 0.5);
        total += dmg * 0.5;
      } else if (o.target === 'hoard') {
        sec.wall.hoardHp = Math.max(0, sec.wall.hoardHp - (sec.wall.hoard === 2 ? 0.8 : 1.4));
        total += 1;
      } else if (o.target === 'keep') {
        state.keep.hp = Math.max(0, state.keep.hp - dmg * 0.6);
        total += dmg * 0.6;
      }
    } else if (o.ammo === 'fire') {
      const hot = a.upgrades.naphtha ? 1 : 0;
      if (o.target === 'hoard' && sec.wall.hoard === 1 && sec.wall.hoardHp > 0) {
        ignite(state, { kind: 'hoard', ref: 'hoard' + s, sector: s, side: 'def', label: `The hoardings on the ${W_(s)}`, naphtha: !!hot }, ev, 2 + hot);
      } else if (o.target === 'gate' && !sec.gateOpen) {
        ignite(state, { kind: 'gate', ref: 'gate' + s, sector: s, side: 'def', label: 'The gate', naphtha: !!hot }, ev, 2 + hot);
      } else if (o.target === 'bailey' && !sec.captured) {
        const opts = [];
        if (!sec.store.destroyed) opts.push({ kind: 'store', ref: 'store' + s, label: `The storehouse behind the ${W_(s)}` });
        const b = Object.entries(state.buildings).find(([k, x]) => x.sector === s && x.type !== 'granary' && x.type !== 'well' && !x.destroyed);
        if (b) opts.push({ kind: 'town', ref: b[0], label: `The ${BUILDINGS[b[1].type].name.toLowerCase()} behind the ${W_(s)}` });
        if (opts.length && rng.chance(0.8)) {
          const pick = rng.pick(opts);
          ignite(state, { ...pick, sector: s, side: 'def', naphtha: !!hot }, ev, 2 + hot);
        }
      }
    } else if (o.ammo === 'carcass') {
      const well = state.buildings.well;
      d.sick = clamp(d.sick + 0.035, 0, 0.6);
      addMorale(state, 'def', -2);
      if (well.sector === s && !well.destroyed && !d.upgrades.cistern && rng.chance(0.5)) {
        d.wellPoisoned = Math.max(d.wellPoisoned, 3);
        notes.push('poisoned');
      }
    } else if (o.ammo === 'scatter') {
      const hoard = sec.wall.hoard && sec.wall.hoardHp > 0;
      if (o.target === 'wall') total += killGroup(d.posture[s], (2 + rng.int(0, 2)) * (hoard ? 0.5 : 1), ['m', 'a', 's']);
      else total += killGroup(d.reserve, rng.int(1, 2), ['m', 's', 'a']);
      addMorale(state, 'def', -1);
    }
  }
  syncDefTotals(d);
  let result = null;
  if (o.target === 'wall' && o.ammo === 'stone' && sec.wall.hp <= 0 && !sec.wall.breached) {
    sec.wall.breached = true;
    result = 'breach';
  }
  if ((o.target === 'towerL' || o.target === 'towerR') && o.ammo === 'stone') {
    const ti = o.target === 'towerL' ? towerLeftOf(s) : towerRightOf(s);
    if (state.towers[ti].hp <= 0 && !state.towers[ti].fallen) {
      state.towers[ti].fallen = true;
      result = 'tower';
    }
  }
  if (o.target === 'gate' && sec.gateOpen) result = 'gate';
  const hits = shots.filter((x) => x.hit).length;
  const ammoName = { stone: 'stones', fire: 'fire pots', carcass: 'carcasses', scatter: 'rubble' }[o.ammo];
  const tgtName = { wall: W_(s), towerL: TOWER_NAMES[towerLeftOf(s)], towerR: TOWER_NAMES[towerRightOf(s)], gate: 'the gate', hoard: `the ${sec.wall.hoard === 2 ? 'machicolations' : 'hoardings'} on the ${W_(s)}`, bailey: `the courtyard behind the ${W_(s)}`, keep: 'the keep' }[o.target];
  let text = `${shooters.length === 1 ? 'An engine throws' : `${shooters.length} engines throw`} ${ammoName} at ${o.target === 'wall' || o.target.startsWith('tower') ? 'the ' : ''}${tgtName}. ${shooters.length === 1 ? (hits ? 'It hits.' : 'It misses.') : hits === 0 ? (shooters.length === 2 ? 'Both miss.' : 'They all miss.') : hits === shooters.length ? (shooters.length === 2 ? 'Both hit.' : 'They all hit.') : `${hits} of ${shooters.length} hit.`}`;
  if (o.ammo === 'scatter' && total) text += ` ${total} defenders are killed.`;
  if (result === 'breach') text += ` The ${W_(s)} is breached!`;
  if (result === 'tower') text += ' The tower collapses, and its archers no longer help defend the walls beside it.';
  ev({ k: 'bombard', sector: s, shots, ammo: o.ammo, target: o.target, dmg: r1(total), result, text });
  if (notes.includes('poisoned')) ev({ k: 'poison', vis: 'def', text: 'A carcass lands in the well and poisons it. The garrison will fall sick for several days.' });
}

function damageGate(state, s, dmg) {
  const sec = state.sectors[s];
  if (sec.gateOpen) return true;
  sec.gateHp -= dmg;
  if (sec.gateHp < 0) {
    const over = -sec.gateHp;
    sec.gateHp = 0;
    if (sec.portcullis > 0) sec.portcullis = Math.max(0, sec.portcullis - over);
  }
  if (sec.gateHp <= 0 && sec.portcullis <= 0) {
    sec.gateOpen = true;
    state.fires = state.fires.filter((f) => f.ref !== 'gate' + s);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- sallies
function resolveSally(state, o, ctx, rng, ev) {
  const a = state.att, d = state.def;
  const W = WEATHER[state.weather];
  const exitSec = o.exit === 'gate' ? state.sectors.find((s) => s.gate) : state.sectors.find((s) => s.postern);
  if (!exitSec || exitSec.captured) return;
  const n = Math.min(o.troops, d.reserve.s);
  if (n <= 0) return;
  let ts = exitSec.id;
  let guard = 8;
  let label = 'the supply camp';
  let target = null;
  if (o.target.startsWith('e:')) {
    target = a.engines.find((e) => e.id === o.target.slice(2));
    if (!target) return;
    ts = target.sector;
    guard += ENGINES[target.type].crew;
    label = `the ${ENGINES[target.type].name.toLowerCase()} facing the ${W_(ts)}`;
  } else if (o.target.startsWith('t:')) {
    target = a.tunnels.find((t) => t.id === o.target.slice(2));
    if (!target) return;
    ts = target.sector;
    guard += Math.round(target.sappers * 0.6);
    label = `the entrance of the tunnel toward the ${W_(ts)}`;
  } else if (o.target === 'foragers') {
    if (!a.foraging) return;
    guard = a.foraging * 0.8;
    label = 'the foraging party';
  } else {
    guard += 6;
  }
  if (ctx.pickets.has(ts)) guard += 15;
  else if ([...ctx.pickets].some((p) => ringDist(p, ts) === 1)) guard += 5;
  if (!ctx.night) guard += 10;
  guard *= moraleMult(a.morale);
  const dist = ringDist(exitSec.id, ts);
  let D = n * 1.6 * moraleMult(d.morale) * (ctx.night ? 1.5 : 0.85) * W.sally * (d.commander === 'firebrand' ? 1.3 : 1) * (1 - 0.12 * dist) * (1 - d.sick);
  const r = (D / Math.max(1, guard)) * rng.float(0.8, 1.2);
  const ok = r > 1;
  if (o.exit === 'postern' && !exitSec.posternKnown) {
    exitSec.posternKnown = true;
    a.known.postern = true;
  }
  let lostD, lostA;
  if (ok) {
    lostD = Math.round(n * rng.float(0.08, 0.18) * (d.commander === 'firebrand' ? 0.7 : 1));
    lostA = killAtt(state, rng.int(3, 7));
    if (o.target.startsWith('e:')) removeEngine(state, target.id, ev, 'burned by raiders from the castle');
    else if (o.target.startsWith('t:')) {
      killAtt(state, target.sappers * 0.5, 'sappers');
      a.tunnels = a.tunnels.filter((t) => t.id !== target.id);
    } else if (o.target === 'foragers') {
      const k = Math.round(a.foraging * rng.float(0.3, 0.5));
      killAtt(state, k);
      a.foraging = Math.max(0, a.foraging - k);
    } else {
      const burnt = Math.min(a.supplies, rng.int(6, 10));
      a.supplies -= burnt;
      a.pitch = Math.max(0, a.pitch - 2);
    }
    addMorale(state, 'def', 4);
    addMorale(state, 'att', -4);
  } else {
    lostD = Math.round(n * rng.float(0.35, 0.55) * (d.commander === 'firebrand' ? 0.75 : 1));
    lostA = killAtt(state, rng.int(1, 4));
    addMorale(state, 'def', -3);
    addMorale(state, 'att', 2);
  }
  d.reserve.s = Math.max(0, d.reserve.s - lostD);
  syncDefTotals(d);
  ev({
    k: 'sally', exit: o.exit, exitSector: exitSec.id, sector: ts, target: o.target, ok, troops: n, lostD, lostA,
    text: ok
      ? `${n} riders charge out of the ${o.exit === 'gate' ? 'gate' : `postern in the ${W_(exitSec.id)}`} and attack ${label}. ${o.target === 'camp' ? 'Supplies and pitch are burned.' : 'They succeed and ride back.'} ${lostD} riders are lost.`
      : `${n} riders charge out of the ${o.exit === 'gate' ? 'gate' : `postern in the ${W_(exitSec.id)}`} toward ${label}, but the guards drive them back. ${lostD} riders are lost.`,
  });
}

// ---------------------------------------------------------------- tunnels
function resolveTunnels(state, A, D, ctx, rng, ev) {
  const a = state.att, d = state.def;
  const W = WEATHER[state.weather];
  for (const o of A.filter((x) => x.id === 'dig')) {
    let t = a.tunnels.find((x) => x.sector === o.sector);
    if (!t) {
      if (!o.troops) continue;
      t = { id: uid(state, 't'), sector: o.sector, progress: 0, sappers: 0, detected: false };
      a.tunnels.push(t);
      ev({ k: 'dig_start', vis: 'att', sector: o.sector, text: `Sappers start digging a tunnel toward the ${W_(o.sector)}.` });
    }
    t.sappers = o.troops;
  }
  for (const t of a.tunnels) {
    const sec = state.sectors[t.sector];
    if (sec.captured || !t.sappers) continue;
    const terr = TERRAIN[sec.terrain];
    const need = tunnelNeed(sec);
    let rate = t.sappers * 0.13 * terr.tunnel * (a.upgrades.galleries ? 1.4 : 1) * (a.commander === 'sapper' ? 1.5 : 1) * (1 - a.sick);
    t.progress = Math.min(need + 3, t.progress + rate);
    const floodP = ((terr.flood || 0) + W.flood) * (a.upgrades.galleries ? 0.3 : 1);
    if (t.progress > 1 && rng.chance(floodP)) {
      t.progress = Math.max(0, t.progress - 2);
      const lost = killAtt(state, Math.min(t.sappers, 2), 'sappers');
      t.sappers = Math.max(0, t.sappers - lost);
      ev({ k: 'tunnel_flood', vis: 'att', sector: t.sector, text: `Water floods the tunnel toward the ${W_(t.sector)}. ${lost} sappers drown and some of the digging is lost.` });
    }
  }
  // detection
  const posts = state.sectors.filter((s) => s.listen).map((s) => s.id);
  for (const t of a.tunnels) {
    if (t.detected || t.progress < 2) continue;
    let best = 0;
    for (const p of posts) {
      const dist = ringDist(p, t.sector);
      if (dist === 0) best = Math.max(best, 1);
      else if (dist === 1 && d.upgrades.bowls) best = Math.max(best, 0.6);
    }
    if (!best) continue;
    const chance = (0.18 + 0.05 * t.progress) * (ctx.night ? 1.25 : 1) * (a.commander === 'sapper' ? 0.7 : 1) * best;
    if (rng.chance(chance)) {
      t.detected = true;
      ev({ k: 'detect', vis: 'def', sector: t.sector, text: `The listening post under the ${W_(t.sector)} hears digging. The enemy is tunnelling toward that wall!` });
    }
  }
  // defender counter-measures
  for (const o of D) {
    const t = a.tunnels.find((x) => x.id === o.tunnel);
    if (!t || !t.detected) continue;
    if (o.id === 'countermine') {
      const Dm = o.troops * 0.9 * (1 - d.sick);
      const Am = t.sappers * 0.8 * (1 - a.sick) + 1;
      const r = (Dm / Am) * rng.float(0.8, 1.2);
      if (r > 1) {
        const lost = killAtt(state, t.sappers * 0.6, 'sappers');
        killGroup(d.reserve, o.troops * 0.15, ['m']);
        a.tunnels = a.tunnels.filter((x) => x !== t);
        ev({ k: 'countermine', ok: true, vis: 'both', sector: t.sector, textDef: `Your militia break into the enemy tunnel toward the ${W_(t.sector)} and destroy it. ${lost} sappers are killed.`, textAtt: `Defenders break into your tunnel toward the ${W_(t.sector)} and destroy it. ${lost} sappers are killed.`, text: '' });
      } else {
        const lost = killGroup(d.reserve, o.troops * 0.4, ['m']);
        killAtt(state, t.sappers * 0.2, 'sappers');
        t.sappers = Math.max(0, Math.round(t.sappers * 0.8));
        ev({ k: 'countermine', ok: false, vis: 'both', sector: t.sector, textDef: `Your militia attack the enemy tunnel toward the ${W_(t.sector)} but are driven off. ${lost} militia are lost.`, textAtt: `Defenders break into your tunnel toward the ${W_(t.sector)}. Your sappers drive them off, but the defender now knows where the tunnel is.`, text: '' });
      }
    } else if (o.id === 'smoke') {
      d.oil -= 1;
      const lost = killAtt(state, t.sappers * 0.4, 'sappers');
      t.sappers = Math.max(0, t.sappers - lost);
      t.progress = Math.max(0, t.progress - 2);
      ev({ k: 'smoke', vis: 'both', sector: t.sector, textDef: `Burning pitch is poured into the enemy tunnel toward the ${W_(t.sector)}. ${lost} sappers are killed and the digging is set back.`, textAtt: `Smoke fills your tunnel toward the ${W_(t.sector)}. ${lost} sappers are killed and the digging is set back. The defender knows where the tunnel is.`, text: '' });
    } else if (o.id === 'flood') {
      const lost = killAtt(state, t.sappers * 0.5, 'sappers');
      a.tunnels = a.tunnels.filter((x) => x !== t);
      ev({ k: 'flood', vis: 'both', sector: t.sector, textDef: `The moat is let into the enemy tunnel toward the ${W_(t.sector)}. The tunnel is destroyed.`, textAtt: `The moat floods your tunnel toward the ${W_(t.sector)}. ${lost} sappers drown and the tunnel is destroyed.`, text: '' });
    }
  }
  syncDefTotals(d);
  // firing the props
  for (const o of A.filter((x) => x.id === 'props')) {
    const t = a.tunnels.find((x) => x.id === o.tunnel);
    if (!t) continue;
    const sec = state.sectors[t.sector];
    if (tunnelStage(sec, t) === 'digging') continue;
    const dmg = a.upgrades.galleries ? 16 : 12;
    sec.wall.hp = Math.max(0, sec.wall.hp - dmg);
    const breached = sec.wall.hp <= 0;
    if (breached) sec.wall.breached = true;
    killGroup(d.posture[t.sector], d.posture[t.sector].s * 0.15 + d.posture[t.sector].m * 0.15, ['m', 's', 'a']);
    syncDefTotals(d);
    a.tunnels = a.tunnels.filter((x) => x !== t);
    ev({ k: 'collapse', sector: t.sector, breached, text: `The props in the tunnel are burned and the ground under the ${W_(t.sector)} gives way. ${breached ? 'The wall collapses into a breach!' : `The wall cracks but stands, with ${Math.ceil(sec.wall.hp)} strength left.`}` });
  }
}

// ---------------------------------------------------------------- assaults
function assaultDefense(state, s, method, ctx, reservePart) {
  const d = state.def;
  const sec = state.sectors[s];
  const p = d.posture[s];
  const W = WEATHER[state.weather];
  const arch = p.a * (1 - d.sick) * W.archers * (ctx.night ? 0.6 : 1) * (1 - (ctx.supp[s] || 0)) * (d.arrows > 0 ? 1 : 0.4);
  let base = (p.s * 1.5 + p.m * 0.75) * (1 - d.sick) + arch;
  base += reservePart * 0.8;
  const walled = method === 'ladders' || method === 'tower';
  if (walled) base += towerSupport(state, s);
  else base += towerSupport(state, s) * 0.4;
  let mult = moraleMult(d.morale);
  if (walled && sec.wall.hoard && sec.wall.hoardHp > 0) mult *= sec.wall.hoard === 2 ? 1.35 : 1.25;
  if (method === 'ladders') mult *= 0.8 + 0.4 * (sec.wall.hp / sec.wall.max);
  if (ctx.oil.has(s) && (walled || method === 'gate')) mult *= 1.4;
  if (sec.retrench && ['breach', 'gate', 'tunnel', 'postern'].includes(method)) mult *= 1.5;
  return Math.max(2, base * mult);
}

function assaultAttack(state, s, method, troops, ctx) {
  const a = state.att;
  const sec = state.sectors[s];
  const t = TERRAIN[sec.terrain];
  const W = WEATHER[state.weather];
  let m = { ladders: 0.6, tower: 1.05, breach: 1.0, gate: 0.95, tunnel: 1.15, postern: 1.2 }[method];
  let n = troops * (1 - a.sick);
  let laddersUsed = 0;
  if (method === 'ladders') {
    if (a.upgrades.grapnels) m += 0.14;
    m *= t.ladder;
    laddersUsed = Math.min(a.ladders, Math.ceil(n / 6));
    const climbers = Math.min(n, laddersUsed * 6);
    n = climbers + (n - climbers) * 0.2;
    if (sec.moat.depth > 0.25) m *= sec.moat.wet ? 0.6 : 1 - 0.08 * sec.moat.depth;
    m *= W.ladder;
  }
  if (method === 'tower') n = Math.min(n, 30) + Math.max(0, n - 30) * 0.25;
  if (method === 'tunnel') n = Math.min(n, 25);
  let mult = moraleMult(a.morale);
  if (a.commander === 'butcher') mult *= 1.15;
  if (ctx.night) mult *= 1.15;
  if (state.weather === 'fog') mult *= 1.1;
  if (state.weather === 'storm') mult *= 0.8;
  return { str: n * m * mult, laddersUsed };
}

function resolveAssaults(state, A, ctx, rng, ev) {
  const a = state.att, d = state.def;
  const assaults = A.filter((o) => o.id === 'assault');
  const feints = A.filter((o) => o.id === 'feint');
  // reinforcements first
  for (const o of assaults.filter((x) => state.sectors[x.sector].captured)) {
    const n = Math.min(o.troops, a.men + a.mercs);
    const sec = state.sectors[o.sector];
    const fromMercs = Math.round((n * a.mercs) / Math.max(1, a.men + a.mercs));
    a.mercs -= fromMercs;
    a.men -= n - fromMercs;
    sec.lodgement += n;
    ev({ k: 'reinforce', sector: o.sector, troops: n, text: `${n} more men join the foothold on the ${W_(o.sector)}.` });
  }
  const real = assaults.filter((x) => !state.sectors[x.sector].captured);
  // where does the keep reserve go?
  const threats = [
    ...real.map((o) => ({ s: o.sector, show: o.troops, real: true })),
    ...feints.map((o) => ({ s: o.sector, show: o.troops * 2.5, real: false })),
  ].sort((x, y) => y.show - x.show);
  const R = {
    s: Math.max(0, d.reserve.s - ctx.reserveUsed.s),
    a: Math.max(0, d.reserve.a - ctx.reserveUsed.a),
    m: Math.max(0, d.reserve.m - ctx.reserveUsed.m),
  };
  const rStr = (R.s * 1.5 + R.m * 0.75 + R.a * 0.7) * (1 - d.sick);
  const share = {};
  if (threats.length) {
    if (d.upgrades.horns && threats.length > 1) {
      share[threats[0].s] = 0.6;
      share[threats[1].s] = (share[threats[1].s] || 0) + 0.4;
    } else share[threats[0].s] = 1;
  }
  for (const o of feints) {
    const drew = (share[o.sector] || 0) > 0 && !real.some((x) => x.sector === o.sector);
    const lost = killAtt(state, o.troops * (drew ? 0.05 : 0.1));
    ev({ k: 'feint', sector: o.sector, drew, troops: o.troops, text: drew ? `A fake attack on the ${W_(o.sector)} draws the reserve away from the real fighting.` : `A fake attack on the ${W_(o.sector)} doesn\u2019t fool the garrison.` });
  }
  for (const o of real) {
    const s = o.sector;
    const sec = state.sectors[s];
    let troops = Math.min(o.troops, a.men + a.mercs);
    if (troops <= 0) continue;
    if (o.method === 'postern' && !(a.traitor && sec.postern)) continue;
    if (o.method === 'tunnel') {
      const t = a.tunnels.find((x) => x.sector === s && tunnelStage(sec, x) === 'bailey');
      if (!t) continue;
      t.detected = true;
    }
    const trap = ['ladders', 'tower', 'breach', 'gate'].includes(o.method) ? triggerTraps(state, s, ev) : 0;
    if (trap) troops -= killAtt(state, trap * rng.int(4, 7));
    const rPart = rStr * (share[s] || 0);
    const { str: Astr, laddersUsed } = assaultAttack(state, s, o.method, troops, ctx);
    const Dstr = assaultDefense(state, s, o.method, ctx, rPart);
    const r = Astr / Dstr;
    const roll = r * rng.float(0.85, 1.15);
    const need = o.method === 'ladders' || o.method === 'tower' ? 1.05 : 0.95;
    const ok = roll > need;
    if (globalThis.__DBG) globalThis.__DBG.push({ day: state.day, m: o.method, troops, A: Math.round(Astr), D: Math.round(Dstr), r: +r.toFixed(2), ok, res: !!share[s] });
    let attLoss = Math.round(troops * clamp(0.27 / (0.5 + r), 0.06, 0.45) * (ok ? 1 : 1.2));
    attLoss = killAtt(state, attLoss);
    const defFrac = clamp(0.16 * r + (ok ? 0.2 : 0), 0.04, 0.6);
    const pLoss = killGroup(d.posture[s], (d.posture[s].s + d.posture[s].a + d.posture[s].m) * defFrac, ['m', 's', 'a']);
    let rLoss = 0;
    if (share[s]) {
      const frac = defFrac * 0.7 * share[s];
      rLoss = killGroup(d.reserve, (R.s + R.a + R.m) * frac, ['m', 's', 'a']);
    }
    if (o.method === 'ladders' && laddersUsed) a.ladders = Math.max(0, a.ladders - Math.ceil(laddersUsed * (ok ? 0.15 : 0.35)));
    if (o.method === 'postern' && rng.chance(0.5)) {
      a.traitor = false;
      ev({ k: 'traitor_caught', vis: 'both', text: 'The traitor who opened the postern is caught in the fighting.' });
    }
    if (ctx.oil.has(s) && ['ladders', 'tower', 'gate'].includes(o.method)) ev({ k: 'oil', sector: s, target: 'assault', text: `Boiling oil is poured on the attackers at the ${W_(s)}.` });
    syncDefTotals(d);
    const how = { ladders: 'with ladders', tower: 'from the siege tower', breach: 'through the breach', gate: 'through the broken gate', tunnel: 'up through a tunnel', postern: 'through the postern' }[o.method];
    ev({
      k: 'assault', sector: s, method: o.method, troops, ok, attLoss, defLoss: pLoss + rLoss, reserve: !!share[s],
      text: `${troops} men attack the ${W_(s)} ${how}${share[s] ? ', and the reserve from the keep joins the defence' : ''}. ${ok ? 'They take the wall!' : 'They are driven back.'} ${attLoss} attackers and ${pLoss + rLoss} defenders are killed.`,
    });
    if (ok) {
      const survivors = Math.max(1, troops - attLoss);
      captureSector(state, s, survivors, ev);
    } else {
      addMorale(state, 'att', a.commander === 'butcher' ? -2.5 : -5);
      addMorale(state, 'def', 3);
    }
  }
}

function resolveRetake(state, o, ctx, rng, ev) {
  const a = state.att, d = state.def;
  const sec = state.sectors[o.sector];
  if (!sec.captured) return;
  const s = Math.min(o.troops, d.reserve.s);
  const m = Math.min(o.militia || 0, d.reserve.m);
  const D = (s * 1.6 + m * 0.8) * (1 - d.sick) * moraleMult(d.morale) * (ctx.night ? 1.1 : 1);
  const A = sec.lodgement * 1.2 * moraleMult(a.morale);
  const r = (D / Math.max(1, A)) * rng.float(0.85, 1.15);
  const ok = r > 1;
  const grp = { s, a: 0, m };
  const lostD = killGroup(grp, (s + m) * clamp(0.3 / (0.5 + r), 0.08, 0.5), ['m', 's']);
  d.reserve.s -= s - grp.s;
  d.reserve.m -= m - grp.m;
  if (ok) {
    const dead = Math.round(sec.lodgement * 0.6);
    a.men += sec.lodgement - dead;
    a.carcasses += dead / 6;
    sec.lodgement = 0;
    sec.captured = false;
    d.posture[o.sector] = { s: Math.floor(grp.s / 2), a: 0, m: Math.floor(grp.m / 2) };
    d.reserve.s -= d.posture[o.sector].s;
    d.reserve.m -= d.posture[o.sector].m;
    addMorale(state, 'def', 8);
    addMorale(state, 'att', -8);
  } else {
    sec.lodgement = Math.max(0, sec.lodgement - Math.round(sec.lodgement * 0.15));
    addMorale(state, 'def', -3);
  }
  syncDefTotals(d);
  ev({ k: 'retake', sector: o.sector, ok, text: ok ? `The garrison drives the enemy off the ${W_(o.sector)} and wins it back!` : `The garrison tries to retake the ${W_(o.sector)} and fails. ${lostD} defenders are lost.` });
}

function resolveStorm(state, o, ctx, rng, ev) {
  const a = state.att, d = state.def;
  const held = state.sectors.filter((s) => s.captured);
  if (!held.length) return;
  const n = Math.min(o.troops, a.men + a.mercs);
  const lodged = held.reduce((x, s) => x + s.lodgement, 0);
  const Astr = (n + lodged) * (1 - a.sick) * moraleMult(a.morale) * (a.commander === 'butcher' ? 1.15 : 1);
  const R = d.reserve;
  // everyone still on an intact wall falls back to help hold the keep
  let walls = 0;
  for (let i = 0; i < SECTOR_COUNT; i++) if (!state.sectors[i].captured) walls += postureStrength(d.posture[i], d.sick);
  const Dstr = (70 * (state.keep.hp / state.keep.max) + (R.s * 1.5 + R.m * 0.75 + R.a * 0.9) * 1.7 * (1 - d.sick) + walls * 0.5 + 4) * moraleMult(d.morale);
  const r = (Astr / Dstr) * rng.float(0.85, 1.15);
  if (globalThis.__DBG) globalThis.__DBG.push({ day: state.day, m: 'keep', kh: state.keep.hp, troops: n + lodged, A: Math.round(Astr), D: Math.round(Dstr), r: +r.toFixed(2), ok: r > 1.1, res: true });
  const ok = r > 1.1;
  if (ok) {
    state.winner = 'att';
    state.winReason = 'The keep is stormed. The castle has fallen.';
    ev({ k: 'storm', ok: true, text: `${n + lodged} men storm the keep and take it. The castle has fallen.` });
  } else {
    const loss = killAtt(state, n * 0.35);
    for (const s of held) s.lodgement = Math.max(0, Math.round(s.lodgement * 0.8));
    state.keep.hp = Math.max(0, state.keep.hp - 3);
    const dl = killGroup(d.reserve, (R.s + R.a + R.m) * 0.15, ['m', 's', 'a']);
    syncDefTotals(d);
    addMorale(state, 'att', -6);
    addMorale(state, 'def', 5);
    ev({ k: 'storm', ok: false, text: `The attack on the keep fails. ${loss} attackers and ${dl} defenders are killed, and the keep is damaged.` });
  }
}

// ---------------------------------------------------------------- fire
function burnFires(state, ctx, rng, ev) {
  const W = WEATHER[state.weather];
  const d = state.def, a = state.att;
  for (const f of state.fires.slice()) {
    if (!ctx.doused.has(f.id)) f.intensity += 0.5;
    f.intensity += W.fire * (f.naphtha ? 0.5 : 1);
    if (f.side === 'att') f.intensity -= 1; // crews beat out their own fires
    f.intensity = Math.min(5, f.intensity);
    const sec = state.sectors[f.sector];
    let gone = false;
    if (f.intensity <= 0) {
      ev({ k: 'fire_out', sector: f.sector, fire: f.kind, ref: f.ref, text: `The fire is out: ${f.label.charAt(0).toLowerCase() + f.label.slice(1)}.` });
      gone = true;
    } else if (f.kind === 'hoard') {
      sec.wall.hoardHp -= f.intensity * 0.6;
      if (sec.wall.hoardHp <= 0) {
        sec.wall.hoard = 0;
        sec.wall.hoardHp = 0;
        ev({ k: 'burned', sector: f.sector, fire: 'hoard', ref: f.ref, text: `The hoardings on the ${W_(f.sector)} burn down.` });
        gone = true;
      }
    } else if (f.kind === 'gate') {
      if (damageGate(state, f.sector, f.intensity * 0.5)) {
        ev({ k: 'burned', sector: f.sector, fire: 'gate', ref: f.ref, text: 'The gate burns through. Attackers can now go in through it.' });
        gone = true;
      }
    } else if (f.kind === 'store') {
      const g = state.buildings.granary;
      if (g && g.sector === f.sector && !g.destroyed) {
        const lost = Math.min(d.food, Math.round(f.intensity * 3));
        d.food -= lost;
        if (lost) ev({ k: 'granary_burn', vis: 'def', sector: f.sector, text: `The granary is on fire! ${lost} food is lost.` });
      }
      sec.store.hp -= f.intensity;
      if (sec.store.hp <= 0) {
        sec.store.destroyed = true;
        if (g && g.sector === f.sector && !g.destroyed) {
          g.destroyed = true;
          d.food = Math.round(d.food * 0.5);
          addMorale(state, 'def', -8);
          ev({ k: 'granary_lost', vis: 'def', text: 'The granary burns down. Half of the remaining food is lost.' });
        }
        ev({ k: 'burned', sector: f.sector, fire: 'store', ref: f.ref, text: `The storehouse behind the ${W_(f.sector)} burns to the ground.` });
        gone = true;
      } else if (rng.chance(0.12 * f.intensity)) spreadTown(state, f.sector, ev);
    } else if (f.kind === 'town') {
      const b = state.buildings[f.ref];
      if (!b || b.destroyed) gone = true;
      else {
        b.hp -= f.intensity;
        if (b.hp <= 0) {
          b.destroyed = true;
          addMorale(state, 'def', b.type === 'houses' ? -4 : -3);
          ev({ k: 'burned', sector: f.sector, fire: 'town', ref: f.ref, text: `The ${BUILDINGS[b.type].name.toLowerCase()} behind the ${W_(f.sector)} ${b.type === 'houses' ? 'burn' : 'burns'} to the ground.` });
          gone = true;
        } else if (rng.chance(0.12 * f.intensity) && !sec.store.destroyed) {
          ignite(state, { kind: 'store', ref: 'store' + f.sector, sector: f.sector, side: 'def', label: `The storehouse behind the ${W_(f.sector)}` }, ev, 1);
        }
      }
    } else if (f.kind === 'engine') {
      const e = a.engines.find((x) => x.id === f.ref);
      if (!e) gone = true;
      else {
        e.hp -= f.intensity * (a.upgrades.wethides ? 0.5 : 1);
        if (e.hp <= 0) {
          removeEngine(state, e.id, ev, 'burned to ashes');
          gone = true;
        }
      }
    }
    if (gone) state.fires = state.fires.filter((x) => x !== f);
  }
}

function spreadTown(state, s, ev) {
  const b = Object.entries(state.buildings).find(([k, x]) => x.sector === s && x.type !== 'granary' && x.type !== 'well' && !x.destroyed);
  if (b) ignite(state, { kind: 'town', ref: b[0], sector: s, side: 'def', label: `The ${BUILDINGS[b[1].type].name.toLowerCase()} behind the ${W_(s)}` }, ev, 1);
}

// ---------------------------------------------------------------- projects
function advanceProjects(state, ev) {
  const a = state.att, d = state.def;
  const slots = a.upgrades.secondshop ? 2 : 1;
  const active = a.workshop.slice(0, slots);
  for (const q of active) q.remaining--;
  for (const q of active.filter((x) => x.remaining <= 0)) {
    a.workshop = a.workshop.filter((x) => x !== q);
    const w = WORKSHOP[q.item];
    if (q.item === 'ladders') a.ladders += 6;
    else if (q.item === 'mantlets') a.mantlets += 2;
    else if (q.item === 'pitch') a.pitch += 4;
    else if (w.kind === 'engine') {
      const e = newEngine(state, q.item, q.sector);
      a.engines.push(e);
      ev({ k: 'built', engine: e.id, type: q.item, sector: q.sector, text: `A new ${w.name.toLowerCase()} is ready, facing the ${W_(q.sector)}.` });
      continue;
    } else a.upgrades[q.item] = true;
    ev({ k: 'built', vis: 'att', item: q.item, text: `The workshop has finished ${thing(w.name)}.` });
  }
  for (const q of d.works.slice(0, 1)) {
    q.remaining--;
    if (q.remaining > 0) continue;
    d.works = d.works.filter((x) => x !== q);
    const w = WORKS[q.item];
    let pub = false;
    if (q.item === 'machicolations') {
      const wall = state.sectors[q.sector].wall;
      wall.hoard = 2;
      wall.hoardHp = 4;
      state.fires = state.fires.filter((f) => f.ref !== 'hoard' + q.sector);
      pub = true;
    } else if (q.item === 'retrench') state.sectors[q.sector].retrench = true;
    else if (q.item === 'portcullis') {
      const g = state.sectors.find((s) => s.gate);
      if (g) g.portcullis = 6;
      pub = true;
    } else if (q.item === 'greattower') {
      const t = state.towers[q.tower];
      t.great = true;
      t.max = 12;
      t.hp = Math.min(12, t.hp + 4);
      pub = true;
    } else d.upgrades[q.item] = true;
    ev({ k: 'works_done', vis: pub ? 'all' : 'def', item: q.item, sector: q.sector, tower: q.tower, text: `The masons have finished ${thing(w.name)}${q.sector != null ? ` on the ${W_(q.sector)}` : q.tower != null ? ` at ${TOWER_NAMES[q.tower]}` : ''}.` });
  }
}

// ---------------------------------------------------------------- dawn
function dawn(state, rng, ev) {
  const a = state.att, d = state.def;
  const W = WEATHER[state.weather];
  state.day++;
  // weather
  const actual = rng.chance(0.75) ? state.forecast : rollWeather(state, rng, state.weather);
  state.weather = actual;
  state.forecast = rollWeather(state, rng, actual);
  const W2 = WEATHER[state.weather];
  ev({ k: 'dawn', day: state.day, weather: state.weather, text: `Dawn, day ${state.day}. ${W2.name}.` });

  // attackers
  if (a.foraging) {
    const got = Math.round(a.foraging * 0.45 * W.forage * rng.float(0.8, 1.2));
    a.supplies += got;
    ev({ k: 'forage_back', vis: 'att', text: `The foragers return with ${got} supplies.` });
    a.foraging = 0;
  }
  if (state.day % 3 === 1) {
    a.supplies += 10;
    a.timber += 5;
    a.gold += 4;
    a.men += 6;
    ev({ k: 'convoy', text: 'A convoy reaches the siege camp: +10 supplies, +5 timber, +4 gold and 6 men-at-arms.' });
  }
  if (a.mercs > 0) {
    const pay = Math.ceil(a.mercs / 8);
    if (a.gold >= pay) a.gold -= pay;
    else {
      const left = Math.ceil(a.mercs / 2);
      a.mercs -= left;
      addMorale(state, 'att', -4);
      ev({ k: 'mercs_leave', text: `You can\u2019t pay your mercenaries, so ${left} of them leave.` });
    }
  }
  const need = dailySupplies(a);
  if (a.supplies >= need) a.supplies -= need;
  else {
    a.supplies = 0;
    addMorale(state, 'att', -8);
    const k = killAtt(state, (a.men + a.mercs) * 0.05);
    ev({ k: 'hunger', vis: 'att', text: `The siege camp has run out of supplies. Morale falls by 8 and ${k} men desert.` });
  }
  let addSick = (state.day > 4 ? 0.006 : 0) + (state.sectors.filter((s) => s.terrain === 'marsh').length / 6) * 0.006 + (state.weather === 'rain' ? 0.005 : 0);
  if (a.upgrades.limepits) addSick *= 0.5;
  a.sick = clamp(a.sick + addSick + a.sick * 0.15 * (a.upgrades.limepits ? 0.5 : 1) - a.sick * 0.12, 0, 0.5);
  if (a.sick > 0.02) killAtt(state, (a.men + a.mercs) * a.sick * 0.04);
  if (state.day > 5) addMorale(state, 'att', a.commander === 'butcher' ? -2.2 : -1.5);
  if (state.day > 4) addMorale(state, 'def', -1);

  // defenders
  const eat = dailyFood(state);
  if (d.food >= eat) {
    d.food -= eat;
    d.flags.starving = false;
  } else {
    d.food = 0;
    d.flags.starving = true;
    addMorale(state, 'def', -10);
    d.sick = clamp(d.sick + 0.03, 0, 0.6);
    killGroup(d.reserve, 3, ['m', 's', 'a']);
    ev({ k: 'starving', vis: 'def', text: 'The castle has run out of food. The garrison is starving: it loses 10 morale and men every day until there is food again.' });
  }
  if (d.rations === 'half') addMorale(state, 'def', -2);
  if (d.rations === 'quarter') {
    addMorale(state, 'def', -5);
    d.sick = clamp(d.sick + 0.01, 0, 0.6);
  }
  const well = state.buildings.well;
  if (well.destroyed && !d.upgrades.cistern) {
    d.sick = clamp(d.sick + 0.03, 0, 0.6);
    addMorale(state, 'def', -2);
  }
  if (d.wellPoisoned > 0) {
    if (!d.upgrades.cistern) d.sick = clamp(d.sick + 0.04, 0, 0.6);
    d.wellPoisoned--;
  }
  let spread = d.sick * 0.3 * (hasBuilding(state, 'barracks') ? 1 : 1.3) * (d.commander === 'quartermaster' ? 0.7 : 1);
  if (d.flags.quarantined === state.day - 1) spread *= 0.4;
  d.sick = clamp(d.sick + spread + (state.day > 6 ? 0.003 : 0) - d.sick * (d.upgrades.infirmary ? 0.25 : 0.12), 0, 0.6);
  if (d.sick > 0.02) {
    const tot = d.soldiers + d.archers + d.militia;
    let deaths = Math.round(tot * d.sick * 0.05);
    for (let i = 0; i < SECTOR_COUNT && deaths > 0; i++) deaths -= killGroup(d.posture[i], Math.min(deaths, 1), ['m', 's', 'a']);
    if (deaths > 0) killGroup(d.reserve, deaths);
  }
  d.arrows += (hasBuilding(state, 'smithy') ? 2 : 0) + (d.upgrades.fletchers ? 4 : 0);
  if (d.upgrades.kettles) d.oil += 1;
  const daysLeft = state.reliefDay - state.reliefShift - state.day;
  if (daysLeft <= 2 && daysLeft > 0) {
    addMorale(state, 'def', 3);
    addMorale(state, 'att', -2);
  }
  if (a.morale < 25) {
    const k = killAtt(state, (a.men + a.mercs) * 0.04);
    if (k) ev({ k: 'desert', text: `${k} men desert the siege camp.` });
  }
  if (d.morale < 25) {
    const k = killGroup(d.reserve, 3, ['m']);
    if (k) ev({ k: 'desert', vis: 'def', text: `${k} militia desert over the wall during the night.` });
  }
  syncDefTotals(d);
  // traitor's dawn report
  if (a.traitor) {
    const sec = revealSecret(state, rng, null);
    if (sec) ev({ k: 'intel', vis: 'att', text: `Your traitor sends word: the ${sec} is behind the ${W_(state.buildings[sec] ? state.buildings[sec].sector : state.sectors.find((s) => s.postern).id)}.` });
    else {
      const s = rng.int(0, SECTOR_COUNT - 1);
      a.scouted[s] = scoutRecord(state, s, false);
      ev({ k: 'intel', vis: 'att', text: `Your traitor tells you how many defenders are on the ${W_(s)}.` });
    }
  }
  // random event
  if (rng.chance(0.35)) {
    const pool = EVENTS;
    const total = pool.reduce((x, e) => x + e.w, 0);
    let r = rng.next() * total;
    let e = pool[0];
    for (const x of pool) {
      r -= x.w;
      if (r <= 0) {
        e = x;
        break;
      }
    }
    applyEvent(state, e, rng, ev);
  }
}

function applyEvent(state, e, rng, ev) {
  const a = state.att, d = state.def;
  let text = e.text;
  for (const side of ['att', 'def']) {
    const fx = e.fx[side];
    if (!fx) continue;
    const o = state[side];
    for (const [k, n] of Object.entries(fx)) {
      if (k === 'morale') addMorale(state, side, n);
      else if (k === 'sick') o.sick = clamp(o.sick + n, 0, 0.6);
      else if (k === 'men') killAtt(state, -n);
      else if (k === 'intel') {
        const t = a.tunnels.find((x) => !x.detected);
        if (t) {
          t.detected = true;
          text += ` He says sappers are digging under the ${W_(t.sector)}.`;
        } else {
          const shop = a.workshop.map((q) => thing(WORKSHOP[q.item].name));
          text += shop.length ? ` He says the workshop is building ${andList(shop)}.` : ' He knows nothing useful.';
        }
      } else o[k] = Math.max(0, (o[k] || 0) + n);
    }
  }
  syncDefTotals(d);
  ev({ k: 'event', id: e.id, vis: e.vis, text });
}

// ---------------------------------------------------------------- intel helpers
function scoutRecord(state, s, night) {
  const p = state.def.posture[s];
  return { turn: (state.turn || 0) + 1, s: p.s, a: p.a, m: p.m, strength: Math.round(postureStrength(p, state.def.sick)), traps: night ? state.sectors[s].traps : null, listen: night ? state.sectors[s].listen : null };
}

function revealSecret(state, rng, ev, who) {
  const a = state.att;
  const unknown = ['granary', 'well', 'postern'].filter((k) => !a.known[k]);
  if (!unknown.length) return null;
  const k = rng.pick(unknown);
  a.known[k] = true;
  if (ev) {
    const s = k === 'postern' ? state.sectors.find((x) => x.postern).id : state.buildings[k].sector;
    ev({ k: 'intel', vis: 'att', text: `${who} reveals that the ${k} is behind the ${W_(s)}.` });
  }
  return k;
}

// ---------------------------------------------------------------- victory
export function checkVictory(state, ev) {
  if (state.winner) return;
  const a = state.att, d = state.def;
  const lodged = state.sectors.reduce((x, s) => x + s.lodgement, 0);
  const defTot = d.soldiers + d.archers + d.militia;
  let w = null, why = null;
  if (d.morale <= 0) [w, why] = ['att', 'The garrison\u2019s morale has broken, and they open the gates.'];
  else if (defTot <= 6) [w, why] = ['att', 'Too few defenders are left to hold the castle. They surrender.'];
  else if (a.morale <= 0) [w, why] = ['def', 'The attacking army\u2019s morale has broken. The siege camp empties overnight.'];
  else if (a.men + a.mercs + lodged < 20) [w, why] = ['def', 'The attackers have too few men left to continue the siege.'];
  else if (state.phase === 'day' && state.day >= state.reliefDay - state.reliefShift && state._dawn) [w, why] = ['def', 'The relief army has arrived. The siege is over.'];
  if (w) {
    state.winner = w;
    state.winReason = why;
    ev({ k: 'victory', winner: w, text: why });
  }
}
