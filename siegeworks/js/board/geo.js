// Shared geometry for the 3D board: where every wall, tower and engine sits.
import * as THREE from 'three';

export const DEG = Math.PI / 180;
export const R = 30; // tower radius
export const APO = R * Math.cos(30 * DEG); // distance from centre to wall face
export const WALL_H = 7.2;
export const sectorAng = (i) => (-90 + 60 * i) * DEG;
export const towerAng = (t) => (-60 + 60 * t) * DEG;
export const polar = (r, a, y = 0) => new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a));
export const towerPos = (t, r = R) => polar(r, towerAng(t));
export const normalOf = (s) => new THREE.Vector3(Math.cos(sectorAng(s)), 0, Math.sin(sectorAng(s)));

// point along the wall of sector s: u in 0..1 from the anticlockwise tower, d = distance from centre along the normal
export function wallPoint(s, u, d = APO, y = 0) {
  const a = towerPos((s + 5) % 6), b = towerPos(s);
  const p = a.clone().lerp(b, u);
  const n = normalOf(s);
  const cur = p.dot(n);
  p.addScaledVector(n, d - cur);
  p.y = y;
  return p;
}

// signed distance along the nearest sector normal (hexagonal "radius")
export function hexD(x, z) {
  const a = Math.atan2(z, x) / DEG;
  const i = (((Math.round((a + 90) / 60) % 6) + 6) % 6);
  const t = sectorAng(i);
  return { d: x * Math.cos(t) + z * Math.sin(t), s: i };
}

export function sectorOfAngle(x, z) {
  return hexD(x, z).s;
}

export const MAP_LOOK = {
  greenmoor: { ground: 2.4, grass: [0.27, 0.42, 0.15], grass2: [0.4, 0.5, 0.18], dirt: [0.42, 0.33, 0.22], rock: [0.45, 0.44, 0.41], stone: [176, 164, 142], fogDay: 0x9fb4c4, hills: 2.2 },
  riverbend: { ground: 2.0, grass: [0.26, 0.41, 0.17], grass2: [0.38, 0.47, 0.2], dirt: [0.43, 0.34, 0.24], rock: [0.46, 0.45, 0.42], stone: [182, 170, 150], fogDay: 0xa3b6c2, hills: 1.6 },
  crag: { ground: 7.5, grass: [0.33, 0.39, 0.22], grass2: [0.42, 0.44, 0.27], dirt: [0.4, 0.34, 0.27], rock: [0.44, 0.43, 0.42], stone: [158, 152, 140], fogDay: 0xa9b2b9, hills: 3.0 },
  fenwatch: { ground: 1.3, grass: [0.3, 0.37, 0.17], grass2: [0.4, 0.41, 0.2], dirt: [0.33, 0.29, 0.2], rock: [0.4, 0.4, 0.37], stone: [160, 158, 146], fogDay: 0x98a5a3, hills: 0.7 },
};
