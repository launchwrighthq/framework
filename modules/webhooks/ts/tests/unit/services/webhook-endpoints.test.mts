import { afterEach, describe, expect, it } from 'vitest';
import { recordingWorld, SYSTEM_A, TENANT_A, type World } from '../../support/world.mts';

const worlds: World[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.app.shutdown();
});

async function start() {
  const w = await recordingWorld(() => new Response(null, { status: 200 }));
  worlds.push(w);
  return w;
}

describe('WebhookEndpoints.updateEndpoint with disabledReason', () => {
  it('marks the endpoint off with the reason and the time', async () => {
    const w = await start();
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const off = await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false, disabledReason: 'account' });
    expect(off).toMatchObject({ active: false, disabledReason: 'account' });
    expect(off.disabledAt?.getTime()).toBe(w.io.time);
    expect(await w.webhooks.publish('order.paid', {}, TENANT_A)).toEqual([]);
    expect(await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: true })).toMatchObject({ active: true, disabledAt: null, disabledReason: null });
  });

  it('leaves the mark empty for active false without a reason', async () => {
    const w = await start();
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    expect(await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false })).toMatchObject({ active: false, disabledAt: null, disabledReason: null });
  });

  it('refuses a reason without active false or longer than 64 characters', async () => {
    const w = await start();
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const invalid = expect.objectContaining({ code: 'webhooks.endpoint.invalid' });
    await expect(w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { disabledReason: 'account' })).rejects.toThrow(invalid);
    await expect(w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: true, disabledReason: 'account' })).rejects.toThrow(invalid);
    await expect(w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false, disabledReason: 'x'.repeat(65) })).rejects.toThrow(invalid);
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: true, disabledReason: null });
  });
});
