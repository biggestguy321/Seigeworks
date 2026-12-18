// Board, frame, plinth, floor, environment map and drifting motes for the 3D view.
// All textures are procedural (canvas) so the site stays small and static.
import * as THREE from 'three';

// ---------- small deterministic noise ----------
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable fBm field of size n x n, values roughly 0..1. */
function noiseField(n, seed, octaves = 5, base = 4) {
  const rnd = mulberry32(seed);
  const out = new Float32Array(n * n);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const cells = base << o;
    const grid = new Float32Array(cells * cells);
    for (let i = 0; i < grid.length; i++) grid[i] = rnd();
    const step = cells / n;
    for (let y = 0; y < n; y++) {
      const gy = y * step, y0 = Math.floor(gy), fy = gy - y0;
      const sy = fy * fy * (3 - 2 * fy);
      const r0 = (y0 % cells) * cells, r1 = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < n; x++) {
        const gx = x * step, x0 = Math.floor(gx), fx = gx - x0;
        const sx = fx * fx * (3 - 2 * fx);
        const c0 = x0 % cells, c1 = (x0 + 1) % cells;
        const a = grid[r0 + c0], b = grid[r0 + c1], c = grid[r1 + c0], d = grid[r1 + c1];
        out[y * n + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
      }
    }
    total += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

// ---------- board surface ----------
function boardTextures(size = 1024) {
  const N = 256;
  const mott = noiseField(N, 7, 5, 4);
  const fine = noiseField(N, 21, 3, 32);
  const vein = noiseField(N, 99, 4, 3);
  const cell = size / 8;
  const color = document.createElement('canvas'); color.width = color.height = size;
  const data = document.createElement('canvas'); data.width = data.height = size;
  const cctx = color.getContext('2d'), dctx = data.getContext('2d');
  const cimg = cctx.createImageData(size, size), dimg = dctx.createImageData(size, size);
  const C = cimg.data, D = dimg.data;
  const rnd = mulberry32(1234);
  const offs = Array.from({ length: 64 }, () => [Math.floor(rnd() * N), Math.floor(rnd() * N), rnd() < 0.5]);
  const light = [224, 210, 182], dark = [60, 84, 71];
  for (let y = 0; y < size; y++) {
    const rank = 7 - Math.floor(y / cell);        // canvas top = far side = rank 8 (dusk)
    const cy = y % cell;
    for (let x = 0; x < size; x++) {
      const file = Math.floor(x / cell), cx = x % cell;
      const sqi = rank * 8 + file;
      const isLight = (file + rank) % 2 === 1;     // a1 is dark, as in chess
      const [ox, oy, rot] = offs[sqi];
      const u = rot ? cy : cx, v = rot ? cx : cy;
      const ni = ((oy + Math.floor(v * N / cell * 0.9)) % N) * N + ((ox + Math.floor(u * N / cell * 0.9)) % N);
      const m = mott[ni], f = fine[((oy * 3 + v * 2) % N) * N + ((ox * 3 + u * 2) % N)];
      let r, g, b, rough, height;
      if (isLight) {
        const vv = vein[ni];
        const veinLine = Math.max(0, 1 - Math.abs(Math.sin(vv * 14.0)) * 9) * 0.5;
        const k = 0.9 + (m - 0.5) * 0.26 + (f - 0.5) * 0.07 - veinLine * 0.07;
        r = light[0] * k; g = light[1] * k; b = light[2] * (k - 0.01);
        if (f > 0.78) { r -= 18; g -= 19; b -= 18; }          // tiny fossil specks
        rough = 0.62 + (f - 0.5) * 0.2;
        height = 0.6 + (m - 0.5) * 0.25 + (f - 0.5) * 0.25;
      } else {
        const streak = fine[(((oy + (v >> 2)) % N) * N + ((ox + u * 3) % N))];
        const k = 0.85 + (m - 0.5) * 0.35 + (streak - 0.5) * 0.18;
        r = dark[0] * k; g = dark[1] * k; b = dark[2] * k;
        rough = 0.38 + (m - 0.5) * 0.25;
        height = 0.55 + (streak - 0.5) * 0.3;
      }
      // tile edges: bevel + grout
      const e = Math.min(cx, cy, cell - 1 - cx, cell - 1 - cy);
      if (e < 1.6) { r *= 0.42; g *= 0.42; b *= 0.42; height = 0.1; rough = 0.9; }
      else if (e < 5) {
        const t = (5 - e) / 3.4;
        const lit = (cx < 5 || cy < 5) ? 1 : -1;
        r += lit * 16 * t; g += lit * 16 * t; b += lit * 14 * t;
        height -= t * 0.25;
      }
      const p = (y * size + x) * 4;
      C[p] = clamp255(r); C[p + 1] = clamp255(g); C[p + 2] = clamp255(b); C[p + 3] = 255;
      D[p] = clamp255(height * 255); D[p + 1] = clamp255(rough * 255); D[p + 2] = 0; D[p + 3] = 255;
    }
  }
  cctx.putImageData(cimg, 0, 0); dctx.putImageData(dimg, 0, 0);
  const map = new THREE.CanvasTexture(color);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const dmap = new THREE.CanvasTexture(data);
  dmap.anisotropy = 4;
  return { map, dmap };
}

// ---------- frame with engraved coordinates ----------
function frameTextures(outer, inner, size = 2048) {
  const N = 256;
  const n1 = noiseField(N, 3, 5, 6);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const d = document.createElement('canvas'); d.width = d.height = size;
  const ctx = c.getContext('2d'), dx = d.getContext('2d');
  const img = ctx.createImageData(size, size), dimg = dx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = n1[((y >> 3) % N) * N + ((x >> 3) % N)];
    const f = n1[((y * 3) % N) * N + ((x * 5) % N)];
    const k = 0.75 + v * 0.5 + (f - 0.5) * 0.12;
    const p = (y * size + x) * 4;
    img.data[p] = clamp255(44 * k); img.data[p + 1] = clamp255(40 * k); img.data[p + 2] = clamp255(36 * k); img.data[p + 3] = 255;
    dimg.data[p] = 200; dimg.data[p + 1] = clamp255((0.55 + (v - 0.5) * 0.3) * 255); dimg.data[p + 2] = 0; dimg.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0); dx.putImageData(dimg, 0, 0);
  const px = size / (outer * 2);                   // pixels per unit
  const toPx = (u) => (u + outer) * px;            // world x -> canvas x ; world z -> canvas y
  const band = (outer - inner);
  const mid = inner + band * 0.5;
  // inlaid double line near the board edge and near the outer edge
  const inlay = (half, w) => {
    ctx.strokeStyle = '#b48c46'; ctx.lineWidth = w * px;
    ctx.strokeRect(toPx(-half), toPx(-half), half * 2 * px, half * 2 * px);
    dx.strokeStyle = 'rgb(120, 90, 255)'; dx.lineWidth = w * px;
    dx.strokeRect(toPx(-half), toPx(-half), half * 2 * px, half * 2 * px);
  };
  inlay(inner + 0.09, 0.022);
  inlay(outer - 0.1, 0.014);
  // corner lozenges
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cxp = toPx(sx * mid), czp = toPx(sz * mid), r = band * 0.22 * px;
    for (const [g, fill] of [[ctx, '#c39a50'], [dx, 'rgb(110, 80, 255)']]) {
      g.save(); g.translate(cxp, czp); g.rotate(Math.PI / 4);
      g.fillStyle = fill; g.fillRect(-r / 2, -r / 2, r, r); g.restore();
    }
  }
  // engraved letters: shadow (depth) then gilded fill
  const font = `${Math.round(band * 0.5 * px)}px "IM Fell English", Georgia, serif`;
  const label = (text, wx, wz, rot) => {
    for (const [g, pass] of [[ctx, 'c'], [dx, 'd']]) {
      g.save(); g.translate(toPx(wx), toPx(wz)); g.rotate(rot);
      g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (pass === 'c') {
        g.fillStyle = 'rgba(0,0,0,0.75)'; g.fillText(text, -2, -3);
        g.fillStyle = 'rgba(255,240,200,0.10)'; g.fillText(text, 2, 3);
        const grad = g.createLinearGradient(0, -band * 0.25 * px, 0, band * 0.25 * px);
        grad.addColorStop(0, '#e2c27a'); grad.addColorStop(1, '#9c7433');
        g.fillStyle = grad; g.fillText(text, 0, 0);
      } else {
        g.fillStyle = 'rgb(40, 85, 255)'; g.fillText(text, 0, 0);   // engraved (low), smooth-ish, metallic
      }
      g.restore();
    }
  };
  const files = 'abcdefgh';
  for (let i = 0; i < 8; i++) {
    const x = i - 3.5;
    label(files[i], x, mid, 0);               // near (dawn) edge, upright for dawn
    label(files[i], x, -mid, Math.PI);        // far (dusk) edge, upright for dusk
    const z = 3.5 - i;                        // rank i+1
    label(String(i + 1), -mid, z, 0);         // left edge for dawn
    label(String(i + 1), mid, z, Math.PI);    // right edge, upright for dusk
  }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const dmap = new THREE.CanvasTexture(d); dmap.anisotropy = 4;
  return { map, dmap };
}

function stoneTexture(seed, base, size = 512) {
  const N = 256, n = noiseField(N, seed, 5, 4);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'); const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = n[((y >> 1) % N) * N + ((x >> 1) % N)], k = 0.78 + v * 0.44;
    const p = (y * size + x) * 4;
    img.data[p] = clamp255(base[0] * k); img.data[p + 1] = clamp255(base[1] * k); img.data[p + 2] = clamp255(base[2] * k); img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function roundedRectShape(half, r, holeHalf = 0) {
  const s = new THREE.Shape();
  s.moveTo(-half + r, -half);
  s.lineTo(half - r, -half); s.quadraticCurveTo(half, -half, half, -half + r);
  s.lineTo(half, half - r); s.quadraticCurveTo(half, half, half - r, half);
  s.lineTo(-half + r, half); s.quadraticCurveTo(-half, half, -half, half - r);
  s.lineTo(-half, -half + r); s.quadraticCurveTo(-half, -half, -half + r, -half);
  if (holeHalf > 0) {
    const h = new THREE.Path();
    h.moveTo(-holeHalf, -holeHalf); h.lineTo(-holeHalf, holeHalf); h.lineTo(holeHalf, holeHalf); h.lineTo(holeHalf, -holeHalf); h.lineTo(-holeHalf, -holeHalf);
    s.holes.push(h);
  }
  return s;
}

/** Extruded slab lying flat: top at yTop, given thickness; returns geometry (caps group 0, sides group 1). */
function slab(shape, yTop, thickness, bevel = 0.02) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thickness - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6,
  });
  g.rotateX(-Math.PI / 2);                     // shape y -> world -z, extrusion +z -> world +y
  g.translate(0, yTop - thickness + bevel, 0);
  return g;
}

// ---------- environment (soft studio for PBR reflections) ----------
function makeEnvironment(renderer) {
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(30, 16, 30), new THREE.MeshBasicMaterial({ color: 0x15171a, side: THREE.BackSide }));
  room.position.y = 5; env.add(room);
  const panel = (w, h, color, intensity, pos, look) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
    m.position.set(...pos); m.lookAt(...look); env.add(m);
  };
  panel(9, 6, 0xffd7a8, 5.5, [-9, 10, 8], [0, 0, 0]);       // warm key softbox
  panel(10, 3, 0x9cc2ff, 3.0, [8, 6, -11], [0, 0, 0]);      // cool rim strip
  panel(14, 14, 0x40372e, 1.0, [0, 12.9, 0], [0, 0, 0]);    // dim ceiling
  panel(6, 2.5, 0xffe9c9, 2.0, [12, 3, 6], [0, 0, 0]);      // small fill
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, 0.035);
  pmrem.dispose();
  env.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  return rt.texture;
}

function radialTexture(stops, size = 256) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function backgroundTexture() {
  const w = 512, h = 512;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const lin = ctx.createLinearGradient(0, 0, 0, h);
  lin.addColorStop(0, '#070a0d'); lin.addColorStop(0.5, '#10161a'); lin.addColorStop(1, '#0b0c0c');
  ctx.fillStyle = lin; ctx.fillRect(0, 0, w, h);
  // warm lamp haze behind the board, cool air above
  const rad = ctx.createRadialGradient(w * 0.5, h * 0.48, 10, w * 0.5, h * 0.48, w * 0.6);
  rad.addColorStop(0, 'rgba(96,78,52,0.55)'); rad.addColorStop(0.45, 'rgba(48,46,40,0.25)'); rad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rad; ctx.fillRect(0, 0, w, h);
  const cool = ctx.createRadialGradient(w * 0.82, h * 0.1, 10, w * 0.82, h * 0.1, w * 0.55);
  cool.addColorStop(0, 'rgba(60,88,110,0.22)'); cool.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = cool; ctx.fillRect(0, 0, w, h);
  // faint grain so the gradient never bands
  const img = ctx.getImageData(0, 0, w, h);
  const rnd = mulberry32(5);
  for (let i = 0; i < img.data.length; i += 4) { const n = (rnd() - 0.5) * 5; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- motes ----------
function makeMotes(count = 46) {
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  const rnd = mulberry32(77);
  const seeds = [];
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2, r = 0.5 + Math.sqrt(rnd()) * 6.5;
    seeds.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, y: rnd() * 3.4, s: 0.01 + rnd() * 0.016, ph: rnd() * 100, sp: 0.04 + rnd() * 0.08, warm: rnd() < 0.85 });
  }
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  const warm = new THREE.Color(0xffc985), cool = new THREE.Color(0x9fd8ff);
  function update(t) {
    for (let i = 0; i < count; i++) {
      const s = seeds[i];
      const y = ((s.y + t * s.sp) % 3.6) + 0.35;
      const x = s.x + Math.sin(t * 0.21 + s.ph) * 0.6, z = s.z + Math.cos(t * 0.17 + s.ph * 1.3) * 0.6;
      const fade = Math.max(0, Math.min(1, (y - 0.35) / 0.6, (3.95 - y) / 1.0));
      const tw = (0.45 + 0.55 * Math.sin(t * 1.3 + s.ph * 3) ** 2) * fade;
      m4.makeScale(s.s, s.s, s.s); m4.setPosition(x, y, z);
      mesh.setMatrixAt(i, m4);
      col.copy(s.warm ? warm : cool).multiplyScalar(1.7 * tw);
      mesh.setColorAt(i, col);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  update(0);
  return { mesh, update };
}

// ---------- assemble ----------
export const BOARD = { inner: 4.07, outer: 4.9, plinthHalf: 5.08, topY: 0 };

export function buildWorld(renderer, scene) {
  const world = new THREE.Group();
  scene.add(world);

  scene.background = backgroundTexture();
  scene.fog = new THREE.Fog(0x0a0d0e, 20, 46);
  scene.environment = makeEnvironment(renderer);
  scene.environmentIntensity = 0.55;

  // lights live on a rig that turns with the board orientation, so both sides get the same look
  const rig = new THREE.Group(); rig.name = 'light-rig';
  world.add(rig);
  const hemi = new THREE.HemisphereLight(0x8ea3b8, 0x2a2018, 0.35);
  rig.add(hemi);
  const key = new THREE.DirectionalLight(0xffdcb0, 2.6);
  key.position.set(-6.5, 12, 7.5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 4, far: 30 });
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.025; key.shadow.radius = 3;
  rig.add(key); rig.add(key.target);
  const rim = new THREE.DirectionalLight(0x8fb4ff, 1.5);
  rim.position.set(6, 6.5, -10);
  rig.add(rim);
  const fill = new THREE.DirectionalLight(0xffe7c8, 0.35);
  fill.position.set(9, 4, 6);
  rig.add(fill);

  // board top
  const { map, dmap } = boardTextures(1024);
  const boardMat = new THREE.MeshStandardMaterial({ map, roughnessMap: dmap, bumpMap: dmap, bumpScale: 1.2, roughness: 1, metalness: 0 });
  const sideMat = new THREE.MeshStandardMaterial({ color: 0x2d302c, roughness: 0.6 });
  const boardGeo = new THREE.BoxGeometry(8, 0.16, 8);
  const board = new THREE.Mesh(boardGeo, [sideMat, sideMat, boardMat, sideMat, sideMat, sideMat]);
  board.position.y = -0.08; board.receiveShadow = true;
  world.add(board);

  // bronze
  const bronze = new THREE.MeshStandardMaterial({ color: 0xb08043, metalness: 1, roughness: 0.32 });
  const darkBronze = new THREE.MeshStandardMaterial({ color: 0x6e4f2a, metalness: 1, roughness: 0.42 });

  // inner bronze lip (thin ring at board edge)
  const lip = new THREE.Mesh(slab(roundedRectShape(BOARD.inner, 0.01, 4.0), 0.018, 0.13, 0.008), bronze);
  lip.receiveShadow = true; lip.castShadow = true;
  world.add(lip);

  // frame (engraved stone) — caps textured, sides plain
  const ft = frameTextures(BOARD.outer, BOARD.inner, 2048);
  const frameTop = new THREE.MeshStandardMaterial({ map: ft.map, roughnessMap: ft.dmap, metalnessMap: ft.dmap, bumpMap: ft.dmap, bumpScale: 2.5, roughness: 1, metalness: 1 });
  for (const t of [ft.map, ft.dmap]) { t.repeat.set(1 / (BOARD.outer * 2), 1 / (BOARD.outer * 2)); t.offset.set(0.5, 0.5); }
  const frameSide = new THREE.MeshStandardMaterial({ color: 0x24221f, roughness: 0.55 });
  const frame = new THREE.Mesh(slab(roundedRectShape(BOARD.outer, 0.03, BOARD.inner), -0.02, 0.2, 0.012), [frameTop, frameSide]);
  frame.receiveShadow = true;
  world.add(frame);

  // outer bronze band
  const band = new THREE.Mesh(slab(roundedRectShape(BOARD.outer + 0.07, 0.08, BOARD.outer - 0.005), 0.0, 0.3, 0.02), bronze);
  band.receiveShadow = true; band.castShadow = true;
  world.add(band);

  // plinth: two stepped slabs of dark stone with a bronze fillet between
  const stone = stoneTexture(11, [46, 46, 44]);
  stone.repeat.set(0.18, 0.18);
  const plinthMat = new THREE.MeshStandardMaterial({ map: stone, roughness: 0.62, metalness: 0.05 });
  const p1 = new THREE.Mesh(slab(roundedRectShape(BOARD.plinthHalf, 0.12), -0.24, 0.62, 0.05), plinthMat);
  p1.receiveShadow = true; p1.castShadow = true; world.add(p1);
  const fillet = new THREE.Mesh(slab(roundedRectShape(BOARD.plinthHalf + 0.12, 0.16), -0.86, 0.05, 0.012), darkBronze);
  fillet.receiveShadow = true; world.add(fillet);
  const p2 = new THREE.Mesh(slab(roundedRectShape(BOARD.plinthHalf + 0.22, 0.2), -0.91, 0.24, 0.05), plinthMat);
  p2.receiveShadow = true; p2.castShadow = true; world.add(p2);

  // floor that dissolves into the dark
  const floorAlpha = radialTexture([[0, '#ffffff'], [0.35, '#b0b0b0'], [0.7, '#303030'], [1, '#000000']]);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(26, 64), new THREE.MeshStandardMaterial({ color: 0x1a1c1b, roughness: 0.85, alphaMap: floorAlpha, transparent: true, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -1.15; floor.receiveShadow = true;
  world.add(floor);
  // soft contact shadow under the plinth
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshBasicMaterial({
    map: radialTexture([[0, 'rgba(0,0,0,0.85)'], [0.55, 'rgba(0,0,0,0.6)'], [1, 'rgba(0,0,0,0)']]), transparent: true, depthWrite: false,
  }));
  contact.rotation.x = -Math.PI / 2; contact.position.y = -1.14;
  world.add(contact);

  const motes = makeMotes(70);
  world.add(motes.mesh);

  return { world, rig, key, rim, motes, boardMesh: board };
}
