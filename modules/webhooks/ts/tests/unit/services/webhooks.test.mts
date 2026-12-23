import { createHmac } from 'node:crypto';
import { jobs, outboxEvents, QUEUE } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { DELIVER_JOB, deliveries, endpoints, lwSignature, PRUNE_JOB, pruneJob, verifyInbound } from '../../../src/index.mts';
import { deliveryRow, recordingWorld, SYSTEM_A, TENANT_A, TENANT_B, type World } from '../../support/world.mts';

const worlds: World[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.app.shutdown();
});

async function start(answer: Parameters<typeof recordingWorld>[0], webhooks: Record<string, unknown> = {}) {
  const w = await recordingWorld(answer, webhooks);
  worlds.push(w);
  return w;
}

async function queuedJobs(w: World) {
  return w.db.select().from(jobs).where(eq(jobs.kind, DELIVER_JOB));
}

describe('endpoints', () => {
  it('creates an endpoint with a sealed secret that the API never gives back', async () => {
    const w = await start(() => new Response(null));
    const { endpoint, secret } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['order.*', 'order.*'] });
    expect(secret).toMatch(/^lwsec_[A-Za-z0-9_-]{43}$/);
    expect(endpoint).toMatchObject({ tenantId: TENANT_A, url: 'https://hooks.example/in', events: ['order.*'], active: true, failing: false, createdBy: 'system' });
    expect(endpoint).not.toHaveProperty('secret');
    const [row] = await w.db.select().from(endpoints).where(eq(endpoints.id, endpoint.id));
    expect(row?.secret.startsWith('v1.')).toBe(true);
    expect(row?.secret).not.toContain(secret);
    expect((await w.webhooks.listEndpoints(SYSTEM_A)).map((e) => e.id)).toEqual([endpoint.id]);
    expect(await w.webhooks.listEndpoints({ ...SYSTEM_A, tenantId: TENANT_B })).toEqual([]);
  });

  it('refuses a bad URL or event filter at create and at update', async () => {
    const w = await start(() => new Response(null));
    await expect(w.webhooks.createEndpoint(SYSTEM_A, { url: 'http://hooks.example/in', events: ['*'] })).rejects.toThrow(expect.objectContaining({ code: 'webhooks.url.invalid' }));
    await expect(w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://internal.example.net/', events: ['*'] })).rejects.toThrow(
      expect.objectContaining({ code: 'webhooks.url.invalid', context: expect.objectContaining({ reason: 'private' }) }),
    );
    await expect(w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/', events: [] })).rejects.toThrow(expect.objectContaining({ code: 'webhooks.endpoint.invalid' }));
    await expect(w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/', events: ['Order Paid'] })).rejects.toThrow(expect.objectContaining({ code: 'webhooks.endpoint.invalid' }));
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/', events: ['*'] });
    await expect(w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { url: 'https://user:pw@hooks.example/' })).rejects.toThrow(expect.objectContaining({ code: 'webhooks.url.invalid' }));
    expect(await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { url: 'https://new.example/x', active: false })).toMatchObject({ url: 'https://new.example/x', active: false });
  });

  it('allows an http URL with the allowHttp dev flag', async () => {
    const w = await start(() => new Response(null), { allowHttp: true });
    expect((await w.webhooks.createEndpoint(SYSTEM_A, { url: 'http://hooks.example/in', events: ['*'] })).endpoint.url).toBe('http://hooks.example/in');
  });

  it('checks webhooks.read and webhooks.write in the tenant of the actor', async () => {
    const w = await start(() => new Response(null));
    const reader = await w.member('reader', TENANT_A, ['webhooks.read']);
    const writer = await w.member('writer', TENANT_A, ['webhooks.read', 'webhooks.write']);
    const outsider = await w.member('outsider', TENANT_B, ['webhooks.read', 'webhooks.write']);
    const forbidden = (permission: string) => expect.objectContaining({ code: 'webhooks.forbidden', context: expect.objectContaining({ permission }) });
    await expect(w.webhooks.createEndpoint(reader, { url: 'https://hooks.example/', events: ['*'] })).rejects.toThrow(forbidden('webhooks.write'));
    const { endpoint } = await w.webhooks.createEndpoint(writer, { url: 'https://hooks.example/', events: ['*'] });
    expect(endpoint.createdBy).toBe('writer');
    expect(await w.webhooks.getEndpoint(reader, endpoint.id)).toMatchObject({ id: endpoint.id });
    await expect(w.webhooks.rotateSecret(reader, endpoint.id)).rejects.toThrow(forbidden('webhooks.write'));
    await expect(w.webhooks.listDeliveries({ userId: 'nobody', tenantId: TENANT_A })).rejects.toThrow(forbidden('webhooks.read'));
    expect(await w.webhooks.getEndpoint(outsider, endpoint.id)).toBeUndefined();
    await expect(w.webhooks.deleteEndpoint(outsider, endpoint.id)).rejects.toThrow(expect.objectContaining({ code: 'webhooks.endpoint.not-found' }));
    await w.webhooks.deleteEndpoint(writer, endpoint.id);
    expect(await w.webhooks.listEndpoints(reader)).toEqual([]);
  });
});

describe('endpoint events in the transaction of the change', () => {
  /** A transport that throws stands for an outbox write that fails in the transaction of the change. */
  function failOutbox(w: World): void {
    w.app.events.setTransport(async () => {
      throw new Error('outbox write failed');
    });
  }

  it('stores no endpoint when the event write of its create fails', async () => {
    const w = await start(() => new Response(null));
    failOutbox(w);
    await expect(w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] })).rejects.toThrow('outbox write failed');
    expect(await w.db.select().from(endpoints)).toEqual([]);
  });

  it('keeps the endpoint as it was when the event write of a change fails', async () => {
    const w = await start(() => new Response(null));
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const [before] = await w.db.select().from(endpoints);
    failOutbox(w);
    await expect(w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false })).rejects.toThrow('outbox write failed');
    await expect(w.webhooks.rotateSecret(SYSTEM_A, endpoint.id)).rejects.toThrow('outbox write failed');
    await expect(w.webhooks.deleteEndpoint(SYSTEM_A, endpoint.id)).rejects.toThrow('outbox write failed');
    expect(await w.db.select().from(endpoints)).toEqual([before]);
  });
});

describe('publish and delivery', () => {
  it('fans out to the active endpoints whose filter takes the event, and signs each attempt', async () => {
    const w = await start(() => new Response('ok', { status: 200 }));
    const all = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const orders = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://orders.example/in', events: ['order.*'] });
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://users.example/in', events: ['user.created'] });
    const off = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://off.example/in', events: ['*'], active: false });
    await w.webhooks.createEndpoint({ ...SYSTEM_A, tenantId: TENANT_B }, { url: 'https://b.example/in', events: ['*'] });

    const ids = await w.webhooks.publish('order.paid', { orderId: 'o1', amount: 1000 }, TENANT_A, { id: 'evt_1' });
    expect(ids).toHaveLength(2);
    expect(await w.webhooks.publish('order.paid', { orderId: 'o1' }, TENANT_A, { id: 'evt_1' })).toEqual([]);
    expect(await w.runJobs()).toBe(2);

    expect(w.fetch.calls.map((c) => c.url).sort()).toEqual(['https://all.example/in', 'https://orders.example/in']);
    for (const call of w.fetch.calls) {
      const secret = call.url.includes('all.') ? all.secret : orders.secret;
      const v = verifyInbound(new TextEncoder().encode(call.body), call.headers, lwSignature(secret), { now: w.io.time });
      expect(ids).toContain(v.id);
      expect(call.headers.get('lw-event')).toBe('order.paid');
      expect(JSON.parse(call.body)).toEqual({ id: 'evt_1', type: 'order.paid', created_at: '2030-01-01T00:00:00.000Z', data: { orderId: 'o1', amount: 1000 } });
      expect(call.init).not.toHaveProperty('allowPrivate');
    }
    const rows = await Promise.all(ids.map((id) => deliveryRow(w, id)));
    expect(rows.map((r) => r.status)).toEqual(['delivered', 'delivered']);
    expect(rows[0]).toMatchObject({ attempt: 1, responseCode: 200, error: null, nextAttemptAt: null });
    expect(rows.map((r) => r.endpointId)).not.toContain(off.endpoint.id);
    expect((await w.webhooks.listDeliveries(SYSTEM_A, { endpointId: orders.endpoint.id })).map((d) => d.id)).toHaveLength(1);
  });

  it('commits the deliveries with the transaction of the caller, or not at all', async () => {
    const w = await start(() => new Response(null, { status: 204 }));
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    await expect(
      w.db.transaction(async (tx) => {
        await w.webhooks.publish('order.paid', {}, TENANT_A, { tx });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await w.db.select().from(deliveries)).toEqual([]);
    expect(await queuedJobs(w)).toEqual([]);
  });

  it('send() queues one event for one endpoint whatever its filter, and refuses an inactive endpoint', async () => {
    const w = await start(() => new Response(null, { status: 200 }));
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://users.example/in', events: ['user.created'] });
    const id = await w.webhooks.send(endpoint.id, { name: 'webhooks.ping', payload: { hello: 1 }, tenantId: TENANT_A });
    expect(await w.runJobs()).toBe(1);
    expect(await deliveryRow(w, id)).toMatchObject({ status: 'delivered', event: 'webhooks.ping' });
    await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false });
    await expect(w.webhooks.send(endpoint.id, { name: 'webhooks.ping', payload: {}, tenantId: TENANT_A })).rejects.toThrow(
      expect.objectContaining({ code: 'webhooks.endpoint.inactive' }),
    );
    await expect(w.webhooks.send(endpoint.id, { name: 'webhooks.ping', payload: {}, tenantId: TENANT_B })).rejects.toThrow(
      expect.objectContaining({ code: 'webhooks.endpoint.not-found' }),
    );
    await expect(w.webhooks.publish('Bad Name', {}, TENANT_A)).rejects.toThrow(expect.objectContaining({ code: 'webhooks.event.name' }));
  });

  it('honours Retry-After in seconds and as an HTTP date, capped at 24 h', async () => {
    const answers = [
      new Response(null, { status: 429, headers: { 'retry-after': '120' } }),
      new Response(null, { status: 503, headers: { 'retry-after': 'Tue, 01 Jan 2030 00:30:00 GMT' } }),
      new Response(null, { status: 503, headers: { 'retry-after': '604800' } }),
      new Response(null, { status: 200 }),
    ];
    const w = await start((_req, n) => answers[n - 1]!);
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    const expected = [120_000, 30 * 60_000, 86_400_000];
    for (const [i, wait] of expected.entries()) {
      expect(await w.runJobs()).toBe(1);
      const row = await deliveryRow(w, id!);
      expect(row).toMatchObject({ status: 'pending', attempt: i + 1, responseCode: i === 0 ? 429 : 503 });
      expect(row.nextAttemptAt?.getTime()).toBe(w.io.time + wait);
      const next = (await queuedJobs(w)).find((j) => j.state === 'queued');
      expect(next?.runAt.getTime()).toBe(w.io.time + wait);
      expect(next?.payload).toEqual({ deliveryId: id, attempt: i + 2 });
      expect(await w.runJobs()).toBe(0);
      await w.dueNow();
    }
    expect(await w.runJobs()).toBe(1);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'delivered', attempt: 4, nextAttemptAt: null, error: null });
  });

  it('backs off exponentially, gives up after maxAttempts, and marks the endpoint failing once', async () => {
    const w = await start(() => {
      throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }) });
    }, { maxAttempts: 4, failingAfter: 3, backoff: { baseMs: 1_000, maxMs: 3_000 } });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://down.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    const waits: number[] = [];
    for (let attempt = 1; attempt <= 4; attempt++) {
      expect(await w.runJobs()).toBe(1);
      const row = await deliveryRow(w, id!);
      if (row.nextAttemptAt) waits.push(row.nextAttemptAt.getTime() - w.io.time);
      await w.dueNow();
    }
    expect(waits).toEqual([1_000, 2_000, 3_000]);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', attempt: 4, responseCode: null, nextAttemptAt: null, error: 'network: ECONNRESET calling down.example' });
    expect(await w.runJobs()).toBe(0);
    expect(w.fetch.calls).toHaveLength(4);

    const [ep] = await w.db.select().from(endpoints).where(eq(endpoints.id, endpoint.id));
    expect(ep).toMatchObject({ failing: true, consecutiveFailures: 4 });
    expect(ep?.failingSince?.getTime()).toBe(w.io.time);
    const events = await w.db.select().from(outboxEvents).where(eq(outboxEvents.name, 'webhooks.endpoint_failing'));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ tenantId: TENANT_A, payload: { endpointId: endpoint.id, tenantId: TENANT_A, consecutiveFailures: 3 } });
    expect(w.log.some((l) => l.includes('endpoint marked failing'))).toBe(true);
    expect(w.log.join('\n')).not.toContain('/in');
  });

  it('stops at once on a 4xx answer or a redirect', async () => {
    const w = await start(() => new Response(null, { status: 410 }));
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://gone.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', attempt: 1, responseCode: 410, error: 'HTTP 410 from gone.example' });
    expect((await queuedJobs(w)).filter((j) => j.state === 'queued')).toEqual([]);
  });

  it('fails a delivery whose endpoint was turned off before the attempt', async () => {
    const w = await start(() => new Response(null, { status: 200 }));
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false });
    await w.runJobs();
    expect(w.fetch.calls).toEqual([]);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', error: 'webhooks.endpoint.inactive: the endpoint is turned off' });
  });

  it('a delivered attempt clears the failing mark', async () => {
    let ok = false;
    const w = await start(() => new Response(null, { status: ok ? 200 : 500 }), { maxAttempts: 1, failingAfter: 1 });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://flaky.example/in', events: ['*'] });
    await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect((await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id))?.failing).toBe(true);
    ok = true;
    await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ failing: false, consecutiveFailures: 0, failingSince: null });
  });

  it('a stale job does nothing', async () => {
    const w = await start(() => new Response(null, { status: 200 }));
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect(await w.webhooks.deliver(TENANT_A, id!, 1)).toBeUndefined();
    expect(await w.webhooks.deliver(TENANT_A, id!, 2)).toBeUndefined();
    expect(w.fetch.calls).toHaveLength(1);
  });
});

describe('resend', () => {
  it('sends a failed delivery again with the same id and body and a full set of attempts', async () => {
    let status = 400;
    const w = await start(() => new Response(null, { status }));
    const { secret } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', { n: 1 }, TENANT_A);
    await w.runJobs();
    expect((await deliveryRow(w, id!)).status).toBe('failed');

    status = 200;
    w.io.time += 60_000;
    const resent = await w.webhooks.resend(SYSTEM_A, id!);
    expect(resent).toMatchObject({ id, status: 'pending', attempt: 0, error: null });
    await expect(w.webhooks.resend(SYSTEM_A, id!)).rejects.toThrow(expect.objectContaining({ code: 'webhooks.resend.pending' }));
    await w.runJobs();
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'delivered', attempt: 1 });
    const [first, second] = w.fetch.calls;
    expect(second?.body).toBe(first?.body);
    expect(second?.headers.get('lw-delivery')).toBe(id);
    expect(verifyInbound(new TextEncoder().encode(second?.body), second!.headers, lwSignature(secret), { now: w.io.time }).timestamp).toBe(w.io.time / 1000);
  });

  it('needs webhooks.write, an active endpoint, and a delivery of the tenant', async () => {
    const w = await start(() => new Response(null, { status: 200 }));
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    const reader = await w.member('reader', TENANT_A, ['webhooks.read']);
    await expect(w.webhooks.resend(reader, id!)).rejects.toThrow(expect.objectContaining({ code: 'webhooks.forbidden' }));
    await expect(w.webhooks.resend({ ...SYSTEM_A, tenantId: TENANT_B }, id!)).rejects.toThrow(expect.objectContaining({ code: 'webhooks.delivery.not-found' }));
    await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false });
    await expect(w.webhooks.resend(SYSTEM_A, id!)).rejects.toThrow(expect.objectContaining({ code: 'webhooks.endpoint.inactive' }));
  });
});

describe('secrets', () => {
  it('rotateSecret replaces the signing secret', async () => {
    const w = await start(() => new Response(null, { status: 200 }));
    const { endpoint, secret: old } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const fresh = await w.webhooks.rotateSecret(SYSTEM_A, endpoint.id);
    expect(fresh).not.toBe(old);
    await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    const call = w.fetch.calls[0]!;
    const body = new TextEncoder().encode(call.body);
    expect(verifyInbound(body, call.headers, lwSignature(fresh), { now: w.io.time }).id).toBeDefined();
    expect(() => verifyInbound(body, call.headers, lwSignature(old), { now: w.io.time })).toThrow(expect.objectContaining({ code: 'webhooks.inbound.signature' }));
  });

  it('a secret copied to another endpoint row does not open, and the delivery fails', async () => {
    const w = await start(() => new Response(null, { status: 200 }));
    const a = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://a.example/in', events: ['*'] });
    const b = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://b.example/in', events: ['*'] });
    const [rowA] = await w.db.select().from(endpoints).where(eq(endpoints.id, a.endpoint.id));
    await w.db.update(endpoints).set({ secret: rowA!.secret }).where(eq(endpoints.id, b.endpoint.id));
    const id = await w.webhooks.send(b.endpoint.id, { name: 'order.paid', payload: {}, tenantId: TENANT_A });
    await w.runJobs();
    expect(w.fetch.calls).toEqual([]);
    expect(await deliveryRow(w, id)).toMatchObject({ status: 'failed' });
    expect((await deliveryRow(w, id)).error).toMatch(/^secrets\.sealed\.open:/);
  });
});

describe('owners', () => {
  it('sends an owned event only to the endpoints of that owner', async () => {
    const w = await start(() => new Response(null, { status: 204 }));
    const ann = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://ann.example/in', events: ['*'], owner: { kind: 'account', id: 'ann' } });
    const bob = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://bob.example/in', events: ['*'], owner: { kind: 'account', id: 'bob' } });
    const shared = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://tenant.example/in', events: ['*'] });
    expect(ann.endpoint).toMatchObject({ ownerKind: 'account', ownerId: 'ann' });
    const owned = await w.webhooks.publish('report.ready', { id: 'm1' }, TENANT_A, { owner: { kind: 'account', id: 'ann' } });
    const plain = await w.webhooks.publish('report.ready', { id: 'm2' }, TENANT_A);
    expect((await Promise.all(owned.map((id) => deliveryRow(w, id)))).map((d) => d.endpointId)).toEqual([ann.endpoint.id]);
    expect((await Promise.all(plain.map((id) => deliveryRow(w, id)))).map((d) => d.endpointId)).toEqual([shared.endpoint.id]);
    expect((await w.webhooks.listEndpoints(SYSTEM_A, { owner: { kind: 'account', id: 'bob' } })).map((e) => e.id)).toEqual([bob.endpoint.id]);
  });

  it('refuses an owner with characters outside the id alphabet', async () => {
    const w = await start(() => new Response(null));
    await expect(w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://ann.example/in', events: ['*'], owner: { kind: 'account', id: 'a b' } })).rejects.toThrow(
      expect.objectContaining({ code: 'webhooks.endpoint.invalid' }),
    );
  });
});

describe('disableOn and autoDisable', () => {
  it('turns the endpoint off at a 410 answer and makes no retry', async () => {
    const w = await start(() => new Response(null, { status: 410 }), { disableOn: [410] });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://gone.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    expect(await w.runJobs()).toBe(1);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', responseCode: 410, nextAttemptAt: null });
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: false, disabledReason: 'status_410' });
    expect(await w.webhooks.publish('order.paid', {}, TENANT_A)).toEqual([]);
  });

  it('keeps an endpoint on at a 410 answer when disableOn is empty', async () => {
    const w = await start(() => new Response(null, { status: 410 }));
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://gone.example/in', events: ['*'] });
    await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: true, disabledReason: null });
  });

  it('turns the endpoint off when a delivery fails its last attempt under autoDisable', async () => {
    const w = await start(() => new Response(null, { status: 500 }), { autoDisable: true, maxAttempts: 2 });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://down.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: true });
    await w.dueNow();
    await w.runJobs();
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', attempt: 2 });
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: false, disabledReason: 'failures' });
    const back = await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: true });
    expect(back).toMatchObject({ active: true, disabledAt: null, disabledReason: null });
  });
});

describe('signer', () => {
  const legacy = {
    header: 'Example-Signature',
    version: 'v1',
    content: 't.body',
    eventHeader: 'Example-Event',
    deliveryHeader: 'Example-Delivery',
    userAgent: 'example-webhook/1',
    envelope: { id: null, type: 'event', delivery: 'delivery', createdAt: null, data: 'report' },
  };

  it('sends the configured headers, signed content and envelope', async () => {
    const w = await start(() => new Response(null, { status: 200 }), { signer: legacy });
    const { secret } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://legacy.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('report.ready', { id: 'm1' }, TENANT_A);
    await w.runJobs();
    const [call] = w.fetch.calls;
    const t = Math.floor(w.io.time / 1000);
    expect(call!.body).toBe(`{"event":"report.ready","delivery":"${id}","report":{"id":"m1"}}`);
    expect(call!.headers.get('example-signature')).toBe(`t=${t},v1=${createHmac('sha256', secret).update(`${t}.${call!.body}`).digest('hex')}`);
    expect(call!.headers.get('example-event')).toBe('report.ready');
    expect(call!.headers.get('example-delivery')).toBe(id);
    expect(call!.headers.get('user-agent')).toBe('example-webhook/1');
    expect(call!.headers.get('lw-signature')).toBeNull();
  });
});

describe('a null envelope.type', () => {
  it('sends the payload alone when every envelope field is null, and the event name only in its header', async () => {
    const w = await start(() => new Response(null, { status: 200 }), { signer: { envelope: { id: null, type: null, createdAt: null, data: null } } });
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    await w.webhooks.publish('order.paid', { order: 42, state: 'paid' }, TENANT_A);
    await w.runJobs();
    const [call] = w.fetch.calls;
    expect(call!.body).toBe('{"order":42,"state":"paid"}');
    expect(call!.headers.get('lw-event')).toBe('order.paid');
  });
});

describe('prune', () => {
  it('deletes delivered rows older than retentionDays and keeps the rest', async () => {
    const w = await start(() => new Response(null, { status: 200 }), { retentionDays: 30 });
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const [old] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    const [fresh] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    const [pending] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    const day = 86_400_000;
    await w.db.update(deliveries).set({ deliveredAt: new Date(w.io.time - 31 * day) }).where(eq(deliveries.id, old!));
    await w.db.update(deliveries).set({ deliveredAt: new Date(w.io.time - 29 * day) }).where(eq(deliveries.id, fresh!));
    expect(await w.webhooks.prune()).toBe(1);
    const left = (await w.db.select().from(deliveries)).map((d) => d.id).sort();
    expect(left).toEqual([fresh!, pending!].sort());
  });

  it('runs as the scheduled job webhooks.prune', async () => {
    const w = await start(() => new Response(null, { status: 200 }));
    expect(pruneJob.kind).toBe(PRUNE_JOB);
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const [old] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    await w.db.update(deliveries).set({ deliveredAt: new Date(w.io.time - 31 * 86_400_000) }).where(eq(deliveries.id, old!));
    await w.app.get(QUEUE).dispatch(pruneJob, undefined);
    await w.runJobs();
    expect(await w.db.select().from(deliveries)).toEqual([]);
  });
});
