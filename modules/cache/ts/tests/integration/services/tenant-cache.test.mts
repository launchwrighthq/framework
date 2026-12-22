// The tenant view on the database driver and the real Postgres of lw test.
import { randomUUID } from 'node:crypto';
import { asTenant, createDb } from '@launchwrighthq/db';
import { createTables, sourceDatabase } from '@launchwrighthq/db/testing';
import { createContainer } from '@launchwrighthq/kernel';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cacheEntries, CacheManager, DatabaseCacheDriver, tenantCache } from '../../../src/index.mts';

const TABLE = `lwc_tenant_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
const db = await createDb({ driver: 'pg', url: await sourceDatabase({}), tables: { cache: { entries: TABLE } } });

describe('tenantCache on Postgres', () => {
  beforeAll(async () => {
    await createTables(db, [cacheEntries]);
  });
  afterAll(async () => {
    await db.execute(sql.raw(`DROP TABLE IF EXISTS "${TABLE}"`));
    await db.close();
  });

  it('keeps parallel counts of two tenants on one key apart', async () => {
    const plain = new CacheManager({ default: 'database', drivers: {} }, createContainer());
    plain.extend('database', () => new DatabaseCacheDriver({}, db));
    const view = tenantCache(plain);
    const a = randomUUID();
    const b = randomUUID();
    const hits = async () => [await asTenant(a, () => view.get('hits')), await asTenant(b, () => view.get('hits'))];
    await Promise.all(Array.from({ length: 10 }, () => [asTenant(a, () => view.incr('hits', 1)), asTenant(b, () => view.incr('hits', 100))]).flat());
    expect(await hits()).toEqual([10, 1000]);
    await asTenant(a, () => view.delPrefix('hi'));
    expect(await hits()).toEqual([undefined, 1000]);
  });
});
