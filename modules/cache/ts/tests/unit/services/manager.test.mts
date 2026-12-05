import { createContainer, jsonLogger, LOGGER } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { CacheManager, FakeCacheDriver } from '../../../src/index.mts';

function manager(): { m: CacheManager; fake: FakeCacheDriver } {
  const c = createContainer();
  c.instance(LOGGER, jsonLogger({ write: () => undefined }));
  const fake = new FakeCacheDriver();
  const m = new CacheManager({ default: 'fake', drivers: {} }, c);
  m.extend('fake', () => fake);
  return { m, fake };
}

describe('CacheManager.wrap', () => {
  it('runs fn once for concurrent calls of one key (single flight)', async () => {
    const { m, fake } = manager();
    let runs = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fn = async (): Promise<{ n: number }> => {
      runs += 1;
      await gate;
      return { n: 7 };
    };
    const calls = Array.from({ length: 20 }, () => m.wrap('k', 1_000, fn));
    release();
    const results = await Promise.all(calls);
    expect(runs).toBe(1);
    expect(results.every((r) => r.n === 7)).toBe(true);
    expect(fake.calls.filter((c) => c.op === 'get')).toHaveLength(1);
    expect(fake.calls.filter((c) => c.op === 'set')).toHaveLength(1);
  });

  it('runs fn once per key, not once for all keys', async () => {
    const { m } = manager();
    const seen: string[] = [];
    await Promise.all(['a', 'b', 'a', 'b'].map((k) => m.wrap(k, 1_000, () => (seen.push(k), k))));
    expect(seen.sort()).toEqual(['a', 'b']);
  });

  it('returns the cached value on a hit without fn', async () => {
    const { m } = manager();
    await m.wrap('k', 1_000, () => 'first');
    let ran = false;
    expect(
      await m.wrap('k', 1_000, () => {
        ran = true;
        return 'second';
      }),
    ).toBe('first');
    expect(ran).toBe(false);
  });

  it('gives an error of fn to every waiting caller, caches nothing, and runs fn again on the next call', async () => {
    const { m } = manager();
    let runs = 0;
    const failing = async (): Promise<string> => {
      runs += 1;
      throw new Error('upstream down');
    };
    const results = await Promise.allSettled([m.wrap('k', 1_000, failing), m.wrap('k', 1_000, failing)]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(runs).toBe(1);
    expect(await m.get('k')).toBeUndefined();
    expect(await m.wrap('k', 1_000, () => 'ok')).toBe('ok');
  });

  it('does not cache an undefined result', async () => {
    const { m, fake } = manager();
    expect(await m.wrap('k', 1_000, () => undefined)).toBeUndefined();
    expect(fake.calls.some((c) => c.op === 'set')).toBe(false);
  });

  it('caches a null value from the loader', async () => {
    const { m } = manager();
    await m.wrap('k', 1_000, () => null);
    expect(await m.wrap('k', 1_000, () => 'other')).toBeNull();
  });

  it('on an outage runs fn and returns its value', async () => {
    const { m, fake } = manager();
    fake.down = true;
    let runs = 0;
    const value = await Promise.all([1, 2, 3].map(() => m.wrap('k', 1_000, () => (runs += 1))));
    expect(value).toEqual([1, 1, 1]);
    expect(runs).toBe(1);
  });
});
