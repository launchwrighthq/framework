import { z } from '@launchwrighthq/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { queueConfig } from '../../../src/config.mts';
import { job } from '../../../src/index.mts';
import { type QueueWorld, queueWorld, uniqueKind } from '../../support/world.mts';

describe('operator controls', () => {
  let w: QueueWorld;
  beforeAll(async () => {
    w = await queueWorld();
  });
  afterAll(async () => {
    await w.db.close();
  });

  it('stops a running job at the next heartbeat after a cancel', async () => {
    let seen = false;
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        expect(await w.driver.cancel(ctx.id)).toBe('requested');
        await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve(), { once: true }));
        seen = ctx.cancelRequested;
        ctx.check();
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def], { heartbeatMs: 20 }).runOnce();
    expect(seen).toBe(true);
    expect(await w.job(id)).toMatchObject({ state: 'cancelled', leaseOwner: null });
    expect(w.lines.map((l) => l.msg)).toContain('queue.job.cancel_seen');
  });

  it('cancels a queued job at once', async () => {
    const id = await w.driver.enqueue({ kind: uniqueKind(), payload: {}, tenantId: null });
    expect(await w.driver.cancel(id)).toBe('cancelled');
    expect((await w.job(id))?.state).toBe('cancelled');
    await expect(w.driver.cancel(id)).rejects.toMatchObject({ code: 'queue.job.state' });
  });

  it('never claims a paused job and resumes it to its earlier state', async () => {
    const kind = uniqueKind();
    const queued = await w.driver.enqueue({ kind, payload: {}, tenantId: null });
    await w.driver.pause(queued);
    expect(await w.job(queued)).toMatchObject({ state: 'paused', pausedFrom: 'queued' });
    expect(await w.driver.claim([kind], 'w1', 5_000, 10)).toEqual([]);
    await w.driver.unpause(queued);
    expect(await w.job(queued)).toMatchObject({ state: 'queued', pausedFrom: null, generation: 1 });
    expect((await w.driver.claim([kind], 'w1', 5_000, 10)).map((j) => j.id)).toEqual([queued]);
  });

  it('resumes a paused waiting job to waiting, and to queued after its event came', async () => {
    const kind = uniqueKind();
    const id = await w.driver.enqueue({ kind, payload: {}, tenantId: null });
    await w.driver.claim([kind], 'w1', 5_000, 1);
    await w.driver.suspend(id, 'media.ready:1', null, 'w1');
    await w.driver.pause(id);
    await w.driver.unpause(id);
    expect(await w.job(id)).toMatchObject({ state: 'waiting', leaseOwner: 'media.ready:1' });
    await w.driver.pause(id);
    expect(await w.driver.resume('media.ready:1')).toBe(0);
    expect(await w.job(id)).toMatchObject({ state: 'paused', pausedFrom: 'queued', leaseOwner: null });
    await w.driver.unpause(id);
    expect((await w.job(id))?.state).toBe('queued');
  });

  it('skips a paused kind in the claim until the pause ends', async () => {
    const paused = await w.driver.enqueue({ kind: 'tenant_x.sync', payload: {}, tenantId: null });
    const other = await w.driver.enqueue({ kind: 'tenantx.sync', payload: {}, tenantId: null });
    await w.driver.pauseKind('tenant_x.*', 'user-1', 'provider outage');
    expect(await w.driver.kindPauses()).toMatchObject([{ pattern: 'tenant_x.*', actorId: 'user-1', reason: 'provider outage' }]);
    expect((await w.driver.claim(['tenant_x.sync', 'tenantx.sync'], 'w1', 5_000, 10)).map((j) => j.id)).toEqual([other]);
    expect(await w.driver.unpauseKind('tenant_x.*')).toBe(true);
    expect((await w.driver.claim(['tenant_x.sync'], 'w1', 5_000, 10)).map((j) => j.id)).toEqual([paused]);
    await expect(w.driver.pauseKind('Bad Pattern', 'user-1', 'x')).rejects.toMatchObject({ code: 'queue.pause.pattern' });
  });

  it('resets attempts and lease_losses when an operator replays a dead job', async () => {
    const kind = uniqueKind();
    const id = await w.driver.enqueue({ kind, payload: {}, tenantId: null });
    for (let i = 0; i < 3; i++) {
      await w.driver.claim([kind], 'w1', 1_000, 1);
      await w.clock.advance(1_001);
      await w.driver.sweep();
    }
    expect(await w.job(id)).toMatchObject({ state: 'dead', leaseLosses: 3 });
    await w.driver.replay(id);
    expect(await w.job(id)).toMatchObject({ state: 'queued', attempts: 0, leaseLosses: 0, lastError: null });
  });

  it('stores the JSON result of the handler, and fails a result over 64 KB', async () => {
    const small = job({ kind: uniqueKind(), schema: z.object({}), handle: async () => ({ posted: ['a', 'b'] }) });
    const large = job({ kind: uniqueKind(), schema: z.object({}), handle: async () => ({ blob: 'x'.repeat(70_000) }) });
    const a = await w.driver.enqueue({ kind: small.kind, payload: {}, tenantId: null });
    const b = await w.driver.enqueue({ kind: large.kind, payload: {}, tenantId: null });
    await w.worker([small, large]).runOnce();
    expect(await w.job(a)).toMatchObject({ state: 'succeeded', result: { posted: ['a', 'b'] } });
    expect(await w.job(b)).toMatchObject({ state: 'dead', result: null });
    expect((await w.job(b))?.lastError).toContain('larger than 65536 bytes');
  });

  it('fails a result over config queue.resultMaxBytes', async () => {
    const { resultMaxBytes } = queueConfig.parse({ resultMaxBytes: 100 });
    const def = job({ kind: uniqueKind(), schema: z.object({}), handle: async () => ({ blob: 'x'.repeat(200) }) });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def], { resultMaxBytes }).runOnce();
    expect(await w.job(id)).toMatchObject({ state: 'dead', result: null });
    expect((await w.job(id))?.lastError).toContain('larger than 100 bytes');
  });
});
