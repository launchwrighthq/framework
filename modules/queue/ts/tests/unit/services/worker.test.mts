import { randomUUID } from 'node:crypto';
import { type Db, TENANT_SCOPE } from '@launchwrighthq/db';
import { createContainer, jsonLogger, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { fakeClock } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { backoffMs, FakeQueueDriver, job, jobs, Lanes, PermanentJobError, PostgresQueueDriver, QueueWorker } from '../../../src/index.mts';
import { createQueueTestDb } from '../../../src/testing/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000bb';
const lines: string[] = [];
const log = jsonLogger({ write: (l: string) => void lines.push(l) });
const uniq = () => `test.k${randomUUID().replaceAll('-', '').slice(0, 10)}`;

describe('backoffMs', () => {
  it('follows min(cap, base * 2^(attempts - 1)) * random(0.5, 1.0)', () => {
    const b = { baseMs: 5_000, maxMs: 3_600_000 };
    expect(backoffMs(1, b, () => 0)).toBe(2_500);
    expect(backoffMs(1, b, () => 1)).toBe(5_000);
    expect(backoffMs(3, b, () => 1)).toBe(20_000);
    expect(backoffMs(20, b, () => 1)).toBe(3_600_000);
    expect(backoffMs(20, b, () => 0)).toBe(1_800_000);
  });
});

describe('worker on the postgres driver', () => {
  let db: Db;
  let driver: PostgresQueueDriver;
  beforeAll(async () => {
    db = await createQueueTestDb();
    driver = new PostgresQueueDriver(db);
  });
  afterAll(async () => {
    await db.close();
  });

  function worker(defs: Array<ReturnType<typeof job<any>>>, backoff = { baseMs: 1, maxMs: 1 }): QueueWorker {
    return new QueueWorker({ driver, jobs: () => new Map(defs.map((d) => [d.kind, d])), container: createContainer(), log, backoff }, { concurrency: 4, heartbeatMs: 50, leaseMs: 5_000 });
  }

  it('retries a throwing handler with backoff and moves it to dead after maxAttempts with last_error', async () => {
    let calls = 0;
    const def = job({
      kind: uniq(),
      schema: z.object({ n: z.number() }),
      maxAttempts: 3,
      backoff: { baseMs: 900, maxMs: 900 },
      async handle() {
        calls += 1;
        throw new Error(`boom ${calls}`);
      },
    });
    // The driver and the worker read one fake clock, so a retry is due only when the test moves it.
    const clock = fakeClock();
    const timed = new PostgresQueueDriver(db, 'postgres', undefined, clock);
    const id = await timed.enqueue({ kind: def.kind, payload: { n: 1 }, tenantId: null, maxAttempts: 3 });
    const w = new QueueWorker({ driver: timed, jobs: () => new Map([[def.kind, def]]), container: createContainer(), log }, { concurrency: 4, heartbeatMs: 50, leaseMs: 5_000 });

    const started = clock.now();
    expect(await w.runOnce()).toBe(1);
    let [row] = await db.select().from(jobs).where(eq(jobs.id, id));
    expect(row).toMatchObject({ state: 'failed', attempts: 1, lastError: 'Error: boom 1', leaseOwner: null, leaseUntil: null });
    // The retry is due 450 to 900 ms later: base 900 ms times random(0.5, 1.0).
    const delay = (row?.runAt.getTime() ?? 0) - started;
    expect(delay).toBeGreaterThanOrEqual(450);
    expect(delay).toBeLessThanOrEqual(900);
    expect(await w.runOnce()).toBe(0);

    for (let attempt = 2; attempt <= 3; attempt++) {
      await clock.advance(900);
      expect(await w.runOnce()).toBe(1);
    }
    [row] = await db.select().from(jobs).where(eq(jobs.id, id));
    expect(row).toMatchObject({ state: 'dead', attempts: 3, lastError: 'Error: boom 3' });
    expect(calls).toBe(3);
    // A dead job never runs again, also when its run time has passed.
    await db.update(jobs).set({ runAt: new Date(0) }).where(eq(jobs.id, id));
    expect(await w.runOnce()).toBe(0);
    expect((await driver.deadLetters(100)).map((j) => j.id)).toContain(id);
  });

  it('sends a payload that fails its schema to dead at once', async () => {
    const def = job({ kind: uniq(), schema: z.object({ n: z.number() }), async handle() {} });
    const id = await driver.enqueue({ kind: def.kind, payload: { n: 'x' }, tenantId: null });
    await worker([def]).runOnce();
    const [row] = await db.select().from(jobs).where(eq(jobs.id, id));
    expect(row?.state).toBe('dead');
    expect(row?.attempts).toBe(1);
    expect(row?.lastError).toMatch(/^LaunchwrightError: The payload of job/);
  });

  it('sends a PermanentJobError to dead at once', async () => {
    const def = job({
      kind: uniq(),
      schema: z.object({}),
      async handle() {
        throw new PermanentJobError('the account is gone');
      },
    });
    const id = await driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await worker([def]).runOnce();
    const [row] = await db.select().from(jobs).where(eq(jobs.id, id));
    expect(row).toMatchObject({ state: 'dead', attempts: 1, lastError: 'PermanentJobError: the account is gone' });
  });

  it('completes a job and gives a tenant job the TENANT_SCOPE in its container scope', async () => {
    const seen: Array<{ tenant: string | null; scoped: string; n: number }> = [];
    const def = job({
      kind: uniq(),
      schema: z.object({ n: z.number() }),
      async handle(p, ctx) {
        seen.push({ tenant: ctx.tenantId, scoped: ctx.container.get(TENANT_SCOPE).tenantId, n: p.n });
      },
    });
    const id = await driver.enqueue({ kind: def.kind, payload: { n: 7 }, tenantId: TENANT });
    await worker([def]).runOnce();
    expect(seen).toEqual([{ tenant: TENANT, scoped: TENANT, n: 7 }]);
    const [row] = await db.select().from(jobs).where(eq(jobs.id, id));
    expect(row?.state).toBe('succeeded');
  });

  it('aborts the signal when the job is cancelled during the run', async () => {
    let aborted = false;
    const def = job({
      kind: uniq(),
      schema: z.object({}),
      async handle(_p, ctx) {
        await driver.cancel(ctx.id);
        await new Promise<void>((resolve) => {
          ctx.signal.addEventListener('abort', () => resolve(), { once: true });
        });
        aborted = ctx.signal.aborted;
      },
    });
    const id = await driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    await worker([def]).runOnce();
    expect(aborted).toBe(true);
    const [row] = await db.select().from(jobs).where(eq(jobs.id, id));
    expect(row?.state).toBe('cancelled');
  });

  it('start() runs jobs as they arrive, and stop() waits for the running ones', async () => {
    const done: number[] = [];
    const def = job({
      kind: uniq(),
      schema: z.object({ n: z.number() }),
      async handle(p) {
        await new Promise((r) => setImmediate(r));
        done.push(p.n);
      },
    });
    const w = new QueueWorker({ driver, jobs: () => new Map([[def.kind, def]]), container: createContainer(), log }, { concurrency: 2, pollMs: 20, maintenanceMs: 50 });
    w.start();
    for (let n = 1; n <= 5; n++) await driver.enqueue({ kind: def.kind, payload: { n }, tenantId: null });
    await vi.waitFor(() => expect(done).toHaveLength(5), { timeout: 10_000, interval: 20 });
    await w.stop();
    expect(done.sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('claims only the kinds of its lanes', async () => {
    const ran: string[] = [];
    const prefix = `lane${randomUUID().replaceAll('-', '').slice(0, 8)}`;
    const a = job({ kind: `${prefix}.alpha`, schema: z.object({}), handle: async (_p, ctx) => void ran.push(ctx.kind) });
    const b = job({ kind: `${prefix}_other.beta`, schema: z.object({}), handle: async (_p, ctx) => void ran.push(ctx.kind) });
    await driver.enqueue({ kind: a.kind, payload: {}, tenantId: null });
    await driver.enqueue({ kind: b.kind, payload: {}, tenantId: null });
    const lanes = new Lanes({ alpha: [`${prefix}.*`] });
    const w = new QueueWorker({ driver, jobs: () => new Map([a, b].map((d) => [d.kind, d])), container: createContainer(), log, lanes }, { concurrency: 4, lanes: ['alpha'] });
    expect(await w.runOnce()).toBe(1);
    expect(ran).toEqual([a.kind]);
  });

  it('takes no wake message while it has no job kind', async () => {
    const clock = fakeClock();
    const fake = new FakeQueueDriver({ clock });
    const takeWake = vi.fn(async () => {
      await clock.sleep(100);
      return null;
    });
    const woken = Object.assign(fake, { takeWake });
    const w = new QueueWorker({ driver: woken, jobs: () => new Map(), container: createContainer(), log }, { concurrency: 1, pollMs: 100 });
    w.start();
    // Two poll intervals: the idle loop runs at least twice.
    await clock.advance(250);
    await w.stop();
    expect(takeWake).not.toHaveBeenCalled();
  });

  it('refuses a concurrency below 1', () => {
    expect(() => new QueueWorker({ driver: new FakeQueueDriver(), jobs: () => new Map(), container: createContainer(), log }, { concurrency: 0 })).toThrow(LaunchwrightError);
  });
});
