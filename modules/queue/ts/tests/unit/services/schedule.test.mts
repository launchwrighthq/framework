import type { Db } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { job, nextRun, registeredSchedules, schedule, Scheduler, schedules, unschedule } from '../../../src/index.mts';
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
