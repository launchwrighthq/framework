// Every way to put a tenant table into SQL that the client does not filter, on PGlite.
import { eq, sql, type SQL } from 'drizzle-orm';
import { alias, customType, pgMaterializedView, pgTable, pgView, QueryBuilder, text } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acrossTenants, asTenant, col, type Db, inTenants, openDb, rawInTenant, sharedView, table } from '../../../src/index.mts';
import { createTestDb } from '../../../src/testing/index.mts';
import { A, B, couriers, fillShop, orders, ordersOf, SHOP_TABLES } from '../../support/tenant-tables.mts';

const refused = expect.objectContaining({ code: 'db.tenant.raw' });
const asA = <T,>(fn: () => PromiseLike<T> | T): Promise<T> => asTenant(A, fn);
const name = sql.identifier('shop_orders');
const best = sql<string>`(select max(number) from ${orders})`;

let db: Db;
beforeAll(async () => {
  db = await createTestDb(SHOP_TABLES);
  await db.execute(sql`create view all_orders as select total from shop_orders`);
  await db.execute(sql`create view courier_labels as select label from shop_couriers`);
  await fillShop(db);
});
afterAll(() => db.close());

describe('the name of a tenant table as an identifier', () => {
  it('is refused in each statement and position', async () => {
    const queries: Record<string, () => SQL> = {
      from: () => sql`select * from ${sql.identifier(db.tableName('shop', 'orders'))}`,
      'a schema before it': () => sql`select * from public.${name}`,
      'a schema identifier before it': () => sql`select * from ${sql.identifier('public')}.${name}`,
      'a comma list': () => sql`select * from ${couriers} c, ${name} o`,
      'a comma after a join': () => sql`select * from ${couriers} c join ${couriers} d on true, ${name}`,
      parentheses: () => sql`select * from (${couriers} c cross join ${name})`,
      'a comment between': () => sql`select * from /* the ${sql.raw('orders')} */ ${name}`,
      'a keyword split over two parts': () => sql`select * ${sql.raw('fr')}${sql.raw('om')} ${name}`,
      'a subquery': () => sql`select 1 where exists (select 1 from ${name})`,
      update: () => sql`update ${name} set total = 0`,
      delete: () => sql`delete from only ${name}`,
      insert: () => sql`insert into ${name} (number) values ('x')`,
      truncate: () => sql`truncate ${couriers}, ${name}`,
      'a second statement': () => sql`select 1; delete from ${name}`,
    };
    const code = (query: () => SQL) => asA(() => db.execute(query())).then(() => 'ran', (error: { code?: string }) => error.code);
    const seen = await Promise.all(Object.entries(queries).map(async ([title, query]) => [title, await code(query)]));
    expect(seen).toEqual(Object.keys(queries).map((title) => [title, 'db.tenant.raw']));
  });

  it('is refused in each part of a built query', async () => {
    const inside = sql`exists (select 1 from ${name})`;
    await expect(asA(() => db.select({ n: sql`1` }).from(sql`${name}`))).rejects.toEqual(refused);
    await expect(asA(() => db.select({ n: sql`1` }).from(couriers).leftJoin(sql`${name}`, sql`true`))).rejects.toEqual(refused);
    await expect(asA(() => db.select().from(couriers).where(inside))).rejects.toEqual(refused);
    await expect(asA(() => db.delete(couriers).where(inside))).rejects.toEqual(refused);
    await expect(asA(() => db.$count(sql`${name}`))).rejects.toEqual(refused);
  });

  it('passes as the name of a column or an alias, and in a string', async () => {
    const query = sql`select label as ${name}, 'from ' || ${'x'} as t from ${couriers} order by ${name}`;
    expect((await asA(() => db.execute(query))).rows).toHaveLength(2);
    expect((await asA(() => db.execute(sql`select 1 as n where 1 is distinct from ${2}`))).rows).toEqual([{ n: 1 }]);
  });

  it('is the name that the Db renders under its table map', async () => {
    const tables = { shop: { orders: 'sales' } };
    const byName = openDb({ driver: 'pg', url: 'postgresql://u@127.0.0.1:1/app', tables });
    const byIdentity = openDb({ driver: 'pg', url: 'postgresql://u@127.0.0.1:1/app', tables, renameBy: 'identity' });
    const read = (target: Db, id: string) => asA(() => target.select({ n: sql`1` }).from(sql`${sql.identifier(id)}`).toSQL().sql);
    try {
      await expect(read(byName, 'sales')).rejects.toEqual(refused);
      await expect(read(byName, 'shop_orders')).rejects.toEqual(refused);
      await expect(read(byIdentity, 'sales')).rejects.toEqual(refused);
      expect(await read(byIdentity, 'shop_orders')).toBe('select 1 from "shop_orders"');
    } finally {
      await byName.close();
      await byIdentity.close();
    }
  });
});

describe('SQL that a value holds', () => {
  const read = customType<{ data: string; driverData: string }>({ dataType: () => 'text', toDriver: (value) => sql`(select max(number) from ${orders} where ${value} <> '')` });
  const notes = pgTable('plain_notes', {
    id: text('id').primaryKey(),
    made: text('made').$defaultFn(() => best),
    changed: text('changed').$onUpdate(() => best),
    typed: read('typed'),
  });

  it('is refused in a parameter', async () => {
    const param = sql.param(best);
    await expect(asA(() => db.execute(sql`select ${param}`))).rejects.toEqual(refused);
    await expect(asA(() => db.select({ param: sql`${param}` }).from(couriers))).rejects.toEqual(refused);
    await expect(asA(() => db.select().from(couriers).where(eq(couriers.label, param)))).rejects.toEqual(refused);
  });

  it('is refused from the encoder of a column type', async () => {
    await expect(asA(() => db.insert(notes).values({ id: '1', made: 'x', typed: 'v' }))).rejects.toEqual(refused);
    await expect(asA(() => db.update(notes).set({ changed: 'x', typed: 'v' }))).rejects.toEqual(refused);
    await expect(asA(() => db.select({ id: notes.id }).from(notes).where(eq(notes.typed, 'v')))).rejects.toEqual(refused);
  });

  it('is refused from the default and the update function of a column', async () => {
    await expect(asA(() => db.insert(notes).values({ id: '1' }))).rejects.toEqual(refused);
    await expect(asA(() => db.update(notes).set({ made: 'x' }))).rejects.toEqual(refused);
  });
});

describe('a view', () => {
  const opaque = pgView('all_orders', { total: text() }).existing();
  const labels = sharedView(pgView('courier_labels', { label: text() }).existing());

  it('is refused when the client filters its query, because Postgres runs the view without the filter', async () => {
    const sealed = pgView('all_orders').as(db.select({ total: orders.total }).from(orders) as never);
    await expect(asA(() => db.select().from(sealed as never))).rejects.toEqual(refused);
    await expect(asA(() => db.select().from(couriers).innerJoin(sealed as never, sql`true`))).rejects.toEqual(refused);
    await expect(asA(() => db.$count(sealed as never))).rejects.toEqual(refused);
    await expect(asA(() => db.execute(sql`select * from ${sealed}`))).rejects.toEqual(refused);
  });

  it('is refused when its tables are unknown, also under an alias and in a refresh', async () => {
    const stored = pgMaterializedView('stored', { total: text() }).existing();
    await expect(asA(() => db.select().from(opaque))).rejects.toEqual(refused);
    await expect(asA(() => db.select({ n: sql`1` }).from(alias(opaque as never, 'v') as never))).rejects.toEqual(refused);
    await expect(asA(() => db.select().from(couriers).leftJoin(opaque, sql`true`))).rejects.toEqual(refused);
    await expect(asA(() => db.execute(sql`select * from ${opaque}`))).rejects.toEqual(refused);
    await expect(asA(() => db.refreshMaterializedView(stored))).rejects.toEqual(refused);
    await expect((async () => db.select().from(opaque))()).rejects.toEqual(refused);
  });

  it('is refused when a tenant table stands in the plain text of its query', async () => {
    const written = pgView('all_orders', { total: text() }).as(sql`select total from shop_orders`);
    await expect(asA(() => db.select().from(written))).rejects.toEqual(refused);
    await expect(asA(() => db.select().from(sharedView(written)))).rejects.toEqual(refused);
  });

  it('is read with sharedView, and in a raw frame', async () => {
    expect(await asA(() => db.select().from(labels))).toHaveLength(2);
    expect(await db.select().from(couriers).innerJoin(labels, eq(labels.label, couriers.label))).toHaveLength(2);
    expect(await acrossTenants('read the orders of all tenants', () => db.select().from(opaque))).toHaveLength(4);
    expect(await asA(() => rawInTenant('a view that the test reads whole', () => db.select().from(opaque)))).toHaveLength(4);
  });

  it('is refused behind a builder that no Db made', async () => {
    const plain = new QueryBuilder();
    const joined = plain.select({ label: couriers.label }).from(couriers).innerJoin(opaque, sql`true`);
    await expect(asA(() => db.select().from(joined.as('sub')))).rejects.toEqual(refused);
    const shared = plain.select({ label: couriers.label }).from(couriers).innerJoin(alias(couriers, 'c'), sql`true`);
    expect((await asA(() => db.execute(sql`select count(*)::int as n from ${shared.as('sub')}`))).rows).toEqual([{ n: 4 }]);
  });
});

describe('SQL that joins a query after its check', () => {
  it('is refused when it is appended to a built query', async () => {
    const append = (): SQL => {
      const query = db.select({ total: orders.total }).from(orders).getSQL();
      query.append(sql` union all select total from ${orders}`);
      return query;
    };
    await expect(asA(() => db.execute(append()))).rejects.toEqual(refused);
    await expect(asA(() => db.select().from(couriers).where(sql`exists (${append()})`))).rejects.toEqual(refused);
  });

  it('does not reach the query when it is appended to a fragment of it', async () => {
    const where = sql`true`;
    const { rows } = await asA(() => {
      const query = db.select({ label: couriers.label }).from(couriers).where(where).getSQL();
      where.append(sql` and exists (select 1 from ${orders} where false)`);
      return db.execute(query);
    });
    expect(rows).toHaveLength(2);
  });
});

describe('a second declaration of a tenant table', () => {
  const loose = table('shop', 'orders', { id: col.id(), number: col.text(), total: col.integer() }, { tenant: false });
  const plain = pgTable('shop_orders', { number: text('number') });

  it('is refused in each query', async () => {
    await expect(asA(() => db.select().from(loose))).rejects.toEqual(refused);
    await expect(asA(() => db.select().from(alias(loose, 'l')))).rejects.toEqual(refused);
    await expect(asA(() => db.select().from(couriers).innerJoin(loose, sql`true`))).rejects.toEqual(refused);
    await expect(asA(() => db.insert(loose).values({ number: 'x', total: 1 }))).rejects.toEqual(refused);
    await expect(asA(() => db.update(loose).set({ total: 1 }))).rejects.toEqual(refused);
    await expect(asA(() => db.delete(loose))).rejects.toEqual(refused);
    await expect(asA(() => db.select().from(plain))).rejects.toEqual(refused);
    expect(await ordersOf(db, B)).toHaveLength(2);
  });
});

describe('an SQL part of an unknown kind', () => {
  class Later {}
  Object.defineProperty(Later, Symbol.for('drizzle:entityKind'), { value: 'PgLater' });

  it('is refused and named', async () => {
    const named = expect.objectContaining({ code: 'db.tenant.raw', context: { tables: ['an SQL part of the unknown kind PgLater'] } });
    await expect(asA(() => db.execute(sql`select ${new Later()}`))).rejects.toEqual(named);
    await expect(inTenants([A], () => db.select().from(couriers).where(sql`${new Later()}`))).rejects.toEqual(named);
  });
});
