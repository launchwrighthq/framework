// Quotas on PGlite: the daily window, the parent ceiling, commit, release and the hold sweep.
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { createApp, type EventDef, jsonLogger, LaunchwrightError } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { quotaCommitted, type QuotaReserve, quotaReserved, Quotas, quotaReservations, quotaWindows, ratelimitConfig } from '../../../src/index.mts';

const config = ratelimitConfig.parse({
  quotas: {
    'exports.daily': { window: 'day', limit: 2, parent: 'exports.group', holdSeconds: 60 },
    'exports.group': { window: 'day', limit: 3 },
    'exports.dynamic': { window: 'day', limit: { config: 'hard_limit.{format}.exports' } },
  },
});

let db: Db;
let clock: FakeClock;
let quotas: Quotas;
let seen: Array<[string, unknown]>;

beforeEach(async () => {
  db = await createTestDb([quotaWindows, quotaReservations]);
  clock = fakeClock('2026-11-16T10:00:00Z');
  seen = [];
  const events = {
    async emit<T>(e: EventDef<T>, payload: T): Promise<void> {
      seen.push([e.name, payload]);
    },
  };
  quotas = new Quotas(config, db, { clock, events });
});

afterEach(async () => {
  await db.close();
});

function idOf(r: QuotaReserve): string {
  if (!('id' in r)) throw new Error(`expected a reservation, got a refusal of ${r.policy}`);
  return r.id;
}

const exportItem = (subject: string, more: Record<string, unknown> = {}) => ({ policy: 'exports.daily', subject, parentSubjects: { 'exports.group': 'g1' }, ...more });

describe('Quotas.reserve', () => {
  it('refuses a reserve over the daily ceiling with the wait until local midnight', async () => {
    idOf(await quotas.reserve([exportItem('a1')], 'o1'));
    idOf(await quotas.reserve([exportItem('a1')], 'o2'));
    const third = await quotas.reserve([exportItem('a1')], 'o3');
    expect(third).toMatchObject({ refused: true, retryAfterMs: 14 * 3_600_000, policy: 'exports.daily' });
    expect((await quotas.usage('exports.daily', 'a1')).held).toBe(2);
  });

  it('refuses a child reserve when the parent ceiling is full', async () => {
    idOf(await quotas.reserve([exportItem('a1', { cost: 2 })], 'o1'));
    const refused = await quotas.reserve([exportItem('a2', { cost: 2 })], 'o2');
    expect(refused).toMatchObject({ refused: true, policy: 'exports.group' });
    expect((await quotas.usage('exports.daily', 'a2')).held).toBe(0);
    expect((await quotas.usage('exports.group', 'g1')).held).toBe(2);
  });

  it('counts the day of the subject time zone', async () => {
    clock.set('2026-11-17T04:30:00Z');
    const ny = { tz: 'America/New_York' };
    idOf(await quotas.reserve([exportItem('a1', ny), exportItem('a1', ny)], 'o1'));
    expect(await quotas.usage('exports.daily', 'a1', ny)).toMatchObject({ day: '2026-11-16', held: 2, resetAt: Date.parse('2026-11-17T05:00:00Z') });
    expect(await quotas.reserve([exportItem('a1', ny)], 'o2')).toMatchObject({ refused: true, retryAfterMs: 30 * 60_000 });
    await clock.advance(30 * 60_000);
    idOf(await quotas.reserve([exportItem('a1', ny)], 'o3'));
    expect((await quotas.usage('exports.daily', 'a1', ny)).day).toBe('2026-11-17');
  });

  it('reads the limit from the config key with the vars filled in', async () => {
    const read: string[] = [];
    quotas.useSettings((key) => {
      read.push(key);
      return 1;
    });
    const item = { policy: 'exports.dynamic', subject: 'a1', vars: { format: 'pdf' } };
    idOf(await quotas.reserve([item], 'o1'));
    expect(await quotas.reserve([item], 'o2')).toMatchObject({ refused: true });
    expect(read).toContain('hard_limit.pdf.exports');
  });
});

describe('Quotas.reserve windows', () => {
  const day = { day: '2026-11-16', resetAt: Date.parse('2026-11-17T00:00:00Z') };

  it('answers the counts of each window with the new hold', async () => {
    await quotas.commit(idOf(await quotas.reserve([exportItem('a1')], 'o1')));
    const held = await quotas.reserve([exportItem('a1')], 'o2');
    expect(held.windows).toEqual([
      { policy: 'exports.daily', subject: 'a1', ...day, limit: 2, used: 1, held: 1, remaining: 0 },
      { policy: 'exports.group', subject: 'g1', ...day, limit: 3, used: 1, held: 1, remaining: 1 },
    ]);
    expect(held.windows[0]).toEqual(await quotas.usage('exports.daily', 'a1'));
  });

  it('answers the counts of a refusal without the refused cost', async () => {
    idOf(await quotas.reserve([exportItem('a1')], 'o1'));
    const refused = await quotas.reserve([exportItem('a1', { cost: 2 })], 'o2');
    expect(refused).toMatchObject({
      refused: true,
      windows: [
        { policy: 'exports.daily', used: 0, held: 1, remaining: 1 },
        { policy: 'exports.group', used: 0, held: 1, remaining: 2 },
      ],
    });
  });
});

describe('Quotas.refund', () => {
  const committed = async (cost: number): Promise<string> => {
    const id = idOf(await quotas.reserve([exportItem('a1', { cost })], 'o1'));
    await quotas.commit(id);
    return id;
  };

  it('gives a part of a committed cost back to each window, and at most the cost that is left', async () => {
    const id = await committed(2);
    expect(await quotas.refund(id, { cost: 1 })).toBe(true);
    expect(await quotas.usage('exports.daily', 'a1')).toMatchObject({ used: 1, held: 0, remaining: 1 });
    expect(await quotas.usage('exports.group', 'g1')).toMatchObject({ used: 1 });
    expect(await quotas.refund(id, { cost: 5 })).toBe(true);
    expect(await quotas.refund(id, { cost: 1 })).toBe(false);
    expect((await quotas.usage('exports.daily', 'a1')).used).toBe(0);
    expect(seen.filter(([name]) => name === 'ratelimit.quota_refunded')).toEqual([
      ['ratelimit.quota_refunded', { reservationId: id, cost: 1 }],
      ['ratelimit.quota_refunded', { reservationId: id, cost: 1 }],
    ]);
  });

  it('gives the whole cost back once and keeps the use of other reservations', async () => {
    const id = await committed(1);
    await committed(1);
    expect(await quotas.refund(id)).toBe(true);
    expect(await quotas.refund(id)).toBe(false);
    await quotas.commit(id);
    expect(await quotas.usage('exports.daily', 'a1')).toMatchObject({ used: 1, held: 0 });
  });

  it('gives nothing back for a hold that is open or released', async () => {
    const id = idOf(await quotas.reserve([exportItem('a1')], 'o1'));
    expect(await quotas.refund(id)).toBe(false);
    expect((await quotas.usage('exports.daily', 'a1')).held).toBe(1);
    await quotas.release(id);
    expect(await quotas.refund(id)).toBe(false);
  });

  it('refuses an unknown reservation and a cost that is no positive integer', async () => {
    await expect(quotas.refund('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'ratelimit.quota.reservation.unknown' });
    await expect(quotas.refund(await committed(1), { cost: 0 })).rejects.toMatchObject({ code: 'ratelimit.cost' });
  });

  it('rolls back with the transaction of the caller', async () => {
    const id = await committed(1);
    const stop = new Error('stop');
    const work = db.transaction(async (tx) => {
      await quotas.refund(id, { tx });
      throw stop;
    });
    await expect(work).rejects.toBe(stop);
    expect((await quotas.usage('exports.daily', 'a1')).used).toBe(1);
  });
});

describe('Quotas.commit and Quotas.release', () => {
  it('moves the hold to used on commit and drops it on release', async () => {
    const kept = idOf(await quotas.reserve([exportItem('a1')], 'o1'));
    const dropped = idOf(await quotas.reserve([exportItem('a1')], 'o2'));
    await quotas.commit(kept);
    await quotas.release(dropped);
    expect(await quotas.usage('exports.daily', 'a1')).toMatchObject({ used: 1, held: 0, remaining: 1 });
    expect(await quotas.usage('exports.group', 'g1')).toMatchObject({ used: 1, held: 0 });
  });

  it('changes nothing on a second commit', async () => {
    const id = idOf(await quotas.reserve([exportItem('a1')], 'o1'));
    await quotas.commit(id);
    await quotas.commit(id);
    await quotas.release(id);
    expect(await quotas.usage('exports.daily', 'a1')).toMatchObject({ used: 1, held: 0 });
  });

  it('throws ratelimit.quota.reservation.unknown for an unknown id', async () => {
    const err = await quotas.commit('00000000-0000-4000-8000-000000000000').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('ratelimit.quota.reservation.unknown');
  });
});

describe('Quotas.sweep', () => {
  it('expires a stale hold and keeps a hold whose effect is submitted or uncertain', async () => {
    await db.execute(sql`create table queue_effects (id uuid primary key, state text not null)`);
    const effects = ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002'];
    await db.execute(sql`insert into queue_effects values (${effects[0]}::uuid, 'submitted'), (${effects[1]}::uuid, 'uncertain')`);
    idOf(await quotas.reserve([exportItem('a1', { policy: 'exports.group', subject: 'g1' })], effects[0] ?? ''));
    idOf(await quotas.reserve([exportItem('a2')], effects[1] ?? ''));
    idOf(await quotas.reserve([exportItem('a3')], 'worker-1'));
    await clock.advance(3_600_000);
    expect(await quotas.sweep()).toEqual({ expired: 2, deleted: 0 });
    expect((await quotas.usage('exports.daily', 'a3')).held).toBe(0);
    expect((await quotas.usage('exports.daily', 'a2')).held).toBe(1);
    expect((await quotas.usage('exports.group', 'g1')).held).toBe(2);
  });

  it('commits a stale hold whose effect is confirmed and expires one whose effect failed', async () => {
    // An operator decision on the console settles the effect and commits no hold.
    await db.execute(sql`create table queue_effects (id uuid primary key, state text not null)`);
    const effects = { confirmed: '10000000-0000-4000-8000-000000000003', failed: '10000000-0000-4000-8000-000000000004' };
    await db.execute(sql`insert into queue_effects values (${effects.confirmed}::uuid, 'confirmed'), (${effects.failed}::uuid, 'failed')`);
    idOf(await quotas.reserve([exportItem('a1')], effects.confirmed));
    idOf(await quotas.reserve([exportItem('a2')], effects.failed));
    await clock.advance(3_600_000);
    // Each export holds two rows: exports.daily and its parent exports.group.
    expect(await quotas.sweep()).toEqual({ expired: 4, deleted: 0 });
    expect(await quotas.usage('exports.daily', 'a1')).toMatchObject({ used: 1, held: 0 });
    expect(await quotas.usage('exports.daily', 'a2')).toMatchObject({ used: 0, held: 0 });
    expect(await quotas.usage('exports.group', 'g1')).toMatchObject({ used: 1, held: 0 });
  });

  it('deletes settled holds and old windows after sweep.quotaDays', async () => {
    const id = idOf(await quotas.reserve([exportItem('a1')], 'o1'));
    await quotas.commit(id);
    await clock.advance(31 * 86_400_000);
    expect(await quotas.sweep()).toEqual({ expired: 0, deleted: 4 });
  });
});

describe('Quotas in the transaction of a caller', () => {
  it('leaves no hold and no reservation after the caller rolls back', async () => {
    const rollback = new LaunchwrightError('test.rollback', 'The caller rolls its transaction back.');
    const error = await db
      .transaction(async (tx) => {
        const kept = idOf(await quotas.reserve([exportItem('a1')], 'o1', { tx }));
        await quotas.commit(kept, { tx });
        await quotas.release(idOf(await quotas.reserve([exportItem('a1')], 'o2', { tx })), { tx });
        throw rollback;
      })
      .catch((e: unknown) => e);
    expect(error).toBe(rollback);
    const rows = await db.select().from(quotaReservations);
    expect({ rows, usage: await quotas.usage('exports.daily', 'a1') }).toMatchObject({ rows: [], usage: { used: 0, held: 0 } });
  });

  it('commits a hold with the transaction of the caller', async () => {
    await db.transaction(async (tx) => idOf(await quotas.reserve([exportItem('a1')], 'o1', { tx })));
    expect(await quotas.usage('exports.daily', 'a1')).toMatchObject({ held: 1 });
  });
});

describe('Quotas events', () => {
  it('emits one event per reserve, commit and release that changes a window', async () => {
    const kept = idOf(await quotas.reserve([exportItem('a1')], 'o1'));
    const dropped = idOf(await quotas.reserve([exportItem('a1', { cost: 1 })], 'o2'));
    await quotas.reserve([exportItem('a1')], 'o3');
    await quotas.commit(kept);
    await quotas.commit(kept);
    await quotas.release(dropped);
    await quotas.release(dropped);
    const items = [{ policy: 'exports.daily', subject: 'a1', cost: 1 }];
    expect(seen).toEqual([
      ['ratelimit.quota_reserved', { reservationId: kept, owner: 'o1', items }],
      ['ratelimit.quota_reserved', { reservationId: dropped, owner: 'o2', items }],
      ['ratelimit.quota_committed', { reservationId: kept }],
      ['ratelimit.quota_released', { reservationId: dropped }],
    ]);
  });
});

describe('Quotas events in the transaction of the change', () => {
  it('leaves no hold when the event write of a reserve fails', async () => {
    const failing = new Quotas(config, db, {
      clock,
      events: {
        emit: async () => {
          throw new Error('outbox write failed');
        },
      },
    });
    await expect(failing.reserve([exportItem('a1')], 'o1')).rejects.toThrow('outbox write failed');
    expect({ rows: await db.select().from(quotaReservations), usage: await quotas.usage('exports.daily', 'a1') }).toMatchObject({ rows: [], usage: { held: 0 } });
  });

  it('returns each committed change and logs a handler that fails after the commit', async () => {
    const lines: string[] = [];
    const log = jsonLogger({ write: (line) => void lines.push(line) });
    const app = createApp({ providers: [], config: {}, logger: log });
    app.events.on(quotaReserved, () => {
      throw new Error('handler down');
    });
    app.events.on(quotaCommitted, () => {
      throw new Error('handler down');
    });
    const holder = new Quotas(config, db, { clock, events: app.events, log });
    const id = idOf(await holder.reserve([exportItem('a1')], 'o1'));
    await holder.commit(id);
    expect(await quotas.usage('exports.daily', 'a1')).toMatchObject({ used: 1, held: 0 });
    const errors = lines.map((l) => JSON.parse(l) as { level: string; msg: string; op?: string; reservation?: string }).filter((l) => l.level === 'error');
    expect(errors.map((l) => [l.msg, l.op, l.reservation])).toEqual([
      ['ratelimit.quota.event', 'reserve', id],
      ['ratelimit.quota.event', 'commit', id],
    ]);
  });
});
