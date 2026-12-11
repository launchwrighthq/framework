import type { Db } from '@launchwrighthq/db';
import { jsonLogger, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { job, jobs, nextRun, PostgresQueueDriver, registeredSchedules, schedule, Scheduler, schedulerLockName, schedules, unschedule } from '../../../src/index.mts';
import { createQueueTestDb } from '../../../src/testing/index.mts';

describe('schedule and Scheduler', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createQueueTestDb();
  });
  afterAll(async () => {
    await db.close();
  });
  const releases: Array<() => void> = [];
  const stops: Array<() => Promise<void>> = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const stop of stops.splice(0)) await stop();
    for (const release of releases.splice(0)) release();
    await db.delete(schedules);
    await db.delete(jobs);
  });

  it('nextRun reads 5 and 6 field crons in UTC and refuses a bad one', () => {
    expect(nextRun('17 * * * *', new Date('2026-01-01T00:17:00Z')).toISOString()).toBe('2026-01-01T01:17:00.000Z');
    expect(nextRun('*/5 * * * * *', new Date('2026-01-01T00:00:01.5Z')).toISOString()).toBe('2026-01-01T00:00:05.000Z');
    expect(() => nextRun('not a cron', new Date())).toThrow(expect.objectContaining({ code: 'queue.schedule.cron' }));
    const def = job({ kind: 'sched.bad', schema: z.void(), async handle() {} });
    expect(() => schedule('bad', '99 * * * *', def)).toThrow(expect.objectContaining({ code: 'queue.schedule.cron' }));
  });

  it('dispatches a due slot once, from the leader only, with a dedupe key per slot', async () => {
    const def = job({ kind: 'sched.report', schema: z.void(), async handle() {} });
    schedule('nightly', '0 3 * * *', def);
    const sent: string[] = [];
    const dispatch = async (_d: unknown, o: { dedupeKey: string }) => {
      sent.push(o.dedupeKey);
      return 'id';
    };
    const a = new Scheduler(db, dispatch);
    const b = new Scheduler(db, dispatch);

    // The first tick stores the next due time and dispatches nothing.
    expect(await a.tick(new Date('2026-01-01T01:00:00Z'))).toBe(0);
    const [row] = await db.select().from(schedules);
    expect(row).toMatchObject({ name: 'nightly', cron: '0 3 * * *', kind: 'sched.report' });
    expect(row?.nextRunAt?.toISOString()).toBe('2026-01-01T03:00:00.000Z');

    expect(await a.tick(new Date('2026-01-01T02:59:59Z'))).toBe(0);
    // b is not the leader while a holds the lock.
    expect(await b.tick(new Date('2026-01-01T03:00:01Z'))).toBe(0);
    expect(await a.tick(new Date('2026-01-01T03:00:01Z'))).toBe(1);
    expect(await a.tick(new Date('2026-01-01T03:00:02Z'))).toBe(0);
    expect(sent).toEqual(['schedule:nightly:2026-01-01T03:00:00.000Z']);

    // After a is gone, b leads. A missed day runs once, then the schedule moves past now.
    await a.stop();
    expect(await b.tick(new Date('2026-01-04T12:00:00Z'))).toBe(1);
    expect(sent[1]).toBe('schedule:nightly:2026-01-02T03:00:00.000Z');
    const [after] = await db.select().from(schedules);
    expect(after?.nextRunAt?.toISOString()).toBe('2026-01-05T03:00:00.000Z');
    await b.stop();
    unschedule('nightly');
  });

  it('lets the schedulers of two apps lead at once and dispatches a slot of a shared schedule once', async () => {
    releases.push(schedule('shared.relay', '*/5 * * * *', job({ kind: 'sched.relay', schema: z.void(), async handle() {} })));
    const sent: string[] = [];
    const dispatch = async (_d: unknown, o: { dedupeKey: string }) => {
      sent.push(o.dedupeKey);
      return 'id';
    };
    const api = new Scheduler(db, dispatch, undefined, undefined, schedulerLockName('api'), 'transaction');
    const workers = new Scheduler(db, dispatch, undefined, undefined, schedulerLockName('workers'), 'transaction');
    stops.push(() => api.stop(), () => workers.stop());
    expect([api.lockName, workers.lockName]).toEqual(['queue.scheduler.api', 'queue.scheduler.workers']);
    expect(await api.tick(new Date('2026-03-01T00:01:00Z'))).toBe(0);

    const due = new Date('2026-03-01T00:05:01Z');
    const counts = await Promise.all([api.tick(due), workers.tick(due)]);
    expect([api.leading, workers.leading]).toEqual([true, true]);
    expect(counts.sort()).toEqual([0, 1]);
    expect(sent).toEqual(['schedule:shared.relay:2026-03-01T00:05:00.000Z']);
  });

  it('leaves the slot due when its dispatch fails', async () => {
    releases.push(schedule('flaky', '0 6 * * *', job({ kind: 'sched.flaky', schema: z.void(), async handle() {} })));
    let down = true;
    const sent: string[] = [];
    const scheduler = new Scheduler(db, async (_d, o) => {
      if (down) throw new LaunchwrightError('test.queue.down', 'The queue is down.');
      sent.push(o.dedupeKey);
      return 'id';
    });
    stops.push(() => scheduler.stop());
    await scheduler.tick(new Date('2026-03-01T01:00:00Z'));

    await expect(scheduler.tick(new Date('2026-03-01T06:00:01Z'))).rejects.toMatchObject({ code: 'test.queue.down' });
    const [row] = await db.select().from(schedules);
    expect(row?.nextRunAt?.toISOString()).toBe('2026-03-01T06:00:00.000Z');
    expect(row?.lastRunAt).toBeNull();

    down = false;
    expect(await scheduler.tick(new Date('2026-03-01T06:00:02Z'))).toBe(1);
    expect(sent).toEqual(['schedule:flaky:2026-03-01T06:00:00.000Z']);
  });

  it('claims the slot and enqueues its job in one transaction, so a failed dispatch leaves both undone', async () => {
    const def = job({ kind: 'sched.atomic', schema: z.void(), async handle() {} });
    releases.push(schedule('atomic', '0 6 * * *', def));
    const driver = new PostgresQueueDriver(db);
    let down = true;
    const scheduler = new Scheduler(
      db,
      async (d, o) => {
        const id = await driver.enqueue({ kind: d.kind, payload: {}, tenantId: null, dedupeKey: o.dedupeKey, ...(o.tx ? { tx: o.tx } : {}) });
        if (down) throw new LaunchwrightError('test.queue.down', 'The process ends after the insert.');
        return id;
      },
      undefined,
      undefined,
      schedulerLockName(),
      'transaction',
    );
    stops.push(() => scheduler.stop());
    await scheduler.tick(new Date('2026-03-01T01:00:00Z'));

    await expect(scheduler.tick(new Date('2026-03-01T06:00:01Z'))).rejects.toMatchObject({ code: 'test.queue.down' });
    const [row] = await db.select().from(schedules);
    expect(row?.nextRunAt?.toISOString()).toBe('2026-03-01T06:00:00.000Z');
    expect(await db.select().from(jobs).where(eq(jobs.kind, def.kind))).toEqual([]);

    down = false;
    expect(await scheduler.tick(new Date('2026-03-01T06:00:02Z'))).toBe(1);
    expect(await db.select({ dedupeKey: jobs.dedupeKey }).from(jobs).where(eq(jobs.kind, def.kind))).toEqual([{ dedupeKey: 'schedule:atomic:2026-03-01T06:00:00.000Z' }]);
  });

  it('dispatches before it moves the row when the driver is not transactional', async () => {
    releases.push(schedule('first', '0 6 * * *', job({ kind: 'sched.first', schema: z.void(), async handle() {} })));
    const seen: Array<string | undefined> = [];
    const scheduler = new Scheduler(db, async () => {
      const [row] = await db.select().from(schedules);
      seen.push(row?.nextRunAt?.toISOString());
      return 'id';
    });
    stops.push(() => scheduler.stop());
    await scheduler.tick(new Date('2026-03-01T01:00:00Z'));
    expect(await scheduler.tick(new Date('2026-03-01T06:00:01Z'))).toBe(1);
    expect(seen).toEqual(['2026-03-01T06:00:00.000Z']);
  });

  it('logs queue.schedule.changed when it rewrites the row of another definition', async () => {
    releases.push(schedule('moved', '0 7 * * *', job({ kind: 'sched.moved', schema: z.void(), async handle() {} })));
    const lines: Array<Record<string, unknown>> = [];
    const scheduler = new Scheduler(db, async () => 'id', jsonLogger({ write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>) }));
    stops.push(() => scheduler.stop());
    await db.insert(schedules).values({ name: 'moved', cron: '0 8 * * *', kind: 'sched.other', nextRunAt: new Date('2026-03-01T08:00:00Z') });

    await scheduler.tick(new Date('2026-03-01T01:00:00Z'));
    expect(lines).toContainEqual(
      expect.objectContaining({ msg: 'queue.schedule.changed', schedule: 'moved', cron: '0 7 * * *', previousCron: '0 8 * * *', previousKind: 'sched.other' }),
    );
  });

  it('reads the rows of 5 schedules with one select per tick', async () => {
    const names = ['five.a', 'five.b', 'five.c', 'five.d', 'five.e'];
    for (const name of names) releases.push(schedule(name, '0 5 * * *', job({ kind: `sched.${name}`, schema: z.void(), async handle() {} })));
    const scheduler = new Scheduler(db, async () => 'id');
    stops.push(() => scheduler.stop());
    const selects = vi.spyOn(db, 'select');
    expect(await scheduler.tick(new Date('2026-02-01T01:00:00Z'))).toBe(0);
    expect(selects).toHaveBeenCalledTimes(1);
    expect(await scheduler.tick(new Date('2026-02-01T05:00:01Z'))).toBe(5);
    expect(selects).toHaveBeenCalledTimes(2);
  });

  it('keeps a schedule until each of its holders releases it', () => {
    const def = job({ kind: 'sched.shared', schema: z.void(), async handle() {} });
    const named = () => registeredSchedules().filter((s) => s.name === 'shared');
    const releaseFirst = schedule('shared', '0 4 * * *', def);
    const releaseSecond = schedule('shared', '0 4 * * *', def);
    releaseFirst();
    releaseFirst();
    expect(named()).toHaveLength(1);
    releaseSecond();
    expect(named()).toEqual([]);
  });
});
