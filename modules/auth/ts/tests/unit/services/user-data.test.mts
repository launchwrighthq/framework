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
  ACCOUNT_MERGER,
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
  VISITORS,
  visitors,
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

  it('deletes the user and its soft-delete rows at once with hard, and keeps the other user whole', async () => {
    const report = await service().eraseUser(ids.ann, { hard: true });
    expect(report.deleted).toEqual({ auth_users: 1, notes_notes: 1 });
    expect(await t.app.get(USERS).find(TENANT, ids.ann)).toBeUndefined();
    expect((await db.select().from(withDeleted(notes))).map((r) => r.userId)).toEqual([ids.bob]);
    expect((await db.select().from(auditLog)).map((r) => r.actorId).sort()).toEqual([erasedActor(ids.ann), ids.bob].sort());
    const text = await everything();
    for (const value of Object.values(PEOPLE.ann)) expect(text).not.toContain(value);
    for (const value of Object.values(PEOPLE.bob)) expect(text).toContain(value);
    await expect(service().eraseUser(ids.ann, { hard: true })).rejects.toMatchObject({ code: 'auth.user.missing' });
  });

  it('deletes at once a user that an earlier erasure kept for the grace period', async () => {
    await service().eraseUser(ids.ann);
    expect((await service().eraseUser(ids.ann, { hard: true })).deleted).toEqual({ auth_users: 1, notes_notes: 1 });
  });

  describe('of a user that other accounts were merged into', () => {
    const OLD = { email: 'ann.old@example.com', displayName: 'Ann Maiden-Name', timezone: 'Pacific/Auckland' };
    const OLDER = { email: 'ann.older@example.com', displayName: 'Annie Nickname', timezone: 'Asia/Tokyo' };
    const NAMES = [OLD.displayName, OLD.timezone, OLDER.displayName, OLDER.timezone, '203.0.113.7', '203.0.113.8'];
    let merged: string[];

    // The older account goes into the old one, and that one into ann, so one tombstone points at another.
    beforeEach(async () => {
      const merger = t.app.get(ACCOUNT_MERGER);
      const old = (await t.app.get(USERS).create(TENANT, { email: OLD.email, displayName: OLD.displayName })).id;
      const older = (await t.app.get(USERS).create(TENANT, { email: OLDER.email, displayName: OLDER.displayName })).id;
      merged = [old, older];
      await db.update(users).set({ timezone: OLD.timezone }).where(eq(users.id, old));
      await db.update(users).set({ timezone: OLDER.timezone }).where(eq(users.id, older));
      await db.insert(events).values({ tenantId: TENANT, at: clock.date(), kind: 'sign-in', userId: old, place: { ip: '203.0.113.7' } });
      await db.insert(auditLog).values({ tenantId: TENANT, actorId: older, action: 'notes.create', entity: 'notes', entityId: older, ip: '203.0.113.8' });
      await merger.merge({ tenantId: TENANT, from: older, into: old, origin: 'console', actor: 'system' });
      await merger.merge({ tenantId: TENANT, from: old, into: ids.ann, origin: 'console', actor: 'system' });
    });

    async function traces(): Promise<string> {
      return `${await everything()}${JSON.stringify(await db.select().from(events))}`;
    }

    it('wipes the merged accounts too, and the purge deletes them', async () => {
      await service().eraseUser(ids.ann);
      const text = await traces();
      for (const value of NAMES) expect(text).not.toContain(value);
      expect(text).toContain(PEOPLE.bob.name);
      await clock.advance((GRACE_DAYS + 1) * DAY);
      expect((await service().purge()).users).toBe(3);
      expect((await db.select().from(users)).map((u) => u.id)).toEqual([ids.bob]);
    });

    it('deletes them at once with hard', async () => {
      const report = await service().eraseUser(ids.ann, { hard: true });
      expect(report.deleted?.auth_users).toBe(3);
      const text = await traces();
      for (const value of NAMES) expect(text).not.toContain(value);
      expect((await db.select().from(users)).map((u) => u.id)).toEqual([ids.bob]);
    });

    it('keeps them merged after a restore, and exports their rows', async () => {
      const exported = (await service().exportUser(ids.ann)).tables.auth_users?.map((r) => r.display_name).sort();
      expect(exported).toEqual([PEOPLE.ann.name, OLD.displayName, OLDER.displayName].sort());
      await service().eraseUser(ids.ann);
      await service().restoreUser(ids.ann);
      const rows = await db.select().from(users);
      expect(rows.filter((u) => merged.includes(u.id)).map((u) => u.status)).toEqual(['merged', 'merged']);
      expect(rows.find((u) => u.id === ids.ann)?.status).toBe('active');
    });
  });

  describe('of a user with a visitor', () => {
    beforeEach(async () => {
      const store = t.app.get(VISITORS);
      const row = await store.touch(TENANT, 'v'.repeat(43), { landing: '/ann-only', channel: 'ads' });
      await store.attach(TENANT, row.id, ids.ann);
      const now = clock.date();
      const device = { tenantId: TENANT, visitorId: row.id, firstSeenAt: now, lastSeenAt: now };
      await db.insert(devices).values([
        { ...device, userId: ids.ann, deviceKey: 'shared-key-ann' },
        { ...device, userId: ids.bob, deviceKey: 'shared-key-bob' },
      ]);
    });

    it('leaves no visitor that the next person on the browser could take, with hard', async () => {
      expect((await service().eraseUser(ids.ann, { hard: true })).deleted).toMatchObject({ auth_visitors: 1 });
      expect(await db.select().from(visitors)).toEqual([]);
      expect((await db.select().from(devices)).map((d) => [d.userId, d.visitorId])).toEqual([[ids.bob, null]]);
    });

    it('deletes the visitor at the purge of a soft erasure', async () => {
      await service().eraseUser(ids.ann);
      await clock.advance((GRACE_DAYS + 1) * DAY);
      await service().purge();
      expect(await db.select().from(visitors)).toEqual([]);
      expect((await db.select().from(devices)).map((d) => d.userId)).toEqual([ids.bob]);
    });
  });

  it('runs the hooks before the delete and keeps every row when a hook fails', async () => {
    const seen: string[] = [];
    t.app.get(AUTH_USER_DATA_HOOKS).register({
      module: 'orders',
      order: 95,
      async erase({ tx, userId }) {
        seen.push(...(await tx.select({ id: users.id }).from(users).where(eq(users.id, userId))).map((u) => u.id));
        throw new Error('orders are locked');
      },
    });
    await expect(service().eraseUser(ids.ann, { hard: true })).rejects.toThrow('orders are locked');
    expect(seen).toEqual([ids.ann]);
    expect(await t.app.get(USERS).find(TENANT, ids.ann)).toMatchObject({ status: 'active', email: PEOPLE.ann.email });
    expect(await db.select().from(notes)).toHaveLength(2);
  });

  it('deletes the rows of a soft-delete table before the rows that they reference', async () => {
    const albums = table('a_shop', 'albums', { id: col.id(), userId: col.text() }, { softDelete: true });
    const songs = table('b_shop', 'songs', { id: col.id(), userId: col.text(), albumId: col.ref(() => albums.id) }, { softDelete: true });
    await createTables(db, [albums, songs]);
    const [album] = await db.insert(albums).values({ userId: ids.ann }).returning();
    await db.insert(songs).values({ userId: ids.ann, albumId: album?.id ?? '' });
    const shop = new UserDataService({ db, hooks: t.app.get(AUTH_USER_DATA_HOOKS), clock, graceDays: GRACE_DAYS, tables: () => [...authTables, auditLog, albums, songs] });
    expect((await shop.eraseUser(ids.ann, { hard: true })).deleted).toEqual({ a_shop_albums: 1, auth_users: 1, b_shop_songs: 1 });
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
