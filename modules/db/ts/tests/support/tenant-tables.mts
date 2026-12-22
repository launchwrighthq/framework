import { asc, eq } from 'drizzle-orm';
import { acrossTenants, asTenant, buildSnapshot, col, type Db, diffSnapshots, EMPTY_SNAPSHOT, sql, table, type TableMap, uniqueIndex } from '../../src/index.mts';

export const A = '0190f0f0-0000-7000-8000-00000000000a';
export const B = '0190f0f0-0000-7000-8000-00000000000b';

/** The tables of a small shop: two tenant tables and one table that the tenants share. */
export const customers = table('shop', 'customers', { id: col.id(), name: col.text() }, { tenant: true });
export const orders = table(
  'shop',
  'orders',
  { id: col.id(), number: col.text().unique(), total: col.integer(), customer: col.text().nullable(), publicCode: col.text().nullable() },
  { tenant: true, extra: (t) => [acrossTenants(uniqueIndex().on(t.publicCode))] },
);
export const couriers = table('shop', 'couriers', { code: col.text().primaryKey(), label: col.text() }, { tenant: false });

export const SHOP_TABLES = [customers, orders, couriers];

/** Makes the shop tables in the schema of `db`, under the table map `map`. */
export async function createShop(db: Db, map: TableMap = {}): Promise<void> {
  for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot(SHOP_TABLES, map))) await db.execute(sql.raw(statement));
}

/** Empties the shop. Then gives each tenant one customer and two orders, with order numbers that both tenants hold. */
export async function fillShop(db: Db): Promise<void> {
  await acrossTenants('empty the shop before a test', async () => {
    for (const t of [orders, customers, couriers]) await db.delete(t);
  });
  await db.insert(couriers).values([
    { code: 'fast', label: 'ann' },
    { code: 'slow', label: 'bea' },
  ]);
  const shops = [
    { tenant: A, name: 'ann', total: 1 },
    { tenant: B, name: 'bea', total: 100 },
  ];
  for (const { tenant, name, total } of shops) {
    await asTenant(tenant, async () => {
      await db.insert(customers).values({ name });
      await db.insert(orders).values([
        { number: 'N-1', total, customer: name },
        { number: 'N-2', total: total + 1, customer: 'ann' },
      ]);
    });
  }
}

/** The orders of a tenant as they are, read past the filter of the ambient tenant. */
export function ordersOf(db: Db, tenant: string): Promise<Array<{ number: string; total: number }>> {
  return acrossTenants('read the rows of one tenant in a test', () =>
    db.select({ number: orders.number, total: orders.total }).from(orders).where(eq(orders.tenantId, tenant)).orderBy(asc(orders.number)),
  );
}
