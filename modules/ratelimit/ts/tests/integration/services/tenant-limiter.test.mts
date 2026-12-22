// The tenant view on the database store and the real Postgres of lw test.
import { asTenant, createDb } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { DatabaseRateStoreDriver, RateLimiter, ratelimitConfig, ratelimitTables, RateStoreManager, tenantLimiter } from '../../../src/index.mts';

const A = '0000000a-0000-4000-8000-000000000001';
const B = '0000000b-0000-4000-8000-000000000001';
const worker = await committedDb({ tables: ratelimitTables });
const db = await createDb({ driver: 'pg', url: worker.url });

describe('tenantLimiter on Postgres', () => {
  afterAll(async () => {
    await db.close();
  });

  it('passes the full limit of one email in each tenant for parallel takes', async () => {
    const cfg = ratelimitConfig.parse({ store: 'database', policies: { p: { limit: 3, window: '1m', by: ['email'] } } });
    const stores = new RateStoreManager({ default: 'database', drivers: {} }, createContainer());
    stores.extend('database', () => new DatabaseRateStoreDriver(db));
    const view = tenantLimiter(new RateLimiter(cfg, stores, { log: jsonLogger({ write: () => undefined }), clock: fakeClock('2026-12-01T00:00:00Z') }));
    const passed = async (id: string) => {
      const takes = await Promise.all(Array.from({ length: 6 }, () => asTenant(id, () => view.take('p', { email: 'ada@example.com' }))));
      return takes.filter((t) => t.ok).length;
    };
    expect(await Promise.all([passed(A), passed(B)])).toEqual([3, 3]);
  });
});
