import { AUTH_FOLD_HOOKS } from '@launchwrighthq/auth';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { RATELIMIT } from '@launchwrighthq/ratelimit';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { shownEvent, signedIn, type TestApp, testApp } from '../support/app.mts';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('modalsProvider', () => {
  it('adds the modals fold hook after the rbac hook', async () => {
    t = await testApp();
    expect(
      t.app
        .get(AUTH_FOLD_HOOKS)
        .list()
        .map((h) => h.module),
    ).toEqual(['rbac', 'modals']);
  });

  it('keeps the prune schedule of one app when another app stops', async () => {
    t = await testApp({ providers: [queueProvider] });
    const other = await testApp({ providers: [queueProvider] });
    await other.close();
    expect(registeredSchedules().map((s) => s.name)).toContain('modals.prune');
  });

  it('registers the leaf modals.read', async () => {
    t = await testApp();
    expect(t.app.get(PERMISSIONS).has('modals.read')).toBe(true);
  });

  it('defines the record policy from the configured rate', async () => {
    t = await testApp({ modals: { events: { rate: '5/10s' } } });
    const policy = t.app.get(RATELIMIT).policy('modals.events');
    expect([policy.limit, policy.windowMs, policy.hash]).toEqual([5, 10_000, true]);
  });

  it('keeps a record policy that the project configured', async () => {
    t = await testApp({ ratelimit: { policies: { 'modals.events': { limit: 1, window: '1m', by: ['subject'] } } } });
    const ada = await signedIn(t);
    const statuses = [(await t.post(shownEvent(), ada)).status, (await t.post(shownEvent(), ada)).status];
    expect(statuses).toEqual([200, 429]);
  });
});
