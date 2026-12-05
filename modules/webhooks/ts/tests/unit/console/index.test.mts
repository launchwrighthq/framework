// The console endpoints of `webhooks` (`webhooksConsole`), through the test console.
import { AUDIT } from '@launchwrighthq/audit';
import { bootConsoleTest, type ConsoleTest, json, T1, T2 } from '@launchwrighthq/console/testing';
import { DB } from '@launchwrighthq/db';
import { provider } from '@launchwrighthq/kernel';
import { QUEUE, queueProvider } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import type { Actor } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { type CreatedEndpointView, type DeliveryPageView, type DeliveryView, type EndpointPageView, type EndpointView, webhooksConsole } from '../../../src/console/index.mts';
import { deliveries, endpoints, WEBHOOKS, WEBHOOKS_IO, webhooksProvider } from '../../../src/index.mts';
import { recordingFetch, webhooksTables } from '../../../src/testing/index.mts';
import { publicLookup, SEALED } from '../../support/world.mts';

let t: ConsoleTest;
afterEach(async () => {
  await t.close();
});

const PLAIN = 'u-plain';
const READER = 'u-reader';
const WRITER = 'u-writer';
const MISSING = '0190f0f0-0000-7000-8000-00000000ffff';
const SYSTEM_T1: Actor = { userId: 'seed', tenantId: T1, via: 'system' };
const SYSTEM_T2: Actor = { userId: 'seed', tenantId: T2, via: 'system' };

/** The receiver answers 200, except `down.example`, which answers 410 (a permanent failure). */
const fetch = recordingFetch((req) => new Response(null, { status: req.url.includes('down.') ? 410 : 200 }));
const testIo = provider({
  name: 'webhooks-test-io',
  requires: ['webhooks'],
  register: (app) => app.singleton(WEBHOOKS_IO, () => ({ fetch, lookup: publicLookup, now: () => Date.now(), random: () => 1 })),
});

async function boot(): Promise<ConsoleTest> {
  const test = await bootConsoleTest({
    providers: [queueProvider, secretsProvider, webhooksProvider, testIo],
    tables: webhooksTables,
    config: {
      queue: { default: 'postgres', outbox: { relay: false, transport: false }, retention: { enabled: false } },
      secrets: { default: 'fake', sealed: SEALED },
    },
    extensions: [webhooksConsole],
    seed: (app) => createQueueTables(app.get(DB)),
  });
  await test.grant(PLAIN, ['console.enter']);
  await test.grant(READER, ['console.enter', 'webhooks.read']);
  await test.grant(WRITER, ['console.enter', 'webhooks.read', 'webhooks.write']);
  return test;
}

/** An endpoint made through the service: its id and its secret. */
async function seedEndpoint(actor: Actor, url: string): Promise<{ id: string; secret: string }> {
  const created = await t.app.get(WEBHOOKS).createEndpoint(actor, { url, events: ['*'] });
  return { id: created.endpoint.id, secret: created.secret };
}

/** Runs each due delivery attempt once. */
async function deliverAll(): Promise<void> {
  await t.app.get(QUEUE).worker({ concurrency: 4, scheduler: false }).runOnce();
}

const body = async <T,>(res: Response): Promise<T> => (await res.json()) as T;

const ROUTES = [
  ['console.webhooks.endpoints.list', 'GET', '/v1/console/webhooks'],
  ['console.webhooks.endpoints.create', 'POST', '/v1/console/webhooks'],
  ['console.webhooks.endpoints.get', 'GET', '/v1/console/webhooks/:id'],
  ['console.webhooks.endpoints.update', 'POST', '/v1/console/webhooks/:id'],
  ['console.webhooks.endpoints.delete', 'POST', '/v1/console/webhooks/:id/delete'],
  ['console.webhooks.endpoints.rotate', 'POST', '/v1/console/webhooks/:id/rotate'],
  ['console.webhooks.deliveries.list', 'GET', '/v1/console/webhooks/:id/deliveries'],
  ['console.webhooks.deliveries.resend', 'POST', '/v1/console/webhooks/deliveries/:id/resend'],
] as const;

describe('webhooksConsole routes', () => {
  it('mounts each route under /v1/console', async () => {
    t = await boot();
    for (const [id, method, path] of ROUTES) expect(t.routes.routes.find((r) => r.id === id), id).toMatchObject({ method, path });
  });

  it('answers 401 without an actor', async () => {
    t = await boot();
    expect((await t.call(null, '/v1/console/webhooks')).status).toBe(401);
  });

  it('gates each endpoint by webhooks.read or webhooks.write', async () => {
    t = await boot();
    const e = await seedEndpoint(SYSTEM_T1, 'https://up.example/in');
    await t.app.get(WEBHOOKS).publish('order.paid', {}, T1);
    await deliverAll();
    const [d] = await t.app.get(DB).select().from(deliveries).where(eq(deliveries.endpointId, e.id));
    const reads: Array<[string, RequestInit?]> = [['/v1/console/webhooks'], [`/v1/console/webhooks/${e.id}`], [`/v1/console/webhooks/${e.id}/deliveries`]];
    const writes: Array<[string, RequestInit]> = [
      ['/v1/console/webhooks', json('POST', { url: 'https://new.example/in', events: ['*'] })],
      [`/v1/console/webhooks/${e.id}`, json('POST', { description: 'x' })],
      [`/v1/console/webhooks/${e.id}/rotate`, json('POST', {})],
      [`/v1/console/webhooks/deliveries/${d!.id}/resend`, json('POST', {})],
      [`/v1/console/webhooks/${e.id}/delete`, json('POST', {})],
    ];
    for (const [path, init] of [...reads, ...writes]) {
      const res = await t.call(PLAIN, path, init);
      expect(res.status, path).toBe(403);
      expect(await res.json()).toMatchObject({ error: { code: 'api.permission.denied' } });
    }
    for (const [path] of reads) expect((await t.call(READER, path)).status, path).toBe(200);
    for (const [path, init] of writes) expect((await t.call(READER, path, init)).status, path).toBe(403);
    for (const [path, init] of writes) expect((await t.call(WRITER, path, init)).status, path).toBe(200);
  });
});

describe('webhooksConsole reads', () => {
  it('lists the endpoints of the tenant, newest first, with no secret', async () => {
    t = await boot();
    const a = await seedEndpoint(SYSTEM_T1, 'https://a.example/in');
    const b = await seedEndpoint(SYSTEM_T1, 'https://b.example/in');
    const other = await seedEndpoint(SYSTEM_T2, 'https://t2.example/in');
    const res = await t.call(READER, '/v1/console/webhooks?page=1&pageSize=1');
    const text = await res.text();
    expect(text).not.toContain(a.secret);
    expect(text).not.toContain(b.secret);
    expect(text).not.toContain('"secret"');
    const page = JSON.parse(text) as EndpointPageView;
    expect(page.total).toBe(2);
    expect(page.rows.map((r) => r.id)).toEqual([b.id]);
    const all = await body<EndpointPageView>(await t.call(READER, '/v1/console/webhooks'));
    expect(all.rows.map((r) => r.id)).not.toContain(other.id);
    expect((await t.call(READER, `/v1/console/webhooks/${other.id}`)).status).toBe(404);
    const one = await t.call(READER, `/v1/console/webhooks/${a.id}`);
    const oneText = await one.text();
    expect(oneText).not.toContain(a.secret);
    expect(JSON.parse(oneText)).toMatchObject({ id: a.id, url: 'https://a.example/in', events: ['*'], active: true, failing: false });
    expect(JSON.parse(oneText)).not.toHaveProperty('secret');
  });

  it('lists the deliveries of an endpoint, newest first, filtered by status', async () => {
    t = await boot();
    const up = await seedEndpoint(SYSTEM_T1, 'https://up.example/in');
    const down = await seedEndpoint(SYSTEM_T1, 'https://down.example/in');
    const other = await seedEndpoint(SYSTEM_T2, 'https://t2.example/in');
    const webhooks = t.app.get(WEBHOOKS);
    await webhooks.publish('order.paid', {}, T1, { id: 'evt_1' });
    await webhooks.publish('order.paid', {}, T1, { id: 'evt_2' });
    await webhooks.publish('order.paid', {}, T2, { id: 'evt_t2' });
    await deliverAll();

    const ofUp = await body<DeliveryPageView>(await t.call(READER, `/v1/console/webhooks/${up.id}/deliveries`));
    expect(ofUp.total).toBe(2);
    expect(ofUp.rows.map((d) => d.eventId)).toEqual(['evt_2', 'evt_1']);
    expect(ofUp.rows[0]).toMatchObject({ endpointId: up.id, event: 'order.paid', status: 'delivered', responseCode: 200, attempt: 1 });
    expect(ofUp.rows[0]).not.toHaveProperty('body');
    const failed = await body<DeliveryPageView>(await t.call(READER, `/v1/console/webhooks/${down.id}/deliveries?status=failed&pageSize=1`));
    expect(failed.total).toBe(2);
    expect(failed.rows).toHaveLength(1);
    expect(await body<DeliveryPageView>(await t.call(READER, `/v1/console/webhooks/${up.id}/deliveries?status=failed`))).toEqual({ rows: [], total: 0 });
    expect((await t.call(READER, `/v1/console/webhooks/${other.id}/deliveries`)).status).toBe(404);
    expect((await t.call(READER, `/v1/console/webhooks/${up.id}/deliveries?status=lost`)).status).toBe(400);
  });
});

describe('webhooksConsole writes', () => {
  async function audit() {
    return (await t.app.get(AUDIT).query({ tenantId: T1, limit: 50 })).rows;
  }

  it('creates an endpoint, gives its secret once, and audits the write without the secret', async () => {
    t = await boot();
    const res = await t.call(WRITER, '/v1/console/webhooks', json('POST', { url: 'https://new.example/in', events: ['order.*'], description: 'Orders' }));
    expect(res.status).toBe(200);
    const created = await body<CreatedEndpointView>(res);
    expect(created.secret).toMatch(/^lwsec_/);
    expect(created.endpoint).toMatchObject({ url: 'https://new.example/in', events: ['order.*'], description: 'Orders', createdBy: WRITER });
    const [row] = await t.app.get(DB).select().from(endpoints).where(eq(endpoints.id, created.endpoint.id));
    expect(row?.tenantId).toBe(T1);
    const rows = await audit();
    expect(rows.find((r) => r.action === 'webhooks.endpoint.create')).toMatchObject({ entity: 'webhooks.endpoint', entityId: created.endpoint.id });
    expect(JSON.stringify(rows)).not.toContain(created.secret);
    expect((await body<EndpointPageView>(await t.call(READER, '/v1/console/webhooks'))).rows.map((r) => r.id)).toEqual([created.endpoint.id]);
  });

  it('updates, rotates and deletes an endpoint, with an audit row each', async () => {
    t = await boot();
    const e = await seedEndpoint(SYSTEM_T1, 'https://a.example/in');
    const updated = await body<EndpointView>(await t.call(WRITER, `/v1/console/webhooks/${e.id}`, json('POST', { active: false, events: ['user.*'] })));
    expect(updated).toMatchObject({ id: e.id, active: false, events: ['user.*'] });

    const rotated = await body<{ id: string; secret: string }>(await t.call(WRITER, `/v1/console/webhooks/${e.id}/rotate`, json('POST', {})));
    expect(rotated.id).toBe(e.id);
    expect(rotated.secret).toMatch(/^lwsec_/);
    expect(rotated.secret).not.toBe(e.secret);

    expect(await body(await t.call(WRITER, `/v1/console/webhooks/${e.id}/delete`, json('POST', {})))).toEqual({ id: e.id });
    expect(await t.app.get(DB).select().from(endpoints).where(eq(endpoints.id, e.id))).toEqual([]);

    const rows = await audit();
    const update = rows.find((r) => r.action === 'webhooks.endpoint.update');
    expect(update).toMatchObject({ entity: 'webhooks.endpoint', entityId: e.id, before: { active: true }, after: { active: false } });
    expect(rows.find((r) => r.action === 'webhooks.endpoint.rotate')).toMatchObject({ entityId: e.id });
    expect(rows.find((r) => r.action === 'webhooks.endpoint.delete')).toMatchObject({ entityId: e.id });
    expect(JSON.stringify(rows)).not.toContain(rotated.secret);
  });

  it('resends a finished delivery and audits it', async () => {
    t = await boot();
    const down = await seedEndpoint(SYSTEM_T1, 'https://down.example/in');
    const [id] = await t.app.get(WEBHOOKS).publish('order.paid', {}, T1);
    await deliverAll();
    const res = await t.call(WRITER, `/v1/console/webhooks/deliveries/${id}/resend`, json('POST', {}));
    expect(res.status).toBe(200);
    expect(await body<DeliveryView>(res)).toMatchObject({ id, endpointId: down.id, status: 'pending', attempt: 0, error: null });
    expect((await audit()).find((r) => r.action === 'webhooks.delivery.resend')).toMatchObject({ entity: 'webhooks.delivery', entityId: id });
  });

  it('answers a refusal with 4xx and the module code', async () => {
    t = await boot();
    const refusal = async (res: Response, status: number, code: string): Promise<void> => {
      expect(res.status).toBe(status);
      expect(await res.json()).toMatchObject({ error: { code } });
    };
    await refusal(await t.call(WRITER, '/v1/console/webhooks', json('POST', { url: 'https://internal.example.net/', events: ['*'] })), 400, 'webhooks.url.invalid');
    await refusal(await t.call(WRITER, '/v1/console/webhooks', json('POST', { url: 'https://new.example/', events: ['Not An Event'] })), 400, 'webhooks.endpoint.invalid');
    await refusal(await t.call(WRITER, `/v1/console/webhooks/${MISSING}`, json('POST', { active: false })), 404, 'webhooks.endpoint.not-found');
    await refusal(await t.call(WRITER, `/v1/console/webhooks/${MISSING}/delete`, json('POST', {})), 404, 'webhooks.endpoint.not-found');
    await refusal(await t.call(WRITER, `/v1/console/webhooks/deliveries/${MISSING}/resend`, json('POST', {})), 404, 'webhooks.delivery.not-found');

    const e = await seedEndpoint(SYSTEM_T1, 'https://up.example/in');
    const [pending] = await t.app.get(WEBHOOKS).publish('order.paid', {}, T1);
    await refusal(await t.call(WRITER, `/v1/console/webhooks/deliveries/${pending}/resend`, json('POST', {})), 409, 'webhooks.resend.pending');
    await deliverAll();
    await t.app.get(WEBHOOKS).updateEndpoint(SYSTEM_T1, e.id, { active: false });
    await refusal(await t.call(WRITER, `/v1/console/webhooks/deliveries/${pending}/resend`, json('POST', {})), 409, 'webhooks.endpoint.inactive');
    expect((await audit()).filter((r) => r.action.startsWith('webhooks.'))).toEqual([]);
  });
});
