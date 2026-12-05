import { randomUUID } from 'node:crypto';
import { createContainer, jsonLogger, z } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { FakeQueueDriver, job, QueueWorker } from '../../../../src/index.mts';

describe('FakeQueueDriver', () => {
  it('returns the waiting job for an enqueue with its dedupe key', async () => {
    const driver = new FakeQueueDriver({ clock: fakeClock() });
    const id = await driver.enqueue({ kind: 'media.render', payload: {}, tenantId: null, dedupeKey: 'clip-7' });
    const job = driver.jobs.get(id);
    if (job === undefined) throw new Error('the fake lost the job');
    job.state = 'waiting';
    expect(await driver.enqueue({ kind: 'media.render', payload: {}, tenantId: null, dedupeKey: 'clip-7' })).toBe(id);
    expect(driver.jobs.size).toBe(1);
  });

  it('keeps the effect ledger, so a retry returns the saved result with no second call', async () => {
    const clock = fakeClock();
    const driver = new FakeQueueDriver({ clock });
    let calls = 0;
    let runs = 0;
    const def = job({
      kind: `fake.k${randomUUID().replaceAll('-', '').slice(0, 10)}`,
      schema: z.object({}),
      async handle(_p, ctx) {
        runs += 1;
        const out = await ctx.effect('test.post', 'k-1', async () => {
          calls += 1;
          return { id: 'p-1' };
        });
        if (runs === 1) throw new Error('fails after the effect');
        return out;
      },
    });
    const worker = new QueueWorker({ driver, jobs: () => new Map([[def.kind, def]]), container: createContainer(), log: jsonLogger({ write: () => undefined }), backoff: { baseMs: 1, maxMs: 1 } }, { concurrency: 1, heartbeatMs: 3_600_000 });
    const id = await driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await worker.runOnce();
    await clock.advance(1);
    await worker.runOnce();
    expect(calls).toBe(1);
    expect(driver.jobs.get(id)).toMatchObject({ state: 'succeeded', result: { id: 'p-1' } });
    expect([...driver.effects.rows.values()]).toMatchObject([{ name: 'test.post', key: 'k-1', state: 'confirmed', calls: 1 }]);
  });

  it('skips a paused kind and never claims a paused job', async () => {
    const driver = new FakeQueueDriver({ clock: fakeClock() });
    const a = await driver.enqueue({ kind: 'tenant.sync', payload: {}, tenantId: null });
    const b = await driver.enqueue({ kind: 'mail.send', payload: {}, tenantId: null });
    await driver.pauseKind('tenant.*', 'user-1', 'outage');
    await driver.pause(b);
    expect(await driver.claim([], 'w1', 1_000, 10)).toEqual([]);
    await driver.unpauseKind('tenant.*');
    await driver.unpause(b);
    expect((await driver.claim([], 'w1', 1_000, 10)).map((j) => j.id).sort()).toEqual([a, b].sort());
  });
});
