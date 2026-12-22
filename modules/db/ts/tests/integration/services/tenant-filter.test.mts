// The tenant filter of the Db on real Postgres: tenant A never reads or changes a row of tenant B.
import { asc, eq, exists, getTableColumns, inArray, sql } from 'drizzle-orm';
import { alias, unionAll } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { asTenant, createDb, type Db, type RenameBy, type TableMap } from '../../../src/index.mts';
import { sourceDatabase } from '../../../src/testing/index.mts';
import { A, B, couriers, createShop, customers, fillShop, orders, ordersOf } from '../../support/tenant-tables.mts';

const MAP: TableMap = { shop: { orders: 'sales', customers: 'buyers' } };
const KINDS: Array<{ title: string; map: TableMap; renameBy: RenameBy }> = [
  { title: 'default names', map: {}, renameBy: 'name' },
  { title: 'a table map by name', map: MAP, renameBy: 'name' },
  { title: 'a table map by identity', map: MAP, renameBy: 'identity' },
];
const B_ROWS = [
  { number: 'N-1', total: 100 },
  { number: 'N-2', total: 101 },
];

const url = await sourceDatabase({});

const totals = (rows: Array<{ total: number | null }>): Array<number | null> => rows.map((r) => r.total).sort((x, y) => (x ?? 0) - (y ?? 0));
const refused = (code: string) => expect.objectContaining({ code });
const asA = <T,>(fn: () => PromiseLike<T> | T): Promise<T> => asTenant(A, fn);

describe.each(KINDS)('tenant filter of the Db with $title', ({ title, map, renameBy }) => {
  const schema = `lwdb_filter_${process.pid}_${title.replaceAll(' ', '_')}`;
  let db: Db;
  beforeAll(async () => {
    db = await createDb({ driver: 'pg', url, schema, tables: map, renameBy });
    await db.execute(sql.raw(`CREATE SCHEMA IF NOT EXISTS "${schema}"`));
    await createShop(db, map);
  });
  beforeEach(() => fillShop(db));
  afterAll(async () => {
    await db.execute(sql.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`));
    await db.close();
  });

  it('reads the rows of the ambient tenant in a select, a count and an alias', async () => {
    const o = alias(orders, 'o');
    expect(totals(await asA(() => db.select().from(orders)))).toEqual([1, 2]);
    expect(totals(await asA(() => db.select().from(o).where(eq(o.number, 'N-1'))))).toEqual([1]);
    expect(await asA(() => db.$count(orders))).toBe(2);
    expect(await asA(() => db.$count(o, eq(o.number, 'N-2')))).toBe(1);
    expect(await asA(() => db.orm.$count(orders, sql`true or true`))).toBe(2);
    const n = db.$count(orders, eq(orders.customer, couriers.label));
    expect(await asA(() => db.select({ code: couriers.code, n }).from(couriers).orderBy(couriers.code))).toEqual([
      { code: 'fast', n: 2 },
      { code: 'slow', n: 0 },
    ]);
  });

  it('keeps a raw or condition of the caller inside the tenant', async () => {
    expect(totals(await asA(() => db.select().from(orders).where(sql`false or true`)))).toEqual([1, 2]);
    await asA(() => db.update(orders).set({ total: 5 }).where(sql`false or true`));
    await asA(() => db.delete(orders).where(sql`false or true`));
    expect(await ordersOf(db, A)).toEqual([]);
    expect(await ordersOf(db, B)).toEqual(B_ROWS);
  });

  it('keeps an inner, a left and a cross join inside the tenant', async () => {
    const inner = db.select({ total: orders.total, name: customers.name }).from(orders).innerJoin(customers, sql`false or true`);
    expect((await asA(() => inner)).map((r) => [r.total, r.name]).sort()).toEqual([
      [1, 'ann'],
      [2, 'ann'],
    ]);
    const left = db.select({ label: couriers.label, total: orders.total }).from(couriers).leftJoin(orders, eq(orders.total, 100)).orderBy(couriers.label);
    expect(await asA(() => left)).toEqual([
      { label: 'ann', total: null },
      { label: 'bea', total: null },
    ]);
    expect(totals(await asA(() => db.select({ total: orders.total }).from(couriers).crossJoin(orders)))).toEqual([1, 1, 2, 2]);
  });

  it('drops the unmatched rows of the other tenant in a right and a full join', async () => {
    const never = sql`false`;
    expect(totals(await asA(() => db.select({ total: orders.total }).from(couriers).rightJoin(orders, never)))).toEqual([1, 2]);
    const right = db.select({ name: customers.name, label: couriers.label }).from(customers).rightJoin(couriers, eq(customers.name, couriers.label)).orderBy(couriers.label);
    expect(await asA(() => right)).toEqual([
      { name: 'ann', label: 'ann' },
      { name: null, label: 'bea' },
    ]);
    const full = await asA(() => db.select().from(customers).fullJoin(alias(orders, 'o'), never));
    expect(full).toHaveLength(3);
    expect(JSON.stringify(full)).not.toContain(B);
  });

  it('keeps a subquery, an exists and a lateral join inside the tenant', async () => {
    const sub = db.select({ total: orders.total }).from(orders).as('sub');
    expect(totals(await asA(() => db.select().from(sub)))).toEqual([1, 2]);
    const dear = db.select().from(orders).where(eq(orders.total, 100));
    expect(await asA(() => db.select().from(couriers).where(exists(dear)))).toEqual([]);
    const known = inArray(couriers.label, db.select({ name: customers.name }).from(customers));
    expect(await asA(() => db.select({ label: couriers.label }).from(couriers).where(known))).toEqual([{ label: 'ann' }]);
    const last = db.select({ total: orders.total }).from(orders).where(eq(orders.customer, couriers.label)).orderBy(asc(orders.total)).limit(1).as('last');
    expect(await asA(() => db.select({ label: couriers.label, total: last.total }).from(couriers).leftJoinLateral(last, sql`true`).orderBy(couriers.label))).toEqual([
      { label: 'ann', total: 1 },
      { label: 'bea', total: null },
    ]);
  });

  it('keeps a CTE that reads and a CTE that writes inside the tenant', async () => {
    const read = db.$with('r').as(db.select({ total: orders.total }).from(orders));
    const written = db.$with('w').as(db.update(orders).set({ total: sql`${orders.total} + 10` }).returning({ total: orders.total }));
    expect(totals(await asA(() => db.with(read).select().from(read)))).toEqual([1, 2]);
    expect(totals(await asA(() => db.with(written).select().from(written)))).toEqual([11, 12]);
    expect(await ordersOf(db, B)).toEqual(B_ROWS);
  });

  it('keeps each side of a set operation inside the tenant', async () => {
    const all = () => db.select({ total: orders.total }).from(orders);
    expect(totals(await asA(() => unionAll(all(), all())))).toEqual([1, 1, 2, 2]);
    expect(totals(await asA(() => all().except(all().where(eq(orders.total, 1)))))).toEqual([2]);
  });

  it('changes only rows of the tenant in an update with FROM and joins', async () => {
    const updated = await asA(() => db.update(orders).set({ total: 9 }).from(customers).where(sql`true or true`).returning({ total: orders.total }));
    expect(updated).toHaveLength(2);
    const joined = db.update(orders).set({ total: 8 }).from(couriers).leftJoin(customers, eq(customers.name, couriers.label)).where(eq(orders.customer, customers.name));
    await asA(() => joined);
    await asA(() => db.update(orders).set({ total: 7 }).from(couriers).rightJoin(customers, sql`false`).where(eq(customers.name, 'bea')));
    expect((await ordersOf(db, A)).map((r) => r.total)).toEqual([8, 8]);
    expect(await ordersOf(db, B)).toEqual(B_ROWS);
  });

  it('deletes only rows of the tenant', async () => {
    expect(totals(await asA(() => db.delete(orders).returning({ total: orders.total })))).toEqual([1, 2]);
    expect(await ordersOf(db, B)).toEqual(B_ROWS);
  });

  it('sets the tenant of an insert and refuses a row or a change for another tenant', async () => {
    const insert = (number: string, tenantId?: string) => asA(() => db.insert(orders).values({ number, total: 3, ...(tenantId ? { tenantId } : {}) }).returning());
    expect((await insert('N-3')).map((r) => r.tenantId)).toEqual([A]);
    expect((await insert('N-4', A)).map((r) => r.tenantId)).toEqual([A]);
    await expect(insert('N-5', B)).rejects.toEqual(refused('db.tenant.mismatch'));
    await expect(asA(() => db.insert(orders).values({ number: 'N-5', total: 5, tenantId: sql`${B}::uuid` }))).rejects.toEqual(refused('db.tenant.mismatch'));
    await expect(asA(() => db.update(orders).set({ tenantId: B }))).rejects.toEqual(refused('db.tenant.mismatch'));
    expect(await ordersOf(db, B)).toEqual(B_ROWS);
  });

  it('puts the ambient tenant into the rows of an insert from a select', async () => {
    const copy = (suffix: string) => ({
      ...getTableColumns(orders),
      id: sql<string>`gen_random_uuid()`.as('id'),
      number: sql<string>`${orders.number} || ${suffix}::text`.as('number'),
    });
    await asA(() => db.insert(orders).select(db.select(copy('-copy')).from(orders)));
    const theirs = sql<string>`${B}::uuid`.as('tenant_id');
    await asA(() => db.insert(orders).select((qb) => qb.select({ ...copy('-qb'), tenantId: theirs }).from(orders).where(eq(orders.number, 'N-1'))));
    expect((await ordersOf(db, A)).map((r) => r.number)).toEqual(['N-1', 'N-1-copy', 'N-1-qb', 'N-2', 'N-2-copy']);
    await expect(asA(() => db.insert(orders).select(sql`select 1`))).rejects.toEqual(refused('db.tenant.raw'));
    expect(await ordersOf(db, B)).toEqual(B_ROWS);
  });

  it('upserts into the row of the tenant when both tenants hold the value', async () => {
    const upsert = (d: Pick<Db, 'insert'>, total: number) =>
      d.insert(orders).values({ number: 'N-1', total }).onConflictDoUpdate({ target: orders.number, set: { total: sql`excluded.total` }, setWhere: sql`false or true` });
    await asA(() => upsert(db, 50));
    await asA(() => db.transaction((tx) => tx.transaction((sp) => upsert(sp, 51).returning())));
    await asA(() => db.orm.transaction((tx) => upsert(tx, 52).returning()));
    await asA(() => db.insert(orders).values({ number: 'N-2', total: 0 }).onConflictDoNothing({ target: orders.number }));
    await asA(() => db.insert(orders).values({ number: 'N-2', total: 0 }).onConflictDoNothing());
    expect(await ordersOf(db, A)).toEqual([
      { number: 'N-1', total: 52 },
      { number: 'N-2', total: 2 },
    ]);
    expect(await ordersOf(db, B)).toEqual(B_ROWS);
  });

  it('leaves the row of the other tenant when an upsert hits its primary key or its global key', async () => {
    const [theirs] = await asTenant(B, () => db.insert(orders).values({ number: 'N-9', total: 9, publicCode: 'global' }).returning());
    const byId = db.insert(orders).values({ id: theirs?.id as string, number: 'X', total: 0 }).onConflictDoUpdate({ target: orders.id, set: { total: 0 } }).returning();
    const byCode = db.insert(orders).values({ number: 'Y', total: 0, publicCode: 'global' }).onConflictDoUpdate({ target: orders.publicCode, set: { total: 0 } }).returning();
    expect([await asA(() => byId), await asA(() => byCode)]).toEqual([[], []]);
    expect(await ordersOf(db, B)).toEqual([...B_ROWS, { number: 'N-9', total: 9 }]);
  });
});
