// Heuristic computer players. They use only their own view (no peeking), and
// the same order validation as a human phone. Used for balancing and solo play.
import { SECTOR_COUNT, TERRAIN, ENGINES, WORKSHOP, DESIGN, MUSTER, COMMANDERS, towerLeftOf, towerRightOf, ringDist } from './data.js';
import { ACTIONS, completeOrder, checkOrder, estAttack, estDefense, estKeep, pools, assaultMethods, bombardTargets } from './actions.js';
import { tunnelStage, tunnelNeed, dailyFood, dailySupplies } from './views.js';
import { musterEngines, designCost, musterCost, autoPosture } from './state.js';

function rngFrom(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const assailable = (sec) => TERRAIN[sec.terrain].tower;

// ================================================================ setup
export function botSetup(state, role, seed = 1, style = null) {
  const R = rngFrom(seed);
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  const secs = state.sectors;
  const open = secs.filter(assailable).map((s) => s.id);
  if (role === 'att') {
    const commander = pick(Object.keys(COMMANDERS.att));
    const templates = [
      { trebuchet: 1, men: 2, gold: 1, timber: 1, supplies: 2 },
      { siegetower: 1, men: 2, archers: 1, ladders: 1, supplies: 1, timber: 1 },
      { sappers: 2, trebuchet: 1, men: 1, supplies: 2, gold: 1 },
      { trebuchet: 1, mangonel: 1, men: 2, pitch: 2, supplies: 1, ladders: 1 },
    ];
    const muster = style != null ? templates[style % templates.length] : pick(templates);
    const focus = open.length ? pick(open) : 0;
    const deploy = {};
    for (const e of musterEngines(muster)) {
      if (e.type === 'ram') {
        const g = secs.find((s) => s.gate);
        deploy[e.key] = g ? g.id : focus;
      } else deploy[e.key] = focus;
    }
    return { commander, muster, deploy };
  }
  const commander = pick(Object.keys(COMMANDERS.def));
  const gate = pick(open.length ? open : [0]);
  const others = [...Array(SECTOR_COUNT).keys()].filter((i) => i !== gate);
  const postern = pick(others);
  const granary = pick(others);
  const well = pick(others.filter((x) => x !== granary));
  const shuffled = open.slice().sort(() => R() - 0.5);
  const design = {
    thicken: shuffled.slice(0, 2),
    hoardings: [gate, shuffled[0]].filter((x, i, a) => a.indexOf(x) === i),
    deepen: shuffled.slice(0, 2).filter((s) => TERRAIN[secs[s].terrain].fillable),
    soldiers: 1,
    food: 2,
    oil: 1,
    arrows: 1,
  };
  while (designCost(design) > 14) design.arrows ? (design.arrows = 0) : design.deepen.pop();
  return { commander, design, gate, postern, granary, well };
}

// ================================================================ planning
function adder(v, role) {
  const orders = [];
  const keys = new Set();
  return {
    orders,
    left: () => v.cp - orders.length,
    try(o) {
      if (orders.length >= v.cp) return false;
      const a = ACTIONS[o.id];
      if (!a || !a.phases.includes(v.phase)) return false;
      const full = completeOrder(v, role, o, { orders, index: -1 });
      const key = a.key ? a.key(full) : full.id;
      if (keys.has(key)) return false;
      const err = checkOrder(v, role, full, { orders, index: -1 });
      if (err) return false;
      keys.add(key);
      orders.push(full);
      return true;
    },
  };
}

export function botOrders(v, role, seed = 1) {
  return role === 'att' ? attPlan(v, rngFrom(seed)) : defPlan(v, rngFrom(seed));
}

// ---------------------------------------------------------------- attacker
function attPlan(v, R) {
  const me = v.me;
  const add = adder(v, 'att');
  const night = v.phase === 'night';
  const free = () => pools(v, 'att').men - add.orders.reduce((x, o) => x + (ACTIONS[o.id].uses ? ACTIONS[o.id].uses(v, o).men || 0 : 0), 0);

  // choose focus: where most of our engines are
  const counts = Array(SECTOR_COUNT).fill(0);
  for (const e of me.engines) counts[e.sector] += e.type === 'trebuchet' ? 3 : 1;
  let focus = counts.indexOf(Math.max(...counts));
  if (v.sectors[focus].captured) focus = v.sectors.findIndex((s) => !s.captured && assailable(s));
  if (focus < 0) focus = 0;

  // 1. storm the keep
  const held = v.sectors.filter((s) => s.captured);
  if (held.length) {
    const lodged = held.reduce((x, s) => x + s.lodgement, 0);
    const avail = free();
    if (estKeep(v, avail - 10 + lodged) > 1.1) add.try({ id: 'storm', troops: Math.max(0, avail - 10) });
    // keep the lodgement alive
    for (const s of held) if (s.lodgement < 20 && free() > 30) add.try({ id: 'assault', sector: s.id, method: 'reinforce', troops: 20 });
  }
  // 2. assaults through open ways
  const options = [];
  for (const s of v.sectors) {
    if (s.captured) continue;
    for (const m of assaultMethods(v, s.id)) {
      if (m.disabled || m.value === 'reinforce') continue;
      const troops = Math.max(5, Math.min(free() - 15, m.value === 'tunnel' ? 25 : m.value === 'tower' ? 40 : 70));
      if (troops < 15) continue;
      const r = estAttack(v, s.id, m.value, troops) / estDefense(v, s.id, m.value);
      options.push({ s: s.id, m: m.value, troops, r: r * (m.value === 'ladders' ? 0.85 : 1) });
    }
  }
  options.sort((x, y) => y.r - x.r);
  const best = options[0];
  let assaulting = null;
  const late = v.day >= v.reliefDay - 3;
  if (best && (best.r > 1.1 || (late && best.r > 0.85) || (best.m !== 'ladders' && best.r > 0.95))) {
    if (add.try({ id: 'assault', sector: best.s, method: best.m, troops: best.troops })) {
      assaulting = best.s;
      if (me.archers >= 10) add.try({ id: 'volley', sector: best.s, troops: Math.min(me.archers, 40) });
      if (free() >= 10 && add.left() > 1) {
        const other = v.sectors.find((s) => !s.captured && s.id !== best.s && ringDist(s.id, best.s) >= 2);
        if (other && R() < 0.6) add.try({ id: 'feint', sector: other.id, troops: Math.min(20, free()) });
      }
    }
  }
  // 4. siegeworks
  for (const e of me.engines) {
    if (e.type === 'siegetower' && !e.moving && e.step < 3) {
      const sec = v.sectors[e.sector];
      if (e.step === 2 && sec.moat.depth > 0.25) add.try({ id: 'fill', sector: e.sector, troops: Math.min(pools(v, 'att').sappers, 14) });
      add.try({ id: 'push', engine: e.id });
    }
    if (e.type === 'ram' && !e.moving) {
      const sec = v.sectors[e.sector];
      if (sec.gate && !sec.gateOpen) {
        if (sec.moat.depth > 0.25) add.try({ id: 'fill', sector: e.sector, troops: Math.min(pools(v, 'att').sappers, 14) });
        else add.try({ id: 'ram', engine: e.id });
      }
    }
  }
  // 3. bombard
  for (const s of v.sectors) {
    const tg = bombardTargets(v, s.id, 'stone');
    if (!tg.length) continue;
    const shooters = me.engines.filter((e) => !e.moving && e.sector === s.id && (e.type === 'trebuchet' || (e.type === 'mangonel' && TERRAIN[s.terrain].mangonel)));
    if (!shooters.length) continue;
    let o = null;
    if (assaulting === s.id) o = { ammo: 'scatter', target: 'wall' };
    else if (s.wall.hoard === 1 && s.wall.hoardHp > 0 && me.pitch >= shooters.length && R() < 0.7) o = { ammo: 'fire', target: 'hoard' };
    else if (v.sectors.some((x) => x.captured) && v.keep.hp > 4) o = { ammo: 'stone', target: 'keep' };
    else if (!s.wall.breached) o = { ammo: 'stone', target: 'wall' };
    else if (me.carcasses >= shooters.length && R() < 0.4) o = { ammo: 'carcass', target: 'bailey' };
    else if (me.pitch >= shooters.length && R() < 0.5) o = { ammo: 'fire', target: 'bailey' };
    else {
      const t = v.keep.hp > 0 && (v.sectors.some((x) => x.captured) || shooters.some((e) => e.type === 'trebuchet')) ? 'keep' : v.towers[towerLeftOf(s.id)].hp > 0 ? 'towerL' : v.towers[towerRightOf(s.id)].hp > 0 ? 'towerR' : 'keep';
      o = { ammo: 'stone', target: t };
    }
    if (night && !shooters.some((e) => e.type === 'trebuchet') && R() < 0.6) continue;
    add.try({ id: 'bombard', sector: s.id, ...o });
  }
  // 5. tunnels
  for (const t of me.tunnels) {
    const st = tunnelStage(v.sectors[t.sector], t);
    if (st !== 'digging' && !v.sectors[t.sector].wall.breached && (R() < 0.5 || st === 'bailey')) add.try({ id: 'props', tunnel: t.id });
  }
  if (!me.tunnels.length && pools(v, 'att').sappers >= 10 && v.day >= 2) {
    const cands = v.sectors.filter((s) => !s.captured && TERRAIN[s.terrain].tunnel > 0).map((s) => s.id);
    if (cands.length) {
      const near = cands.sort((x, y) => ringDist(x, focus) - ringDist(y, focus) + (R() - 0.5))[R() < 0.5 ? 0 : Math.min(1, cands.length - 1)];
      add.try({ id: 'dig', sector: near, troops: Math.min(pools(v, 'att').sappers, 12) });
    }
  }
  // 6. workshop
  const shopFree = me.workshop.length < (me.upgrades.secondshop ? 2 : 1);
  if (shopFree) {
    const hasTower = me.engines.some((e) => e.type === 'siegetower') || me.workshop.some((q) => q.item === 'siegetower');
    const hasTreb = me.engines.some((e) => e.type === 'trebuchet') || me.workshop.some((q) => q.item === 'trebuchet');
    const wants = [];
    if (me.ladders < 6) wants.push({ item: 'ladders' });
    if (!hasTreb) wants.push({ item: 'trebuchet', sector: focus });
    if (!hasTower && TERRAIN[v.sectors[focus].terrain].tower) wants.push({ item: 'siegetower', sector: focus });
    if (me.pitch < 3) wants.push({ item: 'pitch' });
    for (const u of ['counterweight', 'wethides', 'grapnels', 'pavises', 'limepits']) if (!me.upgrades[u]) wants.push({ item: u });
    if (me.mantlets < 2) wants.push({ item: 'mantlets' });
    for (const w of wants) if (add.try({ id: 'build', ...w })) break;
  }
  // fill moat in front of focus for ladder assaults
  if (v.sectors[focus].moat.depth > 0.25 && TERRAIN[v.sectors[focus].terrain].fillable && R() < 0.6) add.try({ id: 'fill', sector: focus, troops: Math.min(pools(v, 'att').sappers, 12) });
  // 7. camp
  if (me.supplies < dailySupplies(me) * 3 && !me.foraging) add.try({ id: 'forage', troops: Math.min(30, Math.max(10, free() - 20)) });
  if (me.morale < 50 && me.gold >= 6) add.try({ id: 'rally' });
  if (me.gold >= 30) add.try({ id: 'hire' });
  if (me.carcasses < 2 && me.supplies > 25 && R() < 0.3) add.try({ id: 'butcher' });
  if (night) {
    const g = v.sectors.find((s) => s.gate);
    add.try({ id: 'pickets', sector: g ? g.id : focus });
    add.try({ id: 'pickets', sector: Math.floor(R() * SECTOR_COUNT) });
    if (!me.traitor && me.gold >= 16 && me.bribes < 3) add.try({ id: 'bribe' });
    if (me.traitor) {
      if (v.known.well && R() < 0.5) add.try({ id: 'traitor', deed: 'poison' });
      else if (v.known.granary) add.try({ id: 'traitor', deed: 'arson' });
      else add.try({ id: 'traitor', deed: 'report' });
    }
    add.try({ id: 'scout', sector: focus });
  } else if (v.morale.def < 35) add.try({ id: 'herald' });
  return { orders: add.orders };
}

// ---------------------------------------------------------------- defender
function threatMap(v) {
  const th = v.sectors.map((s) => {
    const t = TERRAIN[s.terrain];
    if (s.captured) return 0;
    let x = t.tower ? 1 : t.ladder >= 0.5 ? 0.5 : 0.25;
    x += (1 - s.wall.hp / s.wall.max) * 5;
    if (s.wall.breached) x += 8;
    if (s.gate) x += s.gateOpen ? 8 : 1 + (1 - s.gateHp / Math.max(1, s.gateMax)) * 3;
    if (s.moat.depth <= 0.25 && t.fillable) x += 1.5;
    return x;
  });
  for (const e of v.engines) {
    if (e.type === 'trebuchet') th[e.sector] += 2;
    if (e.type === 'mangonel') th[e.sector] += 1;
    if (e.type === 'siegetower') th[e.sector] += 1 + e.step * 3;
    if (e.type === 'ram') th[e.sector] += 3;
  }
  for (const t of v.tunnelsKnown || []) th[t.sector] += t.stage === 'digging' ? 2 : 6;
  for (const s of v.sectors) if (s.captured) for (const n of [(s.id + 1) % 6, (s.id + 5) % 6]) th[n] += 3;
  return th;
}

function defPlan(v, R) {
  const me = v.me;
  const add = adder(v, 'def');
  const night = v.phase === 'night';
  const th = threatMap(v);
  // posture: 75% spread by threat, rest in reserve
  const tot = { s: me.soldiers, a: me.archers, m: me.militia };
  const sum = th.reduce((x, y) => x + y, 0) || 1;
  const base = v.sectors.map((s) => (s.captured ? 0 : TERRAIN[s.terrain].tower ? 1 : TERRAIN[s.terrain].ladder >= 0.5 ? 0.6 : 0.3));
  const bsum = base.reduce((x, y) => x + y, 0) || 1;
  const posture = th.map((t, i) => {
    const f = (t / sum) * 0.4 + (base[i] / bsum) * 0.38;
    return { s: Math.floor(tot.s * f), a: Math.floor(tot.a * f), m: Math.floor(tot.m * f) };
  });
  // rations
  const daysLeft = v.reliefDay - v.day + 1;
  const eatFull = ((tot.s + tot.a + tot.m) / 12 + 2) * (me.commander === 'quartermaster' ? 0.75 : 1);
  let rations = 'full';
  if (me.food < eatFull * daysLeft * 0.9) rations = 'half';
  if (me.food < eatFull * 0.55 * daysLeft * 0.7) rations = 'quarter';
  // we apply posture before computing pools for orders
  const v2 = { ...v, me: { ...me, posture, reserve: { s: tot.s - posture.reduce((x, p) => x + p.s, 0), a: tot.a - posture.reduce((x, p) => x + p.a, 0), m: tot.m - posture.reduce((x, p) => x + p.m, 0) } } };
  const add2 = adder(v2, 'def');
  const order = th.map((t, i) => [t, i]).sort((x, y) => y[0] - x[0]).map((x) => x[1]);
  const top = order[0];

  // urgent: fires
  for (const s of v.sectors) if (v.fires.some((f) => f.sector === s.id && f.side === 'def' && f.intensity >= 1.5)) add2.try({ id: 'douse', sector: s.id });
  // tunnels
  for (const t of v.tunnelsKnown || []) {
    const sec = v.sectors[t.sector];
    if (sec.moat.wet && sec.moat.depth >= 0.5) add2.try({ id: 'flood', tunnel: t.id });
    else if (v2.me.reserve.m >= 8) add2.try({ id: 'countermine', tunnel: t.id, troops: Math.min(v2.me.reserve.m, 12) });
    else if (me.oil > 0) add2.try({ id: 'smoke', tunnel: t.id });
  }
  // retake lost walls if strong enough
  for (const s of v.sectors) if (s.captured && v2.me.reserve.s * 1.6 > s.lodgement * 1.4) add2.try({ id: 'retake', sector: s.id, troops: v2.me.reserve.s - 2 });
  // oil on the hottest wall by day, or when an assault is plausible
  if (!night || th[top] > 6) if (me.oil > 0 && th[top] > 3) add2.try({ id: 'oil', sector: top });
  // repairs
  const dmg = v.sectors.filter((s) => !s.captured && s.wall.hp < s.wall.max - 1).sort((x, y) => (x.wall.breached ? -10 : 0) + x.wall.hp / x.wall.max - ((y.wall.breached ? -10 : 0) + y.wall.hp / y.wall.max));
  if (me.stone >= 2 && dmg[0]) add2.try({ id: 'repair', sector: dmg[0].id, target: 'wall' });
  if (night && me.stone >= 4 && dmg[1]) add2.try({ id: 'repair', sector: dmg[1].id, target: 'wall' });
  const gate = v.sectors.find((s) => s.gate);
  if (gate && gate.gateHp < gate.gateMax * 0.6 && me.timber >= 2) add2.try({ id: 'repair', sector: gate.id, target: 'gate' });
  // listening posts
  if (!v.sectors.some((s) => s.listen) || (v.day % 3 === 0 && R() < 0.5)) {
    const cands = order.filter((i) => TERRAIN[v.sectors[i].terrain].tunnel > 0 && !v.sectors[i].listen);
    if (cands.length) add2.try({ id: 'listen', sector: cands[0] });
  }
  // sally at night against the biggest engine
  if (night && v2.me.reserve.s >= 14) {
    const tgt = v.engines.slice().sort((x, y) => (y.type === 'siegetower' ? y.step * 3 : y.type === 'trebuchet' ? 3 : 1) - (x.type === 'siegetower' ? x.step * 3 : x.type === 'trebuchet' ? 3 : 1))[0];
    if (tgt && R() < 0.55) add2.try({ id: 'sally', exit: R() < 0.5 ? 'gate' : 'postern', target: 'e:' + tgt.id, troops: Math.min(v2.me.reserve.s - 4, 16) });
  }
  if (night && v.reliefShift < 2) add2.try({ id: 'rider', sector: Math.floor(R() * SECTOR_COUNT) });
  if (me.morale < 55) add2.try({ id: 'rallyD' });
  if (me.sick > 0.08) add2.try({ id: 'quarantine' });
  // battery
  v.towers.forEach((t, i) => {
    if (t.great && t.hp > 0) add2.try({ id: 'battery', tower: i });
  });
  // hoardings, traps, works
  if (v.sectors[top].wall.hoard === 0 && me.timber >= 2) add2.try({ id: 'hoard', sector: top });
  if (night && me.timber >= 1) add2.try({ id: 'traps', sector: top });
  if (!me.works.length) {
    if (v.sectors[top].wall.hoard !== 2 && me.stone >= 6) add2.try({ id: 'works', item: 'machicolations', sector: top });
    else if (!v.sectors[top].retrench && me.stone >= 5 && me.timber >= 3) add2.try({ id: 'works', item: 'retrench', sector: top });
    else if (!me.upgrades.fletchers && me.timber >= 2) add2.try({ id: 'works', item: 'fletchers' });
  }
  if (night && v.sectors[top].moat.depth < v.sectors[top].moat.start - 0.5) add2.try({ id: 'clear', sector: top });
  if (night && R() < 0.3) add2.try({ id: 'scouts', sector: top });
  if (me.soldiers + me.militia < 30 && me.levies < 3) add2.try({ id: 'levy' });
  if (night && R() < 0.25) add2.try({ id: 'vigil' });
  return { orders: add2.orders, posture, rations };
}
