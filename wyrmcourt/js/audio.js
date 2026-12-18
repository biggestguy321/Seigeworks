// Small synthesized sound effects (WebAudio, no files).
let ctx = null, master = null, noiseBuf = null;
let enabled = true;

function ensure() {
  if (!enabled) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 3;
    master.connect(comp); comp.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1.0, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function env(g, t, a, peak, dec, sustain = 0.0001) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(sustain, t + a + dec);
}
function tone(type, f0, f1, t, dur, peak, dest = master) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t);
  if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  env(g, t, 0.005, peak, dur);
  o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
}
function noise(t, dur, peak, filterType, f0, f1, q = 1, dest = master) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = filterType; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t); if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain(); env(g, t, 0.004, peak, dur);
  s.connect(f); f.connect(g); g.connect(dest); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
}

const SOUNDS = {
  select(t) { tone('sine', 880, 1100, t, 0.06, 0.05); },
  setdown(t) {                       // stone on stone
    tone('sine', 150, 70, t, 0.12, 0.35);
    noise(t, 0.06, 0.25, 'bandpass', 2400, 900, 1.2);
    tone('triangle', 520, 380, t, 0.05, 0.06);
  },
  capture(t) {                       // crunch + low thud
    noise(t, 0.28, 0.5, 'bandpass', 1800, 300, 0.8);
    noise(t + 0.03, 0.18, 0.3, 'highpass', 3000, 1500, 0.7);
    tone('sine', 110, 45, t, 0.3, 0.45);
  },
  arrow(t) {                         // twang + whoosh
    tone('triangle', 330, 300, t, 0.14, 0.18);
    tone('sine', 660, 640, t, 0.08, 0.06);
    noise(t + 0.02, 0.24, 0.22, 'bandpass', 900, 3500, 2.5);
  },
  bolt(t) {                          // electric zap
    const g = ctx.createGain(); g.connect(master);
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(1400, t); o.frequency.exponentialRampToValueAtTime(90, t + 0.32);
    const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 55; lg.gain.value = 400;
    lfo.connect(lg); lg.connect(o.frequency);
    env(g, t, 0.004, 0.16, 0.34);
    o.connect(g); o.start(t); o.stop(t + 0.4); lfo.start(t); lfo.stop(t + 0.4);
    noise(t, 0.35, 0.3, 'highpass', 4000, 1200, 0.6);
    tone('sine', 70, 40, t + 0.05, 0.4, 0.35);
  },
  swap(t) {                          // shimmer glide
    tone('sine', 520, 1040, t, 0.35, 0.12);
    tone('sine', 780, 1560, t + 0.06, 0.35, 0.08);
    tone('sine', 1300, 650, t + 0.2, 0.35, 0.07);
    noise(t, 0.4, 0.06, 'bandpass', 6000, 9000, 4);
  },
  wings(t) {
    for (let i = 0; i < 3; i++) noise(t + i * 0.14, 0.1, 0.12, 'lowpass', 900, 300, 0.7);
  },
  promote(t) {
    [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, t + i * 0.07, 0.3, 0.1));
  },
  check(t) {                         // two-tone bell
    tone('sine', 880, 870, t, 0.6, 0.16);
    tone('sine', 1320, 1310, t, 0.4, 0.07);
    tone('sine', 660, 655, t + 0.16, 0.7, 0.13);
  },
  checkmate(t) {                     // low gong + minor chord
    tone('sine', 98, 92, t, 2.2, 0.4);
    tone('sine', 196, 190, t, 1.6, 0.14);
    [220, 261.6, 329.6].forEach((f, i) => tone('triangle', f, f * 0.99, t + 0.25 + i * 0.12, 1.6, 0.08));
    noise(t, 0.5, 0.15, 'lowpass', 600, 120, 0.5);
  },
  win(t) { [392, 523, 659, 784].forEach((f, i) => tone('triangle', f, f, t + i * 0.11, 0.7, 0.1)); },
  tick(t) { tone('square', 1800, 1800, t, 0.02, 0.025); },
};

export function play(name, delay = 0) {
  const c = ensure();
  if (!c || !SOUNDS[name]) return;
  try { SOUNDS[name](c.currentTime + 0.01 + delay); } catch (e) { /* audio is best-effort */ }
}
export function setEnabled(on) { enabled = !!on; if (!on && ctx) ctx.suspend(); if (on && ctx) ctx.resume(); }
export function isEnabled() { return enabled; }
/** Call from a user gesture so browsers allow audio later. */
export function unlock() { if (enabled) ensure(); }
