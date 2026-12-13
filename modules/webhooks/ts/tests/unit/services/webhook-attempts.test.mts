import { LaunchwrightError } from '@launchwrighthq/kernel';
import { jobs } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { DELIVER_JOB } from '../../../src/index.mts';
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

const MINUTE = 60_000;
const SCHEDULE = [0, 1 * MINUTE, 5 * MINUTE];

describe('WebhookAttempts with retry.scheduleMs', () => {
  it('schedules each retry from the creation of the delivery and ignores Retry-After', async () => {
    // A worker that runs late must not push the later attempts: rapidmail documents fixed minutes.
    const w = await start(() => new Response(null, { status: 503, headers: { 'retry-after': '3600' } }), { retry: { scheduleMs: SCHEDULE } });
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://down.example/in', events: ['*'] });
    const created = w.io.time;
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    const due: (number | null)[] = [];
    for (const late of [0, 90_000, 0]) {
      w.io.time += late;
      expect(await w.runJobs()).toBe(1);
      due.push((await deliveryRow(w, id!)).nextAttemptAt?.getTime() ?? null);
      await w.dueNow();
    }
    expect(due).toEqual([created + SCHEDULE[1]!, created + SCHEDULE[2]!, null]);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', attempt: SCHEDULE.length });
    expect(await w.runJobs()).toBe(0);
    expect(w.fetch.calls).toHaveLength(SCHEDULE.length);
  });

  it('delays the first attempt by the first entry of the schedule', async () => {
    const w = await start(() => new Response(null, { status: 200 }), { retry: { scheduleMs: [MINUTE, 2 * MINUTE] } });
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    expect((await deliveryRow(w, id!)).nextAttemptAt?.getTime()).toBe(w.io.time + MINUTE);
    const [job] = await w.db.select().from(jobs).where(eq(jobs.kind, DELIVER_JOB));
    expect(job?.runAt.getTime()).toBe(w.io.time + MINUTE);
    expect(await w.runJobs()).toBe(0);
    await w.dueNow();
    expect(await w.runJobs()).toBe(1);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'delivered', attempt: 1 });
  });

  it('counts the schedule of a resend from the time of the resend', async () => {
    let status = 500;
    const w = await start(() => new Response(null, { status }), { retry: { scheduleMs: [0, MINUTE] } });
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://all.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    await w.dueNow();
    await w.runJobs();
    expect((await deliveryRow(w, id!)).status).toBe('failed');
    w.io.time += 3_600_000;
    const resent = w.io.time;
    await w.webhooks.resend(SYSTEM_A, id!);
    await w.runJobs();
    expect((await deliveryRow(w, id!)).nextAttemptAt?.getTime()).toBe(resent + MINUTE);
    status = 200;
    await w.dueNow();
    await w.runJobs();
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'delivered', attempt: 2 });
  });
});

describe('WebhookAttempts with retry.on any', () => {
  it('retries a 4xx, a redirect and a refused address until the schedule ends', async () => {
    const answers = [new Response(null, { status: 404 }), new Response(null, { status: 302 })];
    const w = await start(
      () => {
        const next = answers.shift();
        if (next) return next;
        throw new LaunchwrightError('http.fetch.blocked', 'blocked');
      },
      { retry: { on: 'any', scheduleMs: SCHEDULE }, autoDisable: true },
    );
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://down.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    for (let i = 0; i < SCHEDULE.length; i++) {
      expect(await w.runJobs()).toBe(1);
      await w.dueNow();
    }
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', attempt: SCHEDULE.length, responseCode: null });
    expect(w.fetch.calls).toHaveLength(SCHEDULE.length);
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: false, disabledReason: 'failures' });
  });

  it('still stops at once on a disableOn status', async () => {
    const w = await start(() => new Response(null, { status: 410 }), { retry: { on: 'any', scheduleMs: SCHEDULE }, disableOn: [410] });
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://gone.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', attempt: 1 });
  });
});

describe('WebhookAttempts with inactive hold', () => {
  it('holds an attempt while the endpoint is off and keeps the schedule from the creation', async () => {
    const w = await start(() => new Response(null, { status: 503 }), { inactive: 'hold', retry: { scheduleMs: [0, 10 * MINUTE] } });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const created = w.io.time;
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false });

    expect(await w.runJobs()).toBe(1);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'pending', attempt: 0, error: 'webhooks.endpoint.inactive: the endpoint is turned off' });
    const [held] = (await w.db.select().from(jobs).where(eq(jobs.kind, DELIVER_JOB))).filter((j) => j.state === 'queued');
    expect(held?.runAt.getTime()).toBe(w.io.time + 60_000);
    expect(w.fetch.calls).toEqual([]);

    w.io.time += 2 * MINUTE;
    await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: true });
    await w.dueNow();
    expect(await w.runJobs()).toBe(1);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'pending', attempt: 1, nextAttemptAt: new Date(created + 10 * MINUTE) });
    expect(w.fetch.calls).toHaveLength(1);
  });

  it('fails an attempt that the gate refuses under the default inactive fail', async () => {
    const w = await start(() => new Response(null, { status: 200 }));
    const seen: unknown[] = [];
    w.webhooks.gate((endpoint, ctx) => {
      seen.push({ endpoint, ctx });
      return false;
    });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'failed', attempt: 1, error: 'webhooks.endpoint.gated: the gate refused the endpoint' });
    expect(seen).toEqual([{ endpoint: expect.objectContaining({ id: endpoint.id }), ctx: { tenantId: TENANT_A, deliveryId: id, event: 'order.paid' } }]);
    expect(seen[0]).not.toHaveProperty('endpoint.secret');
    expect(w.fetch.calls).toEqual([]);
  });

  it('holds an attempt that the gate refuses or throws on, and sends it when the gate opens', async () => {
    const gates: Array<() => boolean> = [
      () => false,
      () => {
        throw new Error('accounts store down');
      },
      () => true,
    ];
    const w = await start(() => new Response(null, { status: 200 }), { inactive: 'hold' });
    w.webhooks.gate(() => gates.shift()!());
    await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const [id] = await w.webhooks.publish('order.paid', {}, TENANT_A);
    const errors: (string | null)[] = [];
    for (let i = 0; i < 3; i++) {
      expect(await w.runJobs()).toBe(1);
      errors.push((await deliveryRow(w, id!)).error);
      w.io.time += 60_000;
      await w.dueNow();
    }
    expect(errors).toEqual(['webhooks.endpoint.gated: the gate refused the endpoint', 'webhooks.gate.failed: the gate threw', null]);
    expect(await deliveryRow(w, id!)).toMatchObject({ status: 'delivered', attempt: 1 });
    expect(w.log.some((l) => l.includes('accounts store down'))).toBe(true);
  });

  it('refuses a second gate', async () => {
    const w = await start(() => new Response(null));
    w.webhooks.gate(() => true);
    expect(() => w.webhooks.gate(() => true)).toThrow(expect.objectContaining({ code: 'webhooks.gate.duplicate' }));
  });
});

describe('WebhookAttempts with disableReasons', () => {
  it('writes the product name of a disableOn status', async () => {
    const w = await start(() => new Response(null, { status: 410 }), { disableOn: [410], disableReasons: { status_410: 'gone', failures: 'failures' } });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://gone.example/in', events: ['*'] });
    await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: false, disabledReason: 'gone' });
  });

  it('writes the product name of failures under autoDisable', async () => {
    const w = await start(() => new Response(null, { status: 500 }), { autoDisable: true, maxAttempts: 1, disableReasons: { failures: 'too_many_failures' } });
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://down.example/in', events: ['*'] });
    await w.webhooks.publish('order.paid', {}, TENANT_A);
    await w.runJobs();
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: false, disabledReason: 'too_many_failures' });
  });
});
