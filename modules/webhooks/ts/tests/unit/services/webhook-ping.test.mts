import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jobs } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { DELIVER_JOB, deliveries, signerHeader, type WebhookSigner } from '../../../src/index.mts';
import { deliveryRow, recordingWorld, SYSTEM_A, TENANT_A, type World } from '../../support/world.mts';

interface PingFixture {
  signer: WebhookSigner;
  secretPattern: string;
  receiverStatus: number;
  answer: { ok: boolean; status: number };
  delivery: { body: Record<string, string>; headers: string[] };
}

const PING = JSON.parse(readFileSync(join(import.meta.dirname, '../../../../fixtures/test-send/ping-204.json'), 'utf8')) as PingFixture;

const worlds: World[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.app.shutdown();
});

async function start(answer: Parameters<typeof recordingWorld>[0], webhooks: Record<string, unknown> = {}) {
  const w = await recordingWorld(answer, webhooks);
  worlds.push(w);
  return w;
}

async function deliverJobs(w: World) {
  return w.db.select().from(jobs).where(eq(jobs.kind, DELIVER_JOB));
}

const ping = { name: 'ping', payload: {}, tenantId: TENANT_A };

describe('WebhookService.test', () => {
  it('answers the recorded shape of a test send and signs one attempt', async () => {
    const w = await start(() => new Response(null, { status: PING.receiverStatus }), { signer: PING.signer, secretPrefix: 'whsec_' });
    const { endpoint, secret } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['order.paid'] });
    expect(secret).toMatch(new RegExp(PING.secretPattern));

    const result = await w.webhooks.test(endpoint.id, ping);

    expect({ ok: result.ok, status: result.status }).toEqual(PING.answer);
    expect(w.fetch.calls).toHaveLength(1);
    const sent = w.fetch.calls[0]!;
    expect(JSON.parse(sent.body)).toEqual({ ...PING.delivery.body, delivery: result.deliveryId });
    expect([...sent.headers.keys()].sort()).toEqual(PING.delivery.headers);
    const t = Math.floor(w.io.time / 1000);
    expect(sent.headers.get(PING.signer.header)).toBe(signerHeader(PING.signer, secret, t, result.deliveryId, sent.body));
    expect(await w.db.select().from(deliveries)).toEqual([]);
    expect(await deliverJobs(w)).toEqual([]);
  });

  it('sends to an endpoint that is off and changes no mark of the endpoint', async () => {
    const w = await start(() => new Response(null, { status: 410 }), { disableOn: [410], autoDisable: true, failingAfter: 1 });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });

    expect(await w.webhooks.test(endpoint.id, ping)).toMatchObject({ status: 410, ok: false });
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: true, failing: false, consecutiveFailures: 0, disabledAt: null });

    await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false });
    expect(await w.webhooks.test(endpoint.id, ping)).toMatchObject({ status: 410, ok: false });
    expect(w.fetch.calls).toHaveLength(2);
  });

  it('keeps a recorded attempt as a finished delivery row with no job', async () => {
    let status = 204;
    const w = await start(() => new Response(null, { status }));
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });

    const delivered = await w.webhooks.test(endpoint.id, ping, { record: true });
    status = 500;
    const failed = await w.webhooks.test(endpoint.id, ping, { record: true });

    const at = new Date(w.io.time);
    expect(await deliveryRow(w, delivered.deliveryId)).toMatchObject({
      endpointId: endpoint.id,
      event: 'ping',
      body: w.fetch.calls[0]!.body,
      attempt: 1,
      status: 'delivered',
      responseCode: 204,
      nextAttemptAt: null,
      lastAttemptAt: at,
      deliveredAt: at,
    });
    expect(await deliveryRow(w, failed.deliveryId)).toMatchObject({ attempt: 1, status: 'failed', responseCode: 500, error: 'HTTP 500 from hooks.example', nextAttemptAt: null, deliveredAt: null });
    expect(await deliverJobs(w)).toEqual([]);
  });

  it('gives a null status when no answer comes', async () => {
    const w = await start(() => {
      throw new TypeError('fetch failed');
    });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    expect(await w.webhooks.test(endpoint.id, ping)).toMatchObject({ status: null, ok: false });
  });

  it('refuses an unknown endpoint and a recorded event id that the endpoint has', async () => {
    const w = await start(() => new Response(null, { status: 204 }));
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    await expect(w.webhooks.test('0190f0f0-0000-7000-8000-0000000000ff', ping)).rejects.toThrow(expect.objectContaining({ code: 'webhooks.endpoint.not-found' }));
    await w.webhooks.test(endpoint.id, { ...ping, id: 'evt_ping' }, { record: true });
    await expect(w.webhooks.test(endpoint.id, { ...ping, id: 'evt_ping' }, { record: true })).rejects.toThrow(expect.objectContaining({ code: 'webhooks.event.duplicate' }));
    expect(w.fetch.calls).toHaveLength(1);
  });
});
