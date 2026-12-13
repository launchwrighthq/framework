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
