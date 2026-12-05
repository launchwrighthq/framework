import { type Db, openDb } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { withKeyLock } from '../../../src/index.mts';

let db: Db;
beforeEach(() => {
  db = openDb({ driver: 'pglite' });
});
afterEach(async () => {
  await db.close();
});

/** A promise and the function that resolves it. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}

describe('withKeyLock', () => {
  it('runs the callers of one key one at a time in arrival order', async () => {
    const clock = fakeClock();
    const steps: string[] = [];
    const first = gate();
    const a = withKeyLock(db, 'k', 1_000, async () => {
      steps.push('a start');
      await first.wait;
      steps.push('a end');
      return 'a';
    }, { clock });
    const b = withKeyLock(db, 'k', 1_000, async () => {
      steps.push('b');
      return 'b';
    }, { clock });
    const other = await withKeyLock(db, 'other', 1_000, async () => 'other', { clock });
    expect(other).toBe('other');
    expect(steps).toEqual(['a start']);
    first.open();
    expect(await Promise.all([a, b])).toEqual(['a', 'b']);
    expect(steps).toEqual(['a start', 'a end', 'b']);
  });

  it('throws queue.lock.timeout and skips the callback when the wait runs out', async () => {
    const clock = fakeClock();
    const held = gate();
    const a = withKeyLock(db, 'k', 1_000, () => held.wait, { clock });
    let ran = false;
    const b = withKeyLock(db, 'k', 500, async () => {
      ran = true;
    }, { clock }).then(
      () => undefined,
      (e: unknown) => e,
    );
    await clock.advance(500);
    expect(await b).toMatchObject({ code: 'queue.lock.timeout', context: { key: 'k', waitMs: 500 } });
    expect(ran).toBe(false);
    held.open();
    await a;
  });

  it('frees the key when the callback throws', async () => {
    const clock = fakeClock();
    await expect(withKeyLock(db, 'k', 1_000, () => Promise.reject(new Error('boom')), { clock })).rejects.toThrow('boom');
    expect(await withKeyLock(db, 'k', 0, async () => 'next', { clock })).toBe('next');
  });
});
