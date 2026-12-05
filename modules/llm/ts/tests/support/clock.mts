// A clock that moves only on `advance`, for the task limits. The llm package does not depend on
// @launchwrighthq/testing, so its fakeClock is not at hand here.
import { setImmediate as realImmediate } from 'node:timers';
import type { Clock } from '@launchwrighthq/kernel';

export interface HandClock extends Clock {
  /** Moves the clock forward and resolves each sleep whose deadline it reaches. */
  advance(ms: number): Promise<void>;
  /** The sleeps that wait now. */
  pending(): number;
}

function settle(): Promise<void> {
  return new Promise((resolve) => realImmediate(resolve));
}

export function handClock(start = 0): HandClock {
  let now = start;
  const sleepers = new Set<{ at: number; resolve: () => void }>();
  return {
    now: () => now,
    date: () => new Date(now),
    sleep(ms, signal) {
      return new Promise<void>((resolve, reject) => {
        const sleeper = { at: now + ms, resolve };
        sleepers.add(sleeper);
        signal?.addEventListener(
          'abort',
          () => {
            sleepers.delete(sleeper);
            reject(signal.reason);
          },
          { once: true },
        );
      });
    },
    async advance(ms) {
      await settle();
      now += ms;
      for (const s of [...sleepers].filter((x) => x.at <= now)) {
        sleepers.delete(s);
        s.resolve();
      }
      await settle();
    },
    pending: () => sleepers.size,
  };
}
