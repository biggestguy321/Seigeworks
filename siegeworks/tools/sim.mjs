// Bot-vs-bot balance simulation: node tools/sim.mjs [games] [map] [reliefDay]
import { createGame, applySetup, validateSetup, viewFor, submitOrders, resolvePhase, botSetup, botOrders } from '../js/engine/index.js';

const N = +process.argv[2] || 200;
const maps = process.argv[3] && process.argv[3] !== 'all' ? [process.argv[3]] : ['greenmoor', 'riverbend', 'crag', 'fenwatch'];
const relief = +process.argv[4] || undefined;
const verbose = process.env.V;

function play(map, seed) {
  const st = createGame({ map, ...(relief ? { reliefDay: relief } : {}) }, 'sim' + seed);
  for (const role of ['def', 'att']) {
    const c = botSetup(st, role, seed * 7 + (role === 'att' ? 1 : 2));
    const err = validateSetup(st, role, c);
    if (err) throw new Error(role + ' setup: ' + err + JSON.stringify(c));
    applySetup(st, role, c);
  }
  let guard = 0;
  const kinds = {};
  while (st.status !== 'over' && guard++ < 80) {
    for (const role of ['att', 'def']) {
      const v = viewFor(st, role);
      const p = botOrders(v, role, seed * 1000 + guard * 2 + (role === 'att' ? 1 : 0));
      const r = submitOrders(st, role, p);
      if (r.errors && r.errors.length && verbose) console.log(role, 'rejected', r.errors);
    }
    const evs = resolvePhase(st);
    for (const e of evs) kinds[e.k] = (kinds[e.k] || 0) + 1;
    if (verbose) for (const e of evs) if (e.text) console.log(`[${e.vis}] ${e.text}`);
  }
  return { winner: st.winner, reason: st.winReason, day: st.day, kinds, attMorale: st.att.morale, defMorale: st.def.morale, captured: st.sectors.filter(s => s.captured).length, food: st.def.food };
}

for (const map of maps) {
  let att = 0; const reasons = {}; let days = 0; const kindTot = {}; let caps = 0;
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const r = play(map, i + 1);
    if (r.winner === 'att') att++;
    reasons[r.reason] = (reasons[r.reason] || 0) + 1;
    days += r.day; caps += r.captured;
    for (const k in r.kinds) kindTot[k] = (kindTot[k] || 0) + r.kinds[k];
  }
  console.log(`\n== ${map}: attacker wins ${(100 * att / N).toFixed(1)}%  avg end day ${(days / N).toFixed(1)}  avg walls held at end ${(caps/N).toFixed(2)}  (${Date.now() - t0}ms)`);
  for (const [k, n] of Object.entries(reasons).sort((a, b) => b[1] - a[1])) console.log(`   ${n.toString().padStart(4)}  ${k}`);
  if (process.env.K) console.log('   events/game:', Object.entries(kindTot).map(([k, n]) => `${k}:${(n / N).toFixed(1)}`).join(' '));
}
