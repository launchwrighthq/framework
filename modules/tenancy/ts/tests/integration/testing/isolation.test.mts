// The isolation check on the test Postgres: it passes on a clean project, and it names each planted leak.
import { acrossTenants, type AnyLwTable, col, DB, dbProvider, index, sql, table } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { httpProvider, routes, type RouteTable } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { eq } from 'drizzle-orm';
import { check, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { afterEach, describe, expect, it } from 'vitest';
import { domains, tenancyProvider, tenants } from '../../../src/index.mts';
import { tenantIsolation, type TenantIsolationOptions } from '../../../src/testing/index.mts';

const regions = table('isolation_test', 'regions', { id: col.id(), code: col.text().unique() }, { tenant: false });
const orders = table(
  'isolation_test',
  'orders',
  {
    id: col.id(),
    number: col.text().unique(),
    publicCode: varchar({ length: 12 }).notNull(),
    note: col.text(),
    status: col.text(),
    regionId: col.ref(() => regions.id),
  },
  { tenant: true, softDelete: true, extra: (t) => [acrossTenants(uniqueIndex().on(t.publicCode)), check('isolation_status', sql`${t.status} in ('open', 'paid')`)] },
);
const lines = table('isolation_test', 'lines', { id: col.id(), orderId: col.ref(() => orders.id), position: col.integer(), quantity: col.integer() }, {
  tenant: true,
  extra: (t) => [uniqueIndex().on(t.orderId, t.position), index().on(t.quantity)],
});
const TABLES = [regions, lines, orders];
const { db, url } = await committedDb({ tables: [tenants, domains, roles, rolePermissions, userRoles, ...TABLES] });

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const undo of cleanup.splice(0).reverse()) await undo();
});

/** Runs `statement` for one test, and `undo` after it. */
async function plant(statement: string, undo: string): Promise<void> {
  await db.execute(sql.raw(statement));
  cleanup.push(() => db.execute(sql.raw(undo)));
}

async function boot(resolve: object = { order: ['host'] }): Promise<App> {
  const app = createApp({
    providers: [dbProvider, rbacProvider, httpProvider, fixedSizingProvider, tenancyProvider],
    config: { db: { driver: 'pg', url }, http: { csrf: false }, tenancy: { resolve } },
    env: 'test',
    logger: jsonLogger({ write: () => undefined }),
  });
  cleanup.push(() => app.shutdown());
  await app.boot();
  return app;
}

const clean = routes((r) => {
  r.get('/orders', async ({ ctx }) => ctx.get(DB).select().from(orders));
  r.get('/orders/:id', async ({ ctx, input }) => {
    const { id } = input as { id: string };
    const found = await ctx.get(DB).select().from(orders).where(eq(orders.number, id));
    return { asked: id, found };
  });
  r.get('/events', () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('data: ready\n\n')) })));
});

const checked = async (route: RouteTable, more: Partial<TenantIsolationOptions> = {}) =>
  tenantIsolation({ app: await boot(), tables: TABLES as AnyLwTable[], routes: [route], values: { 'isolation_test.orders': () => ({ status: 'open' }) }, ...more });

describe('tenantIsolation', () => {
  it('passes on tables and routes that stay in the tenant, and names what it reached', async () => {
    const result = await checked(clean);
    expect(result.tables).toEqual(['isolation_test.lines', 'isolation_test.orders']);
    expect(result.calls).toContainEqual({ path: '/orders', status: 200 });
    expect(result.calls).toContainEqual({ path: '/orders/isolation-shared', status: 200 });
    expect(result.calls).toContainEqual({ path: '/events', status: 200 });
    expect(result.calls.filter((c) => c.path.startsWith('/orders/'))).toHaveLength(3);
  });

  it('names the route that reads across tenants, and no other route', async () => {
    const leaky = routes((r) => {
      r.get('/mine', async ({ ctx }) => ctx.get(DB).select().from(orders));
      r.get('/totals', async ({ ctx }) => acrossTenants('a planted leak', () => ctx.get(DB).select({ note: orders.note }).from(orders)));
      r.get('/lines/:id', async ({ ctx, input }) => {
        const { id } = input as { id: string };
        return acrossTenants('a planted leak', () => ctx.get(DB).select({ id: lines.id }).from(lines).where(sql`${lines.id}::text = ${id}`));
      });
    });
    await expect(checked(leaky)).rejects.toMatchObject({
      code: 'tenancy.isolation.leak',
      context: {
        leaks: ['GET /totals as tenant A gives the row of tenant B in isolation_test.orders', 'GET /lines/:id as tenant A gives the row of tenant B in isolation_test.lines'],
      },
    });
  });

  it('sends the headers of a user of tenant A with each request', async () => {
    const guarded = routes((r) => {
      r.get('/me', ({ ctx }) => ({ user: ctx.req.headers.get('x-user') }));
      r.get('/admin', async ({ ctx }) => (ctx.req.headers.get('x-user')?.startsWith('isolation-a-') ? acrossTenants('a planted leak', () => ctx.get(DB).select().from(lines)) : []));
    });
    await expect(checked(guarded, { headers: (tenant) => ({ 'x-user': tenant.slug }) })).rejects.toThrow('GET /admin as tenant A gives the row of tenant B in isolation_test.lines');
  });

  it('names a unique key of the database that two tenants cannot share', async () => {
    await plant('create unique index planted_number on isolation_test_orders (number)', 'drop index planted_number');
    await expect(checked(clean)).rejects.toMatchObject({ code: 'tenancy.isolation.key', context: { table: 'isolation_test.orders', constraint: 'planted_number' } });
  });

  it('names a write of tenant A that changes the row of tenant B', async () => {
    await plant(
      `create function planted_write() returns trigger language plpgsql as $$ begin
         if pg_trigger_depth() = 1 then update isolation_test_lines set quantity = 7 where tenant_id <> old.tenant_id; end if;
         return null; end $$;
       create trigger planted_write after update or delete on isolation_test_lines for each row execute function planted_write()`,
      'drop trigger planted_write on isolation_test_lines; drop function planted_write()',
    );
    await expect(checked(clean)).rejects.toMatchObject({ context: { leaks: ['the update of isolation_test.lines as tenant A changes the row of tenant B'] } });
  });

  it('asks for the value of a column with a check constraint', async () => {
    await expect(checked(clean, { values: {} })).rejects.toMatchObject({ code: 'tenancy.isolation.insert', context: { table: 'isolation_test.orders' } });
  });

  it('refuses a config whose resolver does not read the domain of a tenant', async () => {
    const app = await boot({ order: ['single'] });
    await expect(checked(clean, { app })).rejects.toMatchObject({ code: 'tenancy.isolation.host' });
  });

  it('refuses a list with no tenant table', async () => {
    await expect(checked(clean, { tables: [regions] })).rejects.toMatchObject({ code: 'tenancy.isolation.empty' });
  });
});
