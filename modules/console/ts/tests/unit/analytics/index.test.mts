// The console endpoints of the analytics module, which the console still gives.
import { ANALYTICS, analyticsProvider, analyticsTables } from '@launchwrighthq/analytics';
import { cacheProvider } from '@launchwrighthq/cache';
import { CLOCK, provider } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { analyticsConsole, type PresenceView } from '../../../src/analytics/index.mts';
import { bootConsole, OWNER, type TestConsole, VIEWER } from '../../support/console.mts';

let t: TestConsole;
afterEach(async () => {
  await t.close();
});

describe('analytics extension', () => {
  it('gives the online users of the tenant', async () => {
    t = await bootConsole({
      providers: [cacheProvider, analyticsProvider],
      tables: [...analyticsTables],
      config: { cache: { default: 'memory' } },
      extensions: [analyticsConsole],
    });
    const analytics = t.app.get(ANALYTICS);
    await analytics.presence.beat(VIEWER, { page: '/x' });
    const online = (await (await t.call(OWNER.userId, '/v1/console/online')).json()) as PresenceView;
    expect(online.count).toBe(1);
    expect(online.rows[0]).toMatchObject({ actorId: VIEWER.userId, meta: { page: '/x' } });
    expect((await t.call(VIEWER.userId, '/v1/console/online')).status).toBe(403);
  });

  it('gives the users of the last 30 and 5 minutes and of each minute', async () => {
    const clock = fakeClock('2026-12-18T09:35:10Z');
    const pinned = provider({ name: 'test-clock', requires: [], register: (app) => app.instance(CLOCK, clock) });
    t = await bootConsole({
      providers: [cacheProvider, analyticsProvider, pinned],
      tables: [...analyticsTables],
      config: { cache: { default: 'memory' } },
      extensions: [analyticsConsole],
    });
    const presence = t.app.get(ANALYTICS).presence;
    const user = (userId: string) => ({ ...OWNER, userId });
    await presence.beat(user('early'), { country: 'DE' });
    clock.set('2026-12-18T09:57:20Z');
    await presence.beat(user('recent'), { country: 'BR' });
    clock.set('2026-12-18T10:00:05Z');
    await presence.beat(user('now'), { country: 'US' });
    clock.set('2026-12-18T10:00:30Z');
    const online = (await (await t.call(OWNER.userId, '/v1/console/online')).json()) as PresenceView;
    expect(online).toMatchObject({ count: 1, last30: 3, last5: 2 });
    expect(online.minutes).toHaveLength(30);
    expect(online.minutes[0]).toEqual({ at: '2026-12-18T09:31:00.000Z', users: 0 });
    expect(online.minutes[4]).toEqual({ at: '2026-12-18T09:35:00.000Z', users: 1 });
    expect(online.minutes[26]).toEqual({ at: '2026-12-18T09:57:00.000Z', users: 1 });
    expect(online.minutes[29]).toEqual({ at: '2026-12-18T10:00:00.000Z', users: 1 });
    expect(online.minutes.reduce((n, m) => n + m.users, 0)).toBe(3);
  });
});
