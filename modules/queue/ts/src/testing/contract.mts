import { randomUUID } from 'node:crypto';
import { asTenant } from '@launchwrighthq/db';
import { type Clock, createContainer, LaunchwrightError, moduleFixture, systemClock, z } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { type ClaimedJob, jobDedupeKey, QUEUE_SPEC_VERSION, type QueueDriver } from '../drivers/queue/contract.mts';
import { QueueManager } from '../services/manager.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const OTHER_TENANT = '0190f0f0-0000-7000-8000-0000000000bb';

/** The clock of the driver: its own clock, else the system clock. */
export function clockOf(d: QueueDriver): Clock {
  return d.clock ?? systemClock;
}

/**
 * Lets `ms` pass for the driver. A fake clock (one with `advance`) moves at once, so the case
 * waits no real time. The system clock sleeps.
 */
export async function pause(d: QueueDriver, ms: number): Promise<void> {
  const clock = clockOf(d) as Clock & { advance?: (ms: number) => Promise<void> };
  if (clock.advance) await clock.advance(ms);
  else await clock.sleep(ms);
}

/** A job kind that no other case uses, so cases can share one queue. */
export function kind(): string {
  return `contract.k${randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

/** Claims until `want` jobs come back or `timeoutMs` passes. It sweeps between tries, because some brokers deliver late. */
export async function claimUntil(d: QueueDriver, kinds: string[], want: number, opts: { owner?: string; leaseMs?: number; timeoutMs?: number } = {}): Promise<ClaimedJob[]> {
  const out: ClaimedJob[] = [];
  const end = clockOf(d).now() + (opts.timeoutMs ?? 2000);
  for (;;) {
    out.push(...(await d.claim(kinds, opts.owner ?? 'w1', opts.leaseMs ?? 5000, want - out.length)));
    if (out.length >= want || clockOf(d).now() > end) return out;
    await d.sweep?.();
    await pause(d, 50);
  }
}

export async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return (err as LaunchwrightError).code;
}

/**
 * The contract suite of the `queue` driver kind. Every queue driver runs it, `fake` included.
 * Cases that need a capability check the refusal when the driver lacks it.
 * A project runs it on its own driver with `runContract(queueContract, () => new MyDriver())`.
 */
export const queueContract = defineContract<QueueDriver>('queue', QUEUE_SPEC_VERSION, [
  {
    name: 'enqueue returns an id, and claim returns the job with attempts 1',
    async run(d) {
      const k = kind();
      const payload = { text: 'hi', n: 2, list: [1, { deep: true }], none: null };
      const id = await d.enqueue({ kind: k, payload, tenantId: TENANT });
      expect(typeof id).toBe('string');
      const [job, ...rest] = await claimUntil(d, [k], 1);
      expect(rest).toEqual([]);
      expect(job).toMatchObject({ id, kind: k, payload, tenantId: TENANT, attempts: 1, maxAttempts: 5, lastError: null });
      expect(job?.runAt).toBeInstanceOf(Date);
      await d.complete(id);
    },
  },
  {
    name: 'a system job has no tenant',
    async run(d) {
      const k = kind();
      await d.enqueue({ kind: k, payload: {}, tenantId: null });
      const [job] = await claimUntil(d, [k], 1);
      expect(job?.tenantId).toBeNull();
      await d.complete(job?.id as string);
    },
  },
  {
    name: 'a claimed job is not claimed again while its lease runs',
    async run(d) {
      const k = kind();
      await d.enqueue({ kind: k, payload: {}, tenantId: null });
      const [job] = await claimUntil(d, [k], 1, { owner: 'w1' });
      expect(job).toBeDefined();
      await d.sweep?.();
      expect(await d.claim([k], 'w2', 5000, 10)).toEqual([]);
      await d.complete(job?.id as string, 'w1');
    },
  },
  {
    name: 'claim takes only the given kinds and at most limit jobs',
    async run(d) {
      const a = kind();
      const b = kind();
      for (let i = 0; i < 3; i++) await d.enqueue({ kind: a, payload: { i }, tenantId: null });
      const other = await d.enqueue({ kind: b, payload: {}, tenantId: null });
      const first = await claimUntil(d, [a], 2);
      expect(first).toHaveLength(2);
      expect(first.every((j) => j.kind === a)).toBe(true);
      const rest = await claimUntil(d, [a], 1);
      expect(rest).toHaveLength(1);
      expect(await d.claim([a], 'w1', 5000, 10)).toEqual([]);
      for (const j of [...first, ...rest]) await d.complete(j.id);
      const [bJob] = await claimUntil(d, [b], 1);
      expect(bJob?.id).toBe(other);
      await d.complete(other);
    },
  },
  {
    name: 'complete ends the job, and a second complete fails with queue.job.state',
    async run(d) {
      const k = kind();
      const id = await d.enqueue({ kind: k, payload: {}, tenantId: null });
      await claimUntil(d, [k], 1);
      await d.complete(id);
      expect(await codeOf(d.complete(id))).toBe('queue.job.state');
      await pause(d, 100);
      await d.sweep?.();
      expect(await d.claim([k], 'w1', 5000, 10)).toEqual([]);
    },
  },
  {
    name: 'complete, fail and heartbeat with another owner fail with queue.job.state',
    async run(d) {
      const k = kind();
      const id = await d.enqueue({ kind: k, payload: {}, tenantId: null });
      await claimUntil(d, [k], 1, { owner: 'w1' });
      expect(await codeOf(d.complete(id, 'w2'))).toBe('queue.job.state');
      expect(await codeOf(d.fail(id, 'Error: x', undefined, 'w2'))).toBe('queue.job.state');
      expect(await codeOf(d.heartbeat(id, 5000, 'w2'))).toBe('queue.job.state');
      await d.complete(id, 'w1');
    },
  },
  {
    name: 'fail with a retry time makes the job due again with attempts 2 and the last error set',
    async run(d) {
      const k = kind();
      const id = await d.enqueue({ kind: k, payload: { a: 1 }, tenantId: TENANT });
      await claimUntil(d, [k], 1);
      await d.fail(id, 'Error: boom', clockOf(d).date());
      const [again] = await claimUntil(d, [k], 1, { timeoutMs: 3000 });
      expect(again).toMatchObject({ id, kind: k, payload: { a: 1 }, tenantId: TENANT, attempts: 2, lastError: 'Error: boom' });
      await d.complete(id);
    },
  },
  {
    name: 'fail without a retry time makes the job dead with the last error',
    async run(d) {
      const k = kind();
      const id = await d.enqueue({ kind: k, payload: { b: 2 }, tenantId: null });
      await claimUntil(d, [k], 1);
      await d.fail(id, 'PermanentJobError: no');
      await pause(d, 100);
      await d.sweep?.();
      expect(await d.claim([k], 'w1', 5000, 10)).toEqual([]);
      if (d.supports('deadLetter')) {
        const dead = (await d.deadLetters?.(1000)) ?? [];
        expect(dead.find((j) => j.id === id)).toMatchObject({ id, kind: k, payload: { b: 2 }, lastError: 'PermanentJobError: no', attempts: 1 });
      }
    },
  },
  {
    name: 'fail with a retry time on the last attempt makes the job dead',
    async run(d) {
      const k = kind();
      const id = await d.enqueue({ kind: k, payload: {}, tenantId: null, maxAttempts: 2 });
      await claimUntil(d, [k], 1);
      await d.fail(id, 'Error: one', clockOf(d).date());
      const [second] = await claimUntil(d, [k], 1, { timeoutMs: 3000 });
      expect(second?.attempts).toBe(2);
      expect(second?.maxAttempts).toBe(2);
      await d.fail(id, 'Error: two', clockOf(d).date());
      await pause(d, 200);
      await d.sweep?.();
      expect(await d.claim([k], 'w1', 5000, 10)).toEqual([]);
      if (d.supports('deadLetter')) {
        const dead = (await d.deadLetters?.(1000)) ?? [];
        expect(dead.find((j) => j.id === id)).toMatchObject({ lastError: 'Error: two', attempts: 2 });
      }
    },
  },
  {
    name: 'a job whose lease ends is claimed again with attempts 2',
    async run(d) {
      const k = kind();
      const id = await d.enqueue({ kind: k, payload: {}, tenantId: null });
      await claimUntil(d, [k], 1, { owner: 'w1', leaseMs: 1000 });
      await pause(d, 1100);
      const [again] = await claimUntil(d, [k], 1, { owner: 'w2', timeoutMs: 4000 });
      // The name is the one of fixtures/contract/queue.cases.json. A driver with lease losses gives the attempt back, so it claims with attempts 1.
      expect(again).toMatchObject(again?.leaseLosses === undefined ? { id, attempts: 2 } : { id, attempts: 1, leaseLosses: 1 });
      expect(await codeOf(d.complete(id, 'w1'))).toBe('queue.job.state');
      await d.complete(id, 'w2');
    },
  },
  {
    name: 'heartbeat keeps the lease',
    async run(d) {
      const k = kind();
      const id = await d.enqueue({ kind: k, payload: {}, tenantId: null });
      // The lease has 1.5 s of slack before the heartbeat, and the check comes after the first lease ends.
      await claimUntil(d, [k], 1, { owner: 'w1', leaseMs: 2000 });
      await pause(d, 500);
      await d.heartbeat(id, 5000, 'w1');
      await pause(d, 1700);
      await d.sweep?.();
      expect(await d.claim([k], 'w2', 5000, 10)).toEqual([]);
      await d.complete(id, 'w1');
    },
  },
  {
    name: 'a job with a run time in the future waits, or the driver refuses it without delay',
    async run(d) {
      const k = kind();
      const later = new Date(clockOf(d).now() + Math.min(3_600_000, d.maxDelayMs ?? 3_600_000));
      if (!d.supports('delay')) {
        expect(await codeOf(d.enqueue({ kind: k, payload: {}, tenantId: null, runAt: later }))).toBe('queue.capability');
        return;
      }
      // The waiting job is due in one hour (or the driver's longest delay), so a slow host cannot make it due before the claim.
      await d.enqueue({ kind: k, payload: {}, tenantId: null, runAt: later });
      expect(await d.claim([k], 'w1', 5000, 10)).toEqual([]);
      const id = await d.enqueue({ kind: k, payload: {}, tenantId: null, runAt: new Date(clockOf(d).now() + 1500) });
      await pause(d, 1600);
      const [job] = await claimUntil(d, [k], 1, { timeoutMs: 3000 });
      expect(job?.id).toBe(id);
      await d.complete(id);
      if (d.maxDelayMs !== undefined) {
        const far = new Date(clockOf(d).now() + d.maxDelayMs + 60_000);
        expect(await codeOf(d.enqueue({ kind: k, payload: {}, tenantId: null, runAt: far }))).toBe('queue.delay.max');
      }
    },
  },
  {
    name: 'a higher priority runs first, or the driver refuses a priority without the capability',
    async run(d) {
      const k = kind();
      if (!d.supports('priority')) {
        expect(await codeOf(d.enqueue({ kind: k, payload: {}, tenantId: null, priority: 5 }))).toBe('queue.capability');
        return;
      }
      const low = await d.enqueue({ kind: k, payload: {}, tenantId: null, priority: -1 });
      const mid = await d.enqueue({ kind: k, payload: {}, tenantId: null });
      const high = await d.enqueue({ kind: k, payload: {}, tenantId: null, priority: 10 });
      const order: string[] = [];
      for (let i = 0; i < 3; i++) {
        const [j] = await claimUntil(d, [k], 1);
        order.push(j?.id as string);
      }
      expect(order).toEqual([high, mid, low]);
      for (const id of order) await d.complete(id);
    },
  },
  {
    name: 'a dedupe key returns the live job, or the driver refuses it without dedupe',
    async run(d) {
      const k = kind();
      if (!d.supports('dedupe')) {
        if (!d.supports('exactlyOnceWindow')) expect(await codeOf(d.enqueue({ kind: k, payload: {}, tenantId: null, dedupeKey: 'x' }))).toBe('queue.capability');
        return;
      }
      const first = await d.enqueue({ kind: k, payload: { n: 1 }, tenantId: null, dedupeKey: 'order-7' });
      expect(await d.enqueue({ kind: k, payload: { n: 2 }, tenantId: null, dedupeKey: 'order-7' })).toBe(first);
      const other = await d.enqueue({ kind: k, payload: { n: 3 }, tenantId: null, dedupeKey: 'order-8' });
      expect(other).not.toBe(first);
      const claimed = await claimUntil(d, [k], 2);
      expect(claimed.map((j) => j.id).sort()).toEqual([first, other].sort());
      expect(await d.enqueue({ kind: k, payload: { n: 4 }, tenantId: null, dedupeKey: 'order-7' })).toBe(first);
      for (const j of claimed) await d.complete(j.id);
      const next = await d.enqueue({ kind: k, payload: { n: 5 }, tenantId: null, dedupeKey: 'order-7' });
      expect(next).not.toBe(first);
      const [job] = await claimUntil(d, [k], 1);
      await d.complete(job?.id as string);
    },
  },
  {
    name: 'a dedupe key belongs to its tenant, or the driver refuses it without dedupe',
    async run(d) {
      const k = kind();
      const send = (tenantId: string | null) => d.enqueue({ kind: k, payload: { tenantId }, tenantId, dedupeKey: 'daily' });
      if (!d.supports('dedupe') && !d.supports('exactlyOnceWindow')) {
        expect(await codeOf(send(TENANT))).toBe('queue.capability');
        return;
      }
      const owners = [TENANT, OTHER_TENANT, null];
      const ids: string[] = [];
      for (const owner of owners) ids.push(await send(owner));
      expect(new Set(ids).size).toBe(3);
      expect(await send(TENANT.toUpperCase())).toBe(ids[0]);
      const claimed = await claimUntil(d, [k], 3);
      expect(claimed).toHaveLength(3);
      for (const [i, owner] of owners.entries()) {
        expect(claimed.find((j) => j.id === ids[i])).toMatchObject({ tenantId: owner, payload: { tenantId: owner }, dedupeKey: jobDedupeKey(owner, 'daily') });
      }
      for (const j of claimed) await d.complete(j.id);
    },
  },
  {
    name: 'an enqueue that names no tenant stores the ambient tenant',
    async run(d) {
      const queue = new QueueManager({ default: 'contract' }, createContainer()).extend('contract', () => d);
      const def = { kind: kind(), schema: z.object({}), async handle() {} };
      const own = await asTenant(TENANT, () => queue.dispatch(def, {}));
      const system = await asTenant(TENANT, () => queue.dispatch(def, {}, { tenantId: null }));
      const claimed = await claimUntil(d, [def.kind], 2);
      expect(new Map(claimed.map((j) => [j.id, j.tenantId]))).toEqual(new Map([[own, TENANT], [system, null]]));
      for (const j of claimed) await d.complete(j.id);
    },
  },
  {
    name: 'an invalid kind, priority or payload fails with queue.enqueue.invalid',
    async run(d) {
      expect(await codeOf(d.enqueue({ kind: 'nodot', payload: {}, tenantId: null }))).toBe('queue.enqueue.invalid');
      expect(await codeOf(d.enqueue({ kind: kind(), payload: {}, tenantId: null, priority: 1.5 }))).toBe('queue.enqueue.invalid');
      expect(await codeOf(d.enqueue({ kind: kind(), payload: [1, 2], tenantId: null }))).toBe('queue.enqueue.invalid');
      expect(await codeOf(d.enqueue({ kind: kind(), payload: {}, tenantId: null, maxAttempts: 0 }))).toBe('queue.enqueue.invalid');
    },
  },
  {
    name: 'a wake claim with no kinds claims nothing and leaves the job queued',
    async run(d) {
      const k = kind();
      const id = await d.enqueue({ kind: k, payload: {}, tenantId: null });
      if (d.takeWake) expect(await d.takeWake([], [], 'w1', 5000, 0)).toBeNull();
      const one = (d as { claimOne?: (id: string, generation: number, kinds: string[], owner: string, leaseMs: number) => Promise<ClaimedJob | null> }).claimOne;
      if (one) expect(await one.call(d, id, 0, [], 'w1', 5000)).toBeNull();
      const [job] = await claimUntil(d, [k], 1);
      expect(job).toMatchObject({ id, attempts: 1 });
      await d.complete(id);
    },
  },
  {
    name: 'a wake of a kind that the claim leaves out stays for a worker of that kind',
    async run(d) {
      const [mine, other] = [kind(), kind()];
      const id = await d.enqueue({ kind: other, payload: {}, tenantId: null });
      if (d.takeWake) {
        // More rounds than the delivery limit of a broker: a wake that goes back is a new message.
        for (let round = 0; round < 8; round++) expect(await d.takeWake([], [mine], 'w1', 5000, 0)).toBeNull();
        expect(await d.takeWake([], [other], 'w2', 5000, 0)).toMatchObject({ id, attempts: 1 });
      } else {
        expect(await d.claim([mine], 'w1', 5000, 1)).toEqual([]);
        expect(await claimUntil(d, [other], 1, { owner: 'w2' })).toMatchObject([{ id }]);
      }
      await d.complete(id);
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/queue.cases.json') });
