import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { fakeClock } from '../../../src/testing/fake-clock.mts';

describe('fakeClock', () => {
  it('starts at the first day of 2026 by default', () => {
    expect(fakeClock().date().toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('resolves a sleep when the clock passes its deadline', async () => {
    const clock = fakeClock();
    let done = false;
    const sleep = clock.sleep(1000).then(() => {
      done = true;
    });
    await clock.advance(999);
    expect(done).toBe(false);
    await clock.advance(1);
    await sleep;
    expect(done).toBe(true);
  });

  it('runs due sleeps in deadline order', async () => {
    const clock = fakeClock();
    const order: string[] = [];
    const seen: number[] = [];
    const record = (name: string) => () => {
      order.push(name);
      seen.push(clock.now());
    };
    void clock.sleep(300).then(record('c'));
    void clock.sleep(100).then(record('a'));
    void clock.sleep(200).then(record('b'));
    void clock.sleep(100).then(record('a2'));
    const start = clock.now();
    await clock.advance(500);
    expect(order).toEqual(['a', 'a2', 'b', 'c']);
    expect(seen.map((t) => t - start)).toEqual([100, 100, 200, 300]);
    expect(clock.now() - start).toBe(500);
  });

  it('runs a sleep that a resolved sleep starts inside one advance', async () => {
    const clock = fakeClock();
    const start = clock.now();
    let at = 0;
    void clock
      .sleep(100)
      .then(() => clock.sleep(100))
      .then(() => {
        at = clock.now() - start;
      });
    await clock.advance(250);
    expect(at).toBe(200);
  });

  it('finishes a 30 second wait in under 50 ms of real time', async () => {
    const clock = fakeClock();
    const realStart = performance.now();
    const sleep = clock.sleep(30_000);
    await clock.advance(30_000);
    await sleep;
    expect(performance.now() - realStart).toBeLessThan(50);
  });

  it('sets the time without running the due sleeps until runDue', async () => {
    const clock = fakeClock('2026-03-01T10:00:00Z');
    let done = false;
    void clock.sleep(60_000).then(() => {
      done = true;
    });
    clock.set('2026-03-01T10:05:00Z');
    expect(clock.date().toISOString()).toBe('2026-03-01T10:05:00.000Z');
    expect(done).toBe(false);
    await clock.runDue();
    expect(done).toBe(true);
  });

  it('rejects a sleep when its signal aborts', async () => {
    const clock = fakeClock();
    const controller = new AbortController();
    const sleep = clock.sleep(1000, controller.signal);
    controller.abort(new Error('stop'));
    await expect(sleep).rejects.toThrow('stop');
    await clock.advance(2000);
  });
});
