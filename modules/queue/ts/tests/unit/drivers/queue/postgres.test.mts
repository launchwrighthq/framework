import type { Db } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jobs, PostgresQueueDriver } from '../../../../src/index.mts';
import { createQueueTestDb } from '../../../../src/testing/index.mts';

describe('PostgresQueueDriver', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createQueueTestDb();
  });
  afterEach(async () => {
    await db.close();
  });

  // A Python worker moves a job to `waiting` (contracts/jobs/states.json). The TS side must keep its key live.
  async function waitingJob(driver: PostgresQueueDriver): Promise<string> {
    const id = await driver.enqueue({ kind: 'media.render', payload: {}, tenantId: null, dedupeKey: 'clip-7' });
    await db.update(jobs).set({ state: 'waiting', leaseOwner: 'media.uploaded:clip-7' }).where(eq(jobs.id, id));
    return id;
  }

  it('claims no job that a Python producer gave an affinity', async () => {
    const driver = new PostgresQueueDriver(db, undefined, undefined, fakeClock());
    const pinned = await driver.enqueue({ kind: 'media.render', payload: {}, tenantId: null });
    const free = await driver.enqueue({ kind: 'media.render', payload: {}, tenantId: null });
    await db.update(jobs).set({ affinity: 'gpu-1' }).where(eq(jobs.id, pinned));
    expect((await driver.claim(['media.render'], 'w1', 30_000, 10)).map((j) => j.id)).toEqual([free]);
    expect(await driver.claimOne(pinned, 0, ['media.render'], 'w1', 30_000)).toBeNull();
  });

  it('returns the waiting job for an enqueue with its dedupe key', async () => {
    const driver = new PostgresQueueDriver(db, undefined, undefined, fakeClock());
    const id = await waitingJob(driver);
    expect(await driver.enqueue({ kind: 'media.render', payload: {}, tenantId: null, dedupeKey: 'clip-7' })).toBe(id);
    expect(await db.select({ id: jobs.id }).from(jobs)).toEqual([{ id }]);
  });

  it('refuses a second row with the dedupe key of a waiting job', async () => {
    const driver = new PostgresQueueDriver(db, undefined, undefined, fakeClock());
    await waitingJob(driver);
    await expect(db.insert(jobs).values({ kind: 'media.render', dedupeKey: 'clip-7' })).rejects.toThrow();
  });

  it('cancels a waiting job', async () => {
    const driver = new PostgresQueueDriver(db, undefined, undefined, fakeClock());
    const id = await waitingJob(driver);
    await driver.cancel(id);
    expect((await driver.get(id))?.state).toBe('cancelled');
  });
});
