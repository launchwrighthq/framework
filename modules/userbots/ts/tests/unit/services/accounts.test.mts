import { testDb } from '@launchwrighthq/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { userbotsTables } from '../../../src/schema.mts';
import type { FakeUserbotTelegram } from '../../../src/testing/index.mts';
import { addAccount, errorOf, fakeTelegram, requests, rowsById, server } from '../../support/world.mts';

const t = await testDb({ tables: userbotsTables });
let telegram: FakeUserbotTelegram;
beforeEach(() => {
  telegram = fakeTelegram();
});

describe('UserbotAccounts', () => {
  it('shows a rest as a state, and counts the figures of the open accounts', async () => {
    await addAccount(t.db, telegram, 'a', { usageDay: '2026-03-10', lookupsToday: 50 });
    await addAccount(t.db, telegram, 'b', { restUntil: new Date('2026-03-10T13:00:00.000Z') });
    await addAccount(t.db, telegram, 'c', { state: 'signed_out', sessionEnc: null });
    const { accounts } = server(t.db, telegram);
    const list = await accounts.list();
    expect(list.map((a) => a.state)).toEqual(['active', 'resting', 'signed_out']);
    expect(accounts.figures(list)).toEqual({ total: 3, ready: 1, lookups: { left: 100, limit: 150 }, calls: { left: 400, limit: 400 }, attention: 1 });
  });

  it('sets and clears own limits, and writes them in the transaction of the caller', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const { accounts } = server(t.db, telegram);
    expect(await accounts.setLimits(id, { lookupsPerDay: 10, gapSeconds: 5 })).toMatchObject({ limits: { lookupsPerDay: 10, callsPerDay: null, gapSeconds: 5 }, day: { lookup: { limit: 10 } } });
    await expect(
      t.db.transaction(async (tx) => {
        await accounts.setLimits(id, { lookupsPerDay: null }, { tx });
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    expect((await accounts.get(id)).limits.lookupsPerDay).toBe(10);
    expect((await errorOf(accounts.setLimits('0190f0f0-0000-7000-8000-0000000000ff', { lookupsPerDay: 1 }))).code).toBe('userbots.account.unknown');
  });

  it('turns an account off and on, and does not enable one with no session', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const lost = await addAccount(t.db, telegram, 'c', { state: 'banned', sessionEnc: null });
    const { accounts, pool } = server(t.db, telegram);
    expect((await accounts.disable(id)).state).toBe('disabled');
    expect((await errorOf(pool.lookup('acme_news'))).code).toBe('userbots.no_capacity');
    expect((await accounts.enable(id)).state).toBe('active');
    expect((await errorOf(accounts.enable(lost))).code).toBe('userbots.account.state');
  });

  it('tests an account with one call and stores its username', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const { me, account } = await server(t.db, telegram).accounts.test(id);
    expect(me).toEqual({ id: '7000001', username: 'reader_a', firstName: 'Reader A' });
    expect(account).toMatchObject({ username: 'reader_a', busy: false, day: { call: { used: 1 } }, lastOkAt: expect.any(Date) });
  });

  it('says why a test failed, and does not test a resting account or one with no session', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const { accounts } = server(t.db, telegram);
    telegram.fail('connect', null);
    expect((await errorOf(accounts.test(id))).code).toBe('userbots.telegram.no_answer');
    telegram.fail('users.GetUsers', 'FLOOD_WAIT', { seconds: 60 });
    expect(await errorOf(accounts.test(id))).toMatchObject({ code: 'userbots.telegram.flood_wait', seconds: 60 });
    expect(await errorOf(accounts.test(id))).toMatchObject({ code: 'userbots.account.busy', readyAt: expect.any(Date) });
    const lost = await addAccount(t.db, telegram, 'c', { state: 'signed_out', sessionEnc: null });
    expect((await errorOf(accounts.test(lost))).code).toBe('userbots.account.session');
  });

  it('signs an account out of Telegram and deletes it', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    expect(await server(t.db, telegram).accounts.remove(id)).toEqual({ signedOut: true });
    expect(requests(telegram)).toEqual(['auth.LogOut']);
    expect(await rowsById(t.db)).toEqual({});
  });

  it('keeps the row when Telegram does not confirm the sign-out, and deletes it alone with force', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const { accounts } = server(t.db, telegram);
    telegram.fail('auth.LogOut', null);
    expect((await errorOf(accounts.remove(id))).code).toBe('userbots.sign_out.unconfirmed');
    expect((await rowsById(t.db))[id]).toMatchObject({ state: 'active', leasedUntil: null, sessionEnc: expect.any(String) });
    telegram.calls.length = 0;
    expect(await accounts.remove(id, { force: true })).toEqual({ signedOut: false });
    expect(telegram.calls).toEqual([]);
    expect(await rowsById(t.db)).toEqual({});
  });

  it('removes an account whose session Telegram ended before', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    telegram.fail('auth.LogOut', 'AUTH_KEY_UNREGISTERED');
    expect(await server(t.db, telegram).accounts.remove(id)).toEqual({ signedOut: true });
  });
});
