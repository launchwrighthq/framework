import { buildHonoApp, moduleRoutes } from '@launchwrighthq/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getPendingPixels } from '../../../src/http/pixels.mts';
import { integrations } from '../../../src/schema.mts';
import { APP_HOST, type GrowthApp, growthApp, TENANT } from '../../support/growth.mts';

/** The route as `partnersRoutes` mounts it, on its own table, so the test needs no route of another file. */
const routes = moduleRoutes('partners-pixels', (r) => {
  r.group({ name: 'partners', prefix: '/v1/partners', locales: 'none', auth: 'session' }, (g) => {
    g.get('/pixels', getPendingPixels, { id: 'partners.pixels' });
  });
});

let t: GrowthApp;
beforeEach(async () => {
  t = await growthApp();
});
afterEach(async () => {
  await t.close();
});

describe('GET /v1/partners/pixels', () => {
  it('answers the pixels of the partner of the session user', async () => {
    const partner = await t.partner((await t.signUp('owner')).userId);
    const link = await t.link(partner);
    const [row] = await t.db
      .insert(integrations)
      .values({ tenantId: TENANT, partnerId: partner.id, type: 'meta', name: 'Meta', settings: { pixelId: '123456789012345', events: [{ key: 'pageview', on: true, fbEvent: 'PageView', where: 'app' }] }, createdBy: partner.ownerId })
      .returning({ id: integrations.id });
    const visitor = await t.arrive(`/?ref=${link.token}`);
    await t.join('friend', visitor.cookie);
    const { token } = await t.signUp('friend');
    const res = await buildHonoApp(t.app, [routes]).request(`https://${APP_HOST}/v1/partners/pixels`, { headers: { authorization: `Session ${token}` } });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ pixels: [{ integrationId: row?.id, type: 'meta', ids: { pixelId: '123456789012345' }, pageview: 'PageView', events: [] }] });
  });

  it('refuses a call without a session', async () => {
    const res = await buildHonoApp(t.app, [routes]).request(`https://${APP_HOST}/v1/partners/pixels`);
    expect(res.status).toBe(401);
  });
});
