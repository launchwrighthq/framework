import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import { getTableColumns, type InferInsertModel } from 'drizzle-orm';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  acrossTenants,
  type AnyLwTable,
  asTenant,
  buildSnapshot,
  col,
  diffSnapshots,
  EMPTY_SNAPSHOT,
  extend,
  metaOf,
  primaryKey,
  sql,
  table,
  unique,
  uniqueIndex,
} from '../../../src/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';

/** The index and constraint statements of a table, in the order that `lw db diff` writes them. */
async function keysOf(t: AnyLwTable): Promise<string[]> {
  const [create = '', ...rest] = await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot([t]));
  const constraints = create
    .split('\n')
    .map((line) => line.trim().replace(/,$/, ''))
    .filter((line) => line.startsWith('CONSTRAINT'));
  return [...constraints, ...rest];
}

const TENANT_INDEX = 'CREATE INDEX "orders_tenant_id_index" ON "orders" USING btree ("tenant_id");';

describe('table with tenant', () => {
  it('adds a NOT NULL tenant_id column with an index and no SQL default', async () => {
    const orders = table('app', 'orders', { id: col.id(), total: col.integer() }, { tenant: true });
    expect(await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot([orders]))).toEqual([
      'CREATE TABLE "orders" (\n\t"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t"total" integer NOT NULL,\n\t"tenant_id" uuid NOT NULL\n);\n',
      TENANT_INDEX,
    ]);
  });

  it('makes tenantId optional in the insert type and a string in the select type', () => {
    const orders = table('app', 'orders', { id: col.id(), number: col.text() }, { tenant: true });
    const both = table('app', 'orders', { id: col.id(), number: col.text() }, { tenant: true, softDelete: true });
    expect(Object.keys(getTableColumns(orders))).toEqual(['id', 'number', 'tenantId']);
    expect(Object.keys(getTableColumns(both))).toEqual(['id', 'number', 'tenantId', 'deletedAt']);
    expectTypeOf<InferInsertModel<typeof orders>>().toEqualTypeOf<{ id?: string | undefined; number: string; tenantId?: string | undefined }>();
    expectTypeOf<(typeof orders)['$inferSelect']>().toEqualTypeOf<{ id: string; number: string; tenantId: string }>();
    expectTypeOf<(typeof both)['$inferSelect']>().toEqualTypeOf<{ id: string; number: string; tenantId: string; deletedAt: Date | null }>();
  });

  it('takes the insert value from the ambient tenant and throws without one', async () => {
    const orders = table('app', 'orders', { id: col.id() }, { tenant: true });
    const make = getTableColumns(orders).tenantId.defaultFn as () => string;
    expect(await asTenant(TENANT, async () => make())).toBe(TENANT);
    expect(make).toThrow(expect.objectContaining({ code: 'db.tenant.missing' }));
  });

  it('keeps the declaration in the metadata, and undefined for a table that does not say', () => {
    const columns = () => ({ id: col.id() });
    expect(metaOf(table('app', 'orders', columns(), { tenant: true })).tenant).toBe(true);
    expect(metaOf(table('app', 'countries', columns(), { tenant: false })).tenant).toBe(false);
    expect(metaOf(table('app', 'plain', columns())).tenant).toBeUndefined();
  });

  it('refuses a table that defines its own tenant column', () => {
    const refused = expect.objectContaining({ code: 'db.tenant.declared' });
    expect(() => table('app', 'orders', { id: col.id(), tenantId: col.tenantId() }, { tenant: true })).toThrow(refused);
    expect(() => table('app', 'orders', { id: col.id(), owner: col.sql<string>('uuid', 'tenant_id') }, { tenant: true })).toThrow(refused);
  });
});

describe('unique keys of a tenant table', () => {
  it('starts a unique column with the tenant and keeps a name that the author gave', async () => {
    const orders = table('app', 'orders', { id: col.id(), number: col.text().unique(), code: col.text().unique('orders_code_key') }, { tenant: true });
    expect(buildSnapshot([orders]).tables[0]?.columns.filter((c) => c.unique)).toEqual([]);
    expect(await keysOf(orders)).toEqual([
      'CONSTRAINT "orders_tenant_id_number_unique" UNIQUE("tenant_id","number")',
      'CONSTRAINT "orders_code_key" UNIQUE("tenant_id","code")',
      TENANT_INDEX,
    ]);
  });

  it('keeps NULLS NOT DISTINCT of a unique column and of a constraint', async () => {
    const orders = table(
      'app',
      'orders',
      { id: col.id(), number: col.text().nullable().unique(undefined, { nulls: 'not distinct' }), code: col.text().nullable() },
      { tenant: true, extra: (t) => [unique().on(t.code).nullsNotDistinct()] },
    );
    expect(await keysOf(orders)).toEqual([
      'CONSTRAINT "orders_tenant_id_code_unique" UNIQUE NULLS NOT DISTINCT("tenant_id","code")',
      'CONSTRAINT "orders_tenant_id_number_unique" UNIQUE NULLS NOT DISTINCT("tenant_id","number")',
      TENANT_INDEX,
    ]);
  });

  it('starts each unique index with the tenant and keeps its order and its condition', async () => {
    const orders = table(
      'app',
      'orders',
      { id: col.id(), number: col.text(), year: col.integer(), open: col.bool() },
      { tenant: true, extra: (t) => [uniqueIndex().on(t.year.desc(), t.number), uniqueIndex('orders_open').on(t.number).where(sql`${t.open}`)] },
    );
    expect(await keysOf(orders)).toEqual([
      TENANT_INDEX,
      'CREATE UNIQUE INDEX "orders_tenant_id_year_number_index" ON "orders" USING btree ("tenant_id","year" DESC NULLS LAST,"number");',
      'CREATE UNIQUE INDEX "orders_open" ON "orders" USING btree ("tenant_id","number") WHERE "open";',
    ]);
  });

  it('moves a tenant that the author wrote to the first place, once', async () => {
    const orders = table(
      'app',
      'orders',
      { id: col.id(), number: col.text() },
      { tenant: true, extra: (t) => [uniqueIndex('orders_a').on(t.tenantId, t.number), uniqueIndex('orders_b').on(t.number, t.tenantId)] },
    );
    expect(buildSnapshot([orders]).tables[0]?.indexes.filter((i) => i.unique).map((i) => i.columns)).toEqual([
      ['tenant_id', 'number'],
      ['tenant_id', 'number'],
    ]);
  });

  it('starts a unique index on an expression with the tenant', async () => {
    const people = table('app', 'people', { id: col.id(), email: col.text() }, { tenant: true, extra: (t) => [uniqueIndex('people_email').on(sql`lower(${t.email})`)] });
    // The merged snapshot carries no expression index, so drizzle-kit reads the table itself.
    const statements = await generateMigration(generateDrizzleJson({}), generateDrizzleJson({ people }));
    expect(statements.at(-1)).toBe('CREATE UNIQUE INDEX "people_email" ON "people" USING btree ("tenant_id",lower("email"));');
  });

  it('leaves a key in acrossTenants() and a plain index without the tenant', async () => {
    const orders = table(
      'app',
      'orders',
      { id: col.id(), publicCode: col.text(), token: col.text() },
      { tenant: true, extra: (t) => [acrossTenants(uniqueIndex().on(t.publicCode)), acrossTenants(unique('orders_token').on(t.token))] },
    );
    expect(await keysOf(orders)).toEqual([
      'CONSTRAINT "orders_token" UNIQUE("token")',
      TENANT_INDEX,
      'CREATE UNIQUE INDEX "orders_public_code_index" ON "orders" USING btree ("public_code");',
    ]);
  });

  it('adds the condition of soft delete to the keys with the tenant and to the global keys', async () => {
    const orders = table(
      'app',
      'orders',
      { id: col.id(), number: col.text().unique(), code: col.text(), publicCode: col.text() },
      { tenant: true, softDelete: true, extra: (t) => [unique('orders_code').on(t.code), acrossTenants(uniqueIndex().on(t.publicCode))] },
    );
    expect(await keysOf(orders)).toEqual([
      TENANT_INDEX,
      'CREATE UNIQUE INDEX "orders_code" ON "orders" USING btree ("tenant_id","code") WHERE "deleted_at" is null;',
      'CREATE UNIQUE INDEX "orders_public_code_index" ON "orders" USING btree ("public_code") WHERE "deleted_at" is null;',
      'CREATE UNIQUE INDEX "orders_tenant_id_number_unique" ON "orders" USING btree ("tenant_id","number") WHERE "deleted_at" is null;',
    ]);
  });

  it('keeps the unique keys of a table with tenant: false', async () => {
    const orders = table('app', 'orders', { id: col.id(), tenantId: col.tenantId(), number: col.text().unique() }, { tenant: false });
    expect(await keysOf(orders)).toEqual(['CONSTRAINT "orders_number_unique" UNIQUE("number")', TENANT_INDEX]);
  });
});

describe('primary key of a tenant table', () => {
  const refused = expect.objectContaining({ code: 'db.tenant.primary' });

  it('refuses a natural key on one column', () => {
    expect(() => table('app', 'coupons', { code: col.text().primaryKey() }, { tenant: true })).toThrow(refused);
  });

  it('takes a key that the database generates', () => {
    const serial = table('app', 'tickets', { id: col.sql<number>('bigserial').primaryKey() }, { tenant: true });
    const byDefault = table('app', 'visits', { id: col.sql<string>('bigint').primaryKey().default(sql`nextval('visit_ids')`) }, { tenant: true });
    expect([serial, byDefault].map((t) => metaOf(t).tenant)).toEqual([true, true]);
  });

  it('takes a composite key with the tenant and refuses one without it', async () => {
    const coupons = table('app', 'coupons', { code: col.text() }, { tenant: true, extra: (t) => [primaryKey({ columns: [t.tenantId, t.code] })] });
    expect(buildSnapshot([coupons]).tables[0]?.primaryKey).toEqual(['tenant_id', 'code']);
    // The extra config can name a table that a later line defines, so it runs when the schema is read.
    const rates = table('app', 'rates', { code: col.text(), year: col.integer() }, { tenant: true, extra: (t) => [primaryKey({ columns: [t.code, t.year] })] });
    expect(() => buildSnapshot([rates])).toThrow(refused);
  });
});

describe('extend of a tenant table', () => {
  it('keeps the tenant option and starts the new unique column with the tenant', async () => {
    const orders = table('app', 'orders', { id: col.id(), number: col.text().unique() }, { tenant: true });
    const wide = extend(orders, { slug: col.text().nullable().unique() });
    expect(metaOf(wide).tenant).toBe(true);
    const { uniques, columns } = buildSnapshot([orders, wide]).tables[0] ?? {};
    expect(uniques?.map((u) => u.name)).toEqual(['orders_tenant_id_number_unique', 'orders_tenant_id_slug_unique']);
    expect(columns?.map((c) => c.name)).toEqual(['id', 'number', 'tenant_id', 'slug']);
  });
});
