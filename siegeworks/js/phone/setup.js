// Before the siege: the attacker musters an army, the defender fortifies the
// castle and hides its granary, well and postern.
import {
  SECTOR_NAMES, SECTOR_SHORT, TOWER_NAMES, TERRAIN, COMMANDERS, MUSTER, MUSTER_POINTS, DESIGN, DESIGN_POINTS, BASE, ENGINES, MAPS,
  musterCost, designCost, musterEngines, validateSetup,
} from '../engine/index.js';
import { icon } from '../shared/icons.js';
import { castleMapSVG } from '../shared/castlemap.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function initSetup(S, v) {
  if (S.role === 'att') return { step: 0, commander: null, muster: {}, deploy: {} };
  const assail = v.sectors.filter((s) => TERRAIN[s.terrain].ram).map((s) => s.id);
  return {
    step: 0,
    commander: null,
    design: { thicken: [], deepen: [], hoardings: [], retrench: [], greattower: [] },
    gate: assail[0] ?? 0,
    postern: null,
    granary: null,
    well: null,
    sel: assail[0] ?? 0,
    towerSel: null,
  };
}

const FIRST_PICK = { att: 'engineer', def: 'stalwart' };
const REC_MUSTER = { trebuchet: 1, siegetower: 1, men: 1, ladders: 1, supplies: 2, pitch: 1 };
const rec = (act, title, note) => `<button class="rec" data-act="${act}">${icon('scroll')}<span><b>${title}</b><span>${note}</span></span></button>`;

const steps = (n, at) => `<div class="steps">${Array.from({ length: n }, (_, i) => `<span class="${i <= at ? 'on' : ''}"></span>`).join('')}</div>`;

function commanderStep(S) {
  const list = COMMANDERS[S.role];
  return `<h2>Choose your commander</h2>
    <p class="note">Each commander changes a few rules in your favour for the whole game.</p>
    <div class="cards">${Object.entries(list).map(([k, c]) => `<button class="ccard ${S.setup.commander === k ? 'on' : ''}" data-act="su-cmd" data-k="${k}"><div class="cn">${esc(c.name)}</div><div class="ct">${esc(c.title)}${FIRST_PICK[S.role] === k ? '<span class="tag">Good first choice</span>' : ''}</div><div class="cp">${esc(c.perk)}</div></button>`).join('')}</div>`;
}

function stepper(act, key, val, canInc) {
  return `<div class="mini"><button data-act="${act}" data-k="${key}" data-d="-1" aria-label="less" ${val <= 0 ? 'disabled' : ''}>${icon('minus')}</button><span>${val}</span><button data-act="${act}" data-k="${key}" data-d="1" aria-label="more" ${canInc ? '' : 'disabled'}>${icon('plus')}</button></div>`;
}

// ---------------------------------------------------------------- attacker
function musterStep(S) {
  const m = S.setup.muster;
  const left = MUSTER_POINTS - musterCost(m);
  const B = BASE.att;
  const army = {
    men: B.men + 16 * (m.men || 0), archers: B.archers + 10 * (m.archers || 0), sappers: B.sappers + 8 * (m.sappers || 0),
    gold: B.gold + 15 * (m.gold || 0), timber: B.timber + 15 * (m.timber || 0), supplies: B.supplies + 12 * (m.supplies || 0),
    pitch: B.pitch + 4 * (m.pitch || 0), ladders: B.ladders + 6 * (m.ladders || 0),
  };
  const eng = musterEngines(m);
  const rows = Object.entries(MUSTER).map(([k, d]) => {
    const n = m[k] || 0;
    const can = n < d.max && left >= d.pts;
    return `<div class="buyrow"><div><div class="bn">${esc(d.name)}</div><div class="bd">${d.pts} point${d.pts > 1 ? 's' : ''} each, up to ${d.max}</div></div>${stepper('su-buy', k, n, can)}</div>`;
  });
  return `<h2>Build your army</h2>
    <p class="note">Every army starts with men, archers, sappers and some supplies. Spend points to add engines and more of everything else.</p>
    ${rec('su-rec-muster', 'Use the recommended army', 'A trebuchet to break walls, a siege tower to get men onto them, and extra men, ladders, supplies and pitch.')}
    <div class="pts"><span class="big">${left}<small> points left of ${MUSTER_POINTS}</small></span></div>
    <div class="summary">
      <span class="chip">${icon('men')}<b>${army.men}</b><small>men-at-arms</small></span>
      <span class="chip">${icon('arrow')}<b>${army.archers}</b><small>archers</small></span>
      <span class="chip">${icon('pick')}<b>${army.sappers}</b><small>sappers</small></span>
      <span class="chip">${icon('gold')}<b>${army.gold}</b><small>gold</small></span>
      <span class="chip">${icon('timber')}<b>${army.timber}</b><small>timber</small></span>
      <span class="chip">${icon('supplies')}<b>${army.supplies}</b><small>supplies</small></span>
      <span class="chip">${icon('pitch')}<b>${army.pitch}</b><small>pitch</small></span>
      <span class="chip">${icon('ladder')}<b>${army.ladders}</b><small>ladders</small></span>
      <span class="chip">${icon('trebuchet')}<b>${eng.length}</b><small>engines</small></span>
    </div>
    ${rows.join('')}`;
}

function deployStep(S, v) {
  const eng = musterEngines(S.setup.muster);
  const rows = eng.map((e) => {
    const cur = S.setup.deploy[e.key];
    const chips = v.sectors.map((s, i) => {
      const t = TERRAIN[s.terrain];
      const bad = (e.type === 'siegetower' && !t.tower) || (e.type === 'ram' && !t.ram) || (e.type === 'mangonel' && !t.mangonel);
      return `<button class="${cur === i ? 'on' : ''}" data-act="su-dep" data-k="${e.key}" data-s="${i}" ${bad ? 'disabled' : ''}>${SECTOR_SHORT[i]}</button>`;
    });
    return `<div class="place"><div class="pl">${icon(e.type === 'siegetower' ? 'tower' : e.type === 'ram' ? 'ram' : e.type === 'trebuchet' ? 'trebuchet' : 'catapult')}${ENGINES[e.type].name}<small>${cur == null ? 'Choose a wall' : 'Facing the ' + SECTOR_NAMES[cur] + ' wall'}</small></div><div class="sixchips">${chips.join('')}</div></div>`;
  });
  const map = MAPS[v.mapId];
  return `<h2>Place your engines</h2>
    <p class="note">${esc(map.name)}. ${esc(map.blurb)} Choose which wall each engine faces. You won\u2019t see where the gate is until the siege starts. Engines can be moved later, but it takes time.</p>
    ${rec('su-rec-deploy', 'Put every engine against one wall', `Use the ${SECTOR_NAMES[bestFront(v)]} wall. Breaking through one wall is worth more than damaging several.`)}
    <div class="mapwrap" style="padding:0">${castleMapSVG({ ...v, engines: eng.filter((e) => S.setup.deploy[e.key] != null).map((e, i) => ({ id: 'p' + i, type: e.type, sector: S.setup.deploy[e.key], step: 0 })) }, { role: 'att', selected: null })}</div>
    <div class="note">${v.sectors.map((s, i) => `${SECTOR_SHORT[i]}: ${TERRAIN[s.terrain].name}`).join('. ')}.</div>
    ${rows.join('')}`;
}

// ---------------------------------------------------------------- defender
function fortifyStep(S, v) {
  const st = S.setup;
  const d = st.design;
  const left = DESIGN_POINTS - designCost(d);
  const s = st.sel;
  const sec = v.sectors[s];
  const terr = TERRAIN[sec.terrain];
  const count = (k) => d[k].filter((x) => x === s).length;
  const tog = (k, label, note, max, ok = true) => {
    const n = count(k);
    const can = ok && n < max && left >= DESIGN[k].pts;
    return `<div class="toggle"><div><div class="tn">${label}</div><div class="td">${note}</div></div>${stepper('su-sec', k, n, can)}</div>`;
  };
  const t = st.towerSel;
  const castle = ['soldiers', 'archers', 'militia', 'food', 'oil', 'arrows', 'materials'].map((k) => {
    const def = DESIGN[k];
    const n = d[k] || 0;
    return `<div class="buyrow"><div><div class="bn">${esc(def.name)}</div><div class="bd">${def.pts} point${def.pts > 1 ? 's' : ''}, up to ${def.max}</div></div>${stepper('su-castle', k, n, n < def.max && left >= def.pts)}</div>`;
  });
  return `<h2>Fortify the castle</h2>
    ${rec('su-rec-design', 'Use the recommended defences', 'Thicker walls at the gate and the wall beside it, hoardings at the gate, two deeper moats, and more soldiers, food, oil and arrows.')}
    <div class="pts"><span class="big">${left}<small> points left of ${DESIGN_POINTS}</small></span></div>
    <p class="note">Tap a wall on the plan to strengthen it. Tap a tower (the circles between walls) to make it a great tower.</p>
    <div class="mapwrap" style="padding:0">${castleMapSVG(v, { role: 'def', selected: s, setup: { ...d, gate: st.gate, postern: st.postern, granary: st.granary, well: st.well }, towerSel: t })}</div>
    <div class="sector-card" style="margin:0"><h3>${SECTOR_NAMES[s]} wall <span>${terr.name}</span></h3><div class="facts"><span>${esc(terr.note)}</span></div>
      <div class="toggles">
        ${tog('thicken', 'Thicken wall', `Strength is ${10 + 5 * count('thicken')}. Adds 5 for 2 points.`, 2)}
        ${tog('deepen', 'Deepen moat', terr.fillable ? `Depth is ${2 + count('deepen')}. Adds 1 for 1 point, so the enemy takes longer to fill it.` : 'This moat can\u2019t be deepened.', 2, terr.fillable)}
        ${tog('hoardings', 'Hoardings', 'A wooden gallery on the wall. Ladder and tower assaults here are 25% harder, but fire can burn it. 1 point.', 1)}
        ${tog('retrench', 'Retrenchment', 'An earth bank behind the wall. Attacks through a breach, the gate or a tunnel here are 50% harder. 2 points.', 1)}
      </div>
    </div>
    ${t != null ? `<div class="sector-card" style="margin:8px 0 0"><h3>${TOWER_NAMES[t]}</h3><div class="toggle"><div><div class="tn">Great tower</div><div class="td">A stronger tower with a mangonel on top that can shoot enemy engines facing the walls beside it. 3 points.</div></div>${stepper('su-tower', 'greattower', d.greattower.includes(t) ? 1 : 0, !d.greattower.includes(t) && left >= 3)}</div></div>` : ''}
    <h3 style="margin:20px 0 4px">For the whole castle</h3>
    ${castle.join('')}`;
}

function secretsStep(S, v) {
  const st = S.setup;
  const row = (k, label, note, disabledFn) => `<div class="place"><div class="pl">${icon(k === 'gate' ? 'gate' : k === 'postern' ? 'door' : k)}${label}<small>${note}</small></div><div class="sixchips">${v.sectors.map((s, i) => `<button class="${st[k] === i ? 'on' : ''}" data-act="su-place" data-k="${k}" data-s="${i}" ${disabledFn && disabledFn(s, i) ? 'disabled' : ''}>${SECTOR_SHORT[i]}</button>`).join('')}</div></div>`;
  return `<h2>Place the gate and your secrets</h2>
    <p class="note">The enemy can see the gate. Only you know where the postern, granary and well are, unless a traitor or a captured rider tells them.</p>
    ${rec('su-rec-secrets', 'Suggest places', 'Puts the postern on the far side from the gate, and the granary and well behind two different walls away from it.')}
    <div class="mapwrap" style="padding:0">${castleMapSVG(v, { role: 'def', selected: null, setup: { ...st.design, gate: st.gate, postern: st.postern, granary: st.granary, well: st.well } })}</div>
    ${row('gate', 'Gate', 'A ram can break it. Your sallies can ride out through it.', (s) => !TERRAIN[s.terrain].ram)}
    ${row('postern', 'Postern', 'A secret door for sallies. Using it shows the enemy where it is, and a traitor can open it for them.', (s, i) => i === st.gate)}
    ${row('granary', 'Granary', 'Where your food is kept. If it burns or this wall falls, you lose much of your food.')}
    ${row('well', 'Well', 'Your water. Carcasses thrown over this wall or a traitor can poison it.')}`;
}

function bestFront(v) {
  const order = [...v.sectors].sort((a, b) => (b.terrain === 'open') - (a.terrain === 'open'));
  const s = order.find((x) => TERRAIN[x.terrain].tower);
  return s ? s.id : 0;
}

function recommendDesign(v, st) {
  const ok = (i) => TERRAIN[v.sectors[i].terrain];
  const g = st.gate;
  const n1 = [(g + 1) % 6, (g + 5) % 6].find((i) => ok(i).tower) ?? (g + 1) % 6;
  const deep = v.sectors.filter((s) => ok(s.id).fillable && s.id !== g).map((s) => s.id).slice(0, 2);
  const d = { thicken: [g, n1], hoardings: [g], deepen: deep, retrench: [], greattower: [], soldiers: 1, food: 2, oil: 1, arrows: 1, militia: 1 };
  while (designCost(d) > DESIGN_POINTS) {
    if (d.militia) d.militia = 0;
    else if (d.arrows) d.arrows = 0;
    else d.deepen.pop();
  }
  return d;
}

export function setupHTML(S, v) {
  const st = S.setup;
  if (!st) return '';
  let body;
  if (st.step === 0) body = commanderStep(S);
  else if (S.role === 'att') body = st.step === 1 ? musterStep(S) : deployStep(S, v);
  else body = st.step === 1 ? fortifyStep(S, v) : secretsStep(S, v);
  const last = st.step === 2;
  let ready = true;
  let hint = '';
  if (st.step === 0 && !st.commander) {
    ready = false;
    hint = 'Choose a commander';
  }
  if (last && S.role === 'att') {
    const missing = musterEngines(st.muster).filter((e) => st.deploy[e.key] == null).length;
    if (missing) {
      ready = false;
      hint = `Place ${missing} more engine${missing > 1 ? 's' : ''}`;
    }
  }
  if (last && S.role === 'def') {
    for (const k of ['gate', 'postern', 'granary', 'well']) if (st[k] == null) {
      ready = false;
      hint = `Place the ${k}`;
      break;
    }
  }
  const label = last ? 'Ready to begin' : 'Next';
  return `<div class="screen">
    ${steps(3, st.step)}
    ${body}
    <div class="sticky-foot" style="display:grid;grid-template-columns:${st.step ? '1fr 2fr' : '1fr'};gap:8px">
      ${st.step ? `<button class="btn" data-act="su-back">Back</button>` : ''}
      <button class="lockbtn" data-act="su-next" ${ready ? '' : 'disabled'}>${ready ? label : hint}</button>
    </div>
  </div>`;
}

export function setupClick(S, el, render, send) {
  const st = S.setup;
  if (!st) return false;
  const v = S.payload.view;
  const act = el.dataset && el.dataset.act;
  if (!act || !act.startsWith('su-')) {
    // map taps
    const tw = el.closest && el.closest('[data-tower]');
    if (tw && S.role === 'def' && st.step === 1) {
      st.towerSel = +tw.dataset.tower;
      render();
      return true;
    }
    const w = el.closest && el.closest('[data-sector]');
    if (w && S.role === 'def' && st.step === 1) {
      st.sel = +w.dataset.sector;
      st.towerSel = null;
      render();
      return true;
    }
    return false;
  }
  const d = +el.dataset.d;
  switch (act) {
    case 'su-cmd':
      st.commander = el.dataset.k;
      break;
    case 'su-buy': {
      const k = el.dataset.k;
      st.muster[k] = Math.max(0, Math.min(MUSTER[k].max, (st.muster[k] || 0) + d));
      if (musterCost(st.muster) > MUSTER_POINTS) st.muster[k]--;
      for (const key of Object.keys(st.deploy)) if (!musterEngines(st.muster).some((e) => e.key === key)) delete st.deploy[key];
      break;
    }
    case 'su-dep':
      st.deploy[el.dataset.k] = +el.dataset.s;
      break;
    case 'su-rec-muster':
      st.muster = { ...REC_MUSTER };
      st.deploy = {};
      break;
    case 'su-rec-deploy': {
      const f = bestFront(v);
      for (const e of musterEngines(st.muster)) {
        const t = TERRAIN[v.sectors[f].terrain];
        st.deploy[e.key] = f;
        if (e.type === 'mangonel' && !t.mangonel) st.deploy[e.key] = f;
      }
      break;
    }
    case 'su-rec-design':
      st.design = recommendDesign(v, st);
      break;
    case 'su-rec-secrets': {
      const g = st.gate;
      const opp = (g + 3) % 6;
      st.postern = opp;
      st.granary = (g + 2) % 6;
      st.well = (g + 4) % 6;
      break;
    }
    case 'su-sec': {
      const k = el.dataset.k;
      const arr = st.design[k];
      if (d > 0) {
        arr.push(st.sel);
        if (designCost(st.design) > DESIGN_POINTS) arr.pop();
      } else {
        const i = arr.lastIndexOf(st.sel);
        if (i >= 0) arr.splice(i, 1);
      }
      break;
    }
    case 'su-tower': {
      const arr = st.design.greattower;
      if (d > 0 && !arr.includes(st.towerSel)) {
        arr.push(st.towerSel);
        if (designCost(st.design) > DESIGN_POINTS) arr.pop();
      } else if (d < 0) st.design.greattower = arr.filter((x) => x !== st.towerSel);
      break;
    }
    case 'su-castle': {
      const k = el.dataset.k;
      st.design[k] = Math.max(0, Math.min(DESIGN[k].max, (st.design[k] || 0) + d));
      if (designCost(st.design) > DESIGN_POINTS) st.design[k]--;
      break;
    }
    case 'su-place': {
      const k = el.dataset.k;
      st[k] = +el.dataset.s;
      if (k === 'gate' && st.postern === st.gate) st.postern = null;
      break;
    }
    case 'su-back':
      st.step = Math.max(0, st.step - 1);
      window.scrollTo(0, 0);
      break;
    case 'su-next':
      if (st.step < 2) {
        st.step++;
        window.scrollTo(0, 0);
        break;
      }
      {
        const choices = S.role === 'att'
          ? { commander: st.commander, muster: st.muster, deploy: st.deploy }
          : { commander: st.commander, design: st.design, gate: st.gate, postern: st.postern, granary: st.granary, well: st.well };
        // validate locally against what we can see (same rules the laptop uses)
        const err = validateSetup({ sectors: v.sectors }, S.role, choices);
        if (err) {
          const t = document.createElement('div');
          t.className = 'toast';
          t.textContent = err;
          document.body.appendChild(t);
          setTimeout(() => t.remove(), 3000);
          return true;
        }
        send({ t: 'setup', choices });
      }
      break;
    default:
      return false;
  }
  render();
  return true;
}

export function setupInput() {}
