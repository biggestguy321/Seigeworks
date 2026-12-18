// Wyrmcourt 3D figurines — public API (see SPEC.md §3).
//
//   createPiece(type, side) -> THREE.Group
//     origin at the base centre, base within 0.78 x 0.78, faces +Z (caller rotates dusk by PI).
//     userData = { type, side, height, parts }   (parts is non-enumerable so clone()/JSON stay safe)
//   disposePiece(group)  -> detaches the piece; never disposes the shared geometries/materials.
//
// Geometry is built once per type and shared by every instance (both sides); materials are built
// once per side. 32 pieces = 7 geometry sets + 2 material sets.
import * as THREE from 'three';
import { bake, triCount } from './piece-geo.js';
import { BUILDERS, buildPlinth, TOP, BASE_TOP, SCALE } from './piece-models.js';
import { getPieceMaterials, disposePieceMaterials } from './piece-materials.js';

export const PIECE_TYPES = ['monarch', 'dragon', 'wizard', 'archer', 'griffin', 'golem', 'soldier'];
export const PLINTH_TOP = BASE_TOP;
export { getPieceMaterials };

const templates = new Map();
const sharedGeometries = new WeakSet();
let plinthTemplate = null;
const placeholder = new THREE.MeshBasicMaterial({ visible: false });
placeholder.userData.shared = true;

function markShared(obj) {
  obj.traverse((o) => {
    if (o.isMesh) { sharedGeometries.add(o.geometry); o.material = placeholder; }
  });
}

function storeRest(o) {
  o.userData.rest = {
    position: o.position.toArray(),
    rotation: [o.rotation.x, o.rotation.y, o.rotation.z],
    scale: o.scale.toArray(),
  };
}

/** Bake a soft "zenithal" shade into vertex colours: darker low down, full value higher up.
 *  Gives the painted-miniature depth that flat PBR shading lacks, at zero runtime cost. */
function shadeVertices(root, y0, y1, lo) {
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position;
    const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      let t = Math.min(1, Math.max(0, (v.y - y0) / (y1 - y0)));
      t = t * t * (3 - 2 * t);
      const k = lo + (1 - lo) * t;
      c[i * 3] = k; c[i * 3 + 1] = k; c[i * 3 + 2] = k;
    }
    o.geometry.setAttribute('color', new THREE.BufferAttribute(c, 3));
  });
}

function getPlinth() {
  if (!plinthTemplate) {
    plinthTemplate = bake(buildPlinth(), false);
    plinthTemplate.name = 'base';
    shadeVertices(plinthTemplate, -0.01, BASE_TOP, 0.82);
    markShared(plinthTemplate);
  }
  return plinthTemplate;
}

function getTemplate(type) {
  let t = templates.get(type);
  if (t) return t;
  const builder = BUILDERS[type];
  if (!builder) throw new Error(`createPiece: unknown piece type "${type}"`);
  const { root, parts } = builder();
  const figure = bake(root, false);
  figure.name = 'figure';
  const s = SCALE[type] ?? 1;
  figure.scale.setScalar(s);
  figure.position.y = BASE_TOP - TOP * s;
  const group = new THREE.Group();
  group.add(getPlinth().clone(true), figure);
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  shadeVertices(figure, BASE_TOP, BASE_TOP + 0.55 * (box.max.y - BASE_TOP), 0.78);
  markShared(figure);
  // Record rest transforms and wing flap directions for animators.
  const names = [];
  for (const v of Object.values(parts)) (Array.isArray(v) ? names.push(...v) : names.push(v));
  for (const n of names) {
    const o = group.getObjectByName(n);
    if (!o) throw new Error(`piece ${type}: missing part ${n}`);
    storeRest(o);
    if (n === 'wingL') o.userData.flap = 1;
    if (n === 'wingR') o.userData.flap = -1;
  }
  t = {
    group, parts,
    height: +box.max.y.toFixed(3),
    size: { x: +(box.max.x - box.min.x).toFixed(3), z: +(box.max.z - box.min.z).toFixed(3) },
    tris: triCount(group),
  };
  templates.set(type, t);
  return t;
}

/**
 * Build a figurine. type: 'monarch'|'dragon'|'wizard'|'archer'|'griffin'|'golem'|'soldier'; side: 'dawn'|'dusk'.
 * Returns a THREE.Group with children `base` (plinth) and `figure` (sculpture + animatable parts).
 * userData.parts:
 *   all:     base, figure
 *   monarch: crown, sceptre, orb
 *   dragon:  wings [L,R], neck, head, eyes
 *   wizard:  staff, orb (child of staff), hat
 *   archer:  bow
 *   griffin: wings [L,R], head, tail
 *   golem:   head, eyes, arms [L,R], rune
 *   soldier: spear, shield
 * Each part has userData.rest = { position, rotation, scale } (arrays). Wings carry userData.flap = +1 (L) / -1 (R):
 * rotate a wing about its local Z by flap * angle to raise it.
 */
export function createPiece(type, side) {
  if (side !== 'dawn' && side !== 'dusk') throw new Error(`createPiece: unknown side "${side}"`);
  const t = getTemplate(type);
  const g = t.group.clone(true);
  const mats = getPieceMaterials(side);
  g.traverse((o) => {
    if (o.isMesh) {
      o.material = mats[o.userData.role] || mats.body;
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  const parts = { base: g.getObjectByName('base'), figure: g.getObjectByName('figure') };
  for (const [k, v] of Object.entries(t.parts)) {
    parts[k] = Array.isArray(v) ? v.map((n) => g.getObjectByName(n)) : g.getObjectByName(v);
  }
  g.name = `${side}-${type}`;
  g.userData.type = type;
  g.userData.side = side;
  g.userData.height = t.height;
  Object.defineProperty(g.userData, 'parts', { value: parts, enumerable: false, writable: true, configurable: true });
  return g;
}

/**
 * Animatable parts of a piece (same object as userData.parts). Also works on a piece made with
 * piece.clone(), whose userData has no parts: they are found again by name.
 */
export function getParts(group) {
  if (group?.userData?.parts) return group.userData.parts;
  const t = templates.get(group?.userData?.type);
  if (!t) return {};
  const parts = { base: group.getObjectByName('base'), figure: group.getObjectByName('figure') };
  for (const [k, v] of Object.entries(t.parts)) {
    parts[k] = Array.isArray(v) ? v.map((n) => group.getObjectByName(n)) : group.getObjectByName(v);
  }
  Object.defineProperty(group.userData, 'parts', { value: parts, enumerable: false, writable: true, configurable: true });
  return parts;
}

/**
 * Give one piece its own copies of its materials (e.g. to fade it out or tint it on its own).
 * Cloned materials are disposed by disposePiece; shared ones never are.
 */
export function isolateMaterials(group) {
  const map = new Map();
  group.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (!m || !m.userData.shared) return;
    if (!map.has(m)) {
      const c = m.clone();
      c.userData = { shared: false, source: m.name };
      map.set(m, c);
    }
    o.material = map.get(m);
  });
  return group;
}

/** Detach a piece. Shared geometries/materials are kept; per-piece (isolated) materials are disposed. */
export function disposePiece(group) {
  if (!group) return;
  if (group.parent) group.parent.remove(group);
  group.traverse((o) => {
    if (!o.isMesh) return;
    if (!sharedGeometries.has(o.geometry)) o.geometry.dispose();
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) if (m && !m.userData?.shared) m.dispose();
  });
}

/** Build every template now (avoids a hitch on first use). */
export function preloadPieces() {
  for (const t of PIECE_TYPES) getTemplate(t);
  getPieceMaterials('dawn'); getPieceMaterials('dusk');
}

/** { type: { height, tris, size } } — handy for tooling/tests. */
export function pieceStats() {
  const out = {};
  for (const t of PIECE_TYPES) { const x = getTemplate(t); out[t] = { height: x.height, tris: x.tris, size: x.size }; }
  return out;
}

/** Free everything (only when tearing the 3D view down for good). */
export function disposePieceCache() {
  for (const t of templates.values()) t.group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
  templates.clear();
  if (plinthTemplate) plinthTemplate.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
  plinthTemplate = null;
  disposePieceMaterials();
}
