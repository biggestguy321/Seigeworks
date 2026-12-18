// Particles, projectiles, debris, arrows and weather for the 3D board.
import * as THREE from 'three';
import { softSprite, smokeSprite } from './textures.js';

const VERT = `
attribute float aSize; attribute vec4 aColor; varying vec4 vColor; uniform float uScale;
void main(){ vColor = aColor; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = aSize * uScale / max(0.5, -mv.z); gl_Position = projectionMatrix * mv; }`;
const FRAG = `
uniform sampler2D uMap; uniform float uLight; varying vec4 vColor;
void main(){ vec4 t = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(vColor.rgb * uLight, vColor.a * t.a); if (gl_FragColor.a < 0.003) discard; }`;

class Pool {
  constructor(scene, max, map, additive) {
    this.max = max;
    this.n = 0;
    this.pos = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.col = new Float32Array(max * 4);
    this.p = [];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.uniforms = { uMap: { value: map }, uScale: { value: 400 }, uLight: { value: 1 } };
    const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
    scene.add(this.points);
  }
  spawn(o) {
    if (this.p.length >= this.max) this.p.shift();
    this.p.push({ age: 0, ...o });
  }
  update(dt, wind) {
    const ps = this.p;
    let w = 0;
    for (let i = 0; i < ps.length; i++) {
      const q = ps[i];
      q.age += dt;
      if (q.age >= q.life) continue;
      q.vx += (wind.x * (q.windy || 0) - q.vx * (q.drag || 0)) * dt;
      q.vz += (wind.z * (q.windy || 0) - q.vz * (q.drag || 0)) * dt;
      q.vy += ((q.lift || 0) - (q.grav || 0) - q.vy * (q.drag || 0)) * dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.z += q.vz * dt;
      if (q.floor != null && q.y < q.floor) {
        q.y = q.floor;
        q.vy = 0;
        q.vx *= 0.6;
        q.vz *= 0.6;
      }
      ps[w++] = q;
    }
    ps.length = w;
    const n = Math.min(ps.length, this.max);
    for (let i = 0; i < n; i++) {
      const q = ps[i];
      const u = q.age / q.life;
      this.pos[i * 3] = q.x;
      this.pos[i * 3 + 1] = q.y;
      this.pos[i * 3 + 2] = q.z;
      this.size[i] = q.s0 + (q.s1 - q.s0) * u;
      const c = q.color(u);
      this.col[i * 4] = c[0];
      this.col[i * 4 + 1] = c[1];
      this.col[i * 4 + 2] = c[2];
      this.col[i * 4 + 3] = c[3];
    }
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    g.attributes.position.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
  }
}

const rnd = (a, b) => a + Math.random() * (b - a);
const flameColor = (u) => (u < 0.25 ? [1, 0.62 - u * 0.5, 0.22 - u * 0.5, 0.36] : [0.95 - u * 0.35, 0.42 - u * 0.35, 0.06, 0.36 * (1 - u)]);

export class FX {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.add = new Pool(scene, 5000, softSprite(), true);
    this.alpha = new Pool(scene, 3500, smokeSprite(), false);
    this.wind = new THREE.Vector3(0.6, 0, 0.3);
    this.emitters = new Map();
    this.projectiles = [];
    this.lights = [];
    for (let i = 0; i < 10; i++) {
      const l = new THREE.PointLight(0xff8a3a, 0, 26, 1.6);
      l.castShadow = false;
      scene.add(l);
      this.lights.push(l);
    }
    // debris
    this.debrisMax = 260;
    this.debris = [];
    this.debrisMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.35, 0), new THREE.MeshStandardMaterial({ color: 0xa39582, roughness: 1, flatShading: true }), this.debrisMax);
    this.debrisMesh.castShadow = true;
    this.debrisMesh.count = 0;
    this.debrisMesh.frustumCulled = false;
    scene.add(this.debrisMesh);
    // arrows
    this.arrowMax = 600;
    this.arrows = [];
    this.arrowMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.05, 1.1), new THREE.MeshBasicMaterial({ color: 0x2a2118 }), this.arrowMax);
    this.arrowMesh.count = 0;
    this.arrowMesh.frustumCulled = false;
    scene.add(this.arrowMesh);
    // rain
    const N = 4000;
    const rg = new THREE.BufferGeometry();
    this.rainPos = new Float32Array(N * 6);
    for (let i = 0; i < N; i++) this.resetDrop(i, true);
    rg.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xb8c6d2, transparent: true, opacity: 0.35 }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    scene.add(this.rain);
    this.rainCenter = new THREE.Vector3();
    this.flash = 0;
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.tmp = new THREE.Vector3();
  }

  resetDrop(i, initial) {
    const c = this.rainCenter || new THREE.Vector3();
    const x = c.x + rnd(-80, 80), z = c.z + rnd(-80, 80), y = initial ? rnd(0, 60) : rnd(45, 60);
    const a = this.rainPos;
    a[i * 6] = x;
    a[i * 6 + 1] = y;
    a[i * 6 + 2] = z;
    a[i * 6 + 3] = x - 0.25;
    a[i * 6 + 4] = y - 1.6;
    a[i * 6 + 5] = z - 0.1;
  }

  // ---------------------------------------------------------------- persistent fire emitters
  setFire(id, pos, intensity) {
    let e = this.emitters.get(id);
    if (!e) {
      e = { pos: pos.clone(), intensity, acc: 0, smokeAcc: 0 };
      this.emitters.set(id, e);
    }
    e.pos.copy(pos);
    e.intensity = intensity;
  }
  clearFire(id) {
    this.emitters.delete(id);
  }
  syncFires(list) {
    const keep = new Set(list.map((f) => f.id));
    for (const id of [...this.emitters.keys()]) if (!keep.has(id) && !id.startsWith('camp')) this.emitters.delete(id);
    for (const f of list) this.setFire(f.id, f.pos, f.intensity);
  }

  // ---------------------------------------------------------------- one-shots
  burst(pos, { n = 40, color = [0.62, 0.55, 0.45], size = [2, 7], speed = 6, life = [1.5, 3], up = 3 } = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = Math.random() * speed;
      this.alpha.spawn({
        x: pos.x, y: pos.y, z: pos.z,
        vx: Math.cos(a) * sp, vy: Math.random() * up + 0.5, vz: Math.sin(a) * sp,
        drag: 1.2, grav: 0.6, windy: 0.4,
        life: rnd(life[0], life[1]), s0: size[0], s1: size[1] * rnd(0.8, 1.4),
        color: (u) => [color[0], color[1], color[2], 0.55 * (1 - u) * Math.min(1, u * 8)],
      });
    }
  }

  sparks(pos, n = 30, hot = [1, 0.7, 0.3]) {
    for (let i = 0; i < n; i++) {
      this.add.spawn({
        x: pos.x, y: pos.y, z: pos.z,
        vx: rnd(-6, 6), vy: rnd(2, 9), vz: rnd(-6, 6), grav: 9, drag: 0.4,
        life: rnd(0.4, 1.1), s0: 1.2, s1: 0.2,
        color: (u) => [hot[0], hot[1] * (1 - u * 0.5), hot[2] * (1 - u), 1 - u],
      });
    }
  }

  flashLight(pos, color = 0xffa040, power = 60, dur = 0.5) {
    const l = this.lights.find((x) => !x.userData.busy) || this.lights[0];
    l.userData.busy = true;
    l.userData.until = performance.now() + dur * 1000;
    l.userData.peak = power;
    l.userData.start = performance.now();
    l.userData.dur = dur * 1000;
    l.color.setHex(color);
    l.position.copy(pos);
    l.intensity = power;
  }

  debrisBurst(pos, n = 24, power = 8, dir = null) {
    for (let i = 0; i < n; i++) {
      if (this.debris.length >= this.debrisMax) this.debris.shift();
      const v = new THREE.Vector3(rnd(-1, 1), rnd(0.6, 1.6), rnd(-1, 1)).normalize().multiplyScalar(rnd(power * 0.3, power));
      if (dir) v.addScaledVector(dir, power * 0.6);
      this.debris.push({ p: pos.clone(), v, r: new THREE.Euler(rnd(0, 3), rnd(0, 3), rnd(0, 3)), w: rnd(-8, 8), s: rnd(0.4, 1.3), age: 0, life: rnd(3, 5), floor: this.world.ground(pos.x, pos.z) + 0.2 });
    }
  }

  oil(pos, along) {
    for (let i = 0; i < 120; i++) {
      const p = pos.clone().addScaledVector(along, rnd(-5, 5));
      this.add.spawn({
        x: p.x, y: p.y + rnd(0, 1), z: p.z,
        vx: rnd(-0.4, 0.4), vy: rnd(-1, 0), vz: rnd(-0.4, 0.4), grav: 9, drag: 0.2,
        life: rnd(0.7, 1.4), s0: 1.6, s1: 0.8, delay: 0,
        color: (u) => [1, 0.75 - u * 0.4, 0.3 - u * 0.25, 0.9 * (1 - u)],
      });
    }
    this.burst(pos.clone().add(new THREE.Vector3(0, -5, 0)), { n: 40, color: [0.86, 0.86, 0.84], size: [2, 6], speed: 3, up: 4 });
  }

  miasma(pos, n = 60) {
    for (let i = 0; i < n; i++) {
      this.alpha.spawn({
        x: pos.x + rnd(-5, 5), y: pos.y + rnd(0, 2), z: pos.z + rnd(-5, 5),
        vx: rnd(-0.5, 0.5), vy: rnd(0.2, 0.8), vz: rnd(-0.5, 0.5), drag: 0.5, windy: 0.3,
        life: rnd(3, 5), s0: 3, s1: 9,
        color: (u) => [0.45, 0.58, 0.24, 0.35 * (1 - u) * Math.min(1, u * 5)],
      });
    }
  }

  // ---------------------------------------------------------------- projectiles
  launch({ from, to, kind = 'stone', dur = 1.6, height = 14, onHit }) {
    let mesh;
    if (kind === 'fire') mesh = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), new THREE.MeshStandardMaterial({ color: 0x40200a, emissive: 0xff7a1a, emissiveIntensity: 4 }));
    else if (kind === 'carcass') mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(0.7, 0), new THREE.MeshStandardMaterial({ color: 0x3d2a22, roughness: 1 }));
    else if (kind === 'scatter') {
      mesh = new THREE.Group();
      for (let i = 0; i < 6; i++) {
        const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.3, 0), new THREE.MeshStandardMaterial({ color: 0x8f8678 }));
        m.position.set(rnd(-0.8, 0.8), rnd(-0.8, 0.8), rnd(-0.8, 0.8));
        mesh.add(m);
      }
    } else mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(0.75, 0), new THREE.MeshStandardMaterial({ color: 0x9a9184, roughness: 1, flatShading: true }));
    mesh.castShadow = true;
    mesh.position.copy(from);
    this.scene.add(mesh);
    const p = { mesh, from: from.clone(), to: to.clone(), t: 0, dur, height, kind, onHit };
    this.projectiles.push(p);
    return p;
  }

  projPos(p, u, out) {
    out.copy(p.from).lerp(p.to, u);
    out.y += 4 * p.height * u * (1 - u);
    return out;
  }

  volley(from, to, n = 60, spread = 6, dur = 1.1) {
    for (let i = 0; i < n; i++) {
      if (this.arrows.length >= this.arrowMax) this.arrows.shift();
      const f = from.clone().add(new THREE.Vector3(rnd(-spread, spread), rnd(0, 1), rnd(-spread, spread)));
      const t = to.clone().add(new THREE.Vector3(rnd(-spread * 0.7, spread * 0.7), rnd(-1, 1.5), rnd(-spread * 0.7, spread * 0.7)));
      this.arrows.push({ f, t, u: -Math.random() * 0.5, dur: dur * rnd(0.85, 1.15), h: rnd(4, 8) });
    }
  }

  // ---------------------------------------------------------------- frame
  update(dt, t, weather, camTarget) {
    // persistent fires
    for (const [id, e] of this.emitters) {
      const I = Math.max(0.4, e.intensity);
      e.acc += dt * (10 + I * 10);
      while (e.acc > 1) {
        e.acc -= 1;
        const sz = 1.3 + I * 0.55;
        this.add.spawn({
          x: e.pos.x + rnd(-0.6, 0.6) * I * 0.6, y: e.pos.y + rnd(0, 0.4), z: e.pos.z + rnd(-0.6, 0.6) * I * 0.6,
          vx: rnd(-0.3, 0.3), vy: rnd(1.6, 3) + I * 0.4, vz: rnd(-0.3, 0.3), lift: 1.2, drag: 0.8, windy: 0.4,
          life: rnd(0.5, 0.9), s0: sz * 1.05, s1: sz * 0.25, color: flameColor,
        });
      }
      e.smokeAcc += dt * (2 + I * 2.2);
      while (e.smokeAcc > 1) {
        e.smokeAcc -= 1;
        const dark = id.startsWith('camp') ? 0.5 : 0.17;
        this.alpha.spawn({
          x: e.pos.x + rnd(-0.5, 0.5), y: e.pos.y + 1.5 + I * 0.4, z: e.pos.z + rnd(-0.5, 0.5),
          vx: rnd(-0.2, 0.2), vy: rnd(1.4, 2.4), vz: rnd(-0.2, 0.2), lift: 0.2, drag: 0.3, windy: 1,
          life: rnd(4, 7), s0: 3 + I, s1: 10 + I * 4,
          color: (u) => [dark, dark * 0.95, dark * 0.9, (id.startsWith('camp') ? 0.18 : 0.42) * (1 - u) * Math.min(1, u * 6)],
        });
      }
      if (Math.random() < dt * I * 2) {
        this.add.spawn({
          x: e.pos.x, y: e.pos.y + 1, z: e.pos.z, vx: rnd(-1, 1), vy: rnd(2, 5), vz: rnd(-1, 1), lift: 0.4, drag: 0.4, windy: 1,
          life: rnd(1.5, 3), s0: 0.5, s1: 0.2, color: (u) => [1, 0.6, 0.2, 1 - u],
        });
      }
    }
    // assign lights to the biggest fires
    const now = performance.now();
    const fires = [...this.emitters.entries()].sort((a, b) => b[1].intensity - a[1].intensity);
    let li = 0;
    for (const l of this.lights) {
      if (l.userData.busy) {
        const k = (now - l.userData.start) / l.userData.dur;
        if (k >= 1) l.userData.busy = false;
        else {
          l.intensity = l.userData.peak * (1 - k);
          continue;
        }
      }
      const f = fires[li++];
      if (f) {
        l.position.copy(f[1].pos).add(this.tmp.set(0, 1.5, 0));
        l.color.setHex(0xff8a3a);
        l.intensity = (4 + f[1].intensity * 5) * (0.85 + Math.sin(t * 13 + li) * 0.1 + Math.random() * 0.1) * (f[0].startsWith('camp') ? 0.6 : 1);
        l.distance = 20 + f[1].intensity * 4;
      } else l.intensity = 0;
    }
    // projectiles
    for (const p of this.projectiles) {
      p.t += dt / p.dur;
      const u = Math.min(1, p.t);
      this.projPos(p, u, p.mesh.position);
      p.mesh.rotation.x += dt * 5;
      p.mesh.rotation.z += dt * 3;
      if (p.kind === 'fire') {
        for (let k = 0; k < 3; k++) this.add.spawn({ x: p.mesh.position.x, y: p.mesh.position.y, z: p.mesh.position.z, vx: rnd(-0.5, 0.5), vy: rnd(0, 1), vz: rnd(-0.5, 0.5), life: rnd(0.3, 0.6), s0: 2.2, s1: 0.4, color: flameColor });
        this.alpha.spawn({ x: p.mesh.position.x, y: p.mesh.position.y, z: p.mesh.position.z, vx: 0, vy: 0.5, vz: 0, life: 1.6, s0: 1.5, s1: 4, color: (u2) => [0.2, 0.18, 0.16, 0.35 * (1 - u2)] });
      } else if (p.kind === 'carcass') {
        if (Math.random() < 0.6) this.alpha.spawn({ x: p.mesh.position.x, y: p.mesh.position.y, z: p.mesh.position.z, vx: 0, vy: 0.2, vz: 0, life: 1.4, s0: 1.4, s1: 3.6, color: (u2) => [0.4, 0.55, 0.22, 0.35 * (1 - u2)] });
      } else if (Math.random() < 0.5) this.alpha.spawn({ x: p.mesh.position.x, y: p.mesh.position.y, z: p.mesh.position.z, vx: 0, vy: 0, vz: 0, life: 0.8, s0: 0.8, s1: 2, color: (u2) => [0.7, 0.66, 0.6, 0.18 * (1 - u2)] });
      if (u >= 1 && !p.done) {
        p.done = true;
        this.scene.remove(p.mesh);
        if (p.onHit) p.onHit(p.to.clone());
      }
    }
    this.projectiles = this.projectiles.filter((p) => !p.done);
    // debris
    let k = 0;
    for (const d of this.debris) {
      d.age += dt;
      if (d.age > d.life) continue;
      d.v.y -= 18 * dt;
      d.p.addScaledVector(d.v, dt);
      if (d.p.y < d.floor) {
        d.p.y = d.floor;
        d.v.multiplyScalar(0.35);
        d.v.y = Math.abs(d.v.y) * 0.3;
        d.w *= 0.5;
      }
      d.r.x += d.w * dt;
      d.r.y += d.w * dt * 0.7;
      const fade = d.age > d.life - 0.6 ? (d.life - d.age) / 0.6 : 1;
      this.q.setFromEuler(d.r);
      this.m4.compose(d.p, this.q, this.tmp.setScalar(d.s * fade));
      this.debrisMesh.setMatrixAt(k++, this.m4);
    }
    this.debris = this.debris.filter((d) => d.age <= d.life);
    this.debrisMesh.count = k;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    // arrows
    k = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    for (const ar of this.arrows) {
      ar.u += dt / ar.dur;
      if (ar.u < 0 || ar.u > 1) continue;
      const u = ar.u;
      a.copy(ar.f).lerp(ar.t, u);
      a.y += 4 * ar.h * u * (1 - u);
      const u2 = Math.min(1, u + 0.02);
      b.copy(ar.f).lerp(ar.t, u2);
      b.y += 4 * ar.h * u2 * (1 - u2);
      this.m4.lookAt(a, b, THREE.Object3D.DEFAULT_UP);
      this.q.setFromRotationMatrix(this.m4);
      this.m4.compose(a, this.q, this.tmp.set(1, 1, 1));
      this.arrowMesh.setMatrixAt(k++, this.m4);
    }
    this.arrows = this.arrows.filter((ar) => ar.u <= 1);
    this.arrowMesh.count = k;
    this.arrowMesh.instanceMatrix.needsUpdate = true;
    // weather
    const wet = weather === 'rain' || weather === 'storm';
    this.rain.visible = wet;
    if (wet) {
      this.rainCenter.copy(camTarget);
      const arr = this.rainPos;
      const sp = (weather === 'storm' ? 46 : 34) * dt;
      for (let i = 0; i < arr.length / 6; i++) {
        arr[i * 6 + 1] -= sp;
        arr[i * 6 + 4] -= sp;
        arr[i * 6] -= sp * 0.12;
        arr[i * 6 + 3] -= sp * 0.12;
        if (arr[i * 6 + 4] < -2) this.resetDrop(i, false);
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
    }
    this.wind.set(weather === 'wind' || weather === 'storm' ? 3 : 0.6, 0, weather === 'wind' ? 1.4 : 0.3);
    this.add.update(dt, this.wind);
    this.alpha.update(dt, this.wind);
  }

  setLight(k) {
    this.alpha.uniforms.uLight.value = k;
  }

  setScale(px) {
    this.add.uniforms.uScale.value = px;
    this.alpha.uniforms.uScale.value = px;
  }
}
