import { describe, expect, it } from 'vitest';
import { CLOCK, createApp, systemClock, type Clock } from '../../../src/index.mts';

describe('the kernel clock', () => {
  it('binds the system clock when no provider binds one', () => {
    const app = createApp({ providers: [], config: {} });
    expect(app.get(CLOCK)).toBe(systemClock);
  });

  it('keeps a clock that the app binds first', () => {
    const app = createApp({ providers: [], config: {} });
    const fixed: Clock = { now: () => 1, date: () => new Date(1), sleep: async () => undefined };
    app.instance(CLOCK, fixed);
    expect(app.get(CLOCK)).toBe(fixed);
  });

  it('reads the time as milliseconds and as a date', () => {
    const before = Date.now();
    const now = systemClock.now();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(systemClock.date().getTime()).toBeGreaterThanOrEqual(now);
  });

  it('sleeps until the deadline and stops on abort', async () => {
    const ac = new AbortController();
    const sleeping = systemClock.sleep(5, ac.signal);
    ac.abort();
    await expect(sleeping).rejects.toMatchObject({ name: 'AbortError' });
    await expect(systemClock.sleep(5)).resolves.toBeUndefined();
  });
});
