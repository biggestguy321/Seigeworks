// Random legal orders from every menu, many games: looks for crashes and broken invariants.
import { createGame, applySetup, viewFor, submitOrders, resolvePhase, botSetup, actionsFor, completeOrder, checkOrder, paramList, MAPS } from '../js/engine/index.js';
let seed = 1;
const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(R() * a.length)];
const used = {};
let games = 0, phases = 0;
for (const map of Object.keys(MAPS)) {
  for (let g = 0; g < 120; g++) {
    games++;
    const st = createGame({ map }, 'fz' + g + map);
    for (const r of ['def', 'att']) applySetup(st, r, botSetup(st, r, g * 13 + (r === 'att' ? 1 : 2), g));
    let guard = 0;
    while (st.status !== 'over' && guard++ < 70) {
      for (const role of ['att', 'def']) {
        const v = viewFor(st, role);
        const orders = [];
        const acts = actionsFor(role).filter((a) => a.phases.includes(v.phase));
        for (let tries = 0; tries < 30 && orders.length < v.cp; tries++) {
          const a = pick(acts);
          const o = { id: a.id };
          // random choices for every parameter
          for (let pass = 0; pass < 3; pass++) for (const p of paramList(a, v, o)) {
            if (o[p.k] != null) continue;
            if (p.type === 'count') {
              const max = p.max(v, o, { orders }), min = p.min ? p.min(v, o, { orders }) : 0;
              o[p.k] = Math.max(min, Math.min(max, Math.floor(min + R() * (max - min + 1))));
            } else {
              const ok = p.options(v, o, { orders }).filter((x) => !x.disabled);
              if (ok.length) o[p.k] = pick(ok).value;
            }
          }
          const full = completeOrder(v, role, o, { orders });
          if (!checkOrder(v, role, full, { orders })) {
            orders.push(full);
            used[a.id] = (used[a.id] || 0) + 1;
          }
        }
        const payload = { orders };
        if (role === 'def' && R() < 0.3) payload.rations = pick(['full', 'half', 'quarter']);
        submitOrders(st, role, payload);
      }
      resolvePhase(st);
      phases++;
      // invariants
      const d = st.def, a = st.att;
      for (const k of ['soldiers', 'archers', 'militia', 'food', 'oil', 'stone', 'timber', 'arrows']) if (!(d[k] >= 0) || !Number.isFinite(d[k])) throw new Error(`def.${k} = ${d[k]} map ${map} game ${g}`);
      for (const k of ['men', 'archers', 'sappers', 'mercs', 'gold', 'timber', 'supplies', 'pitch', 'ladders']) if (!(a[k] >= 0) || !Number.isFinite(a[k])) throw new Error(`att.${k} = ${a[k]} map ${map} game ${g}`);
      for (const p of d.posture) for (const k of ['s', 'a', 'm']) if (p[k] < 0) throw new Error('negative posture');
      for (const k of ['s', 'a', 'm']) if (d.reserve[k] < 0) throw new Error(`negative reserve ${k}=${d.reserve[k]} map ${map} game ${g}`);
      for (const s of st.sectors) if (s.lodgement < 0 || !Number.isFinite(s.wall.hp)) throw new Error('bad sector');
    }
  }
}
console.log('games', games, 'phases', phases);
console.log('orders used:', Object.entries(used).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k}:${n}`).join(' '));
