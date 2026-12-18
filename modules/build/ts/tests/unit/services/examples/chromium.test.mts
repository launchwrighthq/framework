import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { waitForQuiet } from '../../../../src/services/examples/chromium.mts';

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
