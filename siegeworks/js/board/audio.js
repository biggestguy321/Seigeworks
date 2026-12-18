// Small synthesised soundscape for the board. Everything is generated with
// WebAudio, so there are no sound files. Starts on the first click.
export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  start() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.ambience();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.1);
  }

  noise(dur, { type = 'lowpass', f0 = 800, f1 = 200, q = 0.7, gain = 0.5, attack = 0.005, when = 0 } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  tone(freq, dur, { type = 'sine', gain = 0.3, attack = 0.01, when = 0, slide = 1 } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  ambience() {
    // a low wind bed that never stops
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 400;
    f.Q.value = 0.4;
    const g = this.ctx.createGain();
    g.gain.value = 0.035;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lg = this.ctx.createGain();
    lg.gain.value = 180;
    lfo.connect(lg);
    lg.connect(f.frequency);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start();
    lfo.start();
    this.wind = g;
  }

  launch(big) {
    this.noise(big ? 1.1 : 0.6, { type: 'bandpass', f0: 300, f1: 1400, q: 1.2, gain: 0.25, attack: 0.15 });
    this.tone(big ? 70 : 110, 0.35, { type: 'triangle', gain: 0.35, slide: 0.6 });
  }
  impact(big = true) {
    this.tone(big ? 55 : 80, 0.7, { gain: 0.8, slide: 0.5 });
    this.noise(big ? 1.4 : 0.7, { f0: 2400, f1: 120, gain: big ? 0.7 : 0.4 });
    this.noise(0.25, { type: 'highpass', f0: 3000, f1: 1500, gain: 0.15, when: 0.05 });
  }
  thud() {
    this.tone(62, 0.4, { gain: 0.6, slide: 0.7 });
    this.noise(0.35, { f0: 900, f1: 100, gain: 0.35 });
  }
  collapse() {
    this.tone(38, 3, { gain: 0.9, slide: 0.6, attack: 0.05 });
    this.noise(3.5, { f0: 1500, f1: 60, gain: 0.9, attack: 0.05 });
    for (let i = 0; i < 8; i++) this.noise(0.4, { f0: 1200, f1: 200, gain: 0.3, when: 0.3 + Math.random() * 2 });
  }
  arrows() {
    for (let i = 0; i < 6; i++) this.noise(0.5, { type: 'bandpass', f0: 3500, f1: 1800, q: 2, gain: 0.08, attack: 0.08, when: i * 0.05 });
  }
  roar(dur = 3, gain = 0.25) {
    this.noise(dur, { type: 'bandpass', f0: 500, f1: 700, q: 0.8, gain, attack: 0.6 });
    this.noise(dur * 0.8, { type: 'bandpass', f0: 900, f1: 600, q: 1.5, gain: gain * 0.5, attack: 0.4, when: 0.3 });
  }
  horn(low = false) {
    const base = low ? 98 : 131;
    for (const [m, w] of [[1, 0], [1.5, 0.55]]) {
      this.tone(base * m, 0.9, { type: 'sawtooth', gain: 0.07, attack: 0.08, when: w });
      this.tone(base * m * 2, 0.9, { type: 'sine', gain: 0.04, attack: 0.08, when: w });
    }
  }
  bell() {
    for (const [f, g] of [[392, 0.18], [784, 0.08], [1176, 0.05], [523, 0.07]]) this.tone(f, 3, { gain: g, attack: 0.005 });
  }
  whoosh() {
    this.noise(1.2, { type: 'bandpass', f0: 1800, f1: 400, q: 1.2, gain: 0.3, attack: 0.05 });
  }
  crackle() {
    for (let i = 0; i < 10; i++) this.noise(0.05, { type: 'highpass', f0: 2500, f1: 2000, gain: 0.12, when: Math.random() * 1.2 });
    this.noise(1.5, { f0: 600, f1: 300, gain: 0.12, attack: 0.3 });
  }
  splash() {
    this.noise(0.8, { f0: 1500, f1: 300, gain: 0.3 });
  }
  hooves() {
    for (let i = 0; i < 10; i++) this.tone(90 + Math.random() * 20, 0.08, { gain: 0.25, when: i * 0.17 + (i % 2) * 0.05 });
  }
  setWeather(w) {
    if (!this.wind) return;
    const g = { clear: 0.03, wind: 0.09, rain: 0.06, fog: 0.025, storm: 0.12 }[w] ?? 0.035;
    this.wind.gain.setTargetAtTime(g, this.ctx.currentTime, 1.5);
  }
}
