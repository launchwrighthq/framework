import { LaunchwrightError, moduleFixture, systemClock } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { CACHE_SPEC_VERSION, type CacheDriver } from '../drivers/cache/contract.mts';

const sleep = (ms: number): Promise<void> => systemClock.sleep(ms);

/**
 * The TTL of the expiry cases. A real Redis or Postgres keeps time on the server, so the cases wait
 * in real time on the system clock. Two calls must fit in one TTL, also on a loaded machine.
 */
const TTL_MS = 500;

async function expectInvalid(p: Promise<unknown>): Promise<void> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  expect((err as LaunchwrightError).code).toBe('cache.invalid');
}

/**
 * The contract suite of the `cache` driver kind. Every cache driver runs it, `fake` and `none` included.
 * A driver without the `store` capability must miss on every get and return null from incr.
 * A project runs it on its own driver with `runContract(cacheContract, () => new MyDriver())`.
 */
export const cacheContract = defineContract<CacheDriver>('cache', CACHE_SPEC_VERSION, [
  {
    name: 'get of a missing key gives a miss',
    async run(d) {
      expect(await d.get('missing')).toBeUndefined();
    },
  },
  {
    name: 'set then get returns the value, or a miss without store',
    async run(d) {
      await d.set('k', { a: 1 });
      expect(await d.get('k')).toEqual(d.supports('store') ? { a: 1 } : undefined);
    },
  },
  {
    name: 'values pass as JSON',
    async run(d) {
      if (!d.supports('store')) return;
      const values: unknown[] = ['text', 0, -12.5, true, false, null, [1, 'two', { three: 3 }], { nested: { list: [] } }];
      for (const [i, v] of values.entries()) await d.set(`json:${i}`, v);
      for (const [i, v] of values.entries()) expect(await d.get(`json:${i}`)).toEqual(v);
      await d.set('json:date', new Date('2026-01-02T03:04:05.000Z'));
      expect(await d.get('json:date')).toBe('2026-01-02T03:04:05.000Z');
    },
  },
  {
    name: 'get returns a copy',
    async run(d) {
      if (!d.supports('store')) return;
      const value = { list: [1] };
      await d.set('copy', value);
      value.list.push(2);
      const first = await d.get<{ list: number[] }>('copy');
      first?.list.push(3);
      expect(await d.get('copy')).toEqual({ list: [1] });
    },
  },
  {
    name: 'set replaces the value',
    async run(d) {
      if (!d.supports('store')) return;
      await d.set('r', 1);
      await d.set('r', 'two');
      expect(await d.get('r')).toBe('two');
    },
  },
  {
    name: 'a value expires after its ttl',
    async run(d) {
      if (!d.supports('store')) return;
      await d.set('ttl', 'v', TTL_MS);
      expect(await d.get('ttl')).toBe('v');
      await sleep(TTL_MS + 100);
      expect(await d.get('ttl')).toBeUndefined();
    },
  },
  {
    name: 'set without a ttl removes an earlier expiry',
    async run(d) {
      if (!d.supports('store')) return;
      await d.set('keep', 'a', TTL_MS);
      await d.set('keep', 'b');
      await sleep(TTL_MS + 100);
      expect(await d.get('keep')).toBe('b');
    },
  },
  {
    name: 'delete removes a key, and a missing key is not an error',
    async run(d) {
      await d.set('d1', 1);
      await d.set('d2', 2);
      await d.del('d1');
      await d.del('never-set');
      expect(await d.get('d1')).toBeUndefined();
      expect(await d.get('d2')).toBe(d.supports('store') ? 2 : undefined);
    },
  },
  {
    name: 'delete by prefix removes only the keys with the prefix',
    async run(d) {
      if (!d.supports('store')) {
        await d.delPrefix('any');
        return;
      }
      await d.set('user:1:a', 1);
      await d.set('user:1:b', 2);
      await d.set('user:10:a', 3);
      await d.set('a*[b]?:1', 4);
      await d.set('axbc:1', 5);
      await d.delPrefix('user:1:');
      await d.delPrefix('a*[b]?');
      expect(await d.get('user:1:a')).toBeUndefined();
      expect(await d.get('user:1:b')).toBeUndefined();
      expect(await d.get('user:10:a')).toBe(3);
      expect(await d.get('a*[b]?:1')).toBeUndefined();
      expect(await d.get('axbc:1')).toBe(5);
    },
  },
  {
    name: 'incr starts at 0 and adds the step, or gives nothing without store',
    async run(d) {
      if (!d.supports('store')) {
        expect(await d.incr('n')).toBeNull();
        return;
      }
      expect(await d.incr('n')).toBe(1);
      expect(await d.incr('n')).toBe(2);
      expect(await d.incr('n', 5)).toBe(7);
      expect(await d.incr('n', -10)).toBe(-3);
      expect(await d.get('n')).toBe(-3);
    },
  },
  {
    name: 'incr adds to an integer that set stored',
    async run(d) {
      if (!d.supports('store')) return;
      await d.set('count', 41);
      expect(await d.incr('count')).toBe(42);
    },
  },
  {
    name: 'incr with a ttl sets the expiry once',
    async run(d) {
      if (!d.supports('store')) return;
      expect(await d.incr('window', 1, TTL_MS)).toBe(1);
      await sleep(TTL_MS / 5);
      expect(await d.incr('window', 1, 10 * TTL_MS)).toBe(2);
      await sleep(TTL_MS);
      expect(await d.get('window')).toBeUndefined();
      expect(await d.incr('window', 1, TTL_MS)).toBe(1);
    },
  },
  {
    name: 'invalid values and arguments fail with cache.invalid',
    async run(d) {
      await expectInvalid(d.set('bad', 10n));
      await expectInvalid(d.set('bad', undefined));
      await expectInvalid(d.set('bad', 'v', 0));
      await expectInvalid(d.set('bad', 'v', 1.5));
      await expectInvalid(d.incr('bad', 0.5));
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/cache.cases.json') });
