import { users } from '@launchwrighthq/auth/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audienceUserFilters } from '../../../src/index.mts';
import { FACTS, type ReachStore, reachStore } from '../../support/reach.mts';

let s: ReachStore;
beforeEach(async () => {
  s = await reachStore();
});
afterEach(async () => {
  await s.db.close();
});

describe('audienceUserFilters', () => {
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
