// The console endpoints of the analytics module, which the console still gives.
import { ANALYTICS, analyticsProvider, analyticsTables } from '@launchwrighthq/analytics';
import { cacheProvider } from '@launchwrighthq/cache';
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
});
