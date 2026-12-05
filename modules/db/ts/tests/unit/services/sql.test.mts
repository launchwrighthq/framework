import { and, eq, sql } from 'drizzle-orm';
import { integer, pgTable, text } from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { anyChanged, type Db, isSqlState, likeContains, likeEscape, openDb, pgError, setChanges, SQLSTATE } from '../../../src/index.mts';

const items = pgTable('items', {
  id: integer().primaryKey(),
  name: text().notNull(),
  note: text(),
});

let db: Db;
beforeEach(async () => {
  db = openDb({ driver: 'pglite' });
  await db.execute(sql`create table items (id integer primary key, name text not null, note text)`);
});
afterEach(async () => {
  await db.close();
});

/** The row version of item `id`: `xmin` changes on each write of the row. */
async function version(id: number): Promise<string> {
  const res = (await db.execute(sql`select xmin::text as v from items where id = ${id}`)) as unknown as { rows: Array<{ v: string }> };
  return res.rows[0]?.v ?? '';
}

describe('anyChanged', () => {
  it('skips the upsert write when no value changes', async () => {
    const upsert = (name: string, note: string | null) =>
      db
        .insert(items)
        .values({ id: 1, name, note })
        .onConflictDoUpdate({ target: items.id, set: { name: sql`excluded.name`, note: sql`excluded.note` }, setWhere: anyChanged(items.name, items.note) })
        .returning({ id: items.id });
    await upsert('a', null);
    const before = await version(1);
    expect(await upsert('a', null)).toEqual([]);
    expect(await version(1)).toBe(before);
    expect(await upsert('a', 'n')).toEqual([{ id: 1 }]);
  });
});

describe('setChanges', () => {
  it('writes the update only when a value of the set differs', async () => {
    await db.insert(items).values({ id: 1, name: 'a', note: null });
    const set = { name: 'a', note: null };
    expect(await db.update(items).set(set).where(and(eq(items.id, 1), setChanges(items, set))).returning({ id: items.id })).toEqual([]);
    const next = { note: 'n' };
    expect(await db.update(items).set(next).where(and(eq(items.id, 1), setChanges(items, next))).returning({ id: items.id })).toEqual([{ id: 1 }]);
    expect(setChanges(items, { unknown: 1 })).toBeUndefined();
  });
});

describe('pgError', () => {
  it('reads the SQLSTATE and constraint through the wrappers of the error', async () => {
    await db.insert(items).values({ id: 1, name: 'a' });
    const err = await db.insert(items).values({ id: 1, name: 'b' }).then(
      () => undefined,
      (e: unknown) => new LaunchwrightError('app.items.write', 'The write failed.', { cause: e }),
    );
    expect(pgError(err)).toEqual({ code: SQLSTATE.uniqueViolation, constraint: 'items_pkey' });
    expect(isSqlState(err, SQLSTATE.uniqueViolation, 'items_pkey')).toBe(true);
    expect(isSqlState(err, SQLSTATE.foreignKeyViolation)).toBe(false);
    expect(pgError(new Error('no code'))).toBeUndefined();
  });
});

describe('likeContains', () => {
  it('matches the metacharacters of the text as plain text', async () => {
    await db.insert(items).values([
      { id: 1, name: '50% off' },
      { id: 2, name: '500 off' },
      { id: 3, name: 'a_b' },
      { id: 4, name: 'axb' },
    ]);
    const find = async (text: string) =>
      (await db.select({ id: items.id }).from(items).where(sql`${items.name} like ${likeContains(text)}`).orderBy(items.id)).map((r) => r.id);
    expect(await find('0%')).toEqual([1]);
    expect(await find('a_b')).toEqual([3]);
    expect(likeEscape('a\\b')).toBe('a\\\\b');
  });
});
