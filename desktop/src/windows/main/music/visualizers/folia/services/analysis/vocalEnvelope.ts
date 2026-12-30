export const VOCAL_FPS = 50;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

const lowerBound = (sorted: number[], v: number) => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sorted[m] < v) lo = m + 1;
    else hi = m;
  }
  return lo;
};

export interface VocalEnvelope {
  fps: number;
  db: Float32Array;
  top: number;
  onsets: Uint32Array;
  from?: number;
}

const energies = new WeakMap<VocalEnvelope, Float32Array>();

export const vocalEnvelopeEnergy = (env: VocalEnvelope): Float32Array => {
  const known = energies.get(env);
  if (known) return known;
  const { db, top, fps } = env;
  const n = db.length;
  const reach = Math.round(1.5 * fps);
  const floor = top - 28;
  const e = new Float32Array(n);
  const win: number[] = [];
  for (let j = 0; j < Math.min(n, reach); j += 1) {
    if (db[j] > floor) win.splice(lowerBound(win, db[j]), 0, db[j]);
  }
  for (let i = 0; i < n; i += 1) {
    if (i > 0) {
      const enter = i + reach - 1;
      const leave = i - reach - 1;
      if (enter < n && db[enter] > floor) win.splice(lowerBound(win, db[enter]), 0, db[enter]);
      if (leave >= 0 && db[leave] > floor) win.splice(lowerBound(win, db[leave]), 1);
    }
    if (db[i] <= floor) continue;
    const a = win[Math.floor(win.length * 0.1)];
    const b = Math.max(a + 3, win[Math.floor(win.length * 0.95)]);
    e[i] = clamp01((db[i] - a) / (b - a)) ** 1.2;
  }
  energies.set(env, e);
  return e;
};

export const getVocalEnvelope = (_key: string | null): VocalEnvelope | null => null;
