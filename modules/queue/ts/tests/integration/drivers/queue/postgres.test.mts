// The claim of the postgres driver on the worker database of lw test, where the planner has real statistics.
import { createDb } from '@launchwrighthq/db';
import { sourceDatabase } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresQueueDriver } from '../../../../src/index.mts';
import { createQueueTables } from '../../../../src/testing/index.mts';

const URL = await sourceDatabase({});
const NAMES = ['jobs', 'outbox', 'outbox_deliveries', 'inbound', 'schedules', 'effects', 'pauses'];
const queue = Object.fromEntries(NAMES.map((n) => [n, `lwqc_${n}_p${process.pid}`]));
const db = await createDb({ driver: 'pg', url: URL, tables: { queue } });
const CLAIMERS = 8;

describe('PostgresQueueDriver on the test Postgres', () => {
  beforeAll(async () => {
    await createQueueTables(db);
  });
  afterAll(async () => {
    for (const table of Object.values(queue)) await db.execute(sql`drop table if exists ${sql.identifier(table)} cascade`);
    await db.close();
  });

  it('claims one job per claim of limit 1 when the table statistics are stale', async () => {
    // The statistics say one row, so the planner joins by a nested loop and runs the inner side again for each job row.
    const driver = new PostgresQueueDriver(db);
    const job = { kind: 'media.render', payload: {}, tenantId: null };
    const ids = [await driver.enqueue(job)];
    await db.execute(sql`analyze ${sql.identifier(queue.jobs as string)}`);
    for (let i = 0; i < CLAIMERS * 3; i++) ids.push(await driver.enqueue(job));
    const claims = await Promise.all(Array.from({ length: CLAIMERS }, (_, n) => driver.claim([job.kind], `w${n}`, 5_000, 1)));
    const taken = claims.flat().map((j) => j.id);
    expect(claims.map((c) => c.length)).toEqual(Array.from({ length: CLAIMERS }, () => 1));
    expect(new Set(taken).size).toBe(CLAIMERS);
    expect(ids).toEqual(expect.arrayContaining(taken));
  });
});
