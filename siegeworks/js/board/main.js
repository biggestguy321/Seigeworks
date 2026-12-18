// The laptop: referee, lobby and the big shared screen.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { World } from './world.js';
import { FX } from './fx.js';
import { Troops } from './troops.js';
import { Sky } from './sky.js';
import { Director } from './director.js';
import { Audio } from './audio.js';
import { GameHost } from '../net/host.js';
import { makeCode } from '../net/transport.js';
import { createGame, viewFor, MAPS, WEATHER, COMMANDERS, SECTOR_NAMES } from '../engine/index.js';
import { icon } from '../shared/icons.js';
import { castleMapSVG } from '../shared/castlemap.js';
import qrcode from '../../vendor/qrcode.js';

const qs = new URLSearchParams(location.search);
const MODE = qs.get('local') ? 'local' : 'peer';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (s) => document.querySelector(s);

// ---------------------------------------------------------------- renderer
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const DPR = Math.min(window.devicePixelRatio || 1, qs.get('dpr') ? +qs.get('dpr') : 1.75);
renderer.setPixelRatio(DPR);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 2400);
camera.position.set(90, 60, 110);
const rt = new THREE.WebGLRenderTarget(innerWidth * DPR, innerHeight * DPR, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
const renderPass = new RenderPass(new THREE.Scene(), camera);
composer.addPass(renderPass);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.42, 0.5, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const controls = new OrbitControls(camera, canvas);
controls.enabled = false;
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 25;
controls.maxDistance = 260;

// ---------------------------------------------------------------- scene state
const audio = new Audio();
const G = { scene: null, sky: null, world: null, fx: null, troops: null, director: null, mapId: null, lastView: null };
const UI = { tactical: false, free: false, speed: 1, caption: null, captionKind: null, log: [], captionTimer: null };

function buildScene(mapId, view) {
  const scene = new THREE.Scene();
  const sky = new Sky(scene, renderer);
  const world = new World(scene, mapId);
  const fx = new FX(scene, world);
  const troops = new Troops(scene, world);
  const director = new Director({ camera, world, fx, troops, sky, onCaption, audio });
  if (G.director) {
    director.pos.copy(G.director.pos);
    director.target.copy(G.director.target);
    director.orbitA = G.director.orbitA;
  }
  Object.assign(G, { scene, sky, world, fx, troops, director, mapId });
  renderPass.scene = scene;
  world.sync(view);
  troops.sync(view);
  director.syncFires(view);
  sky.setMood(view.phase === 'night' ? 'night' : 'day', view.weather, 0.01);
  G.lastView = view;
  fx.setScale(innerHeight * DPR * 1.2);
  director.speed = UI.speed;
}

function lobbyView(map) {
  const v = viewFor(createGame({ map }, 'lobby'), 'public');
  v.weather = 'clear';
  return v;
}

// ---------------------------------------------------------------- host
let host = null;
const saved = GameHost.loadSave();

function startHost(restore) {
  if (host) {
    try {
      host.net.close();
    } catch (e) {}
    clearInterval(host.tick);
  }
  const code = restore ? restore.code : makeCode();
  host = new GameHost({ code, mode: MODE, restore });
  host.on('update', onHostUpdate);
  host.on('reveal', onReveal);
  host.on('tick', tickHUD);
  if (restore) {
    buildScene(restore.state.mapId, viewFor(restore.state, 'public'));
  }
  render();
}

function onHostUpdate() {
  const v = host.publicView();
  if (!v) {
    if (G.mapId !== host.lobby.map) buildScene(host.lobby.map, lobbyView(host.lobby.map));
  } else {
    if (G.mapId !== v.mapId) buildScene(v.mapId, v);
    else if (!G.director.final && host.stage !== 'reveal') {
      // between reveals, keep the scene in step (setup finished, engines placed, etc.)
      if (G.sky.weather !== v.weather || G.sky.phase !== v.phase) G.sky.setMood(v.phase === 'night' ? 'night' : 'day', v.weather, 2);
      G.world.sync(v);
      G.troops.sync(v);
      G.director.syncFires(v);
      G.lastView = v;
    }
  }
  render();
}

function onReveal(events, finalView) {
  const prev = G.lastView || finalView;
  UI.log = [];
  G.director.play(events, prev, finalView, () => {
    G.lastView = finalView;
    host.finishReveal();
  });
  render();
}

function onCaption(text, kind) {
  if (kind === 'phase' || kind === 'dawn') setTimeout(render, 0);
  UI.caption = text;
  UI.captionKind = kind;
  if (text && kind !== 'phase' && kind !== 'dawn') {
    UI.log.unshift(text);
    UI.log = UI.log.slice(0, 7);
  }
  clearTimeout(UI.captionTimer);
  if (text && (kind === 'phase' || kind === 'dawn')) UI.captionTimer = setTimeout(() => {
    if (UI.caption === text) {
      UI.caption = null;
      renderCaption();
    }
  }, 2200 / UI.speed);
  renderCaption();
  renderLog();
}

// ---------------------------------------------------------------- HUD
function phoneURL(role) {
  const u = new URL('play.html', location.href);
  u.searchParams.set('code', host.code);
  u.searchParams.set('role', role);
  if (MODE === 'local') u.searchParams.set('local', '1');
  return u.toString();
}

function qrSVG(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

function render() {
  const hud = $('#hud');
  const ov = $('#overlay');
  if (!host) return;
  const stage = host.stage;
  let o = '';
  if (host.netStatus === 'error') o += `<div class="netwarn">${esc(host.netError)}</div>`;
  else if (host.netWarn && host.netStatus !== 'ready') o += `<div class="netwarn">${esc(host.netWarn)}</div>`;
  if (stage === 'lobby') {
    hud.innerHTML = '';
    ov.innerHTML = o + lobbyHTML();
    return;
  }
  let v = host.publicView();
  // while the story plays, show the phase being told, not the one that follows
  if (stage === 'reveal' && G.director.prev) v = { ...v, day: G.director.shownDay ?? G.director.prev.day, phase: G.director.shownPhase ?? G.director.prev.phase, weather: G.director.shownWeather ?? G.director.prev.weather, forecast: G.director.prev.forecast };
  hud.innerHTML = topbarHTML(v) + `<div class="caption hide" id="caption"></div><div class="log" id="log"></div>` + bottomHTML(v, stage);
  if (stage === 'setup') o += setupHTML();
  if (stage === 'over' && !G.director.final) o += overHTML(v);
  if (UI.tactical) o += tacticalHTML(v);
  ov.innerHTML = o;
  renderCaption();
  renderLog();
}

function topbarHTML(v) {
  const L = host.lobbyInfo();
  const s = L.seats;
  const statusOf = (r) => {
    if (host.stage === 'setup') return host.state.setupDone[r] ? ['ready', 'Ready'] : ['thinking', 'Setting up'];
    if (host.stage === 'planning') return v.locked[r] ? ['ready', 'Orders locked'] : ['thinking', 'Giving orders'];
    if (host.stage === 'reveal') return ['', 'Watching'];
    return ['', ''];
  };
  const side = (r) => {
    const seat = s[r];
    const [cls, txt] = statusOf(r);
    const cmd = host.state && host.state[r] ? COMMANDERS[r][host.state[r].commander] : null;
    const mor = v.morale[r];
    const conn = seat.connected || seat.bot ? '' : ' (phone disconnected)';
    return `<div class="side ${r}">
      ${r === 'att' ? `<div class="shield">${icon('trebuchet')}</div>` : ''}
      <div><div class="who">${esc(seat.name || (r === 'att' ? 'Attacker' : 'Defender'))}</div>
      <div class="sub">${cmd ? `${esc(cmd.name)}, ${esc(cmd.title)}` : r === 'att' ? 'Attacker' : 'Defender'}${conn}</div>
      <div class="morale" title="Morale ${mor}"><i style="width:${mor}%"></i></div>
      <div class="status ${cls}"><span class="dot"></span>${txt}</div></div>
      ${r === 'def' ? `<div class="shield">${icon('keep')}</div>` : ''}
    </div>`;
  };
  const X = host.state.reliefDay;
  const due = v.reliefDay;
  const candles = [];
  for (let d = 1; d <= X; d++) {
    let cls = 'candle';
    if (d > due) cls += ' cut';
    else if (d < v.day) cls += ' spent';
    else if (d === v.day) cls += ' now';
    if (d === due) cls += ' relief-day';
    candles.push(`<span class="${cls}" title="Day ${d}"></span>`);
  }
  return `<div class="topbar">${side('att')}
    <div class="relief"><div class="lbl">Relief arrives on <b>day ${due}</b>${v.reliefShift ? `, ${v.reliefShift} day${v.reliefShift > 1 ? 's' : ''} early` : ''}</div><div class="candles">${candles.join('')}</div><div class="daynum">Day <span class="num">${v.day}</span></div></div>
    ${side('def')}</div>`;
}

function bottomHTML(v, stage) {
  const W = WEATHER[v.weather];
  const clock = host.deadline ? clockText() : '';
  let mid = '';
  if (stage === 'planning') {
    const both = v.locked.att && v.locked.def;
    mid = `<div class="waiting">${icon('scroll')}${both ? 'Both commanders are ready.' : 'The commanders are giving orders on their phones.'}</div>`;
  }
  return `<div class="phasecard"><span class="big">${v.day}</span><div><div class="t">${v.phase === 'day' ? 'Day' : 'Night'}${clock ? `<span class="clock" id="clock">${clock}</span>` : ''}</div><div class="s">${W.name}. Forecast for tomorrow: ${WEATHER[v.forecast].name.toLowerCase()}.</div></div></div>
    ${mid}
    <div class="controls">
      ${stage === 'reveal' ? `<button class="ctl" data-act="skip">${icon('close')}Skip</button><button class="ctl ${UI.speed > 1 ? 'on' : ''}" data-act="speed">${UI.speed > 1 ? '2\u00d7 speed' : '1\u00d7 speed'}</button>` : ''}
      <button class="ctl ${UI.tactical ? 'on' : ''}" data-act="tactical">${icon('scroll')}Map</button>
      <button class="ctl ${UI.free ? 'on' : ''}" data-act="free">${icon('eye')}${UI.free ? 'Free camera' : 'Auto camera'}</button>
      <button class="ctl ${audio.muted ? '' : 'on'}" data-act="mute" aria-label="${audio.muted ? 'Sound off' : 'Sound on'}">${icon(audio.muted ? 'minus' : 'horn')}</button>
      <button class="ctl" data-act="full" aria-label="Full screen">${icon('plus')}</button>
    </div>`;
}

function clockText() {
  const left = Math.max(0, host.deadline - Date.now());
  const s = Math.ceil(left / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function tickHUD() {
  const el = $('#clock');
  if (el && host.deadline) {
    el.textContent = clockText();
    el.classList.toggle('low', host.deadline - Date.now() < 15000);
  }
}

function renderCaption() {
  const el = $('#caption');
  if (!el) return;
  if (!UI.caption) {
    el.classList.add('hide');
    return;
  }
  const big = UI.captionKind === 'phase' || UI.captionKind === 'dawn';
  el.className = 'caption' + (big ? ' big' : UI.captionKind === 'victory' ? ' victory' : '');
  el.innerHTML = big ? esc(UI.caption).replace(/(\d+)/g, '<span class="num">$1</span>') : esc(UI.caption);
}

function renderLog() {
  const el = $('#log');
  if (!el) return;
  el.innerHTML = UI.log.slice(1).map((t) => `<div>${esc(t)}</div>`).join('');
}

function lobbyHTML() {
  const L = host.lobbyInfo();
  const maps = Object.entries(MAPS).map(([k, m]) => `<button class="mapcard ${L.map === k ? 'on' : ''}" data-act="map" data-map="${k}"><div class="mn">${esc(m.name)}</div><div class="mb">${esc(m.blurb)}</div><div class="mr">Relief on day ${m.relief}</div></button>`).join('');
  const timers = [[0, 'Off'], [60, '1 min'], [90, '1\u00bd min'], [120, '2 min'], [180, '3 min']].map(([s, l]) => `<button class="${L.timer === s ? 'on' : ''}" data-act="timer" data-s="${s}">${l}</button>`).join('');
  const seat = (r) => {
    const s = L.seats[r];
    const url = phoneURL(r);
    return `<div class="seat ${r}">
      <div class="st">${r === 'att' ? 'Attack' : 'Defend'}</div>
      <div class="sd">Scan this with the ${r === 'att' ? 'attacker\u2019s' : 'defender\u2019s'} phone.</div>
      <div class="qr">${qrSVG(url)}</div>
      <div class="who ${s.connected || s.bot ? 'on' : ''}"><span class="dot"></span>${s.bot ? 'The computer plays this side' : s.connected ? esc(s.name) + ' is here' : 'Waiting for a phone'}</div>
      <div class="link">or open <a href="${esc(url)}" target="_blank" rel="noopener">${esc(url.replace(/^https?:\/\//, ''))}</a></div>
      <button class="bot ${s.bot ? 'on' : ''}" data-act="bot" data-r="${r}"><span class="box"></span>Let the computer play</button>
    </div>`;
  };
  return `<div class="lobby">
    <div>
      <h1>Siegeworks</h1>
      <p class="tag">Two players and one castle under siege. Each player gives secret orders on their phone, and this screen shows what happens.</p>
      <h3>Map</h3><div class="maps">${maps}</div>
      <h3>Time limit for orders each phase</h3><div class="seg">${timers}</div>
      <h3>Game code</h3><div class="codebig">${esc(host.code)}</div>
      <div class="small">Phones on the same Wi\u2011Fi work best.${MODE === 'local' ? ' Testing mode: phones must be tabs in this browser.' : ''}</div>
      <button class="begin" data-act="start" ${host.canStart() ? '' : 'disabled'}>${icon('banner')}${host.canStart() ? 'Begin the siege' : 'Waiting for both players'}</button>
      ${saved && !host.state ? `<div><button class="resume" data-act="resume">Resume the siege from ${new Date(saved.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}, day ${saved.state.day}</button></div>` : ''}
    </div>
    <div class="seats">${seat('att')}${seat('def')}</div>
  </div>`;
}

function setupHTML() {
  const d = host.state.setupDone;
  return `<div class="center"><div><h2>Setting up</h2><p>The attacker is choosing an army and placing siege engines. The defender is strengthening the castle and hiding the granary, well and postern.</p>
    <div class="pills"><span class="pill">${icon(d.att ? 'check' : 'hourglass')}Attacker ${d.att ? 'ready' : 'setting up'}</span><span class="pill">${icon(d.def ? 'check' : 'hourglass')}Defender ${d.def ? 'ready' : 'setting up'}</span></div></div></div>`;
}

function overHTML(v) {
  const w = v.winner;
  const L = host.lobbyInfo();
  const name = L.seats[w].name || (w === 'att' ? 'The attacker' : 'The defender');
  return `<div class="center over"><div><h2 class="${w}">${w === 'att' ? 'The castle falls' : 'The castle stands'}</h2>
    <p>${esc(v.winReason)} ${esc(name)} wins on day ${v.day}.</p>
    <p class="small">${v.sectors.filter((s) => s.captured).length} wall${v.sectors.filter((s) => s.captured).length === 1 ? '' : 's'} taken. The keep has ${Math.ceil(v.keep.hp)} of ${v.keep.max} strength left.</p>
    <button class="begin" data-act="again">${icon('banner')}New siege</button></div></div>`;
}

function tacticalHTML(v) {
  return `<div class="tactical" data-act="tactical"><div class="legend">
      <b>What both players can see</b><br>
      Walls change colour as they are damaged. The marks on each wall show roughly how many defenders seem to be there. Brown bands are dry moats and blue ones hold water. Orange marks are the attacker\u2019s engines and fires.<br><br>
      ${v.sectors.map((s, i) => `<b>${SECTOR_NAMES[i]} wall</b>: ${Math.ceil(s.wall.hp)} of ${s.wall.max}${s.wall.breached ? ', breached' : ''}${s.captured ? ', held by the attacker' : ''}`).join('<br>')}<br><br>
      <b>Keep</b>: ${Math.ceil(v.keep.hp)} of ${v.keep.max}.
    </div><div class="frame board-map">${castleMapSVG(v, { role: 'public' })}</div></div>`;
}

// ---------------------------------------------------------------- input
let wake = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wake && document.visibilityState === 'visible') {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => (wake = null));
    }
  } catch (e) {}
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('pointerdown', () => {
  audio.start();
  keepAwake();
});
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  if (act === 'map') host.setMap(el.dataset.map);
  else if (act === 'timer') host.setTimer(+el.dataset.s);
  else if (act === 'bot') host.setBot(el.dataset.r, !host.lobby.seats[el.dataset.r].bot);
  else if (act === 'start') host.start();
  else if (act === 'resume') startHost(saved);
  else if (act === 'again') {
    host.newGame();
    buildScene(host.lobby.map, lobbyView(host.lobby.map));
  } else if (act === 'skip') G.director.skip();
  else if (act === 'speed') {
    UI.speed = UI.speed > 1 ? 1 : 2;
    G.director.speed = UI.speed;
  } else if (act === 'tactical') UI.tactical = !UI.tactical;
  else if (act === 'free') {
    UI.free = !UI.free;
    G.director.free = UI.free;
    controls.enabled = UI.free;
    if (UI.free) controls.target.copy(G.director.target);
  } else if (act === 'mute') {
    audio.start();
    audio.setMuted(!audio.muted);
  } else if (act === 'full') {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen();
  }
  render();
});

document.addEventListener('keydown', (e) => {
  if (!host || host.stage === 'lobby') return;
  const map = { t: 'tactical', m: 'tactical', f: 'free', ' ': 'skip', 2: 'speed' };
  const act = map[e.key.toLowerCase()];
  if (!act) return;
  if (act === 'skip' && host.stage !== 'reveal') return;
  e.preventDefault();
  const fake = document.createElement('button');
  fake.dataset.act = act;
  document.body.appendChild(fake);
  fake.click();
  fake.remove();
});

document.addEventListener('visibilitychange', () => {
  // never leave the phones waiting on a hidden board
  if (document.hidden && G.director && G.director.final) G.director.skip();
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  if (G.fx) G.fx.setScale(innerHeight * DPR * 1.2);
});

// ---------------------------------------------------------------- loop
let last = performance.now();
let time = 0;
let paused = false;
function frame() {
  if (paused) return;
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;
  step(dt);
  composer.render();
  requestAnimationFrame(frame);
}

function step(dt) {
  if (!G.director) return;
  const sdt = G.director.update(dt);
  if (G.director.final && host) host.revealPing();
  G.sky.update(dt, time);
  G.world.update(sdt, time, G.sky.night);
  G.fx.setLight(1 - G.sky.night * 0.72);
  G.fx.update(sdt, time, G.sky.weather || 'clear', G.director.target);
  G.troops.update(sdt, time);
  if (UI.free) controls.update();
}

// test hooks (used by automated screenshots)
window.__board = {
  G, UI, host: () => host, renderer, composer, camera,
  stop() {
    paused = true;
  },
  advance(seconds, fps = 30) {
    for (let i = 0; i < seconds * fps; i++) {
      time += 1 / fps;
      step(1 / fps);
    }
    composer.render();
  },
  advanceNoRender(seconds, fps = 30) {
    for (let i = 0; i < seconds * fps; i++) {
      time += 1 / fps;
      step(1 / fps);
    }
  },
  render() {
    composer.render();
  },
};

buildScene('greenmoor', lobbyView('greenmoor'));
startHost(null);
if (!qs.get('still')) requestAnimationFrame(frame);
