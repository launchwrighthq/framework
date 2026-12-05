import { runSeed } from './seed.mts';

/**
 * A repeatable random source in [0, 1) (mulberry32). The default seed is the run seed, so
 * `lw test --seed <n>` repeats the values of a run.
 */
export function seededRandom(seed: number = runSeed()): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
