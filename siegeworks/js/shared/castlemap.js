// The engraved castle plan shown on both phones. Same geometry for both
// sides; what is drawn depends on what that side knows.
import { SECTOR_COUNT, SECTOR_SHORT, TERRAIN, towerLeftOf, towerRightOf } from '../engine/data.js';
import { tunnelNeed } from '../engine/views.js';

const C = 160;
const R_WALL = 88;
const deg = (a) => (a * Math.PI) / 180;
const pt = (r, a) => [C + r * Math.cos(deg(a)), C + r * Math.sin(deg(a))];
const f = (n) => Math.round(n * 10) / 10;
export const sectorAngle = (i) => -90 + 60 * i;
const towerAngle = (t) => sectorAngle(t) + 30;
const towerPt = (t, r = R_WALL) => pt(r, towerAngle(t));
// a point along the wall face of sector s, at fraction u (0..1), offset radially by dr
function wallPt(s, u, dr = 0) {
  const a = towerPt((s + 5) % 6, R_WALL + dr);
  const b = towerPt(s, R_WALL + dr);
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
}
const P = (p) => `${f(p[0])},${f(p[1])}`;

function glyph(name, x, y, size, cls = '') {
  return `<use href="#g-${name}" x="${f(x - size / 2)}" y="${f(y - size / 2)}" width="${size}" height="${size}" class="${cls}"/>`;
}

const GLYPHS = {
  treb: '<path d="M3 21h18M7 21l5-9 5 9M12 12l7-8" fill="none" stroke-width="2"/><circle cx="6" cy="16" r="2"/>',
  mang: '<path d="M3 20h18M6 20l2-5h8l2 5M9 15l8-8" fill="none" stroke-width="2"/><circle cx="18" cy="6" r="2"/>',
  stower: '<rect x="7" y="4" width="10" height="17" rx="1"/><path d="M7 9h10M7 14h10" stroke-width="1.5"/>',
  ram: '<path d="M3 13l9-6 9 6v5H3z"/><path d="M1 16h4" stroke-width="2"/>',
  flame: '<path d="M12 22c-4 0-6-3-6-6 0-4 4-6 4-11 3 2 4 5 4 7 1-1 2-2 2-4 2 2 3 5 3 8 0 3-3 6-7 6z"/>',
  ear: '<path d="M8 9a5 5 0 0 1 10 0c0 3-2 4-3 5.5S14 19 11 19" fill="none" stroke-width="2.2"/>',
  spikes: '<path d="M3 20l3-9 3 9 3-11 3 11 3-9 3 9z"/>',
  granary: '<path d="M3 21V10l9-7 9 7v11z"/>',
  well: '<circle cx="12" cy="13" r="7" fill="none" stroke-width="3"/><path d="M4 7h16" stroke-width="2.5"/>',
  door: '<path d="M6 22V9a6 6 0 0 1 12 0v13z"/>',
  house: '<path d="M4 21v-9l8-7 8 7v9z"/>',
  dig: '<path d="M4 20L14 10M8 6c4-2 9-1 12 3" fill="none" stroke-width="2.4"/>',
};

export function castleMapSVG(v, opts = {}) {
  const role = opts.role || v.role;
  const sel = opts.selected;
  const draft = opts.setup || null; // defender design preview
  const parts = [];
  const defs = Object.entries(GLYPHS).map(([k, g]) => `<symbol id="g-${k}" viewBox="0 0 24 24">${g}</symbol>`).join('');
  parts.push(`<defs>${defs}
    <pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" class="cm-hatchline"/></pattern>
  </defs>`);

  // ground wedges (clickable)
  for (let i = 0; i < SECTOR_COUNT; i++) {
    const s = v.sectors[i];
    const a0 = sectorAngle(i) - 30, a1 = sectorAngle(i) + 30;
    const outer = [pt(156, a0), pt(156, a1)];
    const terr = s.terrain;
    const cls = ['cm-wedge', `t-${terr}`, sel === i ? 'is-sel' : '', s.captured ? 'is-captured' : ''].join(' ');
    parts.push(`<path class="${cls}" data-sector="${i}" d="M${C},${C} L${P(outer[0])} A156,156 0 0 1 ${P(outer[1])} Z"/>`);
  }
  // terrain texture outside the moat
  for (let i = 0; i < SECTOR_COUNT; i++) {
    const s = v.sectors[i];
    const t = s.terrain;
    if (t === 'open') continue;
    const a = sectorAngle(i);
    for (let k = 0; k < 7; k++) {
      const r = 124 + (k % 3) * 9;
      const aa = a - 22 + k * 7.5;
      const p = pt(r, aa);
      if (t === 'river') parts.push(`<path class="cm-river" d="M${f(p[0] - 5)},${f(p[1])} q2.5,-3 5,0 t5,0"/>`);
      else if (t === 'marsh') parts.push(`<path class="cm-reed" d="M${f(p[0])},${f(p[1] + 3)} v-6 M${f(p[0] + 2)},${f(p[1] + 3)} l1.5,-5"/>`);
      else if (t === 'rock') parts.push(`<path class="cm-rock" d="M${f(p[0] - 3)},${f(p[1] + 2)} l2,-4 l3,1 l1,3z"/>`);
      else if (t === 'cliff') parts.push(`<path class="cm-cliff" d="M${f(p[0] - 4)},${f(p[1] + 3)} l4,-7 l4,7"/>`);
    }
  }

  // moat
  for (let i = 0; i < SECTOR_COUNT; i++) {
    const s = v.sectors[i];
    if (s.terrain === 'cliff') continue;
    const start = Math.max(1, s.moat.start + (draft ? draft.deepen.filter((x) => x === i).length : 0));
    const depth = draft ? start : s.moat.depth;
    const w = s.terrain === 'river' ? 16 : 3 + 9 * (depth / Math.max(1, start));
    const r0 = R_WALL + 9, r1 = r0 + Math.max(1.5, w);
    const a = towerAngle((i + 5) % 6), b = towerAngle(i);
    const q = [pt(r0 / Math.cos(deg(0)), a), pt(r0, b), pt(r1, b), pt(r1, a)];
    // use the hex edge so the moat runs parallel to the wall
    const ia = towerPt((i + 5) % 6, r0), ib = towerPt(i, r0), oa = towerPt((i + 5) % 6, r1), ob = towerPt(i, r1);
    parts.push(`<path class="cm-moat ${s.moat.wet || s.terrain === 'river' ? 'wet' : 'dry'} ${depth <= 0.25 && s.terrain !== 'river' ? 'filled' : ''}" d="M${P(ia)} L${P(ib)} L${P(ob)} L${P(oa)} Z"/>`);
  }

  // baileys: inner buildings
  for (let i = 0; i < SECTOR_COUNT; i++) {
    const s = v.sectors[i];
    const a = sectorAngle(i);
    const bx = pt(58, a - 9), sx = pt(58, a + 11);
    const town = (v.town || []).find((b) => b.sector === i);
    if (town && !town.destroyed) parts.push(glyph('house', bx[0], bx[1], 10, 'cm-house'));
    else if (town) parts.push(`<circle class="cm-ruin" cx="${f(bx[0])}" cy="${f(bx[1])}" r="3"/>`);
    if (!s.store.destroyed) parts.push(`<rect class="cm-store" x="${f(sx[0] - 4)}" y="${f(sx[1] - 3)}" width="8" height="6" rx="1"/>`);
    // secrets
    const gr = draft ? draft.granary === i : v.buildings.granary && v.buildings.granary.sector === i;
    const we = draft ? draft.well === i : v.buildings.well && v.buildings.well.sector === i;
    if (gr) {
      const p = pt(40, a + 12);
      parts.push(glyph('granary', p[0], p[1], 11, 'cm-secret'));
    }
    if (we) {
      const p = pt(40, a - 12);
      parts.push(glyph('well', p[0], p[1], 11, 'cm-secret'));
    }
  }

  // walls
  for (let i = 0; i < SECTOR_COUNT; i++) {
    const s = v.sectors[i];
    const thick = draft ? 10 + 5 * draft.thicken.filter((x) => x === i).length : s.wall.max;
    const sw = 5 + (thick - 10) * 0.45;
    const ratio = draft ? 1 : s.wall.hp / s.wall.max;
    const cls = `cm-wall ${ratio < 0.34 ? 'crit' : ratio < 0.67 ? 'hurt' : ''} ${s.captured ? 'lost' : ''}`;
    const a = towerPt((i + 5) % 6), b = towerPt(i);
    if (s.wall.breached && !draft) {
      parts.push(`<path class="${cls}" stroke-width="${f(sw)}" d="M${P(a)} L${P(wallPt(i, 0.38))} M${P(wallPt(i, 0.62))} L${P(b)}"/>`);
      for (let k = 0; k < 5; k++) {
        const p = wallPt(i, 0.42 + k * 0.04, (k % 2 ? 3 : -2));
        parts.push(`<circle class="cm-rubble" cx="${f(p[0])}" cy="${f(p[1])}" r="${1.6 + (k % 3) * 0.5}"/>`);
      }
    } else parts.push(`<path class="${cls}" stroke-width="${f(sw)}" d="M${P(a)} L${P(b)}"/>`);
    // hoardings
    const hoard = draft ? (draft.hoardings.includes(i) ? 1 : 0) : s.wall.hoardHp > 0 ? s.wall.hoard : 0;
    if (hoard) {
      const ha = wallPt(i, 0.08, sw / 2 + 3), hb = wallPt(i, 0.92, sw / 2 + 3);
      parts.push(`<path class="cm-hoard ${hoard === 2 ? 'stone' : ''}" d="M${P(ha)} L${P(hb)}"/>`);
    }
    // gate
    const isGate = draft ? draft.gate === i : s.gate;
    if (isGate) {
      const g = wallPt(i, 0.5);
      const open = !draft && s.gateOpen;
      parts.push(`<rect class="cm-gate ${open ? 'open' : ''}" x="${f(g[0] - 7)}" y="${f(g[1] - 7)}" width="14" height="14" rx="2" transform="rotate(${sectorAngle(i) + 90} ${f(g[0])} ${f(g[1])})"/>`);
    }
    const isPostern = draft ? draft.postern === i : s.postern;
    if (isPostern) {
      const p = wallPt(i, 0.78, -7);
      parts.push(glyph('door', p[0], p[1], 9, 'cm-postern'));
    }
    // retrenchment
    if ((draft && draft.retrench.includes(i)) || s.retrench) {
      const ra = wallPt(i, 0.25, -14), rb = wallPt(i, 0.75, -14);
      parts.push(`<path class="cm-retrench" d="M${P(ra)} L${P(rb)}"/>`);
    }
  }
  // towers
  for (let t = 0; t < SECTOR_COUNT; t++) {
    const tw = v.towers[t];
    const great = draft ? draft.greattower.includes(t) : tw.great;
    const p = towerPt(t);
    const r = great ? 9.5 : 7;
    const ratio = draft ? 1 : tw.hp / tw.max;
    if (!draft && tw.hp <= 0) parts.push(`<path class="cm-tower-fallen" d="M${f(p[0] - 6)},${f(p[1] - 6)} l12,12 M${f(p[0] + 6)},${f(p[1] - 6)} l-12,12"/>`);
    else parts.push(`<circle class="cm-tower ${great ? 'great' : ''} ${ratio < 0.5 ? 'hurt' : ''} ${opts.towerSel === t ? 'is-sel' : ''}" data-tower="${t}" cx="${f(p[0])}" cy="${f(p[1])}" r="${r}"/>`);
  }
  // keep
  const kr = v.keep.hp / v.keep.max;
  parts.push(`<rect class="cm-keep ${kr < 0.5 ? 'hurt' : ''}" x="${C - 15}" y="${C - 15}" width="30" height="30" rx="2"/>`);
  parts.push(`<rect class="cm-keep-inner" x="${C - 8}" y="${C - 8}" width="16" height="16"/>`);

  if (!draft) {
    // garrison
    for (let i = 0; i < SECTOR_COUNT; i++) {
      const s = v.sectors[i];
      const p = pt(70, sectorAngle(i));
      if (s.captured) {
        parts.push(`<text class="cm-lodge" x="${f(p[0])}" y="${f(p[1] + 4)}">${s.lodgement}</text>`);
        continue;
      }
      if (role === 'def' && v.me) {
        const g = (opts.posture || v.me.posture)[i];
        const n = g.s + g.a + g.m;
        parts.push(`<text class="cm-count" x="${f(p[0])}" y="${f(p[1] + 4)}">${n}</text>`);
      } else {
        const band = s.scout ? null : v.bands[i];
        if (s.scout) parts.push(`<text class="cm-count scouted" x="${f(p[0])}" y="${f(p[1] + 4)}">${s.scout.s + s.scout.a + s.scout.m}</text>`);
        else {
          for (let k = 0; k <= band; k++) {
            const q = pt(70, sectorAngle(i) - 6 + k * 4);
            parts.push(`<line class="cm-tally" x1="${f(q[0])}" y1="${f(q[1] - 5)}" x2="${f(q[0])}" y2="${f(q[1] + 5)}" transform="rotate(${sectorAngle(i) + 90} ${f(q[0])} ${f(q[1])})"/>`);
          }
        }
      }
    }
    if (role === 'def' && v.me) {
      const r = opts.reserve || v.me.reserve;
      parts.push(`<text class="cm-count keep" x="${C}" y="${C + 4}">${r.s + r.a + r.m}</text>`);
      for (let i = 0; i < SECTOR_COUNT; i++) {
        const s = v.sectors[i];
        if (s.listen) {
          const p = wallPt(i, 0.22, -9);
          parts.push(glyph('ear', p[0], p[1], 9, 'cm-listen'));
        }
        if (s.traps) {
          const p = wallPt(i, 0.3, 18);
          parts.push(glyph('spikes', p[0], p[1], 8 + s.traps * 2, 'cm-trap'));
        }
      }
    }
    // tunnels
    const tunnels = role === 'att' && v.me ? v.me.tunnels : role === 'def' ? v.tunnelsKnown || [] : [];
    for (const t of tunnels) {
      const s = v.sectors[t.sector];
      const need = tunnelNeed(s) + 3;
      const frac = Math.min(1, t.progress / need);
      const a = sectorAngle(t.sector) + 14;
      const p0 = pt(146, a), p1 = pt(146 - frac * 100, a);
      parts.push(`<path class="cm-tunnel" d="M${P(p0)} L${P(p1)}"/>`);
      parts.push(glyph('dig', p1[0], p1[1], 9, 'cm-dig'));
    }
    // engines
    const bySector = {};
    for (const e of v.engines) (bySector[e.sector] ||= []).push(e);
    for (const [s, list] of Object.entries(bySector)) {
      list.forEach((e, k) => {
        const a = sectorAngle(+s) - 16 + k * 10;
        let r = 138;
        if (e.type === 'siegetower') r = [146, 132, 120, 108][e.step || 0];
        if (e.type === 'ram' && v.sectors[s].moat.depth <= 0.25) r = 114;
        const p = pt(r, a);
        const g = { trebuchet: 'treb', mangonel: 'mang', siegetower: 'stower', ram: 'ram' }[e.type];
        parts.push(glyph(g, p[0], p[1], e.type === 'trebuchet' ? 14 : 12, `cm-engine ${e.moving ? 'moving' : ''}`));
      });
    }
    // fires
    for (const fi of v.fires) {
      let p;
      const s = fi.sector;
      if (fi.kind === 'hoard') p = wallPt(s, 0.5, 6);
      else if (fi.kind === 'gate') p = wallPt(s, 0.5, 0);
      else if (fi.kind === 'store') p = pt(58, sectorAngle(s) + 11);
      else if (fi.kind === 'town') p = pt(58, sectorAngle(s) - 9);
      else {
        const e = v.engines.find((x) => x.id === fi.ref);
        if (!e) continue;
        p = pt(132, sectorAngle(e.sector));
      }
      parts.push(glyph('flame', p[0], p[1] - 4, 8 + fi.intensity * 1.6, 'cm-fire'));
    }
  }

  // labels
  for (let i = 0; i < SECTOR_COUNT; i++) {
    const p = pt(150, sectorAngle(i));
    parts.push(`<text class="cm-label ${sel === i ? 'is-sel' : ''}" x="${f(p[0])}" y="${f(p[1] + 4)}">${SECTOR_SHORT[i]}</text>`);
  }
  return `<svg class="castlemap" viewBox="0 0 320 320" role="img" aria-label="Castle plan">${parts.join('')}</svg>`;
}
