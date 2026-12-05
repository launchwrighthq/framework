import { randomInt } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The largest run seed. Seeds stay in the positive 31-bit range so both runners accept them. */
export const MAX_SEED = 2 ** 31 - 1;

/** The run seed: `LW_TEST_SEED` when set, else a new random one. */
export function runSeed(env: Record<string, string | undefined> = process.env): number {
  const raw = env.LW_TEST_SEED;
  if (raw === undefined || raw === '') return randomInt(1, MAX_SEED);
  const seed = Number(raw);
  if (!/^\d+$/.test(raw) || seed < 1 || seed > MAX_SEED) {
    throw new LaunchwrightError('testing.env', `LW_TEST_SEED=${raw} is not a whole number from 1 to ${MAX_SEED}. Pass --seed <n> with such a number.`);
  }
  return seed;
}
