import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateDrizzleJson } from 'drizzle-kit/api';
import { eq, sql } from 'drizzle-orm';
import { bigint, index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  buildSnapshot,
  check,
  col,
  collectSnapshot,
  type Db,
  diffSnapshots,
  EMPTY_SNAPSHOT,
  extend,
  foreignKey,
  jsonDefault,
  mergeSchema,
  now,
  openDb,
  primaryKey,
  scopedQuery,
  type Snapshot,
  table,
  renderSchemaTs,
  tableName,
  tablesFromSnapshot,
  tenantScope,
  unixSeconds,
  uuid4,
} from '../../../src/index.mts';
import { pgliteDb } from '../../../src/services/client.mts';
import { memoryPglite } from '../../../src/services/memory-pglite.mts';
import { createTables } from '../../../src/testing/index.mts';
import { sessions, users } from '../../support/auth-schema.mts';
import { kitCounters } from '../../support/drizzle-kit-defaults.mts';
import { appUsers } from '../../support/project-files/extend/auth.mts';
import { articles } from '../../support/project-files/schema/articles.mts';
import { SNAPSHOT_FIXTURE, SOURCES } from '../../support/paths.mts';

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';
const open: Db[] = [];
afterAll(async () => {
  for (const db of open) await db.close();
});

function pglite(): Db {
  const db = openDb({ driver: 'pglite' });
  open.push(db);
  return db;
}

async function apply(db: Db, statements: string[]): Promise<void> {
  for (const s of statements) await db.execute(sql.raw(s));
}

/**
 * drizzle-kit's view of a set of tables, without the random snapshot id. A literal default is a
 * string, because the snapshot keeps every default as SQL text (`0` and `"0"` give the same DDL).
 */
function kitView(tables: Record<string, unknown>): unknown {
  const rest = generateDrizzleJson(tables) as unknown as Record<string, unknown>;
  delete rest.id;
  delete rest.prevId;
  return JSON.parse(JSON.stringify(rest, (key, value: unknown) => (key === 'default' && typeof value !== 'object' ? String(value) : value)));
}

describe('snapshot', () => {
  it('merges module tables, extensions and product tables into the fixture that Python reads', async () => {
    const snapshot = await collectSnapshot(SOURCES);
    expect(snapshot).toEqual(JSON.parse(await readFile(SNAPSHOT_FIXTURE, 'utf8')));
    const authUsers = snapshot.tables.find((t) => t.identifier === 'auth_users');
    expect(authUsers?.columns.map((c) => c.name)).toEqual([
      'id',
      'tenant_id',
      'email',
      'display_name',
      'locale',
      'created_at',
      'updated_at',
      'pro_until',
      'credits',
    ]);
    expect(authUsers?.tenantScoped).toBe(true);
  });

  it('carries the runtime default and the JSON null form of each column that has one', () => {
    const events = table('lwtest', 'events', {
      id: col.id(),
      seenAt: col.timestamp().$defaultFn(now),
      body: col.json<{ a: number }>({ nullAs: 'sql' }),
      meta: col.json<{ b: number }>().nullable(),
      raw: col.json<{ c: number }>({ nullAs: 'json' }),
    });
    const columns = buildSnapshot([events], {}).tables[0]?.columns ?? [];
    expect(columns.map((c) => [c.name, c.runtimeDefault, c.nullAs])).toEqual([
      ['id', 'uuidv7', undefined],
      ['seen_at', 'now', undefined],
      ['body', undefined, 'sql'],
      ['meta', undefined, undefined],
      ['raw', undefined, 'json'],
    ]);
    expect(Object.keys(columns[3] ?? {})).not.toContain('nullAs');
  });

  it('names a uuid4 default and carries a JSON literal default as its value', () => {
    const jobs = table('lwtest', 'jobs', {
      id: col.id(),
      token: col.text().$defaultFn(uuid4),
      tags: col.json<string[]>().$defaultFn(jsonDefault<string[]>([])),
      settings: col.json<{ retries: number; hosts: string[] }>().$defaultFn(jsonDefault({ retries: 3, hosts: ['a'] })),
      other: col.json<string[]>().$defaultFn(() => []),
    });
    const columns = buildSnapshot([jobs], {}).tables[0]?.columns ?? [];
    expect(columns.map((c) => [c.name, c.runtimeDefault])).toEqual([
      ['id', 'uuidv7'],
      ['token', 'uuid4'],
      ['tags', { literal: [] }],
      ['settings', { literal: { retries: 3, hosts: ['a'] } }],
      ['other', undefined],
    ]);
    expect(JSON.parse(JSON.stringify(columns[2]))).toMatchObject({ runtimeDefault: { literal: [] } });
  });

  it('gives a json column the SQL type json with its null form, and keeps jsonb without a type', () => {
    const docs = table('lwtest', 'docs', {
      id: col.id(),
      body: col.json<{ a: number }>({ type: 'json', nullAs: 'sql' }).nullable(),
      plain: col.json<{ b: number }>({ type: 'json' }),
      binary: col.json<{ c: number }>({ type: 'jsonb', nullAs: 'sql' }),
      old: col.json<{ d: number }>(),
    });
    const columns = buildSnapshot([docs], {}).tables[0]?.columns ?? [];
    expect(columns.map((c) => [c.name, c.type, c.notNull, c.nullAs])).toEqual([
      ['id', 'uuid', true, undefined],
      ['body', 'json', false, 'sql'],
      ['plain', 'json', true, undefined],
      ['binary', 'jsonb', true, 'sql'],
      ['old', 'jsonb', true, undefined],
    ]);
    expect(columns[4]).toEqual({ key: 'old', name: 'old', type: 'jsonb', notNull: true, primaryKey: false, unique: false, default: null });
  });

  it('names a unix seconds default, and an insert writes the seconds of the clock as a float', async () => {
    const visits = table('lwtest', 'visits', {
      id: col.id(),
      seenAt: col.sql<number>('double precision').$defaultFn(unixSeconds),
      doc: col.json<{ a: number } | null>({ type: 'json', nullAs: 'sql' }).nullable(),
    });
    const snapshot = buildSnapshot([visits], {});
    expect(snapshot.tables[0]?.columns.map((c) => [c.name, c.type, c.runtimeDefault])).toEqual([
      ['id', 'uuid', 'uuidv7'],
      ['seen_at', 'double precision', 'unixSeconds'],
      ['doc', 'json', undefined],
    ]);
    const statements = await diffSnapshots(EMPTY_SNAPSHOT, snapshot);
    expect(statements.join('\n')).toContain('"doc" json');
    expect(await diffSnapshots(snapshot, buildSnapshot([visits], {}))).toEqual([]);
    const db = pglite();
    await apply(db, statements);
    vi.useFakeTimers({ toFake: ['Date'], now: 1_700_000_000_250 });
    try {
      await db.insert(visits).values({ doc: { a: 1 } });
    } finally {
      vi.useRealTimers();
    }
    const rows = await db.select().from(visits);
    expect(rows.map((r) => [r.seenAt, r.doc])).toEqual([[1_700_000_000.25, { a: 1 }]]);
  });

  it('takes the physical names from the table map, references included', () => {
    const snapshot = buildSnapshot([users, sessions, articles], { auth: { users: 'members' } });
    expect(snapshot.tables.map((t) => [t.identifier, t.name])).toEqual([
      ['app_articles', 'articles'],
      ['auth_sessions', 'auth_sessions'],
      ['auth_users', 'members'],
    ]);
    expect(snapshot.tables[1]?.foreignKeys[0]).toMatchObject({ table: 'members', columns: ['user_id'], onDelete: 'cascade' });
  });

  it('gives drizzle-kit the same schema from the snapshot as from the source tables', () => {
    const snapshot = buildSnapshot([users, appUsers, sessions, articles]);
    expect(kitView(tablesFromSnapshot(snapshot))).toEqual(kitView({ appUsers, sessions, articles }));
  });

  it('writes schema.gen.mts and snapshot.json; the generated file gives the same schema', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'lw-db-schema-'));
    const out = await mergeSchema(SOURCES, { cwd });
    expect(out).toBe(join(cwd, 'packages/db/.lw/schema.gen.mts'));
    const snapshot = JSON.parse(await readFile(join(cwd, 'contracts/db/snapshot.json'), 'utf8')) as Snapshot;
    expect(snapshot).toEqual(JSON.parse(await readFile(SNAPSHOT_FIXTURE, 'utf8')));
    const generated = (await import(pathToFileURL(out).href)) as Record<string, unknown>;
    expect(Object.keys(generated).sort()).toEqual(['app_articles', 'app_countries', 'auth_sessions', 'auth_users']);
    expect(kitView(generated)).toEqual(kitView(tablesFromSnapshot(snapshot)));
  });

  it('refuses a plain drizzle table and two extensions that disagree on a column', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-db-plain-'));
    const file = join(dir, 'plain.mts');
    await writeFile(file, '');
    const plain = pgTable('plain', { name: text() });
    expect(() => buildSnapshot([users])).not.toThrow();
    const { tablesOf } = await import('../../../src/services/snapshot.mts');
    expect(() => tablesOf({ plain }, file)).toThrow(expect.objectContaining({ code: 'db.schema.plain-table' }));
    const a = extend(users, { badge: col.text().nullable() });
    const b = extend(users, { badge: col.integer().nullable() });
    expect(() => buildSnapshot([a, b])).toThrow(expect.objectContaining({ code: 'db.schema.conflict' }));
  });

  it('refuses two tables with one physical name', () => {
    const t = table('billing', 'users', { id: col.id() });
    expect(() => buildSnapshot([users, t], { billing: { users: 'auth_users' } })).toThrow(expect.objectContaining({ code: 'db.table.duplicate' }));
    expect(() => buildSnapshot([users, t], { billing: { users: 'auth_users' } }, 'identity')).toThrow(expect.objectContaining({ code: 'db.table.duplicate' }));
  });

  it.each([
    ['no map', {}],
    ['a map that renames one of them', { telegram: { users: 'telegram_module_users' } }],
  ])('refuses two identities with one default name under %s', (_, map) => {
    const appTelegramUsers = table('app', 'telegram_users', { id: col.id() });
    const telegramUsers = table('telegram', 'users', { id: col.id() });
    expect(() => buildSnapshot([telegramUsers, appTelegramUsers], map)).toThrow(
      expect.objectContaining({
        code: 'db.table.ambiguous',
        message: 'Tables app.telegram_users and telegram.users share the default name telegram_users. Rename the key of one table.',
      }),
    );
  });

  it('keeps two identities with one default name under renameBy identity when the map renames one', () => {
    const appTelegramUsers = table('app', 'telegram_users', { id: col.id() });
    const telegramUsers = table('telegram', 'users', { id: col.id() });
    const snapshot = buildSnapshot([telegramUsers, appTelegramUsers], { telegram: { users: 'telegram_module_users' } }, 'identity');
    expect(snapshot.tables.map((t) => [`${t.module}.${t.key}`, t.name])).toEqual([
      ['app.telegram_users', 'telegram_users'],
      ['telegram.users', 'telegram_module_users'],
    ]);
    expect(() => buildSnapshot([telegramUsers, appTelegramUsers], {}, 'identity')).toThrow(expect.objectContaining({ code: 'db.table.ambiguous' }));
  });

  it('keeps the default name of a table that a map does not rename', () => {
    const orders = table('app', 'orders', { id: col.id() });
    const telegramUsers = table('telegram', 'users', { id: col.id() });
    const snapshot = buildSnapshot([orders, telegramUsers], { telegram: { users: 'telegram_module_users' } });
    expect(snapshot.tables.map((t) => [`${t.module}.${t.key}`, t.name])).toEqual([
      ['app.orders', 'orders'],
      ['telegram.users', 'telegram_module_users'],
    ]);
  });
});

describe('diffSnapshots', () => {
  it('creates the tables from an empty schema; Drizzle then reads and writes through the source tables', async () => {
    const db = pglite();
    await apply(db, await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot([appUsers, sessions, articles])));
    const scope = tenantScope(TENANT);
    const [ann] = await scopedQuery(db, appUsers, scope).insert({ displayName: 'Ann', proUntil: new Date('2030-01-01T00:00:00Z') });
    if (!ann) throw new Error('no row');
    await db.insert(sessions).values({ userId: ann.id, tokenHash: new Uint8Array([1, 2, 3]), place: { ip: '10.0.0.1' } });
    const [s] = await db.select().from(sessions).where(eq(sessions.userId, ann.id));
    expect(Array.from(s?.tokenHash ?? [])).toEqual([1, 2, 3]);
    expect(s?.place).toEqual({ ip: '10.0.0.1' });
    expect(ann.credits).toBe(0);
    expect(ann.locale).toBe('en');
    expect(ann.id).toMatch(/^[0-9a-f-]{14}7/);
  });

  it('gives no statements when nothing changed', async () => {
    const snapshot = buildSnapshot([appUsers, sessions]);
    expect(await diffSnapshots(snapshot, snapshot)).toEqual([]);
  });

  it('renames a table when the table map changes, and never drops it', async () => {
    const client = memoryPglite();
    const db = pgliteDb(client);
    open.push(db);
    // A second Db on the same instance, with the new map. `db` closes the instance.
    const renamed = pgliteDb(client, { auth: { users: 'members' } });
    const before = buildSnapshot([appUsers, sessions, articles]);
    await apply(db, await diffSnapshots(EMPTY_SNAPSHOT, before));
    const [ann] = await scopedQuery(db, users, tenantScope(TENANT)).insert({ displayName: 'Ann' });
    const after = buildSnapshot([appUsers, sessions, articles], { auth: { users: 'members' } });
    const statements = await diffSnapshots(before, after);
    expect(statements[0]).toBe('ALTER TABLE "auth_users" RENAME TO "members";');
    expect(statements.join('\n')).not.toMatch(/DROP|CREATE TABLE/);
    expect(statements).toContain('ALTER TABLE "auth_sessions" RENAME CONSTRAINT "auth_sessions_user_id_auth_users_id_fk" TO "auth_sessions_user_id_members_id_fk";');
    expect(statements).toContain('ALTER INDEX "auth_users_tenant_id_index" RENAME TO "members_tenant_id_index";');
    await apply(db, statements);
    expect((await scopedQuery(renamed, users, tenantScope(TENANT)).first())?.id).toBe(ann?.id);
    expect(await diffSnapshots(after, buildSnapshot([appUsers, sessions, articles], { auth: { users: 'members' } }))).toEqual([]);
  });

  it('carries partial and descending indexes into the snapshot, the diff, the generated code and the database', async () => {
    const tasks = table(
      'app',
      'tasks',
      { id: col.id(), state: col.text(), priority: col.integer(), runAt: col.createdAt(), key: col.text().nullable() },
      (t) => [
        index(`${tableName('app', 'tasks')}_claim`).on(t.priority.desc().nullsFirst(), t.runAt).where(sql`${t.state} in ('queued', 'failed')`),
        uniqueIndex(`${tableName('app', 'tasks')}_key`).on(t.key).where(sql`${t.key} is not null and ${t.state} <> ${'done'}`),
      ],
    );
    const snapshot = buildSnapshot([tasks]);
    expect(snapshot.tables[0]?.indexes).toEqual([
      { name: 'tasks_claim', columns: ['priority', 'run_at'], unique: false, desc: ['priority'], nullsFirst: ['priority'], where: `"state" in ('queued', 'failed')` },
      { name: 'tasks_key', columns: ['key'], unique: true, where: `"key" is not null and "state" <> 'done'` },
    ]);
    // The index names follow the map that the snapshot is built with.
    expect(buildSnapshot([tasks], { app: { tasks: 'jobs' } }).tables[0]?.indexes.map((i) => i.name)).toEqual(['jobs_claim', 'jobs_key']);
    // drizzle-kit would render the source condition with table names and a $1 parameter; the
    // snapshot keeps the text that Postgres stores, and the diff builds from the snapshot.
    expect(renderSchemaTs(snapshot)).toContain(`on(t.priority.desc().nullsFirst(), t.runAt).where(sql.raw("\\"state\\" in ('queued', 'failed')"))`);
    const statements = await diffSnapshots(EMPTY_SNAPSHOT, snapshot);
    expect(statements).toContain(`CREATE INDEX "tasks_claim" ON "tasks" USING btree ("priority" DESC NULLS FIRST,"run_at") WHERE "state" in ('queued', 'failed');`);
    expect(await diffSnapshots(snapshot, buildSnapshot([tasks]))).toEqual([]);
    const db = pglite();
    await apply(db, statements);
    await db.insert(tasks).values({ state: 'queued', priority: 1, key: 'a' });
    await db.insert(tasks).values({ state: 'done', priority: 1, key: 'a' });
    await expect(db.insert(tasks).values({ state: 'failed', priority: 1, key: 'a' })).rejects.toThrow();
    const defs = (await db.execute(sql`select indexdef from pg_indexes where tablename = 'tasks' order by indexname`)) as unknown as { rows: Array<{ indexdef: string }> };
    expect(defs.rows.map((r) => r.indexdef).join('\n')).toMatch(/tasks_claim .*\(priority DESC, run_at\) WHERE \(state = ANY/);
  });

  it('carries check constraints into the snapshot, the diff, the generated code and the database', async () => {
    const items = table('app', 'items', { id: col.id(), price: col.integer(), qty: col.integer() }, (t) => [
      check('items_qty_ok', sql`${t.qty} >= 0`),
      check('items_price_positive', sql`${t.price}   >
        0`),
    ]);
    const snapshot = buildSnapshot([items]);
    expect(snapshot.tables[0]?.checks).toEqual([
      { name: 'items_price_positive', expression: '"price" > 0' },
      { name: 'items_qty_ok', expression: '"qty" >= 0' },
    ]);
    expect(renderSchemaTs(snapshot)).toContain(`check("items_price_positive", sql.raw("\\"price\\" > 0"))`);
    const statements = await diffSnapshots(EMPTY_SNAPSHOT, snapshot);
    expect(statements.join('\n')).toContain('CONSTRAINT "items_price_positive" CHECK ("price" > 0)');
    const db = pglite();
    await apply(db, statements);
    await expect(db.insert(items).values({ price: 0, qty: 1 })).rejects.toThrow();
  });

  it('carries an identity column into the snapshot, the diff, the generated code and the database', async () => {
    const counters = table('app', 'counters', {
      id: integer().primaryKey().generatedAlwaysAsIdentity(),
      position: bigint({ mode: 'number' }).generatedByDefaultAsIdentity(),
      label: col.text(),
    });
    const snapshot = buildSnapshot([counters]);
    expect(snapshot.version).toBe(1);
    expect(snapshot.tables[0]?.columns.map((c) => [c.name, c.type, c.identity])).toEqual([
      ['id', 'integer', { always: true }],
      ['position', 'bigint', { always: false }],
      ['label', 'text', undefined],
    ]);
    expect(kitView(tablesFromSnapshot(snapshot))).toEqual(kitView({ counters }));
    const source = renderSchemaTs(snapshot);
    expect(source).toContain(`import { type AnyPgColumn, bigint, check, customType, foreignKey, index, integer, pgTable, primaryKey, unique, uniqueIndex } from 'drizzle-orm/pg-core';`);
    expect(source).toContain(`id: integer("id").generatedAlwaysAsIdentity().primaryKey(),`);
    expect(source).toContain(`position: bigint("position", { mode: 'number' }).generatedByDefaultAsIdentity().notNull(),`);
    const statements = await diffSnapshots(EMPTY_SNAPSHOT, snapshot);
    expect(statements.join('\n')).toContain('"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "counters_id_seq"');
    expect(statements.join('\n')).toContain('"position" bigint GENERATED BY DEFAULT AS IDENTITY (sequence name "counters_position_seq"');
    expect(await diffSnapshots(snapshot, buildSnapshot([counters]))).toEqual([]);
    const db = pglite();
    await apply(db, statements);
    await db.insert(counters).values([{ label: 'first' }, { label: 'second' }]);
    expect(await db.select().from(counters).orderBy(counters.id)).toEqual([
      { id: 1, position: 1, label: 'first' },
      { id: 2, position: 2, label: 'second' },
    ]);
  });

  it('writes one statement for an identity that a column gains, loses or changes', async () => {
    const plain = buildSnapshot([table('app', 'tickets', { id: col.id(), number: col.integer() })]);
    const always = buildSnapshot([table('app', 'tickets', { id: col.id(), number: integer().generatedAlwaysAsIdentity() })]);
    const byDefault = buildSnapshot([table('app', 'tickets', { id: col.id(), number: integer().generatedByDefaultAsIdentity() })]);
    expect(await diffSnapshots(plain, always)).toEqual([
      'ALTER TABLE "tickets" ALTER COLUMN "number" ADD GENERATED ALWAYS AS IDENTITY (sequence name "tickets_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1);',
    ]);
    expect(await diffSnapshots(always, plain)).toEqual(['ALTER TABLE "tickets" ALTER COLUMN "number" DROP IDENTITY;']);
    expect(await diffSnapshots(always, byDefault)).toEqual(['ALTER TABLE "tickets" ALTER COLUMN "number" SET GENERATED BY DEFAULT;']);
    const db = pglite();
    await apply(db, await diffSnapshots(EMPTY_SNAPSHOT, plain));
    await apply(db, await diffSnapshots(plain, always));
    await apply(db, await diffSnapshots(always, plain));
  });

  it('refuses an identity with a sequence option or a sequence name, and names the column', () => {
    const started = table('app', 'invoices', { id: col.id(), number: integer().generatedAlwaysAsIdentity({ startWith: 1000 }) });
    expect(() => buildSnapshot([started])).toThrow(
      expect.objectContaining({ code: 'db.schema.unsupported', context: { table: 'app.invoices', what: 'an identity column with a sequence name or a sequence option (number)' } }),
    );
    const named = table('app', 'receipts', { id: col.id(), number: integer().generatedByDefaultAsIdentity({ name: 'receipt_numbers' }) });
    expect(() => buildSnapshot([named])).toThrow(expect.objectContaining({ code: 'db.schema.unsupported', message: expect.stringContaining('(number)') }));
  });

  it('refuses a snapshot identity on a type that is not an integer', () => {
    const snapshot = buildSnapshot([table('app', 'labels', { id: col.id(), code: col.text() })]);
    const broken = { ...snapshot, tables: snapshot.tables.map((t) => ({ ...t, columns: t.columns.map((c) => (c.name === 'code' ? { ...c, identity: { always: true } } : c)) })) };
    expect(() => tablesFromSnapshot(broken)).toThrow(expect.objectContaining({ code: 'db.schema.unsupported', context: { table: 'labels', what: 'an identity column of type text (code)' } }));
    expect(() => renderSchemaTs(broken)).toThrow(expect.objectContaining({ code: 'db.schema.unsupported' }));
  });

  it('adds, drops and replaces a check by name and normalized expression', async () => {
    const before = buildSnapshot([table('app', 'stock', { id: col.id(), qty: col.integer(), cap: col.integer() }, (t) => [check('stock_qty_ok', sql`${t.qty} >= 0`)])]);
    const spaced = structuredClone(before);
    spaced.tables[0]!.checks = [{ name: 'stock_qty_ok', expression: '"qty" >= 0' }];
    expect(await diffSnapshots(before, spaced)).toEqual([]);
    const after = structuredClone(before);
    after.tables[0]!.checks = [
      { name: 'stock_cap_ok', expression: '"cap" > 0' },
      { name: 'stock_qty_ok', expression: '"qty" > 0' },
    ];
    expect(await diffSnapshots(before, after)).toEqual([
      'ALTER TABLE "stock" DROP CONSTRAINT "stock_qty_ok";',
      'ALTER TABLE "stock" ADD CONSTRAINT "stock_cap_ok" CHECK ("cap" > 0);',
      'ALTER TABLE "stock" ADD CONSTRAINT "stock_qty_ok" CHECK ("qty" > 0);',
    ]);
  });

  it('drops a check before the column that it names, so Postgres drops it once', async () => {
    const before = buildSnapshot([table('app', 'stock', { id: col.id(), qty: col.integer() }, (t) => [check('stock_qty_ok', sql`${t.qty} >= 0`)])]);
    const after = buildSnapshot([table('app', 'stock', { id: col.id() })]);
    const statements = await diffSnapshots(before, after);
    expect(statements).toEqual(['ALTER TABLE "stock" DROP CONSTRAINT "stock_qty_ok";', 'ALTER TABLE "stock" DROP COLUMN "qty";']);
    const db = pglite();
    await apply(db, await diffSnapshots(EMPTY_SNAPSHOT, before));
    await apply(db, statements);
  });

  it('refuses two checks with one name on one table', () => {
    const t = table('app', 'twice', { id: col.id(), n: col.integer() }, (c) => [check('twice_n', sql`${c.n} > 0`), check('twice_n', sql`${c.n} < 9`)]);
    expect(() => buildSnapshot([t])).toThrow(expect.objectContaining({ code: 'db.schema.check' }));
  });

  it('keeps the name of a foreign key and of a composite primary key', async () => {
    const parents = table('app', 'parents', { id: col.id() });
    const links = table('app', 'links', { parentId: col.sql<string>('uuid'), slot: col.integer() }, (t) => [
      foreignKey({ name: 'links_parent_fkey', columns: [t.parentId], foreignColumns: [parents.id] }),
      primaryKey({ name: 'links_pkey', columns: [t.parentId, t.slot] }),
    ]);
    const snapshot = buildSnapshot([parents, links]);
    const entry = snapshot.tables.find((x) => x.name === 'links');
    expect(entry?.primaryKeyName).toBe('links_pkey');
    expect(entry?.foreignKeys[0]?.name).toBe('links_parent_fkey');
    const text = (await diffSnapshots(EMPTY_SNAPSHOT, snapshot)).join('\n');
    expect(text).toContain('CONSTRAINT "links_pkey" PRIMARY KEY("parent_id","slot")');
    expect(text).toContain('ADD CONSTRAINT "links_parent_fkey" FOREIGN KEY ("parent_id")');
    expect(kitView(tablesFromSnapshot(snapshot))).toEqual(kitView({ parents, links }));
  });

  it('carries UNIQUE NULLS NOT DISTINCT into the snapshot, the diff, the generated code and the database', async () => {
    const snapshot = buildSnapshot([kitCounters]);
    expect(snapshot.tables[0]?.uniques).toEqual([{ name: 'counters_owner', columns: ['owner_id', 'profile_id'], nullsNotDistinct: true }]);
    expect(renderSchemaTs(snapshot)).toContain('unique("counters_owner").on(t.ownerId, t.profileId).nullsNotDistinct()');
    expect(kitView(tablesFromSnapshot(snapshot))).toEqual(kitView({ kitCounters }));
    const statements = await diffSnapshots(EMPTY_SNAPSHOT, snapshot);
    expect(statements.join('\n')).toContain('CONSTRAINT "counters_owner" UNIQUE NULLS NOT DISTINCT("owner_id","profile_id")');
    const db = pglite();
    await apply(db, statements);
    const ownerId = '0190f0f0-0000-7000-8000-00000000000b';
    await db.insert(kitCounters).values({ id: '0190f0f0-0000-7000-8000-000000000001', ownerId });
    await expect(db.insert(kitCounters).values({ id: '0190f0f0-0000-7000-8000-000000000002', ownerId })).rejects.toThrow();
  });

  it('lists the enum type of a col.enum column in the snapshot enums', () => {
    const moods = table('app', 'moods', { id: col.id(), mood: col.enum('mood', ['calm', 'loud']), past: col.enum('mood[]', ['calm', 'loud']).nullable() });
    const snapshot = buildSnapshot([moods]);
    expect(snapshot.enums).toEqual({ mood: ['calm', 'loud'] });
    expect(snapshot.tables[0]?.columns.map((c) => c.type)).toEqual(['uuid', 'mood', 'mood[]']);
    expect(buildSnapshot([table('app', 'plain', { id: col.id() })]).enums).toBeUndefined();
  });

  it('refuses one enum type with two value lists', () => {
    const a = table('app', 'enum_a', { id: col.id(), mood: col.enum('mood', ['calm', 'loud']) });
    const b = table('app', 'enum_b', { id: col.id(), mood: col.enum('mood', ['loud', 'calm']) });
    expect(() => buildSnapshot([a, b])).toThrow(expect.objectContaining({ code: 'db.schema.enum' }));
  });

  it('refuses an index on an operator class', () => {
    const t = table('app', 'odd', { id: col.id(), n: col.text() }, (c) => [index().on(c.n.op('text_pattern_ops'))]);
    expect(() => buildSnapshot([t])).toThrow(/operator class/);
  });

  it('drops one column and adds another in one diff, with no question from drizzle-kit', async () => {
    const db = pglite();
    const before = buildSnapshot([appUsers, sessions]);
    await createTables(db, [appUsers, sessions]);
    const after: Snapshot = structuredClone(before);
    const t = after.tables.find((x) => x.identifier === 'auth_users');
    if (!t) throw new Error('no table');
    t.columns = t.columns.filter((c) => c.name !== 'credits');
    t.columns.push({ key: 'level', name: 'level', type: 'integer', notNull: false, primaryKey: false, unique: false, default: null });
    t.indexes.push({ name: null, columns: ['level'], unique: false });
    after.tables = after.tables.filter((x) => x.identifier !== 'auth_sessions');
    after.tables.push({ ...structuredClone(t), module: 'app', key: 'badges', identifier: 'app_badges', name: 'badges', indexes: [], uniques: [] });
    const statements = await diffSnapshots(before, after);
    const text = statements.join('\n');
    expect(text).toContain('DROP TABLE "auth_sessions"');
    expect(text).toContain('ALTER TABLE "auth_users" DROP COLUMN "credits"');
    expect(text).toContain('ALTER TABLE "auth_users" ADD COLUMN "level" integer');
    expect(text).toContain('CREATE TABLE "badges"');
    await apply(db, statements);
  });
});
