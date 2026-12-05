// Every rate gate runs the rate gate contract: memory, fake, cache and db, on one contract clock.
import { CacheManager } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import { createContainer } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, beforeAll } from 'vitest';
import { CacheRateGate } from '../../src/drivers/rate-gate/cache.mts';
import { DbRateGate } from '../../src/drivers/rate-gate/db.mts';
import { FakeRateGate } from '../../src/drivers/rate-gate/fake.mts';
import { MemoryRateGate } from '../../src/drivers/rate-gate/memory.mts';
import { type ContractClock, createTelegramTestDb, rateGateContract } from '../../src/testing/index.mts';

let db: Db;
beforeAll(async () => {
  db = await createTelegramTestDb();
});
afterAll(async () => {
  await db.close();
});

const clock: ContractClock = { now: 0 };
let gates = 0;
runContract(rateGateContract(clock), () => new MemoryRateGate({}, { now: () => clock.now }));
runContract(rateGateContract(clock), () => new FakeRateGate({}, { now: () => clock.now }));
runContract(rateGateContract(clock), () => {
  const cache = new CacheManager({ default: 'memory', drivers: { memory: {} } }, createContainer());
  gates += 1;
  return new CacheRateGate({ prefix: `rg${gates}:` }, () => cache, { now: () => clock.now });
});
runContract(rateGateContract(clock), () => {
  gates += 1;
  return new DbRateGate({ prefix: `rg${gates}:` }, () => db, { now: () => clock.now });
});
