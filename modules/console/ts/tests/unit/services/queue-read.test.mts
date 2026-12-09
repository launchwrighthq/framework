// The reads of the queue page on the job table that a queue driver writes.
import type { Db } from '@launchwrighthq/db';
import { BullMqQueueDriver } from '@launchwrighthq/queue';
import { createQueueTestDb } from '@launchwrighthq/queue/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jobDetail, jobKinds, listJobs } from '../../../src/services/queue-read.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000c1';
const scope = { tenantId: TENANT, system: true };

describe('listJobs', () => {
  let db: Db;
  let driver: BullMqQueueDriver;
  beforeEach(async () => {
    db = await createQueueTestDb();
    // A pollOnly kind gets no wake message, so the driver opens no Redis connection: the row is all that the page reads.
    driver = new BullMqQueueDriver({ url: 'redis://redis.invalid', pollOnly: ['report.*'] }, db);
  });
  afterEach(async () => {
    await driver.close();
    await db.close();
  });

  it('lists the job that the bullmq driver enqueued, with its kind and its detail', async () => {
    const id = await driver.enqueue({ kind: 'report.send', payload: { to: 'ann' }, tenantId: TENANT });
    const system = await driver.enqueue({ kind: 'report.prune', payload: {}, tenantId: null });
    const page = await listJobs(db, scope, { page: 1, pageSize: 10 });
    expect(page.rows.map((r) => [r.id, r.kind, r.state, r.tenantId]).sort()).toEqual(
      [
        [id, 'report.send', 'queued', TENANT],
        [system, 'report.prune', 'queued', null],
      ].sort(),
    );
    expect(await jobKinds(db, scope)).toEqual(['report.prune', 'report.send']);
    expect(await jobDetail(db, scope, id)).toMatchObject({ id, kind: 'report.send', state: 'queued', attempts: 0 });
  });
});
