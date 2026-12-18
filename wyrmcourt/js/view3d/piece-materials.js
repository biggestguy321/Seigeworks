// Shared materials and procedural textures for the figurines.
// Dawn: glazed ivory porcelain + burnished gold leaf.  Dusk: polished black basalt + glowing jade inlay.
// Materials are created once per side and shared by every piece of that side.
import * as THREE from 'three';

// ---------------------------------------------------------------- tileable value noise
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function noiseLayer(size, cells, rand) {
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rand();
  const out = new Float32Array(size * size);
  const f = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cells, y0 = Math.floor(gy), ty = f(gy - y0), y1 = (y0 + 1) % cells;
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells, x0 = Math.floor(gx), tx = f(gx - x0), x1 = (x0 + 1) % cells;
      const a = g[y0 * cells + x0], b = g[y0 * cells + x1], c = g[y1 * cells + x0], d = g[y1 * cells + x1];
      out[y * size + x] = (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty;
    }
  }
  return out;
}
function fbm(size, seed, octaves = [[4, 0.5], [8, 0.25], [16, 0.15], [32, 0.1]]) {
  const rand = rng(seed), out = new Float32Array(size * size);
  for (const [cells, amp] of octaves) {
    const l = noiseLayer(size, cells, rand);
    for (let i = 0; i < out.length; i++) out[i] += l[i] * amp;
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of out) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
  return out;
}
function dataTex(size, fill, srgb = false) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const [r, g, b] = fill(i % size, Math.floor(i / size), i);
    data[i * 4] = Math.max(0, Math.min(255, r * 255));
    data[i * 4 + 1] = Math.max(0, Math.min(255, g * 255));
    data[i * 4 + 2] = Math.max(0, Math.min(255, b * 255));
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

let TEX = null;
function textures() {
  if (TEX) return TEX;
  const N = 256;
  const n1 = fbm(N, 11), n2 = fbm(N, 23, [[16, 0.5], [32, 0.3], [64, 0.2]]), n3 = fbm(N, 37, [[2, 0.5], [5, 0.3], [9, 0.2]]);
  const speck = rng(99);
  const specks = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) { const r = speck(); specks[i] = r > 0.985 ? 1 : r < 0.02 ? -1 : 0; }
  // Rougness grain (G channel is what roughnessMap reads).
  const grain = dataTex(N, (x, y, i) => { const v = 0.72 + 0.28 * (0.55 * n1[i] + 0.45 * n2[i]); return [v, v, v]; });
  // Ivory: very soft warm mottling, like a hand-glazed piece.
  const ivory = dataTex(N, (x, y, i) => {
    const v = 0.93 + 0.07 * n1[i];
    return [v, v * 0.985, v * 0.955];
  }, true);
  // Basalt: dark speckled stone with faint, cooler veins.
  const basalt = dataTex(N, (x, y, i) => {
    const vein = Math.pow(1 - Math.abs(n3[i] * 2 - 1), 14) * 0.35;
    let v = 0.68 + 0.22 * n2[i] + 0.1 * n1[i] + vein + specks[i] * 0.22;
    return [v * 0.97, v, v * 1.04];
  }, true);
  // Gold leaf: burnished streaks (stretched noise) + tiny wear.
  const goldRough = dataTex(N, (x, y, i) => {
    const s = n2[(y * N + ((x * 7) % N))] * 0.5 + n1[i] * 0.5;
    const v = 0.55 + 0.45 * s;
    return [v, v, v];
  });
  TEX = { grain, ivory, basalt, goldRough };
  return TEX;
}

// ---------------------------------------------------------------- materials
const CACHE = {};

function build(side) {
  const t = textures();
  let m;
  if (side === 'dawn') {
    const body = new THREE.MeshPhysicalMaterial({
      name: 'dawn-porcelain',
      color: 0xf4ead6, map: t.ivory,
      roughness: 0.52, roughnessMap: t.grain, metalness: 0,
      clearcoat: 1, clearcoatRoughness: 0.085,
      sheen: 0.55, sheenColor: new THREE.Color(0xffdcb0), sheenRoughness: 0.5,
      specularIntensity: 0.55,
      // a whisper of warm self-light stands in for subsurface scattering in the shadow side
      emissive: new THREE.Color(0x4a2c10), emissiveIntensity: 0.1,
    });
    const trim = new THREE.MeshPhysicalMaterial({
      name: 'dawn-gold',
      color: 0xe2ad55, metalness: 1, roughness: 0.34, roughnessMap: t.goldRough,
      clearcoat: 0.25, clearcoatRoughness: 0.2,
      // faint warm lift so gilding still reads as gold where it reflects a dark room
      emissive: new THREE.Color(0x6b3f0c), emissiveIntensity: 0.22,
    });
    const glow = new THREE.MeshStandardMaterial({
      name: 'dawn-glow', color: 0xffe2b0, emissive: new THREE.Color(0xffa63d), emissiveIntensity: 2.4, roughness: 0.25,
    });
    const shade = new THREE.MeshStandardMaterial({ name: 'dawn-shade', color: 0x4a3622, roughness: 0.75 });
    // wing membranes: thinner, warmer porcelain that seems to let light through
    const membrane = new THREE.MeshPhysicalMaterial({
      name: 'dawn-membrane', color: 0xecd3ac, map: t.ivory, roughness: 0.5, roughnessMap: t.grain,
      clearcoat: 0.7, clearcoatRoughness: 0.15, sheen: 1, sheenColor: new THREE.Color(0xffb36b), sheenRoughness: 0.35,
      emissive: new THREE.Color(0x7a3c10), emissiveIntensity: 0.14,
    });
    m = { body, trim, glow, shade, membrane };
  } else {
    const body = new THREE.MeshPhysicalMaterial({
      name: 'dusk-basalt',
      color: 0x34373d, map: t.basalt,
      roughness: 0.42, roughnessMap: t.grain, metalness: 0,
      clearcoat: 0.9, clearcoatRoughness: 0.1,
      specularIntensity: 0.9,
    });
    const trim = new THREE.MeshPhysicalMaterial({
      name: 'dusk-jade',
      color: 0x3fb894, roughness: 0.3, metalness: 0.05,
      emissive: new THREE.Color(0x19c995), emissiveIntensity: 0.32,
      clearcoat: 0.7, clearcoatRoughness: 0.15,
      sheen: 0.4, sheenColor: new THREE.Color(0x7dffd6), sheenRoughness: 0.4,
    });
    const glow = new THREE.MeshStandardMaterial({
      name: 'dusk-glow', color: 0xc8fff0, emissive: new THREE.Color(0x35ffbf), emissiveIntensity: 2.4, roughness: 0.25,
    });
    const shade = new THREE.MeshStandardMaterial({ name: 'dusk-shade', color: 0x060708, roughness: 0.6 });
    const membrane = new THREE.MeshPhysicalMaterial({
      name: 'dusk-membrane', color: 0x2c3036, map: t.basalt, roughness: 0.45, roughnessMap: t.grain,
      clearcoat: 0.8, clearcoatRoughness: 0.14, sheen: 0.6, sheenColor: new THREE.Color(0x3fd9a8), sheenRoughness: 0.4,
      emissive: new THREE.Color(0x0f6b52), emissiveIntensity: 0.12,
    });
    m = { body, trim, glow, shade, membrane };
  }
  // Double-sided variants for thin sheets (wing membranes, capes).
  m.bodyDS = m.body.clone(); m.bodyDS.side = THREE.DoubleSide; m.bodyDS.name += '-ds';
  m.trimDS = m.trim.clone(); m.trimDS.side = THREE.DoubleSide; m.trimDS.name += '-ds';
  for (const mat of Object.values(m)) { mat.userData.shared = true; mat.vertexColors = true; }
  return m;
}

/** Shared material set for a side: { body, trim, glow, shade, bodyDS, trimDS }. Do not dispose. */
export function getPieceMaterials(side) {
  return (CACHE[side] ||= build(side));
}

export function disposePieceMaterials() {
  for (const k of Object.keys(CACHE)) {
    for (const m of Object.values(CACHE[k])) m.dispose();
    delete CACHE[k];
  }
  if (TEX) { for (const t of Object.values(TEX)) t.dispose(); TEX = null; }
}
