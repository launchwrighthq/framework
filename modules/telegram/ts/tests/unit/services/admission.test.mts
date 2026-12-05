// The per-user admission limiter: one handler per user at a time, a
// bounded queue for the rest, and a refusal past the bound.
import { describe, expect, it } from 'vitest';
import { AdmissionLimiter, isAdmissionBusy } from '../../../src/services/admission.mts';

const USER = 7;
const OTHER = 8;

/** A promise with its resolver, to hold a handler open without a timer. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('AdmissionLimiter', () => {
  it('runs one handler per user and queues the second', async () => {
    const limiter = new AdmissionLimiter();
    const order: string[] = [];
    const first = deferred();
    const a = limiter.run(USER, async () => {
      order.push('a:start');
      await first.promise;
      order.push('a:end');
    });
    const b = limiter.run(USER, async () => {
      order.push('b:start');
    });
    await Promise.resolve();
    expect(order).toEqual(['a:start']);
    first.resolve();
    await Promise.all([a, b]);
    expect(order).toEqual(['a:start', 'a:end', 'b:start']);
  });

  it('runs handlers of two users at the same time', async () => {
    const limiter = new AdmissionLimiter();
    const order: string[] = [];
    const first = deferred();
    const a = limiter.run(USER, async () => {
      order.push('a:start');
      await first.promise;
    });
    const b = limiter.run(OTHER, async () => {
      order.push('b:start');
    });
    await b;
    expect(order).toEqual(['a:start', 'b:start']);
    first.resolve();
    await a;
  });

  it('refuses a call when the user queue is full', async () => {
    const limiter = new AdmissionLimiter({ maxQueue: 0 });
    const first = deferred();
    const a = limiter.run(USER, async () => {
      await first.promise;
    });
    await Promise.resolve();
    let refused: unknown;
    try {
      await limiter.run(USER, async () => undefined);
    } catch (error) {
      refused = error;
    }
    expect(isAdmissionBusy(refused)).toBe(true);
    first.resolve();
    await a;
  });

  it('frees the user slot after the last handler', async () => {
    const limiter = new AdmissionLimiter();
    await limiter.run(USER, async () => undefined);
    expect(limiter.size).toBe(0);
  });
});
