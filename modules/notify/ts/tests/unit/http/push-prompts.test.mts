// The push prompt routes of notify: the outcome of the web push prompt per device.
import { DB } from '@launchwrighthq/db';
import { provider } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { NOTIFY_ACCOUNTS, pushPrompts } from '../../../src/index.mts';
import { type RoutesApp, routesApp, TENANT } from '../../support/routes-app.mts';

const VISITOR = '00000000-0000-4000-8000-0000000000e1';
const DEVICE = '00000000-0000-4000-8000-0000000000d1';
const OTHER = '00000000-0000-4000-8000-0000000000d2';

const accounts = provider({
  name: 'accounts',
  register(app) {
    app.instance(NOTIFY_ACCOUNTS, {
      timezoneOf: async () => 'UTC',
      timezonesOf: async (_tenantId, userIds) => new Map(userIds.map((id) => [id, 'UTC'])),
      devices: async () => [],
      visitorOf: async (ctx) => (ctx.req.headers.get('x-test-visitor') === '1' ? VISITOR : undefined),
    });
  },
});

let t: RoutesApp | undefined;
afterEach(async () => {
  await t?.app.shutdown();
  t = undefined;
});

const post = (outcome: string, headers: Record<string, string>, user?: string) => ({ method: 'POST', body: JSON.stringify({ outcome }), headers, ...(user !== undefined ? { user } : {}) });

describe('POST /v1/notifications/push-prompt', () => {
  it('keeps one row per device with the latest answer and the time of its prompt', async () => {
    const clock = fakeClock('2026-12-12T10:00:00Z');
    t = await routesApp({ providers: [accounts], clock });
    expect((await t.request('/v1/notifications/push-prompt', post('asked', { 'x-test-device': DEVICE }, 'u1'))).status).toBe(204);
    await clock.advance(5_000);
    expect((await t.request('/v1/notifications/push-prompt', post('granted', { 'x-test-device': DEVICE }, 'u1'))).status).toBe(204);
    const rows = await t.app.get(DB).select().from(pushPrompts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenantId: TENANT,
      deviceId: DEVICE,
      userId: 'u1',
      outcome: 'granted',
      askedAt: new Date('2026-12-12T10:00:00Z'),
      answeredAt: new Date('2026-12-12T10:00:05Z'),
    });
  });

  it('takes the device from the x-lw-device-id header and refuses a report with no device', async () => {
    t = await routesApp({ providers: [accounts] });
    expect((await t.request('/v1/notifications/push-prompt', post('denied', { 'x-lw-device-id': OTHER }, 'u1'))).status).toBe(204);
    const none = await t.request('/v1/notifications/push-prompt', post('denied', {}, 'u1'));
    expect(none.status).toBe(400);
    expect(await none.json()).toMatchObject({ error: { code: 'notify.prompt.device' } });
    expect((await t.app.get(DB).select().from(pushPrompts)).map((r) => [r.deviceId, r.outcome])).toEqual([[OTHER, 'denied']]);
  });

  it('records the prompt of a visitor and refuses a request with no visitor', async () => {
    t = await routesApp({ providers: [accounts] });
    expect((await t.request('/v1/notifications/push-prompt/visitor', post('asked', { 'x-lw-device-id': DEVICE }))).status).toBe(401);
    expect((await t.request('/v1/notifications/push-prompt/visitor', post('asked', { 'x-lw-device-id': DEVICE, 'x-test-visitor': '1' }))).status).toBe(204);
    const [row] = await t.app.get(DB).select().from(pushPrompts);
    expect(row).toMatchObject({ userId: null, visitorId: VISITOR, outcome: 'asked', answeredAt: null });
  });
});
