// The advisor: a few sensible orders for this moment, each with a reason a new
// player can follow. Uses only what this phone's commander can see.
import {
  SECTOR_NAMES, TOWER_NAMES, TERRAIN, ENGINES, WORKSHOP, ACTIONS, completeOrder, checkOrder, pools, estAttack, estDefense,
  oddsWord, assaultMethods, bombardTargets, tunnelStage, dailyFood, dailySupplies, towerLeftOf, towerRightOf,
} from '../engine/index.js';
import { estKeep } from '../engine/actions.js';
import { botOrders } from '../engine/bots.js';

const W = (s) => `${SECTOR_NAMES[s]} wall`;
const ringDist = (a, b) => {
  const d = Math.abs(a - b) % 6;
  return Math.min(d, 6 - d);
};

export function attFocus(v) {
  const w = Array(6).fill(0);
  for (const e of v.engines) w[e.sector] += e.type === 'trebuchet' ? 3 : e.type === 'siegetower' ? 2 : 1;
  let best = -1, at = 0;
  w.forEach((x, i) => {
    if (!v.sectors[i].captured && x > best) {
      best = x;
      at = i;
    }
  });
  return at;
}

export function defThreat(v) {
  return v.sectors.map((s) => {
    if (s.captured) return 0;
    let x = (1 - s.wall.hp / s.wall.max) * 5 + (s.wall.breached ? 8 : 0);
    if (s.gate && s.gateOpen) x += 8;
    if (s.moat.depth <= 0.25 && TERRAIN[s.terrain].fillable) x += 1.5;
    for (const e of v.engines) if (e.sector === s.id) x += e.type === 'siegetower' ? 1 + e.step * 3 : e.type === 'trebuchet' ? 2 : e.type === 'ram' ? 3 : 1;
    for (const t of v.tunnelsKnown || []) if (t.sector === s.id) x += 4;
    for (const n of [(s.id + 1) % 6, (s.id + 5) % 6]) if (v.sectors[n].captured) x += 3;
    return x;
  });
}

// Opening words for the first phases, so a new player knows what the phase is for.
export function phaseIntro(v, role) {
  const first = v.day === 1;
  if (role === 'att') {
    const f = attFocus(v);
    if (first && v.phase === 'day') return `The first day. Your engines face the ${W(f)}. A good start is to bombard that wall, fill the moat in front of it and keep the workshop busy. A tunnel toward a different wall forces the defender to spread out.`;
    if (first) return 'Night. Your engines hit less often in the dark, and the defender will try to send riders out to hurry the relief army. Put pickets where riders might leave, and scout the wall you plan to attack.';
    if (v.day === 2 && v.phase === 'day') return 'Keep attacking one wall until it breaks. When a way in opens, attack through it, with an arrow storm on the same wall and a feint at another wall to draw the reserve away.';
    return null;
  }
  const t = defThreat(v);
  const top = t.indexOf(Math.max(...t));
  if (first && v.phase === 'day') return `The enemy is camped facing the ${W(top)}. Move men to that wall and strengthen it while you have time. Every day you hold out brings the relief army closer.`;
  if (first) return 'Night is the defender\u2019s best time. Repairs restore twice as much, riders can slip out to hurry the relief army, and sallies are strongest.';
  if (v.day === 2 && v.phase === 'day') return 'Watch where the enemy engines are and where the moat is being filled. That is where the attack will come. Prepare boiling oil there when an assault looks likely.';
  return null;
}

// returns [{ kind:'order'|'tip', order?, act?, value?, title, why, icon }]
export function advise(v, role, draft) {
  const out = [];
  const orders = draft.orders.slice();
  const tryAdd = (o, title, why) => {
    if (orders.length >= v.cp) return false;
    const a = ACTIONS[o.id];
    if (!a || !a.phases.includes(v.phase)) return false;
    const ctx = { orders, index: -1 };
    const full = completeOrder(v, role, o, ctx);
    const key = a.key ? a.key(full) : full.id;
    if ([...orders].some((x) => (ACTIONS[x.id].key ? ACTIONS[x.id].key(x) : x.id) === key)) return false;
    if (checkOrder(v, role, full, ctx)) return false;
    orders.push(full);
    out.push({ kind: 'order', order: full, title, why, icon: a.icon });
    return true;
  };
  if (role === 'att') adviseAtt(v, tryAdd, out);
  else adviseDef(v, draft, tryAdd, out);
  // quiet moment: fill the remaining slots with what the computer player would do
  if (orders.length < v.cp - 1) {
    const bot = botOrders(role === 'def' ? { ...v, me: { ...v.me, posture: draft.posture || v.me.posture } } : v, role, v.day * 31 + (v.phase === 'night' ? 7 : 0));
    for (const o of bot.orders) {
      const a = ACTIONS[o.id];
      tryAdd(o, a.name + (o.sector != null && a.params[0] && a.params[0].type === 'sector' ? ` (${SECTOR_NAMES[o.sector]})` : ''), a.blurb);
    }
  }
  return out;
}

function adviseAtt(v, tryAdd, out) {
  const me = v.me;
  const night = v.phase === 'night';
  const focus = attFocus(v);
  const sec = v.sectors[focus];
  const free = pools(v, 'att');
  const held = v.sectors.filter((s) => s.captured);

  // the keep
  if (held.length) {
    const lodged = held.reduce((x, s) => x + s.lodgement, 0);
    const n = Math.max(0, free.men - 10);
    const odds = estKeep(v, n + lodged);
    if (odds > 1.05) tryAdd({ id: 'storm', troops: n }, 'Storm the keep', `You hold a wall and have ${oddsWord(odds)} of taking the keep. If it falls, you win.`);
    else if (v.keep.hp > 6) {
      const s = v.engines.find((e) => !e.moving && (e.type === 'trebuchet' || v.sectors[e.sector].captured));
      if (s) tryAdd({ id: 'bombard', sector: s.sector, ammo: 'stone', target: 'keep' }, 'Bombard the keep', `The keep is still too strong to storm (strength ${Math.ceil(v.keep.hp)} of ${v.keep.max}). Every hit makes storming it easier.`);
    }
  }
  // assaults through an open way in
  let bestAssault = null;
  for (const s of v.sectors) {
    if (s.captured) continue;
    for (const m of assaultMethods(v, s.id)) {
      if (m.disabled || m.value === 'reinforce' || m.value === 'ladders') continue;
      const troops = Math.max(5, Math.min(free.men - 10, m.value === 'tunnel' ? 25 : 70));
      if (troops < 15) continue;
      const r = estAttack(v, s.id, m.value, troops) / estDefense(v, s.id, m.value);
      if (!bestAssault || r > bestAssault.r) bestAssault = { s: s.id, m: m.value, troops, r, label: m.label };
    }
  }
  if (bestAssault && bestAssault.r > 0.95) {
    const how = { tower: 'from your siege tower', breach: 'through the breach', gate: 'through the broken gate', tunnel: 'up through your tunnel', postern: 'through the postern' }[bestAssault.m];
    if (tryAdd({ id: 'assault', sector: bestAssault.s, method: bestAssault.m, troops: bestAssault.troops }, `Attack the ${W(bestAssault.s)} ${how}`, `You have ${oddsWord(bestAssault.r)} of taking it, judging by what you can see. Holding a wall lets you attack the keep.`)) {
      if (me.archers >= 10) tryAdd({ id: 'volley', sector: bestAssault.s, troops: Math.min(me.archers, 40) }, `Arrow storm on the ${W(bestAssault.s)}`, 'Keeps their archers\u2019 heads down during your assault, so fewer of your men are hit.');
      const far = v.sectors.find((s) => !s.captured && ringDist(s.id, bestAssault.s) >= 2);
      if (far && free.men > bestAssault.troops + 20) tryAdd({ id: 'feint', sector: far.id, troops: 15 }, `Feint at the ${W(far.id)}`, 'A fake attack there may draw the reserve in the keep away from your real attack.');
    }
  }
  // bombard the focus wall
  const shooters = v.engines.filter((e) => !e.moving && e.sector === focus && (e.type === 'trebuchet' || (e.type === 'mangonel' && TERRAIN[sec.terrain].mangonel)));
  if (shooters.length && (!night || shooters.some((e) => e.type === 'trebuchet'))) {
    if (sec.wall.hoard === 1 && sec.wall.hoardHp > 0 && me.pitch >= shooters.length) tryAdd({ id: 'bombard', sector: focus, ammo: 'fire', target: 'hoard' }, `Fire pots at the hoardings on the ${W(focus)}`, 'The hoardings make ladder and tower assaults there 25% harder. Burn them before you attack.');
    else if (!sec.wall.breached) tryAdd({ id: 'bombard', sector: focus, ammo: 'stone', target: 'wall' }, `Bombard the ${W(focus)}`, `Wall strength ${Math.ceil(sec.wall.hp)} of ${sec.wall.max}. At 0 the wall is breached and your men can attack through the gap.${night ? ' Engines hit only about half as often at night.' : ''}`);
    else tryAdd({ id: 'bombard', sector: focus, ammo: 'scatter', target: 'wall' }, `Scatter shot on the ${W(focus)}`, 'The wall is already breached. Rubble kills the defenders waiting to hold the gap.');
  }
  // siege tower and ram
  for (const e of me.engines) {
    if (e.moving) continue;
    const s = v.sectors[e.sector];
    if (e.type === 'siegetower' && e.step < 3) {
      if (e.step >= 2 && s.moat.depth > 0.25) tryAdd({ id: 'fill', sector: e.sector, troops: Math.min(free.sappers, 12) }, `Fill the moat at the ${W(e.sector)}`, 'Your siege tower is at the edge of the moat. It can only cross once the moat is filled.');
      tryAdd({ id: 'push', engine: e.id }, 'Push the siege tower forward', `It moves one stage each time and is ${['in camp', 'in the field', 'at the edge of the moat', 'against the wall'][e.step]} now. Once it is against the wall, up to 30 men can attack from it.`);
    }
    if (e.type === 'ram' && s.gate && !s.gateOpen) {
      if (s.moat.depth > 0.25) tryAdd({ id: 'fill', sector: e.sector, troops: Math.min(free.sappers, 12) }, 'Fill the moat in front of the gate', 'Your ram can\u2019t reach the gate until the moat there is filled.');
      else tryAdd({ id: 'ram', engine: e.id }, 'Ram the gate', `The gate has ${Math.ceil(s.gateHp)} strength left. Once it breaks, your men can attack through it.`);
    }
  }
  if (sec.moat.depth > 0.25 && TERRAIN[sec.terrain].fillable && !night && me.engines.some((e) => e.type === 'siegetower')) tryAdd({ id: 'fill', sector: focus, troops: Math.min(free.sappers, 12) }, `Fill the moat at the ${W(focus)}`, 'Siege towers need a filled moat, and ladders do better across one. It usually takes two or three fillings.');
  // tunnels
  for (const t of me.tunnels) {
    const st = tunnelStage(v.sectors[t.sector], t);
    if (st !== 'digging' && !v.sectors[t.sector].wall.breached) tryAdd({ id: 'props', tunnel: t.id }, `Collapse the ${W(t.sector)}`, 'Your tunnel has reached the wall. Burning the props holding it up brings the wall down, usually leaving a breach.');
  }
  if (!me.tunnels.length && free.sappers >= 8) {
    const cands = v.sectors.filter((s) => !s.captured && TERRAIN[s.terrain].tunnel > 0 && s.id !== focus).sort((a, b) => ringDist(a.id, focus) - ringDist(b.id, focus));
    if (cands[0]) tryAdd({ id: 'dig', sector: cands[0].id, troops: Math.min(free.sappers, 10) }, `Dig a tunnel toward the ${W(cands[0].id)}`, 'The defender only finds out if they have a listening post under that wall. The sappers keep digging every phase on their own.');
  }
  // workshop
  if (me.workshop.length < (me.upgrades.secondshop ? 2 : 1)) {
    const hasTower = me.engines.some((e) => e.type === 'siegetower');
    if (!hasTower && TERRAIN[sec.terrain].tower && me.timber >= 14) tryAdd({ id: 'build', item: 'siegetower', sector: focus }, 'Build a siege tower', 'The surest way onto a wall that isn\u2019t breached. It takes four phases (two days) to build.');
    else if (me.ladders < 6) tryAdd({ id: 'build', item: 'ladders' }, 'Build ladders', 'You are short of ladders. Each one lets six men climb the wall.');
    else if (!me.upgrades.counterweight && me.gold >= 10) tryAdd({ id: 'build', item: 'counterweight' }, 'Build counterweights', 'Your trebuchets hit harder and miss less for the rest of the siege.');
    else if (!me.upgrades.wethides) tryAdd({ id: 'build', item: 'wethides' }, 'Build wet hides', 'Fire does half as much damage to your engines, so boiling oil and sallies hurt them less.');
  }
  // night business
  if (night) {
    const gate = v.sectors.find((s) => s.gate);
    tryAdd({ id: 'pickets', sector: gate ? gate.id : focus }, `Post pickets outside the ${W(gate ? gate.id : focus)}`, 'At night the defender sends riders to hurry the relief army. Pickets catch riders and help fight off sallies.');
    tryAdd({ id: 'scout', sector: focus }, `Scout the ${W(focus)}`, 'Find out exactly how many defenders are on it, and clear any traps in front of it.');
    if (!me.traitor && me.gold >= 16) tryAdd({ id: 'bribe' }, 'Bribe a guard', 'A traitor tells you a secret every morning and can poison the well or burn the granary.');
  }
  // camp
  if (me.supplies < dailySupplies(me) * 3 && !me.foraging) tryAdd({ id: 'forage', troops: 20 }, 'Forage', 'Supplies are running low. If they run out, morale falls and men desert.');
  if (me.morale < 50 && me.gold >= 6) tryAdd({ id: 'rally' }, 'Rally the army', 'Morale is low, which makes every assault weaker. At 0 your army gives up.');
}

function adviseDef(v, draft, tryAdd, out) {
  const me = v.me;
  const night = v.phase === 'night';
  const th = defThreat(v);
  const order = th.map((t, i) => [t, i]).filter(([, i]) => !v.sectors[i].captured).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  const top = order[0];
  const sec = v.sectors[top];
  // free tips first: garrison and rations
  const p = draft.posture[top];
  const avg = draft.posture.reduce((x, q) => x + q.s + q.a + q.m, 0) / 6;
  if (th[top] > 1.5 && p.s + p.a + p.m < avg * 1.6) out.push({ kind: 'tip', act: 'preset', value: 'threat', title: `Move men toward the ${W(top)}`, why: 'The enemy is gathering there. This moves more of the garrison to the walls that look most at risk. It doesn\u2019t use an order.', icon: 'people' });
  const eat = dailyFood({ def: { ...me, rations: draft.rations } });
  const daysLeft = v.reliefDay - v.day + 1;
  if (draft.rations === 'full' && me.food / Math.max(0.1, eat) < daysLeft - 3) out.push({ kind: 'tip', act: 'rations', value: 'half', title: 'Go on half rations', why: `At full rations your food lasts ${Math.floor(me.food / eat)} days, but relief is ${daysLeft - 1} days away. Half rations make it last longer but cost 2 morale a day.`, icon: 'food' });
  // emergencies
  for (const s of v.sectors) if (v.fires.some((f) => f.sector === s.id && f.side === 'def')) tryAdd({ id: 'douse', sector: s.id }, `Fight the fires at the ${W(s.id)}`, 'Fires grow every phase until they are put out. A burning storehouse may be your granary.');
  for (const t of v.tunnelsKnown || []) {
    const s = v.sectors[t.sector];
    if (s.moat.wet && s.moat.depth >= 0.5) tryAdd({ id: 'flood', tunnel: t.id }, `Flood the tunnel toward the ${W(t.sector)}`, 'Your moat holds water there. Letting it in destroys the tunnel completely.');
    else tryAdd({ id: 'countermine', tunnel: t.id, troops: Math.min(12, me.reserve.m) }, `Counter-mine the tunnel toward the ${W(t.sector)}`, 'Send militia into their tunnel to fight the sappers. If they win, the tunnel is destroyed before it can bring your wall down.');
  }
  for (const s of v.sectors) if (s.captured && me.reserve.s * 1.5 > s.lodgement * 1.3) tryAdd({ id: 'retake', sector: s.id, troops: Math.max(6, me.reserve.s - 2) }, `Retake the ${W(s.id)}`, `Only ${s.lodgement} enemy hold it. Drive them out before they can attack the keep.`);
  // defend the threatened wall
  const assaultLikely = sec.wall.breached || (sec.gate && sec.gateOpen) || v.engines.some((e) => e.sector === top && ((e.type === 'siegetower' && e.step >= 2) || e.type === 'ram')) || (night && v.day > 2);
  if (assaultLikely && me.oil > 0) tryAdd({ id: 'oil', sector: top }, `Prepare boiling oil on the ${W(top)}`, 'An assault looks likely there. Boiling oil makes the wall 40% harder to take this phase and burns rams and siege towers.');
  const hurt = v.sectors.filter((s) => !s.captured && (s.wall.breached || s.wall.hp < s.wall.max - 1)).sort((a, b) => (b.wall.breached ? 10 : 0) - (a.wall.breached ? 10 : 0) + a.wall.hp / a.wall.max - b.wall.hp / b.wall.max);
  if (hurt[0] && me.stone >= 2) tryAdd({ id: 'repair', sector: hurt[0].id, target: 'wall' }, `Repair the ${W(hurt[0].id)}`, `${hurt[0].wall.breached ? 'It is breached. Repairing it back to 3 strength closes the gap.' : `Strength ${Math.ceil(hurt[0].wall.hp)} of ${hurt[0].wall.max}.`} Repairs restore twice as much at night.`);
  if (night && v.reliefShift < 2) {
    const quiet = v.sectors.filter((s) => !s.captured).sort((a, b) => ringDist(b.id, top) - ringDist(a.id, top))[0];
    tryAdd({ id: 'rider', sector: quiet.id }, `Send a rider past the ${W(quiet.id)}`, 'If he gets past the enemy, relief arrives a day sooner. Choose a wall away from the enemy camp.');
  }
  if (night && me.reserve.s >= 10) {
    const tgt = v.engines.filter((e) => !e.moving).sort((a, b) => (b.type === 'siegetower' ? 3 + b.step * 2 : b.type === 'trebuchet' ? 3 : 1) - (a.type === 'siegetower' ? 3 + a.step * 2 : a.type === 'trebuchet' ? 3 : 1))[0];
    if (tgt) tryAdd({ id: 'sally', exit: 'gate', target: 'e:' + tgt.id, troops: Math.min(16, me.reserve.s - 2) }, `Sally out against the ${ENGINES[tgt.type].name.toLowerCase()}`, 'Sallies are strongest at night. Destroying their best engine can set the siege back by days.');
  }
  if (!sec.listen && TERRAIN[sec.terrain].tunnel > 0) tryAdd({ id: 'listen', sector: top }, `Listening post under the ${W(top)}`, 'You can\u2019t see enemy tunnels. A listening post hears any tunnel dug toward this wall, and stays until you move it.');
  if (sec.wall.hoard === 0 && me.timber >= 2) tryAdd({ id: 'hoard', sector: top }, `Build hoardings on the ${W(top)}`, 'A wooden gallery that makes ladder and tower assaults there 25% harder. Fire pots can burn it.');
  if (!me.works.length) {
    if (sec.wall.hoard !== 2 && me.stone >= 4) tryAdd({ id: 'works', item: 'machicolations', sector: top }, `Machicolations on the ${W(top)}`, 'A stone gallery along the top of the wall. Ladder and tower assaults there become 35% harder, and unlike hoardings it can\u2019t be burned.');
    else if (!sec.retrench && me.stone >= 3 && me.timber >= 3) tryAdd({ id: 'works', item: 'retrench', sector: top }, `Retrenchment behind the ${W(top)}`, 'An earth bank behind the wall. If the wall is breached, attackers coming through face 50% stronger resistance.');
  }
  if (night && me.timber >= 1) tryAdd({ id: 'traps', sector: top }, `Lay traps in front of the ${W(top)}`, 'Hidden pits and spikes kill 4 to 7 men in the next attack there.');
  if (me.morale < 55) tryAdd({ id: 'rallyD' }, 'Rally the garrison', 'Morale is falling. At 0 the garrison surrenders.');
  if (me.sick > 0.08) tryAdd({ id: 'quarantine' }, 'Quarantine the sick', 'Sickness is spreading. Sick men fight worse, and some of them die.');
}
