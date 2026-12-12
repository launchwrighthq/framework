import { afterEach, describe, expect, it } from 'vitest';
import { recordingWorld, SYSTEM_A, TENANT_A, type World } from '../../support/world.mts';

const worlds: World[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.app.shutdown();
});

/** A signer whose envelope has no data field: the body is `{ ...payload, event, delivery }`. */
const ROOT = { envelope: { id: null, type: 'event', delivery: 'delivery', createdAt: null, data: null } };

async function start(signer: Record<string, unknown> = ROOT) {
  const w = await recordingWorld(() => new Response(null, { status: 200 }), { signer });
  worlds.push(w);
  await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
  return w;
}

describe('WebhookOutbox.renderBody with a null envelope.data', () => {
  it('puts the payload fields at the root before the envelope fields', async () => {
    const w = await start();
    const [id] = await w.webhooks.publish('email.delivered', { at: '2026-10-01T10:00:00.000Z', email: { id: 'em_1' } }, TENANT_A);
    await w.runJobs();
    expect(w.fetch.calls[0]?.body).toBe(`{"at":"2026-10-01T10:00:00.000Z","email":{"id":"em_1"},"event":"email.delivered","delivery":"${id}"}`);
  });

  it('lets the envelope fields win over a payload field of the same name', async () => {
    const w = await start();
    const [id] = await w.webhooks.publish('ping', { event: 'stale', at: '2026-10-01T10:00:00.000Z' }, TENANT_A);
    await w.runJobs();
    expect(JSON.parse(w.fetch.calls[0]!.body)).toEqual({ event: 'ping', at: '2026-10-01T10:00:00.000Z', delivery: id });
  });

  it('sends only the envelope fields for an empty payload', async () => {
    const w = await start();
    const [id] = await w.webhooks.publish('ping', null, TENANT_A);
    await w.runJobs();
    expect(w.fetch.calls[0]?.body).toBe(`{"event":"ping","delivery":"${id}"}`);
  });

  it('refuses a payload that is not a plain object at publish', async () => {
    const w = await start();
    for (const payload of [['a'], 'text', 7, new Date(0)]) {
      await expect(w.webhooks.publish('order.paid', payload, TENANT_A)).rejects.toThrow(expect.objectContaining({ code: 'webhooks.event.payload' }));
    }
  });

  it('keeps the data field of the default envelope', async () => {
    const w = await start({});
    await w.webhooks.publish('order.paid', { n: 1 }, TENANT_A);
    await w.runJobs();
    const body = JSON.parse(w.fetch.calls[0]!.body) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['id', 'type', 'created_at', 'data']);
    expect(body).toMatchObject({ type: 'order.paid', data: { n: 1 } });
  });
});
