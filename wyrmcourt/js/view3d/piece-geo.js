// Geometry toolkit for the procedural Wyrmcourt figurines.
// Everything here builds plain BufferGeometries in piece-local space (metres-ish units,
// board square = 1). `Part` collects geometries per material role and `bake` merges them
// into one mesh per role so a whole figurine is only a handful of draw calls.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from '../../vendor/three/addons/utils/BufferGeometryUtils.js';

const { Vector2, Vector3, Matrix4, Euler, Quaternion } = THREE;
const TAU = Math.PI * 2;

export const v3 = (a) => (a && a.isVector3 ? a.clone() : new Vector3(a[0], a[1], a[2]));
const fnOf = (x) => (typeof x === 'function' ? x : () => x);

// ---------------------------------------------------------------- transforms
/** Apply position / rotation (Euler XYZ, radians) / scale to a geometry in place. */
export function tf(geo, { p = [0, 0, 0], r = [0, 0, 0], s = 1, order = 'XYZ' } = {}) {
  const sc = Array.isArray(s) ? new Vector3(...s) : new Vector3(s, s, s);
  const m = new Matrix4().compose(new Vector3(...p), new Quaternion().setFromEuler(new Euler(r[0], r[1], r[2], order)), sc);
  geo.applyMatrix4(m);
  if (sc.x * sc.y * sc.z < 0) flipWinding(geo);
  return geo;
}

/** Rotate a geometry so that its +Y axis points along `dir`, then move it to `at`. */
export function aim(geo, dir, at = [0, 0, 0]) {
  const d = v3(dir).normalize();
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d);
  geo.applyMatrix4(new Matrix4().makeRotationFromQuaternion(q));
  geo.translate(at[0], at[1], at[2]);
  return geo;
}

export function flipWinding(geo) {
  if (geo.index) {
    const a = geo.index.array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
    geo.index.needsUpdate = true;
  } else {
    for (const name of Object.keys(geo.attributes)) {
      const at = geo.attributes[name], n = at.itemSize, arr = at.array;
      for (let i = 0; i < at.count; i += 3) {
        for (let k = 0; k < n; k++) {
          const t = arr[(i + 1) * n + k]; arr[(i + 1) * n + k] = arr[(i + 2) * n + k]; arr[(i + 2) * n + k] = t;
        }
      }
      at.needsUpdate = true;
    }
  }
  return geo;
}

/** Mirrored copy across the YZ plane (x -> -x) with the winding fixed. */
export function mirrorX(geo) {
  const g = geo.clone();
  g.applyMatrix4(new Matrix4().makeScale(-1, 1, 1));
  return flipWinding(g);
}

/** Deform every vertex: fn(Vector3 position) mutates it in place. Normals are rebuilt smooth. */
export function deform(geo, fn) {
  const p = geo.attributes.position, v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    fn(v, i);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  p.needsUpdate = true;
  return geo;
}

/** Weld coincident vertices and rebuild smooth normals (removes lathe / sphere seams). */
export function smooth(geo, tol = 1e-5) {
  let g = geo;
  for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
  if (!g.index) g = mergeVertices(g, tol); else g = mergeVertices(g, tol);
  g.computeVertexNormals();
  return g;
}

/** Normals with a crease angle (smooth across soft bends, crisp across hard edges). */
export function creased(geo, angle = Math.PI / 4) {
  // three's toCreasedNormals hashes positions at 1e-2 precision, too coarse for 1-unit
  // figurines, so work at 100x scale.
  const g0 = geo.index ? geo.toNonIndexed() : geo;
  for (const name of Object.keys(g0.attributes)) if (name !== 'position') g0.deleteAttribute(name);
  g0.scale(100, 100, 100);
  const g = toCreasedNormals(g0, angle);
  g.scale(0.01, 0.01, 0.01);
  return g;
}

// ---------------------------------------------------------------- primitives
/** Smooth 2D profile through control points [[r, y], ...] (Catmull-Rom), n samples. */
export function spline2(ctrl, n = 24) {
  const c = new THREE.SplineCurve(ctrl.map(([x, y]) => new Vector2(x, y)));
  return c.getSpacedPoints(n).map((p) => [Math.max(0, p.x), p.y]);
}

/** Surface of revolution around +Y. profile = [[r, y], ...] bottom to top.
 *  fold(t, phi, y) -> radial offset, lets robes get drapery folds.
 *  phi = 0 points to +Z (the figure's front). */
export function lathe(profile, segs = 32, { fold = null, phiStart = 0, phiLength = TAU, weld = true, crease = 0 } = {}) {
  const rows = profile.length, full = Math.abs(phiLength - TAU) < 1e-6;
  const pos = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const phi = phiStart + (i / segs) * phiLength;
    const s = Math.sin(phi), c = Math.cos(phi);
    for (let j = 0; j < rows; j++) {
      let [r, y] = profile[j];
      if (fold) r = Math.max(0, r + fold(j / (rows - 1), phi, y, r));
      pos.push(r * s, y, r * c);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < rows - 1; j++) {
      const a = i * rows + j, b = a + rows, c = a + rows + 1, d = a + 1;
      idx.push(a, b, d, c, d, b);
    }
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  if (crease) return creased(g, crease);
  if (weld && full) g = mergeVertices(g, 1e-6);
  g.computeVertexNormals();
  return g;
}

/** Tapered, optionally elliptical tube along a Catmull-Rom curve through pts.
 *  o.r(t) radius, o.sx(t)/o.sy(t) scale across "side" / "up-ish" axes, o.up reference up. */
export function tube(pts, o = {}) {
  const seg = o.seg ?? 16, rad = o.rad ?? 8;
  const rf = fnOf(o.r ?? 0.02), sxf = fnOf(o.sx ?? 1), syf = fnOf(o.sy ?? 1);
  const curve = typeof pts.getPointAt === 'function' ? pts : new THREE.CatmullRomCurve3(pts.map(v3), false, o.curveType ?? 'centripetal');
  const up = v3(o.up ?? [0, 1, 0]).normalize();
  const pos = [], idx = [];
  const P = new Vector3(), T = new Vector3(), S = new Vector3(), U = new Vector3();
  let prevS = null;
  const rings = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    curve.getPointAt(t, P); curve.getTangentAt(t, T);
    S.crossVectors(T, up);
    if (S.lengthSq() < 1e-6) S.copy(prevS ?? new Vector3(1, 0, 0));
    S.normalize();
    if (prevS && S.dot(prevS) < 0 && o.noFlip) S.negate();
    U.crossVectors(S, T).normalize();
    prevS = S.clone();
    const r = rf(t), sx = sxf(t), sy = syf(t);
    rings.push({ P: P.clone(), T: T.clone() });
    for (let j = 0; j < rad; j++) {
      const a = (j / rad) * TAU + (o.twist ?? 0);
      const c = Math.cos(a) * r * sx, s = Math.sin(a) * r * sy;
      pos.push(P.x + S.x * c + U.x * s, P.y + S.y * c + U.y * s, P.z + S.z * c + U.z * s);
    }
  }
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < rad; j++) {
      const a = i * rad + j, b = i * rad + ((j + 1) % rad), c = (i + 1) * rad + j, d = (i + 1) * rad + ((j + 1) % rad);
      idx.push(a, c, b, b, c, d);
    }
  }
  const cap = (ringIndex, start) => {
    const base = pos.length / 3;
    const { P: C } = rings[ringIndex];
    pos.push(C.x, C.y, C.z);
    for (let j = 0; j < rad; j++) {
      const k = (ringIndex * rad + j) * 3;
      pos.push(pos[k], pos[k + 1], pos[k + 2]);
    }
    for (let j = 0; j < rad; j++) {
      const a = base + 1 + j, b = base + 1 + ((j + 1) % rad);
      if (start) idx.push(base, a, b); else idx.push(base, b, a);
    }
  };
  if (o.capStart && rf(0) > 1e-5) cap(0, true);
  if (o.capEnd && rf(1) > 1e-5) cap(seg, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Tube helper returning radius profile functions. */
export const taper = (r0, r1, pow = 1) => (t) => r0 + (r1 - r0) * Math.pow(t, pow);
/** Radius that swells in the middle and goes to `end` at both extremes. */
export const spindle = (rMax, end = 0, peak = 0.4) => (t) => {
  const k = t < peak ? t / peak : (1 - t) / (1 - peak);
  return end + (rMax - end) * Math.sin((Math.PI / 2) * Math.min(1, Math.max(0, k)));
};

export function ellipsoid(rx, ry, rz, ws = 16, hs = 12) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  g.scale(rx, ry, rz);
  return smooth(g);
}

/** Sphere deformed by fn(p, unit) -> mutate p. */
export function blob(ws, hs, fn) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const u = new Vector3();
  deform(g, (p) => { u.copy(p); fn(p, u); });
  return smooth(g);
}

/** Rounded box with smooth edges (k rounding segments per edge). */
export function rbox(w, h, d, r, k = 2) {
  const n = 2 * k + 1;
  const g = new THREE.BoxGeometry(2, 2, 2, n, n, n);
  const H = [w / 2, h / 2, d / 2];
  const p = g.attributes.position;
  const inner = [0, 0, 0], e = [0, 0, 0];
  for (let i = 0; i < p.count; i++) {
    const c = [p.getX(i), p.getY(i), p.getZ(i)];
    for (let a = 0; a < 3; a++) {
      const j = Math.round(((c[a] + 1) / 2) * n);
      const hi = H[a] - r;
      if (j <= k) { inner[a] = -hi; e[a] = -(k - j) / k; }
      else if (j >= n - k) { inner[a] = hi; e[a] = (j - (n - k)) / k; }
      else { inner[a] = -hi + ((j - k) / (n - 2 * k)) * 2 * hi; e[a] = 0; }
    }
    // spread the rounding angles a little more evenly
    const dir = new Vector3(Math.tan(e[0] * Math.PI / 4), Math.tan(e[1] * Math.PI / 4), Math.tan(e[2] * Math.PI / 4));
    if (dir.lengthSq() < 1e-9) dir.set(0, 1, 0);
    dir.normalize().multiplyScalar(r);
    p.setXYZ(i, inner[0] + dir.x, inner[1] + dir.y, inner[2] + dir.z);
  }
  return smooth(g);
}

/** Hewn stone block: chamfered box, randomly warped, crisp faces. */
export function hewn(w, h, d, r, seed = 1, jitter = 0.1) {
  let s = seed * 9301 + 49297;
  const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280 - 0.5; };
  const corners = [];
  for (let i = 0; i < 8; i++) corners.push([rnd() * w * jitter, rnd() * h * jitter, rnd() * d * jitter]);
  const g = rbox(w, h, d, r, 1);
  deform(g, (v) => {
    const a = v.x / w + 0.5, b = v.y / h + 0.5, c = v.z / d + 0.5;
    for (let k = 0; k < 3; k++) {
      let o = 0;
      for (let i = 0; i < 8; i++) {
        const wa = i & 1 ? a : 1 - a, wb = i & 2 ? b : 1 - b, wc = i & 4 ? c : 1 - c;
        o += corners[i][k] * wa * wb * wc;
      }
      v.setComponent(k, v.getComponent(k) + o);
    }
  });
  return creased(g, 0.55);
}

/** Faceted crystal: hexagonal prism with a pyramid tip, base at origin pointing +Y. */
export function crystal(r, h, sides = 6) {
  return lathe([[0, 0], [r * 0.85, 0], [r, h * 0.12], [r, h * 0.68], [0, h]], sides, { crease: 0.5 });
}

/** Extruded 2D shape centred on z = 0, with a bevel; normals creased. */
export function extrude(shape, depth, { bevel = 0.004, bevelSeg = 2, curveSeg = 8, crease = Math.PI / 3.2 } = {}) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.9,
    bevelSegments: bevelSeg, curveSegments: curveSeg,
  });
  g.translate(0, 0, -depth / 2);
  return creased(g, crease);
}

/** Bend a geometry around the Y axis: x -> arc length, z -> radial offset (z=0 sits at radius R). */
export function bendY(geo, R) {
  return deform(geo, (p) => {
    const a = p.x / R, rr = R + p.z;
    p.set(Math.sin(a) * rr, p.y, Math.cos(a) * rr);
  });
}

/** Grid surface from a parametric fn(u, v, target). Returns indexed geometry, smooth normals. */
export function patch(fn, nu = 8, nv = 8) {
  const pos = [], idx = [], t = new Vector3();
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { fn(i / nu, j / nv, t); pos.push(t.x, t.y, t.z); }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = i * (nv + 1) + j, b = a + nv + 1, c = b + 1, d = a + 1;
    idx.push(a, b, d, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Give a single-sided sheet (indexed geometry) real thickness: offset outer/inner skins along the
 *  vertex normals and stitch the open boundary with a rim. Single-sided materials then shade and
 *  cast shadows like any closed mesh (no DoubleSide self-shadow acne). */
export function shell(geo, thickness = 0.004, bias = 0.5) {
  let g = geo.index ? geo : mergeVertices(geo, 1e-6);
  if (!g.attributes.normal) g.computeVertexNormals();
  const P = g.attributes.position, N = g.attributes.normal, I = g.index.array, n = P.count;
  const pos = new Float32Array(n * 6);
  const ho = thickness * bias, hi = thickness * (1 - bias);
  for (let i = 0; i < n; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i), nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i);
    pos.set([x + nx * ho, y + ny * ho, z + nz * ho], i * 3);
    pos.set([x - nx * hi, y - ny * hi, z - nz * hi], (n + i) * 3);
  }
  const idx = [];
  const edges = new Map();
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t], b = I[t + 1], c = I[t + 2];
    idx.push(a, b, c, n + a, n + c, n + b);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const k = u < v ? `${u}_${v}` : `${v}_${u}`;
      const e = edges.get(k);
      if (e) e.count++; else edges.set(k, { u, v, count: 1 });
    }
  }
  for (const { u, v, count } of edges.values()) {
    if (count !== 1) continue;
    idx.push(n + u, n + v, v, n + u, v, u);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setIndex(idx);
  return creased(out, Math.PI / 3);
}

export function torus(R, r, radial = 8, tubular = 40, arc = TAU) {
  const g = new THREE.TorusGeometry(R, r, radial, tubular, arc);
  g.rotateX(Math.PI / 2); // lie flat in XZ, around +Y
  return arc >= TAU - 1e-6 ? smooth(g) : g;
}

export function cyl(rTop, rBot, h, seg = 12, open = false) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
  g.translate(0, h / 2, 0); // base at y = 0
  return creased(g, Math.PI / 3);
}

/** Cone pointing +Y with base at y=0. */
export function cone(r, h, seg = 8) {
  const g = new THREE.ConeGeometry(r, h, seg, 1);
  g.translate(0, h / 2, 0);
  return creased(g, Math.PI / 2.2);
}

// ---------------------------------------------------------------- assembly
/** A node of a figurine: geometries per material role plus child nodes (pivots for animation). */
export class Part {
  constructor(name = '', pos = [0, 0, 0], rot = [0, 0, 0]) {
    this.name = name; this.pos = pos; this.rot = rot; this.scale = 1; this.geos = {}; this.kids = [];
    this.abs = pos.slice(); // translation-only world position (valid while ancestors have no rotation)
  }
  /** Add geometries already in this part's local frame. */
  add(role, ...geos) { (this.geos[role] ||= []).push(...geos.flat()); return this; }
  /** Add geometries modelled in piece space; they are shifted into this part's frame. */
  addW(role, ...geos) {
    for (const g of geos.flat()) { g.translate(-this.abs[0], -this.abs[1], -this.abs[2]); this.add(role, g); }
    return this;
  }
  /** Child pivot. `pos` is relative to this part. */
  part(name, pos = [0, 0, 0], rot = [0, 0, 0]) {
    const p = new Part(name, pos, rot);
    p.abs = [this.abs[0] + pos[0], this.abs[1] + pos[1], this.abs[2] + pos[2]];
    this.kids.push(p);
    return p;
  }
  /** Child pivot placed at an absolute piece-space position. */
  partAt(name, absPos, rot = [0, 0, 0]) {
    return this.part(name, [absPos[0] - this.abs[0], absPos[1] - this.abs[1], absPos[2] - this.abs[2]], rot);
  }
}

/** Piecewise smooth radius profile from [[t, value], ...] keys (t ascending, 0..1). */
export function keys(k) {
  return (t) => {
    if (t <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) {
      if (t <= k[i][0]) {
        const a = k[i - 1], b = k[i], u = (t - a[0]) / (b[0] - a[0]);
        const s = u * u * (3 - 2 * u);
        return a[1] + (b[1] - a[1]) * s;
      }
    }
    return k[k.length - 1][1];
  };
}

/** Position / frame on a curve consistent with tube(): P, T (tangent), S (side), U (up-ish). */
export function frameAt(curve, t, up = [0, 1, 0]) {
  const P = curve.getPointAt(t), T = curve.getTangentAt(t);
  const S = new Vector3().crossVectors(T, v3(up));
  if (S.lengthSq() < 1e-6) S.set(1, 0, 0);
  S.normalize();
  const U = new Vector3().crossVectors(S, T).normalize();
  return { P, T, S, U };
}

export function curve3(pts, type = 'centripetal') {
  return new THREE.CatmullRomCurve3(pts.map(v3), false, type);
}

function prep(g) {
  let geo = g;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
  if (geo.index) geo = geo.toNonIndexed();
  geo.morphAttributes = {};
  return geo;
}

/** Procedural UVs (cylindrical around Y + height) — only used to place noise/grain maps. */
function addUV(geo) {
  const p = geo.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    uv[i * 2] = (Math.atan2(x, z) / TAU + 0.5) * 3 + y * 0.35;
    uv[i * 2 + 1] = y * 3.2 + Math.hypot(x, z) * 1.3;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export function mergeRole(list) {
  const merged = mergeGeometries(list.map(prep), false);
  const g = mergeVertices(merged, 1e-6);
  addUV(g);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/** Turn a Part tree into an Object3D tree. Meshes carry userData.role; materials are assigned later. */
export function bake(part, isRoot = true) {
  const obj = isRoot ? new THREE.Group() : new THREE.Object3D();
  obj.name = part.name;
  obj.position.set(...part.pos);
  obj.rotation.set(...part.rot);
  obj.scale.setScalar(part.scale);
  for (const [role, list] of Object.entries(part.geos)) {
    if (!list.length) continue;
    const mesh = new THREE.Mesh(mergeRole(list));
    mesh.name = `${part.name || 'piece'}:${role}`;
    mesh.userData.role = role;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    obj.add(mesh);
  }
  for (const k of part.kids) obj.add(bake(k, false));
  return obj;
}

export function triCount(obj) {
  let n = 0;
  obj.traverse((o) => {
    if (o.isMesh) n += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
  });
  return n;
}
