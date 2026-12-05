// The vitals of a pg pool on the worker database of lw test.
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { sourceDatabase } from '../../../src/testing/index.mts';
import { type Db, openDb, watchDbVitals } from '../../../src/index.mts';
import { recordingSink, steppingClock } from '../../support/vitals.mts';

const url = await sourceDatabase({});
const open: Db[] = [];
afterEach(async () => {
  for (const db of open.splice(0)) await db.close();
});

describe('openDb vitals on pg', () => {
  it('notes the statement time, the checkout wait and the pool gauges', async () => {
    const sink = recordingSink();
    const db = openDb({ driver: 'pg', url, vitals: sink, clock: steppingClock(3) });
    open.push(db);
    await db.execute(sql`select 1`);
    await db.transaction(async (tx) => {
      await tx.execute(sql`select 2`);
    });
    expect(sink.sql.filter((s) => s.family === 'select')).toEqual([
      { role: 'primary', family: 'select', ms: 3 },
      { role: 'primary', family: 'select', ms: 3 },
    ]);
    expect(sink.waits).toEqual([
      { role: 'primary', ms: 3 },
      { role: 'primary', ms: 3 },
    ]);
    expect(sink.pools.get('primary')?.()).toEqual({ total: 1, idle: 1, waiting: 0 });
  });

  it('times a client that the pool opened before the watch', async () => {
    const sink = recordingSink();
    const db = openDb({ driver: 'pg', url });
    open.push(db);
    await db.execute(sql`select 1`);
    watchDbVitals(db, sink, steppingClock(5));
    await db.execute(sql`select 2`);
    expect(sink.sql.filter((s) => s.family === 'select')).toEqual([{ role: 'primary', family: 'select', ms: 5 }]);
    expect(sink.pools.get('primary')?.()).toEqual({ total: 1, idle: 1, waiting: 0 });
  });
});
