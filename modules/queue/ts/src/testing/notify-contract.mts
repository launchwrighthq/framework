// The contract suite of `notify`: the end of a job resumes its event. A driver without the
// capability refuses `notify` with `queue.capability` in each case.
import { randomUUID } from 'node:crypto';
import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { QUEUE_SPEC_VERSION, type QueueDriver } from '../drivers/queue/contract.mts';
import { claimUntil, codeOf, kind, pause } from './contract.mts';

/** A job of a case: its kind and its id. */
interface CaseJob {
  kind: string;
  id: string;
}

/** A unique event name, so cases can share one queue. */
function event(): string {
  return `contract.done:${randomUUID()}`;
}

/** True when the driver has `notify`; else checks that it refuses a `notify` event. */
async function notifies(d: QueueDriver): Promise<boolean> {
  if (d.supports('notify')) return true;
  expect(await codeOf(d.enqueue({ kind: kind(), payload: {}, tenantId: null, notify: event() }))).toBe('queue.capability');
  return false;
}

/** A job that suspends on `name`, and is not claimable until a resume. */
async function waiter(d: QueueDriver, name: string): Promise<CaseJob> {
  const k = kind();
  const id = await d.enqueue({ kind: k, payload: {}, tenantId: null });
  await claimUntil(d, [k], 1, { owner: 'waiter' });
  await d.suspend?.(id, name, null, 'waiter');
  return { kind: k, id };
}

/** Checks that the waiter is claimable now, and completes it. */
async function woken(d: QueueDriver, w: CaseJob): Promise<void> {
  const [job] = await claimUntil(d, [w.kind], 1);
  expect(job?.id).toBe(w.id);
  await d.complete(w.id);
}

/** Enqueues a job with `notify` and claims it as `w1`. */
async function notifying(d: QueueDriver, name: string, opts: { maxAttempts?: number; leaseMs?: number } = {}): Promise<CaseJob> {
  const k = kind();
  const id = await d.enqueue({ kind: k, payload: {}, tenantId: null, notify: name, ...(opts.maxAttempts ? { maxAttempts: opts.maxAttempts } : {}) });
  await claimUntil(d, [k], 1, { owner: 'w1', ...(opts.leaseMs ? { leaseMs: opts.leaseMs } : {}) });
  return { kind: k, id };
}

export const queueNotifyContract = defineContract<QueueDriver>(
  'queue.notify',
  QUEUE_SPEC_VERSION,
  [
    {
      name: 'a job with notify resumes the waiter of its event when it succeeds',
      async run(d) {
        if (!(await notifies(d))) return;
        const name = event();
        const w = await waiter(d, name);
        const job = await notifying(d, name);
        expect(await d.claim([w.kind], 'w1', 5000, 10)).toEqual([]);
        await d.complete(job.id, 'w1');
        await woken(d, w);
      },
    },
    {
      name: 'a job with notify resumes the waiter of its event when it goes dead',
      async run(d) {
        if (!(await notifies(d))) return;
        const name = event();
        const w = await waiter(d, name);
        const job = await notifying(d, name, { maxAttempts: 1 });
        await d.fail(job.id, 'Error: boom', undefined, 'w1');
        await woken(d, w);
      },
    },
    {
      name: 'a job with notify resumes the waiter when the lease sweep makes it dead',
      async run(d) {
        if (!(await notifies(d))) return;
        const name = event();
        const w = await waiter(d, name);
        const job = await notifying(d, name, { leaseMs: 100 });
        await pause(d, 200);
        await d.sweep?.(new Map([[job.kind, { mode: 'fail', maxLosses: 3 }]]));
        await woken(d, w);
      },
    },
    {
      name: 'an operator cancel of a queued job with notify resumes the waiter',
      async run(d) {
        if (!(await notifies(d))) return;
        const cancel = (d as QueueDriver & { cancel?: (id: string) => Promise<string> }).cancel?.bind(d);
        if (cancel === undefined) return;
        const name = event();
        const w = await waiter(d, name);
        const id = await d.enqueue({ kind: kind(), payload: {}, tenantId: null, notify: name });
        expect(await cancel(id)).toBe('cancelled');
        await woken(d, w);
      },
    },
    {
      name: 'a job that ends before the wait keeps its event for the wait',
      async run(d) {
        if (!(await notifies(d))) return;
        const name = event();
        await d.complete((await notifying(d, name)).id, 'w1');
        await woken(d, await waiter(d, name));
      },
    },
    {
      name: 'a failed job with an attempt left does not resume its event',
      async run(d) {
        if (!(await notifies(d))) return;
        const name = event();
        const w = await waiter(d, name);
        const job = await notifying(d, name, { maxAttempts: 3 });
        await d.fail(job.id, 'Error: once', new Date(0), 'w1');
        expect(await d.claim([w.kind], 'w1', 5000, 10)).toEqual([]);
        // The retry ends the job, so the waiter wakes only then.
        await woken(d, job);
        await woken(d, w);
      },
    },
    {
      name: 'a notify event that is not 1 to 200 characters fails with queue.event.invalid',
      async run(d) {
        if (!(await notifies(d))) return;
        expect(await codeOf(d.enqueue({ kind: kind(), payload: {}, tenantId: null, notify: '' }))).toBe('queue.event.invalid');
        expect(await codeOf(d.enqueue({ kind: kind(), payload: {}, tenantId: null, notify: 'e'.repeat(201) }))).toBe('queue.event.invalid');
      },
    },
  ],
  { casesFile: moduleFixture(import.meta.url, 'contract/notify.cases.json') },
);
