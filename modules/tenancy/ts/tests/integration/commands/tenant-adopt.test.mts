// The migrations of lw tenant adopt on a filled single-tenant database in real Postgres.
import { cp, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asTenant, buildSnapshot, createDb, type Db, DEFAULT_TENANT_ID, diffSnapshots, EMPTY_SNAPSHOT, migrate, sql, STATEMENT_BREAKPOINT, writeDiff } from '@launchwrighthq/db';
import { sourceDatabase } from '@launchwrighthq/db/testing';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import tenantCommand from '../../../src/commands/tenant.command.mts';
import * as after from '../../support/adopt-after.mts';
import * as before from '../../support/adopt-before.mts';

const AFTER_FILE = join(import.meta.dirname, '..', '..', 'support', 'adopt-after.mts');
const CONVERTED = ['customers', 'labels', 'orders', 'rates', 'settings'];
const ROWS = 500;
const OTHER_TENANT = '0190f0f0-0000-7000-8000-00000000000b';

let dir: string;
let db: Db;
const open: Db[] = [];

async function openSchema(name: string): Promise<Db> {
  const opened = await createDb({ driver: 'pg', url: await sourceDatabase({}), schema: `tenant_adopt_${name}_${process.pid}` });
  open.push(opened);
  return opened;
}

const rows = async <T,>(on: Db, text: string): Promise<T[]> => (await on.execute(sql.raw(text))).rows as T[];

async function lw(...args: string[]): Promise<void> {
  const err: string[] = [];
  const code = await tenantCommand.run(args, { cwd: dir, sources: [AFTER_FILE], config: { db: { migrations: '.' } }, out: () => undefined, err: (l) => err.push(l) });
  if (code !== 0) throw new Error(err.join('\n'));
}

/** Applies the pending migrations, as `lw db migrate` does, and gives their names without the number. */
const migrated = async (from = dir) => (await migrate(db, from)).applied.map((f) => f.replace(/^\d+_|\.sql$/g, ''));

const fileNodes = () => rows(db, `select relname, relfilenode from pg_class where relnamespace = '${db.schema}'::regnamespace and relkind = 'r' order by relname`);

/** Each constraint, each valid index and each column of the schema, without the schema name. */
async function catalog(on: Db): Promise<string[]> {
  const found = await rows<{ def: string }>(
    on,
    `select conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) as def from pg_constraint where connamespace = '${on.schema}'::regnamespace and contype <> 'n'
     union all select pg_get_indexdef(indexrelid) || ' ' || indisvalid from pg_index join pg_class on pg_class.oid = indexrelid where relnamespace = '${on.schema}'::regnamespace
     union all select table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') from information_schema.columns where table_schema = '${on.schema}' and table_name <> 'db_migrations'`,
  );
  return found.map((r) => r.def.replaceAll(`${on.schema}.`, '')).filter((d) => !d.includes('db_migrations')).sort();
}

beforeEach(async () => {
  dir = await tmpDir();
  db = await openSchema('old');
  await writeDiff({ dir, name: 'init', snapshot: buildSnapshot(Object.values(before)) });
  await migrate(db, dir);
  const series = `generate_series(1, ${ROWS}) i`;
  for (const statement of [
    `insert into customers (email) select 'c' || i || '@example.com' from ${series}`,
    `insert into orders (customer_id, number, code, public_code) select id, email, email, email from customers`,
    `insert into labels (name) select 'l' || i from ${series}`,
    `insert into settings (key, value) select 'k' || i, 'v' from ${series}`,
    `insert into rates (source, target) select 's' || i, 't' from ${series}`,
  ]) {
    await db.execute(sql.raw(statement));
  }
  await lw('adopt');
});

afterEach(async () => {
  for (const opened of open.splice(0)) {
    await opened.execute(sql.raw(`drop schema if exists "${opened.schema}" cascade`));
    await opened.close();
  }
});

describe('the migrations of lw tenant adopt', () => {
  it('apply in one run of lw db migrate, without a rewrite of any table', async () => {
    const old = await fileNodes();
    expect(await migrated()).toEqual(['tenant_adopt_columns', 'tenant_adopt_indexes', 'tenant_adopt_keys']);
    expect(await fileNodes()).toEqual(old);
  });

  it('give every old row the default tenant', async () => {
    await migrated();
    for (const table of CONVERTED) {
      expect(await rows(db, `select tenant_id, count(*)::int as n from ${table} group by tenant_id`)).toEqual([{ tenant_id: DEFAULT_TENANT_ID, n: ROWS }]);
    }
  });

  it('keep the default for an old replica until the next release drops it, then match a new database', async () => {
    await migrated();
    expect(await rows(db, "insert into settings (key, value) values ('old', 'v') returning tenant_id")).toEqual([{ tenant_id: DEFAULT_TENANT_ID }]);
    await lw('adopt', '--drop-default');
    expect(await migrated()).toEqual(['tenant_adopt_default']);
    const fresh = await openSchema('new');
    await fresh.execute(sql.raw(`create schema "${fresh.schema}"`));
    for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot(Object.values(after)))) await fresh.execute(sql.raw(statement));
    expect(await catalog(db)).toEqual(await catalog(fresh));
  });

  it('let a second tenant hold a key of the default tenant', async () => {
    await migrated();
    const added = await asTenant(OTHER_TENANT, async () => db.insert(after.customers).values({ email: 'c1@example.com' }).returning());
    expect(added.map((r) => [r.tenantId, r.email])).toEqual([[OTHER_TENANT, 'c1@example.com']]);
  });

  it('build the indexes again after a run that stopped halfway', async () => {
    const indexes = (await readdir(dir)).find((f) => f.endsWith('_tenant_adopt_indexes.sql')) as string;
    const part = await tmpDir();
    await cp(dir, part, { recursive: true, filter: (path) => !/_tenant_adopt_(?:indexes|keys)\.sql$/.test(path) });
    expect(await migrated(part)).toEqual(['tenant_adopt_columns']);
    // The statements without the row of the file: the state that a crash before the row leaves.
    const statements = (await readFile(join(dir, indexes), 'utf8')).split(STATEMENT_BREAKPOINT);
    await db.connection(async (conn) => {
      for (const statement of statements) await conn.execute(sql.raw(statement));
    });
    expect(await migrated()).toEqual(['tenant_adopt_indexes', 'tenant_adopt_keys']);
    expect(await rows(db, `select count(*)::int as n from pg_index join pg_class on pg_class.oid = indexrelid where relnamespace = '${db.schema}'::regnamespace and not indisvalid`)).toEqual([{ n: 0 }]);
  });
});
