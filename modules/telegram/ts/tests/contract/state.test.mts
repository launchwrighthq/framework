// Every state store runs the state contract: memory, fake, redis and db. The TTL cases move the
// contract clock that each store reads.
import { CacheManager, MemoryCacheDriver } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import { createContainer } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, beforeAll } from 'vitest';
import { DbStateStore } from '../../src/drivers/state/db.mts';
import { FakeStateStore } from '../../src/drivers/state/fake.mts';
import { MemoryStateStore } from '../../src/drivers/state/memory.mts';
import { RedisStateStore } from '../../src/drivers/state/redis.mts';
import { type ContractClock, createTelegramTestDb, stateContract } from '../../src/testing/index.mts';

let db: Db;
beforeAll(async () => {
  db = await createTelegramTestDb();
});
afterAll(async () => {
  await db.close();
});

const clock: ContractClock = { now: 0 };
runContract(stateContract(clock), () => new MemoryStateStore({}, { now: () => clock.now }));
runContract(stateContract(clock), () => new FakeStateStore({}, { now: () => clock.now }));
runContract(stateContract(clock), () => {
  const cache = new CacheManager({ default: 'memory', drivers: { memory: {} } }, createContainer()).extend('memory', (cfg) => new MemoryCacheDriver(cfg, () => clock.now));
  return new RedisStateStore({}, () => cache, { now: () => clock.now });
});
runContract(stateContract(clock), () => new DbStateStore({}, () => db, { now: () => new Date(clock.now) }));
