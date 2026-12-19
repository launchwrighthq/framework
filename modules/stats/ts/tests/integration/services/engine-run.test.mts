// A run next to a transaction that stays open on another connection of the test Postgres. PGlite
// has one connection, so no other transaction is open while a run reads pg_stat_activity.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOUR_MS, statsTables } from '../../../src/index.mts';
import { liveByPlan, marks, ordersEngine, readByPlan, statOrders, syncClock, T1, triggers } from '../../support/orders.mts';

const worker = await committedDb({ tables: [...statsTables, statOrders] });
let pool: Db;

beforeAll(async () => {
  await triggers(worker.db, 'install');
  pool = await createDb({ driver: 'pg', url: worker.url });
});
afterAll(async () => {
  await pool.close();
});

describe('runSource', () => {
  it('counts the write of a transaction that stays open for 3 hours of runs', async () => {
    const clock = fakeClock();
    const engine = ordersEngine(worker.db, clock);
    let release!: () => void;
    const held = new Promise<void>((done) => {
      release = done;
    });
    let written!: (hour: Date) => void;
    const hourOf = new Promise<Date>((done) => {
      written = done;
    });
    // The row goes into the hour before the hour of the transaction start: inside the trailing
    // window of 2 hours, so the insert trigger writes no mark.
    const open = pool.transaction(async (tx) => {
      const result = await tx.execute(
        sql`insert into ${statOrders} (tenant_id, plan, country, amount_cents, user_id, paid_at)
          values (${T1}, 'pro', 'DE', 700, 'u1', date_trunc('hour', now() at time zone 'UTC') at time zone 'UTC' - interval '1 hour')
          returning paid_at`,
      );
      written(new Date((result.rows[0] as { paid_at: string | Date }).paid_at));
      await held;
    });
    const hour = await hourOf;
    const window = { from: hour, to: new Date(hour.getTime() + HOUR_MS) };

    try {
      await syncClock(worker.db, clock);
      await engine.run('orders');
      await clock.advance(3 * HOUR_MS);
      await engine.run('orders');
    } finally {
      release();
    }
    await open;
    expect(await marks(worker.db)).toEqual({ rows: 0, hours: 0 });
    // The hour lies in the coverage now, and the stored hour has no row yet.
    expect(await readByPlan(engine, window)).toEqual({});

    await clock.advance(5 * 60_000);
    await engine.run('orders');
    expect(await readByPlan(engine, window)).toEqual(await liveByPlan(worker.db, window));
    expect(await readByPlan(engine, window)).toEqual({ pro: { paid: 1, revenue: 700 } });
  });
});
