import { jsonLogger, z } from '@launchwrighthq/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type AnyJobDef, type EscalatedEffect, job, type ReconcileCheck, reconcileLock, Reconciler } from '../../../src/index.mts';
import { type QueueWorld, queueWorld, uniqueKind } from '../../support/world.mts';

describe('Reconciler', () => {
  let w: QueueWorld;
  let calls: number;
  beforeAll(async () => {
    w = await queueWorld();
  });
  beforeEach(() => {
    calls = 0;
  });
  afterAll(async () => {
    await w.db.close();
  });

  /** A job whose first call times out, so its effect is uncertain and the job waits. */
  async function uncertainJob(key: string, name = 'test.post'): Promise<{ id: string; def: AnyJobDef }> {
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        return ctx.effect(name, key, async () => {
          calls += 1;
          if (calls === 1) throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
          return { id: 'made-by-call' };
        });
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def]).runOnce();
    expect((await w.job(id))?.state).toBe('waiting');
    return { id, def };
  }

  /** A pass with one check. Its orphan window is 1 h, so only the orphan test escalates the effects of other names. */
  function reconciler(check: ReconcileCheck | undefined, escalated: EscalatedEffect[] = [], maxChecks = 10, name = 'test.post', orphanMs = 3_600_000): Reconciler {
    return new Reconciler({
      store: w.driver.effects,
      resume: (event) => w.driver.resume(event),
      checks: new Map(check ? [[name, check]] : []),
      orphanMs,
      log: jsonLogger({ write: (l: string) => void w.lines.push(JSON.parse(l) as Record<string, unknown>) }),
      maxChecks,
      backoff: { baseMs: 1_000, maxMs: 1_000 },
      clock: w.clock,
      escalated: async (e) => void escalated.push(e),
    });
  }

  it('confirms the effect on done and the rerun returns the saved result with no call', async () => {
    const { id, def } = await uncertainJob('r-1');
    expect(await reconciler(async (e) => ({ status: 'done', result: { id: `found-${e.key}` } })).runOnce()).toBe(1);
    expect(await w.effect('test.post', 'r-1')).toMatchObject({ state: 'confirmed', result: { id: 'found-r-1' } });
    expect((await w.job(id))?.state).toBe('queued');
    await w.worker([def]).runOnce();
    expect(calls).toBe(1);
    expect(await w.job(id)).toMatchObject({ state: 'succeeded', result: { id: 'found-r-1' } });
  });

  it('fails the effect on not_done and the rerun makes one new call', async () => {
    const { id, def } = await uncertainJob('r-2');
    await reconciler(async () => ({ status: 'not_done' })).runOnce();
    expect((await w.effect('test.post', 'r-2'))?.state).toBe('failed');
    await w.worker([def]).runOnce();
    expect(calls).toBe(2);
    expect(await w.job(id)).toMatchObject({ state: 'succeeded', result: { id: 'made-by-call' } });
    expect((await w.effect('test.post', 'r-2'))?.calls).toBe(2);
  });

  it('escalates an effect that no pass has a check for once orphanMs passed, and emits queue.effect.escalated', async () => {
    await uncertainJob('r-3');
    const escalated: EscalatedEffect[] = [];
    const orphans = (): Reconciler => reconciler(undefined, escalated, 10, 'test.post', 60_000);
    await orphans().runOnce();
    expect(await w.effect('test.post', 'r-3')).toMatchObject({ state: 'uncertain', checks: 0 });
    await w.clock.advance(60_001);
    await orphans().runOnce();
    const effect = await w.effect('test.post', 'r-3');
    expect(effect).toMatchObject({ state: 'uncertain', checks: 1, nextCheckAt: null });
    expect(escalated.filter((e) => e.key === 'r-3')).toEqual([{ id: effect?.id, name: 'test.post', key: 'r-3', jobId: effect?.jobId, checks: 1, reason: 'no check is registered for the effect name' }]);
    expect(w.lines.filter((l) => l.msg === 'queue.effect.escalated' && l.key === 'r-3').map((l) => l.id)).toEqual([effect?.id]);
    expect((await w.driver.effects.escalated(100)).filter((e) => e.key === 'r-3').map((e) => e.id)).toEqual([effect?.id]);
    await orphans().runOnce();
    expect(escalated.filter((e) => e.key === 'r-3')).toHaveLength(1);
  });

  it('checks again with backoff on unknown and escalates after maxChecks', async () => {
    await uncertainJob('r-4');
    const escalated: EscalatedEffect[] = [];
    const pass = reconciler(async () => ({ status: 'unknown' }), escalated, 2);
    await pass.runOnce();
    expect(await w.effect('test.post', 'r-4')).toMatchObject({ checks: 1 });
    expect(await pass.runOnce()).toBe(0);
    await w.clock.advance(1_000);
    expect(await pass.runOnce()).toBe(1);
    expect(await w.effect('test.post', 'r-4')).toMatchObject({ state: 'uncertain', checks: 2, nextCheckAt: null });
    expect(escalated.map((e) => e.reason)).toEqual(['2 checks gave no answer']);
  });

  it('leaves an effect whose check another app or runtime registers to the pass of that app', async () => {
    await uncertainJob('r-6', 'test.python_only');
    const node = reconciler(async () => ({ status: 'done', result: { id: 'node' } }));
    expect(await node.runOnce()).toBe(0);
    expect(await w.effect('test.python_only', 'r-6')).toMatchObject({ state: 'uncertain', checks: 0 });
    const python = reconciler(async () => ({ status: 'done', result: { id: 'python' } }), [], 10, 'test.python_only');
    expect(await python.runOnce()).toBe(1);
    expect(await w.effect('test.python_only', 'r-6')).toMatchObject({ state: 'confirmed', result: { id: 'python' } });
  });

  it('claims a due effect, so a second pass with the same check skips it during the check', async () => {
    await uncertainJob('r-7', 'test.slow');
    const seen: string[] = [];
    let second = -1;
    const other = reconciler(async () => ({ status: 'not_done' }), [], 10, 'test.slow');
    const slow = reconciler(
      async (e) => {
        seen.push(e.key);
        second = await other.runOnce();
        return { status: 'unknown' };
      },
      [],
      10,
      'test.slow',
    );
    expect(await slow.runOnce()).toBe(1);
    expect(seen).toEqual(['r-7']);
    expect(second).toBe(0);
    expect(await w.effect('test.slow', 'r-7')).toMatchObject({ state: 'uncertain', checks: 1 });
  });

  it('names one leader lock per set of checks, in any order', () => {
    expect(reconcileLock(['b.x', 'a.y'])).toBe(reconcileLock(['a.y', 'b.x']));
    expect(reconcileLock(['a.y'])).not.toBe(reconcileLock(['a.y', 'b.x']));
    expect(reconcileLock([])).toMatch(/^queue\.effects\.reconcile:[0-9a-f]{12}$/);
  });

  it('settles an escalated effect by an operator decision and resumes the job', async () => {
    const { id } = await uncertainJob('r-5');
    const effect = await w.effect('test.post', 'r-5');
    await reconciler(undefined).decide(effect?.id as string, { status: 'done', result: { id: 'by-operator' } });
    expect(await w.effect('test.post', 'r-5')).toMatchObject({ state: 'confirmed', result: { id: 'by-operator' } });
    expect((await w.job(id))?.state).toBe('queued');
    await expect(reconciler(undefined).decide(effect?.id as string, { status: 'not_done' })).rejects.toMatchObject({ code: 'queue.effect.state' });
  });
});
