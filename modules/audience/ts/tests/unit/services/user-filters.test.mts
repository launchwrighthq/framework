import { authConsole } from '@launchwrighthq/auth/console';
import { users } from '@launchwrighthq/auth/schema';
import { T1 } from '@launchwrighthq/console/testing';
import { provider } from '@launchwrighthq/kernel';
import { botUsers, TELEGRAM_USERS } from '@launchwrighthq/telegram';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audienceUserFilters } from '../../../src/index.mts';
import { type AudienceTest, bootAudience, NOW, seedUser } from '../../support/app.mts';
import { FACTS, type ReachStore, reachStore, TENANT } from '../../support/reach.mts';

describe('audienceUserFilters', () => {
  let s: ReachStore;
  beforeEach(async () => {
    s = await reachStore();
  });
  afterEach(async () => {
    await s.db.close();
  });

  it('keeps the users that a reach row or a Telegram state counts', async () => {
    const [reach, telegram] = audienceUserFilters(() => ({ notify: FACTS, telegram: true }));
    const ids = async (filter: typeof reach, value: string) =>
      (await s.db.select({ id: users.id }).from(users).where(filter?.where(value, { tenantId: '' }))).map((r) => r.id).sort();
    expect(await ids(reach, 'webpush')).toEqual([s.u1]);
    expect(await ids(reach, 'email')).toEqual([s.u1, s.u4].sort());
    expect(await ids(reach, 'all-off')).toEqual([s.u3]);
    expect(await ids(telegram, 'none')).toEqual([s.u2, s.u4].sort());
  });

  it('finds the users whose Telegram handle holds the search term', async () => {
    await s.db.update(botUsers).set({ username: 'Ann_Lee' }).where(eq(botUsers.userId, s.u1));
    await s.db.update(botUsers).set({ username: 'bob' }).where(eq(botUsers.userId, s.u2));
    const search = async (on: boolean, term: string, tenantId = TENANT) => {
      const telegram = audienceUserFilters(() => ({ notify: FACTS, telegram: on }))[1];
      return (await s.db.select({ id: users.id }).from(users).where(telegram?.search?.(term, { tenantId }))).map((r) => r.id);
    };
    expect(await search(true, 'ann')).toEqual([s.u1]);
    expect(await search(true, 'N_L')).toEqual([s.u1]);
    expect(await search(true, '%')).toEqual([]);
    expect(await search(false, 'ann')).toEqual([]);
    expect(await search(true, 'ann', '0190f0f0-0000-7000-8000-0000000000aa')).toEqual([]);
  });

  it('offers only the values of the modules that are on', () => {
    const [reach, telegram] = audienceUserFilters(() => ({ notify: null, telegram: true }));
    expect(reach?.values).toEqual(['telegram']);
    expect(telegram?.values).toEqual(['started', 'allowed', 'none']);
  });
});

describe('GET /v1/console/users with the telegram filter registered', () => {
  const READER = 'u-reader';
  let t: AudienceTest;
  beforeEach(async () => {
    // The token alone turns telegram on for audience: the users list reads no Telegram service.
    const telegramOn = provider({
      name: 'telegram-on',
      register(app) {
        app.instance(TELEGRAM_USERS, {} as never);
      },
    });
    t = await bootAudience({ providers: [telegramOn], tables: [botUsers], extensions: [authConsole] });
    await t.grant(READER, ['users.read']);
  });
  afterEach(async () => {
    await t.close();
  });

  it('matches a Telegram handle with or without the at sign', async () => {
    const ann = await seedUser(t.db, { tenantId: T1, createdAt: new Date(NOW) });
    await seedUser(t.db, { tenantId: T1, createdAt: new Date(NOW), email: 'bob@example.com' });
    await t.db.insert(botUsers).values({ tenantId: T1, botId: 1, tgUserId: 501, chatId: 501, userId: ann, username: 'ann' });
    const ids = async (q: string) => {
      const res = await t.call(READER, `/v1/console/users?q=${encodeURIComponent(q)}`);
      expect(res.status).toBe(200);
      return ((await res.json()) as { rows: Array<{ id: string }> }).rows.map((r) => r.id);
    };
    expect(await ids('@ann')).toEqual([ann]);
    expect(await ids('ann')).toEqual([ann]);
    expect(await ids('@carol')).toEqual([]);
  });
});
