import { sql } from 'drizzle-orm';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Db, openDb, searchTerm, searchWhere } from '../../../src/index.mts';

const people = pgTable('people', {
  id: uuid().primaryKey(),
  handle: text().notNull(),
  name: text().notNull(),
});

const ANN = '0190f0f0-0000-7000-8000-000000000001';
const BOB = '0190f0f0-0000-7000-8000-000000000002';
const PCT = '0190f0f0-0000-7000-8000-000000000003';

let db: Db;
beforeEach(async () => {
  db = openDb({ driver: 'pglite' });
  await db.execute(sql`create table people (id uuid primary key, handle text not null, name text not null)`);
  await db.insert(people).values([
    { id: ANN, handle: 'ann', name: 'Ann Lee' },
    { id: BOB, handle: 'bob_r', name: 'Bob Ray' },
    { id: PCT, handle: 'bobxr', name: '100% Pct' },
  ]);
});
afterEach(async () => {
  await db.close();
});

/** The ids of the rows that the search `q` finds. */
async function find(q: string): Promise<string[]> {
  const rows = await db
    .select({ id: people.id })
    .from(people)
    .where(searchWhere(q, { id: [people.id], text: [people.handle, people.name] }));
  return rows.map((r) => r.id).sort();
}

describe('searchTerm', () => {
  it('trims the text and drops one leading at sign', () => {
    expect([searchTerm('  @ann '), searchTerm('@'), searchTerm(undefined), searchTerm('a@b')]).toEqual(['ann', null, null, 'a@b']);
  });
});

describe('searchWhere', () => {
  it('matches a handle written with or without the at sign', async () => {
    expect(await find('@ann')).toEqual([ANN]);
    expect(await find('ANN')).toEqual([ANN]);
  });

  it('matches a whole id exactly and never a part of it', async () => {
    expect(await find(BOB.toUpperCase())).toEqual([BOB]);
    expect(await find(BOB.slice(0, 8))).toEqual([]);
  });

  it('escapes the LIKE wildcards of the term', async () => {
    expect(await find('b_r')).toEqual([BOB]);
    expect(await find('%')).toEqual([PCT]);
  });

  it('gives no condition for an empty term', () => {
    expect(searchWhere('  ', { text: [people.name] })).toBeUndefined();
  });
});
