// The SQL text that the filtering dialect builds, and the relational queries of a hand-made database.
import { and, createTableRelationsHelpers, eq, extractTablesRelationalConfig, relations, sql } from 'drizzle-orm';
import { PgDatabase, PgDialect, QueryBuilder } from 'drizzle-orm/pg-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { asTenant, type Db, DEFAULT_TENANT_ID, openDb } from '../../../src/index.mts';
import { bindAppTenant, releaseAppTenant } from '../../../src/services/tenant-context.mts';
import { createTestDb } from '../../../src/testing/index.mts';
import { A, B, couriers, customers, fillShop, orders, SHOP_TABLES } from '../../support/tenant-tables.mts';

let db: Db;
beforeAll(async () => {
  db = await createTestDb(SHOP_TABLES);
  await fillShop(db);
});
const app = {};
afterEach(() => releaseAppTenant(app));
afterAll(() => db.close());

const refused = (code: string) => expect.objectContaining({ code });
const queryOfA = (build: () => { toSQL(): { sql: string; params: unknown[] } }) => asTenant(A, () => build().toSQL());

describe('TenantDialect', () => {
  it('puts the tenant first and the condition of the caller in parentheses', async () => {
    expect(await queryOfA(() => db.select({ n: orders.number }).from(orders).where(eq(orders.number, 'N-1')))).toEqual({
      sql: 'select "number" from "shop_orders" where "shop_orders"."tenant_id" = $1 and ("shop_orders"."number" = $2)',
      params: [A, 'N-1'],
    });
  });

  it('builds the SQL of drizzle byte for byte when no tenant table takes part', () => {
    const plain = new QueryBuilder(new PgDialect());
    const where = and(eq(couriers.code, 'fast'), sql`a or b`);
    const on = sql`true or false`;
    expect(db.select().from(couriers).fullJoin(sql`other`, on).where(where).toSQL()).toEqual(plain.select().from(couriers).fullJoin(sql`other`, on).where(where).toSQL());
    const upsert = db.insert(couriers).values({ code: 'x', label: 'y' }).onConflictDoUpdate({ target: couriers.code, set: { label: 'z' }, setWhere: sql`a or b` });
    expect(upsert.toSQL().sql).toBe('insert into "shop_couriers" ("code", "label") values ($1, $2) on conflict ("code") do update set "label" = $3 where a or b');
  });

  it.each([
    { title: 'a tenant key', target: orders.number, text: '("tenant_id","number")' },
    { title: 'the primary key', target: orders.id, text: '("id")' },
    { title: 'a key in acrossTenants()', target: orders.publicCode, text: '("public_code")' },
  ])('writes the conflict target of an upsert on $title', async ({ target, text }) => {
    const query = await queryOfA(() => db.insert(orders).values({ number: 'x', total: 1 }).onConflictDoUpdate({ target, set: { total: 2 } }));
    const clause = query.sql.replace(/^.* on conflict /, '').replaceAll(/\$\d+/g, '$n');
    expect(clause).toBe(`${text} do update set "total" = $n where "shop_orders"."tenant_id" = $n`);
  });

  it('filters a relational query and its relations over the session of the Db', async () => {
    const schema = {
      customers,
      orders,
      ordersRelations: relations(orders, ({ one }) => ({ buyer: one(customers, { fields: [orders.customer], references: [customers.name] }) })),
      customersRelations: relations(customers, ({ many }) => ({ orders: many(orders) })),
    };
    const { tables, tableNamesMap } = extractTablesRelationalConfig(schema, createTableRelationsHelpers);
    const { dialect, session } = db.orm as unknown as { dialect: PgDialect; session: never };
    const relational = new PgDatabase(dialect, session, { fullSchema: schema, schema: tables, tableNamesMap } as never) as unknown as {
      query: { customers: { findMany(config: unknown): Promise<Array<{ name: string; orders: Array<{ total: number }> }>> } };
    };
    const read = async () => {
      const found = await relational.query.customers.findMany({ with: { orders: { columns: { total: true } } }, where: sql`false or true` });
      return found.map((c) => ({ name: c.name, totals: c.orders.map((o) => o.total).sort() }));
    };
    expect(await asTenant(A, read)).toEqual([{ name: 'ann', totals: [1, 2] }]);
    expect(await asTenant(B, read)).toEqual([{ name: 'bea', totals: [100] }]);
    await expect(read()).rejects.toEqual(refused('db.tenant.missing'));
  });
});

describe('defaultTenant of openDb', () => {
  const opened: Db[] = [];
  afterEach(async () => {
    for (const d of opened.splice(0)) await d.close();
  });
  const paramsWith = (defaultTenant: boolean | undefined) => {
    const d = openDb({ driver: 'pg', url: 'postgresql://u@127.0.0.1:1/app', defaultTenant });
    opened.push(d);
    return () => d.select({ n: orders.number }).from(orders).toSQL().params;
  };

  it('gives a query with no tenant the default tenant when true', () => {
    expect(paramsWith(true)()).toEqual([DEFAULT_TENANT_ID]);
  });

  it('refuses a query with no tenant when false, also when the app has a default tenant', () => {
    bindAppTenant(app, DEFAULT_TENANT_ID);
    expect(paramsWith(false)).toThrow(refused('db.tenant.missing'));
  });

  it('follows the app when absent', () => {
    const params = paramsWith(undefined);
    expect(params).toThrow(refused('db.tenant.missing'));
    bindAppTenant(app, DEFAULT_TENANT_ID);
    expect(params()).toEqual([DEFAULT_TENANT_ID]);
  });
});

describe('Db.afterCommit', () => {
  it('runs a callback in the tenant that registered it', async () => {
    const counts: number[] = [];
    await asTenant(A, () =>
      db.transaction((tx) =>
        asTenant(B, () =>
          tx.afterCommit(async () => {
            counts.push(await db.$count(orders, eq(orders.total, 100)));
          }),
        ),
      ),
    );
    expect(counts).toEqual([1]);
  });
});
