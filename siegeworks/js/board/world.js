// Builds the castle, the land and the siege camp, and keeps them in step
// with the public view of the game.
import * as THREE from 'three';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DEG, R, APO, WALL_H, sectorAng, towerAng, polar, towerPos, normalOf, wallPoint, hexD, MAP_LOOK } from './geo.js';
import { stoneTexture, stoneBump, woodTexture, slateTexture, thatchTexture, canvasCloth, plasterTexture, bannerTexture } from './textures.js';
import { MAPS, ENGINES } from '../engine/data.js';

const WATER_Y = -0.55;
const BLOCKS = 12;

export class World {
  constructor(scene, mapId) {
    this.scene = scene;
    this.mapId = mapId;
    this.look = MAP_LOOK[mapId] || MAP_LOOK.greenmoor;
    this.G = this.look.ground;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.noise = new SimplexNoise({ random: mulberry(42 + mapId.length) });
    this.terrainKinds = MAPS[mapId].terrain;
    this.mats = this.makeMaterials();
    this.walls = [];
    this.towers = [];
    this.engines = new Map();
    this.buildings = {};
    this.stores = [];
    this.banners = [];
    this.flutter = [];
    this.moatFill = [];
    this.torches = [];
    this.buildTerrain();
    this.buildWater();
    this.buildCastle();
    this.buildTown();
    this.buildCamp();
    this.buildScenery();
  }

  makeMaterials() {
    const st = stoneTexture(this.look.stone);
    const bump = stoneBump();
    const wallMat = new THREE.MeshStandardMaterial({ map: st, bumpMap: bump, bumpScale: 0.6, roughness: 0.92, metalness: 0 });
    const wood = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.85 });
    const hw = woodTexture().clone();
    hw.rotation = Math.PI / 2;
    hw.repeat.set(1, 1.5);
    hw.needsUpdate = true;
    const hoardWood = new THREE.MeshStandardMaterial({ map: hw, roughness: 0.9, color: 0xcfb08a });
    const darkWood = new THREE.MeshStandardMaterial({ color: 0x4a3120, roughness: 0.9 });
    const slate = new THREE.MeshStandardMaterial({ map: slateTexture(), roughness: 0.7 });
    const thatch = new THREE.MeshStandardMaterial({ map: thatchTexture(), roughness: 1 });
    const plaster = new THREE.MeshStandardMaterial({ map: plasterTexture(), roughness: 0.95 });
    const tent = new THREE.MeshStandardMaterial({ map: canvasCloth('#d8c9a8'), roughness: 1, side: THREE.DoubleSide });
    const tentRed = new THREE.MeshStandardMaterial({ map: canvasCloth('#8c3a22'), roughness: 1, side: THREE.DoubleSide });
    const char = new THREE.MeshStandardMaterial({ color: 0x1d1814, roughness: 1 });
    const rubble = new THREE.MeshStandardMaterial({ map: st, roughness: 1, color: 0xb8ab98 });
    const iron = new THREE.MeshStandardMaterial({ color: 0x3a3a3e, roughness: 0.5, metalness: 0.7 });
    const rope = new THREE.MeshStandardMaterial({ color: 0x8b7651, roughness: 1 });
    const fireGlow = new THREE.MeshStandardMaterial({ color: 0xffa040, emissive: 0xff7a1a, emissiveIntensity: 3 });
    return { wallMat, wood, hoardWood, darkWood, slate, thatch, plaster, tent, tentRed, char, rubble, iron, rope, fireGlow };
  }

  // ------------------------------------------------------------------ terrain
  height(x, z) {
    const n = this.noise;
    const look = this.look;
    const r = Math.hypot(x, z);
    const { d, s } = hexD(x, z);
    const kind = this.terrainKinds[s];
    let h = (this.mapId === 'fenwatch' ? 0.6 : 1.3) + n.noise(x * 0.012, z * 0.012) * look.hills * (this.mapId === 'fenwatch' ? 1 : 0.75) + n.noise(x * 0.05, z * 0.05) * 0.35;
    const G = this.G;
    // castle platform
    const plat = smooth(40, 27, d); // 1 inside, 0 outside
    let outside = h;
    if (this.mapId === 'crag') {
      // a crag: high everywhere near the castle, sheer to the north
      const ang = Math.atan2(z, x) / DEG;
      const north = kind === 'cliff';
      const slope = smooth(64, 33, d);
      outside = h + Math.pow(slope, 1.6) * (G - 1.2);
      if (north) outside = h - 1 + smooth(47, 36, d) * (G - h + 1);
    }
    if (this.mapId === 'fenwatch') {
      outside = h * 0.6 + 0.2;
      const pools = n.noise(x * 0.03 + 7, z * 0.03 - 3);
      if (kind === 'marsh' && d > 38 && pools > 0.15) outside -= (pools - 0.15) * 4;
      if (kind !== 'marsh' && d > 38) outside += 0.4;
    }
    if (this.mapId === 'riverbend') {
      const riverX = 50 + n.noise(z * 0.01, 3) * 6;
      const dist = Math.abs(x - riverX);
      outside -= smooth(13, 5, dist) * 3.4;
      if (x > riverX) outside += 0.3;
    }
    h = G * plat + outside * (1 - plat);
    // moat ditch
    if (kind !== 'cliff') {
      const md = Math.abs(d - 31.5);
      if (md < 4.2 && d > 27.5) {
        const wet = kind === 'river' || kind === 'marsh' || this.mapId === 'fenwatch' && kind !== 'rock';
        const bottom = wet ? WATER_Y - 1.3 : Math.max(WATER_Y + 0.5, G - 2.8);
        const t = smooth(4.2, 1.6, md);
        h = h * (1 - t) + bottom * t;
      }
    }
    // camp ground is trampled flatter
    return h;
  }

  buildTerrain() {
    const size = 440, seg = 230;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, this.height(x, z));
    }
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal;
    const col = new Float32Array(pos.count * 3);
    const L = this.look;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const ny = nrm.getY(i);
      const { d } = hexD(x, z);
      const g = this.noise.noise(x * 0.04, z * 0.04) * 0.5 + 0.5;
      let c = mix3(L.grass, L.grass2, g);
      // trampled earth: inside the walls, around the moat, and in the siege camp
      const patch = this.noise.noise(x * 0.025 + 11, z * 0.025) * 0.5 + 0.5;
      const camp = smooth(12, 3, Math.abs(d - 70)) * patch;
      const field = smooth(8, 2, Math.abs(d - 46)) * 0.3 * patch;
      const inner = d < 27.5 ? 0.7 : 0;
      const moat = smooth(5, 2, Math.abs(d - 31.5));
      c = mix3(c, L.dirt, Math.min(1, camp * 0.45 + field + inner + moat * 0.8));
      if (ny < 0.82) c = mix3(c, L.rock, smooth(0.82, 0.6, ny));
      if (y < WATER_Y + 0.35) c = mix3(c, [0.36, 0.33, 0.25], 0.7);
      const v = 0.92 + this.noise.noise(x * 0.3, z * 0.3) * 0.08;
      col[i * 3] = c[0] * v;
      col[i * 3 + 1] = c[1] * v;
      col[i * 3 + 2] = c[2] * v;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.root.add(mesh);
    this.terrain = mesh;
    // a wide skirt so the land runs on into the haze
    const skirt = new THREE.Mesh(new THREE.RingGeometry(200, 1600, 64, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: new THREE.Color(...L.grass).multiplyScalar(0.9), roughness: 1 }));
    skirt.position.y = 0.2;
    skirt.receiveShadow = true;
    this.root.add(skirt);
  }

  buildWater() {
    const geo = new THREE.PlaneGeometry(440, 440, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.waterUniforms = { uTime: { value: 0 }, uNight: { value: 0 }, uSky: { value: new THREE.Color(0x8fa7b8) } };
    const mat = new THREE.MeshStandardMaterial({ color: 0x24404c, roughness: 0.06, metalness: 0.35, transparent: true, opacity: 0.9, envMapIntensity: 2.2 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.waterUniforms.uTime;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime; varying vec3 vWPos;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          float fadeW = 1.0 - smoothstep(30.0, 140.0, length(vWPos - cameraPosition));
          float w1 = sin(vWPos.x*0.9 + uTime*1.3) * cos(vWPos.z*0.7 - uTime*1.1);
          float w2 = sin(vWPos.x*2.3 - vWPos.z*1.7 + uTime*2.1);
          normal = normalize(normal + fadeW * vec3(w1*0.06 + w2*0.03, 0.0, w2*0.05 - w1*0.03));`);
    };
    const water = new THREE.Mesh(geo, mat);
    water.position.y = WATER_Y;
    water.receiveShadow = true;
    this.root.add(water);
    this.water = water;
  }

  // ------------------------------------------------------------------ castle
  buildCastle() {
    const G = this.G;
    const M = this.mats;
    for (let s = 0; s < 6; s++) {
      const w = { group: new THREE.Group(), blocks: [], merlons: [], hoard: [], mach: [], rubble: null, max: 10, gate: null, cracks: [] };
      const a = towerPos((s + 5) % 6), b = towerPos(s);
      const len = a.distanceTo(b);
      const n = normalOf(s);
      const ang = Math.atan2(b.z - a.z, b.x - a.x);
      w.group.position.copy(a.clone().lerp(b, 0.5));
      w.group.position.y = G;
      w.group.rotation.y = -ang;
      w.len = len;
      w.n = n;
      this.root.add(w.group);
      const bl = len / BLOCKS;
      for (let k = 0; k < BLOCKS; k++) {
        const geo = new THREE.BoxGeometry(bl + 0.02, WALL_H, 2.6);
        scaleUV(geo, bl / 4, WALL_H / 4);
        const m = new THREE.Mesh(geo, M.wallMat);
        m.position.set(-len / 2 + bl * (k + 0.5), WALL_H / 2, 0);
        m.castShadow = m.receiveShadow = true;
        w.group.add(m);
        w.blocks.push(m);
        // merlon on the outer edge (local -z faces outward? we orient below)
        const mg = new THREE.BoxGeometry(bl * 0.55, 1.1, 0.7);
        scaleUV(mg, 0.4, 0.3);
        const me = new THREE.Mesh(mg, M.wallMat);
        me.position.set(-len / 2 + bl * (k + 0.5), WALL_H + 0.55, 0);
        me.castShadow = true;
        w.group.add(me);
        w.merlons.push(me);
        // hoarding gallery
        const hg = new THREE.Group();
        const box = new THREE.Mesh(new THREE.BoxGeometry(bl + 0.03, 1.35, 1.25), M.hoardWood);
        box.castShadow = true;
        hg.add(box);
        for (const zz of [-0.45, 0.45]) {
          const brace = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.1, 0.16), M.darkWood);
          brace.position.set(zz * bl * 0.9, -1.05, -0.1);
          brace.rotation.x = -0.6;
          hg.add(brace);
        }
        const roof = new THREE.Mesh(new THREE.BoxGeometry(bl + 0.06, 0.1, 1.9), M.darkWood);
        roof.position.set(0, 1.05, 0.1);
        roof.rotation.x = -0.42;
        roof.castShadow = true;
        hg.add(roof);
        hg.position.set(-len / 2 + bl * (k + 0.5), WALL_H + 0.6, 0);
        hg.visible = false;
        w.group.add(hg);
        w.hoard.push(hg);
        const mc = new THREE.Mesh(new THREE.BoxGeometry(bl + 0.02, 1.4, 1.2), M.wallMat);
        mc.position.set(-len / 2 + bl * (k + 0.5), WALL_H + 0.4, 0);
        mc.visible = false;
        mc.castShadow = true;
        w.group.add(mc);
        w.mach.push(mc);
      }
      // orient: local +z must point outward (normal)
      const localOut = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), -ang);
      w.sign = localOut.dot(n) > 0 ? 1 : -1;
      for (const me of w.merlons) me.position.z = 1.0 * w.sign;
      for (const h of w.hoard) {
        h.position.z = 1.35 * w.sign;
        if (w.sign < 0) h.rotation.y = Math.PI;
      }
      for (const m of w.mach) m.position.z = 1.4 * w.sign;
      // rubble heap for breaches (hidden until needed)
      const rub = makeRubble(M.rubble, 14, 6.5, 2.6, 7.5);
      rub.position.set(0, 0, 1.5 * w.sign);
      rub.visible = false;
      w.group.add(rub);
      w.rubble = rub;
      this.walls.push(w);
    }
    // towers
    for (let t = 0; t < 6; t++) {
      const p = towerPos(t);
      const g = new THREE.Group();
      g.position.set(p.x, G, p.z);
      this.root.add(g);
      const tw = { group: g, parts: {}, great: false, fallen: false };
      this.buildTowerParts(tw, false);
      this.towers.push(tw);
    }
    // keep
    const keep = new THREE.Group();
    keep.position.y = G;
    const kGeo = new THREE.BoxGeometry(13, 19, 13);
    scaleUV(kGeo, 3.2, 4.5);
    const k = new THREE.Mesh(kGeo, M.wallMat);
    k.position.y = 9.5;
    k.castShadow = k.receiveShadow = true;
    keep.add(k);
    for (const [x, z] of [[-6.5, -6.5], [6.5, -6.5], [-6.5, 6.5], [6.5, 6.5]]) {
      const cg = new THREE.CylinderGeometry(1.7, 1.9, 22, 12);
      scaleUV(cg, 2, 5);
      const c = new THREE.Mesh(cg, M.wallMat);
      c.position.set(x, 11, z);
      c.castShadow = true;
      keep.add(c);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.1, 3.5, 12), M.slate);
      roof.position.set(x, 23.7, z);
      roof.castShadow = true;
      keep.add(roof);
    }
    for (let i = 0; i < 16; i++) {
      const side = Math.floor(i / 4), j = i % 4;
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.2, 0.8), M.wallMat);
      const off = -4.5 + j * 3;
      const pos = [[off, 6.6], [6.6, off], [-off, -6.6], [-6.6, -off]][side];
      m.position.set(pos[0], 19.6, pos[1]);
      if (side % 2) m.rotation.y = Math.PI / 2;
      m.castShadow = true;
      keep.add(m);
    }
    // a door and windows
    const door = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.6, 0.3), M.darkWood);
    door.position.set(0, 1.8, 6.6);
    keep.add(door);
    for (const y of [8, 13.5]) for (const s of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.6, 0.2), new THREE.MeshStandardMaterial({ color: 0x1a1410, emissive: 0xffa050, emissiveIntensity: 0 }));
      win.position.set(s * 3, y, 6.56);
      keep.add(win);
      this.torches.push({ mesh: win, kind: 'window' });
    }
    this.keepMesh = k;
    this.keep = keep;
    this.root.add(keep);
    this.addBanner(new THREE.Vector3(0, G + 20.2, 0), 'def', 1.6);
    // torches along the wall tops
    for (let s = 0; s < 6; s++) {
      for (const u of [0.25, 0.75]) {
        const p = wallPoint(s, u, APO - 0.8, G + WALL_H + 1.4);
        const fl = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffb060 }));
        fl.position.copy(p);
        fl.visible = false;
        this.root.add(fl);
        this.torches.push({ mesh: fl, kind: 'torch', sector: s });
      }
    }
  }

  buildTowerParts(tw, great) {
    const M = this.mats;
    const g = tw.group;
    for (const c of [...g.children]) g.remove(c);
    const rad = great ? 4.4 : 3.3;
    const h = great ? 13.5 : 11.5;
    const body = new THREE.CylinderGeometry(rad, rad * 1.08, h, 18);
    scaleUV(body, rad * 1.6, h / 3.5);
    const b = new THREE.Mesh(body, M.wallMat);
    b.position.y = h / 2;
    b.castShadow = b.receiveShadow = true;
    g.add(b);
    const merl = [];
    const nM = great ? 12 : 9;
    for (let i = 0; i < nM; i++) {
      const a = (i / nM) * Math.PI * 2;
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 0.7), M.wallMat);
      m.position.set(Math.cos(a) * (rad - 0.3), h + 0.6, Math.sin(a) * (rad - 0.3));
      m.rotation.y = -a;
      m.castShadow = true;
      g.add(m);
      merl.push(m);
    }
    if (!great) {
      const roof = new THREE.Mesh(new THREE.ConeGeometry(rad + 0.6, 5.5, 18), M.slate);
      roof.position.y = h + 3.6;
      roof.castShadow = true;
      g.add(roof);
      tw.parts.roof = roof;
    } else {
      const mang = makeMangonel(M);
      mang.scale.setScalar(0.65);
      mang.position.y = h + 0.1;
      g.add(mang);
      tw.parts.mang = mang;
    }
    tw.parts.body = b;
    tw.parts.merl = merl;
    tw.h = h;
    tw.great = great;
    const stump = makeRubble(M.rubble, 12, rad * 1.3, 1.5, rad * 1.3);
    stump.visible = false;
    g.add(stump);
    tw.parts.stump = stump;
  }

  addBanner(pos, side, scale = 1) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 5 * scale, 6), this.mats.darkWood);
    pole.position.copy(pos).add(new THREE.Vector3(0, 2.5 * scale, 0));
    pole.castShadow = true;
    this.root.add(pole);
    const geo = new THREE.PlaneGeometry(1.4 * scale, 2.6 * scale, 8, 6);
    geo.translate(0.7 * scale, -1.3 * scale, 0);
    const mat = new THREE.MeshStandardMaterial({ map: bannerTexture(side), side: THREE.DoubleSide, roughness: 0.9, transparent: true, alphaTest: 0.5 });
    const flag = new THREE.Mesh(geo, mat);
    flag.position.copy(pos).add(new THREE.Vector3(0, 5 * scale, 0));
    flag.castShadow = true;
    this.root.add(flag);
    const base = geo.attributes.position.array.slice();
    const item = { flag, pole, base, phase: Math.random() * 6, scale, side };
    this.flutter.push(item);
    return item;
  }

  setBannerSide(item, side) {
    if (item.side === side) return;
    item.side = side;
    item.flag.material.map = bannerTexture(side);
    item.flag.material.needsUpdate = true;
  }

  // ------------------------------------------------------------------ town inside
  buildTown() {
    const G = this.G;
    const M = this.mats;
    for (let s = 0; s < 6; s++) {
      const a = sectorAng(s);
      // storehouse (one in every bailey; one may secretly be the granary)
      const st = makeHouse(M, 4.2, 3, 3.2, 'thatch');
      const sp = polar(17, a + 13 * DEG, G);
      st.position.copy(sp);
      st.rotation.y = -a + Math.PI / 2;
      this.root.add(st);
      this.stores.push({ group: st, burnt: false });
    }
  }

  setTownBuildings(town) {
    const G = this.G;
    const M = this.mats;
    for (const b of town) {
      if (this.buildings[b.id]) continue;
      const a = sectorAng(b.sector) - 12 * DEG;
      let grp;
      if (b.type === 'chapel') {
        grp = makeHouse(M, 3.2, 5.5, 4, 'slate');
        const spire = new THREE.Mesh(new THREE.ConeGeometry(1, 5, 8), M.slate);
        spire.position.set(0, 9.5, -1.3);
        spire.castShadow = true;
        grp.add(spire);
      } else if (b.type === 'barracks') grp = makeHouse(M, 3.5, 3, 7.5, 'slate');
      else if (b.type === 'stables') grp = makeHouse(M, 3.4, 2.6, 6, 'thatch');
      else if (b.type === 'smithy') {
        grp = makeHouse(M, 3.2, 2.8, 3.4, 'slate');
        const ch = new THREE.Mesh(new THREE.BoxGeometry(0.8, 3, 0.8), M.wallMat);
        ch.position.set(0.9, 5, 0.5);
        grp.add(ch);
      } else {
        grp = new THREE.Group();
        for (let i = 0; i < 3; i++) {
          const h = makeHouse(M, 2.4, 2.6 + (i % 2) * 0.8, 2.6, i % 2 ? 'slate' : 'thatch');
          h.position.set((i - 1) * 2.9, 0, (i % 2) * 1.2);
          grp.add(h);
        }
      }
      grp.position.copy(polar(16, a, G));
      grp.rotation.y = -sectorAng(b.sector) + Math.PI / 2;
      this.root.add(grp);
      this.buildings[b.id] = { group: grp, burnt: false };
    }
  }

  // ------------------------------------------------------------------ siege camp
  buildCamp() {
    const M = this.mats;
    const R2 = mulberry(5);
    const camp = new THREE.Group();
    this.root.add(camp);
    this.fires = [];
    for (let s = 0; s < 6; s++) {
      const kind = this.terrainKinds[s];
      if (kind === 'cliff') continue;
      const a0 = sectorAng(s);
      const n = kind === 'river' ? 3 : 9;
      for (let i = 0; i < n; i++) {
        const a = a0 + (R2() - 0.5) * 50 * DEG;
        const r = (kind === 'river' ? 78 : 66) + R2() * 16;
        const p = polar(r, a);
        const y = this.height(p.x, p.z);
        if (y < WATER_Y + 0.2) continue;
        const tent = R2() < 0.5 ? makeConeTent(R2() < 0.3 ? M.tentRed : M.tent) : makeRidgeTent(R2() < 0.25 ? M.tentRed : M.tent);
        tent.position.set(p.x, y, p.z);
        tent.rotation.y = -a + (R2() - 0.5) * 0.6;
        tent.scale.setScalar(0.9 + R2() * 0.4);
        camp.add(tent);
      }
      // a campfire and a banner per front
      const fp = polar(72, a0 + 8 * DEG);
      const fy = this.height(fp.x, fp.z);
      if (fy > WATER_Y + 0.2) {
        const logs = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 0.35, 8), M.char);
        logs.position.set(fp.x, fy + 0.15, fp.z);
        camp.add(logs);
        this.fires.push(new THREE.Vector3(fp.x, fy + 0.5, fp.z));
        const bp = polar(76, a0 - 10 * DEG);
        this.addBanner(new THREE.Vector3(bp.x, this.height(bp.x, bp.z), bp.z), 'att', 1.2);
      }
      // supply wagons
      for (let i = 0; i < 2; i++) {
        const wp = polar(86 + i * 4, a0 + (i ? 12 : -14) * DEG);
        const wy = this.height(wp.x, wp.z);
        if (wy < WATER_Y + 0.2) continue;
        const cart = makeCart(M);
        cart.position.set(wp.x, wy, wp.z);
        cart.rotation.y = R2() * 6;
        camp.add(cart);
      }
    }
    this.camp = camp;
  }

  buildScenery() {
    // trees on the far ground, reeds in the fens, rocks on the crag
    const R2 = mulberry(77);
    const trunk = new THREE.CylinderGeometry(0.25, 0.35, 2.2, 6);
    trunk.translate(0, 1.1, 0);
    const crown = new THREE.ConeGeometry(2, 5, 7);
    crown.translate(0, 4.4, 0);
    const crown2 = new THREE.IcosahedronGeometry(2.2, 0);
    crown2.translate(0, 3.8, 0);
    const conifer = mergeGeometries([trunk.clone().toNonIndexed(), crown.toNonIndexed()], true);
    const broad = mergeGeometries([trunk.clone().toNonIndexed(), crown2.toNonIndexed()], true);
    const barkMat = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 });
    const leafMat = new THREE.MeshStandardMaterial({ color: this.mapId === 'crag' ? 0x3e5038 : 0x3c5a2a, roughness: 1, flatShading: true });
    const leaf2 = new THREE.MeshStandardMaterial({ color: this.mapId === 'fenwatch' ? 0x5a6a34 : 0x58743a, roughness: 1, flatShading: true });
    const N = this.mapId === 'fenwatch' ? 90 : 170;
    const placeTrees = (geo, mats, count) => {
      const mesh = new THREE.InstancedMesh(geo, mats, count);
      const m = new THREE.Matrix4();
      let k = 0;
      for (let i = 0; i < count * 3 && k < count; i++) {
        const a = R2() * Math.PI * 2;
        const r = 98 + R2() * 110;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const y = this.height(x, z);
        if (y < WATER_Y + 0.3) continue;
        const sc = 0.8 + R2() * 0.9;
        m.compose(new THREE.Vector3(x, y - 0.2, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), R2() * 6), new THREE.Vector3(sc, sc * (0.9 + R2() * 0.4), sc));
        mesh.setMatrixAt(k++, m);
      }
      mesh.count = k;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.root.add(mesh);
    };
    placeTrees(conifer, [barkMat, leafMat], N);
    placeTrees(broad, [barkMat, leaf2], Math.round(N * 0.7));
    if (this.mapId === 'fenwatch' || this.mapId === 'riverbend') {
      const reed = new THREE.ConeGeometry(0.08, 1.6, 3);
      reed.translate(0, 0.8, 0);
      const mesh = new THREE.InstancedMesh(reed, new THREE.MeshStandardMaterial({ color: 0x8a8a4a, roughness: 1 }), 1500);
      const m = new THREE.Matrix4();
      let k = 0;
      for (let i = 0; i < 9000 && k < 1500; i++) {
        const x = (R2() - 0.5) * 300, z = (R2() - 0.5) * 300;
        const y = this.height(x, z);
        if (Math.abs(y - WATER_Y) > 0.5) continue;
        m.compose(new THREE.Vector3(x, WATER_Y - 0.2, z), new THREE.Quaternion().setFromEuler(new THREE.Euler((R2() - 0.5) * 0.4, 0, (R2() - 0.5) * 0.4)), new THREE.Vector3(1, 0.7 + R2() * 0.8, 1));
        mesh.setMatrixAt(k++, m);
      }
      mesh.count = k;
      this.root.add(mesh);
    }
    // scattered boulders
    const rock = new THREE.DodecahedronGeometry(1, 0);
    const rocks = new THREE.InstancedMesh(rock, new THREE.MeshStandardMaterial({ color: 0x7d786e, roughness: 1, flatShading: true }), 120);
    const m = new THREE.Matrix4();
    let k = 0;
    for (let i = 0; i < 400 && k < 120; i++) {
      const a = R2() * Math.PI * 2, r = 40 + R2() * 150;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = this.height(x, z);
      if (y < WATER_Y) continue;
      const sc = 0.4 + R2() * (this.mapId === 'crag' ? 2.2 : 1.1);
      m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(R2() * 3, R2() * 3, 0)), new THREE.Vector3(sc, sc * 0.7, sc));
      rocks.setMatrixAt(k++, m);
    }
    rocks.count = k;
    rocks.castShadow = rocks.receiveShadow = true;
    this.root.add(rocks);
  }

  // ------------------------------------------------------------------ public helpers
  wallTop(s, u = 0.5) {
    return wallPoint(s, u, APO, this.G + WALL_H);
  }
  wallBase(s, u = 0.5, out = 2.5) {
    const p = wallPoint(s, u, APO + out);
    p.y = this.height(p.x, p.z);
    return p;
  }
  ground(x, z) {
    return this.height(x, z);
  }
  // ------------------------------------------------------------------ sync with game
  sync(v, opts = {}) {
    this.view = v;
    // walls
    v.sectors.forEach((s, i) => this.syncWall(i, s, v));
    v.towers.forEach((t, i) => this.syncTower(i, t));
    // gate
    const gs = v.sectors.find((s) => s.gate);
    if (gs && !this.gate) this.buildGate(gs.id);
    if (this.gate) this.syncGate(v.sectors[this.gate.sector]);
    // moat fill
    v.sectors.forEach((s, i) => this.syncMoat(i, s));
    // town
    this.setTownBuildings(v.town || []);
    for (const b of v.town || []) {
      const B = this.buildings[b.id];
      if (B && b.destroyed && !B.burnt) burnDown(B, this.mats);
    }
    v.sectors.forEach((s, i) => {
      const st = this.stores[i];
      if (s.store.destroyed && !st.burnt) burnDown(st, this.mats);
    });
    // keep damage
    const kr = v.keep.hp / v.keep.max;
    this.keep.children.forEach((c, i) => {
      if (c.geometry && c.geometry.type === 'BoxGeometry' && c.position.y > 19) c.visible = i % 3 !== 0 || kr > 0.4;
    });
    // engines
    if (!opts.skipEngines) this.syncEngines(v);
    // captured walls fly the raven
    v.sectors.forEach((s, i) => {
      const w = this.walls[i];
      if (s.captured && !w.capBanner) {
        w.capBanner = this.addBanner(this.wallTop(i, 0.5), 'att', 0.9);
      }
      if (!s.captured && w.capBanner) {
        this.root.remove(w.capBanner.flag, w.capBanner.pole);
        this.flutter = this.flutter.filter((x) => x !== w.capBanner);
        w.capBanner = null;
      }
    });
  }

  syncWall(i, s, v) {
    const w = this.walls[i];
    const ratio = s.wall.hp / s.wall.max;
    const thick = 1 + (s.wall.max - 10) / 5 * 0.25;
    for (const b of w.blocks) b.scale.z = thick;
    const R2 = mulberry(100 + i);
    // damage: lower and chip blocks progressively
    w.blocks.forEach((b, k) => {
      const dmgOrder = R2();
      const missing = 1 - ratio;
      const breachBlock = s.wall.breached && k >= 4 && k <= 7;
      const isGate = this.gate && this.gate.sector === i && (k === 5 || k === 6);
      b.visible = !breachBlock && !isGate;
      const drop = Math.max(0, missing - dmgOrder * 0.8) * 0.55;
      b.scale.y = 1 - drop;
      b.position.y = (WALL_H * b.scale.y) / 2;
      const m = w.merlons[k];
      m.visible = b.visible && dmgOrder > missing * 1.4 && !isGate;
      m.position.y = WALL_H * b.scale.y + 0.55;
      const hoardOn = s.wall.hoard === 1 && s.wall.hoardHp > 0 && b.visible && !isGate;
      const machOn = s.wall.hoard === 2 && s.wall.hoardHp > 0 && b.visible && !isGate;
      w.hoard[k].visible = hoardOn && b.scale.y > 0.86;
      w.hoard[k].position.y = WALL_H + 0.55;
      w.mach[k].visible = machOn;
      w.mach[k].position.y = WALL_H * b.scale.y + 0.3;
    });
    w.rubble.visible = !!s.wall.breached;
  }

  syncTower(i, t) {
    const tw = this.towers[i];
    if (t.great && !tw.great) this.buildTowerParts(tw, true);
    const fallen = t.hp <= 0;
    const ratio = t.hp / t.max;
    tw.parts.body.visible = !fallen;
    tw.parts.stump.visible = fallen;
    if (tw.parts.roof) tw.parts.roof.visible = !fallen && ratio > 0.35;
    if (tw.parts.mang) tw.parts.mang.visible = !fallen;
    tw.parts.merl.forEach((m, k) => (m.visible = !fallen && (k / tw.parts.merl.length > (1 - ratio) * 0.8)));
    tw.fallen = fallen;
  }

  buildGate(s) {
    const M = this.mats;
    const G = this.G;
    const g = new THREE.Group();
    const c = wallPoint(s, 0.5, APO, G);
    g.position.copy(c);
    g.rotation.y = Math.atan2(Math.cos(sectorAng(s)), Math.sin(sectorAng(s)));
    // two drum towers
    for (const off of [-3.2, 3.2]) {
      const cg = new THREE.CylinderGeometry(2.3, 2.5, 10, 14);
      scaleUV(cg, 3, 2.8);
      const t = new THREE.Mesh(cg, M.wallMat);
      t.position.set(off, 5, 0.6);
      t.castShadow = true;
      g.add(t);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.8, 3.6, 14), M.slate);
      roof.position.set(off, 11.8, 0.6);
      roof.castShadow = true;
      g.add(roof);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.4, 3), M.wallMat);
    lintel.position.set(0, 7.5, 0);
    lintel.castShadow = true;
    g.add(lintel);
    const doors = new THREE.Mesh(new THREE.BoxGeometry(3.8, 5.8, 0.4), M.darkWood);
    doors.position.set(0, 2.9, 0.9);
    g.add(doors);
    const bars = new THREE.Group();
    for (let k = -3; k <= 3; k++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 5.6, 0.12), M.iron);
      bar.position.set(k * 0.6, 2.9, 0.2);
      bars.add(bar);
    }
    for (let k = 0; k < 5; k++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(4, 0.12, 0.12), M.iron);
      bar.position.set(0, 0.8 + k * 1.1, 0.2);
      bars.add(bar);
    }
    bars.visible = false;
    g.add(bars);
    // drawbridge across the moat
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.35, 8), M.wood);
    bridge.position.set(0, 0.1, 5.5);
    bridge.castShadow = bridge.receiveShadow = true;
    g.add(bridge);
    this.root.add(g);
    this.gate = { group: g, doors, bars, bridge, sector: s };
    this.addBanner(wallPoint(s, 0.5, APO, G + 12.2), 'def', 0.8);
  }

  syncGate(s) {
    const g = this.gate;
    const open = s.gateOpen;
    g.doors.visible = !open;
    g.doors.material = open ? this.mats.char : this.mats.darkWood;
    g.bars.visible = s.portcullis > 0 && !open;
    const r = s.gateMax ? s.gateHp / s.gateMax : 1;
    g.doors.rotation.z = (1 - r) * 0.06;
  }

  syncMoat(i, s) {
    if (!this.moatFill[i]) {
      if (this.terrainKinds[i] === 'cliff' || this.terrainKinds[i] === 'river') {
        this.moatFill[i] = { mesh: null };
        return;
      }
      const geo = new THREE.BoxGeometry(R * 0.9, 0.6, 6.4);
      const mat = new THREE.MeshStandardMaterial({ color: 0x5f4d30, roughness: 1 });
      const mesh = new THREE.Mesh(geo, mat);
      const c = wallPoint(i, 0.5, 31.5);
      mesh.position.copy(c);
      mesh.rotation.y = -sectorAng(i) - Math.PI / 2;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.root.add(mesh);
      // brushwood bundles on top
      const bundles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.4, 0.4, 2.4, 6).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6f5a36, roughness: 1 }), 40);
      const m4 = new THREE.Matrix4();
      const R2 = mulberry(i + 9);
      for (let k = 0; k < 40; k++) {
        m4.compose(new THREE.Vector3((R2() - 0.5) * R * 0.82, 0.35, (R2() - 0.5) * 5), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (R2() - 0.5) * 1.2), new THREE.Vector3(1, 1, 1));
        bundles.setMatrixAt(k, m4);
      }
      mesh.add(bundles);
      const outer = wallPoint(i, 0.5, 37.5);
      const top = Math.min(this.G, this.height(outer.x, outer.z)) - 0.55;
      this.moatFill[i] = { mesh, top, bottom: Math.min(top - 0.5, this.height(c.x, c.z) - 0.2) };
    }
    const mf = this.moatFill[i];
    if (!mf.mesh) return;
    const start = Math.max(0.5, s.moat.start);
    const filled = 1 - Math.max(0, s.moat.depth) / start;
    mf.mesh.visible = filled > 0.05;
    mf.mesh.position.y = mf.bottom + (mf.top - mf.bottom) * filled - 0.25;
  }

  syncEngines(v) {
    const seen = new Set();
    const bySector = {};
    for (const e of v.engines) (bySector[e.sector] ||= []).push(e);
    for (const e of v.engines) {
      seen.add(e.id);
      let E = this.engines.get(e.id);
      if (!E) {
        E = { model: makeEngine(e.type, this.mats), type: e.type };
        this.root.add(E.model);
        this.engines.set(e.id, E);
      }
      const idx = bySector[e.sector].indexOf(e);
      const p = this.enginePosFor(e, idx, bySector[e.sector].length);
      E.target = p;
      if (!E.placed) {
        E.model.position.copy(p);
        E.placed = true;
      }
      {
        const a = Math.atan2(p.z, p.x);
        E.model.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));
      }
      E.data = e;
      E.model.traverse((o) => {
        if (o.material && o.material.opacity !== undefined) o.material.transparent = e.moving > 0;
      });
    }
    for (const [id, E] of this.engines) {
      if (!seen.has(id)) {
        this.root.remove(E.model);
        this.engines.delete(id);
      }
    }
  }

  enginePosFor(e, idx, n) {
    const spread = n > 1 ? (idx - (n - 1) / 2) * 12 : 0;
    let d;
    if (e.type === 'trebuchet') d = 57;
    else if (e.type === 'mangonel') d = 46;
    else if (e.type === 'siegetower') d = [63, 50, 39, 35.4][e.step || 0];
    else {
      const s = this.view && this.view.sectors[e.sector];
      d = s && s.moat.depth <= 0.25 && s.gate ? 37.2 : 44;
    }
    let p;
    if (e.type === 'ram' || e.type === 'siegetower') {
      const u = e.type === 'ram' ? 0.5 : 0.5 + (n > 1 ? (idx - (n - 1) / 2) * 0.25 : 0);
      p = wallPoint(e.sector, e.type === 'ram' ? 0.5 : Math.min(0.85, Math.max(0.15, e.type === 'siegetower' ? 0.3 : u)), d);
    } else {
      p = polar(d / Math.cos(spread * DEG), sectorAng(e.sector) + spread * DEG);
    }
    p.y = Math.max(this.height(p.x, p.z), WATER_Y + 0.1);
    if (e.type === 'siegetower' && e.step >= 3) p.y = Math.max(p.y, this.G - 0.6);
    return p;
  }

  engineObject(id) {
    return this.engines.get(id);
  }

  // ------------------------------------------------------------------ per-frame
  update(dt, t, night) {
    this.waterUniforms.uTime.value = t;
    for (const f of this.flutter) {
      const pos = f.flag.geometry.attributes.position;
      const b = f.base;
      for (let i = 0; i < pos.count; i++) {
        const x = b[i * 3];
        const amp = (x / (1.4 * f.scale)) * 0.35 * f.scale;
        pos.setZ(i, b[i * 3 + 2] + Math.sin(t * 3.2 + f.phase + x * 2.2) * amp);
      }
      pos.needsUpdate = true;
    }
    for (const tc of this.torches) {
      if (tc.kind === 'torch') tc.mesh.visible = night > 0.3;
      else tc.mesh.material.emissiveIntensity = night * 1.6;
    }
    // ease engines toward their targets
    for (const E of this.engines.values()) {
      if (!E.target) continue;
      E.model.position.lerp(E.target, Math.min(1, dt * 1.6));
    }
  }
}

// ==================================================================== model builders
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
function mix3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function scaleUV(geo, u, v) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
}

export function makeRubble(mat, n, w, h, d) {
  const g = new THREE.Group();
  const R2 = mulberry(n * 7 + Math.round(w * 10));
  const geo = new THREE.DodecahedronGeometry(1, 0);
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(geo, mat);
    const s = 0.4 + R2() * 0.9;
    const x = (R2() - 0.5) * w;
    const z = (R2() - 0.5) * d;
    const y = h * (1 - Math.min(1, Math.abs(x) / (w / 2))) * R2();
    m.position.set(x, y, z);
    m.scale.set(s * 1.3, s, s);
    m.rotation.set(R2() * 3, R2() * 3, R2() * 3);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function makeHouse(M, w, h, d, roofKind) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M.plaster);
  body.position.y = h / 2;
  body.castShadow = body.receiveShadow = true;
  g.add(body);
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 - 0.3, 0);
  shape.lineTo(0, h * 0.75);
  shape.lineTo(w / 2 + 0.3, 0);
  shape.lineTo(-w / 2 - 0.3, 0);
  const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: d + 0.5, bevelEnabled: false });
  roofGeo.translate(0, 0, -(d + 0.5) / 2);
  const roof = new THREE.Mesh(roofGeo, roofKind === 'slate' ? M.slate : M.thatch);
  roof.position.y = h;
  roof.castShadow = true;
  g.add(roof);
  g.userData.parts = [body, roof];
  return g;
}

function burnDown(B, M) {
  B.burnt = true;
  B.group.traverse((o) => {
    if (o.isMesh) {
      o.material = M.char;
      o.scale.y *= 0.45;
    }
  });
}

function makeConeTent(mat) {
  const g = new THREE.Group();
  const c = new THREE.Mesh(new THREE.ConeGeometry(2.4, 3.6, 8, 1, true), mat);
  c.position.y = 1.8;
  c.castShadow = true;
  g.add(c);
  return g;
}

function makeRidgeTent(mat) {
  const g = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(-1.8, 0);
  shape.lineTo(0, 2.4);
  shape.lineTo(1.8, 0);
  shape.lineTo(-1.8, 0);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 4, bevelEnabled: false });
  geo.translate(0, 0, -2);
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  g.add(m);
  return g;
}

function makeCart(M) {
  const g = new THREE.Group();
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2, 0.5, 3.2), M.wood);
  bed.position.y = 1;
  bed.castShadow = true;
  g.add(bed);
  const load = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.9, 2.6), M.tent);
  load.position.y = 1.7;
  load.castShadow = true;
  g.add(load);
  for (const [x, z] of [[-1.1, -1], [1.1, -1], [-1.1, 1], [1.1, 1]]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.2, 10).rotateZ(Math.PI / 2), M.darkWood);
    w.position.set(x, 0.55, z);
    g.add(w);
  }
  return g;
}

export function makeMangonel(M) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.5, 4.2), M.wood);
  base.position.y = 0.5;
  base.castShadow = true;
  g.add(base);
  for (const x of [-1.1, 1.1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.2, 0.35), M.wood);
    post.position.set(x, 1.6, 0.6);
    post.castShadow = true;
    g.add(post);
  }
  const cross = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.35, 0.35), M.wood);
  cross.position.set(0, 2.6, 0.6);
  g.add(cross);
  const pivot = new THREE.Group();
  pivot.position.set(0, 0.9, -0.8);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 3.6), M.wood);
  arm.position.set(0, 0, 1.8);
  arm.castShadow = true;
  pivot.add(arm);
  const cup = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), M.darkWood);
  cup.rotation.x = Math.PI;
  cup.position.set(0, 0.25, 3.5);
  pivot.add(cup);
  pivot.rotation.x = -0.35;
  g.add(pivot);
  g.userData.arm = pivot;
  g.userData.armRest = -0.35;
  g.userData.armFire = 1.25;
  return g;
}

function makeTrebuchet(M) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.5, 7), M.wood);
  base.position.y = 0.4;
  base.castShadow = true;
  g.add(base);
  for (const x of [-1.6, 1.6]) {
    for (const z of [-1.8, 1.8]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 7.6, 0.4), M.wood);
      leg.position.set(x, 4, z * 0.55);
      leg.rotation.x = z > 0 ? -0.28 : 0.28;
      leg.castShadow = true;
      g.add(leg);
    }
  }
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 3.8, 8).rotateZ(Math.PI / 2), M.iron);
  axle.position.y = 7.4;
  g.add(axle);
  const pivot = new THREE.Group();
  pivot.position.y = 7.4;
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 13), M.wood);
  arm.position.z = 3;
  arm.castShadow = true;
  pivot.add(arm);
  const cw = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2, 2), M.darkWood);
  cw.position.set(0, -1.4, -3.3);
  cw.castShadow = true;
  pivot.add(cw);
  const sling = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3, 4), M.rope);
  sling.position.set(0, -1.5, 9.4);
  pivot.add(sling);
  pivot.rotation.x = 0.85;
  g.add(pivot);
  g.userData.arm = pivot;
  g.userData.armRest = 0.85;
  g.userData.armFire = -1.15;
  g.scale.setScalar(0.95);
  return g;
}

function makeSiegeTower(M) {
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(4.4, 11, 4.4, 1, 4, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = (y + 5.5) / 11;
    pos.setX(i, pos.getX(i) * (1 - t * 0.18));
    pos.setZ(i, pos.getZ(i) * (1 - t * 0.18));
  }
  geo.computeVertexNormals();
  scaleUV(geo, 1.5, 3);
  const body = new THREE.Mesh(geo, M.wood);
  body.position.y = 6.3;
  body.castShadow = body.receiveShadow = true;
  g.add(body);
  const hides = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4, 0.2), M.tent);
  hides.position.set(0, 7, 2.1);
  g.add(hides);
  const top = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.1, 4.2), M.darkWood);
  top.position.y = 12.3;
  g.add(top);
  const bridge = new THREE.Group();
  const plank = new THREE.Mesh(new THREE.BoxGeometry(3, 0.2, 4), M.wood);
  plank.position.set(0, 2, 0);
  bridge.add(plank);
  bridge.position.set(0, 9.2, 1.9);
  bridge.rotation.x = -1.4;
  g.add(bridge);
  g.userData.bridge = bridge;
  for (const [x, z] of [[-2.2, -1.6], [2.2, -1.6], [-2.2, 1.6], [2.2, 1.6]]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.4, 12).rotateZ(Math.PI / 2), M.darkWood);
    w.position.set(x, 0.8, z);
    g.add(w);
  }
  return g;
}

function makeRam(M) {
  const g = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(-1.8, 0);
  shape.lineTo(0, 2.2);
  shape.lineTo(1.8, 0);
  shape.lineTo(-1.8, 0);
  const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: 6, bevelEnabled: false });
  roofGeo.translate(0, 0, -3);
  const roof = new THREE.Mesh(roofGeo, M.tent);
  roof.position.y = 1.8;
  roof.castShadow = true;
  g.add(roof);
  for (const x of [-1.6, 1.6]) for (const z of [-2.6, 2.6]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.9, 0.25), M.wood);
    p.position.set(x, 0.95, z);
    g.add(p);
  }
  const log = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.4, 7, 10).rotateX(Math.PI / 2), M.darkWood);
  log.position.set(0, 1.2, 0.6);
  log.castShadow = true;
  g.add(log);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.8, 8).rotateX(Math.PI / 2), M.iron);
  head.position.set(0, 1.2, 4.4);
  g.add(head);
  g.userData.log = log;
  g.userData.head = head;
  return g;
}

export function makeEngine(type, M) {
  if (type === 'trebuchet') return makeTrebuchet(M);
  if (type === 'mangonel') return makeMangonel(M);
  if (type === 'siegetower') return makeSiegeTower(M);
  return makeRam(M);
}
