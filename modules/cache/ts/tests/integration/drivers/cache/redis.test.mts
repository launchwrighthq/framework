// The cache contract on the Redis of lw test: the database index of this worker, flushed before each test.
import { runContract } from '@launchwrighthq/kernel/testing';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { type CacheDriver, RedisCacheDriver } from '../../../../src/index.mts';
import { testRedis } from '../../../../src/testing/redis.mts';
import { cacheContract } from '../../../../src/testing/index.mts';

const redis = await testRedis();
// Finds a hung command (10 s, as TIMEOUTS.playwright.expect) and never fails a slow server; tests/unit/drivers/cache/redis.test.mts covers the timeout.
const COMMAND_TIMEOUT_MS = 10_000;
const opened: CacheDriver[] = [];
afterAll(async () => {
  for (const d of opened.splice(0)) await d.close?.();
});

/**
 * A client of the test Redis whose own `pexpire` fails, as when the process stops or the network
 * drops after the MULTI. A `pexpire` inside a MULTI goes through the pipeline and still works.
 */
function clientThatDropsPexpire(): Redis {
  const client = new Redis(redis.url, { lazyConnect: true, maxRetriesPerRequest: 1 });
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === 'pexpire') return () => Promise.reject(new Error('connection lost after the MULTI'));
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

describe('RedisCacheDriver.incr', () => {
  it('sets the window expiry in the same MULTI as the increment', async () => {
    const d = new RedisCacheDriver({ url: redis.url, prefix: 'lwtest:incr:' }, clientThatDropsPexpire());
    opened.push(d);
    expect(await d.incr('hits', 1, 60_000)).toBe(1);
    const ttl = await redis.client.pttl('lwtest:incr:hits');
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it('keeps the first window expiry on a later increment', async () => {
    const d = new RedisCacheDriver({ url: redis.url, prefix: 'lwtest:incr:', commandTimeoutMs: COMMAND_TIMEOUT_MS });
    opened.push(d);
    await d.incr('window', 1, 60_000);
    const first = await redis.client.pexpiretime('lwtest:incr:window');
    expect(await d.incr('window', 1, 120_000)).toBe(2);
    expect(await redis.client.pexpiretime('lwtest:incr:window')).toBe(first);
  });
});

describe('redis driver on the test Redis', () => {
  let n = 0;
  runContract(cacheContract, () => {
    n += 1;
    const d = new RedisCacheDriver({ url: redis.url, prefix: `lwtest:${n}:`, commandTimeoutMs: COMMAND_TIMEOUT_MS });
    opened.push(d);
    return d;
  });
});
