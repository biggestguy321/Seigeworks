// Sky dome, sun and moon, fog and the day/night/weather mood.
import * as THREE from 'three';

const SKY_V = `varying vec3 vDir; void main(){ vDir = normalize((modelMatrix*vec4(position,1.0)).xyz - cameraPosition); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position.z = gl_Position.w; }`;
const SKY_F = `
uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uNight; uniform float uCloud; uniform float uTime;
varying vec3 vDir;
float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec3 x){ vec3 i=floor(x); vec3 f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(hash(i+vec3(0,0,0)),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
void main(){
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.55, h));
  col = mix(uGround, col, smoothstep(-0.12, 0.02, h));
  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunCol * (pow(sd, 900.0) * 6.0 + pow(sd, 14.0) * 0.28 + pow(sd, 3.0) * 0.08);
  // clouds
  vec2 uv = d.xz / max(0.08, d.y) * 0.9;
  float c = noise(vec3(uv*1.4, uTime*0.02)) * 0.6 + noise(vec3(uv*3.1, uTime*0.03)) * 0.3 + noise(vec3(uv*7.0, 1.0))*0.1;
  c = smoothstep(0.55 - uCloud*0.4, 0.95, c) * smoothstep(0.0, 0.18, h);
  vec3 cloudCol = mix(vec3(0.95,0.93,0.9), vec3(0.12,0.14,0.2), uNight) * (0.7 + 0.3*pow(sd,4.0));
  col = mix(col, cloudCol, c * (0.55 + uCloud*0.4));
  // stars
  if (uNight > 0.01 && h > 0.0) {
    vec3 p = floor(d * 380.0);
    float s = hash(p);
    float star = step(0.9965, s) * (0.6 + 0.4*sin(uTime*2.0 + s*90.0));
    col += vec3(star) * uNight * (1.0 - c) * smoothstep(0.0, 0.2, h);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const lerpC = (a, b, t) => a.clone().lerp(b, t);

const MOODS = {
  day: { top: 0x3f74b5, horizon: 0xc4d6e6, ground: 0x6c7468, sun: 0xfff0d2, sunI: 2.8, hemiS: 0xb4cde6, hemiG: 0x55452f, hemiI: 0.7, fog: 0xb6c6d4, elev: 40, az: 140, exposure: 0.92 },
  dusk: { top: 0x2c3e6a, horizon: 0xf0a070, ground: 0x4a3c34, sun: 0xffa060, sunI: 1.6, hemiS: 0xd79870, hemiG: 0x3a2a20, hemiI: 0.6, fog: 0xc98d6c, elev: 6, az: 250, exposure: 1.0 },
  night: { top: 0x0a1024, horizon: 0x2a3a5c, ground: 0x0d0f14, sun: 0xb0c6ff, sunI: 1.5, hemiS: 0x5a6f9e, hemiG: 0x231c16, hemiI: 1.15, fog: 0x24324f, elev: 44, az: 210, exposure: 1.25 },
};

export class Sky {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.uniforms = {
      uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uNight: { value: 0 }, uCloud: { value: 0.2 }, uTime: { value: 0 },
    };
    const dome = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({ vertexShader: SKY_V, fragmentShader: SKY_F, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false }));
    dome.renderOrder = -1;
    dome.frustumCulled = false;
    scene.add(dome);
    this.dome = dome;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envDome = new THREE.Mesh(dome.geometry, dome.material);
    this.envScene.add(this.envDome);
    this.envDirty = true;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    const c = this.sun.shadow.camera;
    c.left = -110;
    c.right = 110;
    c.top = 110;
    c.bottom = -110;
    c.near = 10;
    c.far = 420;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.radius = 3;
    this.sun.shadow.normalBias = 0.6;
    scene.add(this.sun);
    scene.add(this.sun.target);
    scene.fog = new THREE.FogExp2(0xb9c8d4, 0.0042);
    this.cur = this.blend('day', 'clear');
    this.target = this.cur;
    this.t = 1;
    this.flash = 0;
    this.apply(this.cur);
  }

  blend(phase, weather) {
    const m = { ...MOODS[phase === 'night' ? 'night' : phase === 'dusk' ? 'dusk' : 'day'] };
    const o = {
      top: new THREE.Color(m.top), horizon: new THREE.Color(m.horizon), ground: new THREE.Color(m.ground), sun: new THREE.Color(m.sun),
      sunI: m.sunI, hemiS: new THREE.Color(m.hemiS), hemiG: new THREE.Color(m.hemiG), hemiI: m.hemiI, fog: new THREE.Color(m.fog),
      elev: m.elev, az: m.az, exposure: m.exposure, night: phase === 'night' ? 1 : 0, cloud: 0.25, fogD: phase === 'night' ? 0.0045 : 0.0026,
    };
    const grey = new THREE.Color(phase === 'night' ? 0x1a1e26 : 0x7d858c);
    if (weather === 'rain' || weather === 'storm') {
      o.top.lerp(grey, 0.75);
      o.horizon.lerp(grey, 0.7);
      o.fog.lerp(grey, 0.7);
      o.sunI *= 0.35;
      o.hemiI *= 0.85;
      o.cloud = weather === 'storm' ? 1 : 0.85;
      o.fogD = weather === 'storm' ? 0.0062 : 0.0046;
    } else if (weather === 'fog') {
      o.fog.lerp(new THREE.Color(phase === 'night' ? 0x2a3040 : 0xaeb5b4), 0.8);
      o.horizon.copy(o.fog);
      o.sunI *= 0.5;
      o.cloud = 0.5;
      o.fogD = 0.0115;
    } else if (weather === 'wind') {
      o.cloud = 0.55;
    }
    // the lower sky melts into the fog so the edge of the world never shows
    o.ground = o.fog.clone();
    o.horizon.lerp(o.fog, weather === 'fog' ? 1 : 0.4);
    return o;
  }

  setMood(phase, weather, seconds = 3) {
    this.phase = phase === 'dusk' ? this.phase : phase;
    this.from = this.snapshot();
    this.target = this.blend(phase, weather);
    this.t = 0;
    this.dur = seconds;
    this.weather = weather;
  }

  snapshot() {
    const c = this.cur;
    return { ...c, top: c.top.clone(), horizon: c.horizon.clone(), ground: c.ground.clone(), sun: c.sun.clone(), hemiS: c.hemiS.clone(), hemiG: c.hemiG.clone(), fog: c.fog.clone() };
  }

  apply(o) {
    const u = this.uniforms;
    u.uTop.value.copy(o.top);
    u.uHorizon.value.copy(o.horizon);
    u.uGround.value.copy(o.ground);
    u.uNight.value = o.night;
    u.uCloud.value = o.cloud;
    const el = (o.elev * Math.PI) / 180, az = (o.az * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    u.uSunDir.value.copy(dir);
    u.uSunCol.value.copy(o.sun).multiplyScalar(o.night ? 0.4 : 1);
    this.sun.position.copy(dir).multiplyScalar(220);
    this.sun.color.copy(o.sun);
    this.sun.intensity = o.sunI + this.flash * 6;
    this.hemi.color.copy(o.hemiS);
    this.hemi.groundColor.copy(o.hemiG);
    this.hemi.intensity = o.hemiI + this.flash * 2;
    this.scene.fog.color.copy(o.fog);
    this.scene.fog.density = o.fogD;
    this.renderer.toneMappingExposure = o.exposure;
  }

  refreshEnv() {
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 1, 2000);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.55;
    this.envDirty = false;
  }

  get night() {
    return this.cur.night;
  }

  update(dt, time) {
    this.uniforms.uTime.value = time;
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / this.dur);
      const k = this.t * this.t * (3 - 2 * this.t);
      const a = this.from, b = this.target;
      this.cur = {
        top: lerpC(a.top, b.top, k), horizon: lerpC(a.horizon, b.horizon, k), ground: lerpC(a.ground, b.ground, k), sun: lerpC(a.sun, b.sun, k),
        sunI: a.sunI + (b.sunI - a.sunI) * k, hemiS: lerpC(a.hemiS, b.hemiS, k), hemiG: lerpC(a.hemiG, b.hemiG, k), hemiI: a.hemiI + (b.hemiI - a.hemiI) * k,
        fog: lerpC(a.fog, b.fog, k), elev: a.elev + (b.elev - a.elev) * k, az: a.az + (b.az - a.az) * k, exposure: a.exposure + (b.exposure - a.exposure) * k,
        night: a.night + (b.night - a.night) * k, cloud: a.cloud + (b.cloud - a.cloud) * k, fogD: a.fogD + (b.fogD - a.fogD) * k,
      };
      if (this.t >= 1) this.envDirty = true;
    }
    if (this.envDirty) {
      this.apply(this.cur);
      this.refreshEnv();
    }
    if (this.weather === 'storm' && Math.random() < dt * 0.25) this.flash = 1;
    this.flash = Math.max(0, this.flash - dt * 5);
    this.apply(this.cur);
  }
}
