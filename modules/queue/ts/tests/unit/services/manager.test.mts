import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DB, dbProvider } from '@launchwrighthq/db';
import { type App, CLOCK, createApp, createContainer, jsonLogger, LaunchwrightError, provider, resolveApps, z } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock, tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BullMqQueueDriver,
  type EffectEscalatedEvent,
  type EventEnvelope,
  effectEscalated,
  effects,
  FakeQueueDriver,
  job,
  jobs,
  KINDS_DIR,
  nextRun,
  OUTBOX,
  QUEUE,
  QueueManager,
  queueProvider,
  registeredSchedules,
  remoteJob,
  Scheduler,
  schedules,
  type Worker,
} from '../../../src/index.mts';
import { createQueueTables } from '../../../src/testing/index.mts';

const apps: App[] = [];
const workers: Worker[] = [];
afterEach(async () => {
  for (const w of workers.splice(0)) await w.stop();
  for (const a of apps.splice(0)) await a.shutdown();
});

interface Booted {
  app: App;
  lines: Array<Record<string, unknown>>;
  release: () => void;
}

/** Boots db and queue with `kernel`. With `hold`, a provider keeps the app starting until `release()`. With `clock`, the app binds it as `CLOCK`. */
async function boot(kernel: Record<string, unknown>, hold = false, sections: Record<string, unknown> = {}, clock?: FakeClock): Promise<Booted> {
  const lines: Array<Record<string, unknown>> = [];
  let release: () => void = () => undefined;
  const holder = provider({ name: 'holder', register: () => undefined, boot: (a) => void (hold && (release = a.lifecycle.hold('test.hold'))) });
  const app = createApp({
    providers: [dbProvider, queueProvider, holder],
    config: { db: { driver: 'pglite' }, kernel, ...sections },
    logger: jsonLogger({ write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>) }),
  });
  if (clock) app.instance(CLOCK, clock);
  apps.push(app);
  await app.boot();
  await createQueueTables(app.get(DB));
  return { app, lines, release };
}

function worker(app: App): Worker {
  const w = app.get(QUEUE).worker({ maintenanceMs: 60_000, pollMs: 60_000 });
  workers.push(w);
  return w;
}

describe('QueueManager.worker', () => {
  it('ticks the scheduler in a maintenance pass of a process that runs jobs', async () => {
    const { app } = await boot({});
    await worker(app).maintain();
    expect((await app.get(DB).select({ name: schedules.name }).from(schedules)).map((r) => r.name).sort()).toEqual(['queue.outbox_relay', 'queue.retention']);
  });

  it('holds the scheduler lock of its app, or the lock that config queue.scheduler.lock names', async () => {
    const cases: Array<[Record<string, unknown>, string, string]> = [
      [{ kinds: { app: 'billing' } }, 'queue.scheduler.billing', 'queue.scheduler'],
      [{ kinds: { app: 'billing' }, scheduler: { lock: 'custom.scheduler' } }, 'custom.scheduler', 'queue.scheduler.billing'],
      [{}, 'queue.scheduler', 'queue.scheduler.billing'],
    ];
    for (const [section, held, free] of cases) {
      const { app } = await boot({}, false, { queue: section });
      await worker(app).maintain();
      const db = app.get(DB);
      const same = new Scheduler(db, async () => 'id', undefined, undefined, held);
      const other = new Scheduler(db, async () => 'id', undefined, undefined, free);
      await same.tick();
      await other.tick();
      expect([same.leading, other.leading]).toEqual([false, true]);
      await other.stop();
    }
  });

  it('runs no scheduler on a process with remoteDb', async () => {
    const { app } = await boot({ remoteDb: true });
    await worker(app).maintain();
    expect(await app.get(DB).select().from(schedules)).toEqual([]);
  });

  it('runs no scheduler on a process with role web', async () => {
    const { app } = await boot({ role: 'web' });
    await worker(app).maintain();
    expect(await app.get(DB).select().from(schedules)).toEqual([]);
  });

  it('runs no maintenance pass until the app is ready', async () => {
    const { app, release } = await boot({}, true);
    const w = worker(app);
    await w.maintain();
    expect(await app.get(DB).select().from(schedules)).toEqual([]);
    release();
    await w.maintain();
    expect(await app.get(DB).select().from(schedules)).toHaveLength(2);
  });

  it('starts no claim loop on a process with role web', async () => {
    const { app, lines } = await boot({ role: 'web' });
    const w = worker(app);
    w.start();
    expect(lines).toContainEqual(expect.objectContaining({ msg: 'queue.worker.off_role', owner: w.owner }));
  });
});

describe('QueueManager clock', () => {
  const TEN_MINUTES = 10 * 60_000;

  it('judges a delayed job of the config-built fake driver by the bound CLOCK', async () => {
    const clock = fakeClock();
    const { app } = await boot({}, false, { queue: { default: 'fake' } }, clock);
    const q = app.get(QUEUE);
    const def = job({ kind: 'manager.clock.delayed', schema: z.object({}), needs: ['delay'], async handle() {} });
    const id = await q.dispatch(def, {}, { runAt: new Date(clock.now() + TEN_MINUTES) });
    expect(await q.driver().claim([def.kind], 'w', 1000, 1)).toEqual([]);
    await clock.advance(TEN_MINUTES - 1);
    expect(await q.driver().claim([def.kind], 'w', 1000, 1)).toEqual([]);
    await clock.advance(1);
    expect(await q.driver().claim([def.kind], 'w', 1000, 1)).toEqual([expect.objectContaining({ id })]);
  });

  it('gives the scheduler the bound CLOCK for the next run times', async () => {
    const clock = fakeClock();
    const { app } = await boot({}, false, { queue: { default: 'fake' } }, clock);
    await worker(app).maintain();
    const rows = await app.get(DB).select({ name: schedules.name, nextRunAt: schedules.nextRunAt }).from(schedules);
    const expected = registeredSchedules().map((s) => ({ name: s.name, nextRunAt: nextRun(s.cron, clock.date()) }));
    expect(rows.sort((a, b) => a.name.localeCompare(b.name))).toEqual(expected.sort((a, b) => a.name.localeCompare(b.name)));
  });
});

describe('QueueManager driver bullmq', () => {
  it('builds the driver on the DB of the container with the lanes of section queue, and writes a dispatch with tx in the transaction', async () => {
    const { app } = await boot({}, false, { queue: { default: 'bullmq', lanes: { task: ['tenant.*'] }, defaultLane: 'rest', drivers: { bullmq: { url: 'redis://redis.invalid' } } } });
    const queue = app.get(QUEUE);
    const driver = queue.driver();
    expect(driver).toBeInstanceOf(BullMqQueueDriver);
    expect((driver as BullMqQueueDriver).lanes.names).toEqual(['task', 'rest']);
    expect(['transactional', 'notify', 'dedupe', 'delay', 'priority', 'deadLetter'].filter((c) => !driver.supports(c))).toEqual([]);
    expect(driver.clock).toBeUndefined();
    const def = job({ kind: 'manager.bullmq_tx', schema: z.object({}), async handle() {} });
    const db = app.get(DB);
    const id = await db.transaction((tx) => queue.dispatch(def, {}, { tx }));
    expect(await db.select({ id: jobs.id, state: jobs.state }).from(jobs)).toEqual([{ id, state: 'queued' }]);
  });
});

describe('QueueManager.dispatchMany', () => {
  const def = job({ kind: 'manager.bulk.item', schema: z.object({ n: z.number().int() }), async handle() {} });

  it('refuses the batch before any enqueue when one payload fails the schema', async () => {
    const { app } = await boot({}, false, { queue: { default: 'postgres' } });
    const q = app.get(QUEUE);
    await expect(q.dispatchMany(def, [{ payload: { n: 1 } }, { payload: { n: 'two' } as unknown as { n: number } }])).rejects.toMatchObject({ code: 'queue.payload.invalid' });
    expect(await app.get(DB).$count(jobs)).toBe(0);
  });

  it('gives one dispatch per job on a driver with no bulk enqueue, in order', async () => {
    const { app } = await boot({}, false, { queue: { default: 'fake' } });
    const q = app.get(QUEUE);
    const ids = await q.dispatchMany(def, [{ payload: { n: 1 } }, { payload: { n: 2 }, priority: 5 }]);
    const claimed = await q.driver().claim([def.kind], 'w', 1000, 2);
    expect(claimed.map((j) => [j.id, j.payload, j.priority])).toEqual([
      [ids[1], { n: 2 }, 5],
      [ids[0], { n: 1 }, 0],
    ]);
  });
});

describe('QueueManager.workerLanes', () => {
  const section = resolveApps({ apps: { api: { runtime: 'node', processes: { web: { command: 'node web.mts' }, jobs: { command: 'node jobs.mts', lanes: ['task'] } } } } });

  it('takes the lanes of its process in section apps, and a --lanes flag before them', async () => {
    const { app } = await boot({}, false, { apps: section, queue: { worker: { lanes: ['fallback'] } } });
    const queue = app.get(QUEUE);
    expect(queue.workerLanes({ process: 'api.jobs', argv: [] })).toEqual(['task']);
    expect(queue.workerLanes({ process: 'api.jobs', argv: ['node', 'main.mts', '--lanes', 'operator,maintenance'] })).toEqual(['operator', 'maintenance']);
    expect(queue.workerLanes({ process: 'api.web', argv: [] })).toEqual(['fallback']);
    expect(() => queue.workerLanes({ process: 'api.nope', argv: [] })).toThrowError(/names no process of section apps/);
  });
});

describe('QueueManager.reconcilePass', () => {
  it('emits queue.effect.escalated on the kernel event bus, and the outbox relay delivers it', async () => {
    const { app } = await boot({}, false, { queue: { effects: { orphanSeconds: 1 } } });
    const got: EffectEscalatedEvent[] = [];
    app.events.on(effectEscalated, (e) => void got.push(e));
    const values = { name: 'test.orphan', key: 'k-1', state: 'uncertain', policy: 'reconcile', nextCheckAt: new Date('2000-01-01T00:00:00Z') };
    const [row] = await app.get(DB).insert(effects).values(values).returning({ id: effects.id });
    expect(await app.get(QUEUE).reconcilePass()?.runOnce()).toBe(1);
    await app.get(OUTBOX).relay();
    expect(got).toEqual([{ id: row?.id, name: 'test.orphan', key: 'k-1', job_id: null, checks: 1, reason: 'no check is registered for the effect name' }]);
  });
});

/** A project root with a kind contract of `kind` owned by `owner`, and `contracts/apps.json` with `apps`. */
async function kindsProject(kind: string, owner: string, apps: string[]): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, KINDS_DIR), { recursive: true });
  const payload = { type: 'object', required: ['videoId'], properties: { videoId: { type: 'string' } }, additionalProperties: false };
  await writeFile(join(root, KINDS_DIR, `${kind}.json`), JSON.stringify({ kind, owner, payload }));
  await writeFile(join(root, 'contracts/apps.json'), JSON.stringify({ apps: Object.fromEntries(apps.map((a) => [a, { runtime: 'node', path: `apps/${a}` }])) }));
  return root;
}

function fakeQueue(root: string, app?: string): { queue: QueueManager; driver: FakeQueueDriver } {
  const queue = new QueueManager({ default: 'fake', kinds: { root, ...(app ? { app } : {}) } }, createContainer());
  return { queue, driver: queue.driver() as FakeQueueDriver };
}

async function rejectionCode(call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (err) {
    if (err instanceof LaunchwrightError) return err.code;
    throw err;
  }
  throw new Error('the call did not reject');
}

function throwCode(call: () => unknown): string {
  try {
    call();
  } catch (err) {
    if (err instanceof LaunchwrightError) return err.code;
    throw err;
  }
  throw new Error('the call did not throw');
}

describe('QueueManager.dispatch of a remoteJob', () => {
  it('enqueues the payload of a kind that its contract allows', async () => {
    const { queue, driver } = fakeQueue(await kindsProject('remote.allowed', 'ai', ['api', 'ai']));
    const id = await queue.dispatch(remoteJob<{ videoId: string }>('remote.allowed'), { videoId: 'v1' });
    expect(driver.jobs.get(id)).toMatchObject({ kind: 'remote.allowed', payload: { videoId: 'v1' } });
  });

  it('refuses a kind with no contract file as queue.kind.unknown', async () => {
    const { queue, driver } = fakeQueue(await kindsProject('remote.known', 'ai', ['ai']));
    expect(await rejectionCode(queue.dispatch(remoteJob('remote.unknown'), { videoId: 'v1' }))).toBe('queue.kind.unknown');
    expect(driver.jobs.size).toBe(0);
  });

  it('refuses a payload that fails the contract schema as queue.payload.invalid', async () => {
    const { queue } = fakeQueue(await kindsProject('remote.bad_payload', 'ai', ['ai']));
    expect(await rejectionCode(queue.dispatch(remoteJob('remote.bad_payload'), { videoId: 7 }))).toBe('queue.payload.invalid');
  });

  it('refuses a kind whose owner is not in apps.json as queue.kind.owner.missing', async () => {
    const { queue } = fakeQueue(await kindsProject('remote.no_owner', 'ai', ['api']));
    expect(await rejectionCode(queue.dispatch(remoteJob('remote.no_owner'), { videoId: 'v1' }))).toBe('queue.kind.owner.missing');
  });

  it('enqueues any payload in a project with no kinds folder', async () => {
    // A project with no contracts/jobs/kinds/ folder keeps the behavior from before the contracts.
    const { queue, driver } = fakeQueue(await tmpDir());
    const id = await queue.dispatch(remoteJob('remote.free'), { anything: 1 });
    expect(driver.jobs.get(id)).toMatchObject({ kind: 'remote.free', payload: { anything: 1 } });
  });
});

const SQS = { queueUrl: 'https://sqs.eu-central-1.amazonaws.com/0/jobs', region: 'eu-central-1' };

/** A project root whose kind `kind` belongs to app `ai` with runtime python in `contracts/apps.json`. */
async function pythonOwnerProject(kind: string): Promise<string> {
  const root = await kindsProject(kind, 'ai', ['api', 'ai']);
  const apps = { api: { runtime: 'node', path: 'apps/api' }, ai: { runtime: 'python', path: 'apps/ai' } };
  await writeFile(join(root, 'contracts/apps.json'), JSON.stringify({ apps }));
  return root;
}

/** A project root with the kind contract of `kind`, owned by app `ai`, and no `contracts/apps.json`. */
async function sectionAppsProject(kind: string): Promise<string> {
  const root = await kindsProject(kind, 'ai', ['ai']);
  await rm(join(root, 'contracts/apps.json'));
  return root;
}

function dispatchEnvelope(kind: string): EventEnvelope {
  return {
    id: 'event-1',
    name: 'queue.dispatch',
    version: 1,
    occurred_at: '2026-01-01T00:00:00.000Z',
    tenant_id: null,
    actor: { type: 'system', id: null },
    payload: { kind, payload: { videoId: 'v1' } },
  };
}

describe('QueueManager dispatch of a kind that a Python app owns', () => {
  it('refuses dispatch on sqs as queue.kind.driver', async () => {
    const queue = new QueueManager({ default: 'sqs', drivers: { sqs: SQS }, kinds: { root: await pythonOwnerProject('guard.dispatch') } }, createContainer());
    expect(await rejectionCode(queue.dispatch(remoteJob('guard.dispatch'), { videoId: 'v1' }))).toBe('queue.kind.driver');
  });

  it('refuses dispatchMany on sqs as queue.kind.driver', async () => {
    const queue = new QueueManager({ default: 'sqs', drivers: { sqs: SQS }, kinds: { root: await pythonOwnerProject('guard.many') } }, createContainer());
    expect(await rejectionCode(queue.dispatchMany(remoteJob('guard.many'), [{ payload: { videoId: 'v1' } }]))).toBe('queue.kind.driver');
  });

  it('refuses the outbox relay of the kind on sqs with a queue.kind.driver cause', async () => {
    const queue = new QueueManager({ default: 'sqs', drivers: { sqs: SQS }, kinds: { root: await pythonOwnerProject('guard.outbox') } }, createContainer());
    await expect(queue.enqueueFromOutbox(dispatchEnvelope('guard.outbox'))).rejects.toMatchObject({ code: 'queue.job.permanent', cause: { code: 'queue.kind.driver' } });
  });

  it.each(['postgres', 'rabbitmq', 'bullmq'])('enqueues the kind on driver %s', async (name) => {
    // The fake stands in under the driver name: the guard reads the factory name of the default entry.
    const queue = new QueueManager({ default: name, kinds: { root: await pythonOwnerProject(`guard.${name}`) } }, createContainer());
    const driver = new FakeQueueDriver();
    queue.extend(name, () => driver);
    const id = await queue.dispatch(remoteJob(`guard.${name}`), { videoId: 'v1' });
    expect(driver.jobs.get(id)).toMatchObject({ kind: `guard.${name}` });
  });

  it('enqueues on a named entry whose driver key is rabbitmq', async () => {
    const root = await pythonOwnerProject('guard.entry');
    const queue = new QueueManager({ default: 'jobs', drivers: { jobs: { driver: 'rabbitmq' } }, kinds: { root } }, createContainer());
    const driver = new FakeQueueDriver();
    queue.extend('rabbitmq', () => driver);
    const id = await queue.dispatch(remoteJob('guard.entry'), { videoId: 'v1' });
    expect(driver.jobs.get(id)).toMatchObject({ kind: 'guard.entry' });
  });

  it('refuses a named entry whose driver key is sqs', async () => {
    const root = await pythonOwnerProject('guard.entry_sqs');
    const queue = new QueueManager({ default: 'jobs', drivers: { jobs: { driver: 'sqs' } }, kinds: { root } }, createContainer());
    queue.extend('sqs', () => new FakeQueueDriver());
    expect(await rejectionCode(queue.dispatch(remoteJob('guard.entry_sqs'), { videoId: 'v1' }))).toBe('queue.kind.driver');
  });

  it('reads the runtime from config section apps when contracts/apps.json is absent', async () => {
    const root = await sectionAppsProject('guard.section');
    const apps = resolveApps({ apps: { api: { runtime: 'node' }, ai: { runtime: 'python' } } });
    const { app } = await boot({}, false, { apps, queue: { default: 'sqs', drivers: { sqs: SQS }, kinds: { root } } });
    expect(await rejectionCode(app.get(QUEUE).dispatch(remoteJob('guard.section'), { videoId: 'v1' }))).toBe('queue.kind.driver');
  });

  it('enqueues on any driver for an app of config section apps with no runtime', async () => {
    const root = await sectionAppsProject('guard.no_runtime');
    const { app } = await boot({}, false, { apps: [{ name: 'ai' }], queue: { default: 'sqs', drivers: { sqs: SQS }, kinds: { root } } });
    const queue = app.get(QUEUE);
    const driver = new FakeQueueDriver();
    queue.extend('sqs', () => driver);
    const id = await queue.dispatch(remoteJob('guard.no_runtime'), { videoId: 'v1' });
    expect(driver.jobs.get(id)).toMatchObject({ kind: 'guard.no_runtime' });
  });
});

describe('QueueManager.worker with kind contracts', () => {
  it('stops an owner app with no handler for its kind', async () => {
    const { queue } = fakeQueue(await kindsProject('boot.unhandled', 'ai', ['api', 'ai']), 'ai');
    expect(throwCode(() => queue.worker())).toBe('queue.kind.unhandled');
  });

  it('stops an app with a handler for a kind of another app', async () => {
    const { queue } = fakeQueue(await kindsProject('boot.foreign', 'ai', ['api', 'ai']), 'api');
    queue.register(job({ kind: 'boot.foreign', schema: z.object({ videoId: z.string() }), async handle() {} }));
    expect(throwCode(() => queue.worker())).toBe('queue.kind.owner');
  });

  it('builds the worker of an owner app that handles its kind', async () => {
    const { queue } = fakeQueue(await kindsProject('boot.handled', 'ai', ['api', 'ai']), 'ai');
    queue.register(job({ kind: 'boot.handled', schema: z.object({ videoId: z.string() }), async handle() {} }));
    expect(() => workers.push(queue.worker())).not.toThrow();
  });

  it('builds any worker in a project with no kinds folder', async () => {
    const { queue } = fakeQueue(await tmpDir(), 'ai');
    expect(() => workers.push(queue.worker())).not.toThrow();
  });
});
