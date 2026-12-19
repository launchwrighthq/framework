// The triggers on the test Postgres of lw test: writers on two connections at once, and a writer
// in another language. PGlite runs one transaction at a time and no other process reaches it.
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DAY_MS, floorHour, HOUR_MS, statsTables } from '../../../src/index.mts';
import { insertOrders, liveByPlan, marks, ordersEngine, readByPlan, statOrders, syncClock, triggers } from '../../support/orders.mts';

/** The root of the uv workspace, where `uv run --no-sync` finds the venv with psycopg. */
const REPO_ROOT = resolve(import.meta.dirname, '../../../../../..');

const worker = await committedDb({ tables: [...statsTables, statOrders] });
let pool: Db;

beforeAll(async () => {
  await triggers(worker.db, 'install');
  pool = await createDb({ driver: 'pg', url: worker.url });
});
afterAll(async () => {
  await pool.close();
});

/** Two old rows of one UTC hour, three days back, counted by one run. Gives their ids and that hour. */
async function countedOldRows(clock: FakeClock): Promise<{ ids: string[]; hour: Date }> {
  await syncClock(worker.db, clock);
  const hour = new Date(floorHour(clock.date()).getTime() - 3 * DAY_MS);
  const ids = await insertOrders(worker.db, [{ at: new Date(hour.getTime() + 60_000) }, { at: new Date(hour.getTime() + 120_000) }]);
  await syncClock(worker.db, clock);
  await ordersEngine(worker.db, clock).run('orders');
  return { ids, hour };
}

describe('the triggers of a declared rollup', () => {
  it('lets two transactions mark one hour without a lock wait', async () => {
    const clock = fakeClock();
    const { ids, hour } = await countedOldRows(clock);
    const window = { from: hour, to: new Date(hour.getTime() + HOUR_MS) };
    let release!: () => void;
    const held = new Promise<void>((done) => {
      release = done;
    });
    let entered!: () => void;
    const first = new Promise<void>((done) => {
      entered = done;
    });
    // The first transaction holds its mark open until the second one has committed. A lock wait
    // of the second one fails at its lock_timeout of 200 ms.
    const a = pool.transaction(async (tx) => {
      await tx.update(statOrders).set({ plan: 'team' }).where(eq(statOrders.id, ids[0] as string));
      entered();
      await held;
    });
    await first;
    const b = pool.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '200ms'`);
      await tx.update(statOrders).set({ plan: 'team' }).where(eq(statOrders.id, ids[1] as string));
    });
    const outcome = await b.then(
      () => 'committed',
      (cause: unknown) => cause,
    );
    release();
    expect(outcome).toBe('committed');
    await expect(a).resolves.toBeUndefined();
    expect(await marks(worker.db)).toEqual({ rows: 2, hours: 1 });

    await syncClock(worker.db, clock);
    const engine = ordersEngine(worker.db, clock);
    await engine.run('orders');
    expect(await readByPlan(engine, window)).toEqual(await liveByPlan(worker.db, window));
    expect(Object.keys(await readByPlan(engine, window))).toEqual(['team']);
  });

  it('counts an update from a Python psycopg writer after one run', async () => {
    const clock = fakeClock();
    const { ids, hour } = await countedOldRows(clock);
    const window = { from: hour, to: new Date(hour.getTime() + HOUR_MS) };
    const code = [
      'import os, psycopg',
      'with psycopg.connect(os.environ["STATS_TEST_URL"]) as conn:',
      '    conn.execute("update stat_orders set plan = %s where id = %s", ("team", os.environ["STATS_TEST_ID"]))',
    ].join('\n');
    await promisify(execFile)('uv', ['run', '--no-sync', '--quiet', 'python', '-I', '-c', code], {
      cwd: REPO_ROOT,
      env: { ...process.env, STATS_TEST_URL: worker.url, STATS_TEST_ID: ids[0] as string },
    });
    expect(await marks(worker.db)).toEqual({ rows: 1, hours: 1 });
    const engine = ordersEngine(worker.db, clock);
    // The stored hour serves the read until a run counts the hour again.
    expect(await readByPlan(engine, window)).toEqual({ pro: { paid: 2, revenue: 201 } });

    await syncClock(worker.db, clock);
    await engine.run('orders');
    expect(await readByPlan(engine, window)).toEqual(await liveByPlan(worker.db, window));
    expect(await readByPlan(engine, window)).toEqual({ pro: { paid: 1, revenue: 101 }, team: { paid: 1, revenue: 100 } });
  });
});
