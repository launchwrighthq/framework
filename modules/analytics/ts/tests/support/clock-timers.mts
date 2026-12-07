import type { FakeClock } from '@launchwrighthq/testing';
import type { AnalyticsTimers } from '../../src/browser/index.mts';

/** Timers on the fake clock: a cleared timer aborts its sleep. */
export function clockTimers(clock: FakeClock): AnalyticsTimers {
  return {
    set(fn, ms) {
      const stop = new AbortController();
      clock.sleep(ms, stop.signal).then(fn, (error: unknown) => {
        if ((error as { name?: unknown }).name !== 'AbortError') throw error;
      });
      return stop;
    },
    clear: (handle) => (handle as AbortController | undefined)?.abort(),
  };
}
