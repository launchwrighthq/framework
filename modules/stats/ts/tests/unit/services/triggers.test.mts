import { col, type Db, STATEMENT_BREAKPOINT, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { integer, text, timestamp } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { statsTables } from '../../../src/schema/index.mts';
import { count, rollupOf, sum } from '../../../src/services/declare.mts';
import { triggerName } from '../../../src/services/triggers.mts';
import { DAY_MS, floorHour, HOUR_MS } from '../../../src/services/types.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';

const trigOrders = table('app', 'trig_orders', {
  id: col.id(),
  tenantId: col.tenantId(),
  plan: text(),
  note: text(),
  amountCents: integer(),
  paidAt: timestamp({ withTimezone: true, mode: 'date' }),
});

const declare = (over: { key?: string; trailingHours?: number } = {}) =>
  rollupOf(trigOrders, {
    key: over.key ?? 'trig',
    at: trigOrders.paidAt,
    dims: { plan: trigOrders.plan },
    measures: { paid: count(), revenue: sum(trigOrders.amountCents) },
    ...(over.trailingHours === undefined ? {} : { trailingHours: over.trailingHours }),
  });

async function run(db: Db, script: string): Promise<void> {
  for (const statement of script.split(STATEMENT_BREAKPOINT)) await db.execute(sql.raw(statement));
}

let db: Db;
/** The start of the test, read from the database, so that every old row is days older than the current hour. */
let base: Date;

beforeAll(async () => {
  db = await createTestDb([...statsTables, trigOrders]);
  await run(db, declare().triggerSql(db).install);
});
beforeEach(async () => {
  await db.execute(sql`truncate trig_orders, stats_marks`);
  const [row] = (await db.execute(sql`select now() as now`)).rows as Array<{ now: Date | string }>;
  base = new Date(row?.now ?? '');
});
afterAll(async () => {
  await db.close();
});

const ago = (ms: number) => new Date(base.getTime() - ms);

async function insertOld(...moments: Date[]): Promise<void> {
  await db.insert(trigOrders).values(moments.map((paidAt, i) => ({ tenantId: T1, plan: 'pro', note: 'n', amountCents: 10 + i, paidAt })));
}

async function clearMarks(): Promise<void> {
  await db.execute(sql`delete from stats_marks`);
}

async function marks(): Promise<string[]> {
  const result = await db.execute(sql`select hour from stats_marks where source = 'trig' order by hour`);
  return (result.rows as Array<{ hour: Date | string }>).map((r) => new Date(r.hour).toISOString());
}

const hourOf = (at: Date) => floorHour(at).toISOString();

describe('rollupTriggerSql', () => {
  it('marks nothing for an insert into the current hour', async () => {
    await db.execute(sql`insert into trig_orders (tenant_id, plan, amount_cents, paid_at) values (${T1}, 'pro', 5, now()), (${T1}, 'pro', 6, now())`);
    expect(await marks()).toEqual([]);
  });

  it('marks the hour of a backdated insert', async () => {
    const old = ago(3 * DAY_MS);
    await insertOld(old);
    expect(await marks()).toEqual([hourOf(old)]);
    const [mark] = (await db.execute(sql`select until <= now() as due from stats_marks`)).rows;
    expect(mark).toEqual({ due: true });
  });

  it('marks nothing for an update of an unread column', async () => {
    await insertOld(ago(3 * DAY_MS));
    await clearMarks();
    await db.execute(sql`update trig_orders set note = 'changed'`);
    expect(await marks()).toEqual([]);
  });

  it('marks the hour of an update of a read column', async () => {
    const old = ago(3 * DAY_MS);
    await insertOld(old);
    await clearMarks();
    await db.execute(sql`update trig_orders set plan = 'basic'`);
    expect(await marks()).toEqual([hourOf(old)]);
  });

  it('marks the old and the new hour of a moved timestamp', async () => {
    const old = ago(3 * DAY_MS);
    const moved = ago(3 * DAY_MS + 5 * HOUR_MS);
    await insertOld(old);
    await clearMarks();
    await db.execute(sql`update trig_orders set paid_at = ${moved.toISOString()}::timestamptz`);
    expect(await marks()).toEqual([hourOf(moved), hourOf(old)]);
  });

  it('marks the hour of a deleted old row', async () => {
    const old = ago(4 * DAY_MS);
    await insertOld(old);
    await clearMarks();
    await db.execute(sql`delete from trig_orders`);
    expect(await marks()).toEqual([hourOf(old)]);
  });

  it('marks each hour once for a bulk update over three hours', async () => {
    const hours = [0, 1, 2].map((h) => ago(2 * DAY_MS + h * HOUR_MS));
    await insertOld(...hours.flatMap((h) => Array.from({ length: 10 }, (_, i) => new Date(floorHour(h).getTime() + i * 60_000))));
    await clearMarks();
    await db.execute(sql`update trig_orders set amount_cents = amount_cents + 1`);
    expect(await marks()).toEqual(hours.map(hourOf).sort());
  });

  it('marks the hour of a row whose primary key changes', async () => {
    const old = ago(3 * DAY_MS);
    await insertOld(old);
    await clearMarks();
    await db.execute(sql`update trig_orders set id = gen_random_uuid()`);
    expect(await marks()).toEqual([hourOf(old)]);
  });

  it('comments each function with the key and the hash', async () => {
    const t = declare().triggerSql(db);
    const result = await db.execute(sql`select proname, obj_description(oid, 'pg_proc') as comment from pg_proc where proname like 'stats_mark_trig_%' order by proname`);
    expect(result.rows).toEqual(
      ['stats_mark_trig_del', 'stats_mark_trig_ins', 'stats_mark_trig_upd'].map((proname) => ({ proname, comment: `stats:trig:${t.hash}` })),
    );
    expect(t.functions).toEqual(['stats_mark_trig_ins', 'stats_mark_trig_upd', 'stats_mark_trig_del']);
  });

  it('hashes the install text without the comments', () => {
    const t = declare().triggerSql(db);
    expect(t.hash).toMatch(/^[0-9a-f]{12}$/);
    expect(declare().triggerSql(db).hash).toBe(t.hash);
    expect(declare({ trailingHours: 3 }).triggerSql(db).hash).not.toBe(t.hash);
    expect(t.install).toContain(`comment on function stats_mark_trig_ins() is 'stats:trig:${t.hash}'`);
  });

  it('drops the triggers and functions of a rollup', async () => {
    const other = declare({ key: 'trig-drop' }).triggerSql(db);
    await run(db, other.install);
    await run(db, other.drop);
    const left = await db.execute(sql`select count(*)::int as n from pg_proc where proname like 'stats_mark_trig_drop_%'`);
    const triggers = await db.execute(sql`select count(*)::int as n from pg_trigger where tgname like 'stats_mark_trig_drop_%'`);
    expect([left.rows[0], triggers.rows[0]]).toEqual([{ n: 0 }, { n: 0 }]);
  });

  it('names the physical tables of the table map', async () => {
    const mapped = await createTestDb([], { tableMap: { stats: { marks: 'kept_marks' }, app: { trig_orders: 'shop_orders' } } });
    const t = declare().triggerSql(mapped);
    await mapped.close();
    expect(t.install).toContain('insert into "kept_marks"');
    expect(t.install).toContain('on "shop_orders"');
  });
});

describe('triggerName', () => {
  it('keeps three distinct names under the identifier limit for a long key', () => {
    const key = `k${'x'.repeat(62)}`;
    const names = (['ins', 'upd', 'del'] as const).map((e) => triggerName(key, e));
    expect(new Set(names).size).toBe(3);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(63);
    expect(triggerName('a-b', 'ins')).toBe('stats_mark_a_b_ins');
  });
});
