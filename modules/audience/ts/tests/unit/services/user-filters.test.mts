import { authConsole } from '@launchwrighthq/auth/console';
import { users } from '@launchwrighthq/auth/schema';
import { T1 } from '@launchwrighthq/console/testing';
import { USER_SEARCH } from '@launchwrighthq/db';
import { provider } from '@launchwrighthq/kernel';
import { botUsers, TELEGRAM_USERS, telegramUserSearch } from '@launchwrighthq/telegram';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audienceUserFilters } from '../../../src/index.mts';
import { type AudienceTest, bootAudience, NOW, seedUser } from '../../support/app.mts';
import { FACTS, type ReachStore, reachStore } from '../../support/reach.mts';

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
    // The token alone turns telegram on for audience. Boot adds the handle search as the telegram
    // provider does, which needs bot tokens to boot.
    const telegramOn = provider({
      name: 'telegram-on',
      register(app) {
        app.instance(TELEGRAM_USERS, {} as never);
      },
      boot(app) {
        app.get(USER_SEARCH).addSearch(telegramUserSearch);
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
