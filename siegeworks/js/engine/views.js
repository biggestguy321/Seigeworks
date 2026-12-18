// What each screen is allowed to know. The host only ever sends a phone its
// own view, so hidden information never leaves the laptop.
import { SECTOR_COUNT, TERRAIN } from './data.js';
import { clone, defTotals, cpFor } from './state.js';

export const tunnelNeed = (sector) => 6 + sector.moat.start * 0.5;
export const tunnelStage = (sector, t) => {
  const need = tunnelNeed(sector);
  if (t.progress >= need + 3) return 'bailey';
  if (t.progress >= need) return 'wall';
  return 'digging';
};

export function postureStrength(p, sick = 0) {
  return (p.s * 1.6 + p.m * 0.8 + p.a * 1.0) * (1 - sick);
}

export function postureBand(str) {
  if (str < 9) return 0; // thin
  if (str < 18) return 1; // manned
  if (str < 30) return 2; // strong
  return 3; // packed
}
export const BAND_NAMES = ['Thinly held', 'Manned', 'Strongly held', 'Packed'];

function publicSector(s) {
  return {
    id: s.id,
    terrain: s.terrain,
    wall: { ...s.wall },
    moat: { ...s.moat },
    gate: s.gate,
    gateHp: s.gateHp,
    gateMax: s.gateMax,
    portcullis: s.portcullis,
    gateOpen: s.gateOpen,
    postern: s.posternKnown ? s.postern : false,
    captured: s.captured,
    lodgement: s.lodgement,
    store: { ...s.store },
    building: s.building,
  };
}

function publicEngines(state) {
  if (!state.att) return [];
  return state.att.engines.map((e) => ({ ...e }));
}

function bandsFor(state) {
  if (!state.def) return Array(SECTOR_COUNT).fill(1);
  return state.def.posture.map((p) => postureBand(postureStrength(p, state.def.sick)));
}

function base(state, role) {
  return {
    role,
    status: state.status,
    day: state.day,
    phase: state.phase,
    mapId: state.mapId,
    settings: { ...state.settings },
    reliefDay: state.reliefDay - state.reliefShift,
    reliefShift: state.reliefShift,
    weather: state.weather,
    forecast: state.forecast,
    towers: state.towers.map((t) => ({ ...t })),
    keep: { ...state.keep },
    fires: state.fires.map((f) => ({ ...f })),
    engines: publicEngines(state),
    town: Object.entries(state.buildings)
      .filter(([k]) => k !== 'granary' && k !== 'well')
      .map(([k, b]) => ({ id: k, ...b })),
    morale: { att: state.att ? Math.round(state.att.morale) : 0, def: state.def ? Math.round(state.def.morale) : 0 },
    bands: bandsFor(state),
    setupDone: { ...state.setupDone },
    winner: state.winner,
    winReason: state.winReason,
    locked: { att: !!state.orders.att, def: !!state.orders.def },
    foraging: state.att ? state.att.foraging : 0,
  };
}

export function viewFor(state, role) {
  const v = base(state, role);
  if (role === 'public' || !state[role]) {
    v.sectors = state.sectors.map(publicSector);
    v.buildings = {};
    if (state.att && state.def) {
      v.armies = {
        att: { men: state.att.men + state.att.mercs, archers: state.att.archers, sappers: state.att.sappers },
        def: defTotals(state.def),
      };
    }
    return v;
  }
  v.cp = cpFor(state, role);
  v.myOrders = state.orders[role] ? clone(state.orders[role]) : null;
  if (role === 'def') {
    const def = state.def;
    v.me = clone(def);
    v.sectors = state.sectors.map((s) => ({
      ...publicSector(s),
      postern: s.postern,
      retrench: s.retrench,
      traps: s.traps,
      listen: s.listen,
    }));
    v.buildings = { granary: { ...state.buildings.granary }, well: { ...state.buildings.well } };
    v.tunnelsKnown = state.att
      ? state.att.tunnels
          .filter((t) => t.detected)
          .map((t) => ({ id: t.id, sector: t.sector, progress: t.progress, stage: tunnelStage(state.sectors[t.sector], t) }))
      : [];
    const a = state.att;
    if (a) {
      const fuzz = (n) => Math.max(0, Math.round(n / 5) * 5);
      v.foe = {
        commander: a.commander,
        men: fuzz(a.men + a.mercs),
        archers: fuzz(a.archers),
        sappers: fuzz(a.sappers - a.tunnels.reduce((x, t) => x + t.sappers, 0)),
        workshopBusy: a.workshop.length > 0,
        foraging: a.foraging > 0,
        ladders: a.ladders,
        sick: a.sick > 0.15 ? 'rife' : a.sick > 0.05 ? 'some' : 'little',
      };
    }
  } else {
    const att = state.att;
    v.me = clone(att);
    v.known = { ...att.known };
    v.sectors = state.sectors.map((s, i) => {
      const ps = publicSector(s);
      if (att.known.postern && s.postern) ps.postern = true;
      const sc = att.scouted[i];
      if (sc && sc.day === state.day) {
        ps.scout = sc;
      }
      return ps;
    });
    v.buildings = {};
    if (state.def) {
      if (att.known.granary) v.buildings.granary = { ...state.buildings.granary };
      if (att.known.well) v.buildings.well = { ...state.buildings.well };
      const d = state.def;
      const t = defTotals(d);
      const tot = t.s + t.a + t.m;
      v.foe = {
        commander: d.commander,
        garrison: Math.round(tot / 5) * 5,
        sick: d.sick > 0.15 ? 'rife' : d.sick > 0.05 ? 'some' : 'little',
        food: att.flags.foodIntelDay === state.day ? foodBand(state) : null,
      };
    }
  }
  return v;
}

export function foodBand(state) {
  const d = state.def;
  const eat = dailyFood(state);
  const days = eat > 0 ? d.food / eat : 99;
  if (days < 2) return 'starving';
  if (days < 5) return 'tight';
  return 'ample';
}

export function dailyFood(state) {
  const d = state.def;
  const t = defTotals(d);
  const mult = { full: 1, half: 0.55, quarter: 0.3 }[d.rations] || 1;
  let eat = ((t.s + t.a + t.m) / 12 + 2) * mult;
  if (d.commander === 'quartermaster') eat *= 0.75;
  return eat;
}

export function dailySupplies(att) {
  return (att.men + att.mercs + att.archers + att.sappers) / 30;
}

export { TERRAIN };
