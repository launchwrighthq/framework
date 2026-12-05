import type { FakeClock } from '@launchwrighthq/kernel/testing';
import { vi } from 'vitest';

/**
 * Moves `clock` forward by `stepMs` until `promise` settles, and gives its value. A real child
 * process sets the pace, so each step waits for the event loop between two moves.
 */
export async function driveUntil<T>(clock: FakeClock, promise: Promise<T>, stepMs = 20): Promise<T> {
  let settled = false;
  const done = promise.finally(() => {
    settled = true;
  });
  await vi.waitFor(
    async () => {
      if (settled) return;
      await clock.advance(stepMs);
      throw new Error(`the promise is still pending at ${clock.date().toISOString()}`);
    },
    { timeout: 10_000, interval: 10 },
  );
  return done;
}
