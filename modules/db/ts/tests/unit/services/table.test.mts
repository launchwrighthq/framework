import { eq, getTableColumns, getTableName } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { col, extend, metaOf, openDb, setTableMap, table, tableIdentifier, tableName } from '../../../src/index.mts';
import { checkDefaultNames, tableRenames } from '../../../src/services/names.mts';
import { mapDialect } from '../../../src/services/orm.mts';
import { createTables } from '../../../src/testing/index.mts';
import { users } from '../../support/auth-schema.mts';

const qb = new QueryBuilder();
/** A query builder with the dialect of a Db whose map renames `auth.users`. */
const members = new QueryBuilder(mapDialect(tableRenames({ auth: { users: 'members' } })));

describe('table names', () => {
  it('gives <module>_<key> by default and the key alone for the app module', () => {
    expect(tableName('auth', 'users')).toBe('auth_users');
    expect(tableName('app', 'articles')).toBe('articles');
    expect(tableName('ai-media', 'renderJobs')).toBe('ai_media_render_jobs');
    expect(tableIdentifier('app', 'articles')).toBe('app_articles');
  });

  it('keeps the default name in the table; the dialect of a Db with a map renders the new name', () => {
    expect(getTableName(users)).toBe('auth_users');
    const query = members.select().from(users).where(eq(users.id, 'x')).toSQL().sql;
    expect(query).toContain('"members"');
    expect(query).not.toContain('auth_users');
    expect(qb.select().from(users).toSQL().sql).toContain('"auth_users"');
    expect(getTableName(users)).toBe('auth_users');
  });

  it('refuses a name that Postgres cannot take', () => {
    expect(() => setTableMap({ auth: { users: 'Bad Name' } })).toThrow(expect.objectContaining({ code: 'db.table.name' }));
    expect(() => tableRenames({ auth: { users: 'Bad Name' } })).toThrow(expect.objectContaining({ code: 'db.table.name' }));
  });

  it('refuses a new name that is the default name of another renamed table', () => {
    expect(() => tableRenames({ auth: { users: 'auth_sessions', sessions: 'sessions' } })).toThrow(expect.objectContaining({ code: 'db.table.chain' }));
    expect([...tableRenames({ auth: { users: 'auth_sessions' } })]).toEqual([['auth_users', 'auth_sessions']]);
  });

  it('refuses two table identities with one default name and names both', () => {
    const appTelegramUsers = table('app', 'telegram_users', { id: col.id() });
    const telegramUsers = table('telegram', 'users', { id: col.id() });
    expect(() => checkDefaultNames([telegramUsers, appTelegramUsers].map(metaOf))).toThrow(
      expect.objectContaining({ code: 'db.table.ambiguous', context: { name: 'telegram_users', tables: ['app.telegram_users', 'telegram.users'] } }),
    );
  });

  it('passes a base table and its extension, which share one identity', () => {
    const base = table('shop', 'carts', { id: col.id() });
    const wide = extend(base, { note: col.text().nullable() });
    expect(() => checkDefaultNames([base, wide, users].map(metaOf))).not.toThrow();
  });

  it('keeps the name of a table that the map of a Db does not rename', () => {
    const orders = table('app', 'orders', { id: col.id() });
    const telegramUsers = table('telegram', 'users', { id: col.id() });
    const renamed = new QueryBuilder(mapDialect(tableRenames({ telegram: { users: 'telegram_module_users' } })));
    expect(renamed.select().from(orders).toSQL().sql).toBe('select "id" from "orders"');
    expect(renamed.select().from(telegramUsers).toSQL().sql).toBe('select "id" from "telegram_module_users"');
  });
});

describe('col', () => {
  it('names columns in snake_case and makes them NOT NULL unless nullable()', () => {
    const t = table('test', 'things', {
      id: col.id(),
      displayName: col.text(),
      note: col.text().nullable(),
      createdAt: col.createdAt(),
    });
    const cols = getTableColumns(t);
    expect(cols.displayName.name).toBe('display_name');
    expect(cols.displayName.notNull).toBe(true);
    expect(cols.note.notNull).toBe(false);
    expect(cols.id.primary).toBe(true);
    expect(cols.createdAt.hasDefault).toBe(true);
  });

  it('gives a time-ordered UUID v7 to a new id', () => {
    const fn = getTableColumns(users).id.defaultFn as () => string;
    const a = fn();
    const b = fn();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a.slice(0, 13) <= b.slice(0, 13)).toBe(true);
  });
});

describe('extend', () => {
  it('gives the same physical table with the base and the new columns', () => {
    const ext = extend(users, { nickname: col.text().nullable(), score: col.integer().default(0) });
    expect(getTableName(ext)).toBe('auth_users');
    expect(Object.keys(getTableColumns(ext))).toEqual([...Object.keys(getTableColumns(users)), 'nickname', 'score']);
    expect(metaOf(ext).base).toBe(users);
    expect(members.select({ n: ext.nickname }).from(ext).toSQL().sql).toBe('select "nickname" from "members"');
  });

  it('refuses a column that the base table already has', () => {
    expect(() => extend(users, { email: col.text().nullable() })).toThrow(expect.objectContaining({ code: 'db.extend.exists' }));
    expect(() => extend(users, { other: col.text().nullable() }) && extend(users, { displayName: col.text().nullable() })).toThrow(
      expect.objectContaining({ code: 'db.extend.exists' }),
    );
  });

  it('refuses a NOT NULL column with no SQL default', () => {
    expect(() => extend(users, { level: col.integer() })).toThrow(expect.objectContaining({ code: 'db.extend.not-null' }));
    expect(() => extend(users, { stamp: col.text().$defaultFn(() => 'x') })).toThrow(expect.objectContaining({ code: 'db.extend.not-null' }));
  });

  it('keeps the base table unchanged', () => {
    extend(users, { flag: col.bool().default(false) });
    expect(Object.keys(getTableColumns(users))).not.toContain('flag');
  });
});

describe('table name types', () => {
  it('types the row of a join with one field per table, under the literal name of each table', async () => {
    const a = table('app', 'a', { id: col.id(), label: col.text() });
    const b = table('test', 'b', { id: col.id(), aId: col.ref(() => a.id) });
    const db = openDb({ driver: 'pglite' });
    try {
      await createTables(db, [a, b]);
      const [parent] = await db.insert(a).values({ label: 'first' }).returning();
      await db.insert(b).values({ aId: parent?.id ?? '' });
      const rows = await db.select().from(a).innerJoin(b, eq(b.aId, a.id));
      expectTypeOf<keyof (typeof rows)[number]>().toEqualTypeOf<'a' | 'test_b'>();
      expectTypeOf<(typeof rows)[number]['a']['id']>().toEqualTypeOf<string>();
      expect(rows[0]?.a.id).toBe(parent?.id);
      expect(rows[0]?.test_b.aId).toBe(parent?.id);
    } finally {
      await db.close();
    }
  });

  it('types the name as the default name, keeps it in extend(), and gives string for a key that is not a literal', () => {
    const wide = extend(users, { motto: col.text().nullable() });
    expect(metaOf(wide)).toBeDefined();
    expectTypeOf<(typeof users)['_']['name']>().toEqualTypeOf<'auth_users'>();
    expectTypeOf<(typeof wide)['_']['name']>().toEqualTypeOf<'auth_users'>();
    const jobs = table('ai-media', 'renderJobs', { id: col.id() });
    expectTypeOf<(typeof jobs)['_']['name']>().toEqualTypeOf<'ai_media_render_jobs'>();
    expect(getTableName(jobs)).toBe('ai_media_render_jobs');
    const ids = table('app', 'userIDs2Go', { id: col.id() });
    expectTypeOf<(typeof ids)['_']['name']>().toEqualTypeOf<'user_ids2_go'>();
    expect(getTableName(ids)).toBe('user_ids2_go');
    const key = 'loose' as string;
    const loose = table('test', key, { id: col.id() });
    expectTypeOf<(typeof loose)['_']['name']>().toEqualTypeOf<string>();
    expect(getTableName(loose)).toBe('test_loose');
  });
});
