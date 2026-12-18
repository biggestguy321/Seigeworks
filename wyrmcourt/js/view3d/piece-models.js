// Procedural figurine builders for Wyrmcourt. Each builder returns { root, parts }: a Part tree
// (see piece-geo.js) in *design space*, where the plinth top sits at TOP = 0.118. pieces.js scales
// each figure by SCALE[type] and drops it onto the real plinth (BASE_TOP).
// Figures face +Z; the figure's right hand is at -X, left hand at +X.
import * as THREE from 'three';
import {
  Part, lathe, spline2, tube, taper, spindle, keys, ellipsoid, blob, rbox, extrude, patch, torus, cone,
  tf, aim, mirrorX, deform, frameAt, curve3, v3, smooth, hewn, crystal, shell,
} from './piece-geo.js';

const PI = Math.PI;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const TOP = 0.118;      // plinth top in design space
export const BASE_TOP = 0.09;  // real plinth top height
/** Per-type figure scale (design space -> piece space), tuned so heights match SPEC §3. */
export const SCALE = { monarch: 1.07, dragon: 1.05, wizard: 1.05, archer: 1.03, griffin: 1.12, golem: 1.08, soldier: 1.0 };

// ------------------------------------------------------------------ shared plinth (real space)
export function buildPlinth() {
  const root = new Part('base');
  const T = BASE_TOP;
  const prof = [
    [0, 0], [0.34, 0], [0.353, 0.008], [0.356, 0.019], [0.35, 0.03], [0.338, 0.036],
    [0.334, 0.04], [0.334, 0.051], [0.326, 0.058], [0.307, 0.066], [0.299, 0.075],
    [0.302, 0.082], [0.297, T - 0.001], [0, T],
  ];
  root.add('body', lathe(prof, 36, { crease: 0.8 }));
  // gold bead set into the groove
  root.add('trim', lathe([[0.332, 0.0385], [0.3405, 0.0415], [0.3405, 0.0495], [0.332, 0.0525]], 36));
  return root;
}

// ------------------------------------------------------------------ helpers
const folds = (amp, k, yTop, yBot = TOP, seed = 0, pow = 1.4) => (t, phi, y, r) => {
  if (y >= yTop || r < 0.02) return 0;
  const f = Math.pow(Math.min(1, (yTop - y) / (yTop - yBot)), pow);
  return amp * f * (0.62 * Math.sin(phi * k + seed) + 0.38 * Math.sin(phi * (2 * k - 1) + 1.7 * seed));
};

/** Closed revolved body from a smooth control profile. Returns { geo, prof }. */
function revolve(ctrl, n, segs, opts = {}) {
  const prof = spline2(ctrl, n);
  const y0 = prof[0][1], y1 = prof[prof.length - 1][1];
  const full = [[0, y0], ...prof, [0, y1]];
  return { geo: lathe(full, segs, opts), prof };
}

/** Thin band following part of a revolved profile, pushed out by `off` (gold hems). */
function band(prof, yA, yB, off, segs, fold) {
  const pts = prof.filter(([, y]) => y >= yA && y <= yB).map(([r, y]) => [r + off, y]);
  if (pts.length < 2) return [];
  return lathe(pts, segs, { fold, weld: true });
}

function radiusAt(prof, y) {
  for (let i = 1; i < prof.length; i++) {
    const [r0, y0] = prof[i - 1], [r1, y1] = prof[i];
    if ((y >= y0 && y <= y1) || (y <= y0 && y >= y1)) return r0 + (r1 - r0) * ((y - y0) / ((y1 - y0) || 1));
  }
  return prof[prof.length - 1][0];
}

const sphere = (r, p, ws = 10, hs = 8) => tf(ellipsoid(r, r, r, ws, hs), { p });
const ell = (rx, ry, rz, p, r = [0, 0, 0], ws = 11, hs = 8) => tf(ellipsoid(rx, ry, rz, ws, hs), { p, r });
const spike = (at, dir, len, r, seg = 6) => aim(cone(r, len, seg), dir, at);
/** Short collar/ring segment along an axis (a gold band on a shaft). */
const collar = (a, b, r, seg = 8) => tube([a, b], { seg: 1, rad: seg, r, capStart: true, capEnd: true });

/** Curved claw: tapered hook from `a` along `dir`. */
function claw(a, dir, len, r) {
  const d = v3(dir).normalize();
  const p0 = v3(a), p1 = p0.clone().addScaledVector(d, len * 0.55), p2 = p0.clone().addScaledVector(d, len).add(V(0, -len * 0.45, 0));
  return tube([p0, p1, p2], { seg: 3, rad: 4, r: taper(r, 0.0008, 1), up: [0, 0, 1] });
}

/** Simple face: nose + brow for the robed figures (reads at a glance, no uncanny detail). */
function face(part, c, r, role = 'body') {
  part.add(role, spike([c[0], c[1] - r * 0.12, c[2] + r * 0.86], [0, -0.35, 1], r * 0.36, r * 0.17, 6));
  part.add(role, ell(r * 0.62, r * 0.13, r * 0.25, [c[0], c[1] + r * 0.22, c[2] + r * 0.82], [0.2, 0, 0], 10, 6));
}

// ------------------------------------------------------------------ SOLDIER (~0.62)
function soldier() {
  const root = new Part('figure');
  const tunicFold = folds(0.008, 7, 0.29, TOP, 0.4);
  const { geo, prof } = revolve([
    [0.145, TOP - 0.003], [0.152, TOP + 0.03], [0.138, 0.19], [0.115, 0.255], [0.103, 0.295], [0.11, 0.335],
    [0.124, 0.38], [0.118, 0.41], [0.088, 0.432], [0.045, 0.445],
  ], 12, 30, { fold: tunicFold });
  root.add('body', geo);
  root.add('trim', band(prof, TOP - 0.01, TOP + 0.022, 0.0035, 30, tunicFold));
  root.add('trim', tf(torus(0.108, 0.0105, 5, 28), { p: [0, 0.296, 0] }));
  root.add('trim', rbox(0.036, 0.03, 0.014, 0.005, 1).translate(0, 0.296, 0.113));
  // helmet: dome, flared rim, crest, nasal guard + eye slit
  root.add('body', lathe([
    [0, 0.435], [0.064, 0.44], [0.081, 0.448], [0.082, 0.457], [0.077, 0.468], [0.077, 0.5],
    [0.071, 0.532], [0.057, 0.555], [0.035, 0.568], [0, 0.573],
  ], 24));
  root.add('trim', tf(torus(0.078, 0.0065, 5, 24), { p: [0, 0.476, 0] }));
  root.add('shade', rbox(0.092, 0.013, 0.03, 0.005, 1).translate(0, 0.496, 0.06));
  root.add('trim', rbox(0.014, 0.05, 0.012, 0.005, 1).translate(0, 0.488, 0.077));
  const cs = new THREE.Shape();
  cs.moveTo(0.058, 0.55);
  cs.quadraticCurveTo(0.064, 0.628, -0.03, 0.632);
  cs.quadraticCurveTo(-0.118, 0.625, -0.132, 0.49);
  cs.quadraticCurveTo(-0.102, 0.572, -0.03, 0.578);
  cs.quadraticCurveTo(0.028, 0.574, 0.058, 0.55);
  root.add('trim', tf(extrude(cs, 0.018, { bevel: 0.004, bevelSeg: 1, curveSeg: 6 }), { r: [0, -PI / 2, 0] }));

  // pauldrons + arms
  for (const sx of [-1, 1]) {
    root.add('body', ell(0.056, 0.038, 0.058, [sx * 0.11, 0.4, 0], [0, 0, sx * -0.35], 12, 8));
    root.add('trim', tf(torus(0.053, 0.0042, 4, 16, PI), { p: [sx * 0.11, 0.386, 0], r: [0, sx > 0 ? 0 : PI, sx * -0.35] }));
  }
  root.add('body', tube([[-0.12, 0.395, 0], [-0.152, 0.33, 0.02], [-0.147, 0.3, 0.075]], { seg: 7, rad: 7, r: taper(0.028, 0.022) }));
  root.add('body', sphere(0.025, [-0.147, 0.3, 0.098], 10, 7));
  root.add('body', tube([[0.12, 0.395, 0], [0.154, 0.335, 0.02], [0.132, 0.31, 0.06]], { seg: 7, rad: 7, r: taper(0.028, 0.022) }));
  // short cape behind
  root.add('body', shell(lathe(spline2([[0.152, 0.2], [0.142, 0.27], [0.13, 0.35], [0.12, 0.41]], 8), 14, {
    phiStart: PI - 0.95, phiLength: 1.9,
    fold: (t, phi) => 0.008 * (1 - t) * Math.sin(phi * 9) - 0.012 * Math.pow(Math.abs((phi - PI) / 0.95), 6),
  }), 0.005));

  // spear (pivot at the hand)
  const hand = [-0.147, 0.3, 0.098];
  const spear = root.partAt('spear', hand);
  spear.addW('body', tube([[hand[0], TOP + 0.004, hand[2]], [hand[0], 0.585, hand[2]]], { seg: 2, rad: 7, r: 0.0095, capStart: true, capEnd: true }));
  spear.addW('trim', tf(lathe(spline2([[0.0, 0], [0.017, 0.018], [0.021, 0.038], [0.011, 0.066], [0.0, 0.09]], 8), 8), { p: [hand[0], 0.58, hand[2]], s: [1, 1, 0.38] }));
  spear.addW('trim', collar([hand[0], 0.566, hand[2]], [hand[0], 0.585, hand[2]], 0.0135));
  spear.addW('trim', collar([hand[0], TOP + 0.004, hand[2]], [hand[0], TOP + 0.02, hand[2]], 0.012));

  // round shield on the left arm
  const shield = root.part('shield', [0.135, 0.31, 0.088], [0, 0.5, 0]);
  const dome = lathe([[0, 0.027], [0.05, 0.024], [0.095, 0.015], [0.124, 0.005], [0.131, -0.002], [0.127, -0.008], [0, -0.008]], 28, { crease: 0.8 });
  shield.add('body', tf(dome, { r: [PI / 2, 0, 0] }));
  shield.add('trim', tf(torus(0.128, 0.0075, 5, 30), { r: [PI / 2, 0, 0], p: [0, 0, 0.002] }));
  shield.add('trim', tf(ellipsoid(0.03, 0.03, 0.018, 10, 7), { p: [0, 0, 0.027] }));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2 + PI / 8, long = i % 2 === 0;
    const r1 = 0.036, r2 = long ? 0.105 : 0.072;
    shield.add('trim', tube([[Math.cos(a) * r1, Math.sin(a) * r1, 0.0225], [Math.cos(a) * r2, Math.sin(a) * r2, long ? 0.0105 : 0.017]], {
      seg: 2, rad: 4, r: taper(long ? 0.008 : 0.006, 0.0012), up: [0, 0, 1],
    }));
  }
  return { root, parts: { spear: 'spear', shield: 'shield' } };
}

// ------------------------------------------------------------------ ARCHER (~0.72)
function archer() {
  const root = new Part('figure');
  const cloakFold = folds(0.012, 6, 0.4, TOP, 1.2);
  const { geo, prof } = revolve([
    [0.168, TOP - 0.003], [0.176, TOP + 0.02], [0.158, 0.2], [0.13, 0.3], [0.112, 0.38], [0.107, 0.43],
    [0.115, 0.47], [0.11, 0.5], [0.084, 0.523], [0.045, 0.537],
  ], 12, 30, { fold: cloakFold });
  root.add('body', geo);
  root.add('trim', band(prof, TOP - 0.01, TOP + 0.02, 0.0035, 30, cloakFold));
  root.add('trim', tf(torus(0.11, 0.009, 5, 28), { p: [0, 0.385, 0] }));
  // dagged shoulder cape
  root.add('body', shell(smooth(patch((u, v, t) => {
    const phi = u * PI * 2;
    const yb = 0.43 + 0.022 * (1 - Math.pow(Math.abs(Math.sin(phi * 4.5)), 0.7));
    const y = 0.538 + (yb - 0.538) * v;
    const r = 0.084 + 0.068 * Math.sqrt(v) + 0.005 * Math.sin(phi * 9) * v;
    t.set(Math.sin(phi) * r, y, Math.cos(phi) * r);
  }, 40, 4)), 0.006));
  // hood with a pointed back peak + shadowed face
  const peak = V(0, 0.5, -0.86).normalize();
  const hood = blob(18, 14, (p, u) => {
    p.set(u.x * 0.07, u.y * 0.077, u.z * 0.074);
    const w = Math.pow(Math.max(0, u.dot(peak)), 5);
    p.addScaledVector(peak, w * 0.07);
    if (u.z > 0.45) p.z -= (u.z - 0.45) * 0.03;
  });
  root.add('body', hood.translate(0, 0.59, 0));
  root.add('shade', ell(0.046, 0.054, 0.03, [0, 0.581, 0.048], [-0.15, 0, 0], 12, 9));
  root.add('body', spike([0, 0.575, 0.066], [0, -0.3, 1], 0.016, 0.009, 5));
  root.add('trim', tf(torus(0.062, 0.0042, 4, 20, PI * 1.05), { r: [-PI / 2 + 0.28, 0, PI / 2 - 0.525 * PI], p: [0, 0.585, 0.032] }));

  // quiver strapped across the back, with fletchings
  const qa = [0.08, 0.31, -0.135], qb = [-0.06, 0.61, -0.175];
  root.add('body', tube([qa, qb], { seg: 2, rad: 10, r: 0.032, capStart: true, capEnd: true }));
  const qd = v3(qb).sub(v3(qa)).normalize();
  root.add('trim', collar(v3(qb).addScaledVector(qd, -0.008), v3(qb).addScaledVector(qd, 0.004), 0.036, 10));
  root.add('trim', collar(v3(qa).addScaledVector(qd, 0.012), v3(qa).addScaledVector(qd, 0.024), 0.035, 10));
  root.add('trim', tube([[0.1, 0.5, -0.02], [0.06, 0.53, -0.12], [-0.01, 0.48, -0.16]], { seg: 6, rad: 4, r: 0.0055, sy: 0.4 }));
  [[0.012, 0.006], [-0.012, 0.004], [0.002, -0.014], [0.016, -0.012]].forEach(([dx, dz], i) => {
    const base = v3(qb).add(V(dx, 0, dz));
    const tip = base.clone().addScaledVector(qd, 0.075 + i * 0.01).add(V(dx * 0.5, 0, dz * 0.5));
    root.add('body', tube([base, tip], { seg: 1, rad: 4, r: 0.0035 }));
    const a = i * 1.9;
    root.add('trim', tube([base.clone().lerp(tip, 0.35), tip], { seg: 3, rad: 4, r: spindle(0.013, 0.002, 0.6), sy: 0.18, up: [Math.cos(a), 0, Math.sin(a)] }));
  });

  // right arm reaches back over the shoulder for an arrow
  const rh = [-0.075, 0.655, -0.145];
  root.add('body', tube([[-0.1, 0.5, -0.005], [-0.165, 0.585, -0.03]], { seg: 4, rad: 7, r: taper(0.029, 0.024) }));
  root.add('body', sphere(0.024, [-0.165, 0.585, -0.03], 10, 7));
  root.add('body', tube([[-0.165, 0.585, -0.03], [-0.12, 0.64, -0.1], rh], { seg: 6, rad: 7, r: taper(0.024, 0.019) }));
  root.add('body', sphere(0.02, rh, 10, 7));
  const ar0 = v3(qb).add(V(-0.006, -0.02, 0.012)), ar1 = v3(rh).add(V(-0.012, 0.07, 0.02));
  root.add('body', tube([ar0, ar1], { seg: 1, rad: 4, r: 0.0038 }));
  const ad = ar1.clone().sub(ar0).normalize();
  root.add('trim', spike(ar1.toArray(), ad.toArray(), 0.03, 0.009, 5));

  // left arm holds the bow out at the side
  const grip = [0.228, 0.4, 0.07];
  root.add('body', tube([[0.1, 0.5, -0.005], [0.168, 0.44, 0.03], [grip[0] - 0.012, grip[1] + 0.004, grip[2]]], { seg: 8, rad: 7, r: taper(0.029, 0.02) }));
  root.add('body', sphere(0.021, grip, 10, 7));
  const bow = root.partAt('bow', grip, [0, 0.42, -0.16]);
  const limb = [[0, 0], [-0.008, 0.07], [-0.026, 0.14], [-0.05, 0.205], [-0.068, 0.248], [-0.058, 0.272]];
  const bowPts = [...limb.slice(1).reverse().map(([x, y]) => [x, -y, 0]), ...limb.map(([x, y]) => [x, y, 0])];
  bow.add('trim', tube(bowPts, { seg: 28, rad: 6, r: (t) => 0.0055 + 0.0095 * Math.pow(Math.sin(PI * t), 1.2), sy: 1.3, up: [0, 0, 1], curveType: 'catmullrom' }));
  bow.add('body', collar([0, -0.022, 0], [0, 0.022, 0], 0.0135));
  bow.add('body', tube([[-0.066, -0.262, 0], [-0.066, 0.262, 0]], { seg: 1, rad: 4, r: 0.0024 }));
  return { root, parts: { bow: 'bow' } };
}

// ------------------------------------------------------------------ WIZARD (~0.9)
function wizard() {
  const root = new Part('figure');
  const robeFold = folds(0.015, 7, 0.36, TOP, 0.8, 1.2);
  const { geo, prof } = revolve([
    [0.192, TOP - 0.003], [0.2, TOP + 0.016], [0.174, 0.18], [0.14, 0.27], [0.116, 0.36], [0.106, 0.44],
    [0.113, 0.49], [0.103, 0.528], [0.072, 0.553], [0.04, 0.562],
  ], 12, 32, { fold: robeFold });
  root.add('body', geo);
  root.add('trim', band(prof, TOP - 0.01, TOP + 0.024, 0.004, 32, robeFold));
  root.add('trim', tf(torus(0.114, 0.0095, 5, 28), { p: [0, 0.36, 0] }));
  root.add('trim', tube([[0.05, 0.355, 0.104], [0.07, 0.3, 0.118], [0.074, 0.235, 0.138]], { seg: 6, rad: 5, r: taper(0.012, 0.008), sy: 0.35, up: [0, 0, 1] }));
  // head, face, long beard, moustache
  const hc = [0, 0.598, 0.016];
  root.add('body', sphere(0.051, hc, 14, 10));
  face(root, hc, 0.051);
  root.add('body', tube([[0, 0.586, 0.05], [0, 0.54, 0.076], [0, 0.475, 0.086], [0.006, 0.39, 0.075]], {
    seg: 12, rad: 10, r: keys([[0, 0.042], [0.22, 0.056], [0.7, 0.036], [1, 0.0]]), sx: 1, sy: 0.55, up: [0, 0, 1],
  }));
  for (const sx of [-1, 1]) {
    root.add('body', tube([[0, 0.582, 0.066], [sx * 0.03, 0.578, 0.066], [sx * 0.056, 0.56, 0.05]], { seg: 6, rad: 5, r: taper(0.011, 0.002) }));
  }

  // hat: brim + tall crooked cone, gold band and crescent
  const hat = root.part('hat', [0, 0.63, 0.0], [-0.27, 0, 0.06]);
  hat.add('body', lathe(spline2([[0.03, 0.012], [0.08, 0.006], [0.108, -0.005], [0.117, -0.013], [0.114, -0.019], [0.1, -0.014], [0.065, -0.006], [0.03, -0.002]], 8), 28, { crease: 1.2 }));
  hat.add('body', tube([[0, -0.004, 0], [0, 0.07, -0.004], [-0.01, 0.15, -0.022], [-0.045, 0.21, -0.062], [-0.098, 0.232, -0.09]], {
    seg: 18, rad: 12, r: keys([[0, 0.066], [0.35, 0.047], [0.75, 0.022], [1, 0.003]]), capStart: true,
  }));
  hat.add('trim', tf(torus(0.062, 0.0085, 5, 26), { p: [0, 0.018, -0.002], r: [-0.04, 0, 0] }));
  const moon = new THREE.Shape();
  moon.absarc(0, 0, 0.022, PI * 0.25, PI * 1.75, false);
  moon.absarc(0.01, 0, 0.017, PI * 1.6, PI * 0.4, true);
  hat.add('trim', tf(extrude(moon, 0.004, { bevel: 0.0015, bevelSeg: 1, curveSeg: 6 }), { p: [0, 0.062, 0.053], r: [-0.12, 0, 0] }));

  // bell sleeves: left hand raised casting, right hand on the staff
  const cuff = (t) => 0.026 + 0.026 * Math.pow(t, 2.2);
  const sleeve = (a, b, c) => {
    root.add('body', tube([a, b, c], { seg: 9, rad: 9, r: cuff, sy: (t) => 1 + 0.55 * t * t, up: [0, 1, 0] }));
    const d = v3(c).sub(v3(b)).normalize();
    const inner = ellipsoid(0.047, 0.047, 0.012, 10, 6);
    inner.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), d));
    root.add('shade', inner.translate(...v3(c).addScaledVector(d, -0.004).toArray()));
  };
  sleeve([0.097, 0.53, -0.005], [0.145, 0.455, 0.035], [0.15, 0.44, 0.11]);
  root.add('body', ell(0.019, 0.023, 0.018, [0.15, 0.45, 0.125], [0.3, 0, 0], 9, 7));
  sleeve([-0.097, 0.53, -0.005], [-0.153, 0.465, 0.03], [-0.17, 0.445, 0.07]);
  root.add('body', sphere(0.021, [-0.177, 0.452, 0.086], 9, 7));

  // staff (pivot at its foot) with a claw cradling the orb
  const staff = root.partAt('staff', [-0.18, TOP, 0.086]);
  staff.add('body', tube([[0, 0.002, 0], [0.004, 0.2, -0.003], [-0.004, 0.45, 0.004], [0.003, 0.62, 0], [0, 0.69, 0]], {
    seg: 12, rad: 7, r: keys([[0, 0.0095], [0.85, 0.011], [1, 0.0145]]), capStart: true, capEnd: true,
  }));
  staff.add('trim', collar([0, 0.3, 0], [0, 0.32, 0], 0.0135));
  staff.add('trim', collar([0, 0.668, 0], [0, 0.692, 0], 0.017));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * PI * 2 + 0.4, c = Math.cos(a), s = Math.sin(a);
    staff.add('trim', tube([[c * 0.008, 0.69, s * 0.008], [c * 0.03, 0.715, s * 0.03], [c * 0.036, 0.75, s * 0.036], [c * 0.018, 0.785, s * 0.018]], {
      seg: 7, rad: 5, r: taper(0.006, 0.0015),
    }));
  }
  const orb = staff.part('orb', [0, 0.748, 0]);
  orb.add('glow', ellipsoid(0.031, 0.031, 0.031, 14, 10));
  return { root, parts: { staff: 'staff', orb: 'orb', hat: 'hat' } };
}

// ------------------------------------------------------------------ MONARCH (~1.05)
function monarch() {
  const root = new Part('figure');
  const robeFold = folds(0.006, 11, 0.5, TOP, 0.2, 1.3);
  const { geo, prof } = revolve([
    [0.198, TOP - 0.003], [0.206, TOP + 0.016], [0.182, 0.2], [0.152, 0.32], [0.128, 0.44], [0.117, 0.54],
    [0.124, 0.61], [0.132, 0.665], [0.124, 0.712], [0.092, 0.742], [0.05, 0.756],
  ], 12, 30, { fold: robeFold });
  root.add('body', geo);
  root.add('trim', band(prof, TOP - 0.01, TOP + 0.026, 0.004, 30, robeFold));
  const plk = [];
  for (let y = 0.7; y >= TOP + 0.02; y -= 0.04) plk.push([0, y, radiusAt(prof, y) + robeFold(0, 0, y, 0.1) + 0.003]);
  root.add('trim', tube(plk, { seg: 14, rad: 5, r: 0.0085, sy: 0.4, up: [0, 0, 1] }));
  root.add('trim', tf(torus(0.119, 0.011, 5, 28), { p: [0, 0.54, 0] }));
  root.add('trim', rbox(0.04, 0.034, 0.014, 0.006, 1).translate(0, 0.54, 0.126));

  // mantle: open revolved sheet with deep folds, spreading into a train; gold edging
  const mStart = PI - 1.55, mLen = 3.1;
  const mantleFold = (t, phi, y) => {
    const e = (phi - mStart) / mLen;
    const edge = Math.pow(Math.abs(e * 2 - 1), 6);
    const depth = Math.pow(1 - Math.min(1, (y - TOP) / 0.6), 1.2);
    return 0.018 * depth * Math.sin(phi * 6 + 0.6) - edge * 0.03 * (0.4 + depth);
  };
  const mProf = spline2([[0.262, TOP + 0.002], [0.236, 0.22], [0.192, 0.43], [0.162, 0.6], [0.146, 0.7], [0.118, 0.748]], 10);
  root.add('body', shell(lathe(mProf, 20, { fold: mantleFold, phiStart: mStart, phiLength: mLen }), 0.007));
  const mR = (phi, y, off) => radiusAt(mProf, y) + mantleFold(0, phi, y) + off;
  const onMantle = (phi, y, off) => { const r = mR(phi, y, off); return [Math.sin(phi) * r, y, Math.cos(phi) * r]; };
  root.add('trim', shell(patch((u, v, t) => {
    const phi = mStart + 0.04 + u * (mLen - 0.08), y = TOP + 0.003 + v * 0.03;
    t.set(...onMantle(phi, y, 0.0045));
  }, 30, 1), 0.003));
  // radiant sun embroidered on the back of the mantle
  const sunY = 0.43, sunR = 0.05;
  const sunAt = (ang, rad, off = 0.0062) => {
    const y = sunY + Math.sin(ang) * rad, phi = PI + (Math.cos(ang) * rad) / radiusAt(mProf, y);
    return onMantle(phi, y, off);
  };
  const ring = [];
  for (let i = 0; i <= 24; i++) ring.push(sunAt((i / 24) * PI * 2, sunR * 0.55));
  root.add('trim', tube(ring.slice(0, 24), { seg: 24, rad: 4, r: 0.0042, curveType: 'catmullrom' }));
  root.add('trim', tube([sunAt(0, 0), sunAt(PI / 2, 0.001)], { seg: 1, rad: 8, r: 0.014, capStart: true, capEnd: true }));
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * PI * 2 + PI / 8, long = i % 2 === 0;
    root.add('trim', tube([sunAt(ang, sunR * 0.68), sunAt(ang, sunR * (long ? 1.35 : 1.05), 0.0045)], { seg: 2, rad: 4, r: taper(long ? 0.0065 : 0.005, 0.001) }));
  }
  // ermine collar + chain of office
  root.add('body', tf(torus(0.084, 0.025, 6, 22), { p: [0, 0.742, -0.004] }));
  for (let i = 0; i < 9; i++) {
    const a = PI + (i - 4) * 0.4;
    root.add('shade', sphere(0.0058, [Math.sin(a) * 0.104, 0.75, Math.cos(a) * 0.104 - 0.004], 5, 4));
  }
  root.add('trim', tube([[-0.104, 0.722, 0.04], [-0.062, 0.672, 0.104], [0, 0.652, 0.124], [0.062, 0.672, 0.104], [0.104, 0.722, 0.04]], { seg: 14, rad: 5, r: 0.0058 }));
  root.add('trim', tf(new THREE.CylinderGeometry(0.019, 0.019, 0.006, 14), { p: [0, 0.633, 0.128], r: [PI / 2 - 0.15, 0, 0] }));

  // head, face, beard
  const hc = [0, 0.806, 0.012];
  root.add('body', sphere(0.059, hc, 14, 9));
  face(root, hc, 0.059);
  root.add('body', tube([[0, 0.792, 0.05], [0, 0.762, 0.068], [0, 0.732, 0.066]], {
    seg: 6, rad: 9, r: keys([[0, 0.044], [0.5, 0.046], [1, 0.014]]), sx: 1, sy: 0.55, up: [0, 0, 1],
  }));
  // crown with cap, arches, finial orb and cross
  const crown = root.part('crown', [0, 0.832, 0.008]);
  const cR = 0.063, nP = 5;
  crown.add('trim', shell(smooth(patch((u, v, t) => {
    const phi = u * PI * 2;
    const spikeH = 0.024 + 0.052 * Math.pow(0.5 + 0.5 * Math.cos(nP * phi), 3);
    const r = cR + 0.013 * v;
    t.set(Math.sin(phi) * r, v * spikeH, Math.cos(phi) * r);
  }, 40, 2)), 0.0045));
  crown.add('trim', tf(torus(cR + 0.001, 0.0064, 4, 28), { p: [0, 0.002, 0] }));
  for (let i = 0; i < nP; i++) {
    const phi = (i / nP) * PI * 2;
    crown.add('trim', sphere(0.0088, [Math.sin(phi) * (cR + 0.013), 0.078, Math.cos(phi) * (cR + 0.013)], 8, 6));
    crown.add('glow', sphere(0.0068, [Math.sin(phi + PI / nP) * (cR + 0.006), 0.013, Math.cos(phi + PI / nP) * (cR + 0.006)], 8, 6));
  }
  crown.add('body', ell(0.055, 0.047, 0.055, [0, 0.022, 0], [0, 0, 0], 12, 7));
  for (const ry of [0, PI / 2]) {
    const arch = new THREE.TorusGeometry(0.053, 0.0056, 4, 12, PI);
    arch.scale(1, 1.18, 1);
    crown.add('trim', tf(arch, { p: [0, 0.03, 0], r: [0, ry, 0] }));
  }
  crown.add('trim', sphere(0.017, [0, 0.102, 0], 12, 9));
  crown.add('trim', collar([0, 0.105, 0], [0, 0.18, 0], 0.0062, 6));
  crown.add('trim', collar([-0.022, 0.155, 0], [0.022, 0.155, 0], 0.0058, 6));

  // arms: sceptre in the right hand, orb in the left
  const armR = (t) => 0.031 + 0.021 * t * t;
  root.add('body', tube([[-0.116, 0.71, -0.005], [-0.165, 0.6, 0.03], [-0.148, 0.54, 0.1]], { seg: 9, rad: 8, r: armR, capEnd: true }));
  root.add('body', sphere(0.022, [-0.145, 0.532, 0.123], 10, 7));
  root.add('body', tube([[0.116, 0.71, -0.005], [0.165, 0.6, 0.03], [0.143, 0.555, 0.1]], { seg: 9, rad: 8, r: armR, capEnd: true }));
  root.add('body', sphere(0.022, [0.14, 0.55, 0.123], 10, 7));
  const gorb = root.partAt('orb', [0.14, 0.594, 0.132]);
  gorb.add('trim', ellipsoid(0.029, 0.029, 0.029, 12, 8));
  gorb.add('body', tf(torus(0.0295, 0.0042, 4, 20), { r: [0, 0, PI / 2] }));
  gorb.add('trim', collar([0, 0.026, 0], [0, 0.06, 0], 0.0036, 6));
  gorb.add('trim', collar([-0.011, 0.047, 0], [0.011, 0.047, 0], 0.0034, 6));

  const sc = root.partAt('sceptre', [-0.145, 0.532, 0.123], [0.1, 0, 0.12]);
  sc.add('trim', tube([[0, -0.09, 0], [0, 0.33, 0]], { seg: 2, rad: 8, r: 0.0088, capStart: true, capEnd: true }));
  sc.add('trim', sphere(0.013, [0, -0.095, 0], 8, 6));
  sc.add('trim', collar([0, 0.3, 0], [0, 0.315, 0], 0.014));
  sc.add('glow', sphere(0.019, [0, 0.345, 0], 10, 8));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * PI * 2;
    sc.add('trim', tube([[Math.cos(a) * 0.006, 0.318, Math.sin(a) * 0.006], [Math.cos(a) * 0.025, 0.34, Math.sin(a) * 0.025], [Math.cos(a) * 0.012, 0.378, Math.sin(a) * 0.012]], { seg: 5, rad: 4, r: taper(0.0045, 0.001) }));
  }
  sc.add('trim', spike([0, 0.36, 0], [0, 1, 0], 0.036, 0.006, 6));
  return { root, parts: { crown: 'crown', sceptre: 'sceptre', orb: 'orb' } };
}

// ------------------------------------------------------------------ GOLEM (~0.78)
function golem() {
  const root = new Part('figure');
  let seed = 3;
  const stone = (w, h, d, r, p, rot = [0, 0, 0], jitter = 0.12) => tf(hewn(w, h, d, r, seed++, jitter), { p, r: rot });
  // legs, hips, torso
  for (const sx of [-1, 1]) root.add('body', stone(0.118, 0.15, 0.135, 0.016, [sx * 0.078, TOP + 0.072, 0.0], [0, sx * 0.1, 0]));
  root.add('body', stone(0.25, 0.088, 0.162, 0.016, [0, 0.29, 0.0], [0.04, 0, 0]));
  const torso = hewn(0.33, 0.25, 0.23, 0.022, 41, 0.1);
  deform(torso, (v) => { const f = 1 + 0.13 * (v.y / 0.125); v.x *= f; v.z *= 1 + 0.05 * (v.y / 0.125); });
  root.add('body', tf(torso, { p: [0, 0.455, 0.01], r: [0.1, 0, 0] }));
  root.add('trim', stone(0.268, 0.028, 0.176, 0.008, [0, 0.318, 0.002], [0.04, 0, 0], 0.04));
  // glowing chest rune (algiz)
  const rune = root.partAt('rune', [0, 0.455, 0.129], [0.1, 0, 0]);
  rune.add('glow', rbox(0.012, 0.11, 0.01, 0.004, 1));
  rune.add('glow', tf(rbox(0.011, 0.062, 0.01, 0.004, 1), { p: [0.02, 0.031, 0], r: [0, 0, -0.62] }));
  rune.add('glow', tf(rbox(0.011, 0.062, 0.01, 0.004, 1), { p: [-0.02, 0.031, 0], r: [0, 0, 0.62] }));
  // crystals bursting from the back
  root.add('trim', aim(crystal(0.03, 0.17), [0.38, 1, -0.55], [0.06, 0.55, -0.085]));
  root.add('trim', aim(crystal(0.036, 0.23), [-0.22, 1, -0.42], [-0.045, 0.56, -0.08]));
  root.add('trim', aim(crystal(0.024, 0.12), [0.05, 0.55, -1], [0.0, 0.5, -0.12]));
  root.add('trim', aim(crystal(0.02, 0.1), [-0.7, 0.8, -0.4], [-0.09, 0.53, -0.07]));
  // head sunk between the shoulders, heavy brow, glowing eyes
  const head = root.partAt('head', [0, 0.6, 0.04]);
  head.addW('body', stone(0.132, 0.122, 0.13, 0.016, [0, 0.635, 0.045], [0.08, 0, 0], 0.08));
  head.addW('body', stone(0.155, 0.034, 0.062, 0.008, [0, 0.668, 0.1], [0.25, 0, 0], 0.08));
  const eyes = head.partAt('eyes', [0, 0.641, 0.113]);
  for (const sx of [-1, 1]) eyes.add('glow', tf(rbox(0.033, 0.014, 0.012, 0.005, 1), { p: [sx * 0.031, 0, 0], r: [0.08, 0, sx * -0.18] }));
  // massive arms (pivot at the shoulders)
  const arms = [];
  for (const sx of [1, -1]) {
    const name = sx > 0 ? 'armL' : 'armR';
    const arm = root.partAt(name, [sx * 0.2, 0.56, 0.0]);
    arm.addW('body', stone(0.165, 0.14, 0.18, 0.02, [sx * 0.205, 0.575, -0.005], [0, 0, sx * -0.22]));
    arm.addW('body', stone(0.112, 0.16, 0.122, 0.016, [sx * 0.258, 0.45, 0.0], [0, 0, sx * 0.1]));
    arm.addW('body', stone(0.128, 0.165, 0.138, 0.016, [sx * 0.274, 0.3, 0.035], [-0.08, 0, sx * -0.04]));
    arm.addW('trim', stone(0.142, 0.034, 0.152, 0.008, [sx * 0.274, 0.255, 0.039], [-0.08, 0, sx * -0.04], 0.03));
    arm.addW('body', stone(0.145, 0.118, 0.152, 0.02, [sx * 0.278, 0.18, 0.05], [0, sx * 0.1, 0]));
    arms.push(name);
  }
  return { root, parts: { head: 'head', eyes: 'eyes', arms, rune: 'rune' } };
}

// ------------------------------------------------------------------ GRIFFIN (~0.8)
/** Eagle wing raised in a V and swept back, built for the left side (+X) at the shoulder pivot.
 *  The wing plane contains the front-back axis, so it reads from the front, from behind and from above. */
function eagleWing(part, mirror) {
  const th = 0.86; // how far the wing is raised above horizontal
  const X = V(Math.cos(th), Math.sin(th), -0.1).normalize();      // span
  const Z = V(0, -0.2, 1).normalize();                              // chord (forward)
  Z.addScaledVector(X, -Z.dot(X)).normalize();
  const N = V(0, 0, 0).crossVectors(X, Z).normalize();             // underside
  const P = (x, y, n = 0) => X.clone().multiplyScalar(x).addScaledVector(Z, y).addScaledVector(N, n);
  const L = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const sh = [0, 0], el = [0.08, 0.03], wr = [0.165, 0.012], hd = [0.205, 0.0];
  const geos = { body: [], trim: [] };
  geos.body.push(tube([P(...sh), P(...el), P(...wr), P(...hd)], { seg: 8, rad: 6, r: taper(0.031, 0.014) }));
  // [root, angle (deg; 0 = straight out along the span, -90 = straight back), length, width]
  const F = [
    [hd, -6, 0.15, 0.025], [L(wr, hd, 0.65), -20, 0.168, 0.027], [L(wr, hd, 0.25), -34, 0.168, 0.028], [wr, -48, 0.158, 0.029],
    [L(el, wr, 0.72), -62, 0.146, 0.03], [L(el, wr, 0.42), -75, 0.136, 0.031], [L(el, wr, 0.12), -86, 0.126, 0.031],
    [L(sh, el, 0.7), -96, 0.11, 0.03], [L(sh, el, 0.3), -106, 0.09, 0.028],
  ];
  const feather = (root, ang, len, w, n, cup, role) => {
    const a = (ang * PI) / 180, d = [Math.cos(a), Math.sin(a)];
    const p0 = P(root[0], root[1], n), p2 = P(root[0] + d[0] * len, root[1] + d[1] * len, n + cup);
    const p1 = P(root[0] + d[0] * len * 0.55, root[1] + d[1] * len * 0.55, n + cup * 0.25);
    geos[role].push(tube([p0, p1, p2], {
      seg: 6, rad: 4, r: keys([[0, w * 0.45], [0.3, w], [0.78, w * 0.82], [1, w * 0.12]]), sy: 0.16, up: N.toArray(),
    }));
  };
  F.forEach(([rt, ang, len, w], i) => feather(rt, ang, len, w, -0.003 * i, 0.016, i < 3 ? 'trim' : 'body'));
  // continuous wing surface under the feathers so the wing reads as one shape
  const fAt = (f) => {
    const i = Math.min(F.length - 2, Math.floor(f)), k = f - i, A = F[i], B = F[i + 1];
    return { rt: L(A[0], B[0], k), ang: A[1] + (B[1] - A[1]) * k, len: A[2] + (B[2] - A[2]) * k };
  };
  geos.body.push(shell(patch((u, v, t) => {
    const { rt, ang, len } = fAt(u * (F.length - 1));
    const a = (ang * PI) / 180, l = len * 0.72 * v;
    t.copy(P(rt[0] + Math.cos(a) * l, rt[1] + Math.sin(a) * l, 0.007 + 0.012 * v * v));
  }, 16, 3), 0.004));
  // coverts: a shorter, broader layer over the roots, on the upper surface
  const C = [[L(wr, hd, 0.5), -24, 0.08, 0.034], [wr, -46, 0.085, 0.036], [L(el, wr, 0.6), -66, 0.08, 0.037], [L(el, wr, 0.2), -84, 0.074, 0.036], [L(sh, el, 0.55), -100, 0.064, 0.033]];
  C.forEach(([rt, ang, len, w]) => feather(rt, ang, len, w, -0.034, 0.006, 'body'));
  for (const [role, list] of Object.entries(geos)) part.add(role, mirror ? list.map(mirrorX) : list);
}

function griffin() {
  const root = new Part('figure');
  // lion haunches and hind paws
  for (const sx of [-1, 1]) {
    root.add('body', ell(0.07, 0.092, 0.122, [sx * 0.088, 0.2, -0.075], [-0.55, sx * 0.15, 0], 12, 9));
    root.add('body', ell(0.037, 0.024, 0.058, [sx * 0.1, TOP + 0.021, 0.04], [0, sx * -0.12, 0], 10, 7));
    for (let c = -1; c <= 1; c++) root.add('trim', claw([sx * 0.1 + c * 0.016, TOP + 0.018, 0.088], [c * 0.2, 0, 1], 0.02, 0.0055));
  }
  // rearing body + thick neck
  const body = curve3([[0, 0.2, -0.14], [0, 0.27, -0.075], [0, 0.37, -0.01], [0, 0.46, 0.04]]);
  root.add('body', tube(body, { seg: 12, rad: 12, r: keys([[0, 0.076], [0.35, 0.1], [0.75, 0.095], [1, 0.085]]), capStart: true }));
  const neck = curve3([[0, 0.44, 0.03], [0, 0.52, 0.066], [0, 0.59, 0.082], [0, 0.65, 0.098]]);
  const neckR = taper(0.082, 0.05);
  root.add('body', tube(neck, { seg: 9, rad: 11, r: neckR }));
  // layered breast feathers on the front of chest and neck
  for (let row = 0; row < 5; row++) {
    const t = 0.05 + row * 0.19;
    const { P: c, T } = frameAt(neck, t);
    const r = neckR(t);
    const cols = row % 2 ? 4 : 5;
    for (let k = 0; k < cols; k++) {
      const th = ((k - (cols - 1) / 2) / 2.2) * 1.0;
      const out = V(Math.sin(th), 0, Math.cos(th));
      const base = c.clone().addScaledVector(out, r * 0.92);
      const tip = base.clone().addScaledVector(T, -0.05).addScaledVector(out, 0.012);
      root.add('body', tube([base, tip], { seg: 3, rad: 4, r: keys([[0, 0.012], [0.5, 0.017], [1, 0.002]]), sy: 0.3, up: out.toArray() }));
    }
  }
  // raised eagle forelegs with golden talons
  for (const sx of [-1, 1]) {
    const lift = sx > 0 ? 0.045 : 0;
    const a = [sx * 0.05, 0.43, 0.08], b = [sx * 0.07, 0.42 + lift * 0.5, 0.15], c = [sx * 0.064, 0.405 + lift, 0.2];
    root.add('body', tube([a, b, c], { seg: 7, rad: 7, r: taper(0.033, 0.017) }));
    root.add('body', sphere(0.019, c, 8, 6));
    for (let k = -1; k <= 1; k++) root.add('trim', claw([c[0] + k * 0.012, c[1], c[2] + 0.01], [k * 0.35, 0.15, 1], 0.034, 0.0065));
    root.add('trim', claw([c[0], c[1], c[2] - 0.012], [0, 0.4, -1], 0.022, 0.0055));
  }
  // head: skull, heavy brow, golden hooked beak, ear tufts, eyes
  const head = root.partAt('head', [0, 0.668, 0.102]);
  head.add('body', ell(0.05, 0.052, 0.062, [0, 0.008, 0], [0, 0, 0], 12, 9));
  head.add('body', ell(0.054, 0.016, 0.034, [0, 0.032, 0.026], [0.35, 0, 0], 10, 6));
  head.add('trim', tube([[0, 0.004, 0.042], [0, 0.002, 0.08], [0, -0.017, 0.11], [0, -0.046, 0.12]], {
    seg: 9, rad: 8, r: keys([[0, 0.028], [0.5, 0.017], [1, 0.0015]]), sx: 0.72, up: [1, 0, 0],
  }));
  head.add('trim', tube([[0, -0.021, 0.036], [0, -0.029, 0.072], [0, -0.033, 0.09]], { seg: 5, rad: 6, r: taper(0.016, 0.003), sx: 0.7, up: [1, 0, 0] }));
  for (const sx of [-1, 1]) {
    head.add('shade', sphere(0.0088, [sx * 0.037, 0.018, 0.035], 8, 6));
    head.add('body', tube([[sx * 0.026, 0.034, -0.016], [sx * 0.044, 0.06, -0.056], [sx * 0.054, 0.074, -0.1]], {
      seg: 6, rad: 5, r: taper(0.018, 0.0015), sy: 0.4, up: [sx, 0, 0],
    }));
  }
  // lion tail curling up behind, with a golden tuft
  const tail = root.partAt('tail', [0, 0.19, -0.19]);
  tail.addW('body', tube([[0, 0.19, -0.19], [0.05, 0.142, -0.25], [0.13, 0.136, -0.27], [0.2, 0.17, -0.23], [0.228, 0.25, -0.2], [0.21, 0.315, -0.175]], {
    seg: 18, rad: 6, r: taper(0.019, 0.012),
  }));
  tail.addW('trim', ell(0.026, 0.044, 0.026, [0.205, 0.34, -0.17], [0.2, 0, 0.3], 10, 8));
  // displayed wings
  const wL = root.partAt('wingL', [0.062, 0.478, -0.035]);
  eagleWing(wL, false);
  const wR = root.partAt('wingR', [-0.062, 0.478, -0.035]);
  eagleWing(wR, true);
  return { root, parts: { wings: ['wingL', 'wingR'], head: 'head', tail: 'tail' } };
}

// ------------------------------------------------------------------ DRAGON (~0.95)
function batWing(part, mirror) {
  // Spread bat wing for the left side (+X) in the shoulder pivot's frame.
  const S = V(0, 0, 0), E = V(0.092, 0.1, -0.072), W = V(0.172, 0.262, -0.048);
  const tips = [V(0.218, 0.5, -0.09), V(0.335, 0.41, -0.122), V(0.385, 0.232, -0.142), V(0.33, 0.066, -0.152)];
  const H = V(0.0, -0.205, -0.14);
  const geos = { body: [], trim: [], membrane: [] };
  geos.body.push(tube([S, E, W], { seg: 8, rad: 6, r: taper(0.026, 0.014) }));
  geos.body.push(ellipsoid(0.018, 0.018, 0.018, 8, 6).translate(W.x, W.y, W.z));
  geos.trim.push(claw(W.toArray(), [0.05, 0.6, 0.6], 0.038, 0.0075));
  const bowC = (a, b, amt) => {
    const m = a.clone().lerp(b, 0.5), d = b.clone().sub(a);
    return new THREE.QuadraticBezierCurve3(a.clone(), m.add(V(-d.y, d.x, 0).normalize().multiplyScalar(amt)), b.clone());
  };
  const fingers = tips.map((t, i) => bowC(W, t, 0.02 - i * 0.004));
  fingers.forEach((c) => geos.trim.push(tube(c, { seg: 7, rad: 4, r: taper(0.0095, 0.0025) })));
  tips.forEach((t) => geos.trim.push(sphere(0.004, t.toArray(), 6, 4)));
  const lower = new THREE.QuadraticBezierCurve3(E.clone(), E.clone().lerp(H, 0.5).add(V(0.05, 0, -0.01)), H.clone());
  const inner = new THREE.LineCurve3(S.clone(), H.clone().add(V(-0.005, 0.03, 0.02)));
  const edges = [[fingers[0], fingers[1]], [fingers[1], fingers[2]], [fingers[2], fingers[3]], [fingers[3], lower], [lower, inner]];
  const tA = V(0, 0, 0), tB = V(0, 0, 0);
  for (const [ca, cb] of edges) {
    const a1 = ca.getPoint(1), b1 = cb.getPoint(1), a0 = ca.getPoint(0);
    const nrm = V(0, 0, 0).crossVectors(a1.clone().sub(a0), b1.clone().sub(a0)).normalize();
    if (nrm.z > 0) nrm.negate();
    geos.membrane.push(shell(patch((u, v, t) => {
      const sag = 1 - 0.3 * Math.sin(PI * v);
      ca.getPoint(u * sag, tA); cb.getPoint(u * sag, tB);
      t.copy(tA).lerp(tB, v);
      t.addScaledVector(nrm, 0.024 * Math.sin(PI * v) * Math.sin(PI * Math.min(1, u * 1.1)));
    }, 5, 4), 0.0045));
  }
  for (const [role, list] of Object.entries(geos)) part.add(role, mirror ? list.map(mirrorX) : list);
}

function dragon() {
  const root = new Part('figure');
  // crouched, coiled body: chest -> belly -> hips -> tail wrapping round the plinth
  const coil = curve3([
    [0, 0.365, 0.085], [0, 0.3, 0.02], [0, 0.245, -0.055], [0, 0.2, -0.125], [0.08, 0.165, -0.2],
    [0.19, 0.152, -0.205], [0.265, 0.147, -0.095], [0.268, 0.143, 0.045], [0.21, 0.141, 0.16], [0.1, 0.14, 0.235], [-0.03, 0.141, 0.255],
  ]);
  const coilR = keys([[0, 0.09], [0.08, 0.104], [0.18, 0.094], [0.3, 0.056], [0.5, 0.036], [0.8, 0.022], [1, 0.007]]);
  root.add('body', tube(coil, { seg: 34, rad: 10, r: coilR }));
  root.add('body', ell(0.088, 0.1, 0.098, [0, 0.37, 0.075], [-0.35, 0, 0], 12, 9));
  // ridged belly plates down the chest
  for (let i = 0; i < 4; i++) {
    root.add('body', ell(0.06 - i * 0.004, 0.016, 0.03, [0, 0.4 - i * 0.045, 0.158 - i * 0.03], [0.9 - i * 0.12, 0, 0], 9, 5));
  }
  // dorsal spines along back and tail
  for (let i = 0; i < 12; i++) {
    const t = 0.08 + i * 0.077;
    const { P, U, T } = frameAt(coil, t);
    const r = coilR(t);
    const dir = U.clone().addScaledVector(T, -0.7).normalize();
    root.add('trim', spike(P.clone().addScaledVector(U, r * 0.8).toArray(), dir.toArray(), 0.02 + r * 0.45, 0.006 + r * 0.12, 5));
  }
  // tail spade
  {
    const { P, T } = frameAt(coil, 1);
    const sh = new THREE.Shape();
    sh.moveTo(0, -0.008); sh.quadraticCurveTo(0.032, 0.0, 0.024, 0.032); sh.quadraticCurveTo(0.008, 0.032, 0, 0.058);
    sh.quadraticCurveTo(-0.008, 0.032, -0.024, 0.032); sh.quadraticCurveTo(-0.032, 0.0, 0, -0.008);
    const g = extrude(sh, 0.007, { bevel: 0.0025, bevelSeg: 1, curveSeg: 5 });
    g.rotateX(-PI / 2);
    g.rotateY(Math.atan2(T.x, T.z) + PI);
    root.add('trim', g.translate(P.x, P.y, P.z));
  }
  // hind legs: big haunch, shin, foot with claws
  for (const sx of [-1, 1]) {
    root.add('body', ell(0.078, 0.095, 0.115, [sx * 0.1, 0.215, -0.08], [-0.45, sx * 0.25, 0], 11, 8));
    root.add('body', tube([[sx * 0.115, 0.19, -0.04], [sx * 0.126, 0.14, -0.012], [sx * 0.124, TOP + 0.022, 0.006]], { seg: 5, rad: 7, r: taper(0.036, 0.025) }));
    root.add('body', ell(0.035, 0.022, 0.06, [sx * 0.124, TOP + 0.018, 0.014], [0, sx * -0.15, 0], 9, 6));
    for (let c = -1; c <= 1; c++) root.add('trim', claw([sx * 0.124 + c * 0.018, TOP + 0.016, 0.064], [c * 0.25, 0, 1], 0.024, 0.0065));
  }
  // forelegs: right one planted, left one raised with claws spread
  for (const sx of [-1, 1]) {
    const raised = sx > 0;
    const pts = raised
      ? [[0.05, 0.37, 0.1], [0.112, 0.315, 0.125], [0.108, 0.285, 0.19], [0.094, 0.292, 0.24]]
      : [[-0.05, 0.37, 0.1], [-0.112, 0.3, 0.1], [-0.118, 0.235, 0.12], [-0.1, 0.17, 0.16], [-0.096, TOP + 0.02, 0.19]];
    root.add('body', tube(pts, { seg: 10, rad: 7, r: keys([[0, 0.045], [0.3, 0.036], [0.55, 0.03], [0.8, 0.023], [1, 0.021]]) }));
    if (raised) {
      const c = pts[pts.length - 1];
      root.add('body', sphere(0.024, c, 8, 6));
      for (let k = -1; k <= 1; k++) root.add('trim', claw([c[0] + k * 0.014, c[1] - 0.004, c[2] + 0.014], [k * 0.4, -0.2, 1], 0.03, 0.0065));
    } else {
      root.add('body', ell(0.029, 0.018, 0.043, [sx * 0.096, TOP + 0.015, 0.21], [0, 0, 0], 8, 6));
      for (let c = -1; c <= 1; c++) root.add('trim', claw([sx * 0.096 + c * 0.014, TOP + 0.014, 0.243], [c * 0.25, 0, 1], 0.02, 0.0055));
    }
  }
  // neck (pivot at its base): S-curve that carries the head forward
  const neck = root.partAt('neck', [0, 0.39, 0.1]);
  const nc = curve3([[0, 0.37, 0.085], [0, 0.46, 0.138], [0, 0.55, 0.158], [0, 0.628, 0.155], [0, 0.68, 0.172]]);
  const neckR = keys([[0, 0.076], [0.35, 0.056], [1, 0.04]]);
  neck.addW('body', tube(nc, { seg: 14, rad: 10, r: neckR }));
  for (let i = 0; i < 5; i++) {
    const t = 0.1 + i * 0.18;
    const { P, U, T } = frameAt(nc, t);
    const dir = U.clone().addScaledVector(T, -0.8).normalize();
    neck.addW('trim', spike(P.clone().addScaledVector(U, neckR(t) * 0.85).toArray(), dir.toArray(), 0.032 - i * 0.003, 0.0095, 5));
  }
  // head: long wedge snout, heavy brows, open jaw with fangs, swept horns and cheek frills
  const head = neck.partAt('head', [0, 0.69, 0.166], [0.1, 0, 0]);
  head.scale = 1.22;
  head.add('body', ell(0.04, 0.036, 0.056, [0, 0.01, -0.01], [0, 0, 0], 12, 9));
  head.add('body', ell(0.011, 0.012, 0.042, [0, 0.04, -0.012], [0.1, 0, 0], 8, 5));
  head.add('body', tube([[0, 0.014, 0.02], [0, 0.006, 0.08], [0, -0.004, 0.14]], { seg: 7, rad: 10, r: taper(0.033, 0.016), sx: 1.05, sy: 0.62, capEnd: true }));
  head.add('body', ell(0.018, 0.012, 0.016, [0, -0.004, 0.14], [0, 0, 0], 8, 6));
  head.add('body', tube([[0, -0.022, -0.008], [0, -0.05, 0.05], [0, -0.074, 0.103]], { seg: 6, rad: 8, r: taper(0.025, 0.011), sx: 1.0, sy: 0.55, capEnd: true }));
  head.add('shade', tube([[0, -0.016, 0.0], [0, -0.03, 0.055], [0, -0.044, 0.108]], { seg: 5, rad: 6, r: taper(0.022, 0.01), sx: 1.0, sy: 0.7 }));
  for (const sx of [-1, 1]) {
    head.add('trim', tube([[sx * 0.024, 0.032, -0.026], [sx * 0.048, 0.064, -0.076], [sx * 0.056, 0.104, -0.132], [sx * 0.046, 0.138, -0.174]], { seg: 10, rad: 6, r: taper(0.0165, 0.0012) }));
    head.add('trim', tube([[sx * 0.036, -0.004, -0.028], [sx * 0.064, 0.0, -0.062], [sx * 0.08, 0.014, -0.09]], { seg: 5, rad: 5, r: taper(0.0095, 0.001) }));
    head.add('trim', tube([[sx * 0.03, -0.026, -0.018], [sx * 0.054, -0.034, -0.048], [sx * 0.066, -0.03, -0.072]], { seg: 4, rad: 5, r: taper(0.008, 0.001) }));
    head.add('body', ell(0.018, 0.011, 0.034, [sx * 0.027, 0.031, 0.03], [0.35, sx * 0.28, sx * -0.3], 8, 6));
    head.add('shade', sphere(0.0042, [sx * 0.01, 0.006, 0.148], 6, 4));
    head.add('trim', spike([sx * 0.014, -0.012, 0.112], [0, -1, 0.1], 0.016, 0.0042, 4));
    head.add('trim', spike([sx * 0.017, -0.012, 0.082], [0, -1, 0.1], 0.011, 0.0035, 4));
    head.add('trim', spike([sx * 0.013, -0.062, 0.088], [0, 1, 0.3], 0.012, 0.0035, 4));
  }
  head.add('trim', spike([0, 0.048, -0.034], [0, 0.55, -1], 0.035, 0.009, 5));
  const eyes = head.part('eyes', [0, 0.02, 0.03]);
  for (const sx of [-1, 1]) eyes.add('glow', ell(0.0078, 0.0056, 0.0062, [sx * 0.033, 0, 0], [0.2, sx * 0.5, 0], 8, 6));
  // wings rise from the shoulder blades
  const wL = root.partAt('wingL', [0.055, 0.43, -0.01]);
  batWing(wL, false);
  const wR = root.partAt('wingR', [-0.055, 0.43, -0.01]);
  batWing(wR, true);
  return { root, parts: { wings: ['wingL', 'wingR'], neck: 'neck', head: 'head', eyes: 'eyes' } };
}

export const BUILDERS = { monarch, dragon, wizard, archer, griffin, golem, soldier };
