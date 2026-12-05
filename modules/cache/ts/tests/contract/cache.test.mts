import { randomUUID } from 'node:crypto';
import { jsonLogger } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, describe } from 'vitest';
import {
  FakeCacheDriver,
  GuardedCacheDriver,
  MemoryCacheDriver,
  NoneCacheDriver,
  RedisCacheDriver,
} from '../../src/index.mts';
import { cacheContract } from '../../src/testing/index.mts';
import { redisMock } from '../support/redis-mock.mts';

runContract(cacheContract, () => new MemoryCacheDriver());
runContract(cacheContract, () => new NoneCacheDriver());
runContract(cacheContract, () => new FakeCacheDriver());
runContract(cacheContract, () => new GuardedCacheDriver(new FakeCacheDriver(), { log: jsonLogger({ write: () => undefined }) }));

describe('redis driver on ioredis-mock', () => {
  // One mock client for all cases. Each driver gets its own key prefix and adds one error listener.
  const mock = redisMock();
  mock.setMaxListeners(0);
  afterAll(() => mock.disconnect());
  runContract(cacheContract, () => new RedisCacheDriver({ url: 'redis://mock', prefix: `mock:${randomUUID()}:` }, mock));
});
