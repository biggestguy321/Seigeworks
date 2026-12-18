// A tiny timeline: tweens scheduled on an explicit clock so tests can step it frame by frame.

export const ease = {
  linear: (t) => t,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t) => 1 - Math.pow(1 - t, 3),
  in: (t) => t * t * t,
  sine: (t) => 0.5 - Math.cos(Math.PI * t) / 2,
  outBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
};

export const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
export const lerp = (a, b, t) => a + (b - a) * t;
/** Map t from [a,b] to [0,1], clamped. */
export const seg = (t, a, b) => clamp01((t - a) / (b - a));

export class Animator {
  constructor() { this.time = 0; this.list = []; }
  /**
   * Schedule a tween. update(p, raw) gets the eased progress; done() runs once at the end.
   * Returns a promise that resolves when it ends.
   */
  add({ delay = 0, duration = 0.3, update = null, done = null, easing = ease.linear, tag = null }) {
    return new Promise((resolve) => {
      this.list.push({ start: this.time + delay, duration: Math.max(1e-4, duration), update, done, easing, resolve, begun: false, tag });
    });
  }
  wait(sec) { return this.add({ duration: sec }); }
  step(dt) {
    this.time += dt;
    const finished = [];
    for (const a of this.list) {
      if (this.time < a.start) continue;
      const raw = clamp01((this.time - a.start) / a.duration);
      a.begun = true;
      if (a.update) a.update(a.easing(raw), raw);
      if (raw >= 1) finished.push(a);
    }
    if (finished.length) {
      this.list = this.list.filter((a) => !finished.includes(a));
      for (const a of finished) { if (a.done) a.done(); a.resolve(); }
    }
  }
  /** Finish everything immediately (used when the game jumps, e.g. undo). */
  flush(tag) {
    const all = tag ? this.list.filter((a) => a.tag === tag) : this.list;
    this.list = tag ? this.list.filter((a) => a.tag !== tag) : [];
    for (const a of all) { if (a.update) a.update(1, 1); if (a.done) a.done(); a.resolve(); }
  }
  get busy() { return this.list.length > 0; }
}
