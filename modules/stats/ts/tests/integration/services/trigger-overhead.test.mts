// A measurement of the trigger cost on the test Postgres: 100,000 rows written in batches of
// 10,000, with and without the triggers of one declared rollup. The test prints the times and
// asserts only the marks, because a time depends on the host.
import { committedDb } from '@launchwrighthq/db/testing';
import { type SQL, sql } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { statsTables } from '../../../src/index.mts';
import { marks, statOrders, T1, triggers } from '../../support/orders.mts';

const ROWS = 100_000;
const BATCH = 10_000;
/** The old rows spread over this many UTC hours, 3 days back and more. */
const OLD_HOURS = 24;

const worker = await committedDb({ tables: [...statsTables, statOrders] });

beforeAll(async () => {
  await triggers(worker.db, 'install');
});
afterEach(async () => {
  await triggers(worker.db, 'install');
});

/** Rows `from + 1` to `from + BATCH`: current-hour rows at `now()`, or old rows over `OLD_HOURS` hours by `n`. */
const insertBatch = (from: number, at: 'now' | 'old') =>
  sql`insert into ${statOrders} (tenant_id, n, plan, country, amount_cents, user_id, paid_at)
    select ${T1}::uuid, g, 'pro', 'DE', 100, 'u' || g,
      ${at === 'now' ? sql`now()` : sql`(date_trunc('hour', now() at time zone 'UTC') at time zone 'UTC') - interval '3 days' - (g % ${OLD_HOURS}) * interval '1 hour'`}
    from generate_series(${from + 1}::int, ${from + BATCH}::int) as g`;

const updateBatch = (from: number) => sql`update ${statOrders} set plan = 'team' where n > ${from} and n <= ${from + BATCH}`;

/** Runs one statement per batch of `ROWS`, each in its own transaction. Gives the milliseconds of all batches. */
async function timed(statement: (from: number) => SQL): Promise<number> {
  let ms = 0;
  for (let from = 0; from < ROWS; from += BATCH) {
    const started = performance.now();
    await worker.db.execute(statement(from));
    ms += performance.now() - started;
  }
  return ms;
}

async function emptyTables(): Promise<void> {
  await worker.db.execute(sql`truncate ${statOrders}, stats_marks`);
}

function report(name: string, ms: number): void {
  console.log(`stats trigger overhead: ${name}: ${ROWS} rows in batches of ${BATCH}: ${ms.toFixed(0)} ms`);
}

describe('the triggers of a declared rollup under load', () => {
  it('writes no mark for 100,000 current-hour inserts', async () => {
    await triggers(worker.db, 'drop');
    report('current-hour inserts, no trigger', await timed((from) => insertBatch(from, 'now')));
    await emptyTables();
    await triggers(worker.db, 'install');
    report('current-hour inserts, trigger', await timed((from) => insertBatch(from, 'now')));
    expect(await marks(worker.db)).toEqual({ rows: 0, hours: 0 });
  });

  it('writes one mark per distinct hour of each update of 100,000 old rows', async () => {
    for (let from = 0; from < ROWS; from += BATCH) await worker.db.execute(insertBatch(from, 'old'));
    await triggers(worker.db, 'drop');
    report('old-row updates, no trigger', await timed(updateBatch));
    await worker.db.execute(sql`update ${statOrders} set plan = 'pro'`);
    await triggers(worker.db, 'install');
    await worker.db.execute(sql`truncate stats_marks`);
    report('old-row updates, trigger', await timed(updateBatch));
    // Each batch of consecutive `n` holds rows of every one of the OLD_HOURS hours.
    expect(await marks(worker.db)).toEqual({ rows: (ROWS / BATCH) * OLD_HOURS, hours: OLD_HOURS });
  });
});
