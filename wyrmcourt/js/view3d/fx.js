// One-shot visual effects: arrows, lightning, flashes, teleport rings, crumbling, promotion glow, dust.
import * as THREE from 'three';
import { ease, seg, lerp } from './anim.js';

function glowTexture() {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function columnTexture() {
  const c = document.createElement('canvas'); c.width = 8; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.7, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,1)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 8, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

class PolyCurve extends THREE.Curve {
  constructor(pts) { super(); this.pts = pts; }
  getPoint(t, target = new THREE.Vector3()) {
    const n = this.pts.length - 1, f = Math.min(n - 1e-6, t * n), i = Math.floor(f);
    return target.lerpVectors(this.pts[i], this.pts[i + 1], f - i);
  }
}

export function createFX(scene, animator) {
  const root = new THREE.Group(); root.name = 'fx'; scene.add(root);
  const glowTex = glowTexture(), colTex = columnTexture();
  const additive = (color, opacity = 1, map = null) => new THREE.MeshBasicMaterial({
    color, map, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide,
  });

  // persistent flash light (kept in the scene so shaders never recompile)
  const flashLight = new THREE.PointLight(0xb0c0ff, 0, 7, 1.6);
  flashLight.position.set(0, 1, 0);
  scene.add(flashLight);

  function sprite(color, size) {
    const m = new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const s = new THREE.Sprite(m); s.scale.setScalar(size); root.add(s); return s;
  }
  function dispose(obj) {
    obj.removeFromParent();
    obj.traverse((o) => {
      if (o.geometry && o.userData.ownGeo) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.userData.own && m.dispose());
    });
  }

  // ---- shared geometries ----
  const arrowGeo = (() => {
    const shaft = new THREE.CylinderGeometry(0.012, 0.012, 0.42, 6).rotateX(Math.PI / 2);
    const head = new THREE.ConeGeometry(0.035, 0.09, 8).rotateX(Math.PI / 2).translate(0, 0, 0.25);
    const fl = new THREE.BoxGeometry(0.004, 0.05, 0.09).translate(0, 0, -0.19);
    const fl2 = fl.clone().rotateZ(Math.PI / 2);
    return { shaft, head, fl, fl2 };
  })();
  const arrowWood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.6 });
  const arrowTip = new THREE.MeshStandardMaterial({ color: 0xd8b070, metalness: 1, roughness: 0.3, emissive: 0xff8a3a, emissiveIntensity: 0.6 });
  const fletch = new THREE.MeshStandardMaterial({ color: 0xe8dcc8, roughness: 0.8, side: THREE.DoubleSide });
  const ringGeo = new THREE.RingGeometry(0.34, 0.42, 48).rotateX(-Math.PI / 2);
  const discGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const colGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.6, 32, 1, true).translate(0, 0.8, 0);
  const shardGeo = new THREE.TetrahedronGeometry(0.06, 0);

  /** Arrow flying from a to b (Vector3) between t0 and t0+dur seconds from now. */
  function arrow(a, b, delay, dur) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(arrowGeo.shaft, arrowWood), new THREE.Mesh(arrowGeo.head, arrowTip), new THREE.Mesh(arrowGeo.fl, fletch), new THREE.Mesh(arrowGeo.fl2, fletch));
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    g.scale.setScalar(1.35);
    const trailMat = additive(new THREE.Color(0xffb070).multiplyScalar(2.4), 0.0);
    const trail = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 1).rotateX(Math.PI / 2).translate(0, 0, -0.5), trailMat);
    trail.userData.ownGeo = true; trailMat.userData.own = true;
    g.add(trail);
    g.visible = false; root.add(g);
    const dist = a.distanceTo(b);
    animator.add({
      delay, duration: dur, easing: ease.linear,
      update: (p) => {
        g.visible = p > 0 && p < 1;
        const pos = new THREE.Vector3().lerpVectors(a, b, p);
        pos.y += Math.sin(Math.PI * p) * Math.min(0.25, dist * 0.04);
        const look = new THREE.Vector3().lerpVectors(a, b, Math.min(1, p + 0.02));
        look.y += Math.sin(Math.PI * Math.min(1, p + 0.02)) * Math.min(0.25, dist * 0.04);
        g.position.copy(pos); g.lookAt(look);
        trail.scale.set(1, 1, Math.min(1.6, dist * p) / 1.35);
        trailMat.opacity = 0.8 * Math.sin(Math.PI * p);
      },
      done: () => dispose(g),
    });
  }

  /** Jagged lightning from a to b. */
  function bolt(a, b, delay, dur, color = 0xa9b8ff) {
    const coreMat = additive(new THREE.Color(0xeef2ff).multiplyScalar(3.2), 1); coreMat.userData.own = true;
    const glowMat = additive(new THREE.Color(color).multiplyScalar(1.8), 0.45); glowMat.userData.own = true;
    const core = new THREE.Mesh(new THREE.BufferGeometry(), coreMat);
    const glow = new THREE.Mesh(new THREE.BufferGeometry(), glowMat);
    core.userData.ownGeo = glow.userData.ownGeo = true;
    root.add(core, glow);
    core.visible = glow.visible = false;
    const flareA = sprite(new THREE.Color(color).multiplyScalar(2.2), 0.5);
    const flareB = sprite(new THREE.Color(0xffffff).multiplyScalar(2.5), 0.9);
    flareA.visible = flareB.visible = false;
    flareA.position.copy(a); flareB.position.copy(b);
    let lastGen = -1;
    const regen = () => {
      const n = 12, pts = [];
      const dir = new THREE.Vector3().subVectors(b, a);
      const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
      for (let i = 0; i <= n; i++) {
        const t = i / n, p = new THREE.Vector3().lerpVectors(a, b, t);
        if (i > 0 && i < n) {
          const amp = 0.16 * Math.sin(Math.PI * t);
          p.addScaledVector(side, (Math.random() - 0.5) * 2 * amp);
          p.y += (Math.random() - 0.5) * 2 * amp * 0.8;
        }
        pts.push(p);
      }
      const curve = new PolyCurve(pts);
      core.geometry.dispose(); glow.geometry.dispose();
      core.geometry = new THREE.TubeGeometry(curve, 36, 0.014, 5, false);
      glow.geometry = new THREE.TubeGeometry(curve, 36, 0.05, 6, false);
    };
    animator.add({
      delay, duration: dur,
      update: (p) => {
        const on = p > 0 && p < 1;
        core.visible = glow.visible = flareA.visible = flareB.visible = on;
        const slot = Math.floor(p * dur * 22);
        if (on && slot !== lastGen) { lastGen = slot; regen(); }
        const flick = 0.65 + 0.35 * Math.random();
        coreMat.opacity = flick * (1 - seg(p, 0.75, 1));
        glowMat.opacity = 0.45 * flick * (1 - seg(p, 0.7, 1));
        flareB.scale.setScalar(0.6 + 0.6 * Math.sin(Math.PI * p));
        flareB.material.opacity = 1 - seg(p, 0.6, 1);
        flareA.material.opacity = 0.9 * (1 - seg(p, 0.6, 1));
      },
      done: () => { dispose(core); dispose(glow); dispose(flareA); dispose(flareB); },
    });
    flash(b, color, delay + dur * 0.15, 0.45, 9);
  }

  function flash(pos, color, delay, dur = 0.4, peak = 6) {
    animator.add({
      delay, duration: dur,
      update: (p) => {
        flashLight.color.set(color);
        flashLight.position.set(pos.x, pos.y + 0.5, pos.z);
        flashLight.intensity = peak * Math.pow(1 - p, 2) * (p < 0.08 ? p / 0.08 : 1);
      },
      done: () => { flashLight.intensity = 0; },
    });
  }

  /** Teleport ring + light column on a square centre. */
  function swapRing(pos, delay, dur, color = 0x7ff0d4) {
    const ringMat = additive(new THREE.Color(color).multiplyScalar(2.2), 0); ringMat.userData.own = true;
    const colMat = additive(new THREE.Color(color).multiplyScalar(1.4), 0, colTex); colMat.userData.own = true;
    const ring = new THREE.Mesh(ringGeo, ringMat), ring2 = new THREE.Mesh(ringGeo, ringMat);
    const col = new THREE.Mesh(colGeo, colMat);               // gradient: bright at the floor, fading upward
    const g = new THREE.Group(); g.add(ring, ring2, col); g.position.copy(pos); g.position.y = 0.02;
    root.add(g);
    animator.add({
      delay, duration: dur,
      update: (p) => {
        const a = Math.sin(Math.PI * p);
        ringMat.opacity = a; colMat.opacity = a * 0.42;
        ring.scale.setScalar(0.6 + p * 0.7); ring2.scale.setScalar(0.3 + p * 1.2);
        ring2.position.y = p * 0.9; ring.rotation.y = p * 4;
        col.scale.set(1.05 - p * 0.35, 0.7 + 0.5 * a, 1.05 - p * 0.35);
      },
      done: () => dispose(g),
    });
  }

  /** Promotion: rising light pillar and sparks. */
  function pillar(pos, delay, dur = 0.7, color = 0xffd98a) {
    const colMat = additive(new THREE.Color(color).multiplyScalar(1.8), 0, colTex); colMat.userData.own = true;
    const col = new THREE.Mesh(colGeo, colMat);
    const ringMat = additive(new THREE.Color(color).multiplyScalar(2.5), 0); ringMat.userData.own = true;
    const ring = new THREE.Mesh(ringGeo, ringMat);
    const g = new THREE.Group(); g.add(col, ring); g.position.set(pos.x, 0.02, pos.z); root.add(g);
    const sparks = [];
    for (let i = 0; i < 10; i++) {
      const s = sprite(new THREE.Color(color).multiplyScalar(2), 0.08);
      s.userData.a = Math.random() * Math.PI * 2; s.userData.r = 0.15 + Math.random() * 0.25; s.userData.v = 0.8 + Math.random() * 1.2;
      s.visible = false; sparks.push(s);
    }
    animator.add({
      delay, duration: dur,
      update: (p) => {
        const a = Math.sin(Math.PI * p);
        colMat.opacity = a * 0.8; ringMat.opacity = a;
        ring.scale.setScalar(0.7 + p * 0.9);
        col.scale.set(0.8 - p * 0.3, 0.6 + p * 0.8, 0.8 - p * 0.3);
        for (const s of sparks) {
          s.visible = p > 0 && p < 1;
          s.position.set(pos.x + Math.cos(s.userData.a + p * 3) * s.userData.r, 0.1 + p * s.userData.v, pos.z + Math.sin(s.userData.a + p * 3) * s.userData.r);
          s.material.opacity = a;
        }
      },
      done: () => { dispose(g); sparks.forEach(dispose); },
    });
    flash(pos, color, delay, dur * 0.8, 4);
  }

  /** Landing dust ring. */
  function dust(pos, delay, color = 0xd8c8a8) {
    const mat = new THREE.MeshBasicMaterial({ map: glowTex, color, transparent: true, opacity: 0, depthWrite: false, fog: false });
    mat.userData.own = true;
    const m = new THREE.Mesh(discGeo, mat); m.position.set(pos.x, 0.02, pos.z); root.add(m);
    animator.add({
      delay, duration: 0.45,
      update: (p) => { m.scale.setScalar(0.5 + p * 1.1); mat.opacity = 0.35 * (1 - p); },
      done: () => dispose(m),
    });
  }

  /**
   * Crumble a captured piece (already detached from the board bookkeeping).
   * holder: the piece's holder group; it is removed at the end.
   */
  function crumble(holder, delay, onDone) {
    let mats = null;
    const shards = [];
    let baseMat = null;
    holder.traverse((o) => { if (!baseMat && o.isMesh && o.material && !Array.isArray(o.material)) baseMat = o.material; });
    const height = holder.userData.height || 0.7;
    animator.add({
      delay, duration: 0.6,
      update: (p, raw) => {
        if (!mats) {
          mats = [];
          holder.traverse((o) => {
            if (o.isMesh) {
              const arr = Array.isArray(o.material) ? o.material : [o.material];
              const cl = arr.map((m) => { const c = m.clone(); c.transparent = true; c.userData.own = true; mats.push(c); return c; });
              o.material = Array.isArray(o.material) ? cl : cl[0];
              o.castShadow = false;
            }
          });
          for (let i = 0; i < 12; i++) {
            const s = new THREE.Mesh(shardGeo, baseMat || arrowWood);
            const a = (i / 12) * Math.PI * 2 + Math.random() * 0.4;
            s.userData.v = new THREE.Vector3(Math.cos(a) * (0.6 + Math.random() * 0.9), 1.2 + Math.random() * 1.6, Math.sin(a) * (0.6 + Math.random() * 0.9));
            s.userData.r = new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8);
            s.position.set(holder.position.x, 0.15 + Math.random() * height * 0.7, holder.position.z);
            s.userData.p0 = s.position.clone();
            s.scale.setScalar(0.6 + Math.random() * 0.8);
            s.userData.s0 = s.scale.x;
            root.add(s); shards.push(s);
          }
        }
        const t = raw * 0.6;
        const model = holder.children[0];
        if (model) {
          model.scale.set(1 + 0.15 * p, Math.max(0.02, 1 - 0.85 * ease.in(raw)), 1 + 0.15 * p);
          model.position.y = -0.05 * p;
          model.rotation.z = Math.sin(raw * 30) * 0.05 * (1 - raw);
        }
        for (const m of mats) m.opacity = 1 - seg(raw, 0.35, 1);
        for (const s of shards) {
          const v = s.userData.v;
          s.position.set(s.userData.p0.x + v.x * t, Math.max(0.03, s.userData.p0.y + v.y * t - 4.9 * t * t), s.userData.p0.z + v.z * t);
          s.rotation.set(s.userData.r.x * t, s.userData.r.y * t, s.userData.r.z * t);
          s.scale.setScalar(s.userData.s0 * (1 - seg(raw, 0.55, 1)));
        }
      },
      done: () => {
        holder.removeFromParent();
        for (const m of mats || []) m.dispose();
        shards.forEach((s) => s.removeFromParent());
        if (onDone) onDone();
      },
    });
    dust(holder.position, delay + 0.05, 0xb8a890);
  }

  return { root, arrow, bolt, flash, swapRing, pillar, dust, crumble, flashLight };
}
