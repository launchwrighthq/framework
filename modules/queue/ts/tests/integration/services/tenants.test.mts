// The tenant of a job and of a schedule on the test Postgres, with two worker processes and two leaders.
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { acrossTenants, asTenant, createDb, DB } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { createContainer, z } from '@launchwrighthq/kernel';
import { asc, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { job, jobs, PostgresQueueDriver, QueueManager, queueTables, remoteJob, schedule, Scheduler, schedulerLockName } from '../../../src/index.mts';
import { A, B, NOTE_KIND, notes } from '../../support/tenant-notes.mts';

const WORKER = fileURLToPath(new URL('../../support/ts-tenant-worker.mts', import.meta.url));
const { db, url } = await committedDb({ tables: [...queueTables, notes] });

const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const closed = once(child, 'close');
    child.kill('SIGTERM');
    await closed;
  }
});

describe('the tenant of a job', () => {
  it('follows the enqueue into the handler on two worker processes', async () => {
    const container = createContainer();
    container.instance(DB, db);
    const queue = new QueueManager({ default: 'postgres' }, container);
    const note = remoteJob<{ text: string }>(NOTE_KIND);
    const texts = Array.from({ length: 6 }, (_, i) => `n${i}`);
    await Promise.all(texts.flatMap((text) => [A, B].map((tenant) => asTenant(tenant, () => queue.dispatch(note, { text: `${tenant.at(-1)}-${text}` })))));

    for (let i = 0; i < 2; i++) children.push(spawn(process.execPath, ['--import', 'tsx', WORKER, url], { stdio: ['ignore', 'inherit', 'inherit'] }));
    await vi.waitFor(async () => expect(await db.$count(jobs, eq(jobs.state, 'succeeded'))).toBe(texts.length * 2), { timeout: 50_000, interval: 50 });

    for (const tenant of [A, B]) {
      const rows = await asTenant(tenant, () => db.select({ text: notes.text }).from(notes).orderBy(asc(notes.text)));
      expect(rows.map((r) => r.text)).toEqual(texts.map((text) => `${tenant.at(-1)}-${text}`));
    }
    // Each handler read its notes with no condition of its own, and saw the notes of its tenant only.
    const done = await db.select({ tenantId: jobs.tenantId, result: jobs.result }).from(jobs);
    for (const { tenantId, result } of done) {
      expect((result as { texts: string[] }).texts.filter((text) => !text.startsWith(`${tenantId?.at(-1)}-`))).toEqual([]);
    }
    expect(await acrossTenants('count the worker processes', () => db.selectDistinct({ pid: notes.pid }).from(notes))).toHaveLength(2);
  });
});

describe("a schedule with tenants: 'each'", () => {
  it('starts one job per active tenant for a slot that two leaders take at once', async () => {
    const def = job({ kind: 'queue_test.each', schema: z.void(), async handle() {} });
    onTestFinished(schedule('queue_test.each', '*/5 * * * *', def, { tenants: 'each' }));
    const leaders = await Promise.all(
      ['api', 'workers'].map(async (app) => {
        const own = await createDb({ driver: 'pg', url });
        const driver = new PostgresQueueDriver(own);
        const scheduler = new Scheduler(own, (d, o) => driver.enqueue({ kind: d.kind, payload: {}, ...o }), undefined, undefined, schedulerLockName(app), 'transaction', () => async () => [A, B]);
        onTestFinished(async () => {
          await scheduler.stop();
          await own.close();
        });
        return scheduler;
      }),
    );
    await leaders[0]?.tick(new Date('2026-03-01T00:01:00Z'));
    const counts = await Promise.all(leaders.map((l) => l.tick(new Date('2026-03-01T00:05:01Z'))));
    expect(leaders.map((l) => l.leading)).toEqual([true, true]);
    expect(counts.sort()).toEqual([0, 2]);
    const rows = await db.select({ tenantId: jobs.tenantId, dedupeKey: jobs.dedupeKey }).from(jobs).orderBy(asc(jobs.tenantId));
    expect(rows).toEqual([A, B].map((tenantId) => ({ tenantId, dedupeKey: `tenant:${tenantId}:schedule:queue_test.each:2026-03-01T00:05:00.000Z` })));
  });
});
