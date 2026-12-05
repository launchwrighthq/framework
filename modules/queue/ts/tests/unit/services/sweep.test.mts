import type { Db } from '@launchwrighthq/db';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeQueueDriver, type LeaseLossPolicy, type LostLease, PostgresQueueDriver } from '../../../src/index.mts';
import { createQueueTestDb } from '../../../src/testing/index.mts';

interface Row {
  state: string;
  attempts: number;
  leaseLosses: number;
  leaseOwner: string | null;
  lastError: string | null;
}

interface Subject {
  driver: PostgresQueueDriver | FakeQueueDriver;
  clock: FakeClock;
  row(id: string): Promise<Row | undefined>;
}

let shared: Promise<Db> | undefined;

const subjects: Array<[string, () => Promise<Subject>]> = [
  [
    'postgres',
    async () => {
      shared ??= createQueueTestDb();
      const db = await shared;
      const clock = fakeClock();
      const driver = new PostgresQueueDriver(db, 'postgres', undefined, clock);
      return { driver, clock, row: (id) => driver.get(id) };
    },
  ],
  [
    'fake',
    async () => {
      const clock = fakeClock();
      const driver = new FakeQueueDriver({ clock });
      return { driver, clock, row: async (id) => driver.jobs.get(id) };
    },
  ],
];

let KIND = 'test.lease';

/** Claims the job with a lease of 1 s and lets the lease end. */
async function loseLease(s: Subject): Promise<void> {
  expect(await s.driver.claim([KIND], 'w1', 1_000, 1)).toHaveLength(1);
  await s.clock.advance(1_001);
}

afterAll(async () => {
  await (await shared)?.close();
});

describe.each(subjects)('sweep on the %s driver', (_name, make) => {
  beforeEach(() => {
    KIND = `test.l${randomUUID().replaceAll('-', '').slice(0, 10)}`;
  });

  it('gives the attempt back and adds 1 to lease_losses on each loss', async () => {
    const s = await make();
    const id = await s.driver.enqueue({ kind: KIND, payload: {}, tenantId: null });
    await loseLease(s);
    expect(await s.driver.sweep()).toBe(1);
    expect(await s.row(id)).toMatchObject({ state: 'queued', attempts: 0, leaseLosses: 1, lastError: 'lease expired' });
    await loseLease(s);
    await s.driver.sweep();
    expect(await s.row(id)).toMatchObject({ state: 'queued', attempts: 0, leaseLosses: 2 });
  });

  it('moves the job to dead at the third loss', async () => {
    const s = await make();
    const id = await s.driver.enqueue({ kind: KIND, payload: {}, tenantId: null });
    for (let i = 0; i < 3; i++) {
      await loseLease(s);
      await s.driver.sweep();
    }
    expect(await s.row(id)).toMatchObject({ state: 'dead', leaseLosses: 3, lastError: 'lease lost 3 times' });
  });

  it('holds a job of policy hold until an operator resumes job.held', async () => {
    const s = await make();
    const id = await s.driver.enqueue({ kind: KIND, payload: {}, tenantId: null });
    await loseLease(s);
    await s.driver.sweep(new Map<string, LeaseLossPolicy>([[KIND, { mode: 'hold', maxLosses: 3 }]]));
    expect(await s.row(id)).toMatchObject({ state: 'waiting', attempts: 0, leaseLosses: 1, leaseOwner: `job.held:${id}` });
    expect(await s.driver.resume(`job.held:${id}`)).toBe(1);
    expect((await s.row(id))?.state).toBe('queued');
  });

  it('moves a job of policy fail to dead at the first loss', async () => {
    const s = await make();
    const id = await s.driver.enqueue({ kind: KIND, payload: {}, tenantId: null });
    await loseLease(s);
    await s.driver.sweep(new Map<string, LeaseLossPolicy>([[KIND, { mode: 'fail', maxLosses: 3 }]]));
    expect(await s.row(id)).toMatchObject({ state: 'dead', leaseLosses: 1, lastError: 'lease expired' });
  });

  it('makes a submitted reconcile effect uncertain and the job wait for it, whatever the lease loss policy', async () => {
    const s = await make();
    const id = await s.driver.enqueue({ kind: KIND, payload: {}, tenantId: null });
    expect(await s.driver.claim([KIND], 'w1', 1_000, 1)).toHaveLength(1);
    const effect = await s.driver.effects.submit({
      id: randomUUID(),
      jobId: id,
      owner: 'w1',
      name: 'test.post',
      key: 'k-1',
      policy: 'reconcile',
      payload: {},
      allowed: ['reserved', 'failed'],
    });
    expect(effect?.state).toBe('submitted');
    await s.clock.advance(1_001);
    await s.driver.sweep(new Map<string, LeaseLossPolicy>([[KIND, { mode: 'fail', maxLosses: 3 }]]));
    expect(await s.driver.effects.row(effect?.id as string)).toMatchObject({ state: 'uncertain', lastError: 'lease expired' });
    expect(await s.row(id)).toMatchObject({ state: 'waiting', attempts: 0, leaseLosses: 1, leaseOwner: `effect.settled:${effect?.id}` });
  });

  it('lets the job of an idempotent effect follow its lease loss policy, and not wait for the effect', async () => {
    const s = await make();
    const id = await s.driver.enqueue({ kind: KIND, payload: {}, tenantId: null });
    expect(await s.driver.claim([KIND], 'w1', 1_000, 1)).toHaveLength(1);
    const effect = await s.driver.effects.submit({ id: randomUUID(), jobId: id, owner: 'w1', name: 'test.mail', key: 'k-2', policy: 'idempotent', payload: {}, allowed: ['reserved', 'failed'] });
    await s.clock.advance(1_001);
    await s.driver.sweep(new Map<string, LeaseLossPolicy>([[KIND, { mode: 'retry', maxLosses: 3 }]]));
    expect(await s.driver.effects.row(effect?.id as string)).toMatchObject({ state: 'uncertain', nextCheckAt: null });
    expect(await s.row(id)).toMatchObject({ state: 'queued', attempts: 0, leaseLosses: 1, leaseOwner: null });
    expect((await s.driver.effects.escalated(100)).map((e) => e.id)).not.toContain(effect?.id);
  });

  it('leaves the lease of a kind that the policies do not name to the worker that registers it', async () => {
    const s = await make();
    const id = await s.driver.enqueue({ kind: KIND, payload: {}, tenantId: null });
    await loseLease(s);
    await s.driver.sweep(new Map<string, LeaseLossPolicy>([['test.other_kind', { mode: 'retry', maxLosses: 3 }]]));
    expect(await s.row(id)).toMatchObject({ state: 'running', leaseLosses: 0 });
    await s.driver.sweep(new Map<string, LeaseLossPolicy>([[KIND, { mode: 'fail', maxLosses: 3 }]]));
    expect(await s.row(id)).toMatchObject({ state: 'dead', leaseLosses: 1 });
  });

  it('calls the lease lost hook once per lost lease with the job after the change', async () => {
    const s = await make();
    const tenant = randomUUID();
    const id = await s.driver.enqueue({ kind: KIND, payload: { binding: 'b-7' }, tenantId: tenant });
    await loseLease(s);
    const lost: LostLease[] = [];
    await s.driver.sweep(new Map<string, LeaseLossPolicy>([[KIND, { mode: 'hold', maxLosses: 3 }]]), (job) => {
      lost.push(job);
    });
    expect(lost).toEqual([{ id, kind: KIND, payload: { binding: 'b-7' }, tenantId: tenant, state: 'waiting', leaseLosses: 1, owner: 'w1' }]);
    await s.driver.sweep(undefined, (job) => {
      lost.push(job);
    });
    expect(lost).toHaveLength(1);
  });

  it('queues a waiting job whose wait ended', async () => {
    const s = await make();
    const id = await s.driver.enqueue({ kind: KIND, payload: {}, tenantId: null });
    await s.driver.claim([KIND], 'w1', 60_000, 1);
    await s.driver.suspend(id, 'gpu.done:1', new Date(s.clock.now() + 1_000), 'w1');
    expect(await s.row(id)).toMatchObject({ state: 'waiting', attempts: 0, leaseOwner: 'gpu.done:1' });
    await s.clock.advance(1_001);
    await s.driver.sweep();
    expect((await s.row(id))?.state).toBe('queued');
  });
});
