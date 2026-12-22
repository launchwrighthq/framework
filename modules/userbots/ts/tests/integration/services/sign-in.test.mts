// The sign-in steps on two servers over one Postgres, and what each place holds after them.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accounts, logins, peers, userbotsTables } from '../../../src/schema.mts';
import type { FakeUserbotTelegram } from '../../../src/testing/index.mts';
import { errorOf, fakeTelegram, PHONES, server } from '../../support/world.mts';

const worker = await committedDb({ tables: userbotsTables });
let second: Db;
let telegram: FakeUserbotTelegram;
beforeAll(async () => {
  second = await createDb({ driver: 'pg', url: worker.url });
});
afterAll(async () => {
  await second.close();
});
beforeEach(() => {
  telegram = fakeTelegram();
});

const stored = async (): Promise<string> => JSON.stringify([await worker.db.select().from(accounts), await worker.db.select().from(logins), await worker.db.select().from(peers)]);

describe('UserbotSignIn on two servers', () => {
  it('runs the three steps on alternating servers, and holds no secret in a row, a log line or an event', async () => {
    const [one, two] = [server(worker.db, telegram), server(second, telegram)];
    const { loginId } = await one.signIn.start({ label: 'B', phone: PHONES.b });
    const seen = [await stored()];
    expect(await two.signIn.code(loginId, '12345')).toMatchObject({ next: 'password' });
    seen.push(await stored());
    expect(await one.signIn.password(loginId, 'correct horse')).toMatchObject({ next: 'done', accountId: loginId });
    expect(await two.pool.lookup('acme_news')).toMatchObject({ exists: true });
    seen.push(await stored(), ...one.lines, ...two.lines, JSON.stringify([one.events, two.events]));
    expect(seen[2]).toContain(loginId);
    for (const secret of ['fake:', 'fake-new:', '12345"', 'hash-', 'correct horse', PHONES.b.slice(1)]) {
      expect(seen.filter((text) => text.includes(secret)), secret).toEqual([]);
    }
  });

  it('lets one of two equal steps run', async () => {
    const [one, two] = [server(worker.db, telegram), server(second, telegram)];
    const { loginId } = await one.signIn.start({ label: 'A', phone: PHONES.a });
    const steps = await Promise.allSettled([one.signIn.code(loginId, '12345'), two.signIn.code(loginId, '12345')]);
    expect(steps.map((s) => s.status).sort()).toEqual(['fulfilled', 'rejected']);
    const lost = steps.find((s) => s.status === 'rejected');
    expect((lost?.reason as { code: string }).code).toMatch(/^userbots\.sign_in\.(busy|unknown)$/);
    expect(telegram.calls.filter((c) => c.method === 'auth.SignIn')).toHaveLength(1);
  });

  it('gives one row when two sign-ins of one account end at once', async () => {
    const [one, two] = [server(worker.db, telegram), server(second, telegram)];
    const first = await one.signIn.start({ label: 'First', phone: PHONES.a });
    const other = await two.signIn.start({ label: 'Second', phone: PHONES.a });
    const done = await Promise.all([one.signIn.code(first.loginId, '12345'), two.signIn.code(other.loginId, '12345')]);
    const ids = done.map((s) => (s.next === 'done' ? s.accountId : ''));
    expect(ids[0]).toBe(ids[1]);
    expect(await worker.db.select().from(accounts)).toHaveLength(1);
    expect(telegram.signedOut).toHaveLength(1);
  });

  it('sweeps an expired sign-in once', async () => {
    const one = server(worker.db, telegram);
    const { loginId } = await one.signIn.start({ label: 'A', phone: PHONES.a });
    await worker.db.update(logins).set({ expiresAt: new Date('2026-03-10T11:00:00.000Z') });
    const swept = await Promise.all([one.signIn.sweep(), server(second, telegram).signIn.sweep()]);
    expect(swept.sort()).toEqual([0, 1]);
    expect((await errorOf(one.signIn.code(loginId, '12345'))).code).toBe('userbots.sign_in.unknown');
  });
});
