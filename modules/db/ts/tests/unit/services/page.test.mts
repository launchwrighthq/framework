import { sql } from 'drizzle-orm';
import { integer, pgTable } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Db, openDb, PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX, paged, pageInput, pageWindow } from '../../../src/index.mts';

const items = pgTable('items', { id: integer().primaryKey() });

describe('pageInput', () => {
  it('fills the first page and the default size', () => {
    expect(pageInput().parse({})).toEqual({ page: 1, pageSize: PAGE_SIZE_DEFAULT });
  });

  it('refuses a page size above the limit on the pageSize field', () => {
    const result = pageInput({ max: 50 }).safeParse({ pageSize: 51 });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path)).toEqual([['pageSize']]);
  });

  it('keeps the default size within a lower limit', () => {
    expect(pageInput({ max: 10 }).parse({}).pageSize).toBe(10);
  });
});

describe('pageWindow', () => {
  it('turns a page into a limit and an offset', () => {
    expect(pageWindow({ page: 3, pageSize: 20 })).toEqual({ limit: 20, offset: 40 });
  });

  it('refuses a page size above the limit with db.page.invalid', () => {
    expect(() => pageWindow({ pageSize: PAGE_SIZE_MAX + 1 })).toThrow(expect.objectContaining({ code: 'db.page.invalid' }));
  });

  it('refuses page zero with db.page.invalid', () => {
    expect(() => pageWindow({ page: 0 })).toThrow(expect.objectContaining({ code: 'db.page.invalid' }));
  });
});

describe('paged', () => {
  let db: Db;
  beforeEach(async () => {
    db = openDb({ driver: 'pglite' });
    await db.execute(sql`create table items (id integer primary key)`);
    await db.execute(sql`insert into items select generate_series(1, 7)`);
  });
  afterEach(async () => {
    await db.close();
  });

  it('reads the rows of the second page only', async () => {
    const rows = await paged(db.select().from(items).orderBy(items.id), { page: 2, pageSize: 3 });
    expect(rows.map((r) => r.id)).toEqual([4, 5, 6]);
  });
});
