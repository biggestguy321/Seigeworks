// Every order a player can give, described as data. The phone builds its menus
// from this file and the laptop validates with the same functions, so what a
// player is offered is exactly what the rules allow.
import {
  SECTOR_COUNT, SECTOR_NAMES, TOWER_NAMES, TERRAIN, ENGINES, AMMO, WORKSHOP, WORKS, BUILDINGS,
  towerLeftOf, towerRightOf, sectorsOfTower, WEATHER,
} from './data.js';
import { tunnelStage, tunnelNeed, postureStrength, BAND_NAMES } from './views.js';

const sectorName = (i) => SECTOR_NAMES[i] + ' wall';
const opt = (value, label, extra = {}) => ({ value, label, ...extra });
const sum = (arr, f) => arr.reduce((a, x) => a + (f(x) || 0), 0);

// ---------------------------------------------------------------- pools
export function pools(v, role) {
  const me = v.me;
  if (role === 'att') {
    const crews = sum(me.tunnels, (t) => t.sappers);
    return {
      men: Math.max(0, me.men + me.mercs - me.foraging),
      archers: me.archers,
      sappers: Math.max(0, me.sappers - crews),
    };
  }
  return { soldiers: me.reserve.s, militia: me.reserve.m, archers: me.reserve.a };
}

export function usedBy(v, role, orders, skipIndex = -1) {
  const used = { men: 0, archers: 0, sappers: 0, soldiers: 0, militia: 0 };
  const cost = { gold: 0, timber: 0, supplies: 0, pitch: 0, carcasses: 0, oil: 0, stone: 0, ladders: 0, food: 0 };
  orders.forEach((o, i) => {
    if (i === skipIndex) return;
    const a = ACTIONS[o.id];
    if (!a) return;
    const u = a.uses ? a.uses(v, o) : {};
    for (const k in u) used[k] = (used[k] || 0) + u[k];
    const c = a.cost ? a.cost(v, o) : {};
    for (const k in c) cost[k] = (cost[k] || 0) + c[k];
  });
  return { used, cost };
}

const engineLabel = (e) => `${ENGINES[e.type].name} (${SECTOR_NAMES[e.sector]})`;
const readyEngines = (v, types) => v.me.engines.filter((e) => !e.moving && types.includes(e.type));
const assailable = (s) => !s.captured;
const tunnelsAt = (v, s) => v.me.tunnels.filter((t) => t.sector === s);

function remain(v, role, ctx, key) {
  const p = pools(v, role)[key] || 0;
  const { used } = usedBy(v, role, ctx.orders || [], ctx.index ?? -1);
  return Math.max(0, p - (used[key] || 0));
}

function stockLeft(v, role, ctx, key) {
  const { cost } = usedBy(v, role, ctx.orders || [], ctx.index ?? -1);
  return (v.me[key] || 0) - (cost[key] || 0);
}

// ---------------------------------------------------------------- estimates (used by previews)
// What a player can reasonably expect a wall to put up. Mirrors the real
// combat maths, but uses only what this player knows.
export function estDefense(v, s, method) {
  const sec = v.sectors[s];
  let base;
  let reserve;
  if (v.role === 'def') {
    const p = v.me.posture[s];
    base = (p.s * 1.5 + p.m * 0.75 + p.a * (v.phase === 'night' ? 0.6 : 1)) * (1 - v.me.sick);
    const r = v.me.reserve;
    reserve = (r.s * 1.5 + r.m * 0.75 + r.a * 0.7) * (1 - v.me.sick) * 0.8;
  } else {
    if (sec.scout) base = sec.scout.s * 1.5 + sec.scout.m * 0.75 + sec.scout.a * (v.phase === 'night' ? 0.6 : 1);
    else base = [6, 13, 24, 36][v.bands[s]];
    reserve = (v.foe ? v.foe.garrison : 60) * 0.2 * 1.15 * 0.8;
  }
  const walled = method === 'ladders' || method === 'tower';
  let towers = 0;
  for (const t of [towerLeftOf(s), towerRightOf(s)]) {
    const tw = v.towers[t];
    if (tw.hp > 0) towers += (tw.great ? 5 : 3) * (tw.hp / tw.max);
  }
  let mult = 0.75 + v.morale.def / 200;
  if (walled && sec.wall.hoard > 0 && sec.wall.hoardHp > 0) mult *= sec.wall.hoard === 2 ? 1.35 : 1.25;
  if (method === 'ladders') mult *= 0.8 + 0.4 * (sec.wall.hp / sec.wall.max);
  if (v.role === 'def' && sec.retrench && ['breach', 'gate', 'tunnel', 'postern'].includes(method)) mult *= 1.5;
  return Math.max(2, (base + reserve + towers * (walled ? 1 : 0.4)) * mult);
}

export function estAttack(v, s, method, troops) {
  const me = v.me;
  const sec = v.sectors[s];
  const t = TERRAIN[sec.terrain];
  let m = { ladders: 0.6, tower: 1.05, breach: 1.0, gate: 0.95, tunnel: 1.15, postern: 1.2 }[method] || 0.5;
  let n = troops * (1 - me.sick);
  if (method === 'ladders') {
    if (me.upgrades.grapnels) m += 0.14;
    m *= t.ladder;
    const climbers = Math.min(n, (me.ladders || 0) * 6);
    n = climbers + (n - climbers) * 0.2;
    if (sec.moat.depth > 0.25) m *= sec.moat.wet ? 0.6 : 1 - 0.08 * sec.moat.depth;
  }
  if (method === 'tower') n = Math.min(n, 30) + Math.max(0, n - 30) * 0.25;
  if (method === 'tunnel') n = Math.min(n, 25);
  let mult = 0.75 + me.morale / 200;
  if (me.commander === 'butcher') mult *= 1.15;
  if (v.phase === 'night') mult *= 1.15;
  if (method === 'ladders') mult *= WEATHER[v.weather].ladder;
  if (v.weather === 'fog') mult *= 1.1;
  if (v.weather === 'storm') mult *= 0.8;
  return n * m * mult;
}

export function estKeep(v, n) {
  const A = n * (1 - v.me.sick) * (0.75 + v.me.morale / 200) * (v.me.commander === 'butcher' ? 1.15 : 1);
  const g = v.foe ? v.foe.garrison : 60;
  const D = (70 * (v.keep.hp / v.keep.max) + g * 0.2 * 1.2 * 1.7 + g * 0.6 * 1.1 * 0.5 + 4) * (0.75 + v.morale.def / 200);
  return A / D / 1.1;
}

export function oddsWord(r) {
  if (r < 0.65) return 'almost no chance';
  if (r < 0.9) return 'a poor chance';
  if (r < 1.15) return 'about an even chance';
  if (r < 1.5) return 'a good chance';
  return 'a very good chance';
}

// ---------------------------------------------------------------- the catalogue
export const CATEGORIES = {
  att: [
    { id: 'siege', name: 'Engines' },
    { id: 'assault', name: 'Assault' },
    { id: 'works', name: 'Siegeworks' },
    { id: 'mine', name: 'Tunnels' },
    { id: 'camp', name: 'Camp' },
    { id: 'intrigue', name: 'Intrigue' },
  ],
  def: [
    { id: 'walls', name: 'Walls' },
    { id: 'arms', name: 'Fighting' },
    { id: 'mine', name: 'Tunnels' },
    { id: 'keep', name: 'Castle' },
    { id: 'intrigue', name: 'Intrigue' },
  ],
};

export const ACTIONS = {};
function def(a) {
  ACTIONS[a.id] = { cp: 1, phases: ['day', 'night'], params: [], ...a };
}

// ================================================================ ATTACKER
def({
  id: 'bombard', side: 'att', cat: 'siege', name: 'Bombard', icon: 'trebuchet',
  blurb: 'All your ready engines facing one wall shoot at a target you choose.',
  params: [
    { k: 'sector', label: 'Engines facing', type: 'sector', none: 'None of your engines can shoot right now.', options: (v) => v.sectors.map((s, i) => {
      const eng = readyEngines(v, ['mangonel', 'trebuchet']).filter((e) => e.sector === i);
      const shooters = eng.filter((e) => e.type === 'trebuchet' || TERRAIN[s.terrain].mangonel);
      return opt(i, sectorName(i), { disabled: !shooters.length && (eng.length ? 'Mangonels can\u2019t reach the wall from here' : 'No ready engines here'), detail: engineCount(eng) });
    }) },
    { k: 'ammo', label: 'Ammunition', type: 'choice', options: (v, o, ctx) => {
      const n = shooters(v, o.sector).length;
      return Object.entries(AMMO).map(([k, a]) => {
        let dis = false;
        if (k === 'fire' && stockLeft(v, 'att', ctx, 'pitch') < n) dis = `Needs ${n} pitch`;
        if (k === 'carcass' && stockLeft(v, 'att', ctx, 'carcasses') < n) dis = `Needs ${n} carcasses`;
        return opt(k, a.name, { detail: a.note, disabled: dis });
      });
    } },
    { k: 'target', label: 'Target', type: 'choice', none: 'This ammunition can\u2019t hit anything facing these engines.', options: (v, o) => bombardTargets(v, o.sector, o.ammo) },
  ],
  cost: (v, o) => {
    const n = shooters(v, o.sector).length;
    return o.ammo === 'fire' ? { pitch: n } : o.ammo === 'carcass' ? { carcasses: n } : {};
  },
  key: (o) => 'bombard' + o.sector,
  check: (v, o) => {
    if (!WEATHER[v.weather].bombard) return 'Engines can\u2019t shoot during a storm.';
    if (!shooters(v, o.sector).length) return 'None of your engines here can shoot.';
    const t = bombardTargets(v, o.sector, o.ammo).find((x) => x.value === o.target);
    if (!t || t.disabled) return 'That target can\u2019t be hit with this ammunition.';
    return null;
  },
  preview: (v, o) => {
    const sh = shooters(v, o.sector);
    const acc = (v.phase === 'night' ? 0.55 : 1) * WEATHER[v.weather].acc;
    const dmg = sh.reduce((a, e) => a + (ENGINES[e.type].dmg + (e.type === 'trebuchet' && v.me.upgrades.counterweight ? 1 : 0)) * ENGINES[e.type].acc, 0) * acc;
    if (o.ammo === 'stone') return `Expect about ${dmg.toFixed(1)} damage in total${v.phase === 'night' ? '. At night engines hit only about half as often' : ''}.`;
    if (o.ammo === 'fire') return `${sh.length} fire pot${sh.length > 1 ? 's' : ''}. Each one that hits starts a fire, which grows until the defenders put it out.`;
    if (o.ammo === 'carcass') return 'Each hit spreads sickness among the defenders. Handling the carcasses also adds a little sickness to your own camp.';
    return 'Kills a few defenders on the top of the wall and lowers the garrison\u2019s morale.';
  },
});

function shooters(v, sector) {
  if (sector == null) return [];
  const s = v.sectors[sector];
  return readyEngines(v, ['mangonel', 'trebuchet']).filter((e) => e.sector === sector && (e.type === 'trebuchet' || TERRAIN[s.terrain].mangonel));
}

export function bombardTargets(v, s, ammo) {
  if (s == null) return [];
  const sec = v.sectors[s];
  const out = [];
  const treb = shooters(v, s).some((e) => e.type === 'trebuchet');
  const tl = towerLeftOf(s), tr = towerRightOf(s);
  const add = (value, label, ok, why, detail) => out.push(opt(value, label, { disabled: ok ? false : why, detail }));
  if (ammo === 'stone' || !ammo) {
    add('wall', sectorName(s), !sec.captured && !sec.wall.breached, sec.wall.breached ? 'Already breached' : 'You already hold it', `Strength ${Math.ceil(sec.wall.hp)} of ${sec.wall.max}. At 0 it is breached.`);
    add('towerL', TOWER_NAMES[tl], v.towers[tl].hp > 0, 'Already destroyed', `Strength ${Math.ceil(v.towers[tl].hp)} of ${v.towers[tl].max}. Its archers help defend this wall.`);
    add('towerR', TOWER_NAMES[tr], v.towers[tr].hp > 0, 'Already destroyed', `Strength ${Math.ceil(v.towers[tr].hp)} of ${v.towers[tr].max}. Its archers help defend this wall.`);
    if (sec.gate) add('gate', 'The gate', !sec.gateOpen, 'Already broken', 'Stone does only half damage to the gate. A ram is better.');
    if (sec.wall.hoard) add('hoard', sec.wall.hoard === 2 ? 'Machicolations' : 'Hoardings', sec.wall.hoardHp > 0, 'Already destroyed', sec.wall.hoard === 2 ? 'They make ladder and tower assaults harder. Only stone can damage them.' : 'They make ladder and tower assaults harder. Fire pots destroy them faster than stone.');
    add('keep', 'The keep', treb || v.sectors.some((x) => x.captured), 'Only trebuchets reach the keep until you hold a wall', `Strength ${Math.ceil(v.keep.hp)} of ${v.keep.max}. The weaker the keep, the easier it is to storm.`);
  }
  if (ammo === 'fire') {
    if (sec.wall.hoard === 1) add('hoard', 'Hoardings', sec.wall.hoardHp > 0, 'Already destroyed', 'Burning them removes their bonus against ladders and towers.');
    if (sec.gate) add('gate', 'The gate', !sec.gateOpen, 'Already broken', 'A fire slowly burns through the gate unless it is put out.');
    add('bailey', 'Over the wall', !sec.captured, 'You already hold it', 'Sets fire to the buildings in the courtyard behind this wall. If one of them is the granary, the castle loses food.');
  }
  if (ammo === 'carcass') add('bailey', 'Over the wall', !sec.captured, 'You already hold it', 'Spreads sickness among the defenders. If the well is behind this wall, it may be poisoned.');
  if (ammo === 'scatter') {
    add('wall', 'The top of the wall', !sec.captured, 'You already hold it', 'Kills defenders standing on this wall. Best just before an assault.');
    add('bailey', 'Over the wall', !sec.captured, 'You already hold it', 'Kills a few men of the reserve waiting in the courtyard.');
  }
  return out;
}

def({
  id: 'move', side: 'att', cat: 'siege', name: 'Move engine', icon: 'wheel',
  blurb: 'Haul an engine to face a different wall. It can\u2019t be used while it is on the move.',
  params: [
    { k: 'engine', label: 'Engine', type: 'choice', none: 'You don\u2019t have any engines to move.', options: (v) => v.me.engines.map((e) => opt(e.id, engineLabel(e), { disabled: e.moving ? 'Already moving' : (e.type === 'siegetower' && e.step > 0 ? 'Too far forward to turn back' : false) })) },
    { k: 'sector', label: 'To', type: 'sector', options: (v, o) => {
      const e = v.me.engines.find((x) => x.id === o.engine);
      return v.sectors.map((s, i) => {
        const t = TERRAIN[s.terrain];
        let dis = false;
        if (e && e.sector === i) dis = 'Already here';
        else if (e && e.type === 'siegetower' && !t.tower) dis = 'Siege towers can\u2019t be used here';
        else if (e && e.type === 'ram' && !s.gate) dis = 'A ram can only attack the gate';
        else if (s.captured) dis = 'You already hold it';
        return opt(i, sectorName(i), { disabled: dis });
      });
    } },
  ],
  key: (o) => 'move' + o.engine,
  check: (v, o) => (v.me.engines.find((x) => x.id === o.engine) ? null : 'Choose an engine.'),
  preview: (v, o) => {
    const e = v.me.engines.find((x) => x.id === o.engine);
    return e ? `It will be in place in ${ENGINES[e.type].moveTime} phase${ENGINES[e.type].moveTime > 1 ? 's' : ''}.${e.type === 'siegetower' ? ' A moved siege tower starts its approach again.' : ''}` : '';
  },
});

def({
  id: 'assault', side: 'att', cat: 'assault', name: 'Assault', icon: 'ladder',
  blurb: 'Send men-at-arms to take a wall, by ladders or through any way in you have opened.',
  params: [
    { k: 'sector', label: 'Wall', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { detail: s.captured ? 'You hold it. Send more men' : (s.scout ? `Scouted: ${s.scout.s + s.scout.a + s.scout.m} defenders` : BAND_NAMES[v.bands[i]] + ', by the look of it') })) },
    { k: 'method', label: 'Way in', type: 'choice', options: (v, o) => assaultMethods(v, o.sector) },
    { k: 'troops', label: 'Men-at-arms', type: 'count', min: () => 5, max: (v, o, ctx) => remain(v, 'att', ctx, 'men'), def: 30, step: 1 },
  ],
  uses: (v, o) => ({ men: o.troops || 0 }),
  key: (o) => 'assault' + o.sector,
  check: (v, o) => {
    const m = assaultMethods(v, o.sector).find((x) => x.value === o.method);
    if (!m || m.disabled) return 'That way in isn\u2019t open yet.';
    return null;
  },
  preview: (v, o) => {
    if (o.sector == null) return '';
    if (v.sectors[o.sector].captured) return `${o.troops} more men join your foothold on this wall.`;
    if (!o.method) return '';
    const A = estAttack(v, o.sector, o.method, o.troops || 0);
    const D = estDefense(v, o.sector, o.method);
    return `You have ${oddsWord(A / D)} of taking the wall, judging by what you can see. The reserve in the keep may rush to defend it.`;
  },
});

export function assaultMethods(v, s) {
  if (s == null) return [];
  const sec = v.sectors[s];
  const me = v.me;
  if (sec.captured) return [opt('reinforce', 'Reinforce your foothold', { detail: `${sec.lodgement} of your men hold it now` })];
  const t = TERRAIN[sec.terrain];
  const out = [];
  out.push(opt('ladders', 'Ladders', { disabled: me.ladders < 1 ? 'You have no ladders' : false, detail: `${me.ladders} ladders, 6 men each. The weakest way in${sec.moat.depth > 0.25 ? ', and slower while the moat is unfilled' : ''}.` }));
  const tower = me.engines.find((e) => e.type === 'siegetower' && e.sector === s && e.step >= 3 && !e.moving);
  out.push(opt('tower', 'From the siege tower', { disabled: tower ? false : 'No siege tower is against this wall', detail: 'Up to 30 men cross straight onto the wall' }));
  out.push(opt('breach', 'Through the breach', { disabled: sec.wall.breached ? false : 'The wall isn\u2019t breached', detail: 'A strong way in' }));
  if (sec.gate) out.push(opt('gate', 'Through the gate', { disabled: sec.gateOpen ? false : 'The gate is still shut', detail: 'A strong way in' }));
  const tun = me.tunnels.find((x) => x.sector === s && tunnelStage(sec, x) === 'bailey');
  out.push(opt('tunnel', 'Up through a tunnel', { disabled: tun ? false : 'You have no tunnel under this courtyard', detail: 'Up to 25 men come up behind the wall by surprise' }));
  if (me.traitor && v.known.postern && sec.postern) out.push(opt('postern', 'Through the postern', { detail: 'Your traitor unbars the secret door. The strongest way in.', disabled: v.phase === 'night' ? false : 'Only at night' }));
  return out;
}

def({
  id: 'feint', side: 'att', cat: 'assault', name: 'Feint', icon: 'banner',
  blurb: 'A few men make a show of attacking a wall. It can draw the reserve in the keep away from your real assault.',
  params: [
    { k: 'sector', label: 'Wall', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? 'You already hold it' : false })) },
    { k: 'troops', label: 'Men-at-arms', type: 'count', min: () => 5, max: (v, o, ctx) => Math.min(25, remain(v, 'att', ctx, 'men')), def: 12 },
  ],
  uses: (v, o) => ({ men: o.troops || 0 }),
  key: (o) => 'feint' + o.sector,
  preview: (v, o) => `From the walls it looks like ${Math.round((o.troops || 0) * 2.5)} men. The reserve goes to whichever attack looks biggest, so a feint works best when it looks bigger than your real assault. Few men are lost.`,
});

def({
  id: 'storm', side: 'att', cat: 'assault', name: 'Storm the keep', icon: 'keep',
  blurb: 'Attack the keep from a wall you hold. If it falls, you win. Damage it with engines first.',
  params: [
    { k: 'troops', label: 'Men-at-arms', type: 'count', min: () => 0, max: (v, o, ctx) => remain(v, 'att', ctx, 'men'), def: 40 },
  ],
  uses: (v, o) => ({ men: o.troops || 0 }),
  key: () => 'storm',
  check: (v) => (v.sectors.some((s) => s.captured) ? null : 'You must hold a wall first.'),
  preview: (v, o) => {
    const lodged = sum(v.sectors, (s) => s.lodgement);
    return `${(o.troops || 0) + lodged} men in all, counting those already holding walls. You have ${oddsWord(estKeep(v, (o.troops || 0) + lodged))} of taking the keep. Its reserve and every defender still on the walls will fight for it.`;
  },
});

def({
  id: 'volley', side: 'att', cat: 'assault', name: 'Arrow storm', icon: 'arrows',
  blurb: 'Your archers shoot at one wall, killing a few defenders and keeping their archers\u2019 heads down for this phase.',
  params: [
    { k: 'sector', label: 'Wall', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? 'You already hold it' : false })) },
    { k: 'troops', label: 'Archers', type: 'count', min: () => 5, max: (v, o, ctx) => remain(v, 'att', ctx, 'archers'), def: 20 },
  ],
  uses: (v, o) => ({ archers: o.troops || 0 }),
  key: (o) => 'volley' + o.sector,
  preview: (v) => `Their archers on this wall are weaker for the rest of this phase${v.me.upgrades.pavises ? ', and your pavises protect your own' : ''}. Most useful in the same phase as an assault.`,
});

def({
  id: 'fill', side: 'att', cat: 'works', name: 'Fill the moat', icon: 'fascine',
  blurb: 'Sappers throw bundles of brushwood into the moat. Siege towers and rams need a filled moat, and ladders do better.',
  params: [
    { k: 'sector', label: 'Moat', type: 'sector', options: (v) => v.sectors.map((s, i) => {
      const t = TERRAIN[s.terrain];
      return opt(i, sectorName(i), { disabled: !t.fillable ? 'Can\u2019t be filled' : s.moat.depth <= 0.25 ? 'Already filled' : s.captured ? 'You already hold it' : false, detail: `Depth ${s.moat.depth.toFixed(1)}${s.moat.wet ? ', full of water' : ', dry'}` });
    }) },
    { k: 'troops', label: 'Sappers', type: 'count', min: () => 4, max: (v, o, ctx) => remain(v, 'att', ctx, 'sappers'), def: 10 },
  ],
  uses: (v, o) => ({ sappers: o.troops || 0 }),
  cost: () => ({ timber: 2 }),
  key: (o) => 'fill' + o.sector,
  preview: (v, o) => {
    const s = v.sectors[o.sector];
    if (!s) return '';
    const p = (o.troops || 0) * 0.09 * (s.moat.wet ? 0.7 : 1);
    return `Fills about ${p.toFixed(1)} of the remaining ${s.moat.depth.toFixed(1)} depth and uses 2 timber.${v.me.mantlets > 0 ? ' A mantlet protects the sappers from arrows.' : ' Without mantlets, the defenders\u2019 archers will kill some sappers.'}`;
  },
});

def({
  id: 'push', side: 'att', cat: 'works', name: 'Push siege tower', icon: 'tower',
  blurb: 'Twelve men push the siege tower one stage closer to the wall. The last stage needs the moat filled.',
  params: [
    { k: 'engine', label: 'Tower', type: 'choice', none: 'You don\u2019t have a siege tower that can move.', options: (v) => v.me.engines.filter((e) => e.type === 'siegetower').map((e) => {
      const s = v.sectors[e.sector];
      let dis = e.moving ? 'Still moving' : e.step >= 3 ? 'Already against the wall' : (e.step === 2 && s.moat.depth > 0.25 ? 'Fill the moat first' : false);
      return opt(e.id, engineLabel(e), { disabled: dis, detail: ['In camp', 'In the field', 'At the edge of the moat', 'Against the wall'][e.step] });
    }) },
  ],
  uses: () => ({ men: 12 }),
  key: (o) => 'push' + o.engine,
  check: (v, o) => {
    const e = v.me.engines.find((x) => x.id === o.engine);
    if (!e) return 'Choose a siege tower.';
    return null;
  },
  preview: (v, o) => {
    const e = v.me.engines.find((x) => x.id === o.engine);
    if (!e) return '';
    return `Moves ${['from the camp into the field', 'up to the edge of the moat', 'across the moat and against the wall'][e.step]}. Defenders\u2019 archers, traps and boiling oil can damage it on the way.`;
  },
});

def({
  id: 'ram', side: 'att', cat: 'works', name: 'Ram the gate', icon: 'ram',
  blurb: 'Ten men swing the ram against the gate. The moat in front of the gate must be filled first.',
  params: [
    { k: 'engine', label: 'Ram', type: 'choice', none: 'You don\u2019t have a ram that can reach the gate.', options: (v) => v.me.engines.filter((e) => e.type === 'ram').map((e) => {
      const s = v.sectors[e.sector];
      return opt(e.id, engineLabel(e), { disabled: e.moving ? 'Still moving' : !s.gate ? 'Not facing the gate' : s.gateOpen ? 'The gate is already broken' : s.moat.depth > 0.25 ? 'Fill the moat in front of the gate first' : false });
    }) },
  ],
  uses: () => ({ men: 10 }),
  key: (o) => 'ram' + o.engine,
  check: (v, o) => (v.me.engines.find((x) => x.id === o.engine) ? null : 'Choose a ram.'),
  preview: (v, o) => {
    const e = v.me.engines.find((x) => x.id === o.engine);
    if (!e) return '';
    const s = v.sectors[e.sector];
    const d = ENGINES.ram.dmg * (v.me.upgrades.ironram ? 1.5 : 1);
    return `About ${d.toFixed(1)} damage to the gate, which has ${Math.ceil(s.gateHp)} of ${s.gateMax} left${s.portcullis ? ', with a portcullis behind it' : ''}. Boiling oil will hurt the crew.`;
  },
});

def({
  id: 'build', side: 'att', cat: 'works', name: 'Build in the workshop', icon: 'saw',
  blurb: 'Start building an engine, more supplies or an improvement. Each workshop builds one thing at a time.',
  params: [
    { k: 'item', label: 'Project', type: 'choice', none: 'The workshop can\u2019t build anything right now.', options: (v, o, ctx) => Object.entries(WORKSHOP).map(([k, w]) => {
      let dis = false;
      if (w.kind === 'upgrade' && (v.me.upgrades[k] || v.me.workshop.some((q) => q.item === k))) dis = 'You already have it';
      for (const [r, n] of Object.entries(w.cost)) if (stockLeft(v, 'att', ctx, r) < n) dis = dis || `Needs ${n} ${r}`;
      return opt(k, w.name, { disabled: dis, detail: `${costText(w.cost)}. ${w.time} phase${w.time > 1 ? 's' : ''}. ${w.note}`, group: w.kind });
    }) },
    { k: 'sector', label: 'Facing which wall', type: 'sector', when: (v, o) => WORKSHOP[o.item] && WORKSHOP[o.item].kind === 'engine', options: (v, o) => v.sectors.map((s, i) => {
      const t = TERRAIN[s.terrain];
      let dis = s.captured ? 'You already hold it' : false;
      if (o.item === 'siegetower' && !t.tower) dis = 'Siege towers can\u2019t be used here';
      if (o.item === 'ram' && !s.gate) dis = 'A ram can only attack the gate';
      return opt(i, sectorName(i), { disabled: dis });
    }) },
  ],
  cost: (v, o) => (WORKSHOP[o.item] ? { ...WORKSHOP[o.item].cost } : {}),
  check: (v, o, ctx) => {
    const slots = v.me.upgrades.secondshop ? 2 : 1;
    const already = (ctx.orders || []).filter((x, i) => x.id === 'build' && i !== (ctx.index ?? -1)).length;
    if (v.me.workshop.length + already >= slots) return slots > 1 ? 'Both workshops are busy.' : 'The workshop is busy.';
    if (!WORKSHOP[o.item]) return 'Choose what to build.';
    return null;
  },
  preview: (v, o) => {
    const w = WORKSHOP[o.item];
    if (!w) return '';
    let t = w.time;
    if (v.me.commander === 'engineer' && w.kind === 'engine') t = Math.max(1, t - 1);
    return `Ready in ${t} phase${t > 1 ? 's' : ''}${t > 1 ? ` (${Math.ceil(t / 2)} day${Math.ceil(t / 2) > 1 ? 's' : ''})` : ''}.`;
  },
});

def({
  id: 'dig', side: 'att', cat: 'mine', name: 'Dig a tunnel', icon: 'pick',
  blurb: 'Sappers dig a tunnel toward a wall. The defender can only find it with a listening post. The crew keeps digging every phase until you change it.',
  params: [
    { k: 'sector', label: 'Under', type: 'sector', options: (v) => v.sectors.map((s, i) => {
      const t = TERRAIN[s.terrain];
      const tun = tunnelsAt(v, i)[0];
      return opt(i, sectorName(i), { disabled: !t.tunnel ? 'The ground here can\u2019t be tunnelled' : s.captured ? 'You already hold it' : false, detail: tun ? `Your tunnel is ${Math.round((tun.progress / (tunnelNeed(s) + 3)) * 100)}% dug, with ${tun.sappers} sappers` : (t.tunnel < 1 ? 'Stony ground, slow digging' : '') });
    }) },
    { k: 'troops', label: 'Sappers digging', type: 'count', min: () => 0, max: (v, o, ctx) => remain(v, 'att', ctx, 'sappers') + (tunnelsAt(v, o.sector)[0]?.sappers || 0), def: 8 },
  ],
  uses: (v, o) => ({ sappers: Math.max(0, (o.troops || 0) - (tunnelsAt(v, o.sector)[0]?.sappers || 0)) }),
  key: (o) => 'dig' + o.sector,
  check: (v, o) => (o.troops === 0 && !tunnelsAt(v, o.sector)[0] ? 'Put at least one sapper on the crew to start a tunnel.' : null),
  preview: (v, o) => {
    const s = v.sectors[o.sector];
    if (!s) return '';
    let rate = (o.troops || 0) * 0.13 * TERRAIN[s.terrain].tunnel * (v.me.upgrades.galleries ? 1.4 : 1) * (v.me.commander === 'sapper' ? 1.5 : 1);
    const tun = tunnelsAt(v, o.sector)[0];
    const done = tun ? tun.progress : 0;
    const need = tunnelNeed(s);
    if (!o.troops) return 'The sappers stop digging and return to camp. The tunnel stays where it is.';
    const toWall = Math.max(0, Math.ceil((need - done) / rate));
    const toBailey = Math.max(0, Math.ceil((need + 3 - done) / rate));
    return `Reaches the wall in about ${toWall} phase${toWall === 1 ? '' : 's'}, when you can collapse it. Reaches the courtyard in about ${toBailey}, when men can attack up through it.`;
  },
});

def({
  id: 'props', side: 'att', cat: 'mine', name: 'Collapse the wall', icon: 'flame',
  blurb: 'Burn the wooden props holding up your tunnel under a wall, so the wall above sinks and cracks.',
  params: [
    { k: 'tunnel', label: 'Tunnel', type: 'choice', none: 'You don\u2019t have a tunnel under a wall yet.', options: (v) => v.me.tunnels.map((t) => {
      const st = tunnelStage(v.sectors[t.sector], t);
      return opt(t.id, `Toward the ${sectorName(t.sector)}`, { disabled: st === 'digging' ? 'Not under the wall yet' : false });
    }) },
  ],
  key: (o) => 'props' + o.tunnel,
  check: (v, o) => (v.me.tunnels.find((t) => t.id === o.tunnel) ? null : 'Choose a tunnel.'),
  preview: (v) => `Does ${v.me.upgrades.galleries ? 16 : 12} damage to the wall, which breaches most walls. The tunnel is used up.`,
});

def({
  id: 'forage', side: 'att', cat: 'camp', name: 'Forage', icon: 'cart',
  blurb: 'Send men out to gather food from the countryside. They come back at dawn with supplies.',
  params: [{ k: 'troops', label: 'Men-at-arms', type: 'count', min: () => 10, max: (v, o, ctx) => remain(v, 'att', ctx, 'men'), def: 20 }],
  uses: (v, o) => ({ men: o.troops || 0 }),
  key: () => 'forage',
  check: (v) => (v.me.foraging > 0 ? 'A foraging party is already out.' : v.weather === 'storm' ? 'You can\u2019t forage in a storm.' : null),
  preview: (v, o) => `About ${Math.round((o.troops || 0) * 0.45 * WEATHER[v.weather].forage)} supplies at dawn. These men can\u2019t fight until they return, and a sally could catch them.`,
});

def({
  id: 'pickets', side: 'att', cat: 'camp', name: 'Post pickets', icon: 'torch', phases: ['night'],
  blurb: 'Ten men keep watch outside one wall all night. They catch riders and scouts and help fight off sallies.',
  params: [{ k: 'sector', label: 'Watch', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i))) }],
  uses: () => ({ men: 10 }),
  key: (o) => 'pickets' + o.sector,
  preview: () => 'Catches most riders leaving past this wall and some leaving past the walls either side.',
});

def({
  id: 'rally', side: 'att', cat: 'camp', name: 'Rally the army', icon: 'horn',
  blurb: 'Pay a bonus and promise plunder to lift your army\u2019s morale. Once a day.',
  cost: () => ({ gold: 6 }),
  key: () => 'rally',
  check: (v) => (v.me.rallyDay === v.day ? 'Already done today.' : null),
  preview: () => '+8 morale for 6 gold. Low morale weakens every assault, and at 0 your army goes home.',
});

def({
  id: 'hire', side: 'att', cat: 'camp', name: 'Hire mercenaries', icon: 'coin',
  blurb: '12 extra men-at-arms for 12 gold. Every morning they cost 1 gold for each 8 men, or half of them leave.',
  cost: () => ({ gold: 12 }),
  key: () => 'hire',
  preview: (v) => `With these, your ${v.me.mercs + 12} mercenaries will cost ${Math.ceil((v.me.mercs + 12) / 8)} gold every morning.`,
});

def({
  id: 'butcher', side: 'att', cat: 'camp', name: 'Slaughter livestock', icon: 'skull',
  blurb: 'Turn 4 supplies into 3 carcasses, which your engines can throw to spread sickness in the castle.',
  cost: () => ({ supplies: 4 }),
  key: () => 'butcher',
  preview: () => '+3 carcasses, \u22124 supplies.',
});

def({
  id: 'scout', side: 'att', cat: 'intrigue', name: 'Scout the wall', icon: 'eye',
  blurb: 'Find out exactly how many defenders stand on one wall. At night your scouts also clear traps and listen for listening posts.',
  params: [{ k: 'sector', label: 'Wall', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? 'You already hold it' : false })) }],
  key: (o) => 'scout' + o.sector,
  preview: (v) => (v.weather === 'fog' ? 'In this fog there is an even chance your scouts get lost.' : 'You get the numbers before your next orders. They are only exact until the defender moves men again.'),
});

def({
  id: 'bribe', side: 'att', cat: 'intrigue', name: 'Bribe a guard', icon: 'coin',
  blurb: 'Try to buy a traitor inside the castle. A traitor sends you a secret every morning and can be asked to sabotage the castle.',
  cost: (v) => ({ gold: v.me.commander === 'schemer' ? 6 : 10 }),
  key: () => 'bribe',
  check: (v) => (v.me.traitor ? 'You already have a traitor.' : null),
  preview: (v) => `Works more often when the garrison\u2019s morale is low (it is ${v.morale.def}). The gold is spent either way.`,
});

def({
  id: 'traitor', side: 'att', cat: 'intrigue', name: 'Use your traitor', icon: 'mask',
  blurb: 'Ask your traitor to act. Each time, there is an even chance they are caught and you lose them.',
  params: [
    { k: 'deed', label: 'Deed', type: 'choice', options: (v) => [
      opt('report', 'Report everything', { detail: 'How many defenders are on every wall, how much food is left, and one of the castle\u2019s secrets.' }),
      opt('poison', 'Poison the well', { disabled: v.known.well ? false : 'You don\u2019t know where the well is', detail: 'The garrison falls sick for several days.' }),
      opt('arson', 'Burn the granary', { disabled: v.known.granary ? false : 'You don\u2019t know where the granary is', detail: 'The castle loses food every phase until the fire is put out.' }),
    ] },
  ],
  key: () => 'traitor',
  check: (v) => (v.me.traitor ? null : 'You don\u2019t have a traitor.'),
  preview: () => 'There is an even chance the traitor is caught afterwards.',
});

def({
  id: 'herald', side: 'att', cat: 'intrigue', name: 'Demand surrender', icon: 'scroll', phases: ['day'],
  blurb: 'Send a herald to offer terms. It lowers the morale of a garrison that is already losing heart, but backfires on a confident one.',
  key: () => 'herald',
  check: (v) => (v.day - v.me.heraldDay < 2 ? 'You must wait a day between demands.' : null),
  preview: (v) => (v.morale.def < 35 ? `Their morale is low (${v.morale.def}), so this will cost them about 8 more.` : `Their morale is ${v.morale.def}. Below 35 this works; above it, your own army loses 3 morale.`),
});

// ================================================================ DEFENDER
def({
  id: 'repair', side: 'def', cat: 'walls', name: 'Repair', icon: 'trowel',
  blurb: 'Masons repair a wall, tower, the gate or the keep. Repairs at night restore twice as much.',
  params: [
    { k: 'sector', label: 'Where', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? 'The enemy holds it' : false, detail: `Wall ${Math.ceil(s.wall.hp)} of ${s.wall.max}` })) },
    { k: 'target', label: 'What', type: 'choice', none: 'Nothing on this wall needs repairing.', options: (v, o) => {
      const s = v.sectors[o.sector];
      if (!s) return [];
      const tl = towerLeftOf(o.sector), tr = towerRightOf(o.sector);
      const out = [
        opt('wall', 'The wall', { disabled: s.wall.hp >= s.wall.max ? 'Undamaged' : false, detail: `${Math.ceil(s.wall.hp)} of ${s.wall.max}${s.wall.breached ? ', breached' : ''}. Uses 2 stone.` }),
        opt('towerL', TOWER_NAMES[tl], { disabled: v.towers[tl].hp >= v.towers[tl].max ? 'Undamaged' : v.towers[tl].hp <= 0 ? 'Destroyed' : false, detail: `${Math.ceil(v.towers[tl].hp)} of ${v.towers[tl].max}. Uses 2 stone.` }),
        opt('towerR', TOWER_NAMES[tr], { disabled: v.towers[tr].hp >= v.towers[tr].max ? 'Undamaged' : v.towers[tr].hp <= 0 ? 'Destroyed' : false, detail: `${Math.ceil(v.towers[tr].hp)} of ${v.towers[tr].max}. Uses 2 stone.` }),
      ];
      if (s.gate) out.push(opt('gate', 'The gate', { disabled: s.gateHp >= s.gateMax && !s.gateOpen ? 'Undamaged' : false, detail: `${Math.ceil(s.gateHp)} of ${s.gateMax}. Uses 2 timber.` }));
      out.push(opt('keep', 'The keep', { disabled: v.keep.hp >= v.keep.max ? 'Undamaged' : false, detail: `${Math.ceil(v.keep.hp)} of ${v.keep.max}. Uses 2 stone.` }));
      return out;
    } },
  ],
  cost: (v, o) => (o.target === 'gate' ? { timber: 2 } : { stone: 2 }),
  key: (o) => 'repair' + o.sector + o.target,
  preview: (v) => {
    let amt = v.phase === 'night' ? 3 : 1.5;
    if (v.me.commander === 'architect') amt *= 1.6;
    return `Restores ${amt.toFixed(1)} strength${v.phase === 'night' ? '' : ' (twice as much at night)'}. A breached wall is closed again once it is back to 3.`;
  },
});

def({
  id: 'hoard', side: 'def', cat: 'walls', name: 'Build hoardings', icon: 'planks',
  blurb: 'Build a wooden gallery along the top of a wall. Ladder and tower assaults there are 25% harder, but fire pots can burn it.',
  params: [{ k: 'sector', label: 'Wall', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), {
    disabled: s.captured ? 'The enemy holds it' : s.wall.hoard === 2 ? 'Has machicolations already' : (s.wall.hoard === 1 && s.wall.hoardHp >= 3) ? 'Already has hoardings' : v.fires.some((f) => f.kind === 'hoard' && f.sector === i) ? 'On fire' : false,
  })) }],
  cost: () => ({ timber: 2 }),
  key: (o) => 'hoard' + o.sector,
  preview: () => 'Uses 2 timber. Ready in time for any assault this phase.',
});

def({
  id: 'oil', side: 'def', cat: 'walls', name: 'Prepare boiling oil', icon: 'cauldron',
  blurb: 'Heat oil above one wall for this phase. Any assault, ram or siege tower there is met with boiling oil.',
  params: [{ k: 'sector', label: 'Wall', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? 'The enemy holds it' : false })) }],
  cost: () => ({ oil: 1 }),
  key: (o) => 'oil' + o.sector,
  preview: () => 'Uses 1 oil. The wall is 40% harder to take by ladder, siege tower or the gate this phase, and rams and siege towers there are burned. Wasted if no one attacks.',
});

def({
  id: 'douse', side: 'def', cat: 'walls', name: 'Fight fires', icon: 'bucket',
  blurb: 'Put out fires on one wall and in the courtyard behind it.',
  params: [{ k: 'sector', label: 'Where', type: 'sector', none: 'Nothing is burning.', options: (v) => v.sectors.map((s, i) => {
    const fs = v.fires.filter((f) => f.sector === i && f.side === 'def');
    return opt(i, sectorName(i), { disabled: fs.length ? false : 'Nothing is burning', detail: fs.map((f, j) => (j ? f.label.replace(/^The /, 'the ') : f.label)).join(', ') });
  }) }],
  key: (o) => 'douse' + o.sector,
  preview: (v) => (v.me.wellPoisoned > 0 && !v.me.upgrades.cistern ? 'The well is poisoned, so there is little water to fight fires with. Each fire only shrinks by 1.' : 'Each fire there shrinks by 3. Small fires go out.'),
});

def({
  id: 'traps', side: 'def', cat: 'walls', name: 'Lay traps', icon: 'spikes', phases: ['night'],
  blurb: 'Hide pits and spikes in front of a wall. The next enemy attack there loses men before it reaches the wall.',
  params: [{ k: 'sector', label: 'Before', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? 'The enemy holds it' : s.traps >= 2 ? 'Already has as many traps as it can' : false, detail: s.traps ? `${s.traps} set${s.traps === 1 ? '' : 's'} already laid` : '' })) }],
  cost: () => ({ timber: 1 }),
  key: (o) => 'traps' + o.sector,
  preview: () => 'Uses 1 timber. Kills 4 to 7 men in the next attack there, or damages a siege tower. Enemy scouts can find and clear them.',
});

def({
  id: 'clear', side: 'def', cat: 'walls', name: 'Clear the moat', icon: 'shovel', phases: ['night'],
  blurb: 'Militia pull out the brushwood the enemy has thrown into the moat.',
  params: [{ k: 'sector', label: 'Moat', type: 'sector', none: 'There is no brushwood in your moat to clear.', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? 'The enemy holds it' : s.moat.depth >= s.moat.start ? 'Nothing to clear' : false, detail: `Depth ${s.moat.depth.toFixed(1)} of ${s.moat.start}` })) }],
  key: (o) => 'clear' + o.sector,
  preview: () => 'Restores 0.45 of the moat\u2019s depth. This happens after any filling the enemy does tonight.',
});

def({
  id: 'battery', side: 'def', cat: 'arms', name: 'Tower mangonel', icon: 'catapult',
  blurb: 'The mangonel on a great tower shoots at an enemy engine facing one of the two walls next to it.',
  params: [
    { k: 'tower', label: 'From', type: 'choice', none: 'You don\u2019t have a great tower.', options: (v) => v.towers.map((t, i) => opt(i, TOWER_NAMES[i], { disabled: !t.great ? 'Not a great tower' : t.hp <= 0 ? 'Destroyed' : false })).filter((o) => v.towers[o.value].great) },
    { k: 'engine', label: 'Target', type: 'choice', none: 'No enemy engine is in range of your great tower.', options: (v, o) => {
      if (o.tower == null) return [];
      const near = sectorsOfTower(o.tower);
      return v.engines.filter((e) => near.includes(e.sector)).map((e) => opt(e.id, engineLabel(e), { detail: `Strength ${Math.ceil(e.hp)} of ${e.max}` }));
    } },
  ],
  key: (o) => 'battery' + o.tower,
  check: (v, o) => (v.engines.some((e) => e.id === o.engine) ? null : 'There is no enemy engine in range.'),
  preview: (v) => `A ${v.phase === 'night' ? '30' : '50'}% chance to hit, doing 4 damage. Engines are destroyed when their strength reaches 0.`,
});

def({
  id: 'sally', side: 'def', cat: 'arms', name: 'Sally out', icon: 'sword',
  blurb: 'Soldiers from the reserve ride out to burn an enemy engine, wreck a tunnel entrance or raid the supply camp, then come back.',
  params: [
    { k: 'exit', label: 'Out through', type: 'choice', none: 'There is no way out of the castle.', options: (v) => {
      const g = v.sectors.find((s) => s.gate);
      const p = v.sectors.find((s) => s.postern);
      return [
        opt('gate', 'The gate', { disabled: !g || g.captured ? 'The enemy holds it' : false, detail: g ? `In the ${SECTOR_NAMES[g.id]} wall.` : '' }),
        opt('postern', 'The postern', { disabled: !p || p.captured ? 'The enemy holds it' : false, detail: p ? `In the ${SECTOR_NAMES[p.id]} wall. Using it shows the enemy where it is.` : '' }),
      ];
    } },
    { k: 'target', label: 'Target', type: 'choice', options: (v) => {
      const out = v.engines.map((e) => opt('e:' + e.id, engineLabel(e), { detail: 'Burn it' }));
      for (const t of v.tunnelsKnown || []) out.push(opt('t:' + t.id, `Tunnel toward the ${sectorName(t.sector)}`, { detail: 'Wreck it from the entrance' }));
      out.push(opt('camp', 'The supply camp', { detail: 'Burn some of their food and pitch' }));
      if (v.foe && v.foe.foraging) out.push(opt('foragers', 'The foraging party', { detail: 'Catch them out in the fields' }));
      return out;
    } },
    { k: 'troops', label: 'Soldiers', type: 'count', min: () => 6, max: (v, o, ctx) => remain(v, 'def', ctx, 'soldiers'), def: 12 },
  ],
  uses: (v, o) => ({ soldiers: o.troops || 0 }),
  key: (o) => 'sally' + o.target,
  preview: (v, o) => {
    const n = o.troops || 0;
    const f = v.me.commander === 'firebrand' ? 1.3 : 1;
    return `${v.phase === 'night' ? 'At night your riders are half as strong again.' : 'By day the enemy sees you coming, so sallies are much weaker.'} Enemy pickets near the target make it harder. If it fails, many riders don\u2019t come back.`;
  },
});

def({
  id: 'retake', side: 'def', cat: 'arms', name: 'Retake a wall', icon: 'shield',
  blurb: 'Send the reserve to win back a wall the enemy has taken.',
  params: [
    { k: 'sector', label: 'Wall', type: 'sector', none: 'The enemy doesn\u2019t hold any of your walls.', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? false : 'You still hold it', detail: s.captured ? `${s.lodgement} enemy hold it` : '' })) },
    { k: 'troops', label: 'Soldiers', type: 'count', min: () => 6, max: (v, o, ctx) => remain(v, 'def', ctx, 'soldiers'), def: 15 },
    { k: 'militia', label: 'Militia', type: 'count', min: () => 0, max: (v, o, ctx) => remain(v, 'def', ctx, 'militia'), def: 0 },
  ],
  uses: (v, o) => ({ soldiers: o.troops || 0, militia: o.militia || 0 }),
  key: (o) => 'retake' + o.sector,
  preview: (v, o) => {
    const s = v.sectors[o.sector];
    if (!s) return '';
    const D = ((o.troops || 0) * 1.6 + (o.militia || 0) * 0.8) * (0.75 + v.morale.def / 200);
    const A = s.lodgement * 1.2;
    return `You have ${oddsWord(D / Math.max(1, A))} of driving out the ${s.lodgement} men holding it.`;
  },
});

def({
  id: 'listen', side: 'def', cat: 'mine', name: 'Listening post', icon: 'ear',
  blurb: 'Set men to listen for digging under one wall. Without one, you can\u2019t find enemy tunnels until they collapse your wall.',
  params: [{ k: 'sector', label: 'Under', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.listen ? 'Already has one' : s.captured ? 'The enemy holds it' : !TERRAIN[s.terrain].tunnel ? 'No one can tunnel here' : false })) }],
  key: (o) => 'listen' + o.sector,
  preview: (v) => {
    const max = v.me.upgrades.bowls ? 3 : 2;
    const n = v.sectors.filter((s) => s.listen).length;
    return n >= max ? `You already have ${max} listening posts, so your oldest one moves here.` : `This is listening post ${n + 1} of ${max}. It stays until you move it.`;
  },
});

const tunnelOpts = (v, filter) => (v.tunnelsKnown || []).map((t) => opt(t.id, `Toward the ${sectorName(t.sector)}`, { detail: `${t.stage === 'digging' ? 'Still on its way' : t.stage === 'wall' ? 'Already under the wall' : 'Already under the courtyard'}`, disabled: filter ? filter(t) : false }));

def({
  id: 'countermine', side: 'def', cat: 'mine', name: 'Counter-mine', icon: 'pick',
  blurb: 'Militia dig into an enemy tunnel you have found and fight the sappers. If they win, the tunnel is destroyed.',
  params: [
    { k: 'tunnel', label: 'Tunnel', type: 'choice', none: 'You haven\u2019t found an enemy tunnel.', options: (v) => tunnelOpts(v) },
    { k: 'troops', label: 'Militia', type: 'count', min: () => 4, max: (v, o, ctx) => remain(v, 'def', ctx, 'militia'), def: 8 },
  ],
  uses: (v, o) => ({ militia: o.troops || 0 }),
  key: (o) => 'countermine' + o.tunnel,
  check: (v, o) => ((v.tunnelsKnown || []).some((t) => t.id === o.tunnel) ? null : 'You haven\u2019t found that tunnel.'),
  preview: () => 'Send more militia than there are sappers to be confident of winning. If you lose, the enemy learns you know about the tunnel.',
});

def({
  id: 'smoke', side: 'def', cat: 'mine', name: 'Smoke the tunnel', icon: 'smoke',
  blurb: 'Pour burning pitch into an enemy tunnel you have found. It kills sappers and sets the tunnel back.',
  params: [{ k: 'tunnel', label: 'Tunnel', type: 'choice', none: 'You haven\u2019t found an enemy tunnel.', options: (v) => tunnelOpts(v) }],
  cost: () => ({ oil: 1 }),
  key: (o) => 'smoke' + o.tunnel,
  check: (v, o) => ((v.tunnelsKnown || []).some((t) => t.id === o.tunnel) ? null : 'You haven\u2019t found that tunnel.'),
  preview: () => 'Uses 1 oil. Kills about 40% of the sappers and undoes some of their digging. The tunnel survives.',
});

def({
  id: 'flood', side: 'def', cat: 'mine', name: 'Flood the tunnel', icon: 'wave',
  blurb: 'Let the moat into an enemy tunnel you have found. Only works where the moat holds water.',
  params: [{ k: 'tunnel', label: 'Tunnel', type: 'choice', none: 'You haven\u2019t found an enemy tunnel under a wet moat.', options: (v) => tunnelOpts(v, (t) => {
    const s = v.sectors[t.sector];
    return !s.moat.wet ? 'This moat is dry' : s.moat.depth < 0.5 ? 'The moat has been filled in' : false;
  }) }],
  key: (o) => 'flood' + o.tunnel,
  check: (v, o) => ((v.tunnelsKnown || []).some((t) => t.id === o.tunnel) ? null : 'You haven\u2019t found that tunnel.'),
  preview: () => 'Destroys the tunnel completely and drowns half the sappers in it.',
});

def({
  id: 'works', side: 'def', cat: 'keep', name: 'Masons\u2019 projects', icon: 'hammer',
  blurb: 'Start a bigger building project. The masons work on one project at a time.',
  params: [
    { k: 'item', label: 'Work', type: 'choice', none: 'The masons can\u2019t start anything right now.', options: (v, o, ctx) => Object.entries(WORKS).map(([k, w]) => {
      let dis = false;
      if (!w.target && (v.me.upgrades[k] || v.me.works.some((q) => q.item === k))) dis = 'Already built';
      if (k === 'portcullis' && v.sectors.some((s) => s.gate && s.portcullis > 0)) dis = 'Already built';
      for (const [r, n] of Object.entries(w.cost)) if (stockLeft(v, 'def', ctx, r) < n) dis = dis || `Needs ${n} ${r}`;
      return opt(k, w.name, { disabled: dis, detail: `${costText(w.cost) || 'Free'}. ${w.time} phase${w.time > 1 ? 's' : ''}. ${w.note}` });
    }) },
    { k: 'sector', label: 'Wall', type: 'sector', when: (v, o) => WORKS[o.item] && WORKS[o.item].target === 'sector', options: (v, o) => v.sectors.map((s, i) => {
      let dis = s.captured ? 'The enemy holds it' : false;
      if (o.item === 'machicolations' && s.wall.hoard === 2) dis = 'Already built';
      if (o.item === 'retrench' && s.retrench) dis = 'Already built';
      return opt(i, sectorName(i), { disabled: dis });
    }) },
    { k: 'tower', label: 'Tower', type: 'choice', when: (v, o) => o.item === 'greattower', options: (v) => v.towers.map((t, i) => opt(i, TOWER_NAMES[i], { disabled: t.great ? 'Already a great tower' : t.hp <= 0 ? 'Destroyed' : false })) },
  ],
  cost: (v, o) => (WORKS[o.item] ? { ...WORKS[o.item].cost } : {}),
  key: () => 'works',
  check: (v, o) => {
    if (v.me.works.length >= 1) return 'The masons are already busy.';
    const w = WORKS[o.item];
    if (!w) return 'Choose a project.';
    if (w.target === 'sector' && o.sector == null) return 'Choose a wall.';
    if (w.target === 'tower' && o.tower == null) return 'Choose a tower.';
    return null;
  },
  preview: (v, o) => {
    const w = WORKS[o.item];
    if (!w) return '';
    const t = Math.max(1, w.time - (v.me.commander === 'architect' ? 1 : 0));
    return `Finished in ${t} phase${t > 1 ? 's' : ''}.`;
  },
});

def({
  id: 'rider', side: 'def', cat: 'intrigue', name: 'Send a rider', icon: 'horse', phases: ['night'],
  blurb: 'Send a rider to hurry the relief army. If he gets past the enemy, relief arrives a day sooner. It can be hurried by two days at most.',
  params: [{ k: 'sector', label: 'Leave past', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? 'The enemy holds it' : false })) }],
  key: () => 'rider',
  check: (v) => (v.reliefShift >= 2 ? 'Relief can\u2019t come any sooner.' : null),
  preview: (v) => `Enemy pickets catch most riders who pass them. Choose a wall you think they aren\u2019t watching.${v.weather === 'fog' ? ' The fog will help him.' : ''}`,
});

def({
  id: 'scouts', side: 'def', cat: 'intrigue', name: 'Send scouts', icon: 'eye', phases: ['night'],
  blurb: 'Send scouts out at night. They find any tunnel being dug toward that wall and learn what the enemy is building in the workshop.',
  params: [{ k: 'sector', label: 'Outside', type: 'sector', options: (v) => v.sectors.map((s, i) => opt(i, sectorName(i), { disabled: s.captured ? 'The enemy holds it' : false })) }],
  key: (o) => 'scouts' + o.sector,
  preview: () => 'Enemy pickets outside that wall may catch them.',
});

def({
  id: 'vigil', side: 'def', cat: 'intrigue', name: 'Watch for traitors', icon: 'mask',
  blurb: 'Keep a close watch on the gates and stores. If the enemy has bribed someone inside, you may catch them.',
  key: () => 'vigil',
  preview: () => 'A 40% chance to catch a traitor, if there is one. Also makes enemy bribes this phase much less likely to work.',
});

def({
  id: 'rallyD', side: 'def', cat: 'keep', name: 'Rally the garrison', icon: 'horn',
  blurb: 'Lift the garrison\u2019s spirits with speeches, prayers and a ration of wine. Costs 3 food. Once a day.',
  cost: () => ({ food: 3 }),
  key: () => 'rallyD',
  check: (v) => (v.me.rallyDay === v.day ? 'Already done today.' : null),
  preview: (v) => {
    let n = 4;
    if (v.town.some((b) => b.type === 'chapel' && !b.destroyed)) n += 2;
    if (v.me.commander === 'stalwart') n += 3;
    return `+${n} morale for 3 food. At 0 morale the garrison surrenders.`;
  },
});

def({
  id: 'quarantine', side: 'def', cat: 'keep', name: 'Quarantine the sick', icon: 'cross',
  blurb: 'Keep the sick apart in the chapel or infirmary, so fewer men fall ill.',
  key: () => 'quarantine',
  check: (v) => {
    const chapel = v.town.some((b) => b.type === 'chapel' && !b.destroyed);
    if (!chapel && !v.me.upgrades.infirmary) return 'You need the chapel or an infirmary.';
    if (v.me.sick <= 0.005) return 'No one is sick.';
    return null;
  },
  preview: (v) => `Cures ${v.me.upgrades.infirmary ? 12 : 6}% of the garrison now and slows the spread at the next dawn.`,
});

def({
  id: 'levy', side: 'def', cat: 'keep', name: 'Arm the townsfolk', icon: 'pitchfork',
  blurb: 'Give spears to 10 townsfolk. They join the reserve as militia. Costs 3 morale, and you can do it three times.',
  key: () => 'levy',
  check: (v) => (v.me.levies >= 3 ? 'There is no one left to arm.' : null),
  preview: (v) => `You can do this ${3 - v.me.levies} more time${3 - v.me.levies === 1 ? '' : 's'}.`,
});

def({
  id: 'demolish', side: 'def', cat: 'keep', name: 'Tear down a building', icon: 'pickaxe',
  blurb: 'Pull down a building for its stone and timber. You lose whatever the building did for you.',
  params: [{ k: 'building', label: 'Building', type: 'choice', none: 'There are no buildings left to tear down.', options: (v) => v.town.filter((b) => !b.destroyed).map((b) => opt(b.id, `${BUILDINGS[b.type].name} (${SECTOR_NAMES[b.sector]})`, { detail: BUILDINGS[b.type].note })) }],
  key: (o) => 'demolish' + o.building,
  preview: () => '+4 timber and +3 stone.',
});

export function costText(c) {
  return Object.entries(c).map(([k, n]) => `${n} ${k}`).join(', ');
}

// ---------------------------------------------------------------- menus & validation
export function actionsFor(role) {
  return Object.values(ACTIONS).filter((a) => a.side === role);
}

export function paramList(a, v, o) {
  return a.params.filter((p) => !p.when || p.when(v, o));
}

// Fill in defaults for an order being built on a phone or by a bot.
export function completeOrder(v, role, o, ctx = {}) {
  const a = ACTIONS[o.id];
  const out = { ...o };
  // twice: a choice can reveal a further parameter (a work that needs a wall)
  for (let pass = 0; pass < 2; pass++) for (const p of paramList(a, v, out)) {
    if (p.type === 'count') {
      const max = p.max(v, out, ctx);
      const min = p.min ? p.min(v, out, ctx) : 0;
      if (out[p.k] == null) out[p.k] = Math.max(min, Math.min(max, p.def ?? min));
      out[p.k] = Math.max(Math.min(out[p.k], max), Math.min(min, max));
    } else if (out[p.k] == null) {
      const open = p.options(v, out, ctx).filter((x) => !x.disabled);
      if (!open.length) continue;
      // prefer the first choice that leaves a valid order (a wall that actually needs repairing)
      let pick = open[0].value;
      if (open.length > 1 && !ctx.trial) {
        for (const x of open) {
          const trial = completeOrder(v, role, { ...out, [p.k]: x.value }, { ...ctx, trial: true });
          if (!checkOrder(v, role, trial, ctx)) {
            pick = x.value;
            break;
          }
        }
      }
      out[p.k] = pick;
    }
  }
  return out;
}

function engineCount(list) {
  const n = {};
  for (const e of list) n[e.type] = (n[e.type] || 0) + 1;
  return Object.entries(n).map(([t, k]) => (k === 1 ? 'a ' : k + ' ') + ENGINES[t].name.toLowerCase() + (k === 1 ? '' : 's')).join(', ').replace(/^a /, 'A ').replace(/^(\d)/, '$1');
}

const sentence = (t) => (/[.!?]$/.test(t) ? t : t + '.');

export function checkOrder(v, role, o, ctx = {}) {
  const a = ACTIONS[o.id];
  if (!a || a.side !== role) return 'Unknown order.';
  if (!a.phases.includes(v.phase)) return a.phases[0] === 'night' ? 'Only at night.' : 'Only by day.';
  for (const p of paramList(a, v, o)) {
    const val = o[p.k];
    if (p.type === 'count') {
      const max = p.max(v, o, ctx);
      const min = p.min ? p.min(v, o, ctx) : 0;
      if (!Number.isFinite(val) || val < min || val > max) {
        if (max < min) return `You need at least ${min} ${p.label.toLowerCase()} for this.`;
        return `${p.label}: choose between ${min} and ${max}.`;
      }
    } else {
      const opts = p.options(v, o, ctx);
      const ch = opts.find((x) => x.value === val);
      if (!ch) {
        if (p.none) return p.none;
        const reasons = [...new Set(opts.map((x) => x.disabled).filter((x) => typeof x === 'string'))];
        return opts.length && reasons.length === 1 ? sentence(reasons[0]) : 'This order isn\u2019t possible right now.';
      }
      if (ch.disabled) return typeof ch.disabled === 'string' ? sentence(ch.disabled) : 'That choice isn\u2019t possible right now.';
    }
  }
  if (a.check) {
    const err = a.check(v, o, ctx);
    if (err) return err;
  }
  // stock
  const { cost } = usedBy(v, role, [...(ctx.orders || []).filter((_, i) => i !== (ctx.index ?? -1)), o]);
  for (const [k, n] of Object.entries(cost)) if (n > (v.me[k] || 0) + 1e-9) return `Not enough ${k}.`;
  return null;
}

export function validateOrders(v, role, orders) {
  const errors = [];
  const ok = [];
  const keys = new Set();
  if (!Array.isArray(orders)) return { ok: [], errors: ['No orders.'] };
  for (const raw of orders.slice(0, v.cp)) {
    const o = { ...raw };
    const a = ACTIONS[o.id];
    if (!a) {
      errors.push('Unknown order.');
      continue;
    }
    const key = a.key ? a.key(o) : o.id;
    if (keys.has(key)) {
      errors.push(`${a.name}: you\u2019ve already given that order.`);
      continue;
    }
    const err = checkOrder(v, role, o, { orders: ok, index: -1 });
    if (err) {
      errors.push(`${a.name}: ${err}`);
      continue;
    }
    keys.add(key);
    ok.push(o);
  }
  return { ok, errors };
}

export function orderSummary(v, o) {
  const a = ACTIONS[o.id];
  if (!a) return '';
  const bits = [];
  for (const p of paramList(a, v, o)) {
    if (p.type === 'count') bits.push(`${o[p.k]} ${p.label.toLowerCase()}`);
    else {
      const ch = p.options(v, o, {}).find((x) => x.value === o[p.k]);
      if (ch) bits.push(ch.label);
    }
  }
  return bits.join(', ');
}

export { SECTOR_COUNT };
