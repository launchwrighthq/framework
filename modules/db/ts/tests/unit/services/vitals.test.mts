import { createApp } from '@launchwrighthq/kernel';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { DB, dbProvider, type Db, openDb, watchDbVitals } from '../../../src/index.mts';
import { sqlFamily } from '../../../src/services/vitals.mts';
import { recordingSink, steppingClock } from '../../support/vitals.mts';

const open: Db[] = [];
afterEach(async () => {
  for (const db of open.splice(0)) await db.close();
});

describe('sqlFamily', () => {
  it('reads the family from the first keyword of a statement', () => {
    expect(['SELECT 1', '  insert into t values (1)', 'Update t set a = 1', 'delete from t', 'with x as (select 1) select * from x', 'create table t (a int)'].map(sqlFamily)).toEqual([
      'select',
      'insert',
      'update',
      'delete',
      'other',
      'other',
    ]);
  });
});

describe('openDb vitals', () => {
  it('notes each PGlite statement with its family and time, also inside a transaction', async () => {
    const sink = recordingSink();
    const db = openDb({ driver: 'pglite', vitals: sink, clock: steppingClock(7) });
    open.push(db);
    await db.execute(sql`create table t (a int)`);
    // PGlite reads its type catalogue on the first query. The test keeps only its own statements.
    sink.sql.splice(0);
    await db.execute(sql`insert into t values (1)`);
    await db.transaction(async (tx) => {
      await tx.execute(sql`update t set a = 2`);
    });
    await db.execute(sql`select a from t`);
    expect(sink.sql.filter((s) => s.family !== 'other')).toEqual([
      { role: 'primary', family: 'insert', ms: 7 },
      { role: 'primary', family: 'update', ms: 7 },
      { role: 'primary', family: 'select', ms: 7 },
    ]);
  });
});

describe('watchDbVitals', () => {
  it('notes the SQL of the Db of the app from the watch on, after boot ran its own statements', async () => {
    const sink = recordingSink();
    const app = createApp({ providers: [dbProvider], config: { db: { driver: 'pglite' } } });
    await app.boot();
    watchDbVitals(app.get(DB), sink);
    sink.sql.splice(0);
    await app.get(DB).execute(sql`select 2`);
    await app.shutdown();
    expect(sink.sql.map((s) => s.family)).toEqual(['select']);
  });

  it('refuses a second watch of one Db and a Db of a transaction', async () => {
    const db = openDb({ driver: 'pglite', vitals: recordingSink() });
    open.push(db);
    expect(() => watchDbVitals(db, recordingSink())).toThrow(expect.objectContaining({ code: 'db.vitals.twice' }));
    await db.transaction(async (tx) => {
      expect(() => watchDbVitals(tx, recordingSink())).toThrow(expect.objectContaining({ code: 'db.vitals.source' }));
    });
  });
});
