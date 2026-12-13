import { jobs } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { DELIVER_JOB, lwSignature, verifyInbound } from '../../../src/index.mts';
import { deliveryRow, recordingWorld, SYSTEM_A, TENANT_A, type World } from '../../support/world.mts';

const worlds: World[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.app.shutdown();
});

async function start(answer: Parameters<typeof recordingWorld>[0], webhooks: Record<string, unknown> = {}) {
  const w = await recordingWorld(answer, webhooks);
  worlds.push(w);
  return w;
}

describe('WebhookService.resolver', () => {
  it('stores the reference and builds a signed body at each attempt', async () => {
    const reports = new Map<string, { title: string }>([['r1', { title: 'first' }]]);
    const seen: unknown[] = [];
    const w = await start((_req, n) => new Response(null, { status: n === 1 ? 503 : 200 }));
    w.webhooks.resolver('report.ready', async (ref, ctx) => {
      seen.push({ ref, ctx });
      return reports.get((ref as { reportId: string }).reportId) ?? null;
    });
    const { secret } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('report.ready', { reportId: 'r1' }, TENANT_A, { id: 'evt_1' });
    expect(await deliveryRow(w, id!)).toMatchObject({ body: null, ref: { reportId: 'r1' } });

    await w.runJobs();
    reports.set('r1', { title: 'second' });
    await w.dueNow();
    await w.runJobs();

    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'delivered', attempt: 2, body: null });
    const created = new Date(w.io.time).toISOString();
    expect(w.fetch.calls.map((c) => JSON.parse(c.body))).toEqual([
      { id: 'evt_1', type: 'report.ready', created_at: created, data: { title: 'first' } },
      { id: 'evt_1', type: 'report.ready', created_at: created, data: { title: 'second' } },
    ]);
    const last = w.fetch.calls[1]!;
    expect(verifyInbound(new TextEncoder().encode(last.body), last.headers, lwSignature(secret), { now: w.io.time }).id).toBe(id);
    expect(seen).toEqual([
      { ref: { reportId: 'r1' }, ctx: { tenantId: TENANT_A, deliveryId: id, event: 'report.ready' } },
      { ref: { reportId: 'r1' }, ctx: { tenantId: TENANT_A, deliveryId: id, event: 'report.ready' } },
    ]);
  });

  it('ends the delivery without a retry or an endpoint failure when the source is gone', async () => {
    const w = await start(() => new Response(null, { status: 200 }), { autoDisable: true, failingAfter: 1 });
    w.webhooks.resolver('report.ready', async () => null);
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('report.ready', { reportId: 'gone' }, TENANT_A);
    expect(await w.runJobs()).toBe(1);
    expect(w.fetch.calls).toEqual([]);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', attempt: 1, nextAttemptAt: null, error: 'webhooks.source.gone: the resolver found no source' });
    expect((await w.db.select().from(jobs).where(eq(jobs.kind, DELIVER_JOB))).filter((j) => j.state === 'queued')).toEqual([]);
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: true, failing: false, consecutiveFailures: 0 });
  });

  it('holds the attempt for holdMs when the resolver throws, with no failure on the endpoint', async () => {
    let down = true;
    const w = await start(() => new Response(null, { status: 200 }), { holdMs: 30_000 });
    w.webhooks.resolver('report.ready', async () => {
      if (down) throw new Error('report store down');
      return { title: 'first' };
    });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('report.ready', { reportId: 'r1' }, TENANT_A);

    expect(await w.runJobs()).toBe(1);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'pending', attempt: 0, error: 'webhooks.resolver.failed: the resolver threw' });
    const queued = (await w.db.select().from(jobs).where(eq(jobs.kind, DELIVER_JOB))).filter((j) => j.state === 'queued');
    expect(queued.map((j) => j.runAt.getTime())).toEqual([w.io.time + 30_000]);
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ consecutiveFailures: 0 });
    expect(w.fetch.calls).toEqual([]);

    down = false;
    w.io.time += 30_000;
    await w.dueNow();
    expect(await w.runJobs()).toBe(1);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'delivered', attempt: 1, error: null });
  });

  it('keeps the stored body for an event without a resolver', async () => {
    const w = await start(() => new Response(null, { status: 200 }));
    w.webhooks.resolver('report.ready', async () => ({}));
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', { orderId: 'o1' }, TENANT_A);
    const row = await deliveryRow(w, id!);
    expect(row.ref).toBeNull();
    expect(JSON.parse(row.body!)).toMatchObject({ type: 'order.paid', data: { orderId: 'o1' } });
  });

  it('refuses a second resolver for one event', async () => {
    const w = await start(() => new Response(null));
    w.webhooks.resolver('report.ready', async () => null);
    expect(() => w.webhooks.resolver('report.ready', async () => null)).toThrow(expect.objectContaining({ code: 'webhooks.resolver.duplicate' }));
  });
});
