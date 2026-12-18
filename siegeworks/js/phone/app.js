// Phone controller: one private screen per commander.
import {
  SECTOR_NAMES, SECTOR_SHORT, TOWER_NAMES, TERRAIN, ENGINES, WEATHER, COMMANDERS, BUILDINGS, MAPS,
  ACTIONS, CATEGORIES, actionsFor, paramList, completeOrder, checkOrder, validateOrders, orderSummary, pools,
  tunnelStage, tunnelNeed, dailyFood, dailySupplies, postureStrength, BAND_NAMES, towerLeftOf, towerRightOf,
} from '../engine/index.js';
import { connectClient, normaliseCode } from '../net/transport.js';
import { icon } from '../shared/icons.js';
import { castleMapSVG } from '../shared/castlemap.js';
import { setupHTML, setupClick, setupInput, initSetup } from './setup.js';
import { advise, phaseIntro } from './advisor.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const qs = new URLSearchParams(location.search);
const ls = {
  get: (k, d = null) => {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : JSON.parse(v);
    } catch (e) {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch (e) {}
  },
};

export const S = {
  code: normaliseCode(qs.get('code') || ls.get('sgwk-last-code') || ''),
  role: qs.get('role') === 'def' ? 'def' : qs.get('role') === 'att' ? 'att' : null,
  name: ls.get('sgwk-name', ''),
  mode: qs.get('local') ? 'local' : 'peer',
  client: null,
  conn: 'idle',
  joined: false,
  rejected: null,
  payload: null,
  ui: { tab: null, sector: null, sheet: null, joinRole: null },
  draft: null,
  log: [],
  setup: null,
  clockOffset: 0,
};
if (S.role) S.ui.joinRole = S.role;

// ---------------------------------------------------------------- connection
function connect() {
  if (!S.code || !S.role) return;
  ls.set('sgwk-last-code', S.code);
  document.body.dataset.side = S.role;
  S.log = ls.get(`sgwk-log-${S.code}-${S.role}`, []);
  S.client = connectClient(S.code, S.mode);
  S.conn = 'connecting';
  S.client.on('status', (s) => {
    S.conn = s;
    render();
  });
  S.client.on('open', () => {
    S.client.send({ t: 'hello', role: S.role, name: S.name, token: ls.get(`sgwk-token-${S.code}-${S.role}`) });
  });
  S.client.on('error', (msg) => toast(msg));
  S.client.on('message', onMessage);
  if (S.mode === 'local') setInterval(() => S.client && S.conn === 'open' && S.client.send({ t: 'ping' }), 15000);
  render();
}

function onMessage(msg) {
  if (!msg) return;
  if (msg.t === 'welcome') {
    S.joined = true;
    S.rejected = null;
    ls.set(`sgwk-token-${S.code}-${S.role}`, msg.token);
    return render();
  }
  if (msg.t === 'rehello') {
    S.client.send({ t: 'hello', role: S.role, name: S.name, token: ls.get(`sgwk-token-${S.code}-${S.role}`) });
    return;
  }
  if (msg.t === 'reject') {
    S.rejected = msg.reason;
    return render();
  }
  if (msg.t === 'ack') {
    if (!msg.ok || (msg.errors && msg.errors.length)) toast((msg.errors || []).join(' ') || 'The laptop didn\u2019t accept those orders. Check them and lock again.');
    return;
  }
  if (msg.t === 'view') {
    const prev = S.payload;
    S.payload = msg;
    S.clockOffset = Date.now() - msg.now;
    if (msg.events && msg.events.length) {
      const key = msg.view.day + '-' + msg.view.phase + '-' + msg.events.length + '-' + (msg.events[0] && msg.events[0].text);
      if (!S.log.some((x) => x.key === key)) {
        S.log.push({ key, events: msg.events.filter((e) => e.text) });
        if (S.log.length > 60) S.log.shift();
        ls.set(`sgwk-log-${S.code}-${S.role}`, S.log);
      }
      if (msg.fresh && prev && prev.stage === 'planning') S.ui.tab = 'report';
    }
    if (msg.stage === 'planning') {
      if (prev && prev.stage !== 'planning' && navigator.vibrate) navigator.vibrate([60, 40, 60]);
      ensureDraft();
    }
    if (msg.stage === 'setup' && !msg.setupDone && !S.setup) S.setup = initSetup(S, msg.view);
    if (msg.stage === 'lobby') {
      S.setup = null;
      S.log = [];
    }
    render();
  }
}

function send(msg) {
  if (S.client) S.client.send(msg);
}

// ---------------------------------------------------------------- drafts
function turnKey(v) {
  return `${S.code}-${S.role}-${v.day}-${v.phase}`;
}

function ensureDraft() {
  const v = S.payload.view;
  const key = turnKey(v);
  if (S.draft && S.draft.key === key) return;
  const saved = ls.get('sgwk-draft');
  if (saved && saved.key === key) S.draft = saved;
  else {
    S.draft = { key, orders: [], posture: S.role === 'def' ? clonePosture(v.me.posture) : null, rations: S.role === 'def' ? v.me.rations : null };
    S.ui.advisorOpen = null;
    S.advice = null;
    if (S.ui.tab === 'report') S.ui.tab = null;
  }
}

const clonePosture = (p) => p.map((x) => ({ s: x.s, a: x.a, m: x.m }));

let draftTimer = null;
function saveDraft() {
  ls.set('sgwk-draft', S.draft);
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => send({ t: 'draft', turn: currentTurn(), payload: payloadOut() }), 400);
}

function currentTurn() {
  const v = S.payload && S.payload.view;
  return v ? `${v.day}-${v.phase}` : null;
}

function payloadOut() {
  return { orders: S.draft.orders, posture: S.draft.posture, rations: S.draft.rations };
}

// view with the defender's unsent garrison changes applied, so menus see the right reserve
function planView() {
  const v = S.payload.view;
  if (S.role !== 'def' || !S.draft || !S.draft.posture) return v;
  const me = { ...v.me, posture: S.draft.posture };
  const tot = { s: v.me.soldiers, a: v.me.archers, m: v.me.militia };
  me.reserve = { s: tot.s, a: tot.a, m: tot.m };
  for (const p of S.draft.posture) {
    me.reserve.s -= p.s;
    me.reserve.a -= p.a;
    me.reserve.m -= p.m;
  }
  me.rations = S.draft.rations;
  return { ...v, me };
}

// ---------------------------------------------------------------- rendering helpers
function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

const WICON = { clear: 'clear', wind: 'wind', rain: 'rain', fog: 'fog', storm: 'storm' };
const EV_ICON = {
  bombard: 'trebuchet', fire: 'flame', burned: 'flame', fire_out: 'smoke', assault: 'ladder', capture: 'banner', retake: 'shield', storm: 'keep',
  volley: 'arrows', fill: 'fascine', push: 'tower', ram: 'ram', oil: 'cauldron', sally: 'sword', collapse: 'pick', trap: 'spikes', feint: 'banner',
  rider: 'horse', scouts: 'eye', scout: 'eye', detect: 'ear', countermine: 'pick', smoke: 'smoke', flood: 'wave', dig_start: 'pick', tunnel_flood: 'wave',
  built: 'saw', commission: 'saw', works: 'hammer', works_done: 'hammer', repair: 'trowel', douse: 'bucket', hoard: 'planks', listen: 'ear', traps_laid: 'spikes', clear: 'shovel',
  rally: 'horn', herald: 'scroll', bribe: 'coin', traitor_caught: 'mask', traitor_report: 'mask', intel: 'mask', poison: 'skull', hire: 'coin', butcher: 'skull',
  dawn: 'sun', phase: 'moon', convoy: 'cart', forage: 'cart', forage_back: 'cart', hunger: 'food', starving: 'food', granary: 'granary', granary_burn: 'flame', granary_lost: 'granary', well: 'well',
  event: 'scroll', desert: 'people', mercs_leave: 'coin', quarantine: 'cross', levy: 'pitchfork', demolish: 'pickaxe', move: 'wheel', arrive: 'wheel', destroyed: 'flame', battery: 'catapult', reinforce: 'people', victory: 'crown',
};

function clockText() {
  const p = S.payload;
  if (!p || !p.deadline) return '';
  const left = Math.max(0, p.deadline - (Date.now() - S.clockOffset));
  const s = Math.ceil(left / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
setInterval(() => {
  const el = $('.clock');
  if (el) {
    const t = clockText();
    el.textContent = t;
    const p = S.payload;
    el.classList.toggle('low', p && p.deadline && p.deadline - (Date.now() - S.clockOffset) < 15000);
  }
}, 1000);

function header(v) {
  const daysLeft = v.reliefDay - v.day;
  const relief = daysLeft <= 0 ? 'Relief arrives at dawn' : `Relief in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
  return `<header class="top">
    <div class="daymark"><span class="n num">${v.day}</span><span class="ph"><b>${v.phase === 'day' ? 'Day' : 'Night'}</b>${WEATHER[v.weather].name}</span></div>
    <div class="mid"><span class="relief">${relief}</span><br>Morale: yours ${v.morale[S.role]}, enemy ${v.morale[S.role === 'att' ? 'def' : 'att']}</div>
    <div style="display:flex;gap:8px;align-items:center"><span class="clock">${clockText()}</span><button class="iconbtn" data-act="help" aria-label="How to play">${icon('info')}</button></div>
  </header>`;
}

function chip(ic, val, label, extra = '', warn = false) {
  return `<span class="chip ${warn ? 'warn' : ''}" title="${esc(label)}">${icon(ic)}<b>${val}</b><small>${esc(label)}${extra}</small></span>`;
}

function resources(v) {
  const me = planView().me;
  if (S.role === 'att') {
    const p = pools(v, 'att');
    const supDays = Math.floor(me.supplies / Math.max(0.1, dailySupplies(me)));
    return `<div class="res">
      ${chip('men', me.men + me.mercs, 'men-at-arms', me.foraging ? `, ${me.foraging} foraging` : me.mercs ? `, ${me.mercs} hired` : '')}
      ${chip('arrow', me.archers, 'archers')}
      ${chip('pick', p.sappers, 'sappers free', ` of ${me.sappers}`)}
      ${chip('supplies', Math.floor(me.supplies), 'supplies', `, ${supDays} day${supDays === 1 ? '' : 's'}`, supDays < 3)}
      ${chip('gold', me.gold, 'gold')}
      ${chip('timber', me.timber, 'timber')}
      ${chip('pitch', me.pitch, 'pitch')}
      ${chip('skull', Math.floor(me.carcasses), 'carcasses')}
      ${chip('ladder', me.ladders, 'ladders')}
      ${chip('shield', me.mantlets, 'mantlets')}
      ${chip('sick', Math.round(me.sick * 100) + '%', 'of the army sick', '', me.sick > 0.1)}
    </div>`;
  }
  const eat = dailyFood({ def: me, sectors: v.sectors });
  const days = Math.floor(me.food / Math.max(0.1, eat));
  return `<div class="res">
    ${chip('people', me.soldiers + me.archers + me.militia, 'garrison')}
    ${chip('food', Math.floor(me.food), 'food', `, ${days} day${days === 1 ? '' : 's'} at ${me.rations} rations`, days < v.reliefDay - v.day)}
    ${chip('arrow', me.arrows, 'arrows', '', me.arrows < 8)}
    ${chip('oil', me.oil, 'oil')}
    ${chip('stone', me.stone, 'stone')}
    ${chip('timber', me.timber, 'timber')}
    ${chip('sick', Math.round(me.sick * 100) + '%', 'of the garrison sick', '', me.sick > 0.1)}
    ${me.wellPoisoned > 0 ? chip('skull', me.wellPoisoned, `day${me.wellPoisoned === 1 ? '' : 's'} of poisoned water`, '', true) : ''}
  </div>`;
}

function sectorCard(v, s) {
  const sec = v.sectors[s];
  const t = TERRAIN[sec.terrain];
  const facts = [];
  facts.push(`Wall <b>${Math.ceil(sec.wall.hp)}/${sec.wall.max}</b>${sec.wall.breached ? ' <b style="color:var(--danger)">breached</b>' : ''}`);
  if (sec.terrain !== 'cliff') facts.push(sec.terrain === 'river' ? 'Moat <b>the river</b>' : sec.moat.depth <= 0.25 ? 'Moat <b>filled</b>' : `Moat depth <b>${sec.moat.depth.toFixed(1)}</b>${sec.moat.wet ? ', water' : ''}`);
  if (sec.wall.hoard) facts.push(sec.wall.hoardHp > 0 ? `<b>${sec.wall.hoard === 2 ? 'Machicolations' : 'Hoardings'}</b>` : 'Hoardings burned');
  if (sec.gate) facts.push(`Gate <b>${sec.gateOpen ? 'broken' : Math.ceil(sec.gateHp) + '/' + sec.gateMax}</b>${sec.portcullis ? ' + portcullis' : ''}`);
  const tl = v.towers[towerLeftOf(s)], tr = v.towers[towerRightOf(s)];
  facts.push(`Towers <b>${tl.hp > 0 ? Math.ceil(tl.hp) : 'destroyed'}</b> and <b>${tr.hp > 0 ? Math.ceil(tr.hp) : 'destroyed'}</b>`);
  if (sec.captured) facts.unshift(S.role === 'att' ? `<b style="color:var(--danger)">You hold this wall</b> with ${sec.lodgement} men` : `<b style="color:var(--danger)">The enemy holds this wall</b> with ${sec.lodgement} men`);
  if (S.role === 'def') {
    const p = (S.draft ? S.draft.posture : v.me.posture)[s];
    if (!sec.captured) facts.push(`Garrison <b>${p.s}</b> soldiers, <b>${p.a}</b> archers, <b>${p.m}</b> militia`);
    if (sec.traps) facts.push(`<b>${sec.traps}</b> set${sec.traps === 1 ? '' : 's'} of traps`);
    if (sec.listen) facts.push('<b>Listening post</b>');
    if (sec.retrench) facts.push('<b>Retrenchment</b>');
    if (sec.postern) facts.push('<b>Postern</b> (your secret door)');
    if (v.buildings.granary && v.buildings.granary.sector === s) facts.push(`<b>Granary</b>${v.buildings.granary.destroyed ? ' (lost)' : ''}`);
    if (v.buildings.well && v.buildings.well.sector === s) facts.push(`<b>Well</b>${v.buildings.well.destroyed ? ' (lost)' : ''}`);
    for (const tn of v.tunnelsKnown || []) if (tn.sector === s) facts.push(`<b style="color:var(--danger)">Enemy tunnel</b> ${tn.stage === 'digging' ? 'on its way' : tn.stage === 'wall' ? 'under the wall' : 'under the courtyard'}`);
  } else {
    if (!sec.captured) facts.push(sec.scout ? `Scouted: <b>${sec.scout.s}</b> soldiers, <b>${sec.scout.a}</b> archers, <b>${sec.scout.m}</b> militia` : `Looks <b>${BAND_NAMES[v.bands[s]].toLowerCase()}</b> from outside`);
    if (sec.scout && sec.scout.traps != null) facts.push(sec.scout.traps ? `Scouts cleared <b>${sec.scout.traps}</b> set${sec.scout.traps === 1 ? '' : 's'} of traps` : 'Scouts found no traps');
    for (const tn of v.me.tunnels) if (tn.sector === s) facts.push(`Your tunnel <b>${Math.round((tn.progress / (tunnelNeed(sec) + 3)) * 100)}%</b> dug, ${tn.sappers} sappers`);
    if (sec.postern) facts.push('<b>Postern</b> (secret door) is here');
    if (v.buildings.granary && v.buildings.granary.sector === s) facts.push('<b>Granary</b> is behind this wall');
    if (v.buildings.well && v.buildings.well.sector === s) facts.push('<b>Well</b> is behind this wall');
  }
  const eng = v.engines.filter((e) => e.sector === s);
  if (eng.length) facts.push(`${S.role === 'att' ? 'Your' : 'Enemy'} engines: ${eng.map((e) => `<b>${ENGINES[e.type].name.toLowerCase()}</b>${e.moving ? ' (moving)' : e.type === 'siegetower' ? ' (' + ['in camp', 'in the field', 'at the moat', 'against the wall'][e.step] + ')' : ''}`).join(', ')}`);
  // quick actions with this sector filled in
  const pv = planView();
  const quick = [];
  for (const a of actionsFor(S.role)) {
    if (!a.phases.includes(v.phase)) continue;
    const first = a.params[0];
    if (!first || first.type !== 'sector') continue;
    const o = completeOrder(pv, S.role, { id: a.id, sector: s }, { orders: S.draft.orders, index: -1 });
    if (o.sector !== s) continue;
    if (checkOrder(pv, S.role, o, { orders: S.draft.orders, index: -1 })) continue;
    quick.push(`<button data-act="quick" data-id="${a.id}" data-sector="${s}">${icon(a.icon)}${esc(a.name)}</button>`);
  }
  return `<div class="sector-card">
    <h3>${SECTOR_NAMES[s]} wall <span>${t.name}</span></h3>
    <div class="facts">${facts.map((x) => `<span>${x}</span>`).join('')}</div>
    ${quick.length && !lockedNow() ? `<div class="quick">${quick.join('')}</div>` : ''}
  </div>`;
}

function lockedNow() {
  const p = S.payload;
  return p && p.view && p.view.myOrders;
}

function actionRows(v, cat) {
  const pv = planView();
  const rows = [];
  for (const a of actionsFor(S.role).filter((x) => x.cat === cat)) {
    let why = '';
    if (!a.phases.includes(v.phase)) why = a.phases[0] === 'night' ? 'Night only' : 'Day only';
    else {
      const o = completeOrder(pv, S.role, { id: a.id, ...(S.ui.sector != null && a.params[0] && a.params[0].type === 'sector' ? { sector: S.ui.sector } : {}) }, { orders: S.draft.orders, index: -1 });
      let err = checkOrder(pv, S.role, o, { orders: S.draft.orders, index: -1 });
      if (err && o.sector != null) {
        // try without the selected sector
        const o2 = completeOrder(pv, S.role, { id: a.id }, { orders: S.draft.orders, index: -1 });
        if (!checkOrder(pv, S.role, o2, { orders: S.draft.orders, index: -1 })) err = null;
      }
      if (err) why = err;
    }
    const queued = S.draft.orders.some((o) => o.id === a.id);
    rows.push(`<button class="act ${why ? 'off' : ''} ${queued ? 'queued' : ''}" data-act="${why ? 'explain' : 'open'}" data-id="${a.id}" data-why="${esc(why)}">
      <span class="badge">${icon(a.icon)}</span>
      <span><span class="nm">${esc(a.name)}</span><br><span class="bl">${esc(a.blurb)}</span></span>
      <span class="why">${esc(why.length > 40 ? why.slice(0, 38).replace(/\s+\S*$/, '') + '\u2026' : why)}</span>
    </button>`);
  }
  return `<div class="list">${rows.join('')}</div>`;
}

function garrisonTab(v) {
  const d = S.draft;
  const pv = planView();
  const me = pv.me;
  const th = threatHint(v);
  const rows = v.sectors.map((sec, i) => {
    const p = d.posture[i];
    const lost = sec.captured;
    const sub = lost ? 'Held by the enemy' : `Wall ${Math.ceil(sec.wall.hp)}${sec.wall.breached ? ', breached' : ''}`;
    const bar = th[i] > 0.5 ? `<span class="threat" style="width:${Math.min(40, th[i] * 4)}px"></span>` : '';
    return `<div class="grow ${lost ? 'lost' : ''}">
      <div class="wn">${SECTOR_NAMES[i]}${bar}<small>${sub}</small></div>
      ${['s', 'a', 'm'].map((k) => `<div class="mini"><button data-act="post" data-s="${i}" data-k="${k}" data-d="-1" aria-label="fewer">${icon('minus')}</button><span>${p[k]}</span><button data-act="post" data-s="${i}" data-k="${k}" data-d="1" aria-label="more" ${lost ? 'disabled' : ''}>${icon('plus')}</button></div>`).join('')}
    </div>`;
  });
  const eat = dailyFood({ def: { ...me, rations: d.rations } });
  return `<div class="garrison">
    <div class="note">Choose how many men stand on each wall. Everyone else waits in the keep as the reserve, which joins the defence of the wall facing the biggest attack. Moving men doesn\u2019t use an order. The red bar shows which walls look most at risk.</div>
    <div class="gtools">
      <button data-act="preset" data-p="even">Spread evenly</button>
      <button data-act="preset" data-p="threat">Follow the threat</button>
      <button data-act="preset" data-p="reserve">Strong reserve</button>
    </div>
    <div class="grow head"><div>Wall</div><div>Soldiers</div><div>Archers</div><div>Militia</div></div>
    ${rows.join('')}
    <div class="grow reserve"><div class="wn">Reserve in the keep<small>Sallies and retaking walls use these men</small></div><div style="text-align:center;font-weight:800">${me.reserve.s}</div><div style="text-align:center;font-weight:800">${me.reserve.a}</div><div style="text-align:center;font-weight:800">${me.reserve.m}</div></div>
    <h3 style="margin:22px 4px 8px">Rations</h3>
    <div class="seg">${['full', 'half', 'quarter'].map((r) => `<button data-act="rations" data-r="${r}" class="${d.rations === r ? 'on' : ''}">${r[0].toUpperCase() + r.slice(1)}</button>`).join('')}</div>
    <div class="note">${Math.floor(me.food / Math.max(0.1, eat))} days of food at ${d.rations} rations. Relief is ${v.reliefDay - v.day} days away. Half rations cost 2 morale a day. Quarter rations cost 5 morale a day and make men sick.</div>
  </div>`;
}

function threatHint(v) {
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

function applyPreset(v, kind) {
  const me = v.me;
  const tot = { s: me.soldiers, a: me.archers, m: me.militia };
  const weights = v.sectors.map((s, i) => {
    if (s.captured) return 0;
    const t = TERRAIN[s.terrain];
    const base = t.tower ? 1 : t.ladder >= 0.5 ? 0.6 : 0.3;
    if (kind === 'threat') return base * 0.6 + threatHint(v)[i] * 0.4;
    return base;
  });
  const frac = kind === 'reserve' ? 0.55 : 0.78;
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  S.draft.posture = weights.map((w) => ({ s: Math.floor((tot.s * frac * w) / sum), a: Math.floor((tot.a * frac * w) / sum), m: Math.floor((tot.m * frac * w) / sum) }));
}

function logTab(onlyLast) {
  const entries = onlyLast ? S.log.slice(-1) : S.log.slice().reverse();
  if (!entries.length) return `<div class="dispatch"><p class="note">Nothing has happened yet. After each phase, a report of what happened appears here.</p></div>`;
  const out = [];
  for (const en of entries) {
    const first = en.events[0];
    if (first && first.k === 'phase') out.push(`<div class="dday">${first.phase === 'day' ? 'Day' : 'Night'} <span class="num">${first.day}</span></div>`);
    for (const e of en.events) {
      if (e.k === 'phase') continue;
      if (e.k === 'dawn') {
        out.push(`<div class="dday">Dawn, day <span class="num">${e.day}</span></div>`);
        continue;
      }
      const priv = e.vis && e.vis !== 'all';
      out.push(`<div class="dline ${priv ? 'private' : ''}">${icon(EV_ICON[e.k] || 'scroll')}<div class="tx">${esc(e.text)}${priv ? `<span class="tag">${e.vis === 'both' ? 'Not on the laptop' : 'Only you see this'}</span>` : ''}</div></div>`);
    }
  }
  return `<div class="dispatch">${out.join('')}</div>`;
}

// ---------------------------------------------------------------- advisor
function advisorKeyOf(o) {
  const a = ACTIONS[o.id];
  return a.key ? a.key(o) : o.id;
}

function currentAdvice() {
  const pv = planView();
  const key = S.draft.key;
  // the list stays put while the player adds from it
  if (!S.advice || S.advice.key !== key || S.advice.postureSig !== JSON.stringify(S.draft.posture)) {
    S.advice = { key, postureSig: JSON.stringify(S.draft.posture), list: advise(pv, S.role, { orders: [], posture: S.draft.posture, rations: S.draft.rations }) };
  }
  return S.advice.list;
}

function advisorCard(v) {
  const list = currentAdvice();
  const intro = phaseIntro(planView(), S.role);
  const early = v.day <= 2;
  const open = S.ui.advisorOpen ?? (early && ls.get('sgwk-advice', 'on') !== 'off');
  const taken = new Set(S.draft.orders.map(advisorKeyOf));
  const done = S.draft.tipsDone || {};
  const pending = list.filter((x) => (x.kind === 'order' ? !taken.has(advisorKeyOf(x.order)) : !done[x.act]));
  if (!open) {
    if (!list.length) return '';
    return `<button class="advisor-bar" data-act="adv-toggle">${icon('scroll')}<span><b>Advisor</b> ${pending.length ? `${pending.length} suggestion${pending.length > 1 ? 's' : ''} for this ${v.phase}` : 'all suggestions used'}</span>${icon('plus')}</button>`;
  }
  const rows = list.map((x, i) => {
    const isDone = x.kind === 'order' ? taken.has(advisorKeyOf(x.order)) : done[x.act];
    const label = x.kind === 'order' ? (isDone ? 'Added' : 'Add') : isDone ? 'Done' : 'Apply';
    return `<div class="adv-row ${isDone ? 'done' : ''}"><span class="adv-ico">${icon(x.icon || 'scroll')}</span><div><div class="adv-t">${esc(x.title)}</div><div class="adv-w">${esc(x.why)}</div></div><button class="adv-btn" data-act="adv-add" data-i="${i}" ${isDone || lockedNow() ? 'disabled' : ''}>${label}</button></div>`;
  });
  const addable = list.filter((x) => x.kind === 'order' && !taken.has(advisorKeyOf(x.order))).length;
  return `<section class="advisor">
    <div class="adv-head"><span class="adv-badge">${icon('scroll')}</span><div><div class="adv-title">${v.day === 1 ? 'Your first orders' : 'Advisor'}</div><div class="adv-sub">Suggestions only. You can change or remove any of them.</div></div><button class="iconbtn" data-act="adv-toggle" aria-label="Hide the advisor">${icon('minus')}</button></div>
    ${intro ? `<p class="adv-intro">${esc(intro)}</p>` : ''}
    ${rows.length ? rows.join('') : '<p class="adv-intro">No suggestions right now. Choose any orders from the tabs below.</p>'}
    ${addable > 1 && !lockedNow() ? `<button class="btn primary adv-all" data-act="adv-all">Add all ${addable} suggestions</button>` : ''}
  </section>`;
}

function addAdvice(x) {
  if (x.kind === 'tip') {
    if (x.act === 'preset') applyPreset(S.payload.view, x.value);
    if (x.act === 'rations') S.draft.rations = x.value;
    S.draft.tipsDone = { ...(S.draft.tipsDone || {}), [x.act]: true };
    saveDraft();
    return null;
  }
  const pv = planView();
  if (S.draft.orders.length >= S.payload.view.cp) return 'Every order slot is full. Remove one first.';
  if (S.draft.orders.some((o) => advisorKeyOf(o) === advisorKeyOf(x.order))) return null;
  const o = completeOrder(pv, S.role, { ...x.order }, { orders: S.draft.orders, index: -1 });
  const err = checkOrder(pv, S.role, o, { orders: S.draft.orders, index: -1 });
  if (err) return `${ACTIONS[o.id].name}: ${err}`;
  S.draft.orders.push(o);
  saveDraft();
  return null;
}

function orderBar(v) {
  const locked = lockedNow();
  const orders = locked ? v.myOrders : S.draft.orders;
  const slots = [];
  for (let i = 0; i < v.cp; i++) {
    const o = orders[i];
    if (o) {
      const a = ACTIONS[o.id];
      slots.push(`<button class="slot filled" data-act="edit" data-i="${i}" ${locked ? 'disabled' : ''}>${icon(a.icon)}<span class="sl">${esc(a.name)}<small>${esc(orderSummary(planView(), o))}</small></span></button>`);
    } else slots.push(`<button class="slot" data-act="nothing" ${locked ? 'disabled' : ''}>Order ${i + 1}</button>`);
  }
  const oppLocked = v.locked[S.role === 'att' ? 'def' : 'att'];
  if (locked) {
    return `<div class="bar"><div class="bar-inner"><div class="status">Your orders are locked. ${oppLocked ? 'Both sides are ready.' : 'Waiting for the enemy to lock theirs.'}</div>
      <div class="slots">${slots.join('')}</div>
      <button class="lockbtn ghost" data-act="unlock">${icon('unlock')}Unlock to make changes</button></div></div>`;
  }
  return `<div class="bar"><div class="bar-inner">
    ${oppLocked ? '<div class="status">The enemy has locked their orders.</div>' : ''}
    <div class="slots">${slots.join('')}</div>
    <button class="lockbtn" data-act="lock">${icon('lock')}Lock orders${orders.length < v.cp ? ` (${orders.length} of ${v.cp} used)` : ''}</button>
  </div></div>`;
}

// ---------------------------------------------------------------- sheet
function openSheet(order, index = -1) {
  S.ui.sheet = { order: { ...order }, index };
  renderSheet();
}

function closeSheet() {
  S.ui.sheet = null;
  renderSheet();
}

function sheetCtx() {
  return { orders: S.draft.orders, index: S.ui.sheet.index };
}

function renderSheet() {
  const root = $('#sheet-root');
  if (!S.ui.sheet || !S.payload || !S.payload.view) {
    const sh = $('.sheet', root);
    if (sh) {
      sh.classList.remove('on');
      $('.scrim', root).classList.remove('on');
      setTimeout(() => {
        if (!S.ui.sheet) root.innerHTML = '';
      }, 220);
    }
    return;
  }
  const v = planView();
  const { order, index } = S.ui.sheet;
  const a = ACTIONS[order.id];
  const ctx = sheetCtx();
  const full = completeOrder(v, S.role, order, ctx);
  S.ui.sheet.order = full;
  const params = paramList(a, v, full).map((p) => {
    if (p.type === 'count') {
      const max = p.max(v, full, ctx), min = p.min ? p.min(v, full, ctx) : 0;
      const val = full[p.k];
      return `<div class="param"><label>${esc(p.label)}</label>
        <div class="count"><button data-act="cnt" data-k="${p.k}" data-d="-1" aria-label="fewer">${icon('minus')}</button><div class="v">${val}<small>of ${max} available</small></div><button data-act="cnt" data-k="${p.k}" data-d="1" aria-label="more">${icon('plus')}</button></div>
        <input type="range" min="${min}" max="${Math.max(min, max)}" value="${val}" data-k="${p.k}" aria-label="${esc(p.label)}"></div>`;
    }
    const opts = p.options(v, full, ctx);
    if (!opts.length) return `<div class="param"><label>${esc(p.label)}</label><div class="note">${esc(p.none || 'There is nothing to choose here right now.')}</div></div>`;
    const isSector = p.type === 'sector';
    let lastGroup = null;
    const items = opts.map((o) => {
      let g = '';
      if (o.group && o.group !== lastGroup) {
        lastGroup = o.group;
        g = `<div class="ogroup">${{ supply: 'Supplies', engine: 'Engines', upgrade: 'Improvements' }[o.group] || o.group}</div>`;
      }
      const label = isSector ? SECTOR_SHORT[o.value] + ' \u2014 ' + SECTOR_NAMES[o.value] : o.label;
      const det = typeof o.disabled === 'string' ? o.disabled : o.detail || '';
      return `${g}<button class="opt ${full[p.k] === o.value ? 'on' : ''}" data-act="pick" data-k="${p.k}" data-v="${esc(JSON.stringify(o.value))}" ${o.disabled ? 'disabled' : ''}><span class="ol">${esc(isSector ? SECTOR_NAMES[o.value] : label)}</span>${det ? `<span class="od">${esc(det)}</span>` : ''}</button>`;
    });
    return `<div class="param"><label>${esc(p.label)}</label><div class="${isSector ? 'sgrid' : 'olist'}">${items.join('')}</div></div>`;
  });
  const err = checkOrder(v, S.role, full, ctx);
  const prev = err ? err : a.preview ? a.preview(v, full) : '';
  const costs = a.cost ? Object.entries(a.cost(v, full)).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(', ') : '';
  root.innerHTML = `<div class="scrim ${root.innerHTML ? 'on' : ''}" data-act="close"></div><div class="sheet ${root.innerHTML ? 'on' : ''}" role="dialog" aria-label="${esc(a.name)}">
    <div class="grab"></div>
    <div class="sheet-head"><span class="badge">${icon(a.icon)}</span><div><h2>${esc(a.name)}</h2><p>${esc(a.blurb)}</p></div><button class="iconbtn" data-act="close" aria-label="Close">${icon('close')}</button></div>
    ${params.join('')}
    ${prev ? `<div class="preview ${err ? 'err' : ''}">${esc(prev)}${costs && !err ? `<br><small style="color:var(--muted)">Uses ${esc(costs)}.</small>` : ''}</div>` : ''}
    <div class="sheet-actions ${index < 0 ? 'single' : ''}">
      ${index >= 0 ? `<button class="btn danger" data-act="remove">Remove</button>` : ''}
      <button class="btn primary" data-act="commit" ${err ? 'disabled' : ''}>${index >= 0 ? 'Save changes' : S.draft.orders.length >= S.payload.view.cp ? 'All orders used' : 'Add order'}</button>
    </div>
  </div>`;
  setTimeout(() => {
    const sc = $('.scrim', root), sh = $('.sheet', root);
    if (sc) sc.classList.add('on');
    if (sh) sh.classList.add('on');
  }, 16);
}

function sheetPick(k, value) {
  const v = planView();
  const a = ACTIONS[S.ui.sheet.order.id];
  const o = { ...S.ui.sheet.order, [k]: value };
  // clear anything that depends on this choice
  let after = false;
  for (const p of a.params) {
    if (after) delete o[p.k];
    if (p.k === k) after = true;
  }
  S.ui.sheet.order = completeOrder(v, S.role, o, sheetCtx());
  renderSheet();
}

function sheetCommit() {
  const v = planView();
  const { order, index } = S.ui.sheet;
  const err = checkOrder(v, S.role, order, sheetCtx());
  if (err) return toast(err);
  if (index >= 0) S.draft.orders[index] = order;
  else {
    if (S.draft.orders.length >= S.payload.view.cp) return toast('Every order slot is full. Remove one first.');
    const a = ACTIONS[order.id];
    const key = a.key ? a.key(order) : order.id;
    if (S.draft.orders.some((o) => (ACTIONS[o.id].key ? ACTIONS[o.id].key(o) : o.id) === key)) return toast('You already gave that order.');
    S.draft.orders.push(order);
  }
  saveDraft();
  closeSheet();
  render();
}

// ---------------------------------------------------------------- screens
function joinScreen() {
  const r = S.ui.joinRole;
  return `<div class="screen">
    <h1>Siegeworks</h1>
    <p class="lede">One player attacks a castle, the other defends it until a relief army arrives. The laptop shows the battle to both of you. Your phone is for your secret orders.</p>
    <div class="field"><label for="code">Game code from the laptop</label><input id="code" class="code" autocomplete="off" autocapitalize="characters" maxlength="8" value="${esc(S.code)}"></div>
    <div class="field"><label>Your side</label>
      <div class="sides">
        <button class="sidecard side-att ${r === 'att' ? 'on' : ''}" data-act="pickrole" data-r="att"><span class="t">Attack</span><span class="d">Take the castle before the relief army arrives, using siege engines, tunnels, fire, disease and bribery.</span></button>
        <button class="sidecard side-def ${r === 'def' ? 'on' : ''}" data-act="pickrole" data-r="def"><span class="t">Defend</span><span class="d">Hold the castle until the relief army arrives. Repair the walls, raid the siege camp, find tunnels and make the food last.</span></button>
      </div>
    </div>
    <div class="field"><label for="name">Your name</label><input id="name" maxlength="20" autocomplete="nickname" value="${esc(S.name)}" placeholder="Shown on the laptop"></div>
    ${S.rejected ? `<p class="preview err">${esc(S.rejected)}</p>` : ''}
    <div class="sticky-foot"><button class="lockbtn" data-act="join">Join the game</button></div>
  </div>`;
}

function waitScreen(title, text) {
  return `<div class="screen wait"><div><h2>${esc(title)}</h2><p class="lede" style="margin:0 auto">${text}</p><div style="margin-top:22px"><div class="pulse"></div></div></div></div>`;
}

function lobbyScreen(p) {
  const L = p.lobby;
  const other = L.seats[S.role === 'att' ? 'def' : 'att'];
  const map = MAPS[L.map];
  return `<div class="screen">
    <h1>${S.role === 'att' ? 'The attackers' : 'The defenders'}</h1>
    <p class="lede">You ${S.role === 'att' ? 'lead the army besieging the castle' : 'command the castle'}. ${other.bot ? 'The computer is playing your opponent.' : other.connected ? (other.name && !/^(attacker|defender)$/i.test(other.name) ? `Your opponent, ${esc(other.name)}, has joined.` : 'Your opponent has joined.') : 'Waiting for your opponent to join.'}</p>
    <div class="sector-card" style="margin:18px 0 0"><h3>${esc(map.name)} <span>Relief on day ${map.relief}</span></h3><div class="facts"><span>${esc(map.blurb)}</span></div></div>
    <div class="help">${helpHTML()}</div>
    <div class="sticky-foot"><div class="banner soft">${icon('hourglass')}Start the game on the laptop when you\u2019re both ready.</div></div>
  </div>`;
}

function helpHTML() {
  const adv = `<h3>The advisor</h3><p>For the first two days, a card under the castle plan suggests orders and says why. Tap Add to use one. You can hide the card and open it again from the Advisor bar.</p>`;
  if (S.role === 'att') {
    return `<h3>How you win</h3><p>Take the keep before the relief army arrives, or bring the garrison\u2019s morale down to 0 so they surrender. The top of the screen shows how many days are left.</p>
    ${adv}
    <h3>Each turn</h3><ul>
      <li>Every day has a day phase and a night phase. You give up to 4 orders by day and 3 at night. The defender can\u2019t see them.</li>
      <li>When you have both locked your orders, the laptop shows what happened. Your phone shows a report that includes things only you know.</li>
    </ul>
    <h3>Getting in</h3><ul>
      <li>Ladders work against any wall that isn\u2019t sheer cliff, but they are the weakest way in.</li>
      <li>Stronger ways in have to be opened first: knock a breach in a wall with your engines, fill the moat and push a siege tower against a wall, fill the moat at the gate and use a ram, or dig a tunnel and collapse the wall above it.</li>
      <li>You can\u2019t see exactly how many defenders are on each wall. The marks on the plan are estimates. Scouts and a traitor give exact numbers.</li>
      <li>The reserve in the keep joins the defence of the wall facing your biggest attack. A feint (a fake attack) on another wall can draw it away.</li>
      <li>Once you hold a wall, damage the keep with your engines, then storm it. An undamaged keep is very hard to take.</li>
      <li>Your army uses supplies every day and its morale falls as the siege drags on. Forage for supplies, rally your men and watch for sickness.</li>
    </ul>`;
  }
  return `<h3>How you win</h3><p>Hold the keep until the relief army arrives. The top of the screen shows how many days are left, and riders sent out at night can bring it up to two days sooner. You also win if the attackers\u2019 morale reaches 0 or they run out of men.</p>
  ${adv}
  <h3>Each turn</h3><ul>
    <li>Every day has a day phase and a night phase. You give up to 3 orders by day and 4 at night. The attacker can\u2019t see them.</li>
    <li>When you have both locked your orders, the laptop shows what happened. Your phone shows a report that includes things only you know.</li>
  </ul>
  <h3>Holding the walls</h3><ul>
    <li>In the Garrison tab, choose how many soldiers, archers and militia stand on each wall. Everyone else waits in the keep as the reserve and joins the defence wherever the biggest attack is.</li>
    <li>Repairs restore twice as much at night. Boiling oil, hoardings and traps make assaults much harder.</li>
    <li>The enemy can dig tunnels without you seeing them. A listening post under a wall will hear a tunnel coming. Once you have found one, you can attack it, smoke it out or flood it.</li>
    <li>Your granary, well and postern (a secret door) are hidden from the enemy. If they find them, they can burn your food, poison your water or use the door against you.</li>
    <li>Food runs out. Cut rations if you have to, protect the granary from fire and keep morale up. At 0 morale the garrison surrenders.</li>
  </ul>`;
}

function overScreen(p) {
  const v = p.view;
  const won = v.winner === S.role;
  return `<div class="screen">
    <div class="result">${won ? 'Victory' : 'Defeat'}</div>
    <p class="lede">${esc(v.winReason || '')}</p>
    <p class="note">The siege ended on day ${v.day}. Start a new game from the laptop.</p>
    ${logTab(false)}
  </div>`;
}

function revealScreen(p) {
  const v = p.view;
  return `${header(v)}${resources(v)}
    <div class="banner">${icon('eye')}Watch the laptop. Your private report is below.</div>
    ${logTab(true)}
    <div class="bar"><div class="bar-inner"><div class="status">You can give new orders when the laptop has finished showing this phase.</div></div></div>`;
}

function planningScreen(p) {
  const v = p.view;
  const cats = CATEGORIES[S.role];
  const tabs = [...(S.role === 'def' ? [{ id: 'garrison', name: 'Garrison' }] : []), ...cats, { id: 'report', name: 'Reports' }];
  if (!S.ui.tab || !tabs.some((t) => t.id === S.ui.tab)) S.ui.tab = tabs[0].id;
  if (S.ui.sector == null) S.ui.sector = defaultSector(v);
  const pv = planView();
  let content;
  if (S.ui.tab === 'garrison') content = garrisonTab(v);
  else if (S.ui.tab === 'report') content = logTab(false);
  else content = actionRows(v, S.ui.tab);
  const qCats = new Set(S.draft.orders.map((o) => ACTIONS[o.id].cat));
  return `${header(v)}${resources(v)}
    <div class="mapwrap">${castleMapSVG(pv, { role: S.role, selected: S.ui.sector, posture: S.role === 'def' ? S.draft.posture : null, reserve: S.role === 'def' ? pv.me.reserve : null })}</div>
    ${sectorCard(v, S.ui.sector)}
    ${lockedNow() ? '' : advisorCard(v)}
    <nav class="tabs" role="tablist">${tabs.map((t) => `<button class="tab ${S.ui.tab === t.id ? 'on' : ''}" data-act="tab" data-tab="${t.id}" role="tab">${esc(t.name)}${qCats.has(t.id) ? '<span class="dot"></span>' : ''}</button>`).join('')}</nav>
    ${content}
    ${orderBar(v)}`;
}

function defaultSector(v) {
  if (S.role === 'att') {
    const e = v.me.engines[0];
    return e ? e.sector : 0;
  }
  const g = v.sectors.find((s) => s.gate);
  return g ? g.id : 0;
}

export function render() {
  const app = $('#app');
  if (S.role) document.body.dataset.side = S.role;
  document.documentElement.style.background = S.role === 'def' ? '#e4dfd3' : '#1f1914';
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = S.role === 'def' ? '#e4dfd3' : '#1f1914';
  let html;
  const p = S.payload;
  if (!S.client || S.rejected) html = joinScreen();
  else if (!S.joined || !p) html = waitScreen('Connecting', S.conn === 'error' ? 'Can\u2019t reach the laptop. Check the code, and check the game page is still open on the laptop.' : `Looking for game <b>${esc(S.code)}</b>\u2026`);
  else if (p.stage === 'lobby') html = lobbyScreen(p);
  else if (p.stage === 'setup') html = p.setupDone ? waitScreen('Ready', 'Waiting for your opponent to finish setting up.') : setupHTML(S, p.view);
  else if (p.stage === 'reveal') html = revealScreen(p);
  else if (p.stage === 'over') html = overScreen(p);
  else html = planningScreen(p);
  if (S.conn !== 'open' && S.client && !S.rejected) html += `<div class="conn">Reconnecting\u2026</div>`;
  if (S.ui.help) html += helpOverlay();
  const y = window.scrollY;
  const stageKey = (p && p.stage) + (p && p.view ? p.view.day + p.view.phase : '') + (S.setup ? S.setup.step : '');
  app.innerHTML = html;
  if (stageKey !== S.lastStageKey) {
    S.lastStageKey = stageKey;
    window.scrollTo(0, 0);
  } else window.scrollTo(0, y);
  const top = $('.top');
  if (top) document.documentElement.style.setProperty('--top-h', top.offsetHeight - 1 + 'px');
  if (S.ui.sheet && p && p.stage === 'planning' && !lockedNow()) renderSheet();
  else if (S.ui.sheet) {
    S.ui.sheet = null;
    renderSheet();
  }
}

function helpOverlay() {
  return `<div class="scrim on" data-act="help"></div><div class="sheet on"><div class="grab"></div><div class="sheet-head"><span class="badge">${icon('info')}</span><div><h2>How to play</h2><p>${S.role === 'att' ? 'You lead the army attacking the castle.' : 'You defend the castle.'}</p></div><button class="iconbtn" data-act="help" aria-label="Close">${icon('close')}</button></div><div class="help">${helpHTML()}</div></div>`;
}

// ---------------------------------------------------------------- input
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && !el.disabled) {
    const act = el.dataset.act;
    if (S.payload && S.payload.stage === 'setup' && setupClick(S, el, render, send)) return;
    handle(act, el);
    return;
  }
  const wedge = e.target.closest('[data-sector]');
  if (wedge && S.payload && S.payload.stage === 'planning') {
    S.ui.sector = +wedge.dataset.sector;
    render();
    return;
  }
  if (S.payload && S.payload.stage === 'setup') setupClick(S, e.target, render, send);
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.matches('input[type=range][data-k]') && S.ui.sheet) {
    S.ui.sheet.order[el.dataset.k] = +el.value;
    const vEl = el.closest('.param').querySelector('.v');
    if (vEl) vEl.firstChild.textContent = el.value;
    clearTimeout(window.__rt);
    window.__rt = setTimeout(renderSheet, 120);
    return;
  }
  if (S.payload && S.payload.stage === 'setup') setupInput(S, el, render);
});

function handle(act, el) {
  const v = S.payload && S.payload.view;
  switch (act) {
    case 'pickrole': {
      // keep what was typed before the screen redraws
      const c = $('#code'), n = $('#name');
      if (c) S.code = normaliseCode(c.value);
      if (n) S.name = n.value;
      S.ui.joinRole = el.dataset.r;
      document.body.dataset.side = el.dataset.r;
      return render();
    }
    case 'join': {
      const code = normaliseCode($('#code').value);
      const name = $('#name').value.trim();
      if (!code) return toast('Enter the code shown on the laptop.');
      if (!S.ui.joinRole) return toast('Choose a side.');
      keepAwake();
      S.code = code;
      S.role = S.ui.joinRole;
      S.name = name;
      ls.set('sgwk-name', name);
      S.rejected = null;
      if (S.client) S.client.close();
      const u = new URL(location.href);
      u.searchParams.set('code', code);
      u.searchParams.set('role', S.role);
      history.replaceState(null, '', u);
      return connect();
    }
    case 'help':
      S.ui.help = !S.ui.help;
      return render();
    case 'tab':
      S.ui.tab = el.dataset.tab;
      return render();
    case 'quick':
      return openSheet({ id: el.dataset.id, sector: +el.dataset.sector });
    case 'open': {
      const a = ACTIONS[el.dataset.id];
      const pre = {};
      if (S.ui.sector != null && a.params[0] && a.params[0].type === 'sector') {
        const opts = a.params[0].options(planView(), {}, { orders: S.draft.orders, index: -1 });
        const o = opts.find((x) => x.value === S.ui.sector);
        if (o && !o.disabled) pre.sector = S.ui.sector;
        // the selected wall can't take this order: let the sheet pick one that can
        const ctx = { orders: S.draft.orders, index: -1 };
        if (pre.sector != null && checkOrder(planView(), S.role, completeOrder(planView(), S.role, { id: a.id, ...pre }, ctx), ctx)) delete pre.sector;
      }
      return openSheet({ id: a.id, ...pre });
    }
    case 'explain': {
      const a = ACTIONS[el.dataset.id];
      return toast(`${a.name}: ${el.dataset.why}`);
    }
    case 'edit':
      if (lockedNow()) return;
      return openSheet(S.draft.orders[+el.dataset.i], +el.dataset.i);
    case 'nothing':
      return toast('Choose an order from the tabs below the map.');
    case 'close':
      return closeSheet();
    case 'pick':
      return sheetPick(el.dataset.k, JSON.parse(el.dataset.v));
    case 'cnt': {
      const o = S.ui.sheet.order;
      const a = ACTIONS[o.id];
      const p = a.params.find((x) => x.k === el.dataset.k);
      const ctx = sheetCtx();
      const max = p.max(planView(), o, ctx), min = p.min ? p.min(planView(), o, ctx) : 0;
      const step = Math.max(1, Math.round(max / 20));
      o[p.k] = Math.max(min, Math.min(max, (o[p.k] || 0) + (+el.dataset.d) * (max > 40 ? step : 1)));
      return renderSheet();
    }
    case 'commit':
      return sheetCommit();
    case 'remove':
      S.draft.orders.splice(S.ui.sheet.index, 1);
      saveDraft();
      closeSheet();
      return render();
    case 'lock': {
      const pv = planView();
      const { ok, errors } = validateOrders(pv, S.role, S.draft.orders);
      if (errors.length) {
        S.draft.orders = ok;
        saveDraft();
        toast(errors[0]);
        return render();
      }
      send({ t: 'orders', turn: currentTurn(), payload: payloadOut() });
      return;
    }
    case 'unlock':
      send({ t: 'unlock', turn: currentTurn() });
      return;
    case 'adv-toggle': {
      const early = v.day <= 2;
      const wasOpen = S.ui.advisorOpen ?? (early && ls.get('sgwk-advice', 'on') !== 'off');
      S.ui.advisorOpen = !wasOpen;
      if (wasOpen && early) ls.set('sgwk-advice', 'off');
      return render();
    }
    case 'adv-add': {
      const x = currentAdvice()[+el.dataset.i];
      if (!x) return;
      const err = addAdvice(x);
      if (err) toast(err);
      return render();
    }
    case 'adv-all': {
      let err = null;
      for (const x of currentAdvice()) if (x.kind === 'order') err = addAdvice(x) || err;
      if (err) toast(err);
      return render();
    }
    case 'post': {
      const s = +el.dataset.s, k = el.dataset.k, d = +el.dataset.d;
      const pv = planView();
      const step = 1;
      if (d > 0 && pv.me.reserve[k] < step) return toast('There is no one left in the reserve.');
      if (d < 0 && S.draft.posture[s][k] < step) return;
      S.draft.posture[s][k] += d * step;
      saveDraft();
      return render();
    }
    case 'preset':
      applyPreset(v, el.dataset.p);
      saveDraft();
      return render();
    case 'rations':
      S.draft.rations = el.dataset.r;
      saveDraft();
      return render();
  }
}

// long-press on a stepper repeats
let holdTimer = null;
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('[data-act=post],[data-act=cnt]');
  if (!el) return;
  holdTimer = setTimeout(function rep() {
    el.click();
    holdTimer = setTimeout(rep, 90);
  }, 420);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => document.addEventListener(t, () => clearTimeout(holdTimer)));

// keep the phone awake while a game is on
let wake = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wake && document.visibilityState === 'visible') {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => (wake = null));
    }
  } catch (e) {}
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('click', keepAwake, { once: true });

// ---------------------------------------------------------------- boot
if (S.code && S.role) connect();
render();
window.__S = S;
