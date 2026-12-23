import { col, type Db, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { leader } from '@launchwrighthq/queue';
import { fakeClock } from '@launchwrighthq/testing';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RETENTION_LOCK, RetentionService } from '../../../src/index.mts';

const events = table('abusetest', 'events', {
  id: col.id(),
  kind: col.text(),
  createdAt: col.createdAt(),
});

const NOW = Date.parse('2026-11-11T03:17:00Z');
const DAY = 86_400_000;

async function seed(db: Db, count: number, ageDays: number, kind = 'login'): Promise<void> {
  const at = new Date(NOW - ageDays * DAY).toISOString();
  await db.execute(sql`insert into ${events} (id, kind, created_at) select gen_random_uuid(), ${kind}, ${at}::timestamptz from generate_series(1, ${count})`);
}

const left = async (db: Db) => db.$count(events);

describe('RetentionService', () => {
  let db: Db;
  let statements: number;

  beforeEach(async () => {
    db = await createTestDb([events]);
    statements = 0;
    const execute = db.execute.bind(db);
    db.execute = ((q: Parameters<typeof execute>[0]) => {
      statements += 1;
      return execute(q);
    }) as typeof db.execute;
  });
  afterEach(async () => {
    await db.close();
  });

  const service = (cfg: Partial<{ batch: number; days: Record<string, number> }> = {}) =>
    new RetentionService({ db, clock: fakeClock(new Date(NOW).toISOString()) }, { batch: cfg.batch ?? 1_000, days: cfg.days ?? {} });

  it('deletes rows older than the days in batches of 1,000', async () => {
    await seed(db, 2_500, 40);
    await seed(db, 30, 10);
    statements = 0;
    const r = service();
    expect(r.policy({ table: events, column: 'createdAt', days: 30 })).toEqual({ name: 'abusetest_events', days: 30, kind: 'table' });
    const report = await r.run();
    expect(report).toEqual({ ran: true, policies: [{ name: 'abusetest_events', cutoff: new Date(NOW - 30 * DAY), deleted: 2_500 }] });
    expect(statements).toBe(3);
    expect(await left(db)).toBe(30);
  });

  it('applies the where filter, a column object and the days of config', async () => {
    await seed(db, 5, 20, 'login');
    await seed(db, 7, 20, 'payment');
    const r = service({ batch: 2, days: { logins: 7 } });
    r.policy({ name: 'logins', table: events, column: events.createdAt, days: 90, where: eq(events.kind, 'login') });
    expect(r.policies()).toEqual([{ name: 'logins', days: 7, kind: 'table' }]);
    expect((await r.run()).policies[0]?.deleted).toBe(5);
    expect(await left(db)).toBe(7);
  });

  it('runs a prune policy with its cutoff', async () => {
    const cutoffs: Date[] = [];
    const r = service();
    r.policy({ name: 'audit.log', days: 365, prune: async (cutoff) => (cutoffs.push(cutoff), 4) });
    expect((await r.run()).policies).toEqual([{ name: 'audit.log', cutoff: new Date(NOW - 365 * DAY), deleted: 4 }]);
    expect(cutoffs).toEqual([new Date(NOW - 365 * DAY)]);
  });

  it('reads the days of a function on each run and in policies()', async () => {
    await seed(db, 3, 40);
    await seed(db, 2, 20);
    let days = 30;
    const r = service();
    expect(r.policy({ name: 'logins', table: events, column: 'createdAt', days: () => days })).toEqual({ name: 'logins', days: 30, kind: 'table' });
    expect((await r.run()).policies[0]?.deleted).toBe(3);
    days = 10;
    expect(r.policies()).toEqual([{ name: 'logins', days: 10, kind: 'table' }]);
    expect((await r.run()).policies[0]).toEqual({ name: 'logins', cutoff: new Date(NOW - 10 * DAY), deleted: 2 });
  });

  it('fails only the policy whose function gives bad days, and deletes nothing for it', async () => {
    await seed(db, 3, 40);
    let days = 30;
    const cutoffs: Date[] = [];
    const r = service();
    r.policy({ table: events, column: 'createdAt', days: () => days });
    r.policy({ name: 'exports', days: () => 7, prune: async (cutoff) => (cutoffs.push(cutoff), 1) });
    days = 0;
    await expect(r.run()).rejects.toMatchObject({ code: 'abuse.retention.failed', cause: { code: 'abuse.retention.days' }, context: { policies: ['abusetest_events'], done: ['exports'] } });
    expect(await left(db)).toBe(3);
    expect(cutoffs).toEqual([new Date(NOW - 7 * DAY)]);
  });

  it('lets the days of config win over a function', () => {
    const r = service({ days: { logins: 7 } });
    r.policy({ name: 'logins', table: events, column: 'createdAt', days: () => 90 });
    expect(r.policies()).toEqual([{ name: 'logins', days: 7, kind: 'table' }]);
  });

  it('refuses a duplicate name, an unknown column and bad days', () => {
    const r = service({ days: { odd: 0 } });
    r.policy({ table: events, column: 'createdAt', days: 30 });
    expect(() => r.policy({ table: events, column: 'createdAt', days: 60 })).toThrow(expect.objectContaining({ code: 'abuse.retention.duplicate' }));
    expect(() => r.policy({ name: 'x', table: events, column: 'deletedAt', days: 30 })).toThrow(expect.objectContaining({ code: 'abuse.retention.column' }));
    expect(() => r.policy({ name: 'y', table: events, column: 'createdAt', days: 0 })).toThrow(expect.objectContaining({ code: 'abuse.retention.days' }));
    expect(() => r.policy({ name: 'odd', days: 3, prune: async () => 0 })).toThrow(expect.objectContaining({ code: 'abuse.retention.days' }));
  });

  it('runs the other policies when one fails, then throws with the names', async () => {
    await seed(db, 3, 40);
    const r = service();
    r.policy({ name: 'broken', days: 1, prune: async () => Promise.reject(new Error('disk full')) });
    r.policy({ table: events, column: 'createdAt', days: 30 });
    await expect(r.run()).rejects.toMatchObject({ code: 'abuse.retention.failed', context: { policies: ['broken'], done: ['abusetest_events'] } });
    expect(await left(db)).toBe(0);
  });

  it('runExclusive skips while another holder has the leader lock', async () => {
    await seed(db, 3, 40);
    const r = service();
    r.policy({ table: events, column: 'createdAt', days: 30 });
    const other = leader(RETENTION_LOCK, db);
    expect(await other.acquire()).toBe(true);
    expect(await r.runExclusive()).toEqual({ ran: false, policies: [] });
    expect(await left(db)).toBe(3);
    await other.release();
    expect((await r.runExclusive()).policies[0]?.deleted).toBe(3);
    // The run gave the lock back.
    expect(await other.acquire()).toBe(true);
    await other.release();
  });

  it('stops between batches when the signal aborts', async () => {
    await seed(db, 10, 40);
    const r = service({ batch: 3 });
    r.policy({ table: events, column: 'createdAt', days: 30 });
    const ctl = new AbortController();
    const execute = db.execute.bind(db);
    db.execute = ((q: Parameters<typeof execute>[0]) => {
      ctl.abort();
      return execute(q);
    }) as typeof db.execute;
    expect((await r.run({ signal: ctl.signal })).policies[0]?.deleted).toBe(3);
    expect(await left(db)).toBe(7);
    expect(await r.run({ signal: ctl.signal })).toEqual({ ran: true, policies: [] });
  });
});
