import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { type PageLoad, waitForLoaded, waitForQuiet } from '../../../../src/services/examples/chromium.mts';

/** The wait on `counts`, a resource count by clock time, with the time it returned at, or its error. */
function track(counts: (ms: number) => number) {
  const clock = fakeClock('2026-12-18T00:00:00Z');
  const start = clock.now();
  const state: { doneAt?: number; error?: unknown } = {};
  void waitForQuiet(async () => counts(clock.now() - start), clock, counts(0)).then(
    () => void (state.doneAt = clock.now() - start),
    (error: unknown) => void (state.error = error),
  );
  return { clock, state };
}

describe('waitForQuiet', () => {
  it('returns 2000 ms after a click that loads nothing', async () => {
    const { clock, state } = track(() => 5);
    await clock.advance(1900);
    expect(state.doneAt).toBeUndefined();
    await clock.advance(100);
    expect(state.doneAt).toBe(2000);
  });

  it('returns 500 ms after the last resource that the click loaded', async () => {
    // Two resources come in, the last at 300 ms.
    const { clock, state } = track((ms) => (ms < 100 ? 5 : ms < 300 ? 6 : 7));
    await clock.advance(700);
    expect(state.doneAt).toBeUndefined();
    await clock.advance(100);
    expect(state.doneAt).toBe(800);
  });

  it('throws build.example.page when the page keeps loading for 30 s', async () => {
    const { clock, state } = track((ms) => ms);
    await clock.advance(30_000);
    expect(state.error).toMatchObject({ code: 'build.example.page' });
  });
});

/** The wait on `load`, what the page shows by clock time, with the time it returned at, or its error. */
function trackLoad(load: (ms: number) => PageLoad) {
  const clock = fakeClock('2026-12-18T00:00:00Z');
  const start = clock.now();
  const state: { doneAt?: number; error?: unknown } = {};
  void waitForLoaded(async () => load(clock.now() - start), clock).then(
    () => void (state.doneAt = clock.now() - start),
    (error: unknown) => void (state.error = error),
  );
  return { clock, state };
}

describe('waitForLoaded', () => {
  it('returns at once for a page with no busy region', async () => {
    const { clock, state } = trackLoad(() => ({ resources: 5, busy: false }));
    await clock.advance(0);
    expect(state.doneAt).toBe(0);
  });

  it('waits for the data that a page asks for after its code', async () => {
    // The code runs for 3000 ms with no request, then the data comes in and no region is busy.
    const { clock, state } = trackLoad((ms) => (ms < 3000 ? { resources: 5, busy: true } : { resources: 6, busy: false }));
    await clock.advance(3400);
    expect(state.doneAt).toBeUndefined();
    await clock.advance(100);
    expect(state.doneAt).toBe(3500);
  });

  it('returns 5000 ms after the last resource of a page that stays busy', async () => {
    const { clock, state } = trackLoad(() => ({ resources: 5, busy: true }));
    await clock.advance(4900);
    expect(state.doneAt).toBeUndefined();
    await clock.advance(100);
    expect(state.doneAt).toBe(5000);
  });

  it('throws build.example.page when a busy page keeps loading for 30 s', async () => {
    const { clock, state } = trackLoad((ms) => ({ resources: ms, busy: true }));
    await clock.advance(30_000);
    expect(state.error).toMatchObject({ code: 'build.example.page' });
  });
});
