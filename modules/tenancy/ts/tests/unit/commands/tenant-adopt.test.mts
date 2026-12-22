import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type AnyLwTable, buildSnapshot, col, DEFAULT_TENANT_ID, foreignKey, pendingDiff, table, writeDiff } from '@launchwrighthq/db';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { uuid } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { planAdopt } from '../../../src/commands/adopt-plan.mts';
import { adoptMigrations, NO_TRANSACTION } from '../../../src/commands/adopt-sql.mts';
import tenantCommand from '../../../src/commands/tenant.command.mts';
import * as after from '../../support/adopt-after.mts';
import * as before from '../../support/adopt-before.mts';

const AFTER_FILE = join(import.meta.dirname, '..', '..', 'support', 'adopt-after.mts');
const SEPARATOR = '\n--> statement-breakpoint\n';

let cwd: string;
let out: string[];
let err: string[];

beforeEach(async () => {
  cwd = await tmpDir();
  out = [];
  err = [];
});

const dir = () => join(cwd, 'migrations');
const run = (args: string[], db: Record<string, unknown> = {}) =>
  tenantCommand.run(args, { cwd, sources: [AFTER_FILE], config: { db: { migrations: 'migrations', ...db } }, out: (l) => out.push(l), err: (l) => err.push(l) });
const lw = (...args: string[]) => run(args);
const files = async () => (await readdir(dir())).filter((f) => f.endsWith('.sql')).sort();
const plan = (old: AnyLwTable[], next: AnyLwTable[]) => planAdopt(buildSnapshot(old), buildSnapshot(next));

/** The statements of the migration `name` for `old` and `next`, without its comment lines. */
function statements(name: string, old: AnyLwTable[], next: AnyLwTable[]): string[] {
  const text = adoptMigrations(plan(old, next)).find((m) => m.name === name)?.text ?? '';
  return text.replace(/^(?:-- .*\n)+/, '').trimEnd().split(SEPARATOR);
}

describe('lw tenant adopt', () => {
  it('writes the column, index and key migrations, and leaves no change for lw db diff', async () => {
    await writeDiff({ dir: dir(), name: 'init', snapshot: buildSnapshot(Object.values(before)) });
    expect(await lw('adopt')).toBe(0);
    expect(await files()).toEqual(['0000_init.sql', '0001_tenant_adopt_columns.sql', '0002_tenant_adopt_indexes.sql', '0003_tenant_adopt_keys.sql']);
    expect(await pendingDiff({ dir: dir(), snapshot: buildSnapshot(Object.values(after)) })).toEqual([]);
    expect((await readFile(join(dir(), '0002_tenant_adopt_indexes.sql'), 'utf8')).split('\n')[0]).toBe(NO_TRANSACTION);
    expect(out.at(-2)).toBe('converted customers, labels, orders, rates, settings; no database changed');
  });

  it('says to remove db.defaultTenant in this release while the config holds it', async () => {
    await writeDiff({ dir: dir(), name: 'init', snapshot: buildSnapshot(Object.values(before)) });
    expect(await run(['adopt'], { defaultTenant: true })).toBe(0);
    expect(out.filter((l) => l.includes('db.defaultTenant'))).toEqual(['remove db.defaultTenant from the config in this release: the tenancy module does not boot with it and a tenant table']);
  });

  it('writes nothing on a second run', async () => {
    await writeDiff({ dir: dir(), name: 'init', snapshot: buildSnapshot(Object.values(before)) });
    await lw('adopt');
    const first = await files();
    expect(await lw('adopt')).toBe(0);
    expect([await files(), out.at(-1)]).toEqual([first, 'no table becomes a tenant table, no migration written']);
  });

  it('refuses a migration folder without the snapshot of a diff', async () => {
    expect(await lw('adopt')).toBe(1);
    expect(err[0]).toMatch(/^tenancy\.adopt\.state: /);
  });

  it('leaves the other schema changes to lw db diff', () => {
    const old = [table('app', 'plain', { id: col.id() })];
    const next = [table('app', 'plain', { id: col.id(), note: col.text() }, { tenant: true }), table('app', 'extra', { id: col.id() }, { tenant: true })];
    const { tables } = plan(old, next).after;
    expect(tables.map((t) => [t.name, t.columns.map((c) => c.name)])).toEqual([['plain', ['id', 'tenant_id']]]);
  });

  it.each([[['adopt', 'now']], [['remove']], [[]]])('exits 2 with the usage for %j', async (args) => {
    expect(await lw(...args)).toBe(2);
    expect(err.some((l) => l.startsWith('usage: lw tenant adopt'))).toBe(true);
  });
});

describe('lw tenant adopt --drop-default', () => {
  it('drops the default of each converted table once', async () => {
    await writeDiff({ dir: dir(), name: 'init', snapshot: buildSnapshot(Object.values(before)) });
    await lw('adopt');
    await writeFile(join(dir(), '0004_rename.sql'), `ALTER TABLE "labels" RENAME TO "tags";${SEPARATOR}DROP TABLE "rates" CASCADE;\n`);
    expect(await lw('adopt', '--drop-default')).toBe(0);
    const text = await readFile(join(dir(), '0005_tenant_adopt_default.sql'), 'utf8');
    expect([...text.matchAll(/ALTER TABLE "(\w+)" ALTER COLUMN "tenant_id" DROP DEFAULT;/g)].map((m) => m[1])).toEqual(['customers', 'orders', 'settings', 'tags']);
    expect(await lw('adopt', '--drop-default')).toBe(0);
    expect(out.at(-1)).toBe('no tenant column has a default, no migration written');
  });
});

describe('adoptMigrations', () => {
  it('adds the column with the constant default tenant', () => {
    expect(statements('tenant_adopt_columns', [before.customers], [after.customers])).toEqual([`ALTER TABLE "customers" ADD COLUMN "tenant_id" uuid DEFAULT '${DEFAULT_TENANT_ID}' NOT NULL;`]);
  });

  it('builds a key that keeps its name under a temporary name and keeps the global key', () => {
    const old = [before.customers, before.orders];
    const next = [after.customers, after.orders];
    expect(statements('tenant_adopt_indexes', old, next).filter((s) => s.startsWith('CREATE UNIQUE'))).toEqual([
      'CREATE UNIQUE INDEX CONCURRENTLY "customers_tenant_id_email_unique" ON "customers" USING btree ("tenant_id", "email");',
      'CREATE UNIQUE INDEX CONCURRENTLY "lw_tenant_key_1" ON "orders" USING btree ("tenant_id", "number");',
      `CREATE UNIQUE INDEX CONCURRENTLY "lw_tenant_key_2" ON "orders" USING btree ("tenant_id", "code" DESC NULLS LAST) WHERE code <> '';`,
    ]);
    expect(statements('tenant_adopt_keys', old, next)).toEqual([
      'ALTER TABLE "customers" DROP CONSTRAINT "customers_email_unique";',
      'ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_email_unique" UNIQUE USING INDEX "customers_tenant_id_email_unique";',
      'ALTER TABLE "orders" DROP CONSTRAINT "orders_number_key";',
      'ALTER TABLE "orders" ADD CONSTRAINT "orders_number_key" UNIQUE USING INDEX "lw_tenant_key_1";',
      'DROP INDEX "orders_code_live";',
      'ALTER INDEX "lw_tenant_key_2" RENAME TO "orders_code_live";',
    ]);
  });

  it('changes only the keys of a table that has a tenant column', () => {
    const old = table('app', 'posts', { id: col.id(), slug: col.text().unique(), tenantId: col.tenantId() });
    const next = table('app', 'posts', { id: col.id(), slug: col.text().unique() }, { tenant: true });
    expect(adoptMigrations(plan([old], [next])).map((m) => m.name)).toEqual(['tenant_adopt_indexes', 'tenant_adopt_keys']);
  });
});

describe('planAdopt', () => {
  const target = (tenant: boolean) => {
    const columns = { id: col.id(), number: col.text().unique() };
    return tenant ? table('app', 'invoices', columns, { tenant: true }) : table('app', 'invoices', columns);
  };

  it('names a foreign key that points at a changed unique key', () => {
    const [old, next] = [target(false), target(true)];
    const line = (parent: AnyLwTable) =>
      table('app', 'invoice_lines', { id: col.id(), number: col.text() }, (t) => [foreignKey({ columns: [t.number], foreignColumns: [(parent as typeof old).number] })]);
    expect(plan([old, line(old)], [next, line(next)]).manual).toEqual([
      'foreign key invoice_lines_number_invoices_number_fk of table invoice_lines points at the unique key (number) of table invoices, which gets tenant_id: declare it on (tenant_id, number), or keep the key global with acrossTenants()',
    ]);
  });

  it('drops the old foreign key when the declarations hold the one with the tenant', () => {
    const old = target(false);
    const next = table('app', 'invoices', { id: col.id(), number: col.text().unique() }, { tenant: true });
    const oldLine = table('app', 'invoice_lines', { id: col.id(), number: col.text() }, (t) => [foreignKey({ columns: [t.number], foreignColumns: [(old as typeof next).number] })]);
    const nextLine = table('app', 'invoice_lines', { id: col.id(), number: col.text() }, {
      tenant: true,
      extra: (t) => [foreignKey({ columns: [t.tenantId, t.number], foreignColumns: [next.tenantId, next.number] })],
    });
    const found = plan([old, oldLine], [next, nextLine]);
    expect([found.manual, found.foreignKeys]).toEqual([[], [{ table: 'invoice_lines', name: 'invoice_lines_number_invoices_number_fk' }]]);
  });

  it('names a table whose tenant column is nullable', () => {
    const old = table('app', 'posts', { id: col.id(), slug: col.text().unique(), tenantId: uuid() });
    const next = table('app', 'posts', { id: col.id(), slug: col.text().unique() }, { tenant: true });
    expect(plan([old], [next]).manual[0]).toMatch(/^table posts has a nullable tenant_id: /);
  });
});
