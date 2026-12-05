// The erasure case: after eraseUser, no personal column holds the data
// of the user, the audit rows hold the hash, and after the grace period no soft-deleted row of the
// user is left. A second user in every table proves that erasure touches one user only.
import { auditLog } from '@launchwrighthq/audit';
import { col, DB, type Db, table, withDeleted } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import type { Token } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authCommand } from '../../../src/commands/auth.command.mts';
import { AUTH_USER_DATA_HOOKS, authTables, erasedActor, USER_DATA_SERVICE, UserDataService, USERS } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

const DAY = 86_400_000;
const GRACE_DAYS = 30;

const notes = table(
  'notes',
  'notes',
  { id: col.id(), tenantId: col.tenantId(), userId: col.text(), title: col.text(), body: col.text().personal() },
  { softDelete: true },
);

const PEOPLE = {
  ann: { email: 'ann@example.com', name: 'Ann Lovelace', note: 'ann private note' },
  bob: { email: 'bob@example.com', name: 'Bob Babbage', note: 'bob private note' },
};

let t: TestApp;
let db: Db;
let ids: { ann: string; bob: string };
let clock: ReturnType<typeof fakeClock>;

function service(): UserDataService {
  return new UserDataService({ db, hooks: t.app.get(AUTH_USER_DATA_HOOKS), clock, graceDays: GRACE_DAYS, tables: () => [...authTables, auditLog, notes] });
}

async function person(p: (typeof PEOPLE)['ann']): Promise<string> {
  const made = await t.app.get(USERS).create(TENANT, { email: p.email, displayName: p.name });
  await t.app.get(USERS).link(TENANT, made.id, { provider: 'email', subject: p.email, email: p.email, emailVerified: true });
  await db.insert(notes).values({ tenantId: TENANT, userId: made.id, title: 'shopping', body: p.note });
  await db.insert(auditLog).values({ tenantId: TENANT, actorId: made.id, action: 'notes.create', entity: 'notes', entityId: made.id });
  return made.id;
}

/** Every value of every row of the tables, as one text, to search for a value of the user. */
async function everything(): Promise<string> {
  const out: unknown[] = [];
  for (const name of ['auth_users', 'auth_identities', 'notes_notes', 'audit_log']) out.push((await db.execute(sql`select * from ${sql.identifier(name)}`)).rows);
  return JSON.stringify(out);
}

beforeEach(async () => {
  clock = fakeClock('2026-05-01T10:00:00Z');
  t = await testApp({ clock });
  db = t.app.get(DB);
  await createTables(db, [notes]);
  ids = { ann: await person(PEOPLE.ann), bob: await person(PEOPLE.bob) };
});

afterEach(async () => {
  await t.close();
});

describe('UserDataService', () => {
  it('leaves no personal value of the erased user and keeps the other user whole', async () => {
    const report = await service().eraseUser(ids.ann);
    expect(report).toEqual({ userId: ids.ann, tables: { auth_identities: 1, auth_users: 1, notes_notes: 1 }, hooks: ['auth', 'audit'] });
    const text = await everything();
    for (const value of Object.values(PEOPLE.ann)) expect(text).not.toContain(value);
    for (const value of Object.values(PEOPLE.bob)) expect(text).toContain(value);
    expect(await t.app.get(USERS).find(TENANT, ids.ann)).toMatchObject({ status: 'erased' });
  });

  it('replaces the actor of the audit rows with the one-way hash and keeps the rows', async () => {
    await service().eraseUser(ids.ann);
    const rows = await db.select().from(auditLog);
    expect(rows.map((r) => r.actorId).sort()).toEqual([erasedActor(ids.ann), ids.bob].sort());
  });

  it('soft-deletes the rows of the user and purges them after the grace period', async () => {
    await service().eraseUser(ids.ann);
    const [gone] = await db.select().from(withDeleted(notes)).where(eq(notes.userId, ids.ann));
    expect(gone?.deletedAt).toEqual(clock.date());
    await clock.advance((GRACE_DAYS - 1) * DAY);
    expect(await service().purge()).toEqual({ rows: 0, users: 0 });
    await clock.advance(2 * DAY);
    expect(await service().purge()).toEqual({ rows: 1, users: 1 });
    expect((await db.select().from(withDeleted(notes))).map((r) => r.userId)).toEqual([ids.bob]);
    expect(await t.app.get(USERS).find(TENANT, ids.ann)).toBeUndefined();
    expect(await t.app.get(USERS).find(TENANT, ids.bob)).toMatchObject({ status: 'active', email: PEOPLE.bob.email });
  });

  it('restores the soft-deleted rows within the grace period and keeps the wiped columns wiped', async () => {
    await service().eraseUser(ids.ann);
    await clock.advance(DAY);
    expect(await service().restoreUser(ids.ann)).toEqual({ userId: ids.ann, rows: 1 });
    const [back] = await db.select().from(withDeleted(notes)).where(eq(notes.userId, ids.ann));
    expect(back?.deletedAt).toBeNull();
    expect(back?.body).toMatch(/^erased:/);
    expect(await t.app.get(USERS).find(TENANT, ids.ann)).toMatchObject({ status: 'active' });
  });

  it('exports the rows of the user without credential columns', async () => {
    await t.app.get(USERS).link(TENANT, ids.ann, { provider: 'password', subject: PEOPLE.ann.email }, 'scrypt-hash');
    const out = await service().exportUser(ids.ann);
    expect(out.tables.auth_users?.[0]).toMatchObject({ id: ids.ann, email: PEOPLE.ann.email, display_name: PEOPLE.ann.name });
    expect(out.tables.auth_identities).toHaveLength(2);
    expect(out.tables.auth_identities?.every((r) => !('secret' in r))).toBe(true);
    expect(out.tables.notes_notes?.map((r) => r.body)).toEqual([PEOPLE.ann.note]);
    expect((out.modules.audit as Array<{ actorId: string }>).map((r) => r.actorId)).toEqual([ids.ann]);
    expect(JSON.stringify(out)).not.toContain(PEOPLE.bob.email);
  });

  it('refuses a user id that has no user', async () => {
    await expect(service().eraseUser('0190f0f0-0000-7000-8000-00000000dead')).rejects.toMatchObject({ code: 'auth.user.missing' });
  });
});

describe('lw auth user', () => {
  const run = async (args: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    // The command reads USER_DATA_SERVICE; this one sees only the tables of the test.
    const bound = new Map<Token<unknown>, unknown>([[USER_DATA_SERVICE, service()]]);
    const app = { get: <T,>(token: Token<T>): T => (bound.has(token) ? (bound.get(token) as T) : t.app.get(token)) };
    const code = await authCommand.run(args, { app, out: (l: string) => out.push(l), err: (l: string) => err.push(l) });
    return { code, out, err };
  };

  it('erases a user and prints the count of each table', async () => {
    const r = await run(['user', 'erase', ids.ann]);
    expect(r).toEqual({ code: 0, out: [`erased user ${ids.ann}: auth_identities 1, auth_users 1, notes_notes 1; hooks auth, audit`], err: [] });
  });

  it('prints the export as JSON and refuses an id that is not a UUID', async () => {
    const r = await run(['user', 'export', ids.bob]);
    expect(JSON.parse(r.out.join('\n')).userId).toBe(ids.bob);
    const bad = await run(['user', 'erase', 'bob']);
    expect(bad.code).toBe(2);
    expect(bad.err[0]).toBe('lw auth: bob is not a user id');
  });

  it('exits 1 with the error code for a missing user', async () => {
    const r = await run(['user', 'restore', '0190f0f0-0000-7000-8000-00000000dead']);
    expect(r.code).toBe(1);
    expect(r.err[0]).toMatch(/^lw auth: auth\.user\.missing: /);
  });
});

describe('authProvider', () => {
  it('binds the user data hooks of auth and audit in run order', () => {
    expect(t.app.get(AUTH_USER_DATA_HOOKS).list().map((h) => h.module)).toEqual(['auth', 'audit']);
  });
});
