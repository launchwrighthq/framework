import { type LaunchwrightError, z } from '@launchwrighthq/kernel';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultClassify, type EffectQuota, job, settledEvent } from '../../../src/index.mts';
import { gate, type QueueWorld, queueWorld, uniqueKind } from '../../support/world.mts';

const timeout = (): Error => Object.assign(new Error('socket timeout'), { code: 'ETIMEDOUT' });

describe('EffectLedger', () => {
  let w: QueueWorld;
  beforeAll(async () => {
    w = await queueWorld();
  });
  afterAll(async () => {
    await w.db.close();
  });

  it('returns the saved result on a retry, so a confirmed call runs once', async () => {
    let calls = 0;
    let runs = 0;
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        runs += 1;
        const post = await ctx.effect('test.post', 'post-1', async (key) => {
          calls += 1;
          return { id: 'p-1', key };
        });
        if (runs === 1) throw new Error('fails after the effect');
        return post;
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def]).runOnce();
    expect((await w.job(id))?.state).toBe('failed');
    await w.clock.advance(1);
    await w.worker([def]).runOnce();
    expect(calls).toBe(1);
    expect(runs).toBe(2);
    expect(await w.job(id)).toMatchObject({ state: 'succeeded', result: { id: 'p-1', key: 'post-1' } });
    expect(await w.effect('test.post', 'post-1')).toMatchObject({ state: 'confirmed', calls: 1, result: { id: 'p-1', key: 'post-1' } });
  });

  it('moves a timed-out call to uncertain and the job to waiting, with no second call', async () => {
    let calls = 0;
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        await ctx.effect('test.post', 'post-2', async () => {
          calls += 1;
          throw timeout();
        });
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def]).runOnce();
    const effect = await w.effect('test.post', 'post-2');
    expect(effect).toMatchObject({ state: 'uncertain', calls: 1, lastError: 'Error: socket timeout' });
    expect(await w.job(id)).toMatchObject({ state: 'waiting', attempts: 0, leaseOwner: settledEvent(effect?.id as string) });
    await w.clock.advance(60_000);
    expect(await w.worker([def]).runOnce()).toBe(0);
    expect(calls).toBe(1);
  });

  it('calls again with the same key when an unclear call has policy idempotent', async () => {
    const keys: string[] = [];
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        return ctx.effect(
          'test.mail',
          'mail-1',
          async (key) => {
            keys.push(key);
            if (keys.length === 1) throw Object.assign(new Error('bad gateway'), { status: 502 });
            return { sent: true };
          },
          { policy: 'idempotent' },
        );
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def]).runOnce();
    expect(await w.effect('test.mail', 'mail-1')).toMatchObject({ state: 'uncertain', policy: 'idempotent' });
    await w.clock.advance(1);
    await w.worker([def]).runOnce();
    expect(keys).toEqual(['mail-1', 'mail-1']);
    expect(await w.effect('test.mail', 'mail-1')).toMatchObject({ state: 'confirmed', calls: 2 });
    expect(await w.job(id)).toMatchObject({ state: 'succeeded', result: { sent: true } });
  });

  it('fails a refused call and calls again on the next run', async () => {
    let calls = 0;
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        await ctx.effect('test.post', 'post-3', async () => {
          calls += 1;
          if (calls === 1) throw Object.assign(new Error('bad request'), { status: 400 });
          return { ok: true };
        });
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def]).runOnce();
    expect(await w.effect('test.post', 'post-3')).toMatchObject({ state: 'failed', calls: 1 });
    await w.clock.advance(1);
    await w.worker([def]).runOnce();
    expect(calls).toBe(2);
    expect((await w.job(id))?.state).toBe('succeeded');
  });

  it('stops a worker whose lease the sweeper expired with queue.lease.lost before the call', async () => {
    let calls = 0;
    let code: string | undefined;
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        await w.clock.advance(5_001);
        await w.driver.sweep();
        try {
          await ctx.effect('test.post', 'post-4', async () => {
            calls += 1;
          });
        } catch (err) {
          code = (err as LaunchwrightError).code;
          throw err;
        }
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def]).runOnce();
    expect(code).toBe('queue.lease.lost');
    expect(calls).toBe(0);
    expect(await w.effect('test.post', 'post-4')).toBeUndefined();
    expect(await w.job(id)).toMatchObject({ state: 'queued', leaseLosses: 1, attempts: 0 });
  });

  it('makes one call in total for two jobs with one effect key', async () => {
    let calls = 0;
    const held = gate();
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        return ctx.effect('test.charge', 'order-1', async () => {
          calls += 1;
          await held.promise;
          return { charge: 'ch-1' };
        });
      },
    });
    const first = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    const running = w.worker([def]).runOnce();
    await vi.waitFor(async () => expect((await w.effect('test.charge', 'order-1'))?.state).toBe('submitted'));
    const second = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def]).runOnce();
    expect((await w.job(second))?.state).toBe('waiting');
    held.open();
    await running;
    expect((await w.job(second))?.state).toBe('queued');
    await w.worker([def]).runOnce();
    expect(calls).toBe(1);
    expect(await w.job(first)).toMatchObject({ state: 'succeeded', result: { charge: 'ch-1' } });
    expect(await w.job(second)).toMatchObject({ state: 'succeeded', result: { charge: 'ch-1' } });
  });

  it('commits a quota hold at confirmed, releases it at failed, and keeps it while uncertain', async () => {
    const log: string[] = [];
    const owners: string[] = [];
    const quota: EffectQuota = {
      reserve: async (items, owner) => {
        owners.push(owner);
        log.push(`reserve:${items[0]?.policy ?? ''}`);
        return { id: `hold-${owners.length}` };
      },
      commit: async (id) => void log.push(`commit:${id}`),
      release: async (id) => void log.push(`release:${id}`),
    };
    const outcomes: Array<() => Promise<unknown>> = [async () => ({ ok: 1 }), async () => Promise.reject(Object.assign(new Error('no'), { status: 403 })), async () => Promise.reject(timeout())];
    const def = job({
      kind: uniqueKind(),
      schema: z.object({ i: z.number() }),
      maxAttempts: 1,
      async handle(p, ctx) {
        await ctx.effect('test.post', `q-${p.i}`, outcomes[p.i] as () => Promise<unknown>, { quota: [{ policy: 'exports.daily', subject: 'tenant-1' }] });
      },
    });
    for (const i of [0, 1, 2]) {
      await w.driver.enqueue({ kind: def.kind, payload: { i }, tenantId: null });
      await w.worker([def], { quota }).runOnce();
    }
    expect(log).toEqual(['reserve:exports.daily', 'commit:hold-1', 'reserve:exports.daily', 'release:hold-2', 'reserve:exports.daily']);
    const uncertain = await w.effect('test.post', 'q-2');
    expect(uncertain).toMatchObject({ state: 'uncertain', payload: { quota_hold: 'hold-3' } });
    expect(owners[2]).toBe(uncertain?.id);
  });

  it('keeps the quota hold of an idempotent effect that calls again with the same key', async () => {
    const log: string[] = [];
    const quota: EffectQuota = {
      reserve: async () => {
        log.push('reserve');
        return { id: `hold-${log.length}` };
      },
      commit: async (id) => void log.push(`commit:${id}`),
      release: async (id) => void log.push(`release:${id}`),
    };
    let calls = 0;
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        const send = async (): Promise<{ sent: boolean }> => {
          calls += 1;
          if (calls === 1) throw Object.assign(new Error('bad gateway'), { status: 502 });
          return { sent: true };
        };
        return ctx.effect('test.mail', 'mail-q', send, { policy: 'idempotent', quota: [{ policy: 'mails.daily', subject: 'tenant-1' }] });
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def], { quota }).runOnce();
    expect(await w.effect('test.mail', 'mail-q')).toMatchObject({ state: 'uncertain', payload: { quota_hold: 'hold-1' } });
    expect((await w.driver.effects.escalated(100)).map((e) => e.key)).not.toContain('mail-q');
    await w.clock.advance(1);
    await w.worker([def], { quota }).runOnce();
    expect(log).toEqual(['reserve', 'commit:hold-1']);
    expect(await w.effect('test.mail', 'mail-q')).toMatchObject({ state: 'confirmed', calls: 2, payload: { quota_hold: 'hold-1' } });
    expect((await w.job(id))?.state).toBe('succeeded');
  });

  it('confirms a late result from uncertain after the sweeper ran, and resumes the waiting job', async () => {
    const held = gate<{ id: string }>();
    let calls = 0;
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        return ctx.effect('test.post', 'late-1', async () => {
          calls += 1;
          return held.promise;
        });
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    const running = w.worker([def]).runOnce();
    await vi.waitFor(async () => expect((await w.effect('test.post', 'late-1'))?.state).toBe('submitted'));
    await w.clock.advance(5_001);
    await w.driver.sweep();
    const effect = await w.effect('test.post', 'late-1');
    expect(effect?.state).toBe('uncertain');
    expect(await w.job(id)).toMatchObject({ state: 'waiting', leaseOwner: settledEvent(effect?.id as string) });
    held.open({ id: 'late' });
    await running;
    expect(await w.effect('test.post', 'late-1')).toMatchObject({ state: 'confirmed', result: { id: 'late' } });
    expect((await w.job(id))?.state).toBe('queued');
    await w.worker([def]).runOnce();
    expect(calls).toBe(1);
    expect(await w.job(id)).toMatchObject({ state: 'succeeded', result: { id: 'late' } });
  });

  it('writes no failed from uncertain when a late call is refused, because reconcile may have acted', async () => {
    const held = gate();
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        await ctx.effect('test.post', 'late-2', async () => {
          await held.promise;
          throw Object.assign(new Error('bad request'), { status: 400 });
        });
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    const running = w.worker([def]).runOnce();
    await vi.waitFor(async () => expect((await w.effect('test.post', 'late-2'))?.state).toBe('submitted'));
    await w.clock.advance(5_001);
    await w.driver.sweep();
    held.open();
    await running;
    expect(await w.effect('test.post', 'late-2')).toMatchObject({ state: 'uncertain', lastError: 'lease expired' });
    expect((await w.job(id))?.state).toBe('waiting');
  });

  it('makes the job wait until the next window when the quota refuses the reserve', async () => {
    const quota: EffectQuota = {
      reserve: async () => ({ refused: true, retryAfterMs: 60_000 }),
      commit: async () => undefined,
      release: async () => undefined,
    };
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        await ctx.effect('test.post', 'q-9', async () => ({}), { quota: [{ policy: 'exports.daily', subject: 'tenant-1' }] });
      },
    });
    const id = await w.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await w.worker([def], { quota }).runOnce();
    const row = await w.job(id);
    expect(row).toMatchObject({ state: 'waiting', leaseOwner: 'effect.quota:test.post:q-9' });
    expect(row?.leaseUntil?.getTime()).toBe(w.clock.now() + 60_000);
    expect(await w.effect('test.post', 'q-9')).toBeUndefined();
  });
});

describe('defaultClassify', () => {
  it('treats 400 to 499 except 408 as refused and every other error as unclear', () => {
    expect(defaultClassify(Object.assign(new Error('x'), { status: 404 }))).toBe('refused');
    expect(defaultClassify({ response: { statusCode: 422 } })).toBe('refused');
    expect(defaultClassify(Object.assign(new Error('x'), { status: 408 }))).toBe('unclear');
    expect(defaultClassify(Object.assign(new Error('x'), { status: 503 }))).toBe('unclear');
    expect(defaultClassify(timeout())).toBe('unclear');
  });
});
