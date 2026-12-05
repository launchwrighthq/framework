import { randomUUID } from 'node:crypto';
import { createDb } from '@launchwrighthq/db';
import { createTables, sourceDatabase } from '@launchwrighthq/db/testing';
import { runContract } from '@launchwrighthq/kernel/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cacheEntries, DatabaseCacheDriver } from '../../../../src/index.mts';
import { cacheContract } from '../../../../src/testing/index.mts';
import { parallelIncr } from '../../../support/database.mts';

// The worker database of lw test. This file uses its own table name through the table map of its Db.
const TABLE = `lwc_entries_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
const db = await createDb({ driver: 'pg', url: await sourceDatabase({}), tables: { cache: { entries: TABLE } } });

describe('database driver on the test Postgres', () => {
  beforeAll(async () => {
    await createTables(db, [cacheEntries]);
  });
  afterAll(async () => {
    await db.execute(sql.raw(`DROP TABLE IF EXISTS "${TABLE}"`));
    await db.close();
  });

  runContract(cacheContract, () => new DatabaseCacheDriver({ tenant: randomUUID() }, db));

  it('parallel incr calls on one key over the pool give each value from 1 to N once', async () => {
    await expect(parallelIncr(new DatabaseCacheDriver({ tenant: randomUUID() }, db), 40)).resolves.toBeUndefined();
  });
});
