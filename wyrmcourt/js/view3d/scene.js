// The 3D view: renderer, camera, board, pieces, markers, picking and move animations.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildWorld } from './board.js';
import { createMarkers, sqX, sqZ, COLORS } from './markers.js';
import { createFX } from './fx.js';
import { Animator, ease, seg, lerp, clamp01 } from './anim.js';
import * as placeholder from './placeholder-pieces.js';

const DEFAULT_POLAR = 0.84;          // radians from straight down (~48°)
const HEIGHTS = { soldier: 0.62, archer: 0.72, golem: 0.78, griffin: 0.8, wizard: 0.9, dragon: 0.95, monarch: 1.05 };

async function loadPieceLibrary() {
  const q = new URLSearchParams(location.search);
  if (q.get('pieces') !== 'placeholder') {
    try {
      const lib = await import('./pieces.js');
      if (typeof lib.createPiece === 'function') return { lib, real: true };
    } catch (e) {
      console.warn('[wyrmcourt] pieces.js not available, using placeholder pieces:', e && e.message);
    }
  }
  return { lib: placeholder, real: false };
}

const yawFor = (side) => (side === 'dawn' ? Math.PI : 0);   // every piece faces the enemy
const chebyshev = (a, b) => Math.max(Math.abs((a % 8) - (b % 8)), Math.abs((a >> 3) - (b >> 3)));
const angleTo = (from, to) => Math.atan2(sqX(to) - sqX(from), sqZ(to) - sqZ(from));
function shortest(a, b) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d; }

export async function createView3D(container, opts = {}) {
  const still = !!opts.still;
  const { lib, real } = await loadPieceLibrary();

  // ---------- renderer ----------
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.preserve });
  const dpr = Math.min(window.devicePixelRatio || 1, opts.maxDpr || 1.75);
  renderer.setPixelRatio(dpr);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;        // re-rendered only when something actually moves
  let shadowDirty = 2;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'gl';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 120);
  const { key, motes, rig } = buildWorld(renderer, scene);

  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: opts.samples ?? 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.34, 0.5, 0.86);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.09;
  controls.enablePan = false;
  controls.minDistance = 7; controls.maxDistance = 30;
  controls.minPolarAngle = 0.12; controls.maxPolarAngle = 1.32;
  controls.rotateSpeed = 0.6; controls.zoomSpeed = 0.8;
  controls.target.set(0, 0, 0);
  controls.autoRotateSpeed = 0.35;

  const animator = new Animator();
  const markers = createMarkers(scene);
  const fx = createFX(scene, animator);

  // selection light (always present; intensity animated)
  const selLight = new THREE.PointLight(0xffd59a, 0, 3.4, 1.4);
  selLight.position.set(0, 1.7, 0);
  scene.add(selLight);

  // ---------- pieces ----------
  const pieceRoot = new THREE.Group(); pieceRoot.name = 'pieces'; scene.add(pieceRoot);
  const holders = new Map();          // id -> holder
  let current = null;                 // last state shown

  function buildModel(type, side) {
    let model;
    try { model = lib.createPiece(type, side); } catch (e) { console.warn('[wyrmcourt] createPiece failed', type, side, e); }
    if (!model) model = placeholder.createPiece(type, side);
    model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const parts = (model.userData && model.userData.parts) || {};
    const wings = Array.isArray(parts.wings) ? parts.wings.filter(Boolean) : [];
    for (const w of wings) {
      w.userData.base = w.rotation.clone();
      // which side of the body is this wing on? (+1 = model's +x)
      const box = new THREE.Box3().setFromObject(w);
      model.updateMatrixWorld(true);
      const c = box.getCenter(new THREE.Vector3());
      w.userData.sgn = (c.x - model.position.x) >= 0 ? 1 : -1;
    }
    for (const k of ['orb', 'head', 'tail', 'staff']) if (parts[k] && parts[k].isObject3D) parts[k].userData.base = { pos: parts[k].position.clone(), rot: parts[k].rotation.clone(), scl: parts[k].scale.clone() };
    // non-enumerable, so Object3D.clone() (which JSON-copies userData) never touches it
    Object.defineProperty(model.userData, 'wingList', { value: wings, enumerable: false, configurable: true });
    return model;
  }

  function makeHolder(p, sq) {
    const holder = new THREE.Group();
    holder.rotation.order = 'YXZ';
    const model = buildModel(p.type, p.side);
    holder.add(model);
    holder.userData = {
      id: p.id, type: p.type, side: p.side, sq,
      height: (model.userData && model.userData.height) || HEIGHTS[p.type] || 0.8,
      lift: 0, liftTarget: 0, busy: false, phase: Math.random() * 10,
    };
    holder.position.set(sqX(sq), 0, sqZ(sq));
    holder.rotation.y = yawFor(p.side);
    pieceRoot.add(holder);
    return holder;
  }

  function disposeHolder(h) {
    h.removeFromParent();
    if (lib.disposePiece) { try { lib.disposePiece(h.children[0]); } catch (e) { /* shared resources */ } }
  }

  function setPosition(state) {
    animator.flush('move');
    current = state;
    const seen = new Set();
    for (let sq = 0; sq < 64; sq++) {
      const p = state.board[sq];
      if (!p) continue;
      let h = holders.get(p.id);
      if (h && (h.userData.type !== p.type || h.userData.side !== p.side)) { disposeHolder(h); holders.delete(p.id); h = null; }
      if (!h) { h = makeHolder(p, sq); holders.set(p.id, h); }
      const ud = h.userData;
      ud.sq = sq; ud.busy = false;
      h.position.set(sqX(sq), 0, sqZ(sq));
      h.rotation.set(0, yawFor(p.side), 0);
      h.scale.setScalar(1);
      const model = h.children[0];
      if (model) { model.scale.setScalar(1); model.rotation.set(0, 0, 0); }
      h.visible = true;
      seen.add(p.id);
    }
    for (const [id, h] of holders) if (!seen.has(id)) { disposeHolder(h); holders.delete(id); }
    clearGhosts();
    shadowDirty = 2;
    invalidate();
  }

  const holderAt = (sq) => { for (const h of holders.values()) if (h.userData.sq === sq) return h; return null; };

  // ---------- highlights ----------
  let hl = { moves: [] };
  let selectedHolder = null;
  function setHighlights(h) {
    hl = h || { moves: [] };
    markers.set(hl);
    const sel = hl.selected != null ? holderAt(hl.selected) : null;
    for (const hh of holders.values()) hh.userData.liftTarget = 0;
    if (sel) sel.userData.liftTarget = 0.13;
    selectedHolder = sel;
    setTag(hl.tag || null);
    invalidate();
  }

  // ---------- hover preview (ghosts) ----------
  const ghostMat = new THREE.MeshStandardMaterial({ color: 0xf3dcae, emissive: 0xe0a64a, emissiveIntensity: 0.35, transparent: true, opacity: 0.32, depthWrite: false, roughness: 0.5 });
  const ghostMatSwap = ghostMat.clone(); ghostMatSwap.color.set(0xd0fff0); ghostMatSwap.emissive.set(0x6fe8cc);
  const ghosts = [];
  function makeGhost(holder, sq, mat) {
    const g = holder.children[0].clone(true);
    g.traverse((o) => { if (o.isMesh) { o.material = mat; o.castShadow = false; o.receiveShadow = false; } });
    const wrap = new THREE.Group(); wrap.rotation.order = 'YXZ';
    wrap.add(g); wrap.position.set(sqX(sq), 0.02, sqZ(sq)); wrap.rotation.y = holder.rotation.y;
    scene.add(wrap); ghosts.push(wrap);
  }
  function clearGhosts() { for (const g of ghosts) g.removeFromParent(); ghosts.length = 0; }
  function setPreview(move) {
    clearGhosts();
    if (move) {
      const h = holderAt(move.from);
      if (h) {
        if (move.kind === 'step' || move.kind === 'capture') makeGhost(h, move.to, ghostMat);
        else if (move.kind === 'swap') { makeGhost(h, move.to, ghostMatSwap); const o = holderAt(move.to); if (o) makeGhost(o, move.from, ghostMatSwap); }
      }
    }
    invalidate();
  }

  // ---------- floating name tag ----------
  const tagEl = document.createElement('div');
  tagEl.className = 'piece-tag'; tagEl.hidden = true;
  (opts.overlay || container).appendChild(tagEl);
  let tag = null;
  function setTag(t) {
    tag = t;
    if (!t) { tagEl.hidden = true; return; }
    tagEl.innerHTML = t.html; tagEl.dataset.tone = t.tone || '';
    tagEl.hidden = false; positionTag();
  }
  function positionTag() {
    if (!tag) return;
    const h = holderAt(tag.sq);
    const y = (h ? h.userData.height + h.userData.lift : 0.8) + 0.22;
    const p = screenPos(tag.sq, y);
    tagEl.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
  }

  // ---------- camera ----------
  let viewSide = 'dawn';
  let freeRect = null;
  let camAnim = null;
  const spherical = new THREE.Spherical();
  function cameraFromSpherical(r, polar, theta, target = controls.target, cam = camera) {
    spherical.set(r, polar, theta);
    cam.position.setFromSpherical(spherical).add(target);
    cam.lookAt(target);
    cam.updateMatrixWorld();
  }
  const fitCam = new THREE.PerspectiveCamera(camera.fov, 1, 0.1, 120);
  function getRect() {
    const W = container.clientWidth || 1, H = container.clientHeight || 1;
    const r = (opts.getFreeRect && opts.getFreeRect()) || { x: 0, y: 0, w: W, h: H };
    return { W, H, r };
  }
  // what must stay in view: the top of the frame, and the tops of the back-rank pieces
  const corners = [];
  for (const x of [-4.98, 4.98]) for (const z of [-4.98, 4.98]) corners.push(new THREE.Vector3(x, 0, z));
  for (const x of [-3.6, 3.6]) for (const z of [-3.6, 3.6]) corners.push(new THREE.Vector3(x, 1.05, z));
  /** Find the camera distance that fits the board into the free rect, and the view offset that centres it. */
  function computeFit(polar, theta, target = new THREE.Vector3(0, 0, 0)) {
    const { W, H, r } = getRect();
    camera.aspect = W / H; camera.updateProjectionMatrix();
    fitCam.aspect = W / H; fitCam.updateProjectionMatrix();
    const v = new THREE.Vector3();
    const measure = (dist) => {
      cameraFromSpherical(dist, polar, theta, target, fitCam);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const c of corners) {
        v.copy(c).project(fitCam);
        const px = (v.x * 0.5 + 0.5) * W, py = (-v.y * 0.5 + 0.5) * H;
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      }
      return { x0, x1, y0, y1 };
    };
    let lo = 6, hi = 60;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2, b = measure(mid);
      const fits = (b.x1 - b.x0) <= r.w * 0.97 && (b.y1 - b.y0) <= r.h * 0.9;
      if (fits) hi = mid; else lo = mid;
    }
    const b = measure(hi);
    const offX = (b.x0 + b.x1) / 2 - (r.x + r.w / 2);
    const offY = (b.y0 + b.y1) / 2 - (r.y + r.h / 2);
    return { dist: hi, offX, offY, W, H };
  }
  function zoomLimits(f) {
    controls.minDistance = Math.min(7, f.dist * 0.5);
    controls.maxDistance = Math.max(30, f.dist * 1.7);
  }
  function applyOffset(f) {
    camera.setViewOffset(f.W, f.H, f.offX, f.offY, f.W, f.H);
    camera.updateProjectionMatrix();
  }
  let fitInfo = null;
  function thetaFor(side) { return side === 'dawn' ? 0 : Math.PI; }
  function turnRig(theta, dur) {
    const from = rig.rotation.y, to = shortest(from, theta);
    if (dur <= 0) { rig.rotation.y = to; return; }
    animator.add({ duration: dur, easing: ease.inOut, update: (p) => { rig.rotation.y = lerp(from, to, p); } });
  }
  // tall free areas (portrait tablets) get a steeper view so the board fills the height
  function defaultPolar() {
    const { r } = getRect();
    const a = r.w / r.h;
    return a >= 1.05 ? DEFAULT_POLAR : lerp(0.55, DEFAULT_POLAR, Math.max(0, (a - 0.6) / 0.45));
  }
  function resetCamera(animate = true, side = viewSide) {
    viewSide = side;
    const theta = thetaFor(side);
    turnRig(theta, animate ? 1.0 : 0);
    const polar = defaultPolar();
    const f = computeFit(polar, theta);
    fitInfo = f; zoomLimits(f);
    animateCameraTo({ dist: f.dist, polar, theta, target: new THREE.Vector3(0, 0, 0), offset: f }, animate ? 1.0 : 0);
  }
  function animateCameraTo(dest, dur) {
    const s0 = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const t0 = controls.target.clone();
    const theta1 = shortest(s0.theta, dest.theta);
    const fromOff = camera.view && camera.view.enabled ? { x: camera.view.offsetX, y: camera.view.offsetY } : { x: 0, y: 0 };
    const toOff = dest.offset ? { x: dest.offset.offX, y: dest.offset.offY } : fromOff;
    const { W, H } = getRect();
    const apply = (p) => {
      const target = new THREE.Vector3().lerpVectors(t0, dest.target, p);
      controls.target.copy(target);
      cameraFromSpherical(lerp(s0.radius, dest.dist, p), lerp(s0.phi, dest.polar, p), lerp(s0.theta, theta1, p), target);
      camera.setViewOffset(W, H, lerp(fromOff.x, toOff.x, p), lerp(fromOff.y, toOff.y, p), W, H);
      camera.updateProjectionMatrix();
    };
    if (camAnim) camAnim.cancelled = true;
    if (dur <= 0 || !s0.radius) { apply(1); controls.update(); invalidate(); return Promise.resolve(); }
    const token = { cancelled: false }; camAnim = token;
    controls.enabled = false;
    return animator.add({
      duration: dur, easing: ease.inOut,
      update: (p) => { if (!token.cancelled) apply(p); },
      done: () => { if (camAnim === token) { camAnim = null; controls.enabled = interactive; } },
    });
  }
  function setOrientation(side, animate = true) {
    if (side === viewSide && !animate) return;
    resetCamera(animate, side);
  }

  function resize() {
    const W = container.clientWidth || 1, H = container.clientHeight || 1;
    renderer.setSize(W, H, false);
    composer.setPixelRatio(dpr);
    composer.setSize(W, H);
    bloom.resolution.set(W, H);
    // refit distance + offset, keep the current orbit angles
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    if (!s.radius || !fitInfo) { resetCamera(false); }
    else {
      const f = computeFit(s.phi, s.theta, controls.target);
      const keepZoom = fitInfo ? s.radius / fitInfo.dist : 1;
      fitInfo = f; zoomLimits(f);
      cameraFromSpherical(f.dist * keepZoom, s.phi, s.theta);
      applyOffset(f);
    }
    controls.update();
    invalidate();
  }

  // ---------- picking ----------
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pick(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const o = raycaster.ray.origin, d = raycaster.ray.direction;
    // pieces: a cheap vertical-cylinder test finds candidates, then an exact mesh raycast decides
    const R = 0.4;
    const cands = [];
    for (const h of holders.values()) {
      if (!h.visible || h.parent !== pieceRoot) continue;
      const cx = h.position.x, cz = h.position.z, top = h.userData.height + h.userData.lift + 0.05;
      const ox = o.x - cx, oz = o.z - cz;
      const a = d.x * d.x + d.z * d.z, b = 2 * (ox * d.x + oz * d.z), c = ox * ox + oz * oz - R * R;
      const disc = b * b - 4 * a * c;
      let tHit = Infinity;
      if (disc >= 0 && a > 1e-9) {
        const sq = Math.sqrt(disc);
        for (const t of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
          const y = o.y + t * d.y;
          if (t > 0 && y >= 0 && y <= top) { tHit = Math.min(tHit, t); }
        }
      }
      if (Math.abs(d.y) > 1e-9) {       // top cap
        const t = (top - o.y) / d.y;
        if (t > 0) { const x = ox + t * d.x, z = oz + t * d.z; if (x * x + z * z <= R * R) tHit = Math.min(tHit, t); }
      }
      if (tHit < Infinity) cands.push({ h, t: tHit });
    }
    cands.sort((p, q) => p.t - q.t);
    let best = null, bestT = Infinity;
    for (const c of cands.slice(0, 4)) {
      if (c.t > bestT) break;
      const hits = raycaster.intersectObject(c.h, true);
      if (hits.length && hits[0].distance < bestT) { bestT = hits[0].distance; best = c.h; }
    }
    let ground = null, nearCentre = false;
    if (Math.abs(d.y) > 1e-9) {
      const t = (0 - o.y) / d.y;
      const x = o.x + t * d.x, z = o.z + t * d.z;
      if (t > 0 && x >= -4 && x < 4 && z > -4 && z <= 4) {
        ground = Math.floor(4 - z) * 8 + Math.floor(x + 4);
        nearCentre = Math.hypot(x - sqX(ground), z - sqZ(ground)) < 0.24;
      }
    }
    if (best) {
      // A move dot hidden behind a piece is drawn through it (x-ray), so a click right on that dot means the move,
      // not the piece in front of it.
      if (ground != null && nearCentre && ground !== best.userData.sq && (hl.moves || []).some((m) => m.kind === 'step' && m.to === ground)) return ground;
      return best.userData.sq;
    }
    return ground;
  }

  let interactive = true;
  let down = null;
  let lastPointer = null, pointerDirty = false, hoverSq = null;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId }; poke(); });
  el.addEventListener('pointerup', (e) => {
    poke();
    if (!down || down.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const tol = e.pointerType === 'touch' ? 14 : 6;
    down = null;
    if (moved > tol) return;
    const sq = pick(e.clientX, e.clientY);
    if (opts.onSquareClick) opts.onSquareClick(sq);
  });
  el.addEventListener('pointermove', (e) => { lastPointer = { x: e.clientX, y: e.clientY }; pointerDirty = true; poke(); });
  el.addEventListener('pointerleave', () => { lastPointer = null; pointerDirty = true; });
  el.addEventListener('wheel', poke, { passive: true });
  controls.addEventListener('change', () => { invalidate(); positionTag(); });

  function updateHover() {
    if (!pointerDirty) return;
    pointerDirty = false;
    const sq = lastPointer ? pick(lastPointer.x, lastPointer.y) : null;
    if (sq !== hoverSq) { hoverSq = sq; if (opts.onSquareHover) opts.onSquareHover(sq); }
  }

  // ---------- move animations ----------
  const v3 = (sq, y = 0) => new THREE.Vector3(sqX(sq), y, sqZ(sq));

  function detachVictim(sq, exceptId) {
    const v = holderAt(sq);
    if (!v || v.userData.id === exceptId) return null;
    holders.delete(v.userData.id);
    v.userData.sq = -1;
    fx.root.attach(v);            // out of the board bookkeeping; fx removes it when it has crumbled
    return v;
  }

  function flap(holder, p, beats, amp) {
    const wings = holder.children[0]?.userData.wingList || [];
    for (const w of wings) {
      const b = w.userData.base; if (!b) continue;
      w.rotation.z = b.z + w.userData.sgn * amp * Math.sin(p * Math.PI * 2 * beats);
    }
  }
  function restWings(holder) {
    const wings = holder.children[0]?.userData.wingList || [];
    for (const w of wings) if (w.userData.base) w.rotation.copy(w.userData.base);
  }

  function swapModel(holder, type, delay) {
    const side = holder.userData.side;
    animator.add({
      tag: 'move', delay, duration: 0.34, easing: ease.linear,
      update: (p) => {
        const old = holder.children[0];
        if (p < 0.4) { old.scale.setScalar(1 - p / 0.4 * 0.9); return; }
        if (holder.userData.type !== type) {
          holder.remove(old);
          const m = buildModel(type, side);
          holder.add(m);
          holder.userData.type = type;
          holder.userData.height = (m.userData && m.userData.height) || HEIGHTS[type] || 0.8;
        }
        holder.children[0].scale.setScalar(ease.outBack(seg(p, 0.4, 1)) * 0.999 + 0.001);
      },
      done: () => { holder.children[0].scale.setScalar(1); },
    });
    fx.pillar(holder.position.clone(), delay - 0.1, 0.75, side === 'dawn' ? 0xffd98a : 0x7ff0d0);
  }

  /**
   * Animate `move` from `prev`. cb.onImpact(sq) fires when a capture lands.
   * Resolves when the main motion is over (effects may still be fading).
   */
  function animateMove(prev, move, next, cb = {}) {
    animator.flush('move');
    clearGhosts();
    const mover = holderAt(move.from);
    if (!mover) { setPosition(next); return Promise.resolve(); }
    mover.userData.busy = true; mover.userData.liftTarget = 0;
    const from = move.from, to = move.to;
    const yaw0 = yawFor(mover.userData.side);
    const impact = (victim, delay) => {
      if (!victim) return;
      animator.add({ tag: 'move', delay, duration: 0.001, done: () => { cb.onImpact && cb.onImpact(to, victim.userData.type, victim.userData.side); } });
      fx.crumble(victim, delay);
    };
    let dur = 0.5;
    if (move.kind === 'step' || move.kind === 'capture') {
      const victim = move.kind === 'capture' ? detachVictim(to, mover.userData.id) : null;
      const a = v3(from), b = v3(to);
      const dist = chebyshev(from, to);
      const type = mover.userData.type;
      const travelYaw = angleTo(from, to);
      if (type === 'dragon') {
        dur = Math.min(0.7, 0.44 + 0.035 * dist);
        const H = 0.5 + 0.14 * dist;
        const yawT = shortest(yaw0, travelYaw);
        animator.add({
          tag: 'move', duration: dur, easing: ease.linear,
          update: (p) => {
            const e = ease.sine(p);
            mover.position.lerpVectors(a, b, e);
            mover.position.y = H * 4 * e * (1 - e);
            const turn = seg(p, 0, 0.18), back = seg(p, 0.8, 1);
            mover.rotation.y = lerp(lerp(yaw0, yawT, ease.out(turn)), yaw0, ease.inOut(back));
            const slope = (1 - 2 * e);
            mover.rotation.x = -0.45 * slope * Math.sin(Math.PI * p);
            flap(mover, p, 3, 0.75);
          },
          done: () => { mover.rotation.x = 0; mover.rotation.y = yaw0; mover.position.copy(b); restWings(mover); },
        });
        fx.dust(a, 0.02); fx.dust(b, dur - 0.05);
        impact(victim, dur * 0.88);
      } else if (type === 'griffin') {
        dur = 0.52;
        const yawT = shortest(yaw0, travelYaw);
        animator.add({
          tag: 'move', duration: dur, easing: ease.linear,
          update: (p) => {
            const model = mover.children[0];
            const crouch = seg(p, 0, 0.16), fly = seg(p, 0.12, 0.88), land = seg(p, 0.86, 1);
            const e = ease.inOut(fly);
            mover.position.lerpVectors(a, b, e);
            mover.position.y = 0.72 * 4 * e * (1 - e);
            mover.rotation.y = lerp(lerp(yaw0, yawT, ease.out(seg(p, 0, 0.2))), yaw0, ease.inOut(seg(p, 0.75, 1)));
            mover.rotation.x = -0.3 * (1 - 2 * e) * Math.sin(Math.PI * fly);
            const squash = 1 - 0.12 * Math.sin(Math.PI * crouch) - 0.1 * Math.sin(Math.PI * land);
            if (model) model.scale.set(2 - squash, squash, 2 - squash);
            flap(mover, fly, 2, 0.6);
          },
          done: () => { mover.rotation.set(0, yaw0, 0); mover.position.copy(b); mover.children[0]?.scale.setScalar(1); restWings(mover); },
        });
        fx.dust(b, dur - 0.08);
        impact(victim, dur * 0.85);
      } else {
        dur = 0.42;
        animator.add({
          tag: 'move', duration: dur, easing: ease.linear,
          update: (p) => {
            const e = ease.inOut(p);
            mover.position.lerpVectors(a, b, e);
            mover.position.y = 0.16 * Math.sin(Math.PI * p);
            mover.rotation.x = 0.06 * Math.sin(Math.PI * 2 * p);
          },
          done: () => { mover.rotation.x = 0; mover.position.copy(b); },
        });
        impact(victim, dur * 0.7);
      }
      if (move.promote) { swapModel(mover, move.promote, dur); dur = Math.min(0.7, dur) + 0.28; }
    } else if (move.kind === 'shoot' || move.kind === 'bolt') {
      const victim = detachVictim(to, mover.userData.id);
      const aimYaw = shortest(yaw0, angleTo(from, to));
      dur = 0.66;
      const isBolt = move.kind === 'bolt';
      animator.add({
        tag: 'move', duration: dur, easing: ease.linear,
        update: (p) => {
          const aim = ease.out(seg(p, 0, 0.18)), back = ease.inOut(seg(p, 0.72, 1));
          mover.rotation.y = lerp(lerp(yaw0, aimYaw, aim), yaw0, back);
          if (isBolt) mover.position.y = 0.08 * Math.sin(Math.PI * seg(p, 0.05, 0.8));
          else mover.rotation.x = 0.08 * Math.sin(Math.PI * seg(p, 0.12, 0.3));
        },
        done: () => { mover.rotation.set(0, yaw0, 0); mover.position.y = 0; },
      });
      const h = mover.userData.height;
      const start = v3(from, h * (isBolt ? 0.86 : 0.6));
      const dir = new THREE.Vector3().subVectors(v3(to), v3(from)).normalize();
      start.addScaledVector(dir, 0.25);
      const end = v3(to, Math.min(0.5, (victim ? victim.userData.height : 0.6) * 0.55));
      if (isBolt) {
        // start from the orb if the model has one
        const orb = mover.children[0]?.userData.parts?.orb;
        if (orb && orb.isObject3D) {
          // compute after the wizard has turned: approximate with direction offset
          start.y = h * 0.9;
        }
        fx.bolt(start, end, 0.17, 0.32);
        impact(victim, 0.26);
      } else {
        fx.arrow(start, end, 0.18, 0.26);
        impact(victim, 0.44);
      }
    } else if (move.kind === 'swap') {
      const other = holderAt(to);
      if (other) other.userData.busy = true;
      dur = 0.66;
      const pa = v3(from), pb = v3(to);
      fx.swapRing(pa, 0, dur); fx.swapRing(pb, 0, dur);
      let swapped = false;
      animator.add({
        tag: 'move', duration: dur, easing: ease.linear,
        update: (p) => {
          const out = seg(p, 0, 0.42), inn = seg(p, 0.5, 1);
          if (p >= 0.46 && !swapped) {
            swapped = true;
            mover.position.copy(pb);
            if (other) { other.position.copy(pa); other.userData.sq = from; }
            mover.userData.sq = to;
          }
          const s = p < 0.46 ? 1 - ease.in(out) * 0.97 : 0.03 + 0.97 * ease.outBack(inn);
          const spin = p < 0.46 ? ease.in(out) * 3 : (1 - ease.out(inn)) * -3;
          for (const h of [mover, other]) {
            if (!h) continue;
            const m = h.children[0];
            if (m) { m.scale.set(s, Math.max(0.03, s * (p < 0.46 ? 1 + out * 0.6 : 1)), s); m.rotation.y = spin; }
            h.position.y = 0.15 * Math.sin(Math.PI * p);
          }
        },
        done: () => {
          for (const h of [mover, other]) { if (!h) continue; const m = h.children[0]; if (m) { m.scale.setScalar(1); m.rotation.y = 0; } h.position.y = 0; h.userData.busy = false; }
        },
      });
      fx.flash(pa.clone().add(pb).multiplyScalar(0.5), COLORS.swap, 0.2, 0.5, 3);
    }
    mover.userData.sq = move.kind === 'shoot' || move.kind === 'bolt' ? from : to;
    poke();
    return animator.add({ tag: 'move', duration: Math.min(dur, 0.98) }).then(() => { mover.userData.busy = false; });
  }

  // ---------- checkmate / end ----------
  function topple(sq, attackerSq) {
    const h = holderAt(sq);
    if (!h) return Promise.resolve();
    // ease toward the beaten monarch: keep the orbit angle, come closer, centre it in the free area
    const target = new THREE.Vector3(sqX(sq), 0.25, sqZ(sq));
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const f = computeFit(0.95, s.theta);
    const { W, H, r } = getRect();
    const centre = { offX: W / 2 - (r.x + r.w / 2), offY: H / 2 - (r.y + r.h / 2) };
    animateCameraTo({ dist: Math.max(7, f.dist * 0.68), polar: 0.92, theta: s.theta, target, offset: centre }, 1.4);
    // fall away from the attacker (or toward the camera's right)
    let dirX = 1, dirZ = 0;
    if (attackerSq != null && attackerSq >= 0) { dirX = sqX(sq) - sqX(attackerSq); dirZ = sqZ(sq) - sqZ(attackerSq); }
    else { const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion); dirX = right.x; dirZ = right.z; }
    const len = Math.hypot(dirX, dirZ) || 1; dirX /= len; dirZ /= len;
    const axis = new THREE.Vector3(dirZ, 0, -dirX);           // rotate about this horizontal axis
    const R = 0.3;
    const pivot = new THREE.Vector3(h.position.x + dirX * R, 0, h.position.z + dirZ * R);
    const q0 = h.quaternion.clone(), p0 = h.position.clone();
    const q = new THREE.Quaternion();
    return animator.add({
      delay: 0.7, duration: 1.0, easing: ease.linear,
      update: (p) => {
        const e = p < 0.75 ? ease.in(p / 0.75) : 1 - 0.07 * Math.sin(Math.PI * seg(p, 0.75, 1));
        const ang = 1.32 * e;           // positive about (up x dir) tips the top toward dir
        q.setFromAxisAngle(axis, ang);
        h.quaternion.copy(q).multiply(q0);
        h.position.copy(p0).sub(pivot).applyQuaternion(q).add(pivot);
      },
    });
  }

  // ---------- frame loop ----------
  let active = true, needsRender = true, lastPoke = performance.now(), time = 0;
  function invalidate() { needsRender = true; }
  function poke() { lastPoke = performance.now(); needsRender = true; }
  function idle(t, dt) {
    for (const h of holders.values()) {
      const ud = h.userData, model = h.children[0];
      if (!model) continue;
      // lift toward target
      const k = 1 - Math.exp(-dt * 14);
      if (Math.abs(ud.liftTarget - ud.lift) > 0.001) shadowDirty = Math.max(shadowDirty, 1);
      ud.lift += (ud.liftTarget - ud.lift) * k;
      if (!ud.busy) model.position.y = ud.lift + (ud.liftTarget > 0 ? 0.025 * Math.sin(t * 2.4) : 0);
      const parts = model.userData.parts || {};
      if (ud.type === 'dragon' && !ud.busy) {
        const br = Math.sin(t * 1.7 + ud.phase);
        model.scale.set(1 + 0.008 * br, 1 + 0.014 * br, 1 + 0.008 * br);
        for (const w of model.userData.wingList || []) if (w.userData.base) w.rotation.z = w.userData.base.z + w.userData.sgn * 0.05 * (br * 0.5 + 0.5);
        if (parts.head && parts.head.userData.base) parts.head.rotation.x = parts.head.userData.base.rot.x + 0.04 * Math.sin(t * 0.9 + ud.phase);
      }
      if (parts.orb && parts.orb.userData.base) {
        const s = 1 + 0.08 * Math.sin(t * 2.6 + ud.phase);
        parts.orb.scale.copy(parts.orb.userData.base.scl).multiplyScalar(s);
      }
      if (parts.tail && parts.tail.userData.base && !ud.busy) parts.tail.rotation.y = parts.tail.userData.base.rot.y + 0.08 * Math.sin(t * 1.1 + ud.phase);
    }
    // selection light follows the selected piece
    const targetI = selectedHolder ? 2.6 : 0;
    selLight.intensity += (targetI - selLight.intensity) * (1 - Math.exp(-dt * 10));
    if (selectedHolder) selLight.position.set(selectedHolder.position.x, selectedHolder.userData.height + 0.9, selectedHolder.position.z + 0.15);
  }
  function tick(dt) {
    time += dt;
    animator.step(dt);
    updateHover();
    if (controls.enabled || controls.autoRotate) controls.update(dt);
    markers.update(time);
    motes.update(time);
    idle(time, dt);
    positionTag();
  }
  function render() {
    if (shadowDirty > 0 || animator.busy) { renderer.shadowMap.needsUpdate = true; if (shadowDirty > 0) shadowDirty--; }
    composer.render(); needsRender = false;
  }
  let lastFrame = performance.now(), acc = 0;
  function loop(now) {
    if (still) return;
    requestAnimationFrame(loop);
    if (!active || document.hidden) { lastFrame = now; return; }
    const dt = Math.min(0.06, (now - lastFrame) / 1000); lastFrame = now;
    const idleMode = !animator.busy && !down && now - lastPoke > 2500 && !controls.autoRotate;
    acc += dt;
    if (idleMode && acc < 1 / 30) return;          // idle: ~30 fps is plenty for motes and breathing
    tick(acc); acc = 0;
    render();
  }

  const ro = new ResizeObserver(() => resize());
  ro.observe(container);
  resize();
  resetCamera(false, 'dawn');
  if (!still) requestAnimationFrame(loop);

  // public API
  return {
    kind: '3d',
    realPieces: real,
    setPosition,
    setHighlights,
    setPreview,
    animateMove,
    topple,
    setOrientation,
    resetCamera: (animate = true) => resetCamera(animate, viewSide),
    get viewSide() { return viewSide; },
    setInteractive(on) { interactive = on; if (!camAnim) controls.enabled = on; },
    setAttract(on) { controls.autoRotate = !!on; poke(); },
    setActive(on) { active = on; renderer.domElement.style.visibility = on ? 'visible' : 'hidden'; tagEl.hidden = !on || !tag; if (on) { resize(); poke(); } },
    refit() { resize(); },
    screenPos,
    pick,
    advance(ms) { let left = ms / 1000; while (left > 1e-6) { const d = Math.min(1 / 60, left); tick(d); left -= d; } },
    render,
    get busy() { return animator.busy; },
    renderer, scene, camera, controls,
  };

  function screenPos(sq, y = 0) {
    const v = new THREE.Vector3(sqX(sq), y, sqZ(sq)).project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height };
  }
}
