// The director turns a phase's public events into a short film: it moves the
// camera, fires the engines, runs the squads and writes the captions.
import * as THREE from 'three';
import { APO, WALL_H, sectorAng, towerAng, polar, towerPos, normalOf, wallPoint } from './geo.js';
import { SECTOR_NAMES } from '../engine/data.js';

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const rnd = (a, b) => a + Math.random() * (b - a);

export class Director {
  constructor({ camera, world, fx, troops, sky, onCaption, audio }) {
    this.audio = audio || null;
    this.camera = camera;
    this.world = world;
    this.fx = fx;
    this.troops = troops;
    this.sky = sky;
    this.onCaption = onCaption || (() => {});
    this.pos = new THREE.Vector3(80, 60, 110);
    this.target = new THREE.Vector3(0, 6, 0);
    this.goal = null;
    this.follow = null;
    this.queue = [];
    this.shot = null;
    this.speed = 1;
    this.free = false;
    this.shake = 0;
    this.orbitA = 0.9;
    this.idleRadius = 118;
  }

  // ---------------------------------------------------------------- camera
  goTo(pos, target, dur = 1.4) {
    this.goal = { fromP: this.pos.clone(), fromT: this.target.clone(), toP: pos.clone(), toT: target.clone(), t: 0, dur };
    this.follow = null;
  }
  wallShot(s, dist = 42, h = 16, side = 0.35) {
    const t = this.world.wallTop(s, 0.5);
    t.y -= 3;
    const n = normalOf(s);
    const tan = new THREE.Vector3(-n.z, 0, n.x);
    const p = t.clone().addScaledVector(n, dist).addScaledVector(tan, side * dist);
    p.y = t.y + h;
    return [p, t];
  }
  // from inside the bailey, beside the wall, looking along it (clear of the keep)
  insideShot(s) {
    const w = this.world;
    const p = wallPoint(s, 0.12, APO - 13, w.G + 15);
    const t = w.wallTop(s, 0.6);
    return [p, t];
  }
  overview(a = this.orbitA, r = 120, h = 72) {
    return [new THREE.Vector3(Math.cos(a) * r, h, Math.sin(a) * r), new THREE.Vector3(0, this.world.G + 4, 0)];
  }

  // ---------------------------------------------------------------- playback
  play(events, prevView, finalView, done) {
    this.final = finalView;
    this.prev = prevView;
    this.done = done;
    this.world.sync(prevView);
    this.troops.sync(prevView);
    this.queue = reorder(events.filter((e) => e.text || e.k === 'phase'));
    this.next();
  }

  skip() {
    this.queue = [];
    this.shot = null;
    this.finish();
  }

  finish() {
    if (!this.final) return;
    const v = this.final;
    this.world.sync(v);
    this.troops.sync(v);
    this.syncFires(v);
    this.sky.setMood(v.phase === 'night' ? 'night' : 'day', v.weather, 2.5);
    this.onCaption(null);
    const cb = this.done;
    this.final = null;
    this.done = null;
    this.shot = null;
    this.prev = null;
    this.shownDay = this.shownPhase = this.shownWeather = null;
    const [p, t] = this.overview();
    this.goTo(p, t, 2.5);
    if (cb) cb();
  }

  next() {
    const e = this.queue.shift();
    if (!e) return this.finish();
    const h = this['on_' + e.k];
    const shot = { t: 0, dur: 2, timers: [], e };
    this.shot = shot;
    const at = (t, fn) => shot.timers.push({ t, fn });
    let dur = 1.8;
    if (h) dur = h.call(this, e, at) ?? 2;
    else if (e.sector != null) {
      const [p, t] = this.wallShot(e.sector, 52, 22, 0.2);
      this.goTo(p, t, 1.2);
      dur = 2.2;
    }
    shot.dur = dur;
    if (e.text && e.k !== 'phase' && e.k !== 'dawn') this.onCaption(e.text, e.k);
  }

  update(dt) {
    const sdt = dt * this.speed;
    if (this.shot) {
      const s = this.shot;
      s.t += sdt;
      for (const tm of s.timers) if (!tm.done && s.t >= tm.t) {
        tm.done = true;
        try {
          tm.fn();
        } catch (err) {
          console.error(err);
        }
      }
      if (s.t >= s.dur) this.next();
    } else if (!this.goal) {
      // idle: a slow circuit of the castle
      this.orbitA += dt * 0.035;
      const [p, t] = this.overview(this.orbitA, this.idleRadius, 60);
      this.pos.lerp(p, Math.min(1, dt * 0.8));
      this.target.lerp(t, Math.min(1, dt * 0.8));
    }
    if (this.goal) {
      const g = this.goal;
      g.t += sdt / g.dur;
      const k = ease(Math.min(1, g.t));
      this.pos.copy(g.fromP).lerp(g.toP, k);
      this.target.copy(g.fromT).lerp(g.toT, k);
      if (g.t >= 1) this.goal = null;
    }
    if (this.follow) this.follow(sdt);
    if (!this.free) {
      this.camera.position.copy(this.pos);
      if (this.shake > 0) {
        this.camera.position.x += (Math.random() - 0.5) * this.shake;
        this.camera.position.y += (Math.random() - 0.5) * this.shake;
        this.shake = Math.max(0, this.shake - dt * 2.2);
      }
      this.camera.lookAt(this.target);
    }
    return sdt;
  }

  sfx(name, ...a) {
    if (this.audio && this.audio.ctx && this.speed < 3) this.audio[name](...a);
  }

  // ---------------------------------------------------------------- helpers
  targetPoint(s, target, hit) {
    const w = this.world;
    const G = w.G;
    let p;
    if (target === 'wall' || target === 'hoard') p = w.wallTop(s, rnd(0.25, 0.75)).add(new THREE.Vector3(0, -rnd(1, 3), 0)).addScaledVector(normalOf(s), 1.3);
    else if (target === 'towerL') p = towerPos((s + 5) % 6).setY(G + 8);
    else if (target === 'towerR') p = towerPos(s).setY(G + 8);
    else if (target === 'gate') p = wallPoint(s, 0.5, APO + 1, G + 4);
    else if (target === 'keep') p = new THREE.Vector3(rnd(-4, 4), G + 15, rnd(-4, 4));
    else p = polar(rnd(10, 20), sectorAng(s) + rnd(-0.35, 0.35), G + 0.5);
    if (!hit) {
      const n = normalOf(s);
      p.addScaledVector(n, rnd(4, 9) * (Math.random() < 0.6 ? 1 : -1.4));
      p.y = Math.max(w.ground(p.x, p.z), -0.5);
    }
    return p;
  }

  firePos(f, v) {
    const w = this.world;
    const G = w.G;
    if (f.kind === 'hoard') return w.wallTop(f.sector, 0.5).addScaledVector(normalOf(f.sector), 1.6).add(new THREE.Vector3(0, 0.6, 0));
    if (f.kind === 'gate') return wallPoint(f.sector, 0.5, APO + 1.2, G + 1);
    if (f.kind === 'store') return polar(17, sectorAng(f.sector) + 0.227, G + 2.2);
    if (f.kind === 'town') {
      const b = w.buildings[f.ref];
      if (b) return b.group.position.clone().add(new THREE.Vector3(0, 2.5, 0));
      return polar(16, sectorAng(f.sector) - 0.2, G + 2.2);
    }
    if (f.kind === 'engine') {
      const E = w.engineObject(f.ref);
      if (E) return E.model.position.clone().add(new THREE.Vector3(0, 3, 0));
    }
    return null;
  }

  syncFires(v) {
    const list = [];
    for (const f of v.fires) {
      const p = this.firePos(f, v);
      if (p) list.push({ id: f.id, pos: p, intensity: f.intensity });
    }
    // camp fires at night, cooking fires by day
    this.world.fires.forEach((p, i) => list.push({ id: 'camp' + i, pos: p, intensity: 0.6 }));
    this.fx.syncFires(list);
  }

  throwArm(E) {
    const m = E.model;
    const arm = m.userData.arm;
    if (!arm) return;
    const rest = m.userData.armRest, fire = m.userData.armFire;
    let t = 0;
    const step = () => {
      t += 1 / 60;
      const k = t < 0.35 ? ease(t / 0.35) : 1 - ease(Math.min(1, (t - 0.35) / 1.8));
      arm.rotation.x = rest + (fire - rest) * k;
      if (t < 2.2) requestAnimationFrame(step);
      else arm.rotation.x = rest;
    };
    step();
  }

  // ---------------------------------------------------------------- event handlers
  on_phase(e) {
    this.shownDay = e.day;
    this.shownPhase = e.phase;
    this.shownWeather = e.weather;
    this.sky.setMood(e.phase === 'night' ? 'night' : 'day', e.weather, 3);
    this.sfx('horn', e.phase === 'night');
    if (this.audio && this.audio.ctx) this.audio.setWeather(e.weather);
    this.onCaption(`${e.phase === 'night' ? 'Night' : 'Day'} ${e.day}`, 'phase');
    const [p, t] = this.overview(this.orbitA, 125, 64);
    this.goTo(p, t, 2.2);
    return 2.4;
  }

  on_dawn(e, at) {
    this.shownDay = e.day;
    this.shownPhase = 'day';
    this.shownWeather = e.weather;
    this.sky.setMood('dusk', e.weather, 1.4);
    at(1.4, () => this.sky.setMood('day', e.weather, 2.2));
    at(1.2, () => this.sfx('bell'));
    if (this.audio && this.audio.ctx) this.audio.setWeather(e.weather);
    this.onCaption(`Dawn, day ${e.day}`, 'dawn');
    const [p, t] = this.overview(this.orbitA + 0.6, 135, 52);
    this.goTo(p, t, 3);
    return 3.4;
  }

  on_bombard(e, at) {
    const w = this.world;
    const shots = e.shots || [];
    const first = shots.length && w.engineObject(shots[0].id);
    if (first) {
      const ep = first.model.position.clone();
      const toC = new THREE.Vector3(-ep.x, 0, -ep.z).normalize();
      const side = new THREE.Vector3(-toC.z, 0, toC.x);
      const cam = ep.clone().addScaledVector(toC, -16).addScaledVector(side, 7).add(new THREE.Vector3(0, 9, 0));
      this.goTo(cam, w.wallTop(e.sector, 0.5), 1.1);
    } else {
      const [p, t] = this.wallShot(e.sector, 60, 24, 0.5);
      this.goTo(p, t, 1.1);
    }
    let lastHit = 0;
    shots.forEach((s, i) => {
      const E = w.engineObject(s.id);
      if (!E) return;
      const t0 = 1.0 + i * 0.6;
      at(t0, () => {
        this.throwArm(E);
        this.sfx('launch', s.type === 'trebuchet');
        const from = E.model.position.clone().add(new THREE.Vector3(0, s.type === 'trebuchet' ? 11 : 4, 0));
        const to = this.targetPoint(e.sector, e.target, s.hit);
        const dur = s.type === 'trebuchet' ? 2.1 : 1.5;
        const proj = this.fx.launch({
          from, to, kind: e.ammo, dur, height: s.type === 'trebuchet' ? 26 : 12,
          onHit: (p) => this.impact(e, p, s.hit),
        });
        if (i === 0) {
          // ride along with the first shot
          const v = new THREE.Vector3();
          this.follow = () => {
            if (proj.done) return;
            this.fx.projPos(proj, Math.min(1, proj.t), v);
            const lead = this.fx.projPos(proj, Math.min(1, proj.t + 0.15), new THREE.Vector3());
            const back = v.clone().sub(lead).normalize().multiplyScalar(18);
            this.pos.lerp(v.clone().add(back).add(new THREE.Vector3(0, 6, 0)), 0.08);
            this.target.lerp(lead, 0.12);
          };
        }
        lastHit = t0 + dur;
      });
    });
    const total = 1.0 + Math.max(0, shots.length - 1) * 0.6 + 2.2;
    at(total - 0.2, () => {
      this.follow = null;
      const [p, t] = this.wallShot(e.sector, 36, 12, -0.25);
      this.goTo(p, t, 0.9);
    });
    return total + (e.result ? 2.4 : 1.4);
  }

  impact(e, p, hit) {
    const w = this.world;
    const f = this.final;
    if (hit && e.ammo === 'stone') this.sfx('impact', true);
    else if (e.ammo === 'fire') this.sfx('crackle');
    else this.sfx('thud');
    if (e.result === 'breach' || e.result === 'tower') this.sfx('collapse');
    if (e.ammo === 'fire') {
      this.fx.sparks(p, 50);
      this.fx.flashLight(p, 0xff8a3a, 35, 0.6);
      this.fx.burst(p, { n: 16, color: [0.2, 0.18, 0.16], size: [2, 6] });
      if (f) this.syncFires(f);
    } else if (e.ammo === 'carcass') {
      this.fx.miasma(p, 50);
      this.fx.burst(p, { n: 12, color: [0.35, 0.3, 0.22], size: [1.5, 4] });
    } else {
      this.fx.burst(p, { n: hit ? 40 : 22, color: hit ? [0.66, 0.6, 0.5] : [0.45, 0.38, 0.28], size: [2, 8], speed: 7 });
      if (hit) this.fx.debrisBurst(p, e.ammo === 'scatter' ? 10 : 18, 9, normalOf(e.sector));
      this.shake = Math.max(this.shake, hit ? 0.6 : 0.25);
    }
    if (hit && f) {
      const s = e.sector;
      if (e.target === 'wall' || e.target === 'hoard') w.syncWall(s, f.sectors[s], f);
      if (e.target === 'towerL') w.syncTower((s + 5) % 6, f.towers[(s + 5) % 6]);
      if (e.target === 'towerR') w.syncTower(s, f.towers[s]);
      if (e.target === 'gate' && w.gate) w.syncGate(f.sectors[s]);
      if (e.result === 'breach' || e.result === 'tower') {
        this.shake = 1.4;
        this.fx.burst(p.clone().setY(w.G + 2), { n: 90, color: [0.7, 0.64, 0.54], size: [4, 14], speed: 10, life: [2.5, 5] });
        this.fx.debrisBurst(p, 50, 11, normalOf(s));
      }
    }
  }

  on_fire(e) {
    const f = this.final;
    if (f) this.syncFires(f);
    const p = this.firePos({ kind: e.fire, ref: e.ref, sector: e.sector }, f);
    if (p) {
      const n = normalOf(e.sector);
      this.goTo(p.clone().addScaledVector(n, 24).add(new THREE.Vector3(0, 10, 0)), p, 1);
    }
    return 2;
  }

  on_burned(e) {
    const f = this.final;
    if (f) {
      this.world.sync(f, { skipEngines: true });
      this.syncFires(f);
    }
    const p = this.firePos({ kind: e.fire, ref: e.ref, sector: e.sector }, f) || this.world.wallTop(e.sector);
    this.fx.burst(p, { n: 50, color: [0.15, 0.13, 0.12], size: [3, 10], up: 5 });
    this.fx.sparks(p, 60);
    this.sfx('crackle');
    const n = normalOf(e.sector);
    this.goTo(p.clone().addScaledVector(n, 26).add(new THREE.Vector3(0, 12, 0)), p, 1.1);
    return 2.6;
  }

  on_fire_out(e) {
    if (this.final) this.syncFires(this.final);
    return 0.9;
  }

  on_volley(e, at) {
    const [p, t] = this.wallShot(e.sector, 34, 9, 0.7);
    this.goTo(p, t, 1);
    const from = wallPoint(e.sector, 0.5, 48);
    from.y = this.world.ground(from.x, from.z) + 1.5;
    const to = this.world.wallTop(e.sector, 0.5);
    at(0.8, () => {
      this.fx.volley(from, to, Math.min(140, e.troops * 3), 9, 1.2);
      this.sfx('arrows');
    });
    at(1.4, () => this.fx.volley(from, to, Math.min(140, e.troops * 2), 9, 1.2));
    return 3;
  }

  on_fill(e, at) {
    const [p, t] = this.wallShot(e.sector, 30, 10, 0.6);
    t.y -= 4;
    this.goTo(p, t, 1);
    const w = this.world;
    const list = [];
    for (let k = 0; k < 14; k++) {
      const u = rnd(0.2, 0.8);
      const a = wallPoint(e.sector, u, rnd(52, 58));
      a.y = w.ground(a.x, a.z);
      const b = wallPoint(e.sector, u, 35.8);
      b.y = w.ground(b.x, b.z);
      list.push({ side: 'att', path: [{ p: a }, { p: b, speed: 7 }, { p: a, speed: 6 }], delay: rnd(0, 0.8), dieAt: Math.random() < 0.15 ? 1 : -1, end: 'vanish', life: 9 });
    }
    this.troops.squad(list);
    const from = w.wallTop(e.sector, 0.5);
    at(1.1, () => this.fx.volley(from, wallPoint(e.sector, 0.5, 36, w.G - 1), 40, 6, 1));
    at(2.0, () => this.final && w.syncMoat(e.sector, this.final.sectors[e.sector]));
    return 3.2;
  }

  on_push(e, at) {
    const w = this.world;
    const E = w.engineObject(e.engine);
    const p0 = E ? E.model.position.clone() : w.wallTop(e.sector);
    const n = normalOf(e.sector);
    const tan = new THREE.Vector3(-n.z, 0, n.x);
    this.goTo(p0.clone().addScaledVector(tan, 22).addScaledVector(n, 10).add(new THREE.Vector3(0, 9, 0)), p0.clone().add(new THREE.Vector3(0, 5, 0)), 1);
    at(0.6, () => this.final && w.syncEngines(this.final));
    if (e.step === 3) at(2.0, () => {
      const E2 = w.engineObject(e.engine);
      if (E2 && E2.model.userData.bridge) {
        const b = E2.model.userData.bridge;
        let t = 0;
        const step = () => {
          t += 1 / 50;
          b.rotation.x = -1.4 + 1.4 * ease(Math.min(1, t));
          if (t < 1) requestAnimationFrame(step);
        };
        step();
        this.fx.burst(w.wallTop(e.sector, 0.3), { n: 20 });
      }
    });
    this.follow = () => {
      const E2 = w.engineObject(e.engine);
      if (E2) this.target.lerp(E2.model.position.clone().add(new THREE.Vector3(0, 5, 0)), 0.05);
    };
    return e.step === 3 ? 3.6 : 2.8;
  }

  on_ram(e, at) {
    const w = this.world;
    const g = wallPoint(e.sector, 0.5, APO + 1, w.G + 3);
    const n = normalOf(e.sector);
    const tan = new THREE.Vector3(-n.z, 0, n.x);
    this.goTo(g.clone().addScaledVector(n, 16).addScaledVector(tan, 10).add(new THREE.Vector3(0, 5, 0)), g, 1);
    const E = w.engineObject(e.engine);
    for (let k = 0; k < 3; k++) {
      at(0.9 + k * 0.7, () => {
        if (E && E.model.userData.log) {
          const log = E.model.userData.log, head = E.model.userData.head;
          let t = 0;
          const step = () => {
            t += 1 / 60;
            const off = Math.sin(Math.min(1, t / 0.5) * Math.PI) * 1.2;
            log.position.z = 0.6 + off;
            head.position.z = 4.4 + off;
            if (t < 0.5) requestAnimationFrame(step);
          };
          step();
        }
        this.fx.burst(g.clone().setY(w.G + 1.5), { n: 14, size: [1.5, 4] });
        this.fx.sparks(g.clone().setY(w.G + 1.5), 10, [0.9, 0.8, 0.6]);
        this.shake = 0.35;
        this.sfx('thud');
      });
    }
    at(2.9, () => {
      if (this.final && w.gate) w.syncGate(this.final.sectors[e.sector]);
      if (e.open) {
        this.fx.debrisBurst(g, 30, 9, n.clone().negate());
        this.shake = 1;
      }
    });
    return 3.8;
  }

  on_oil(e, at) {
    const w = this.world;
    const top = w.wallTop(e.sector, 0.5).addScaledVector(normalOf(e.sector), 1.6);
    const [p, t] = this.wallShot(e.sector, 26, 6, 0.5);
    this.goTo(p, top, 0.8);
    const n = normalOf(e.sector);
    at(0.6, () => this.fx.oil(top, new THREE.Vector3(-n.z, 0, n.x)));
    return 2;
  }

  on_sally(e, at) {
    const w = this.world;
    let tp;
    if (e.target && e.target.startsWith('e:')) {
      const E = w.engineObject(e.target.slice(2));
      tp = E ? E.model.position.clone() : wallPoint(e.sector, 0.5, 50);
    } else tp = wallPoint(e.sector, 0.5, e.target === 'camp' ? 70 : 52);
    tp.y = w.ground(tp.x, tp.z);
    const gate = wallPoint(e.exitSector, 0.5, APO + 6, w.G + 2);
    this.goTo(gate.clone().addScaledVector(normalOf(e.exitSector), 30).add(new THREE.Vector3(0, 16, 0)), gate, 1);
    at(0.3, () => {
      this.troops.sally(e.exitSector, tp, e.troops, e.ok);
      this.sfx('hooves');
    });
    at(2.6, () => this.sfx('roar', 2, 0.2));
    at(1.6, () => this.goTo(tp.clone().add(new THREE.Vector3(14, 16, 14)), tp.clone().add(new THREE.Vector3(0, 2, 0)), 1.4));
    if (e.ok) at(3.2, () => {
      this.fx.sparks(tp.clone().setY(tp.y + 2), 70);
      this.fx.flashLight(tp.clone().setY(tp.y + 3), 0xff7a2a, 120, 1.4);
      this.fx.setFire('sally' + Math.random(), tp.clone().setY(tp.y + 1), 3);
      setTimeout(() => this.final && this.syncFires(this.final), 4000);
    });
    at(4.4, () => this.final && w.syncEngines(this.final));
    return 5.6;
  }

  on_destroyed(e, at) {
    const w = this.world;
    const E = w.engineObject(e.engine);
    const p = E ? E.model.position.clone() : wallPoint(e.sector, 0.5, 50);
    this.goTo(p.clone().add(new THREE.Vector3(12, 12, 12)), p.clone().add(new THREE.Vector3(0, 3, 0)), 1);
    at(0.8, () => {
      this.sfx('impact', true);
      this.fx.debrisBurst(p.clone().add(new THREE.Vector3(0, 3, 0)), 30, 8);
      this.fx.burst(p, { n: 50, color: [0.15, 0.13, 0.12], size: [3, 10], up: 5 });
      this.fx.sparks(p.clone().add(new THREE.Vector3(0, 3, 0)), 60);
    });
    at(1.4, () => this.final && w.syncEngines(this.final));
    return 2.6;
  }

  on_battery(e, at) {
    const w = this.world;
    const from = towerPos(e.tower).setY(w.G + 15);
    const E = w.engineObject(e.engine);
    const to = E ? E.model.position.clone().add(new THREE.Vector3(0, 2, 0)) : wallPoint(e.sector, 0.5, 50);
    if (!e.hit) to.add(new THREE.Vector3(rnd(-6, 6), 0, rnd(-6, 6)));
    this.goTo(from.clone().add(new THREE.Vector3(0, 8, 0)).addScaledVector(from.clone().normalize(), -14), to, 1);
    at(0.8, () => this.fx.launch({ from, to, kind: 'stone', dur: 1.5, height: 10, onHit: (p) => {
      this.fx.burst(p, { n: 30 });
      if (e.hit) this.fx.debrisBurst(p, 16, 7);
    } }));
    return 3;
  }

  on_collapse(e, at) {
    const w = this.world;
    const [p, t] = this.wallShot(e.sector, 58, 20, 0.15);
    this.goTo(p, t, 1);
    at(0.8, () => {
      this.shake = 1.8;
      this.sfx('collapse');
      for (let k = 0; k < 5; k++) {
        const q = w.wallTop(e.sector, 0.2 + k * 0.15);
        q.y = w.G + 1;
        this.fx.burst(q, { n: 40, color: [0.62, 0.55, 0.44], size: [4, 14], speed: 9, life: [3, 6], up: 5 });
      }
      this.fx.debrisBurst(w.wallTop(e.sector, 0.5).setY(w.G + 4), 70, 12);
      if (this.final) w.syncWall(e.sector, this.final.sectors[e.sector], this.final);
    });
    return 4.6;
  }

  on_trap(e) {
    const w = this.world;
    const p = wallPoint(e.sector, 0.5, 40);
    p.y = w.ground(p.x, p.z);
    this.fx.burst(p, { n: 20, size: [1.5, 4] });
    const [cp, t] = this.wallShot(e.sector, 40, 14, -0.3);
    this.goTo(cp, p, 0.9);
    return 1.8;
  }

  on_feint(e, at) {
    const w = this.world;
    const [p, t] = this.wallShot(e.sector, 50, 18, 0.4);
    this.goTo(p, t, 1);
    const list = [];
    for (let k = 0; k < Math.min(30, e.troops * 2); k++) {
      const u = rnd(0.1, 0.9);
      const a = wallPoint(e.sector, u, rnd(60, 66));
      a.y = w.ground(a.x, a.z);
      const b = wallPoint(e.sector, u, rnd(41, 44));
      b.y = w.ground(b.x, b.z);
      list.push({ side: 'att', path: [{ p: a }, { p: b, speed: 8 }, { p: a, speed: 5 }], delay: rnd(0, 0.6), dieAt: -1, end: 'vanish', life: 10 });
    }
    this.troops.squad(list);
    return 2.8;
  }

  on_assault(e, at) {
    const w = this.world;
    if (e.method === 'tunnel' || e.method === 'postern') {
      // these attackers come from inside: look into the bailey from the keep
      const t = wallPoint(e.sector, 0.5, APO - 8, w.G + 1);
      const p = polar(6, sectorAng(e.sector) + 0.5, w.G + 18);
      this.goTo(p, t, 1.2);
    } else {
      const [p, t] = this.wallShot(e.sector, 40, 13, 0.55);
      this.goTo(p, t, 1);
    }
    let towerPos = null;
    if (e.method === 'tower' && this.prev) {
      const tw = this.prev.engines.find((x) => x.type === 'siegetower' && x.sector === e.sector);
      if (tw) {
        const E = w.engineObject(tw.id);
        if (E) towerPos = E.model.position.clone();
      }
    }
    at(0.4, () => {
      this.troops.assault(e.sector, e.method, e.troops, e.ok, { towerPos });
      this.sfx('roar', 5, 0.28);
    });
    at(1.6, () => this.sfx('arrows'));
    const from = w.wallTop(e.sector, 0.5);
    const field = wallPoint(e.sector, 0.5, 44);
    field.y = w.ground(field.x, field.z);
    at(1.6, () => this.fx.volley(from, field, 60, 10, 1.1));
    at(2.8, () => this.fx.volley(from, field, 50, 10, 1.1));
    at(3.0, () => {
      const [p2, t2] = this.wallShot(e.sector, 22, 4, -0.45);
      this.goTo(p2, t2.add(new THREE.Vector3(0, 1, 0)), 2.5);
    });
    return 7;
  }

  on_capture(e, at) {
    const w = this.world;
    const [cp, ct] = this.insideShot(e.sector);
    this.goTo(cp, ct, 1.2);
    at(0.6, () => {
      if (this.final) {
        w.sync(this.final, { skipEngines: true });
        this.troops.sync(this.final);
      }
      this.sfx('horn', true);
    });
    return 3.2;
  }

  on_reinforce(e) {
    const [p, t] = this.wallShot(e.sector, 40, 14, 0.4);
    this.goTo(p, t, 1);
    return 2;
  }

  on_retake(e, at) {
    const w = this.world;
    const [cp, ct] = this.insideShot(e.sector);
    this.goTo(cp, ct, 1.2);
    const list = [];
    for (let k = 0; k < 20; k++) {
      const a = new THREE.Vector3(rnd(-4, 4), w.G, rnd(-4, 4));
      const b = wallPoint(e.sector, rnd(0.1, 0.9), APO - 0.6, w.G + WALL_H);
      list.push({ side: 'def', path: [{ p: a }, { p: b, speed: 7 }], delay: rnd(0, 0.8), dieAt: Math.random() < (e.ok ? 0.2 : 0.5) ? 1 : -1, end: 'vanish', life: 8 });
    }
    this.troops.squad(list);
    at(3, () => {
      if (this.final) {
        w.sync(this.final, { skipEngines: true });
        this.troops.sync(this.final);
      }
    });
    return 4.4;
  }

  on_storm(e, at) {
    const w = this.world;
    const k = new THREE.Vector3(0, w.G + 10, 0);
    this.goTo(new THREE.Vector3(30, w.G + 26, 34), k, 1.6);
    const held = (this.prev ? this.prev.sectors : []).filter((s) => s.captured).map((s) => s.id);
    const list = [];
    for (let i = 0; i < 50; i++) {
      const s = held[i % Math.max(1, held.length)] ?? 0;
      const a = wallPoint(s, rnd(0.2, 0.8), APO - 2, w.G);
      const b = new THREE.Vector3(rnd(-2, 2), w.G, 7 + rnd(0, 2));
      list.push({ side: 'att', path: [{ p: a }, { p: b, speed: 7 }], delay: rnd(0, 1.5), dieAt: Math.random() < (e.ok ? 0.25 : 0.55) ? 1 : -1, end: 'vanish', life: 9 });
    }
    this.troops.squad(list);
    at(0.5, () => this.sfx('roar', 5, 0.35));
    if (e.ok) at(4.2, () => {
      const kb = this.world.flutter[0];
      if (kb) this.world.setBannerSide(kb, 'att');
      this.fx.sparks(k.clone().setY(w.G + 20), 80, [1, 0.6, 0.3]);
    });
    return 6.5;
  }

  on_rider(e, at) {
    if (!e.ok) return 1.5;
    const w = this.world;
    const s = e.sector ?? 0;
    at(0.2, () => {
      this.troops.rider(s);
      this.sfx('hooves');
    });
    const p = wallPoint(s, 0.5, 70);
    p.y = w.ground(p.x, p.z) + 10;
    this.goTo(p.clone().add(new THREE.Vector3(14, 6, 14)), wallPoint(s, 0.5, 90, w.G), 1.4);
    return 3.6;
  }

  on_move(e, at) {
    const [p, t] = this.wallShot(e.to, 60, 24, 0.3);
    this.goTo(p, t, 1);
    at(0.5, () => this.final && this.world.syncEngines(this.final));
    return 2.2;
  }
  on_arrive(e, at) {
    return this.on_move({ to: e.sector }, at);
  }
  on_built(e, at) {
    if (e.sector == null) return 1.4;
    return this.on_move({ to: e.sector }, at);
  }
  on_hoard(e, at) {
    const [p, t] = this.wallShot(e.sector, 34, 10, 0.3);
    this.goTo(p, t, 1);
    at(0.6, () => this.final && this.world.syncWall(e.sector, this.final.sectors[e.sector], this.final));
    return 2.2;
  }
  on_works_done(e, at) {
    at(0.6, () => this.final && this.world.sync(this.final, { skipEngines: true }));
    if (e.sector != null) return this.on_hoard(e, at);
    if (e.tower != null) {
      const tp = towerPos(e.tower).setY(this.world.G + 10);
      this.goTo(tp.clone().addScaledVector(tp.clone().setY(0).normalize(), 30).add(new THREE.Vector3(0, 12, 0)), tp, 1);
    }
    return 2.4;
  }
  on_repair(e) {
    const [p, t] = this.wallShot(e.sector, 44, 14, -0.2);
    this.goTo(p, t, 1);
    return 1.6;
  }
  on_demolish(e, at) {
    at(0.8, () => this.final && this.world.sync(this.final, { skipEngines: true }));
    return this.on_repair(e);
  }
  on_rally(e) {
    this.sfx(e.side === 'def' ? 'bell' : 'horn', false);
    if (e.side === 'def') {
      const [p, t] = this.overview(this.orbitA, 80, 40);
      this.goTo(p, t, 1);
    }
    return 2.2;
  }
  on_herald() {
    this.sfx('horn', false);
    return 2.4;
  }
  on_victory(e, at) {
    if (e.winner === 'def' && /relief/i.test(e.text || '')) at(0.4, () => this.troops.relief());
    this.sfx('horn', true);
    this.sfx('bell');
    this.onCaption(e.text, 'victory');
    const [p, t] = this.overview(this.orbitA + 1, 90, 40);
    this.goTo(p, t, 4);
    return 5;
  }
}

// fire pots should land before the fires they start, raiders before what they burn
function reorder(list) {
  const out = list.slice();
  for (let i = 0; i < out.length; i++) {
    const e = out[i];
    if (e.k === 'bombard' || e.k === 'sally' || e.k === 'push' || e.k === 'ram') {
      let j = i - 1;
      const moved = [];
      while (j >= 0 && (out[j].k === 'fire' || out[j].k === 'destroyed')) {
        moved.unshift(out[j]);
        j--;
      }
      if (moved.length) {
        out.splice(j + 1, moved.length);
        const at = out.indexOf(e);
        out.splice(at + 1, 0, ...moved);
        i = at + moved.length;
      }
    }
  }
  return out;
}
