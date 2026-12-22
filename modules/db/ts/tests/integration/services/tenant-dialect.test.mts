// The frames around the queries of a Db on real Postgres: refusals, run time against build time, and parallel requests.
import { eq, exists, sql } from 'drizzle-orm';
import { alias, pgMaterializedView, pgView, QueryBuilder, text } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acrossTenants, asTenant, createDb, type Db, inTenants, rawInTenant, scopedQuery, tenantScope } from '../../../src/index.mts';
import { sourceDatabase } from '../../../src/testing/index.mts';
import { A, B, couriers, createShop, customers, fillShop, orders, ordersOf } from '../../support/tenant-tables.mts';

const B_ROWS = [
  { number: 'N-1', total: 100 },
  { number: 'N-2', total: 101 },
];
const totals = (rows: unknown[]): number[] => (rows as Array<{ total: number }>).map((r) => r.total).sort((x, y) => x - y);
const refused = (code: string) => expect.objectContaining({ code });
const asA = <T,>(fn: () => PromiseLike<T> | T): Promise<T> => asTenant(A, fn);

const schema = `lwdb_frames_${process.pid}`;
let db: Db;
beforeAll(async () => {
  db = await createDb({ driver: 'pg', url: await sourceDatabase({}), schema });
  await db.execute(sql.raw(`CREATE SCHEMA IF NOT EXISTS "${schema}"`));
  await createShop(db);
  await db.execute(sql`create view all_orders as select total from shop_orders`);
  await db.execute(sql`create materialized view stored_orders as select total from shop_orders`);
  await db.execute(sql`create view courier_labels as select label from shop_couriers`);
});
beforeEach(() => fillShop(db));
afterAll(async () => {
  await db.execute(sql.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`));
  await db.close();
});

describe('a query with no tenant', () => {
  it('throws db.tenant.missing with the table name, and a shared table stays readable', async () => {
    const missing = expect.objectContaining({ code: 'db.tenant.missing', context: { table: 'shop.orders' } });
    const run = async (fn: () => PromiseLike<unknown>) => fn();
    await expect(run(() => db.select().from(orders))).rejects.toEqual(missing);
    await expect(run(() => db.select().from(couriers).fullJoin(orders, sql`true`))).rejects.toEqual(missing);
    await expect(run(() => db.insert(orders).values({ number: 'x', total: 1 }))).rejects.toEqual(missing);
    await expect(run(() => db.update(orders).set({ total: 1 }))).rejects.toEqual(missing);
    await expect(run(() => db.delete(orders))).rejects.toEqual(missing);
    await expect(run(() => db.$count(orders))).rejects.toEqual(missing);
    expect(await db.$count(couriers)).toBe(2);
  });
});

describe('raw SQL on a tenant table', () => {
  const nested = sql`exists (select 1 from ${sql`${alias(orders, 'o')}`})`;
  const best = sql<string>`(select max(number) from ${orders})`;

  it('throws db.tenant.raw in execute(), also for a table deep in the SQL', async () => {
    await expect(asA(() => db.execute(sql`select * from ${orders}`))).rejects.toEqual(refused('db.tenant.raw'));
    await expect(asA(() => db.execute(sql`select ${sql.join([best, sql`1`], sql`, `)}`))).rejects.toEqual(refused('db.tenant.raw'));
    await expect(asA(() => db.execute(sql`select 1 where ${nested}`))).rejects.toEqual(refused('db.tenant.raw'));
    expect(totals((await asA(() => db.execute(db.select({ total: orders.total }).from(orders)))).rows)).toEqual([1, 2]);
  });

  it('throws db.tenant.raw inside a part of a built query', async () => {
    const raw = refused('db.tenant.raw');
    await expect(asA(() => db.select().from(couriers).where(nested))).rejects.toEqual(raw);
    await expect(asA(() => db.select({ best }).from(couriers))).rejects.toEqual(raw);
    await expect(asA(() => db.select({ n: sql`1` }).from(sql`${orders}`))).rejects.toEqual(raw);
    await expect(asA(() => db.select().from(couriers).orderBy(best))).rejects.toEqual(raw);
    await expect(asA(() => db.update(couriers).set({ label: best }))).rejects.toEqual(raw);
    await expect(asA(() => db.insert(couriers).values({ code: 'x', label: best }))).rejects.toEqual(raw);
    await expect(asA(() => db.insert(couriers).values({ code: 'fast', label: 'x' }).onConflictDoUpdate({ target: couriers.code, set: { label: best } }))).rejects.toEqual(raw);
    await expect(asA(() => db.delete(couriers).where(nested))).rejects.toEqual(raw);
  });

  it('runs in rawInTenant, where a built query keeps its filter', async () => {
    const both = await asA(() =>
      rawInTenant('a query that the builder cannot write', async (tenant) => [
        totals((await db.execute(sql`select total from ${orders} where ${orders.tenantId} = ${tenant}`)).rows),
        totals(await db.select().from(orders)),
      ]),
    );
    expect(both).toEqual([
      [1, 2],
      [1, 2],
    ]);
  });

  it('covers a view and a materialized view over a tenant table', async () => {
    const o = alias(orders, 'o');
    const plain = pgView('all_orders').as((qb) => qb.select({ total: orders.total }).from(orders));
    const joined = pgView('all_orders').as((qb) => qb.select({ total: o.total }).from(couriers).innerJoin(o, eq(o.customer, couriers.label)));
    const stored = pgMaterializedView('stored_orders').as((qb) => qb.select({ total: o.total }).from(o));
    const shared = pgView('courier_labels', { label: text() }).as(sql`select label from ${couriers}`);
    await expect(asA(() => db.select().from(plain))).rejects.toEqual(refused('db.tenant.raw'));
    await expect(asA(() => db.select().from(joined))).rejects.toEqual(refused('db.tenant.raw'));
    await expect(asA(() => db.refreshMaterializedView(stored))).rejects.toEqual(refused('db.tenant.raw'));
    expect(await db.select().from(shared)).toHaveLength(2);
    const seen = await acrossTenants('refresh and read the view of all tenants', async () => {
      await db.refreshMaterializedView(stored);
      return [totals(await db.select().from(stored)), totals(await db.select().from(plain))];
    });
    expect(seen).toEqual([
      [1, 2, 100, 101],
      [1, 2, 100, 101],
    ]);
  });

  it('covers a builder that no Db made', async () => {
    const plain = new QueryBuilder();
    const o = alias(orders, 'o');
    const eager = plain.select({ v: couriers.label }).from(couriers).union(plain.select({ v: o.number }).from(o)).as('eager');
    await expect(asA(() => db.select().from(eager))).rejects.toEqual(refused('db.tenant.raw'));
    await expect(asA(() => db.select().from(couriers).where(exists(plain.select().from(o))))).rejects.toEqual(refused('db.tenant.raw'));
    expect(await db.select().from(couriers).where(exists(plain.select().from(couriers)))).toHaveLength(2);
  });
});

describe('a query that is built before it runs', () => {
  it('takes the tenant of the run, and so does its subquery', async () => {
    const { query } = await asA(() => ({ query: db.select().from(db.select({ total: orders.total }).from(orders).as('sub')) }));
    expect(totals(await asTenant(B, () => query))).toEqual([100, 101]);
    await expect((async () => query)()).rejects.toEqual(refused('db.tenant.missing'));
  });

  it('loses the right to raw SQL outside acrossTenants', async () => {
    const { sub } = await acrossTenants('build raw SQL for a run elsewhere', () => ({ sub: db.select({ total: sql<number>`total`.as('total') }).from(sql`${orders}`).as('sub') }));
    await expect(asA(() => db.select().from(sub))).rejects.toEqual(refused('db.tenant.raw'));
    const { raw } = await acrossTenants('render raw SQL for a run elsewhere', () => ({ raw: db.execute(sql`select total from ${orders}`) }));
    await expect(asA(() => raw)).rejects.toEqual(refused('db.tenant.prepared'));
  });

  it('refuses a named prepared statement, also in a transaction and a savepoint', async () => {
    const prepared = refused('db.tenant.prepared');
    await expect(asA(() => db.select().from(orders).prepare('all'))).rejects.toEqual(prepared);
    await expect(asA(() => db.transaction(async (tx) => tx.select().from(orders).prepare('all')))).rejects.toEqual(prepared);
    await expect(asA(() => db.orm.transaction((tx) => tx.transaction(async (sp) => sp.select().from(orders).prepare('all'))))).rejects.toEqual(prepared);
    expect(await db.select({ code: couriers.code }).from(couriers).where(eq(couriers.code, 'fast')).prepare('courier').execute()).toEqual([{ code: 'fast' }]);
  });

  it('refuses an unnamed prepared query in another tenant', async () => {
    const query = db.select({ total: orders.total }).from(orders).where(eq(orders.number, sql.placeholder('n')));
    const { ofA } = await asA(() => ({ ofA: query.prepare(undefined as never) }));
    expect(await asA(() => ofA.execute({ n: 'N-1' }))).toEqual([{ total: 1 }]);
    await expect(asTenant(B, () => ofA.execute({ n: 'N-1' }))).rejects.toEqual(refused('db.tenant.prepared'));
  });
});

describe('a session that a tenant holds', () => {
  it('locks only the rows of the tenant with select for update', async () => {
    const both = await asA(() =>
      db.transaction(async (tx) => [
        totals(await tx.select().from(orders).for('update', { of: orders })),
        totals(await asTenant(B, () => db.select().from(orders).for('update', { noWait: true }))),
      ]),
    );
    expect(both).toEqual([
      [1, 2],
      [100, 101],
    ]);
  });

  it('keeps the filter on a held connection', async () => {
    expect(totals(await asA(() => db.connection((conn) => conn.select().from(orders))))).toEqual([1, 2]);
    const held = await asA(() => db.reserve());
    try {
      expect(await asTenant(B, () => held.db.transaction((tx) => tx.select({ total: orders.total }).from(orders)))).toHaveLength(2);
      await expect((async () => held.db.select().from(orders))()).rejects.toEqual(refused('db.tenant.missing'));
    } finally {
      held.release();
    }
  });

  it('keeps the filter in a savepoint that rolls back', async () => {
    const undo = new Error('undo');
    const left = await asA(() =>
      db.transaction(async (tx) => {
        const failed = tx.transaction(async (sp) => {
          await sp.delete(orders);
          throw undo;
        });
        await expect(failed).rejects.toBe(undo);
        return tx.$count(orders);
      }),
    );
    expect(left).toBe(2);
    expect(await ordersOf(db, B)).toEqual(B_ROWS);
  });

  it('hands a notification to the listener outside the tenant that opened the connection', async () => {
    let arrived!: (outcome: unknown) => void;
    const heard = new Promise((resolve) => (arrived = resolve));
    const read = () => db.$count(orders).then(arrived, (error: { code: string }) => arrived(error.code));
    const stop = await asA(() => db.listen('lw_tenant_frames', () => void read()));
    try {
      await asA(() => db.execute(sql`select pg_notify('lw_tenant_frames', 'go')`));
      expect(await heard).toBe('db.tenant.missing');
    } finally {
      await stop();
    }
  });
});

describe('inTenants', () => {
  it('reads the rows of the given tenants only', async () => {
    expect(totals(await inTenants([A, B], () => db.select().from(orders)))).toEqual([1, 2, 100, 101]);
    expect(totals(await inTenants([B], () => db.select().from(orders)))).toEqual([100, 101]);
    expect(await inTenants([], () => db.select().from(orders))).toEqual([]);
  });

  it('refuses each write and raw SQL', async () => {
    const many = refused('db.tenant.many');
    await expect(inTenants([A], () => db.insert(orders).values({ number: 'x', total: 1 }))).rejects.toEqual(many);
    await expect(inTenants([A], () => db.update(orders).set({ total: 1 }))).rejects.toEqual(many);
    await expect(inTenants([A], () => db.delete(orders))).rejects.toEqual(many);
    await expect(inTenants([A], () => db.execute(sql`delete from ${orders}`))).rejects.toEqual(refused('db.tenant.raw'));
  });
});

describe('acrossTenants', () => {
  it('reads and writes the rows of every tenant, raw SQL included', async () => {
    await acrossTenants('a repair of all orders', async () => {
      expect(totals(await db.select().from(orders))).toEqual([1, 2, 100, 101]);
      await db.execute(sql`update ${orders} set total = total + 1`);
      await db.update(orders).set({ total: 0 }).where(eq(orders.number, 'N-1'));
    });
    expect([await ordersOf(db, A), await ordersOf(db, B)].map(totals)).toEqual([
      [0, 3],
      [0, 102],
    ]);
  });

  it('refuses an insert that names no tenant', async () => {
    const insert = (tenantId?: string) => acrossTenants('one order', () => db.insert(orders).values({ number: 'N-3', total: 3, ...(tenantId ? { tenantId } : {}) }));
    await expect(insert()).rejects.toEqual(refused('db.tenant.missing'));
    await insert(B);
    expect(await ordersOf(db, B)).toEqual([...B_ROWS, { number: 'N-3', total: 3 }]);
  });
});

describe('scopedQuery on a tenant table', () => {
  const scoped = () => scopedQuery(db, orders, tenantScope(A));

  it('reads its tenant in each frame that holds the tenant', async () => {
    expect(await scoped().count()).toBe(2);
    expect(await asA(() => scoped().first(eq(orders.number, 'N-1')))).toMatchObject({ total: 1, tenantId: A });
    expect(await inTenants([A, B], () => scoped().count())).toBe(2);
    expect(await acrossTenants('the scope stays narrower', () => scoped().count())).toBe(2);
  });

  it('refuses the frame of another tenant and a write in inTenants', async () => {
    await expect(asTenant(B, () => scoped().select())).rejects.toEqual(refused('db.tenant.mismatch'));
    await expect(asTenant(B, () => scoped().insert({ number: 'x', total: 1 }))).rejects.toEqual(refused('db.tenant.mismatch'));
    await expect(inTenants([B], () => scoped().count())).rejects.toEqual(refused('db.tenant.mismatch'));
    await expect(inTenants([A, B], () => scoped().delete())).rejects.toEqual(refused('db.tenant.many'));
    expect(await ordersOf(db, B)).toEqual(B_ROWS);
  });
});

describe('parallel requests', () => {
  const tenantId = { tenantId: orders.tenantId };

  /** One request of a tenant: reads, a transaction with a savepoint, and two queries at one time. Gives the tenant of each row. */
  async function request(n: number): Promise<string[]> {
    const mine = eq(orders.number, `R-${n}`);
    const rows = [];
    await db.execute(sql`select pg_sleep(${(n % 5) / 200})`);
    rows.push(...(await db.select(tenantId).from(orders)));
    await db.transaction(async (tx) => {
      rows.push(...(await tx.insert(orders).values({ number: `R-${n}`, total: n }).returning(tenantId)));
      await tx.execute(sql`select pg_sleep(${(n % 3) / 200})`);
      rows.push(...(await tx.update(orders).set({ total: n + 1 }).where(mine).returning(tenantId)));
      rows.push(...(await tx.transaction((sp) => sp.select(tenantId).from(orders).innerJoin(customers, sql`true`))));
    });
    const pair = await Promise.all([db.select(tenantId).from(orders), db.select({ tenantId: customers.tenantId }).from(customers)]);
    return [...rows, ...pair.flat()].map((r) => r.tenantId);
  }

  it('keeps 50 interleaved requests of two tenants apart across awaits and transactions', async () => {
    const tenantOf = (n: number) => (n % 2 === 0 ? A : B);
    const seen = await Promise.all(Array.from({ length: 50 }, (_, n) => asTenant(tenantOf(n), () => request(n))));
    expect(seen.map((tenants) => [...new Set(tenants)])).toEqual(seen.map((_, n) => [tenantOf(n)]));
    expect(await Promise.all([A, B].map((t) => asTenant(t, () => db.$count(orders, sql`number like 'R-%'`))))).toEqual([25, 25]);
  });
});
