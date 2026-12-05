// The rate store contract on the real Redis and Postgres of lw test: one Redis database index and
// one worker database per test worker.
import { testRedis } from '@launchwrighthq/cache/testing';
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, describe } from 'vitest';
import { DatabaseRateStoreDriver, ratelimitTables, RedisRateStoreDriver } from '../../../../src/index.mts';
import { rateStoreContract } from '../../../../src/testing/index.mts';

const redis = await testRedis();
const worker = await committedDb({ tables: ratelimitTables });

describe('redis store on the test Redis', () => {
  const opened: RedisRateStoreDriver[] = [];
  afterAll(async () => {
    for (const d of opened) await d.close();
  });
  runContract(rateStoreContract, () => {
    const d = new RedisRateStoreDriver({ url: redis.url, prefix: 'rl:' });
    opened.push(d);
    return d;
  });
});

describe('database store on the test Postgres', () => {
  let db: Db | undefined;
  afterAll(async () => {
    await db?.close();
  });
  // A pool: the parallel takes run on several connections.
  runContract(rateStoreContract, async () => {
    db ??= await createDb({ driver: 'pg', url: worker.url });
    return new DatabaseRateStoreDriver(db);
  });
});
