import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { checkProject } from '../../../src/commands/check.mts';

const SCHEMA = 'packages/db/src/schema/orders.mts';
const SERVICE = 'apps/api/src/domain/orders/orders.mts';
const TENANT_TABLE = "import { col, table } from '@launchwrighthq/db';\nexport const orders = table('app', 'orders', { id: col.id() }, { tenant: true });\n";

/** The tenant findings of a project with `files`, as `<file>:<line> <rule>`. */
async function hits(files: Record<string, string>, config = 'modules: { tenancy: {} }'): Promise<string[]> {
  const root = await tmpDir();
  for (const [path, text] of Object.entries({ 'launchwright.config.ts': `export default { ${config} };\n`, ...files })) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  const findings = (await checkProject(root)).filter((f) => f.rule.startsWith('db.tenant.'));
  return findings.map((f) => `${f.file}:${/^line (\d+)/.exec(f.message)?.[1] ?? '-'} ${f.rule}`);
}

describe('db.tenant.undeclared', () => {
  it('reports each table with neither tenant: true nor tenant: false', async () => {
    const text = [
      "import { col, table as make } from '@launchwrighthq/db';",
      'const shared = { tenant: false };',
      "export const a = make('app', 'a', { id: col.id() }, { tenant: true, softDelete: true });",
      "export const b = make('app', 'b', { id: col.id() }, { ...shared, extra: () => [] });",
      "export const c = make('app', 'c', { id: col.id() });",
      "export const d = make('app', 'd', { id: col.id() }, (t) => []);",
      "export const e = make('app', 'e', { id: col.id() }, { softDelete: true });",
    ].join('\n');
    expect(await hits({ [SCHEMA]: text })).toEqual([5, 6, 7].map((line) => `${SCHEMA}:${line} db.tenant.undeclared`));
  });

  it('reports nothing in a project without module tenancy', async () => {
    const files = { [SCHEMA]: "import { table } from '@launchwrighthq/db';\nexport const a = table('app', 'a', {});\n" };
    expect(await hits(files, 'modules: { db: {} }')).toEqual([]);
  });
});

describe('db.tenant.raw', () => {
  it('reports SQL text that names a tenant table, with its line', async () => {
    const text = [
      "import { sql } from '@launchwrighthq/db';",
      "const QUERY = 'select count(*) from orders';",
      'export const a = (db) => db.execute(sql`select * from orders where id = ${1}`);',
      'export const b = (db) => db.execute(QUERY);',
      'export const c = sql.raw(`delete from ${"x"}, orders`);',
      "export const d = sql.identifier('orders');",
      'export const e = sql<number>`select 1 from countries as orders`;',
    ].join('\n');
    expect(await hits({ [SCHEMA]: TENANT_TABLE, [SERVICE]: text })).toEqual([3, 4, 5, 6].map((line) => `${SERVICE}:${line} db.tenant.raw`));
  });

  it('accepts SQL text inside rawInTenant and acrossTenants, and a table object', async () => {
    const text = [
      "import { acrossTenants, rawInTenant as raw, sql } from '@launchwrighthq/db';",
      "import { orders } from '@acme/db';",
      "export const a = (db) => raw('a report', (tenant) => db.execute(sql`select * from orders where tenant_id = ${tenant}`));",
      "export const b = (db) => acrossTenants('a count', async () => { await db.execute('select 1 from orders'); });",
      'export const c = sql`select * from ${orders}`;',
    ].join('\n');
    expect(await hits({ [SCHEMA]: TENANT_TABLE, [SERVICE]: text })).toEqual([]);
  });

  it('reads the physical name from db.tables and leaves out test files', async () => {
    const text = "import { sql } from 'drizzle-orm';\nexport const a = sql`select 1 from shop_orders`;\nexport const b = sql`select 1 from orders`;\n";
    const files = { [SCHEMA]: TENANT_TABLE, [SERVICE]: text, 'apps/api/tests/support/rows.mts': text };
    expect(await hits(files, "modules: { tenancy: {} }, db: { tables: { app: { orders: 'shop_orders' } } }")).toEqual([`${SERVICE}:2 db.tenant.raw`]);
  });

  it('reads the module and the key of tableName() and db.tableName(), also under db.tables', async () => {
    const text = [
      "import { sql, tableName as nameOf } from '@launchwrighthq/db';",
      "const TABLE = nameOf('app', 'orders');",
      "export const a = (db) => db.execute(sql`select 1 from ${sql.identifier(db.tableName('app', 'orders'))}`);",
      'export const b = sql`delete from ${sql.identifier(TABLE)}`;',
      "export const c = (db) => db.execute(`select 1 from ${db.tableName('app', 'orders')}`);",
      "export const d = (db) => sql.raw(db.tableName('app', 'orders'));",
      "export const e = (db) => sql.identifier(db.tableName('app', 'countries'));",
      "export const f = (db, key) => sql.identifier(db.tableName('app', key));",
    ].join('\n');
    const files = { [SCHEMA]: TENANT_TABLE, [SERVICE]: text };
    const expected = [3, 4, 5, 6].map((line) => `${SERVICE}:${line} db.tenant.raw`);
    expect(await hits(files)).toEqual(expected);
    expect(await hits(files, "modules: { tenancy: {} }, db: { tables: { app: { orders: 'shop_sales' } } }")).toEqual(expected);
  });

  it('reports a view of the database that sharedView does not mark', async () => {
    const text = [
      "import { sharedView } from '@launchwrighthq/db';",
      "import { pgMaterializedView, pgView, text } from 'drizzle-orm/pg-core';",
      "export const a = pgView('order_view', { number: text() }).existing();",
      "export const b = pgMaterializedView('order_totals', {}).existing();",
      "export const c = sharedView(pgView('country_view', {}).existing());",
      "const plain = pgView('currency_view', {}).existing();",
      'export const d = sharedView(plain);',
      'export const e = row.existing();',
    ].join('\n');
    expect(await hits({ [SCHEMA]: TENANT_TABLE, [SERVICE]: text })).toEqual([3, 4].map((line) => `${SERVICE}:${line} db.tenant.raw`));
  });
});
