// A project upgraded to the stats module: the raw rows exist, the stats tables start empty and the
// trigger migration comes after the rows. Reads stay equal to a live count through the backfill.
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { type FakeClock, fakeClock, seededRandom } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DAY_MS, floorDay, HOUR_MS, type StatsEngine, statsTables } from '../../../src/index.mts';
import { insertOrders, liveByPlan, marks, type OrderInput, orderStats, ordersEngine, statOrders, T1, triggers } from '../../support/orders.mts';

const NOW = '2026-11-11T10:30:00Z';
/** The history: 30 days, so the default backfill of 7 days per run needs several runs. */
const HISTORY_DAYS = 30;
const PLANS = ['pro', 'basic', 'team'];

let db: Db;
let clock: FakeClock;
let engine: StatsEngine;

const now = () => new Date(NOW);
/** Every row of the history and the current hour. */
const whole = () => ({ from: new Date(floorDay(now()).getTime() - (HISTORY_DAYS + 1) * DAY_MS), to: new Date(now().getTime() + HOUR_MS) });

beforeAll(async () => {
  db = await createTestDb([...statsTables, statOrders]);
  const random = seededRandom();
  const rows: OrderInput[] = Array.from({ length: 400 }, () => ({
    at: new Date(now().getTime() - Math.floor(random() * HISTORY_DAYS * DAY_MS)),
    plan: PLANS[Math.floor(random() * PLANS.length)] as string,
    amountCents: 100 + Math.floor(random() * 900),
  }));
  await insertOrders(db, rows);
  await triggers(db, 'install');
  clock = fakeClock(NOW);
  engine = ordersEngine(db, clock);
});
afterAll(async () => {
  await db.close();
});

/** Per plan, and per UTC day and plan, from `read` and from a GROUP BY over the table. */
async function compared(): Promise<{ read: unknown; live: unknown }> {
  const w = whole();
  const byDay = await engine.read(orderStats, { tenantId: T1, measures: ['paid', 'revenue'], from: w.from, to: w.to, grain: 'day', groupBy: ['plan'] });
  const live = await db.execute(sql`select to_char(date_trunc('day', paid_at at time zone 'UTC'), 'YYYY-MM-DD') as day, plan, count(*)::int as paid, sum(amount_cents)::int as revenue
    from ${statOrders} group by 1, 2`);
  const totals = await engine.read(orderStats, { tenantId: T1, measures: ['paid', 'revenue'], from: w.from, to: w.to, groupBy: ['plan'] });
  return {
    read: {
      totals: Object.fromEntries(totals.current.map((r) => [r.plan, { paid: r.paid, revenue: r.revenue }])),
      days: Object.fromEntries(byDay.current.filter((r) => r.paid > 0).map((r) => [`${r.at?.toISOString().slice(0, 10)} ${r.plan}`, { paid: r.paid, revenue: r.revenue }])),
    },
    live: {
      totals: await liveByPlan(db, w),
      days: Object.fromEntries((live.rows as Array<{ day: string; plan: string; paid: number; revenue: number }>).map((r) => [`${r.day} ${r.plan}`, { paid: r.paid, revenue: r.revenue }])),
    },
  };
}

describe('reads of an upgraded project', () => {
  it('equal a live count before, during and after the backfill', async () => {
    // The rows came before the trigger migration, so no hour is marked.
    expect(await marks(db)).toEqual({ rows: 0, hours: 0 });
    expect(await engine.status()).toMatchObject([{ key: 'orders', lastRunAt: null, complete: false }]);
    const before = await compared();
    expect(before.read).toEqual(before.live);

    expect(await engine.run('orders')).toMatchObject({ complete: false });
    const during = await compared();
    expect(during.read).toEqual(during.live);

    // One run adds 7 days of history, so 30 days need at most 6 runs.
    let complete = false;
    for (let run = 2; run <= 6 && !complete; run++) {
      await clock.advance(5 * 60_000);
      complete = (await engine.run('orders')).complete;
    }
    expect(complete).toBe(true);
    const after = await compared();
    expect(after.read).toEqual(after.live);
  });
});
