// Every session store runs the session contract: memory, fake, cache and db. The TTL case moves the
// contract clock that each store reads.
import { CacheManager, MemoryCacheDriver } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import { createContainer } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, beforeAll } from 'vitest';
import { CacheSessionStore } from '../../src/drivers/session/cache.mts';
import { DbSessionStore } from '../../src/drivers/session/db.mts';
import { FakeSessionStore } from '../../src/drivers/session/fake.mts';
import { MemorySessionStore } from '../../src/drivers/session/memory.mts';
import { type ContractClock, createTelegramTestDb, sessionContract } from '../../src/testing/index.mts';

let db: Db;
beforeAll(async () => {
  db = await createTelegramTestDb();
});
afterAll(async () => {
  await db.close();
});

const clock: ContractClock = { now: 0 };
runContract(sessionContract(clock), () => new MemorySessionStore({}, { now: () => clock.now }));
runContract(sessionContract(clock), () => new FakeSessionStore({}, { now: () => clock.now }));
runContract(sessionContract(clock), () => {
  const cache = new CacheManager({ default: 'memory', drivers: { memory: {} } }, createContainer()).extend('memory', (cfg) => new MemoryCacheDriver(cfg, () => clock.now));
  return new CacheSessionStore({}, () => cache);
});
runContract(sessionContract(clock), () => new DbSessionStore({}, () => db, { now: () => new Date(clock.now) }));
