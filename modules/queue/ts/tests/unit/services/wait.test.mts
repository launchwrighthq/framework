import { z } from '@launchwrighthq/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { job, resumeEvent, WaitFor } from '../../../src/index.mts';
import { type QueueWorld, queueWorld, uniqueKind } from '../../support/world.mts';

describe('WaitFor', () => {
  let w: QueueWorld;
  beforeAll(async () => {
    w = await queueWorld();
  });
  afterAll(async () => {
    await w.db.close();
  });

  it('suspends the job with the attempt given back until resume, then runs the handler again', async () => {
    let runs = 0;
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        runs += 1;
        if (runs === 1) throw ctx.waitFor('gpu.done:7', 60_000);
        return { runs };
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def]).runOnce();
    const row = await w.job(id);
    expect(row).toMatchObject({ state: 'waiting', attempts: 0, leaseOwner: 'gpu.done:7' });
    expect(row?.leaseUntil?.getTime()).toBe(w.clock.now() + 60_000);
    expect(await w.driver.resume('gpu.done:7')).toBe(1);
    await w.worker([def]).runOnce();
    expect(await w.job(id)).toMatchObject({ state: 'succeeded', attempts: 1, result: { runs: 2 } });
  });

  it('queues the job at once when its event came before the suspend', async () => {
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle() {
        throw new WaitFor('upload.done:3');
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    expect(await resumeEvent(w.db, 'upload.done:3')).toEqual([]);
    await w.worker([def]).runOnce();
    expect(await w.job(id)).toMatchObject({ state: 'queued', attempts: 0, leaseOwner: null, generation: 1 });
  });

  it('refuses an empty event with queue.wait.event', () => {
    expect(() => new WaitFor('')).toThrow(expect.objectContaining({ code: 'queue.wait.event' }));
  });
});
