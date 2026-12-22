// The pool on one server: the choice of an account, the limits, the gap, and what each error of
// Telegram does to the account.
import { testDb } from '@launchwrighthq/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { peers, userbotsTables } from '../../../src/schema.mts';
import { Exits } from '../../../src/services/exits.mts';
import type { UserbotLink } from '../../../src/services/link.mts';
import type { FakeUserbotTelegram } from '../../../src/testing/index.mts';
import { addAccount, box, errorOf, fakeTelegram, jumpingClock, NEWS, requests, rowsById, server } from '../../support/world.mts';

const t = await testDb({ tables: userbotsTables });
let telegram: FakeUserbotTelegram;
beforeEach(() => {
  telegram = fakeTelegram();
});

const TODAY = '2026-03-10';

describe('lookup', () => {
  it('gives the kind, the id, the title and the username of a public name', async () => {
    await addAccount(t.db, telegram, 'a');
    const { pool } = server(t.db, telegram);
    expect(await pool.lookup('@Acme_News')).toEqual({ exists: true, kind: 'channel', id: NEWS.id, title: 'Acme News', username: 'acme_news' });
    expect(await pool.lookup('acme_help_bot')).toMatchObject({ exists: true, kind: 'bot', title: 'Acme Help' });
  });

  it('says that a free name and an invalid name do not exist, and sends nothing for an invalid one', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const { pool } = server(t.db, telegram);
    expect(await pool.lookup('no name!')).toEqual({ exists: false });
    expect(telegram.calls).toEqual([]);
    expect(await pool.lookup('free_name')).toEqual({ exists: false });
    expect((await rowsById(t.db))[id]).toMatchObject({ lookupsToday: 1, state: 'active', lastError: null, leasedUntil: null });
  });

  it('spends a call and no lookup on a name that an account resolved before', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const { pool } = server(t.db, telegram);
    const first = await pool.lookup('acme_news');
    expect(await pool.lookup('acme_news')).toEqual(first);
    expect(requests(telegram)).toEqual(['contacts.ResolveUsername', 'channels.GetFullChannel']);
    expect((await rowsById(t.db))[id]).toMatchObject({ lookupsToday: 1, callsToday: 1 });
  });

  it('looks a name up again when its peer has another name now', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    await t.db.insert(peers).values({ accountId: id, peerId: NEWS.id, username: 'old_news', kind: 'channel', accessHash: String(BigInt(NEWS.id) * 1_000_000_000n + 7_000_001n), resolvedAt: new Date() });
    expect(await server(t.db, telegram).pool.lookup('old_news')).toEqual({ exists: false });
    expect(requests(telegram)).toEqual(['channels.GetFullChannel', 'contacts.ResolveUsername']);
  });
});

describe('run', () => {
  it('reads the history of a found peer on the account that resolved it', async () => {
    await addAccount(t.db, telegram, 'a');
    await addAccount(t.db, telegram, 'b');
    const { pool } = server(t.db, telegram);
    const found = await pool.lookup('acme_news');
    if (!found.exists) throw new Error('not found');
    const texts = await pool.run({ kind: 'call', target: found.id }, async (link) => (await link.history(found.id, { limit: 2 })).map((m) => m['message']));
    expect(texts).toEqual(['third', 'second']);
    expect(new Set(telegram.calls.map((c) => c.userId)).size).toBe(1);
  });

  it('resolves the target again on an account that does not know it, and counts one lookup and one call', async () => {
    const a = await addAccount(t.db, telegram, 'a');
    const { pool } = server(t.db, telegram);
    await pool.lookup('acme_news');
    await server(t.db, telegram).accounts.disable(a);
    const b = await addAccount(t.db, telegram, 'b');
    await pool.run({ kind: 'call', target: NEWS.id }, (link) => link.history(NEWS.id));
    expect((await rowsById(t.db))[b]).toMatchObject({ lookupsToday: 1, callsToday: 1 });
  });

  it('refuses a target that no account resolved', async () => {
    await addAccount(t.db, telegram, 'a');
    const err = await errorOf(server(t.db, telegram).pool.run({ kind: 'call', target: '42' }, async () => 1));
    expect(err.code).toBe('userbots.peer.unknown');
    expect(telegram.calls).toEqual([]);
  });

  it('refuses a request that writes before it reaches Telegram, and allows a class of the config', async () => {
    await addAccount(t.db, telegram, 'a');
    const { pool } = server(t.db, telegram);
    const err = await errorOf(pool.run({ kind: 'call' }, (link) => link.invoke('messages.SendMessage', { message: 'hi' })));
    expect(err.code).toBe('telegram.mtproto.method');
    expect(requests(telegram)).toEqual([]);
    const open = server(t.db, telegram, { config: { allow: ['messages.GetReplies'] } }).pool;
    await errorOf(open.run({ kind: 'call' }, (link) => link.invoke('messages.GetReplies')));
    expect(requests(telegram)).toEqual(['messages.GetReplies']);
  });

  it('gives lookup 151 to another account, and starts from 0 at 00:00 UTC', async () => {
    const a = await addAccount(t.db, telegram, 'a', { usageDay: TODAY, lookupsToday: 149 });
    const b = await addAccount(t.db, telegram, 'b', { usageDay: TODAY, lookupsToday: 150 });
    const clock = jumpingClock();
    const { pool } = server(t.db, telegram, { clock });
    await pool.lookup('free_name_1');
    expect((await rowsById(t.db))[a]).toMatchObject({ lookupsToday: 150 });

    const err = await errorOf(pool.lookup('free_name_2'));
    expect(err).toMatchObject({ code: 'userbots.no_capacity', readyAt: new Date('2026-03-11T00:00:00.000Z') });

    clock.set('2026-03-11T00:00:00.000Z');
    await pool.lookup('free_name_2');
    const rows = await rowsById(t.db);
    expect([rows[a]?.lookupsToday, rows[b]?.lookupsToday].sort()).toEqual([1, 150]);
  });

  it('gives the next lookup to the account with room when the first one is spent', async () => {
    await addAccount(t.db, telegram, 'a', { usageDay: TODAY, lookupsToday: 150 });
    const b = await addAccount(t.db, telegram, 'b');
    await server(t.db, telegram).pool.lookup('free_name');
    expect((await rowsById(t.db))[b]).toMatchObject({ lookupsToday: 1 });
  });

  it('waits for the gap between two calls of one account', async () => {
    await addAccount(t.db, telegram, 'a');
    const clock = jumpingClock();
    const { pool } = server(t.db, telegram, { clock });
    await pool.lookup('free_name_1');
    await pool.lookup('free_name_2');
    expect(clock.slept).toEqual([20_000]);
  });

  it('counts the call before it is sent, so a failed one is not free', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    telegram.fail('connect', null);
    const err = await errorOf(server(t.db, telegram).pool.lookup('acme_news'));
    expect(err).toMatchObject({ code: 'userbots.no_capacity' });
    expect((await rowsById(t.db))[id]).toMatchObject({ lookupsToday: 1, state: 'active', lastError: 'no_answer', leasedUntil: null });
  });

  it('rests an account for the flood wait of Telegram, and moves the call on', async () => {
    const a = await addAccount(t.db, telegram, 'a');
    const b = await addAccount(t.db, telegram, 'b', { usageDay: TODAY, lookupsToday: 5 });
    telegram.fail('contacts.ResolveUsername', 'FLOOD_WAIT', { seconds: 900 });
    expect(await server(t.db, telegram).pool.lookup('acme_news')).toMatchObject({ exists: true });
    const rows = await rowsById(t.db);
    expect(rows[a]).toMatchObject({ state: 'active', restUntil: new Date('2026-03-10T12:15:00.000Z'), lastError: 'FLOOD_WAIT' });
    expect(rows[b]).toMatchObject({ lookupsToday: 6, restUntil: null });
  });

  it('rests for restMinutes when Telegram names no wait', async () => {
    const a = await addAccount(t.db, telegram, 'a');
    telegram.fail('contacts.ResolveUsername', 'PEER_FLOOD');
    const err = await errorOf(server(t.db, telegram).pool.lookup('acme_news'));
    expect(err).toMatchObject({ code: 'userbots.no_capacity', readyAt: new Date('2026-03-10T13:00:00.000Z'), telegram: 'PEER_FLOOD' });
    expect((await rowsById(t.db))[a]?.restUntil).toEqual(new Date('2026-03-10T13:00:00.000Z'));
  });

  it.each([
    ['SESSION_REVOKED', 'signed_out'],
    ['AUTH_KEY_UNREGISTERED', 'signed_out'],
    ['AUTH_KEY_DUPLICATED', 'signed_out'],
    ['USER_DEACTIVATED', 'banned'],
    ['USER_DEACTIVATED_BAN', 'banned'],
  ])('takes an account out on %s, writes the event once and moves the call on', async (name, state) => {
    const a = await addAccount(t.db, telegram, 'a');
    await addAccount(t.db, telegram, 'b', { usageDay: TODAY, lookupsToday: 5 });
    telegram.fail('contacts.ResolveUsername', name, { userId: '7000001' });
    const { pool, events } = server(t.db, telegram);
    expect(await pool.lookup('acme_news')).toMatchObject({ exists: true });
    await pool.lookup('acme_help_bot');
    expect((await rowsById(t.db))[a]).toMatchObject({ state, sessionEnc: null, lastError: name, leasedUntil: null });
    expect(events).toEqual([['userbots.account_lost', { accountId: a, label: 'Account a', state, reason: name }]]);
  });

  it('keeps the account and throws a refusal that is about the target', async () => {
    const a = await addAccount(t.db, telegram, 'a');
    await addAccount(t.db, telegram, 'b');
    telegram.fail('users.GetUsers', 'CHANNEL_PRIVATE', { times: 9 });
    const err = await errorOf(server(t.db, telegram).pool.run({ kind: 'call' }, (link) => link.invoke('users.GetUsers', { id: [] })));
    expect(err.telegram).toBe('CHANNEL_PRIVATE');
    expect(requests(telegram)).toHaveLength(1);
    expect((await rowsById(t.db))[a]).toMatchObject({ state: 'active', lastError: null });
  });

  it('tries 3 accounts at most', async () => {
    for (const name of ['a', 'b', 'c'] as const) await addAccount(t.db, telegram, name);
    telegram.fail('connect', null, { times: 9 });
    const err = await errorOf(server(t.db, telegram).pool.lookup('acme_news'));
    expect(err.code).toBe('userbots.no_capacity');
    expect(telegram.calls.map((c) => c.userId).sort()).toEqual(['7000001', '7000002', '7000003']);
  });

  it('passes 3 accounts that cannot connect and takes the next one', async () => {
    // The session is sealed for the id of the row, so another id makes it unreadable.
    for (const n of [1, 2, 3]) await addAccount(t.db, telegram, 'a', { id: `0190f0f0-0000-7000-8000-00000000001${n}`, tgUserId: String(n), label: `Broken ${n}` });
    const b = await addAccount(t.db, telegram, 'b', { usageDay: TODAY, lookupsToday: 9 });
    expect(await server(t.db, telegram).pool.lookup('acme_news')).toMatchObject({ exists: true });
    const rows = Object.values(await rowsById(t.db));
    expect(rows.map((r) => r.lastError).sort()).toEqual([null, ...Array(3).fill('session_unreadable')].sort());
    expect(rows.find((r) => r.id === b)).toMatchObject({ lookupsToday: 10 });
  });

  it('names a session that its key does not open, and keeps the account', async () => {
    const id = await addAccount(t.db, telegram, 'a', { sessionEnc: box.seal('fake:7000001:1', 'another row') });
    const { pool, accounts } = server(t.db, telegram);
    expect(await errorOf(pool.lookup('acme_news'))).toMatchObject({ code: 'userbots.no_capacity', readyAt: null });
    expect((await rowsById(t.db))[id]).toMatchObject({ state: 'active', lastError: 'session_unreadable', lookupsToday: 0, leasedUntil: null });
    expect((await errorOf(accounts.test(id))).code).toBe('userbots.account.sealed');
  });

  it('shares the 3 tries between the read of a known name and its lookup', async () => {
    const rows = [];
    for (const name of ['a', 'b', 'c'] as const) rows.push({ accountId: await addAccount(t.db, telegram, name), peerId: NEWS.id, username: 'acme_news', kind: 'channel' as const, accessHash: '1', resolvedAt: new Date() });
    await t.db.insert(peers).values(rows);
    telegram.fail('connect', null, { times: 9 });
    expect((await errorOf(server(t.db, telegram).pool.lookup('acme_news'))).code).toBe('userbots.no_capacity');
    expect(telegram.calls).toHaveLength(3);
  });

  it('rests the account when the callback catches the flood wait, and sends no more', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    telegram.fail('users.GetUsers', 'FLOOD_WAIT', { seconds: 900 });
    const read = (link: UserbotLink): Promise<unknown> => link.invoke('users.GetUsers', { id: [{ className: 'InputUserSelf' }] });
    const value = await server(t.db, telegram).pool.run({ kind: 'call' }, async (link) => [await read(link).catch(() => 'caught'), await read(link).catch(() => 'caught')]);
    expect(value).toEqual(['caught', 'caught']);
    expect(requests(telegram)).toEqual(['users.GetUsers']);
    expect((await rowsById(t.db))[id]).toMatchObject({ restUntil: new Date('2026-03-10T12:15:00.000Z'), lastError: 'FLOOD_WAIT' });
  });

  it('takes the account out when the callback wraps a dead session, and moves the call on', async () => {
    const a = await addAccount(t.db, telegram, 'a');
    const b = await addAccount(t.db, telegram, 'b', { usageDay: TODAY, callsToday: 5, lookupsToday: 5 });
    telegram.fail('users.GetUsers', 'SESSION_REVOKED', { userId: '7000001' });
    const { pool, events } = server(t.db, telegram);
    const ran = await pool.run({ kind: 'call' }, async (link) => {
      try {
        await link.invoke('users.GetUsers', { id: [{ className: 'InputUserSelf' }] });
      } catch (cause) {
        throw new Error('The read failed', { cause });
      }
      return link.account.id;
    });
    expect(ran).toBe(b);
    expect((await rowsById(t.db))[a]).toMatchObject({ state: 'signed_out', sessionEnc: null });
    expect(events).toHaveLength(1);
  });

  it('ends a run that holds its account longer than the lease', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const clock = jumpingClock();
    const { pool, deps } = server(t.db, telegram, { clock });
    let late: Promise<unknown> | undefined;
    const run = pool.run({ kind: 'call' }, async (link) => {
      clock.advance(deps.settings.leaseSeconds * 1000 - 5_000);
      late = new Promise((done) => setImmediate(done)).then(() => link.invoke('users.GetUsers', { id: [{ className: 'InputUserSelf' }] }));
      return late;
    });
    expect((await errorOf(run)).code).toBe('userbots.lease.over');
    await expect(late).rejects.toThrow();
    expect(requests(telegram)).toEqual([]);
    expect((await rowsById(t.db))[id]).toMatchObject({ state: 'active', leasedUntil: null, lastError: null });
  });

  it('gives a run its full lease after the gap of a second paid step', async () => {
    const a = await addAccount(t.db, telegram, 'a');
    const clock = jumpingClock();
    const { pool, accounts, deps } = server(t.db, telegram, { clock });
    await pool.lookup('acme_news');
    await accounts.disable(a);
    const gapSeconds = deps.settings.leaseSeconds * 2;
    const b = await addAccount(t.db, telegram, 'b', { gapSeconds });
    const until = await pool.run({ kind: 'call', target: NEWS.id }, async () => (await rowsById(t.db))[b]?.leasedUntil);
    expect(clock.slept).toEqual([gapSeconds * 1000]);
    expect(until).toEqual(new Date(clock.now() + deps.settings.leaseSeconds * 1000));
  });

  it('gives the ready time of the accounts that can read the target', async () => {
    await addAccount(t.db, telegram, 'a', { restUntil: new Date('2026-03-10T15:00:00.000Z') });
    await addAccount(t.db, telegram, 'b', { usageDay: TODAY, lookupsToday: 150 });
    await t.db.insert(peers).values({ accountId: '0190f0f0-0000-7000-8000-00000000000a', peerId: NEWS.id, username: 'acme_news', kind: 'channel', accessHash: '1', resolvedAt: new Date() });
    const err = await errorOf(server(t.db, telegram).pool.run({ kind: 'call', target: NEWS.id }, async () => 1));
    expect(err).toMatchObject({ code: 'userbots.no_capacity', readyAt: new Date('2026-03-10T15:00:00.000Z') });
  });

  it('counts on the later day when the clock of this server is behind', async () => {
    const id = await addAccount(t.db, telegram, 'a', { usageDay: '2026-03-11', lookupsToday: 5 });
    await server(t.db, telegram).pool.lookup('free_name');
    expect((await rowsById(t.db))[id]).toMatchObject({ usageDay: '2026-03-11', lookupsToday: 6 });
  });

  it('stores the renewed session of each call', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const before = (await rowsById(t.db))[id]?.sessionEnc ?? '';
    await server(t.db, telegram).pool.lookup('acme_news');
    const after = (await rowsById(t.db))[id]?.sessionEnc ?? '';
    const open = (sealed: string): string => box.open(sealed, `userbots.accounts.session:${id}`);
    expect(open(after)).not.toBe(open(before));
    expect(open(after)).toMatch(/^fake:7000001:/);
  });

  it('leaves an account alone whose app keys are gone', async () => {
    const id = await addAccount(t.db, telegram, 'a', { app: 'app9' });
    const { pool, accounts } = server(t.db, telegram);
    expect(await errorOf(pool.lookup('acme_news'))).toMatchObject({ code: 'userbots.no_capacity', readyAt: null });
    expect(await accounts.get(id)).toMatchObject({ appConfigured: false, lastError: 'app_missing' });
    expect(telegram.calls).toEqual([]);
  });

  it('does not connect an account with no exit when an exit is required', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const exits = new Exits('required', { assign: async () => null, release: async () => true, report: async () => undefined });
    expect((await errorOf(server(t.db, telegram, { exits }).pool.lookup('acme_news'))).code).toBe('userbots.no_capacity');
    expect(telegram.calls).toEqual([]);
    expect((await rowsById(t.db))[id]).toMatchObject({ lastError: 'no_exit', lookupsToday: 0 });
  });

  it('connects over the exit, and reports it when Telegram gives no answer', async () => {
    await addAccount(t.db, telegram, 'a');
    const reports: string[] = [];
    const assignment = { exit: { url: () => 'socks5://192.0.2.1:1080' } };
    const exits = new Exits('required', { assign: async () => assignment, release: async () => true, report: async (_a, scope) => void reports.push(scope) });
    const { pool } = server(t.db, telegram, { exits });
    await pool.lookup('free_name_1');
    expect(reports).toEqual([]);
    telegram.fail('connect', null);
    await errorOf(pool.lookup('free_name_2'));
    expect(reports).toEqual(['SESSION']);
    expect(new Set(telegram.calls.map((c) => c.proxy))).toEqual(new Set(['socks5://192.0.2.1:1080']));
  });
});

describe('room', () => {
  it('sums what is left over the active accounts out of their rest', async () => {
    await addAccount(t.db, telegram, 'a', { usageDay: TODAY, lookupsToday: 50, callsToday: 100 });
    await addAccount(t.db, telegram, 'b', { lookupsPerDay: 10, callsPerDay: 20 });
    await addAccount(t.db, telegram, 'c', { restUntil: new Date('2026-03-10T13:00:00.000Z') });
    expect(await server(t.db, telegram).pool.room()).toEqual({ lookups: 110, calls: 320 });
  });
});
