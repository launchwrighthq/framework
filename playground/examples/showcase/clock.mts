// The clock of the showcase: the system clock with an offset. A seed step moves it into the past, so
// a service that stamps its rows from `CLOCK` writes 30 days of history; the server then runs on
// the real time again.
import { CLOCK, type Clock, provider, type Provider, systemClock } from '@launchwrighthq/kernel';

export const DAY_MS = 86_400_000;

export interface ShowcaseClock extends Clock {
  /** Makes `now()` give `at` from this moment on. */
  at(at: Date): void;
  /** Back to the system time. */
  reset(): void;
}

export function showcaseClock(): ShowcaseClock {
  let offset = 0;
  return {
    now: () => systemClock.now() + offset,
    date: () => new Date(systemClock.now() + offset),
    sleep: (ms, signal) => systemClock.sleep(ms, signal),
    at(at) {
      offset = at.getTime() - systemClock.now();
    },
    reset() {
      offset = 0;
    },
  };
}

/** Binds `clock` as the `CLOCK` of the app. */
export function clockProvider(clock: ShowcaseClock): Provider {
  return provider({ name: 'showcase-clock', requires: [], register: (app) => app.instance(CLOCK, clock) });
}

/**
 * The time `days` days and `hours` hours before now, on the system clock. The hours stop at the UTC
 * midnight of that day, so a seeded row stays in the day that `days` names, and a recorded example
 * gives the same day buckets at any hour.
 */
export function ago(days: number, hours = 0): Date {
  const day = systemClock.now() - days * DAY_MS;
  if (days < 0 || hours <= 0) return new Date(day - hours * 3_600_000);
  return new Date(day - Math.min(hours * 3_600_000, day % DAY_MS));
}
