// Simple stand-in pieces with the same API as pieces.js (used only if pieces.js is missing or fails).
import * as THREE from 'three';

const geo = {};
const mats = {};

function material(side, kind) {
  const key = side + kind;
  if (mats[key]) return mats[key];
  let m;
  if (kind === 'body') {
    m = side === 'dawn'
      ? new THREE.MeshPhysicalMaterial({ color: 0xeee5d3, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2 })
      : new THREE.MeshPhysicalMaterial({ color: 0x161a19, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  } else {
    m = side === 'dawn'
      ? new THREE.MeshStandardMaterial({ color: 0xd8ab4c, metalness: 1, roughness: 0.3 })
      : new THREE.MeshStandardMaterial({ color: 0x2f8f78, metalness: 0.4, roughness: 0.35, emissive: 0x2fd0a6, emissiveIntensity: 0.55 });
  }
  return (mats[key] = m);
}

function lathe(name, pts) {
  if (!geo[name]) geo[name] = new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 28);
  return geo[name];
}

function g(name, make) { return geo[name] || (geo[name] = make()); }

export function createPiece(type, side) {
  const group = new THREE.Group();
  const body = material(side, 'body');
  const trim = material(side, 'trim');
  const parts = {};
  const add = (geometry, mat, x = 0, y = 0, z = 0, name) => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true; mesh.receiveShadow = true;
    group.add(mesh);
    if (name) parts[name] = mesh;
    return mesh;
  };
  // common base
  add(lathe('base', [[0, 0], [0.36, 0], [0.38, 0.03], [0.36, 0.07], [0.3, 0.09], [0, 0.09]]), body);
  add(g('ring', () => new THREE.TorusGeometry(0.31, 0.018, 8, 32).rotateX(Math.PI / 2)), trim, 0, 0.09, 0);
  const heights = { soldier: 0.62, archer: 0.72, golem: 0.78, griffin: 0.8, wizard: 0.9, dragon: 0.95, monarch: 1.05 };
  const h = heights[type] || 0.7;
  switch (type) {
    case 'soldier':
      add(lathe('soldier', [[0, 0.09], [0.2, 0.09], [0.13, 0.3], [0.12, 0.42], [0, 0.46]]), body);
      add(g('sphere14', () => new THREE.SphereGeometry(0.12, 20, 14)), body, 0, 0.5, 0, 'head');
      add(g('shield', () => new THREE.CylinderGeometry(0.13, 0.13, 0.03, 20).rotateX(Math.PI / 2)), trim, 0, 0.3, 0.15);
      break;
    case 'archer':
      add(lathe('archer', [[0, 0.09], [0.21, 0.09], [0.14, 0.34], [0.13, 0.5], [0, 0.54]]), body);
      add(g('sphere13', () => new THREE.SphereGeometry(0.11, 20, 14)), body, 0, 0.6, 0, 'head');
      parts.bow = add(g('bow', () => new THREE.TorusGeometry(0.22, 0.02, 6, 24, Math.PI).rotateZ(-Math.PI / 2)), trim, 0.18, 0.42, 0.05);
      break;
    case 'golem':
      add(g('golemBody', () => new THREE.BoxGeometry(0.46, 0.44, 0.36)), body, 0, 0.33, 0);
      add(g('golemHead', () => new THREE.BoxGeometry(0.3, 0.22, 0.28)), body, 0, 0.66, 0, 'head');
      add(g('golemEye', () => new THREE.BoxGeometry(0.2, 0.035, 0.02)), trim, 0, 0.68, 0.145, 'eyes');
      break;
    case 'griffin': {
      add(lathe('griffin', [[0, 0.09], [0.22, 0.09], [0.15, 0.32], [0.14, 0.5], [0, 0.55]]), body);
      const head = add(g('griffHead', () => new THREE.ConeGeometry(0.1, 0.3, 16).rotateX(Math.PI / 2)), trim, 0, 0.66, 0.08, 'head');
      head.rotation.x = -0.3;
      const wg = g('griffWing', () => new THREE.BoxGeometry(0.34, 0.03, 0.2).translate(0.17, 0, 0));
      const wl = add(wg, body, 0.1, 0.5, -0.05); wl.rotation.z = 0.5;
      const wr = add(wg, body, -0.1, 0.5, -0.05); wr.rotation.z = Math.PI - 0.5;
      parts.wings = [wl, wr];
      break;
    }
    case 'wizard':
      add(lathe('wizard', [[0, 0.09], [0.22, 0.09], [0.12, 0.5], [0.1, 0.6], [0, 0.62]]), body);
      add(g('hat', () => new THREE.ConeGeometry(0.15, 0.32, 20)), trim, 0, 0.76, 0, 'head');
      parts.staff = add(g('staff', () => new THREE.CylinderGeometry(0.015, 0.015, 0.7, 8)), trim, 0.2, 0.44, 0.05);
      parts.orb = add(g('orb', () => new THREE.SphereGeometry(0.055, 16, 12)), trim, 0.2, 0.82, 0.05);
      break;
    case 'dragon': {
      add(lathe('dragon', [[0, 0.09], [0.24, 0.09], [0.18, 0.3], [0.13, 0.55], [0, 0.6]]), body);
      const neck = add(g('neck', () => new THREE.CylinderGeometry(0.06, 0.09, 0.3, 12)), body, 0, 0.7, 0.05);
      neck.rotation.x = 0.4;
      add(g('dHead', () => new THREE.ConeGeometry(0.09, 0.28, 12).rotateX(Math.PI / 2)), body, 0, 0.86, 0.16, 'head');
      const wg = g('dWing', () => new THREE.ConeGeometry(0.2, 0.46, 3).rotateZ(-Math.PI / 2).translate(0.23, 0, 0).scale(1, 1, 0.25));
      const wl = add(wg, trim, 0.1, 0.58, -0.06); wl.rotation.z = 0.45;
      const wr = add(wg, trim, -0.1, 0.58, -0.06); wr.rotation.z = Math.PI - 0.45;
      parts.wings = [wl, wr];
      break;
    }
    case 'monarch':
    default:
      add(lathe('monarch', [[0, 0.09], [0.24, 0.09], [0.15, 0.4], [0.13, 0.72], [0.2, 0.8], [0, 0.82]]), body);
      add(g('crown', () => new THREE.CylinderGeometry(0.15, 0.12, 0.14, 8, 1, true)), trim, 0, 0.88, 0, 'head');
      add(g('jewel', () => new THREE.OctahedronGeometry(0.06)), trim, 0, 1.0, 0);
  }
  group.userData = { type, side, height: h, parts };
  return group;
}

export function disposePiece(group) {
  // geometries and materials are shared; nothing to free per piece
  group.removeFromParent();
}
