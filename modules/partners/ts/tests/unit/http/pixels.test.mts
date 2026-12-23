import { buildHonoApp } from '@launchwrighthq/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { partnersRoutes } from '../../../src/routes.mts';
import { browserIds, integrations } from '../../../src/schema.mts';
import { APP_HOST, type GrowthApp, growthApp, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
beforeEach(async () => {
  t = await growthApp();
});
afterEach(async () => {
  await t.close();
});

const request = (path: string, init?: RequestInit) => buildHonoApp(t.app, [partnersRoutes]).request(`https://${APP_HOST}${path}`, init);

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
    const res = await request('/v1/partners/pixels', { headers: { authorization: `Session ${token}` } });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ pixels: [{ integrationId: row?.id, type: 'meta', ids: { pixelId: '123456789012345' }, pageview: 'PageView', events: [] }] });
  });

  it('refuses a call without a session', async () => {
    expect((await request('/v1/partners/pixels')).status).toBe(401);
  });
});

describe('POST /v1/partners/pixels/ids', () => {
  const post = (body: unknown, cookies: string[] = []) =>
    request('/v1/partners/pixels/ids', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': 'csrf-test-token', cookie: ['__Host-lw_csrf=csrf-test-token', ...cookies].join('; ') }, body: JSON.stringify(body) });

  it('stores the ids of a visitor and gives a new visitor its cookie', async () => {
    const res = await post({ fbp: 'fb.1.1.1', ga_client_id: '12.34' });
    expect([res.status, await res.json()]).toEqual([200, { stored: true }]);
    expect(res.headers.get('set-cookie')).toContain('__Host-lw_visitor=');
    expect(await t.db.select({ userId: browserIds.userId, ids: browserIds.ids }).from(browserIds)).toEqual([{ userId: null, ids: { fbp: 'fb.1.1.1', ga_client_id: '12.34' } }]);
  });

  it('gives the ids to the user of the visitor', async () => {
    const visitor = await t.arrive('/');
    const userId = await t.join('friend', visitor.cookie);
    await post({ ttp: 'tt-1' }, [`__Host-lw_visitor=${visitor.cookie}`]);
    expect(await t.db.select({ visitorId: browserIds.visitorId, userId: browserIds.userId }).from(browserIds)).toEqual([{ visitorId: visitor.id, userId }]);
  });

  it.each([[{ email: 'a@example.com' }], [{ fbp: 'has a space' }], [{ fbp: 'x'.repeat(257) }]])('refuses %j and stores nothing', async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(await t.db.select().from(browserIds)).toEqual([]);
  });
});
