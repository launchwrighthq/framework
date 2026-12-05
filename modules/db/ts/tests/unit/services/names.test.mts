// A table map per Db: two Dbs with two maps in one process each read and write their own tables.
import { createApp } from '@launchwrighthq/kernel';
import { count, eq, getTableName, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb, type Db, DB, dbProvider, scopedQuery, setTableMap, TABLE_MAP, tableName, tenantScope } from '../../../src/index.mts';
import { createTables } from '../../../src/testing/index.mts';
import { sessions, users } from '../../support/auth-schema.mts';

/** The databases that a test opens. afterEach closes them, also when the test fails. */
const opened: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  for (const db of opened.splice(0)) await db.close();
});
function track<T extends { close(): Promise<void> }>(db: T): T {
  opened.push(db);
  return db;
}

const T = '0198c3a0-0000-7000-8000-000000000001';
const MAP_A = { auth: { users: 'a_members', sessions: 'a_sessions' } };
const MAP_B = { auth: { users: 'b_members' } };

async function bootApp(tables: Record<string, Record<string, string>>) {
  const app = createApp({ providers: [dbProvider], config: { db: { driver: 'pglite', tables } } });
  await app.boot();
  await createTables(app.get(DB), [users, sessions]);
  return app;
}

function names(rows: unknown): string[] {
  return (rows as { rows: Array<{ name: string }> }).rows.map((r) => r.name).sort();
}

/** The SQL of one statement of each kind on `users`, with a join to `sessions`. */
function statements(db: Db): string[] {
  return [
    db.select().from(users).where(eq(users.id, 'x')).toSQL().sql,
    db.insert(users).values({ tenantId: T, displayName: 'Ann' }).toSQL().sql,
    db.update(users).set({ displayName: 'Bob' }).where(eq(users.id, 'x')).toSQL().sql,
    db.delete(users).where(eq(users.id, 'x')).toSQL().sql,
    db.select({ name: users.displayName }).from(sessions).innerJoin(users, eq(sessions.userId, users.id)).toSQL().sql,
  ];
}

describe('table map per Db', () => {
  it('renders two names for one table in two Dbs with two maps', async () => {
    const a = track(await createDb({ driver: 'pglite', tables: MAP_A }));
    const b = track(await createDb({ driver: 'pglite', tables: MAP_B }));
    const plain = track(await createDb({ driver: 'pglite' }));
    for (const query of statements(a)) {
      expect(query).toContain('"a_members"');
      expect(query).not.toContain('auth_users');
    }
    for (const query of statements(b)) {
      expect(query).toContain('"b_members"');
      expect(query).not.toContain('auth_users');
    }
    for (const query of statements(plain)) expect(query).toContain('"auth_users"');
    expect(statements(a)[4]).toBe('select "a_members"."display_name" from "a_sessions" inner join "a_members" on "a_sessions"."user_id" = "a_members"."id"');
    expect(statements(b)[4]).toBe('select "b_members"."display_name" from "auth_sessions" inner join "b_members" on "auth_sessions"."user_id" = "b_members"."id"');
    expect(getTableName(users)).toBe('auth_users');
  });

  it('lets two apps with two maps read and write their own tables in one process', async () => {
    const a = await bootApp(MAP_A);
    const b = await bootApp(MAP_B);
    expect(a.get(TABLE_MAP)).toEqual(MAP_A);
    expect(b.get(TABLE_MAP)).toEqual(MAP_B);
    const dbA = a.get(DB);
    const dbB = b.get(DB);
    expect(names(await dbA.execute(sql`select tablename as name from pg_tables where schemaname = 'public'`))).toEqual(['a_members', 'a_sessions']);
    expect(names(await dbB.execute(sql`select tablename as name from pg_tables where schemaname = 'public'`))).toEqual(['auth_sessions', 'b_members']);

    // Builders of the two apps interleave; each renders under its own map.
    const insertA = scopedQuery(dbA, users, tenantScope(T)).insert({ displayName: 'Ann' });
    const insertB = scopedQuery(dbB, users, tenantScope(T)).insert({ displayName: 'Bob' });
    const [ann] = await insertA;
    const [bob] = await insertB;
    if (ann === undefined || bob === undefined) throw new Error('insert gave no row');
    await dbA.insert(sessions).values({ userId: ann.id, tokenHash: Buffer.from('a'), place: { ip: '10.0.0.1' } });
    await dbB.insert(sessions).values({ userId: bob.id, tokenHash: Buffer.from('b'), place: { ip: '10.0.0.2' } });

    const joinA = await dbA.select({ name: users.displayName, ip: sessions.place }).from(sessions).innerJoin(users, eq(sessions.userId, users.id));
    const joinB = await dbB.select().from(sessions).leftJoin(users, eq(sessions.userId, users.id));
    expect(joinA).toEqual([{ name: 'Ann', ip: { ip: '10.0.0.1' } }]);
    // A row of a join keys each table by its default name, whatever the map.
    expect(joinB.map((r) => Object.keys(r).sort())).toEqual([['auth_sessions', 'auth_users']]);

    await dbA.update(users).set({ displayName: 'Ann B' }).where(eq(users.id, ann.id));
    await dbB.delete(sessions).where(eq(sessions.userId, bob.id));
    expect(await dbA.select({ name: users.displayName }).from(users)).toEqual([{ name: 'Ann B' }]);
    expect(await dbB.select({ name: users.displayName }).from(users)).toEqual([{ name: 'Bob' }]);
    expect(await dbB.$count(sessions)).toBe(0);
    expect(await dbA.select({ n: count() }).from(sessions)).toEqual([{ n: 1 }]);

    // A transaction and a held connection keep the map of their Db.
    expect(await dbA.transaction((tx) => tx.select({ name: users.displayName }).from(users))).toEqual([{ name: 'Ann B' }]);
    expect(await dbB.connection((conn) => conn.select({ name: users.displayName }).from(users))).toEqual([{ name: 'Bob' }]);
    expect(dbA.tableName('auth', 'users')).toBe('a_members');
    expect(dbB.tableName('auth', 'sessions')).toBe('auth_sessions');
    await a.shutdown();
    await b.shutdown();
  });

  it('renames a default name inside sql.identifier of hand-written SQL', async () => {
    const db = track(await createDb({ driver: 'pglite', tables: MAP_B }));
    const statement = db.select({ one: sql<number>`1` }).from(sql`${sql.identifier(tableName('auth', 'users'))}`).toSQL().sql;
    expect(statement).toBe('select 1 from "b_members"');
    expect(db.select({ one: sql<number>`1` }).from(sql`${sql.identifier(db.tableName('auth', 'users'))}`).toSQL().sql).toBe('select 1 from "b_members"');
  });

  it('reads no process map in a Db without its own map', async () => {
    setTableMap({ auth: { users: 'members' } });
    const plain = track(await createDb({ driver: 'pglite' }));
    expect(plain.select().from(users).toSQL().sql).toContain('"auth_users"');
    expect(plain.tables).toEqual({});
    expect(plain.tableName('auth', 'users')).toBe('auth_users');
  });

  it('refuses a bad name in the map of a Db', async () => {
    await expect(createDb({ driver: 'pglite', tables: { auth: { users: 'Bad Name' } } })).rejects.toMatchObject({ code: 'db.table.name' });
    await expect(createDb({ driver: 'pglite', tables: { auth: { users: 'auth_sessions', sessions: 's' } } })).rejects.toMatchObject({ code: 'db.table.chain' });
  });
});
