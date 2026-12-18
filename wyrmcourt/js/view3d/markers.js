// Move / threat / selection markers drawn on the 3D board.
import * as THREE from 'three';

export const sqX = (sq) => (sq % 8) - 3.5;
export const sqZ = (sq) => 3.5 - Math.floor(sq / 8);

export const COLORS = {
  step: 0xffd27c,
  capture: 0xff6b3d,
  shoot: 0xffa04a,
  bolt: 0x9fb0ff,
  swap: 0x6fe8cc,
  select: 0xe9c47a,
  inspect: 0xe0466a,
  threat: 0xd23c4c,
  last: 0xcaa25a,
  check: 0xff2a1e,
  hover: 0xfff1cf,
};

function canvasTex(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  draw(ctx, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function glowCircle(ctx, cx, cy, r, blur, color = '#fff') {
  ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = blur;
  ctx.fillStyle = color; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
}

function makeTextures() {
  const S = 256, h = S / 2;
  const tex = {};
  // Action markers: white shapes (tinted by the material colour) over a dark keyline and a soft halo,
  // drawn with normal blending so they read on both the pale and the dark squares.
  const KEY = 'rgba(16,10,4,0.62)';
  const halo = (ctx, draw, blur = 18) => { ctx.save(); ctx.shadowColor = 'rgba(255,255,255,0.9)'; ctx.shadowBlur = blur; draw(); ctx.restore(); };
  tex.dot = canvasTex(S, (ctx) => {
    const g = ctx.createRadialGradient(h, h, S * 0.08, h, h, S * 0.3);
    g.addColorStop(0, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
    ctx.fillStyle = KEY; ctx.beginPath(); ctx.arc(h, h, S * 0.125, 0, Math.PI * 2); ctx.fill();
    halo(ctx, () => { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(h, h, S * 0.1, 0, Math.PI * 2); ctx.fill(); }, 10);
  });
  const strokeKeyed = (ctx, path, w) => {
    ctx.lineCap = 'round';
    ctx.strokeStyle = KEY; ctx.lineWidth = w + S * 0.03; path(); ctx.stroke();
    halo(ctx, () => { ctx.strokeStyle = '#fff'; ctx.lineWidth = w; path(); ctx.stroke(); });
  };
  tex.ring = canvasTex(S, (ctx) => {
    strokeKeyed(ctx, () => { ctx.beginPath(); ctx.arc(h, h, S * 0.43, 0, Math.PI * 2); }, S * 0.05);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      strokeKeyed(ctx, () => { ctx.beginPath(); ctx.moveTo(h + Math.cos(a) * S * 0.33, h + Math.sin(a) * S * 0.33); ctx.lineTo(h + Math.cos(a) * S * 0.4, h + Math.sin(a) * S * 0.4); }, S * 0.035);
    }
  });
  tex.cross = canvasTex(S, (ctx) => {
    strokeKeyed(ctx, () => { ctx.beginPath(); ctx.arc(h, h, S * 0.36, 0, Math.PI * 2); }, S * 0.035);
    for (const [a, b, c, d] of [[h, S * 0.02, h, S * 0.2], [h, S * 0.8, h, S * 0.98], [S * 0.02, h, S * 0.2, h], [S * 0.8, h, S * 0.98, h]]) {
      strokeKeyed(ctx, () => { ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); }, S * 0.04);
    }
    ctx.fillStyle = KEY; ctx.beginPath(); ctx.arc(h, h, S * 0.06, 0, Math.PI * 2); ctx.fill();
    halo(ctx, () => { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(h, h, S * 0.042, 0, Math.PI * 2); ctx.fill(); }, 8);
  });
  tex.swirl = canvasTex(S, (ctx) => {
    const path = (arm) => () => {
      ctx.beginPath();
      for (let i = 0; i <= 60; i++) {
        const t = i / 60, a = arm * (Math.PI * 2 / 3) + t * Math.PI * 1.5, r = S * (0.2 + t * 0.26);
        const x = h + Math.cos(a) * r, y = h + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
    };
    for (let arm = 0; arm < 3; arm++) strokeKeyed(ctx, path(arm), S * 0.032);
  });
  tex.square = canvasTex(S, (ctx) => {
    const g = ctx.createRadialGradient(h, h, S * 0.1, h, h, S * 0.72);
    g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0.95)');
    ctx.fillStyle = g; roundRect(ctx, S * 0.04, S * 0.04, S * 0.92, S * 0.92, S * 0.06); ctx.fill();
  });
  tex.frame = canvasTex(S, (ctx) => {
    ctx.save(); ctx.shadowColor = '#fff'; ctx.shadowBlur = 10;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = S * 0.035;
    roundRect(ctx, S * 0.06, S * 0.06, S * 0.88, S * 0.88, S * 0.07); ctx.stroke(); ctx.restore();
  });
  tex.hatch = canvasTex(S, (ctx) => {
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; roundRect(ctx, S * 0.05, S * 0.05, S * 0.9, S * 0.9, S * 0.05); ctx.fill();
    ctx.save(); roundRect(ctx, S * 0.05, S * 0.05, S * 0.9, S * 0.9, S * 0.05); ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = S * 0.035;
    for (let i = -S; i < S * 2; i += S * 0.16) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + S, S); ctx.stroke(); }
    ctx.restore();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = S * 0.025; roundRect(ctx, S * 0.05, S * 0.05, S * 0.9, S * 0.9, S * 0.05); ctx.stroke();
  });
  tex.glow = canvasTex(S, (ctx) => {
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  });
  tex.dash = (() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 16;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 16);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(4, 0, 34, 16);
    const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  return tex;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

export function createMarkers(parent) {
  const tex = makeTextures();
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const group = new THREE.Group();
  group.name = 'markers';
  parent.add(group);

  const pools = {};
  const used = {};
  function mat(texName, color, opacity, additive = true) {
    return new THREE.MeshBasicMaterial({
      map: tex[texName], color: new THREE.Color(color), transparent: true, opacity, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: true, fog: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
  }
  // marker kinds: texture, colour, opacity, size, y, intensity
  const KINDS = {
    step:    { tex: 'dot',    color: COLORS.step,    op: 0.95, size: 0.95, y: 0.012, k: 1.5 },
    capture: { tex: 'ring',   color: COLORS.capture, op: 1.0,  size: 1.0,  y: 0.014, k: 1.7 },
    shoot:   { tex: 'cross',  color: COLORS.shoot,   op: 1.0,  size: 1.0,  y: 0.014, k: 1.7 },
    bolt:    { tex: 'cross',  color: COLORS.bolt,    op: 1.0,  size: 1.0,  y: 0.014, k: 1.8 },
    swap:    { tex: 'swirl',  color: COLORS.swap,    op: 1.0,  size: 1.0,  y: 0.014, k: 1.6 },
    select:  { tex: 'square', color: COLORS.select,  op: 0.30, size: 1.0,  y: 0.008, k: 1.0 },
    selrim:  { tex: 'frame',  color: COLORS.select,  op: 0.9,  size: 1.0,  y: 0.009, k: 1.5 },
    inspect: { tex: 'hatch',  color: COLORS.inspect, op: 0.36, size: 1.0,  y: 0.008, k: 1.0 },
    insrim:  { tex: 'frame',  color: COLORS.inspect, op: 0.9,  size: 1.0,  y: 0.009, k: 1.4 },
    threat:  { tex: 'square', color: COLORS.threat,  op: 0.20, size: 1.0,  y: 0.006, k: 1.0 },
    last:    { tex: 'square', color: COLORS.last,    op: 0.16, size: 1.0,  y: 0.005, k: 1.0 },
    check:   { tex: 'glow',   color: COLORS.check,   op: 0.9,  size: 1.5,  y: 0.011, k: 1.6 },
    hover:   { tex: 'frame',  color: COLORS.hover,   op: 0.55, size: 1.0,  y: 0.010, k: 1.0 },
  };
  const materials = {};
  for (const [k, d] of Object.entries(KINDS)) {
    const m = mat(d.tex, d.color, d.op, k === 'hover' || k === 'selrim' || k === 'insrim');
    m.color.multiplyScalar(d.k);
    materials[k] = m;
  }

  // x-ray twins: the same marker drawn faintly only where a piece stands in front of it,
  // so a target square hidden behind a tall piece still shows through
  const XRAY = new Set(['step']);          // other markers sit under their own target piece
  const xrayMats = {};
  for (const k of XRAY) {
    const m = materials[k].clone();
    m.depthFunc = THREE.GreaterDepth; m.opacity = 0.72;
    xrayMats[k] = m;
  }
  function take(kind) {
    const pool = pools[kind] || (pools[kind] = []);
    const n = used[kind] || 0;
    let m = pool[n];
    if (!m) {
      m = new THREE.Mesh(plane, materials[kind]);
      m.renderOrder = 2;
      m.userData.kind = kind;
      if (XRAY.has(kind)) { const x = new THREE.Mesh(plane, xrayMats[kind]); x.renderOrder = 6; m.add(x); }
      group.add(m); pool.push(m);
    }
    used[kind] = n + 1;
    m.visible = true;
    m.scale.setScalar(KINDS[kind].size);
    m.rotation.set(0, 0, 0);
    return m;
  }
  function put(kind, sq) {
    const m = take(kind);
    m.position.set(sqX(sq), KINDS[kind].y, sqZ(sq));
    m.userData.sq = sq;
    return m;
  }

  // aim lines (shooter -> target)
  const lineGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const lines = [];
  let linesUsed = 0;
  function lineMat(color) {
    const t = tex.dash.clone(); t.needsUpdate = true; t.wrapS = THREE.RepeatWrapping;
    const m = new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(color).multiplyScalar(1.4), transparent: true, opacity: 0.6, depthWrite: false, fog: false });
    return m;
  }
  function addLine(from, to, color) {
    let l = lines[linesUsed];
    if (!l) { l = new THREE.Mesh(lineGeo, lineMat(color)); l.renderOrder = 3; group.add(l); lines.push(l); }
    linesUsed++;
    l.visible = true;
    l.material.color.set(color).multiplyScalar(1.4);
    const x0 = sqX(from), z0 = sqZ(from), x1 = sqX(to), z1 = sqZ(to);
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    const inset = 0.36;
    const L = Math.max(0.05, len - inset * 2);
    l.position.set((x0 + x1) / 2, 0.016, (z0 + z1) / 2);
    l.rotation.set(0, -Math.atan2(dz, dx), 0);
    l.scale.set(L, 1, 0.07);
    l.material.map.repeat.set(L * 3.2, 1);
    l.userData = { from, to, base: 0.45 };
    l.material.opacity = 0.45;
    return l;
  }

  let checkMesh = null;
  let hoverTarget = null;
  const anim = [];      // meshes that pulse

  function clear() {
    for (const k in pools) { for (const m of pools[k]) m.visible = false; used[k] = 0; }
    for (const l of lines) l.visible = false;
    linesUsed = 0; checkMesh = null; anim.length = 0;
  }

  /**
   * hl: { selected, moves:[{kind,from,to}], inspect:{sq,squares}, threats:Set, last:{from,to}, check:sq, hover:sq, preview }
   */
  function set(hl) {
    clear();
    if (hl.threats) for (const sq of hl.threats) put('threat', sq);
    if (hl.last) { put('last', hl.last.from); if (hl.last.to !== hl.last.from) put('last', hl.last.to); }
    if (hl.inspect) {
      for (const sq of hl.inspect.squares) put('inspect', sq);
      put('insrim', hl.inspect.sq);
    }
    if (hl.selected != null) { put('select', hl.selected); put('selrim', hl.selected); }
    if (hl.check != null) { checkMesh = put('check', hl.check); }
    const seen = new Set();
    for (const mv of hl.moves || []) {
      const key = mv.kind + ':' + mv.to;
      if (seen.has(key)) continue; seen.add(key);
      const kind = mv.kind;
      const m = put(kind, mv.to);
      m.userData.move = mv;
      if (kind === 'shoot' || kind === 'bolt') addLine(mv.from, mv.to, COLORS[kind]).userData.move = mv;
      anim.push(m);
    }
    hoverTarget = hl.hover ?? null;
    if (hl.hoverSq != null && !(hl.moves || []).some((m) => m.to === hl.hoverSq)) put('hover', hl.hoverSq);
  }

  function update(t) {
    if (checkMesh) {
      const p = 0.5 + 0.5 * Math.sin(t * 4.2);
      checkMesh.material.opacity = 0.45 + 0.5 * p;
      checkMesh.scale.setScalar(1.25 + 0.25 * p);
    }
    for (const m of anim) {
      const hot = m.userData.sq === hoverTarget;
      const base = KINDS[m.userData.kind].size;
      const pulse = hot ? 1.12 + 0.05 * Math.sin(t * 9) : 1 + 0.03 * Math.sin(t * 3 + m.userData.sq);
      m.scale.setScalar(base * pulse);
      if (m.userData.kind === 'swap') m.rotation.y = t * 1.4;
      if (m.userData.kind === 'shoot' || m.userData.kind === 'bolt') m.rotation.y = hot ? t * 2 : 0;
    }
    for (let i = 0; i < linesUsed; i++) {
      const l = lines[i];
      const hot = l.userData.to === hoverTarget;
      l.material.opacity = hot ? 1.0 : 0.6;
      l.material.map.offset.x = -t * (hot ? 2.2 : 0.8);
    }
  }

  return { group, set, update, clear, textures: tex };
}
