// The sign-in steps on one server: each answer of Telegram, the second sign-in and the sweep.
import { testDb } from '@launchwrighthq/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { accounts, logins, userbotsTables } from '../../../src/schema.mts';
import { aadOf } from '../../../src/services/deps.mts';
import { Exits } from '../../../src/services/exits.mts';
import type { SignInStep } from '../../../src/services/sign-in.mts';
import type { FakeUserbotTelegram } from '../../../src/testing/index.mts';
import { addAccount, box, errorOf, fakeTelegram, jumpingClock, PHONES, requests, rowsById, server } from '../../support/world.mts';

const t = await testDb({ tables: userbotsTables });
let telegram: FakeUserbotTelegram;
beforeEach(() => {
  telegram = fakeTelegram();
});

const openLogins = async (): Promise<number> => (await t.db.select().from(logins)).length;
const idOf = (step: SignInStep): string => (step.next === 'done' ? step.accountId : step.loginId);

describe('UserbotSignIn', () => {
  it('signs an account in by phone and code', async () => {
    const { signIn } = server(t.db, telegram);
    const start = await signIn.start({ label: 'News reader', phone: PHONES.a }, 'operator-1');
    expect(start).toEqual({ next: 'code', loginId: expect.any(String), phoneHint: '+44 \u00b7\u00b7\u00b7 01', expiresAt: new Date('2026-03-10T12:10:00.000Z') });
    const done = await signIn.code(start.loginId, ' 12345 ');
    expect(done).toMatchObject({ next: 'done', accountId: start.loginId });
    expect((await rowsById(t.db))[start.loginId]).toMatchObject({ label: 'News reader', tgUserId: '7000001', username: 'reader_a', state: 'active', country: 'GB', app: expect.stringMatching(/^app[01]$/) });
    expect(await openLogins()).toBe(0);
  });

  it('asks for the password with its hint, and keeps the sign-in open after a wrong one', async () => {
    const { signIn } = server(t.db, telegram);
    const { loginId } = await signIn.start({ label: 'B', phone: PHONES.b });
    expect(await signIn.code(loginId, '12345')).toMatchObject({ next: 'password', hint: 'a horse' });
    expect((await errorOf(signIn.password(loginId, 'wrong'))).code).toBe('userbots.sign_in.password_invalid');
    expect(await signIn.password(loginId, 'correct horse')).toMatchObject({ next: 'done' });
  });

  it('keeps the sign-in open after a wrong code, and ends it when the code expired', async () => {
    const { signIn } = server(t.db, telegram);
    const { loginId } = await signIn.start({ label: 'A', phone: PHONES.a });
    expect((await errorOf(signIn.code(loginId, '99999'))).code).toBe('userbots.sign_in.code_invalid');
    expect(await openLogins()).toBe(1);
    telegram.fail('auth.SignIn', 'PHONE_CODE_EXPIRED');
    expect((await errorOf(signIn.code(loginId, '12345'))).code).toBe('userbots.sign_in.code_expired');
    expect(await openLogins()).toBe(0);
    expect((await errorOf(signIn.code(loginId, '12345'))).code).toBe('userbots.sign_in.unknown');
  });

  it('gives the seconds of a flood wait, and names a number that Telegram does not know', async () => {
    const { signIn } = server(t.db, telegram);
    telegram.fail('auth.SendCode', 'FLOOD_WAIT', { seconds: 3600 });
    expect(await errorOf(signIn.start({ label: 'A', phone: PHONES.a }))).toMatchObject({ code: 'userbots.sign_in.flood_wait', seconds: 3600 });
    const { loginId } = await signIn.start({ label: 'X', phone: '+447700900099' });
    expect((await errorOf(signIn.code(loginId, '12345'))).code).toBe('userbots.sign_in.sign_up_required');
  });

  it('refuses a step after 10 minutes', async () => {
    const clock = jumpingClock();
    const { signIn } = server(t.db, telegram, { clock });
    const { loginId } = await signIn.start({ label: 'A', phone: PHONES.a });
    clock.advance(10 * 60_000);
    expect((await errorOf(signIn.code(loginId, '12345'))).code).toBe('userbots.sign_in.expired');
  });

  it('refuses a sign-in with no Telegram app', async () => {
    const { signIn } = server(t.db, telegram, { config: { apps: {} } });
    expect((await errorOf(signIn.start({ label: 'A', phone: PHONES.a }))).code).toBe('userbots.apps.none');
  });

  it('refreshes the row of the same Telegram account, and keeps its label and its limits', async () => {
    const id = await addAccount(t.db, telegram, 'a', { state: 'signed_out', sessionEnc: null, lookupsPerDay: 7, lastError: 'SESSION_REVOKED', app: 'app1' });
    const { signIn } = server(t.db, telegram);
    const other = await signIn.start({ label: 'Another label', phone: PHONES.a });
    expect(await signIn.code(other.loginId, '12345')).toMatchObject({ next: 'done', accountId: id });
    expect(await rowsById(t.db)).toEqual({ [id]: expect.objectContaining({ label: 'Account a', lookupsPerDay: 7, state: 'active', lastError: null, sessionEnc: expect.any(String) }) });
  });

  it('signs a known account in again under its own app', async () => {
    const id = await addAccount(t.db, telegram, 'a', { state: 'banned', sessionEnc: null, app: 'app1' });
    const { signIn } = server(t.db, telegram);
    const { loginId } = await signIn.start({ accountId: id });
    expect(idOf(await signIn.code(loginId, '12345'))).toBe(id);
    expect((await rowsById(t.db))[id]).toMatchObject({ state: 'active', app: 'app1' });
  });

  it('signs the replaced session out of Telegram, and keeps the new one', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const old = box.open((await rowsById(t.db))[id]?.sessionEnc ?? '', aadOf('accounts', 'session', id));
    const { signIn } = server(t.db, telegram);
    const { loginId } = await signIn.start({ accountId: id });
    expect(await signIn.code(loginId, '12345')).toMatchObject({ next: 'done', accountId: id });
    expect(telegram.signedOut).toEqual([old]);
    expect((await rowsById(t.db))[id]).toMatchObject({ state: 'active', sessionEnc: expect.any(String) });
  });

  it('ends the sign-in and logs the account when the old session stays alive', async () => {
    const id = await addAccount(t.db, telegram, 'a');
    const { signIn, lines } = server(t.db, telegram);
    const { loginId } = await signIn.start({ accountId: id });
    telegram.fail('auth.LogOut', null);
    expect(await signIn.code(loginId, '12345')).toMatchObject({ next: 'done' });
    expect(lines.filter((line) => line.includes('userbots.sign_in.not_signed_out') && line.includes(id))).toHaveLength(1);
  });

  it('keeps the rest of an account that signs in again', async () => {
    const restUntil = new Date('2026-03-10T15:00:00.000Z');
    const id = await addAccount(t.db, telegram, 'a', { restUntil });
    const { signIn } = server(t.db, telegram);
    const { loginId } = await signIn.start({ accountId: id });
    await signIn.code(loginId, '12345');
    expect((await rowsById(t.db))[id]?.restUntil).toEqual(restUntil);
  });

  it('does not report the exit when the password proof fails on this side', async () => {
    const reports: string[] = [];
    const exits = new Exits('required', { assign: async () => ({ exit: { url: () => 'socks5://192.0.2.1:1080' } }), release: async () => true, report: async (_a, scope) => void reports.push(scope) });
    const { signIn, deps } = server(t.db, telegram, { exits });
    const { loginId } = await signIn.start({ label: 'B', phone: PHONES.b });
    await signIn.code(loginId, '12345');
    deps.transport = () => ({
      ...telegram.transport,
      passwordProof: async () => {
        throw new Error('unknown algorithm');
      },
    });
    expect((await errorOf(signIn.password(loginId, 'correct horse'))).code).toBe('userbots.sign_in.telegram_error');
    expect(reports).toEqual([]);
  });

  it('refuses a label that another account has', async () => {
    await addAccount(t.db, telegram, 'a');
    const { signIn } = server(t.db, telegram);
    expect((await errorOf(signIn.start({ label: 'Account a', phone: PHONES.c }))).code).toBe('userbots.label.taken');
    expect(telegram.calls).toEqual([]);
  });

  it('signs a new session out again when its label was taken in between', async () => {
    const { signIn } = server(t.db, telegram);
    const { loginId } = await signIn.start({ label: 'Account a', phone: PHONES.c });
    await addAccount(t.db, telegram, 'a');
    expect((await errorOf(signIn.code(loginId, '12345'))).code).toBe('userbots.label.taken');
    expect(requests(telegram).at(-1)).toBe('auth.LogOut');
    expect(await t.db.select().from(accounts)).toHaveLength(1);
    expect(await openLogins()).toBe(0);
  });

  it('sweeps the expired sign-ins and gives back the exit of one that made no account', async () => {
    const clock = jumpingClock();
    const released: string[] = [];
    const exits = new Exits('optional', { assign: async () => null, release: async (holder) => void released.push(holder) === undefined, report: async () => undefined });
    const { signIn } = server(t.db, telegram, { clock, exits });
    const first = await signIn.start({ label: 'A', phone: PHONES.a });
    clock.advance(6 * 60_000);
    await signIn.start({ label: 'C', phone: PHONES.c });
    clock.advance(5 * 60_000);
    expect(await signIn.sweep()).toBe(1);
    expect(released).toEqual([`userbots:${first.loginId}`]);
    expect(await openLogins()).toBe(1);
  });
});
