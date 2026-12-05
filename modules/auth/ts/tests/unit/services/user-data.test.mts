// The erasure case: after eraseUser, no personal column holds the data
// of the user, the audit rows hold the hash, and after the grace period no soft-deleted row of the
// user is left. A second user in every table proves that erasure touches one user only.
import { auditLog } from '@launchwrighthq/audit';
import { type AnyLwTable, col, DB, type Db, table, UserDataHookRegistry, withDeleted } from '@launchwrighthq/db';
import { createTables, createTestDb } from '@launchwrighthq/db/testing';
import type { Token } from '@launchwrighthq/kernel';
import { mailOutbox, mailTables } from '@launchwrighthq/mail';
import { notifyTables, notifyUserDataHook, subscriptions } from '@launchwrighthq/notify';
import { telegramTables, telegramUserDataHook } from '@launchwrighthq/telegram';
import { botUsers } from '@launchwrighthq/telegram/schema';
import { fakeClock } from '@launchwrighthq/testing';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authCommand } from '../../../src/commands/auth.command.mts';
import {
  AUTH_USER_DATA_HOOKS,
  auditUserDataHook,
  authTables,
  authUserDataHook,
  devices,
  emailCodes,
  erasedActor,
  events,
  magicLinks,
  USER_DATA_SERVICE,
  UserDataService,
  USERS,
  users,
} from '../../../src/index.mts';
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
    expect(report).toEqual({ userId: ids.ann, tables: { auth_identities: 1, auth_users: 1, notes_notes: 1 }, hooks: ['auth', 'mail', 'audit'] });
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

/** The personal values that each module keeps of a person, beside the ones of `PEOPLE`. */
const TRACES = {
  ann: { ip: '203.0.113.7', agent: 'Mozilla/5.0 ann', device: 'Ann laptop', tz: 'Pacific/Auckland', push: 'https://push.example.com/ann', tg: 7, username: 'ann_l' },
  bob: { ip: '198.51.100.9', agent: 'Mozilla/5.0 bob', device: 'Bob laptop', tz: 'Europe/Berlin', push: 'https://push.example.com/bob', tg: 8, username: 'bob_b' },
};

describe('UserDataService across modules', () => {
  const moduleTables: AnyLwTable[] = [...authTables, auditLog, notes, ...notifyTables, ...telegramTables, ...mailTables];

  async function traces(userId: string, p: (typeof TRACES)['ann'], email: string): Promise<void> {
    const place = { ip: p.ip, userAgent: p.agent, timezone: p.tz };
    const now = clock.date();
    await db.insert(devices).values({ tenantId: TENANT, userId, deviceKey: `key-${userId}`, userAgent: p.agent, name: p.device, timezone: p.tz, firstPlace: place, lastPlace: place, firstSeenAt: now, lastSeenAt: now });
    await db.insert(events).values({ tenantId: TENANT, at: now, kind: 'sign-in', userId, place });
    await db.insert(auditLog).values({ tenantId: TENANT, actorId: userId, action: 'auth.sign-in', after: { method: 'email', place }, ip: p.ip });
    // A notification without a tenant gives a notify row whose tenant is NULL.
    await db.insert(subscriptions).values({ tenantId: null, userId, channel: 'webpush', address: p.push, userAgent: p.agent });
    await db.insert(botUsers).values({ tenantId: TENANT, botId: 111, tgUserId: p.tg, chatId: p.tg, userId, username: p.username });
    const expiresAt = new Date(now.getTime() + DAY);
    await db.insert(magicLinks).values({ tenantId: TENANT, tokenHash: `link-${userId}`, email, expiresAt });
    await db.insert(emailCodes).values({ tenantId: TENANT, email, codeHash: `code-${userId}`, expiresAt });
    await db.insert(mailOutbox).values({ tenantId: TENANT, kind: 'invite', payload: { device: p.device }, recipient: email, availableAt: now });
  }

  async function everyRow(): Promise<string> {
    const out: unknown[] = [];
    for (const t of moduleTables) out.push((await db.execute(sql`select * from ${t}`)).rows);
    return JSON.stringify(out);
  }

  beforeEach(async () => {
    await createTables(db, [...notifyTables, ...telegramTables]);
    t.app.get(AUTH_USER_DATA_HOOKS).register(notifyUserDataHook).register(telegramUserDataHook);
    await traces(ids.ann, TRACES.ann, PEOPLE.ann.email);
    await traces(ids.bob, TRACES.bob, PEOPLE.bob.email);
  });

  it('leaves no personal value of the erased user in any module and keeps the other user whole', async () => {
    const service = new UserDataService({ db, hooks: t.app.get(AUTH_USER_DATA_HOOKS), clock, graceDays: GRACE_DAYS, tables: () => moduleTables });
    const report = await service.eraseUser(ids.ann);
    expect(report.hooks).toEqual(['auth', 'telegram', 'notify', 'mail', 'audit']);
    const text = await everyRow();
    for (const value of [...Object.values(PEOPLE.ann), ...Object.values(TRACES.ann).filter((v) => typeof v === 'string')]) expect(text).not.toContain(value);
    for (const value of [...Object.values(PEOPLE.bob), ...Object.values(TRACES.bob).filter((v) => typeof v === 'string')]) expect(text).toContain(value);
    expect(text).toContain(erasedActor(ids.ann));
  });

  it('deletes the magic links and the email codes sent to the erased user and keeps those of the other user', async () => {
    await service().eraseUser(ids.ann);
    expect((await db.select().from(magicLinks)).map((r) => r.email)).toEqual([PEOPLE.bob.email]);
    expect((await db.select().from(emailCodes)).map((r) => r.email)).toEqual([PEOPLE.bob.email]);
  });

  it('exports the magic links, the email codes and the outbox rows of the user without hashes or payload', async () => {
    const out = await service().exportUser(ids.ann);
    const auth = out.modules.auth as { magicLinks: Array<Record<string, unknown>>; emailCodes: Array<Record<string, unknown>> };
    expect(auth.magicLinks).toEqual([expect.objectContaining({ email: PEOPLE.ann.email })]);
    expect(auth.emailCodes).toEqual([expect.objectContaining({ email: PEOPLE.ann.email, attempts: 0 })]);
    expect([...auth.magicLinks, ...auth.emailCodes].every((r) => !('tokenHash' in r) && !('codeHash' in r))).toBe(true);
    const mail = out.modules.mail as { outbox: Array<Record<string, unknown>> };
    expect(mail.outbox.map((r) => r.recipient)).toEqual([PEOPLE.ann.email]);
    expect(JSON.stringify(out)).not.toContain(PEOPLE.bob.email);
  });
});

describe('UserDataService under a table map', () => {
  let mapped: Db;

  beforeEach(async () => {
    mapped = await createTestDb([...authTables, auditLog, notes], { tableMap: { auth: { users: 'members' }, notes: { notes: 'my_notes' } } });
  });

  afterEach(async () => {
    await mapped.close();
  });

  it('erases and exports the rows of a renamed table under its physical name', async () => {
    const [ann] = await mapped.insert(users).values({ tenantId: TENANT, email: PEOPLE.ann.email, displayName: PEOPLE.ann.name }).returning({ id: users.id });
    const annId = ann?.id ?? '';
    await mapped.insert(notes).values({ tenantId: TENANT, userId: annId, title: 'shopping', body: PEOPLE.ann.note });
    const hooks = new UserDataHookRegistry<Db>().register(authUserDataHook).register(auditUserDataHook);
    const mappedService = new UserDataService({ db: mapped, hooks, clock, graceDays: GRACE_DAYS, tables: () => [...authTables, auditLog, notes] });
    expect(Object.keys((await mappedService.exportUser(annId)).tables).sort()).toEqual(['members', 'my_notes']);
    expect((await mappedService.eraseUser(annId)).tables).toEqual({ members: 1, my_notes: 1 });
    const rows = await mapped.execute(sql`select email, display_name, status from members`);
    // The email is in a unique index, so it takes a hash, not NULL.
    expect(rows.rows).toEqual([{ email: expect.stringMatching(/^erased:/), display_name: expect.stringMatching(/^erased:/), status: 'erased' }]);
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
    expect(r).toEqual({ code: 0, out: [`erased user ${ids.ann}: auth_identities 1, auth_users 1, notes_notes 1; hooks auth, mail, audit`], err: [] });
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
  it('binds the user data hooks of auth and audit, and mail registers its own, in run order', () => {
    expect(t.app.get(AUTH_USER_DATA_HOOKS).list().map((h) => h.module)).toEqual(['auth', 'mail', 'audit']);
  });
});
