// Wyrmcourt — computer opponent in a module Web Worker.
// const w = new Worker(new URL('./engine/ai-worker.js', import.meta.url), { type: 'module' });
// w.postMessage({ state, level: 'easy'|'normal'|'hard', timeMs?, id? }) -> onmessage { move, id, info }
// `move` is a rules.js Move object (or null if the game is already over).
import { chooseMove, lastInfo } from './ai.js';

self.onmessage = (e) => {
  const { state, level, timeMs, id } = e.data || {};
  let move = null, error = null;
  try {
    move = chooseMove(state, { level: level || 'normal', timeMs });
  } catch (err) {
    error = String(err && err.message || err);
  }
  self.postMessage({ move, id, info: lastInfo, error });
};
