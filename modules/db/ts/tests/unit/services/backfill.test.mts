import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { appliedBackfills, backfillsTable, openDb, runBackfill } from '../../../src/index.mts';

/** The databases that a test opens. afterEach closes them, also when the test fails. */
const opened: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  for (const db of opened.splice(0)) await db.close();
});
function track<T extends { close(): Promise<void> }>(db: T): T {
  opened.push(db);
  return db;
}

describe('runBackfill', () => {
  it('runs a backfill once per database and records it in the same transaction', async () => {
    const db = track(openDb({ driver: 'pglite' }));
    await db.execute(sql`create table items (name text)`);
    let calls = 0;
    const fill = async (tx: typeof db): Promise<void> => {
      calls += 1;
      await tx.execute(sql`insert into items values ('filled')`);
    };
    expect(await runBackfill(db, 'demo@0.2.0', fill)).toBe(true);
    expect(await runBackfill(db, 'demo@0.2.0', fill)).toBe(false);
    expect(calls).toBe(1);
    expect(await appliedBackfills(db)).toEqual(['demo@0.2.0']);
    expect(backfillsTable(db.tables)).toBe('db_upgrades');
  });

  it('leaves no row and no record when the backfill fails, so the next run tries again', async () => {
    const db = track(openDb({ driver: 'pglite' }));
    await db.execute(sql`create table items (name text)`);
    await expect(
      runBackfill(db, 'demo@0.3.0', async (tx) => {
        await tx.execute(sql`insert into items values ('half')`);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect((await db.execute(sql`select count(*)::int as n from items`)).rows).toEqual([{ n: 0 }]);
    expect(await appliedBackfills(db)).toEqual([]);
    expect(await runBackfill(db, 'demo@0.3.0', async () => undefined)).toBe(true);
  });
});
