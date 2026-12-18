// Little soldiers: the garrison on the walls, the host in its camp, and the
// squads that run, climb, fall and sally during the reveal.
import * as THREE from 'three';
import { APO, WALL_H, sectorAng, polar, wallPoint, normalOf } from './geo.js';

const COL = { att: new THREE.Color(0x9a3d1f), def: new THREE.Color(0x2c4a86), militia: new THREE.Color(0x6b5a3e), archer: new THREE.Color(0x3f6a4a) };
const rnd = (a, b) => a + Math.random() * (b - a);

export class Troops {
  constructor(scene, world) {
    this.world = world;
    this.max = 1400;
    const body = new THREE.CylinderGeometry(0.3, 0.4, 1.25, 7);
    body.translate(0, 0.62, 0);
    const head = new THREE.SphereGeometry(0.24, 8, 6);
    head.translate(0, 1.5, 0);
    this.bodies = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.85 }), this.max);
    this.heads = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ color: 0x8e9196, roughness: 0.4, metalness: 0.6 }), this.max);
    for (const m of [this.bodies, this.heads]) {
      m.castShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      scene.add(m);
    }
    this.bodies.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3);
    this.static = [];
    this.squads = [];
    this.ladders = [];
    this.scene = scene;
    this.clock = 0;
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.s = new THREE.Vector3(1, 1, 1);
  }

  // rebuild the standing figures from the public view
  sync(v) {
    const w = this.world;
    const G = w.G;
    const out = [];
    v.sectors.forEach((s, i) => {
      if (s.captured) {
        const n = Math.min(14, 2 + Math.round(s.lodgement / 5));
        for (let k = 0; k < n; k++) out.push({ p: wallPoint(i, 0.1 + (k / Math.max(1, n - 1)) * 0.8, APO - 0.6, G + WALL_H), side: 'att', bob: Math.random() * 6, face: sectorAng(i) + Math.PI });
        return;
      }
      const n = [2, 5, 8, 11][v.bands[i]] || 3;
      for (let k = 0; k < n; k++) {
        const u = 0.08 + (k / Math.max(1, n - 1)) * 0.84;
        out.push({ p: wallPoint(i, u, APO - 0.55, G + WALL_H), side: k % 3 === 1 ? 'archer' : 'def', bob: Math.random() * 6, face: sectorAng(i) });
      }
    });
    // the host in its camp, by its engines and fires
    const men = v.armies ? v.armies.att.men : 80;
    const camp = Math.min(70, Math.round(men / 2.2));
    const lands = v.sectors.filter((s) => s.terrain !== 'cliff' && s.terrain !== 'river').map((s) => s.id);
    for (let k = 0; k < camp; k++) {
      const s = lands[k % Math.max(1, lands.length)] ?? 0;
      const a = sectorAng(s) + rnd(-0.4, 0.4);
      const r = rnd(58, 74);
      const p = polar(r, a);
      p.y = w.ground(p.x, p.z);
      if (p.y < -0.3) continue;
      out.push({ p, side: 'att', bob: Math.random() * 6, face: a + Math.PI, idle: true });
    }
    this.static = out;
  }

  // ---------------------------------------------------------------- animated squads
  // path: array of {p: Vector3, speed} ; end: 'stay' | 'die' | 'vanish'
  squad(list) {
    for (const f of list) this.squads.push({ i: 0, t: 0, alive: true, fall: 0, ...f, pos: f.path[0].p.clone() });
  }

  assault(sector, method, troops, ok, opts = {}) {
    const w = this.world;
    const G = w.G;
    const n = Math.max(8, Math.min(70, Math.round(troops / 1.6)));
    const list = [];
    const ladders = [];
    if (method === 'ladders') {
      const count = Math.min(7, Math.max(3, Math.round(n / 8)));
      for (let k = 0; k < count; k++) {
        const u = 0.15 + (k / Math.max(1, count - 1)) * 0.7;
        ladders.push(this.addLadder(sector, u));
      }
    }
    for (let k = 0; k < n; k++) {
      const u = 0.12 + Math.random() * 0.76;
      const start = wallPoint(sector, u, rnd(58, 66));
      start.y = w.ground(start.x, start.z);
      const delay = Math.random() * 1.2;
      const die = !ok ? Math.random() < 0.45 : Math.random() < 0.2;
      let path;
      if (method === 'ladders' && ladders.length) {
        const L = ladders[k % ladders.length];
        const foot = L.foot.clone();
        foot.x += rnd(-0.6, 0.6);
        foot.z += rnd(-0.6, 0.6);
        const top = L.top.clone();
        path = [{ p: start }, { p: foot, speed: rnd(7, 9) }, { p: top, speed: 2.4, climb: true }];
        if (ok) path.push({ p: wallPoint(sector, u, APO - 0.6, G + WALL_H), speed: 3 });
      } else if (method === 'tower') {
        const t = opts.towerPos || wallPoint(sector, 0.3, 36);
        path = [{ p: start }, { p: new THREE.Vector3(t.x, w.ground(t.x, t.z), t.z), speed: 8 }, { p: new THREE.Vector3(t.x, G + WALL_H + 1, t.z), speed: 6, climb: true }, { p: wallPoint(sector, rnd(0.2, 0.45), APO - 0.6, G + WALL_H), speed: 4 }];
      } else if (method === 'breach' || method === 'gate') {
        const gap = wallPoint(sector, 0.5 + rnd(-0.1, 0.1), APO + 1.5);
        gap.y = G + (method === 'breach' ? 2 : 0.3);
        const inner = wallPoint(sector, 0.5 + rnd(-0.15, 0.15), APO - rnd(4, 9));
        inner.y = G;
        path = [{ p: start }, { p: gap, speed: rnd(7, 9) }, { p: inner, speed: 5 }];
      } else if (method === 'tunnel') {
        const emerge = wallPoint(sector, 0.5 + rnd(-0.2, 0.2), APO - rnd(6, 12));
        emerge.y = G - 2;
        const up = emerge.clone();
        up.y = G;
        path = [{ p: emerge }, { p: up, speed: 2, climb: true }, { p: wallPoint(sector, rnd(0.2, 0.8), APO - 2, G), speed: 5 }];
      } else {
        const gap = wallPoint(sector, 0.78, APO + 1);
        gap.y = G;
        path = [{ p: start }, { p: gap, speed: 8 }, { p: wallPoint(sector, 0.7, APO - 6, G), speed: 5 }];
      }
      // failures turn back
      if (!ok && !die) path.push({ p: path[Math.max(0, path.length - 2)].p.clone(), speed: 6 }, { p: start, speed: 6 });
      const dieAt = die ? Math.max(1, Math.min(path.length - 1, Math.floor(rnd(1, path.length)))) : -1;
      list.push({ side: 'att', path, delay, dieAt, end: ok && !die ? 'vanish' : 'vanish', life: 11 });
    }
    this.squad(list);
    for (const L of ladders) {
      L.removeAt = this.clock + 8.5;
      L.ok = ok;
    }
    return ladders;
  }

  sally(fromSector, toPos, n, ok) {
    const w = this.world;
    const G = w.G;
    const list = [];
    const gate = wallPoint(fromSector, 0.5, APO + 3);
    gate.y = w.ground(gate.x, gate.z);
    const inside = wallPoint(fromSector, 0.5, APO - 5, G);
    for (let k = 0; k < Math.min(30, Math.max(6, n)); k++) {
      const tgt = toPos.clone().add(new THREE.Vector3(rnd(-3, 3), 0, rnd(-3, 3)));
      tgt.y = w.ground(tgt.x, tgt.z);
      const die = ok ? Math.random() < 0.15 : Math.random() < 0.5;
      list.push({ side: 'def', path: [{ p: inside }, { p: gate, speed: 9 }, { p: tgt, speed: 10 }, { p: gate, speed: 9 }, { p: inside, speed: 8 }], delay: k * 0.06, dieAt: die ? 2 : -1, end: 'vanish', life: 14 });
    }
    this.squad(list);
  }

  rider(sector) {
    const w = this.world;
    const from = wallPoint(sector, 0.5, APO + 3);
    from.y = w.ground(from.x, from.z);
    const to = wallPoint(sector, 0.5, 130);
    to.y = w.ground(to.x, to.z);
    this.squad([{ side: 'def', path: [{ p: from }, { p: to, speed: 14 }], delay: 0, dieAt: -1, end: 'vanish', life: 12, scale: 1.4 }]);
  }

  // the relief army rides over the hill toward the siege camp
  relief() {
    const w = this.world;
    const a0 = Math.random() * Math.PI * 2;
    const list = [];
    for (let k = 0; k < 90; k++) {
      const a = a0 + rnd(-0.18, 0.18);
      const from = polar(rnd(150, 175), a);
      from.y = w.ground(from.x, from.z);
      const to = polar(rnd(70, 95), a + rnd(-0.25, 0.25));
      to.y = w.ground(to.x, to.z);
      list.push({ side: 'def', path: [{ p: from }, { p: to, speed: rnd(9, 13) }], delay: rnd(0, 2.5), dieAt: -1, end: 'stay', life: 30, scale: k % 3 ? 1.1 : 1.45 });
    }
    this.squad(list);
  }

  addLadder(sector, u) {
    const w = this.world;
    const G = w.G;
    const top = wallPoint(sector, u, APO + 0.2, G + WALL_H + 0.4);
    const foot = wallPoint(sector, u, APO + 4.2);
    foot.y = Math.max(w.ground(foot.x, foot.z), G - 2.4);
    const g = new THREE.Group();
    const len = top.distanceTo(foot);
    const mat = new THREE.MeshStandardMaterial({ color: 0x7a5a36, roughness: 1 });
    for (const x of [-0.45, 0.45]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.12, len, 0.12), mat);
      r.position.set(x, len / 2, 0);
      r.castShadow = true;
      g.add(r);
    }
    for (let y = 0.6; y < len; y += 0.7) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.08), mat);
      r.position.set(0, y, 0);
      g.add(r);
    }
    g.position.copy(foot);
    const dir = top.clone().sub(foot).normalize();
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    this.scene.add(g);
    const L = { g, top, foot, dir };
    this.ladders.push(L);
    return L;
  }

  removeLadders(list, ok) {
    for (const L of list) {
      if (!ok) L.fall = 0.001;
      else L.remove = true;
    }
  }

  update(dt, t) {
    this.clock += dt;
    // ladders pushed off
    for (const L of this.ladders) {
      if (L.removeAt && this.clock > L.removeAt && !L.fall && !L.remove) {
        if (L.ok) L.remove = true;
        else L.fall = 0.001;
      }
      if (L.fall) {
        L.fall += dt;
        L.g.rotateX(-dt * 0.9);
        if (L.fall > 2) L.remove = true;
      }
      if (L.remove && !L.gone) {
        this.scene.remove(L.g);
        L.gone = true;
      }
    }
    this.ladders = this.ladders.filter((L) => !L.gone);
    let k = 0;
    const B = this.bodies, H = this.heads;
    const put = (p, face, side, tilt = 0, sc = 1, sink = 0) => {
      if (k >= this.max) return;
      this.e.set(tilt, face, 0, 'YXZ');
      this.q.setFromEuler(this.e);
      this.s.setScalar(1.12 * sc);
      const pp = p.clone();
      pp.y -= sink;
      this.m4.compose(pp, this.q, this.s);
      B.setMatrixAt(k, this.m4);
      H.setMatrixAt(k, this.m4);
      B.instanceColor.setXYZ(k, COL[side].r, COL[side].g, COL[side].b);
      k++;
    };
    for (const f of this.static) {
      const bob = Math.sin(t * 2 + f.bob) * 0.04;
      const p = f.p.clone();
      p.y += bob;
      put(p, f.idle ? f.face + Math.sin(t * 0.3 + f.bob) * 0.8 : f.face + Math.sin(t * 0.7 + f.bob) * 0.25, f.side);
    }
    for (const f of this.squads) {
      f.t += dt;
      if (f.t < (f.delay || 0)) continue;
      if (f.t > (f.life || 12) + (f.delay || 0)) {
        f.done = true;
        continue;
      }
      if (f.dead) {
        f.fall += dt;
        put(f.pos, f.face || 0, f.side, Math.min(1.5, f.fall * 3), f.scale || 1, Math.max(0, f.fall - 2) * 0.6);
        if (f.fall > 4) f.done = true;
        continue;
      }
      const nxt = f.path[f.i + 1];
      if (!nxt) {
        if (f.end === 'vanish') f.done = true;
        else put(f.pos, f.face || 0, f.side, 0, f.scale || 1);
        continue;
      }
      const d = nxt.p.clone().sub(f.pos);
      const L = d.length();
      const step = (nxt.speed || 6) * dt;
      if (L <= step) {
        f.pos.copy(nxt.p);
        f.i++;
        if (f.i === f.dieAt) {
          f.dead = true;
          // fall off the ladder
          if (nxt.climb) f.pos.y = Math.max(this.world.G - 1, f.pos.y - 2);
        }
      } else {
        f.pos.addScaledVector(d, step / L);
        if (!nxt.climb) f.face = Math.atan2(d.x, d.z);
      }
      const run = nxt.climb ? 0 : Math.abs(Math.sin(f.t * 14)) * 0.12;
      const p = f.pos.clone();
      p.y += run;
      put(p, f.face || 0, f.side, nxt.climb ? -0.2 : 0.12, f.scale || 1);
    }
    this.squads = this.squads.filter((f) => !f.done);
    B.count = H.count = k;
    B.instanceMatrix.needsUpdate = true;
    H.instanceMatrix.needsUpdate = true;
    B.instanceColor.needsUpdate = true;
  }
}
