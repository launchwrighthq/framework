// The Db on the worker database of lw test: table maps per Db and reserved connections.
import { eq, sql } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSnapshot, createDb, type Db, diffSnapshots, EMPTY_SNAPSHOT } from '../../../src/index.mts';
import { sourceDatabase } from '../../../src/testing/index.mts';
import { sessions, users } from '../../support/auth-schema.mts';

const url = await sourceDatabase({});
const opened: Db[] = [];
const dropped: string[] = [];
afterEach(async () => {
  const [db] = opened;
  for (const t of dropped.splice(0)) await db?.execute(sql.raw(`DROP TABLE IF EXISTS "${t}" CASCADE`));
  for (const db of opened.splice(0)) await db.close();
});

const T = '0198c3a0-0000-7000-8000-000000000001';

/** A Db with a map that renames `auth.users` and `auth.sessions` to names of this run, with both tables created. */
async function mapped(prefix: string): Promise<Db> {
  const tables = { auth: { users: `${prefix}_users_${process.pid}`, sessions: `${prefix}_sessions_${process.pid}` } };
  dropped.push(tables.auth.sessions, tables.auth.users);
  const db = await createDb({ driver: 'pg', url, tables });
  opened.push(db);
  for (const s of await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot([users, sessions], tables))) await db.execute(sql.raw(s));
  return db;
}

describe('table map per Db on pg', () => {
  it('reads and writes the tables of its own map in select, insert, update, delete and a join', async () => {
    const a = await mapped('lwa');
    const b = await mapped('lwb');
    const [ann] = await a.insert(users).values({ tenantId: T, displayName: 'Ann' }).returning();
    const [bob] = await b.insert(users).values({ tenantId: T, displayName: 'Bob' }).returning();
    if (ann === undefined || bob === undefined) throw new Error('insert gave no row');
    await a.insert(sessions).values({ userId: ann.id, tokenHash: Buffer.from('a'), place: { ip: '10.0.0.1' } });
    await b.insert(sessions).values({ userId: bob.id, tokenHash: Buffer.from('b'), place: { ip: '10.0.0.2' } });
    await a.update(users).set({ displayName: 'Ann B' }).where(eq(users.id, ann.id));
    await b.delete(sessions).where(eq(sessions.userId, bob.id));
    expect(await a.select({ name: users.displayName, ip: sessions.place }).from(sessions).innerJoin(users, eq(sessions.userId, users.id))).toEqual([
      { name: 'Ann B', ip: { ip: '10.0.0.1' } },
    ]);
    expect(await b.select({ name: users.displayName }).from(sessions).innerJoin(users, eq(sessions.userId, users.id))).toEqual([]);
    expect(await b.select({ name: users.displayName }).from(users)).toEqual([{ name: 'Bob' }]);
  });
});

describe('table map by identity on pg', () => {
  it('reaches a product table that has the default name of a renamed framework table', async () => {
    const schema = `lw_identity_${process.pid}`;
    const admin = await createDb({ driver: 'pg', url });
    opened.push(admin);
    await admin.execute(sql`create schema ${sql.identifier(schema)}`);
    try {
      const tables = { auth: { users: 'members' } };
      const db = await createDb({ driver: 'pg', url, schema, tables, renameBy: 'identity' });
      opened.push(db);
      for (const s of await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot([users], tables))) await db.execute(sql.raw(s));
      const legacyUsers = pgTable('auth_users', { id: text('id').primaryKey(), name: text('name').notNull() });
      await db.execute(sql`create table ${legacyUsers} (id text primary key, name text not null)`);
      await db.insert(legacyUsers).values({ id: 'legacy-1', name: 'Old' });
      await db.insert(users).values({ tenantId: T, displayName: 'Ann' });
      await db.update(legacyUsers).set({ name: 'Older' }).where(eq(legacyUsers.id, 'legacy-1'));
      expect(await db.select({ name: legacyUsers.name }).from(legacyUsers)).toEqual([{ name: 'Older' }]);
      expect(await db.transaction((tx) => tx.select({ name: users.displayName }).from(users))).toEqual([{ name: 'Ann' }]);
      const found = await admin.execute(sql`select table_name as name from information_schema.tables where table_schema = ${schema} order by 1`);
      expect((found as unknown as { rows: Array<{ name: string }> }).rows.map((r) => r.name)).toEqual(['auth_users', 'members']);
    } finally {
      await admin.execute(sql`drop schema ${sql.identifier(schema)} cascade`);
    }
  });
});

describe('Db.reserve on pg', () => {
  it('keeps one session until release and marks it lost when the server ends it', async () => {
    const app = `lw_reserve_${process.pid}`;
    const db = await createDb({ driver: 'pg', url, session: { applicationName: app } });
    const other = await createDb({ driver: 'pg', url });
    opened.push(db, other);
    const held = await db.reserve();
    const pid = (await held.db.execute(sql`select pg_backend_pid() as pid`)).rows[0]?.pid;
    expect((await held.db.execute(sql`select pg_backend_pid() as pid`)).rows[0]?.pid).toBe(pid);
    await expect(held.db.close()).rejects.toMatchObject({ code: 'db.close.connection' });
    await other.execute(sql`select pg_terminate_backend(${pid}::int)`);
    await vi.waitFor(() => expect(held.lost).toBeInstanceOf(Error));
    held.release();
    expect((await db.execute(sql`select 1 as ok`)).rows).toEqual([{ ok: 1 }]);
  });
});

/** The `code` of an error and of each cause under it. Drizzle wraps a failed query in its own error. */
function codesOf(err: unknown): string[] {
  const out: string[] = [];
  for (let e: unknown = err, hops = 0; e && hops < 8; e = (e as { cause?: unknown }).cause, hops++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') out.push(code);
  }
  return out;
}

describe('pool timeouts on pg', () => {
  it('fails a wait for the held only connection with db.pool.timeout after connectTimeoutMs', async () => {
    const db = await createDb({ driver: 'pg', url, pool: { max: 1, connectTimeoutMs: 200 } });
    opened.push(db);
    const held = await db.reserve();
    const err = await db.execute(sql`select 1`).then(
      () => undefined,
      (e: unknown) => e,
    );
    held.release();
    expect(codesOf(err)).toContain('db.pool.timeout');
  });

  it('ends a session that stays idle in a transaction past the timeout', async () => {
    const db = await createDb({ driver: 'pg', url, session: { idleInTransactionTimeoutMs: 100 } });
    opened.push(db);
    const held = await db.reserve();
    await held.db.execute(sql`begin`);
    await vi.waitFor(() => expect(held.lost).toBeInstanceOf(Error));
    held.release();
  });
});
