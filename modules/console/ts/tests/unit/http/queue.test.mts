import { AUDIT } from '@launchwrighthq/audit';
import { DB } from '@launchwrighthq/db';
import { RBAC } from '@launchwrighthq/rbac';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { queueConsole } from '../../../src/http/queue.mts';
import type { WokenJob } from '../../../src/services/queue-actions.mts';
import type { EscalatedEffectPageView, QueueFiguresView, QueueJobPageView, QueueJobView } from '../../../src/services/queue-wire.mts';
import { CONSOLE_QUEUE_WAKE } from '../../../src/tokens.mts';
import { bootConsole, json, OUTSIDER, OWNER, SYSTEM, T1, T2, type TestConsole, VIEWER } from '../../support/console.mts';
import { createQueueTables, insertEffect, insertJob } from '../../support/queue-tables.mts';

const J = {
  queued: '0190f0f0-0000-7000-8000-0000000000a1',
  running: '0190f0f0-0000-7000-8000-0000000000a2',
  dead: '0190f0f0-0000-7000-8000-0000000000a3',
  waiting: '0190f0f0-0000-7000-8000-0000000000a4',
  system: '0190f0f0-0000-7000-8000-0000000000a5',
  other: '0190f0f0-0000-7000-8000-0000000000a6',
};
const HELD = '0190f0f0-0000-7000-8000-0000000000a7';
const NOTIFY = { job: '0190f0f0-0000-7000-8000-0000000000a8', waiter: '0190f0f0-0000-7000-8000-0000000000a9', event: 'calls.done:batch-1' };
const E = {
  uncertain: '0190f0f0-0000-7000-8000-0000000000b1',
  confirmed: '0190f0f0-0000-7000-8000-0000000000b2',
  checking: '0190f0f0-0000-7000-8000-0000000000b3',
  orphan: '0190f0f0-0000-7000-8000-0000000000b4',
  other: '0190f0f0-0000-7000-8000-0000000000b5',
  late: '0190f0f0-0000-7000-8000-0000000000b6',
};
const BASE = '/v1/console/queue';

let t: TestConsole;
let wakes: WokenJob[];

async function start(config?: Record<string, unknown>): Promise<void> {
  wakes = [];
  t = await bootConsole({
    extensions: [queueConsole],
    ...(config ? { config } : {}),
    seed: async (app) => {
      const db = app.get(DB);
      await createQueueTables(db);
      await insertJob(db, { id: J.queued, tenantId: T1, kind: 'mail.send', createdAt: '2026-11-16T10:00:01Z' });
      await insertJob(db, { id: J.running, tenantId: T1, state: 'running', attempts: 1, leaseOwner: 'w1', createdAt: '2026-11-16T10:00:02Z' });
      await insertJob(db, { id: J.dead, tenantId: T1, state: 'dead', attempts: 5, lastError: 'Error: boom', createdAt: '2026-11-16T10:00:03Z', leaseLosses: 3, generation: 4 });
      await insertJob(db, { id: J.waiting, tenantId: T1, state: 'waiting', leaseOwner: `effect.settled:${E.uncertain}`, createdAt: '2026-11-16T10:00:04Z' });
      await insertJob(db, { id: J.system, tenantId: null, kind: 'queue.retention', createdAt: '2026-11-16T10:00:05Z' });
      await insertJob(db, { id: J.other, tenantId: T2, createdAt: '2026-11-16T10:00:06Z' });
      await insertEffect(db, { id: E.confirmed, jobId: J.waiting, name: 'report.store', key: 'asset-1', state: 'confirmed', result: { fileId: 'f1' } });
      await insertEffect(db, { id: E.uncertain, jobId: J.waiting, key: 'report-1', state: 'uncertain', policy: 'manual' });
    },
  });
  const [role] = await t.app.get(RBAC).rolesOf(VIEWER.userId, T1);
  await t.app.get(RBAC).grant(SYSTEM, role?.id ?? '', ['console.queue.read', 'console.queue.write']);
  t.app.instance(CONSOLE_QUEUE_WAKE, (jobs: readonly WokenJob[]) => {
    wakes.push(...jobs);
    return Promise.resolve();
  });
}

beforeEach(async () => {
  await start();
});

afterEach(async () => {
  await t.close();
});

const ids = async (user: string, query = ''): Promise<string[]> => ((await (await t.call(user, `${BASE}/jobs${query}`)).json()) as QueueJobPageView).rows.map((r) => r.id);

async function jobColumns(id: string): Promise<Record<string, unknown>> {
  const res = (await t.app.get(DB).execute(sql`select state, paused_from, attempts, last_error, cancel_requested_at, lease_owner, lease_losses, generation
    from queue_jobs where id = ${id}`)) as unknown as {
    rows: Record<string, unknown>[];
  };
  return res.rows[0] ?? {};
}

const auditRows = async (entity: string) => (await t.app.get(AUDIT).query({ tenantId: T1, entity, limit: 50 })).rows;

describe('GET /v1/console/queue/jobs', () => {
  it('lists the jobs of the tenant newest first without system jobs', async () => {
    expect(await ids(VIEWER.userId)).toEqual([J.waiting, J.dead, J.running, J.queued]);
  });

  it('filters the jobs by state and by kind', async () => {
    expect(await ids(VIEWER.userId, '?state=dead')).toEqual([J.dead]);
    expect(await ids(VIEWER.userId, '?kind=mail.send')).toEqual([J.queued]);
  });

  it('adds the system jobs for an operator with console.queue.system', async () => {
    expect(await ids(OWNER.userId)).toEqual([J.system, J.waiting, J.dead, J.running, J.queued]);
  });

  it('lists the kinds that the operator can see', async () => {
    expect(await (await t.call(VIEWER.userId, `${BASE}/kinds`)).json()).toEqual(['mail.send', 'report.send']);
  });
});

describe('GET /v1/console/queue/figures', () => {
  it('counts the jobs of now and the jobs that ended in the last 24 hours and the 24 hours before', async () => {
    const db = t.app.get(DB);
    const hoursAgo = (h: number): string => new Date(Date.now() - h * 3_600_000).toISOString();
    const ended = [
      { state: 'succeeded', tenantId: T1, updatedAt: hoursAgo(2) },
      { state: 'succeeded', tenantId: T1, updatedAt: hoursAgo(30) },
      { state: 'succeeded', tenantId: T1, updatedAt: hoursAgo(40) },
      { state: 'failed', tenantId: T1, updatedAt: hoursAgo(30) },
      { state: 'dead', tenantId: T1, updatedAt: hoursAgo(50) },
      { state: 'succeeded', tenantId: T2, updatedAt: hoursAgo(1) },
    ];
    for (const [i, j] of ended.entries()) await insertJob(db, { id: `0190f0f0-0000-7000-8000-0000000000c${i}`, ...j });
    const figures = (await (await t.call(VIEWER.userId, `${BASE}/figures`)).json()) as QueueFiguresView;
    // The seeded dead job ended at the database time, so it counts in the last 24 hours.
    expect(figures).toEqual({ hours: 24, queued: 1, running: 1, waiting: 1, current: { succeeded: 1, failed: 0, dead: 1 }, prior: { succeeded: 2, failed: 1, dead: 0 } });
    expect((await t.call(OUTSIDER.userId, `${BASE}/figures`)).status).toBe(403);
  });
});

describe('GET /v1/console/queue/jobs/:id', () => {
  it('opens a job with its effects and marks the escalated effect', async () => {
    const job = (await (await t.call(VIEWER.userId, `${BASE}/jobs/${J.waiting}`)).json()) as QueueJobView;
    expect(job.state).toBe('waiting');
    expect(job.effects.map((e) => [e.id, e.state, e.escalated, e.result])).toEqual([
      [E.confirmed, 'confirmed', false, { fileId: 'f1' }],
      [E.uncertain, 'uncertain', true, null],
    ]);
  });

  it('answers 404 for a job of another tenant', async () => {
    const res = await t.call(VIEWER.userId, `${BASE}/jobs/${J.other}`);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'console.queue.job.not-found' } });
  });
});

describe('POST /v1/console/queue/jobs/:id/<action>', () => {
  it('pauses a queued job and resumes it to its state before', async () => {
    const paused = await t.call(VIEWER.userId, `${BASE}/jobs/${J.queued}/pause`, json('POST', { reason: 'provider outage' }));
    expect(await paused.json()).toEqual({ id: J.queued, state: 'paused', cancelRequested: false });
    expect(await jobColumns(J.queued)).toMatchObject({ state: 'paused', paused_from: 'queued' });
    await t.call(VIEWER.userId, `${BASE}/jobs/${J.queued}/resume`, json('POST', {}));
    expect(await jobColumns(J.queued)).toMatchObject({ state: 'queued', paused_from: null });
    const rows = await auditRows('queue.job');
    expect(rows.map((r) => [r.action, r.entityId, r.actorId])).toEqual([
      ['queue.job.resume', J.queued, VIEWER.userId],
      ['queue.job.pause', J.queued, VIEWER.userId],
    ]);
    expect(rows[1]?.reason).toBe('provider outage');
  });

  it('cancels a queued job and asks a running job to stop', async () => {
    await t.call(VIEWER.userId, `${BASE}/jobs/${J.queued}/cancel`, json('POST', {}));
    expect(await jobColumns(J.queued)).toMatchObject({ state: 'cancelled' });
    const res = await t.call(VIEWER.userId, `${BASE}/jobs/${J.running}/cancel`, json('POST', {}));
    expect(await res.json()).toEqual({ id: J.running, state: 'running', cancelRequested: true });
    expect((await jobColumns(J.running)).cancel_requested_at).not.toBeNull();
  });

  it('resumes the notify event of a cancelled job and wakes its waiter', async () => {
    const db = t.app.get(DB);
    await insertJob(db, { id: NOTIFY.job, tenantId: T1, notify: NOTIFY.event });
    await insertJob(db, { id: NOTIFY.waiter, tenantId: T1, state: 'waiting', leaseOwner: NOTIFY.event, generation: 2 });
    const res = await t.call(VIEWER.userId, `${BASE}/jobs/${NOTIFY.job}/cancel`, json('POST', {}));
    expect(await res.json()).toEqual({ id: NOTIFY.job, state: 'cancelled', cancelRequested: false });
    expect(await jobColumns(NOTIFY.waiter)).toMatchObject({ state: 'queued', lease_owner: null, generation: 3 });
    expect(wakes).toEqual([{ id: NOTIFY.waiter, generation: 3 }]);
  });

  it('keeps the notify event of a running job at a cancel request', async () => {
    const db = t.app.get(DB);
    await insertJob(db, { id: NOTIFY.job, tenantId: T1, state: 'running', leaseOwner: 'w1', notify: NOTIFY.event });
    await insertJob(db, { id: NOTIFY.waiter, tenantId: T1, state: 'waiting', leaseOwner: NOTIFY.event, generation: 2 });
    const res = await t.call(VIEWER.userId, `${BASE}/jobs/${NOTIFY.job}/cancel`, json('POST', {}));
    expect(await res.json()).toEqual({ id: NOTIFY.job, state: 'running', cancelRequested: true });
    expect(await jobColumns(NOTIFY.waiter)).toMatchObject({ state: 'waiting', lease_owner: NOTIFY.event, generation: 2 });
    expect(wakes).toEqual([]);
  });

  it('replays a dead job with its attempts and lease losses reset and a new generation', async () => {
    await t.call(VIEWER.userId, `${BASE}/jobs/${J.dead}/replay`, json('POST', {}));
    expect(await jobColumns(J.dead)).toMatchObject({ state: 'queued', attempts: 0, last_error: null, lease_losses: 0, generation: 5 });
    expect(wakes).toEqual([{ id: J.dead, generation: 5 }]);
  });

  it('resumes a paused queued job with a new generation and a wake', async () => {
    await t.call(VIEWER.userId, `${BASE}/jobs/${J.queued}/pause`, json('POST', {}));
    await t.call(VIEWER.userId, `${BASE}/jobs/${J.queued}/resume`, json('POST', {}));
    expect(await jobColumns(J.queued)).toMatchObject({ state: 'queued', generation: 1, lease_owner: null });
    expect(wakes).toEqual([{ id: J.queued, generation: 1 }]);
  });

  it('resumes a paused waiting job to its wait with no wake', async () => {
    await t.call(VIEWER.userId, `${BASE}/jobs/${J.waiting}/pause`, json('POST', {}));
    await t.call(VIEWER.userId, `${BASE}/jobs/${J.waiting}/resume`, json('POST', {}));
    expect(await jobColumns(J.waiting)).toMatchObject({ state: 'waiting', paused_from: null, lease_owner: `effect.settled:${E.uncertain}`, generation: 0 });
    expect(wakes).toEqual([]);
  });

  it('releases a job that a lease loss held and writes the audit row', async () => {
    await insertJob(t.app.get(DB), { id: HELD, tenantId: T1, state: 'waiting', leaseOwner: `job.held:${HELD}`, leaseLosses: 1, generation: 2 });
    const res = await t.call(VIEWER.userId, `${BASE}/jobs/${HELD}/release`, json('POST', { reason: 'worker host replaced' }));
    expect(await res.json()).toEqual({ id: HELD, state: 'queued', cancelRequested: false });
    expect(await jobColumns(HELD)).toMatchObject({ state: 'queued', lease_owner: null, lease_losses: 1, generation: 3 });
    expect(wakes).toEqual([{ id: HELD, generation: 3 }]);
    const [row] = await auditRows('queue.job');
    expect([row?.action, row?.entityId, row?.reason, row?.before, row?.after]).toEqual([
      'queue.job.release',
      HELD,
      'worker host replaced',
      { state: 'waiting' },
      { state: 'queued', cancelRequested: false },
    ]);
  });

  it('refuses to release a job that waits on an effect with 409', async () => {
    const res = await t.call(VIEWER.userId, `${BASE}/jobs/${J.waiting}/release`, json('POST', {}));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: 'queue.job.state' } });
    expect(await jobColumns(J.waiting)).toMatchObject({ state: 'waiting', lease_owner: `effect.settled:${E.uncertain}` });
  });

  it('refuses an action that the job state does not take with 409', async () => {
    const res = await t.call(VIEWER.userId, `${BASE}/jobs/${J.queued}/replay`, json('POST', {}));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: 'queue.job.state' } });
    expect(await auditRows('queue.job')).toEqual([]);
  });

  it('refuses an action on a system job without console.queue.system', async () => {
    const res = await t.call(VIEWER.userId, `${BASE}/jobs/${J.system}/pause`, json('POST', {}));
    expect(res.status).toBe(404);
    expect(await jobColumns(J.system)).toMatchObject({ state: 'queued' });
  });

  it('refuses the actions without console.queue.write', async () => {
    const res = await t.call(OUTSIDER.userId, `${BASE}/jobs/${J.queued}/cancel`, json('POST', {}));
    expect(res.status).toBe(403);
  });
});

describe('POST /v1/console/queue/effects/:id/decide', () => {
  it('confirms an uncertain effect with its result and resumes the waiting job', async () => {
    const res = await t.call(VIEWER.userId, `${BASE}/effects/${E.uncertain}/decide`, json('POST', { decision: 'confirmed', reason: 'report is delivered', result: { reportId: 'p9' } }));
    expect(await res.json()).toEqual({ id: E.uncertain, state: 'confirmed', resumed: [J.waiting] });
    const job = (await (await t.call(VIEWER.userId, `${BASE}/jobs/${J.waiting}`)).json()) as QueueJobView;
    expect(job.state).toBe('queued');
    expect(job.effects.find((e) => e.id === E.uncertain)).toMatchObject({ state: 'confirmed', result: { reportId: 'p9' }, escalated: false });
    const [row] = await auditRows('queue.effect');
    expect([row?.action, row?.entityId, row?.reason, row?.meta]).toEqual(['queue.effect.decide', E.uncertain, 'report is delivered', { name: 'report.upload', jobId: J.waiting, resumed: [J.waiting] }]);
  });

  it('wakes the resumed job with its new generation after the decision', async () => {
    await t.call(VIEWER.userId, `${BASE}/effects/${E.uncertain}/decide`, json('POST', { decision: 'failed', reason: 'not sent' }));
    expect(await jobColumns(J.waiting)).toMatchObject({ state: 'queued', lease_owner: null, generation: 1 });
    expect(wakes).toEqual([{ id: J.waiting, generation: 1 }]);
  });

  it('queues a paused waiting job at its resume after the decision', async () => {
    await t.call(VIEWER.userId, `${BASE}/jobs/${J.waiting}/pause`, json('POST', {}));
    const res = await t.call(VIEWER.userId, `${BASE}/effects/${E.uncertain}/decide`, json('POST', { decision: 'failed', reason: 'not sent' }));
    expect(await res.json()).toEqual({ id: E.uncertain, state: 'failed', resumed: [J.waiting] });
    expect(await jobColumns(J.waiting)).toMatchObject({ state: 'paused', paused_from: 'queued', lease_owner: null });
    expect(wakes).toEqual([]);
    await t.call(VIEWER.userId, `${BASE}/jobs/${J.waiting}/resume`, json('POST', {}));
    expect(await jobColumns(J.waiting)).toMatchObject({ state: 'queued', generation: 1 });
  });

  it('refuses a second decision on a settled effect with 409', async () => {
    await t.call(VIEWER.userId, `${BASE}/effects/${E.uncertain}/decide`, json('POST', { decision: 'failed', reason: 'not sent' }));
    const res = await t.call(VIEWER.userId, `${BASE}/effects/${E.uncertain}/decide`, json('POST', { decision: 'confirmed', reason: 'again' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: 'queue.effect.state' } });
  });

  it('refuses a result over config key console.queue.resultMaxBytes', async () => {
    await t.close();
    await start({ console: { queue: { resultMaxBytes: 16 } } });
    const res = await t.call(VIEWER.userId, `${BASE}/effects/${E.uncertain}/decide`, json('POST', { decision: 'confirmed', reason: 'post is live', result: { postId: 'p9-longer-than-16' } }));
    expect(await res.json()).toMatchObject({ error: { code: 'console.queue.result.size' } });
    expect(await jobColumns(J.waiting)).toMatchObject({ state: 'waiting' });
  });

  it('refuses a decision without a reason', async () => {
    const res = await t.call(VIEWER.userId, `${BASE}/effects/${E.uncertain}/decide`, json('POST', { decision: 'failed', reason: ' ' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'api.input.invalid' } });
  });
});

describe('GET /v1/console/queue/effects/escalated', () => {
  beforeEach(async () => {
    const db = t.app.get(DB);
    await insertEffect(db, { id: E.checking, jobId: J.running, key: 'report-2', state: 'uncertain', nextCheckAt: '2026-11-16T11:00:00Z' });
    await insertEffect(db, { id: E.orphan, jobId: null, name: 'mail.send', key: 'event-1', state: 'uncertain', createdAt: '2000-01-01T00:00:00Z' });
    await insertEffect(db, { id: E.other, jobId: J.other, key: 'report-3', state: 'uncertain' });
    await insertEffect(db, { id: E.late, jobId: J.running, key: 'report-4', state: 'uncertain', createdAt: '2099-01-01T00:00:00Z' });
  });

  const escalated = async (user: string): Promise<EscalatedEffectPageView> => (await (await t.call(user, `${BASE}/effects/escalated`)).json()) as EscalatedEffectPageView;

  it('lists the uncertain effects with no check planned across the jobs of the tenant', async () => {
    const page = await escalated(VIEWER.userId);
    expect(page.total).toBe(2);
    expect(page.rows.map((r) => [r.id, r.jobId, r.jobKind, r.jobState, r.escalated])).toEqual([
      [E.uncertain, J.waiting, 'report.send', 'waiting', true],
      [E.late, J.running, 'report.send', 'running', true],
    ]);
  });

  it('adds the effects with no job for an operator with console.queue.system', async () => {
    const page = await escalated(OWNER.userId);
    expect(page.rows.map((r) => [r.id, r.jobKind, r.jobState])).toEqual([
      [E.orphan, null, null],
      [E.uncertain, 'report.send', 'waiting'],
      [E.late, 'report.send', 'running'],
    ]);
  });

  it('refuses the list without console.queue.read', async () => {
    expect((await t.call(OUTSIDER.userId, `${BASE}/effects/escalated`)).status).toBe(403);
  });
});
