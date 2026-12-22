// BullMQ needs Redis Lua with cmsgpack, which ioredis-mock does not have, so the bullmq driver runs
// on the Redis of lw test (the database index of this worker) and on the worker database.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { type AddressInfo, createServer, type Socket } from 'node:net';
import { createDb, DB, type Db } from '@launchwrighthq/db';
import { createTestDb, sourceDatabase } from '@launchwrighthq/db/testing';
import { createContainer, jsonLogger, z } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { Queue, Worker } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type AnyJobDef, BullMqQueueDriver, type ClaimedJob, type GaugeSink, job, jobs, type QueueDriver, QueueManager, QueueMetrics, QueueWorker } from '../../../../src/index.mts';
import { createQueueTables, queueContract, queueNotifyContract, redisTestUrl } from '../../../../src/testing/index.mts';

const URL = await sourceDatabase({});
const NAMES = ['jobs', 'outbox', 'outbox_deliveries', 'inbound', 'schedules', 'effects', 'pauses'];
const queue = Object.fromEntries(NAMES.map((n) => [n, `lwqb_${n}_p${process.pid}`]));
const db = await createDb({ driver: 'pg', url: URL, tables: { queue } });
const redis = new Redis(redisTestUrl(), { maxRetriesPerRequest: null });
const STALLED_MS = 5_000;

const newPrefix = (): string => `lwtest-${randomUUID().slice(0, 8)}`;
const kind = (): string => `wake.k${randomUUID().replaceAll('-', '').slice(0, 10)}`;
const input = (k: string): { kind: string; payload: object; tenantId: null } => ({ kind: k, payload: {}, tenantId: null });

async function row(id: string): Promise<typeof jobs.$inferSelect | undefined> {
  const [r] = await db.select().from(jobs).where(eq(jobs.id, id));
  return r;
}

beforeAll(async () => {
  await createQueueTables(db);
});
afterAll(async () => {
  for (const table of Object.values(queue)) await db.execute(sql`drop table if exists ${sql.identifier(table)} cascade`);
  await db.close();
  await redis.quit();
});

describe('bullmq driver contract on the test Redis and Postgres', () => {
  const opened: QueueDriver[] = [];
  afterAll(async () => {
    for (const d of opened.splice(0)) await d.close?.();
  });
  const make = (): QueueDriver => {
    const d = new BullMqQueueDriver({ url: redisTestUrl(), prefix: newPrefix() }, db, undefined, fakeClock());
    opened.push(d);
    return d;
  };
  runContract(queueContract, make);
  runContract(queueNotifyContract, make);
});

describe('BullMqQueueDriver', () => {
  let prefix: string;
  let lines: Array<Record<string, unknown>>;
  let probe: Queue;
  const closers: Array<() => Promise<unknown>> = [];

  beforeEach(() => {
    prefix = newPrefix();
    lines = [];
    probe = new Queue('wake-default', { connection: redis, prefix });
    closers.push(() => probe.close());
  });
  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length > 0) await redis.del(...keys);
  });

  const log = jsonLogger({ write: (l: string) => void lines.push(JSON.parse(l) as Record<string, unknown>) });
  const logged = (msg: string): Array<Record<string, unknown>> => lines.filter((l) => Object.values(l).includes(msg));

  function driver(cfg: Record<string, unknown> = {}, on: Db = db, clock?: ReturnType<typeof fakeClock>): BullMqQueueDriver {
    const d = new BullMqQueueDriver({ url: redisTestUrl(), prefix, ...cfg }, on, undefined, clock, log);
    closers.push(() => d.close());
    return d;
  }

  function worker(d: QueueDriver, defs: AnyJobDef[], pollMs = 1_000): QueueWorker {
    const w = new QueueWorker(
      { driver: d, jobs: () => new Map(defs.map((def) => [def.kind, def])), container: createContainer(), log, backoff: { baseMs: 1, maxMs: 1 } },
      { concurrency: 2, heartbeatMs: 3_600_000, leaseMs: 5_000, pollMs, maintenanceMs: 3_600_000 },
    );
    closers.push(() => w.stop());
    return w;
  }

  /** The wake messages that Redis holds for the default lane, in every BullMQ state. */
  async function messages(): Promise<number> {
    return Object.values(await probe.getJobCounts()).reduce((sum, n) => sum + n, 0);
  }

  /** A taker that never removes its message: a BullMQ worker of the wake queue with no processor. */
  function deadTaker(): Worker {
    const w = new Worker('wake-default', null, { connection: redis, prefix, autorun: false });
    closers.push(() => w.close(true));
    return w;
  }

  /** Ends the lock of a taken message and lets the next stalled check run: the two waits of a dead taker. */
  async function expire(message: string, clock: ReturnType<typeof fakeClock>): Promise<void> {
    await redis.del(`${prefix}:wake-default:${message}:lock`, `${prefix}:wake-default:stalled-check`);
    await clock.advance(STALLED_MS);
  }

  it('adds one wake message of the layout to wake-<lane> for a due job, and none for a later job', async () => {
    const d = driver({ lanes: { task: ['tenant.*'] } });
    const k = kind();
    const id = await d.enqueue(input(k));
    await d.enqueue({ ...input(k), runAt: new Date(Date.now() + 3_600_000) });
    const t = await d.enqueue(input('tenant.sync'));
    const [message, ...rest] = await probe.getJobs();
    expect(rest).toEqual([]);
    expect(message).toMatchObject({ id: `${id}.0`, name: k, data: { id, generation: 0, kind: k }, opts: { attempts: 1, removeOnComplete: true, removeOnFail: true } });
    expect(await redis.lrange(`${prefix}:wake-task:wait`, 0, -1)).toEqual([`${t}.0`]);
  });

  it('adds the wake message of each due job of enqueueMany, and none with tx', async () => {
    const d = driver();
    const k = kind();
    const [due] = await d.enqueueMany([input(k), { ...input(k), runAt: new Date(Date.now() + 3_600_000) }]);
    expect(await redis.lrange(`${prefix}:wake-default:wait`, 0, -1)).toEqual([`${due}.0`]);
    await probe.drain();
    const inTx = await db.transaction((tx) => d.enqueueMany([input(k)], tx));
    expect((await row(inTx[0] ?? ''))?.state).toBe('queued');
    expect(await messages()).toBe(0);
  });

  it('gives an idle worker the job through takeWake before its poll time ends', async () => {
    const taken: Array<ClaimedJob | null> = [];
    let idle: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => (idle = resolve));
    class Probed extends BullMqQueueDriver {
      override async takeWake(...args: Parameters<BullMqQueueDriver['takeWake']>): Promise<ClaimedJob | null> {
        idle();
        const got = await super.takeWake(...args);
        taken.push(got);
        return got;
      }
    }
    const d = new Probed({ url: redisTestUrl(), prefix }, db, undefined, undefined, log);
    closers.push(() => d.close());
    let ran: (id: string) => void = () => undefined;
    const done = new Promise<string>((resolve) => (ran = resolve));
    const def = job({ kind: kind(), schema: z.object({}), async handle(_p, ctx) {
      ran(ctx.id);
    } });
    worker(d, [def], 5_000).start();
    await entered;
    const id = await d.enqueue(input(def.kind));
    expect(await done).toBe(id);
    expect(taken.find((j) => j !== null)?.id).toBe(id);
    expect(await messages()).toBe(0);
  });

  it('runs the job by the claim poll when its wake message is lost', async () => {
    const d = driver();
    let runs = 0;
    const def = job({ kind: kind(), schema: z.object({}), async handle() {
      runs += 1;
    } });
    const id = await d.enqueue(input(def.kind));
    await probe.drain();
    expect(await messages()).toBe(0);
    expect(await worker(d, [def]).runOnce()).toBe(1);
    expect(runs).toBe(1);
    expect((await row(id))?.state).toBe('succeeded');
  });

  it('returns the id and saves the row when Redis is unreachable, and logs queue.bullmq.publish_failed', async () => {
    // Port 9 of the loopback is the discard service, which no test host runs: the connect is refused at once.
    const d = driver({ url: 'redis://127.0.0.1:9' });
    const k = kind();
    const id = await d.enqueue(input(k));
    const second = await d.enqueue(input(k));
    expect((await row(id))?.state).toBe('queued');
    expect(logged('queue.bullmq.publish_failed').map((l) => l.id)).toEqual([id, second]);
    await expect(d.takeWake([], [k], 'w1', 5_000, 0)).rejects.toMatchObject({ code: 'queue.bullmq.consume' });
    expect((await d.claim([k], 'w1', 5_000, 2)).map((j) => j.id).sort()).toEqual([id, second].sort());
  });

  it('returns the id and fails the read when Redis accepts the connect and never answers', async () => {
    const sockets: Socket[] = [];
    const silent = createServer((socket) => void sockets.push(socket));
    closers.push(async () => {
      for (const socket of sockets) socket.destroy();
      silent.close();
      await once(silent, 'close');
    });
    silent.listen(0, '127.0.0.1');
    await once(silent, 'listening');
    const clock = fakeClock();
    const d = driver({ url: `redis://127.0.0.1:${(silent.address() as AddressInfo).port}` }, db, clock);
    const k = kind();
    const pending = d.enqueue(input(k));
    // The driver starts its wait for the connect result before the connect reaches the server.
    await once(silent, 'connection');
    await clock.advance(5_000);
    const id = await pending;
    expect((await row(id))?.state).toBe('queued');
    expect(logged('queue.bullmq.publish_failed').map((l) => l.id)).toEqual([id]);
    await expect(d.takeWake([], [k], 'w1', 5_000, 0)).rejects.toMatchObject({ code: 'queue.bullmq.consume' });
  });

  it('claims nothing for a stale message and removes it', async () => {
    const d = driver();
    const k = kind();
    const id = await d.enqueue(input(k));
    await db.update(jobs).set({ generation: 2 }).where(eq(jobs.id, id));
    expect(await d.takeWake([], [k], 'w1', 5_000, 0)).toBeNull();
    expect((await row(id))?.state).toBe('queued');
    expect(await messages()).toBe(0);
  });

  it('puts the wake of another kind behind the other messages of its lane', async () => {
    const d = driver();
    const [mine, other] = [kind(), kind()];
    const theirs = await d.enqueue(input(other));
    const own = await d.enqueue(input(mine));
    expect(await d.takeWake([], [mine], 'w1', 5_000, 0)).toBeNull();
    // BullMQ adds at the head of the list and takes from its tail.
    expect(await redis.lrange(`${prefix}:wake-default:wait`, 0, -1)).toEqual([`${theirs}.0`, `${own}.0`]);
    expect(await d.takeWake([], [mine], 'w1', 5_000, 0)).toMatchObject({ id: own });
    expect(await d.takeWake([], [other], 'w2', 5_000, 0)).toMatchObject({ id: theirs });
    expect(await messages()).toBe(0);
  });

  it('reads past a backlog of wakes of another kind in one wait', async () => {
    const d = driver();
    const [mine, other] = [kind(), kind()];
    for (let n = 0; n < 20; n++) await d.enqueue(input(other));
    const own = await d.enqueue(input(mine));
    // With a sleep of pollSliceMs (100) after each wake, the 20 wakes take 2 seconds.
    expect(await d.takeWake([], [mine], 'w1', 5_000, 1_500)).toMatchObject({ id: own });
    expect(await messages()).toBe(20);
  });

  it('removes a wake with no kind whose job is of another kind', async () => {
    const d = driver();
    const id = await d.enqueue(input(kind()));
    await probe.drain();
    await probe.add('wake.old', { id, generation: 0 }, { jobId: `${id}.0` });
    expect(await d.takeWake([], [kind()], 'w1', 5_000, 0)).toBeNull();
    expect(await messages()).toBe(0);
    expect((await row(id))?.state).toBe('queued');
  });

  it('logs queue.bullmq.poison for data that is not { id, generation } and removes the message', async () => {
    const d = driver();
    await probe.add('wake.poison', { nope: true });
    expect(await d.takeWake([], [], 'w1', 5_000, 0)).toBeNull();
    expect(logged('queue.bullmq.poison')).toHaveLength(1);
    expect(await messages()).toBe(0);
  });

  it('leaves the message in the wake queue when the claim fails with queue.bullmq.claim', async () => {
    // A database with no job table: each claim fails.
    const broken = await createTestDb();
    closers.push(() => broken.close());
    const d = driver({}, broken);
    const id = '0190f0f0-0000-7000-8000-000000000001';
    await probe.add('wake.claim', { id, generation: 0 }, { jobId: `${id}.0` });
    await expect(d.takeWake([], ['wake.claim'], 'w1', 5_000, 0)).rejects.toMatchObject({ code: 'queue.bullmq.claim', context: { id } });
    expect(await probe.getJobCounts('wait', 'active')).toEqual({ wait: 1, active: 0 });
  });

  it('returns the message of a dead taker to wait at the stalled check, where the next taker claims its job', async () => {
    const clock = fakeClock();
    const d = driver({ stalledIntervalMs: STALLED_MS }, db, clock);
    const k = kind();
    const id = await d.enqueue(input(k));
    expect((await deadTaker().getNextJob('dead:1', { block: false }))?.id).toBe(`${id}.0`);
    // The first check after the lock ends marks the message, and the next one moves it.
    await expire(`${id}.0`, clock);
    expect(await d.takeWake([], [k], 'w1', 5_000, 0)).toBeNull();
    await expire(`${id}.0`, clock);
    expect(await d.takeWake([], [k], 'w1', 5_000, 0)).toMatchObject({ id, attempts: 1 });
    expect(await messages()).toBe(0);
  });

  /** A dead taker takes the message of `id`, and two stalled checks after its lock ends return it to wait. */
  async function stall(d: BullMqQueueDriver, id: string, clock: ReturnType<typeof fakeClock>): Promise<void> {
    await deadTaker().getNextJob(`dead:${randomUUID()}`, { block: false });
    await expire(`${id}.0`, clock);
    await d.recoverStalled();
    await expire(`${id}.0`, clock);
    await d.recoverStalled();
  }

  it('removes the message of a dead taker after its second stall and claims nothing for it', async () => {
    const clock = fakeClock();
    const d = driver({ stalledIntervalMs: STALLED_MS }, db, clock);
    const k = kind();
    const id = await d.enqueue(input(k));
    await stall(d, id, clock);
    expect(await probe.getJobCounts('wait', 'active')).toEqual({ wait: 1, active: 0 });
    await stall(d, id, clock);
    expect(await d.takeWake([], [k], 'w1', 5_000, 0)).toBeNull();
    expect(await messages()).toBe(0);
    expect(await redis.exists(`${prefix}:wake-default:${id}.0`)).toBe(0);
    expect((await row(id))?.state).toBe('queued');
  });

  it('lets the next taker claim the job after a second stall when key maxStalls is 2', async () => {
    const clock = fakeClock();
    const d = driver({ stalledIntervalMs: STALLED_MS, maxStalls: 2 }, db, clock);
    const k = kind();
    const id = await d.enqueue(input(k));
    await stall(d, id, clock);
    await stall(d, id, clock);
    expect(await d.takeWake([], [k], 'w1', 5_000, 0)).toMatchObject({ id, attempts: 1 });
    expect(await messages()).toBe(0);
  });

  it('runs one stalled check per stalledIntervalMs in a process', async () => {
    const clock = fakeClock();
    const d = driver({ stalledIntervalMs: STALLED_MS }, db, clock);
    const check = `${prefix}:wake-default:stalled-check`;
    await d.recoverStalled();
    expect(await redis.exists(check)).toBe(1);
    await redis.del(check);
    await clock.advance(STALLED_MS - 1);
    await d.recoverStalled();
    expect(await redis.exists(check)).toBe(0);
    await clock.advance(1);
    await d.recoverStalled();
    expect(await redis.exists(check)).toBe(1);
  });

  it('stops the claim of a paused kind until the pause ends', async () => {
    const d = driver();
    const k = kind();
    const id = await d.enqueue(input(k));
    await d.pauseKind(k, '0190f0f0-0000-7000-8000-0000000000aa', 'test');
    closers.push(() => d.unpauseKind(k));
    expect(await d.takeWake([], [k], 'w1', 5_000, 0)).toBeNull();
    expect(await d.claim([k], 'w1', 5_000, 1)).toEqual([]);
    expect(await d.unpauseKind(k)).toBe(true);
    expect((await d.claim([k], 'w1', 5_000, 1)).map((j) => j.id)).toEqual([id]);
  });

  it('cancels a queued job and replays a dead job with a wake message of its generation', async () => {
    const d = driver();
    const k = kind();
    const cancelled = await d.enqueue(input(k));
    expect(await d.cancel(cancelled)).toBe('cancelled');
    expect((await row(cancelled))?.state).toBe('cancelled');
    const dead = await d.enqueue({ ...input(k), maxAttempts: 1 });
    expect((await d.claim([k], 'w1', 5_000, 1)).map((j) => j.id)).toEqual([dead]);
    await d.fail(dead, 'Error: boom', undefined, 'w1');
    expect((await d.deadLetters(10)).map((j) => j.id)).toContain(dead);
    await probe.drain();
    await d.replay(dead);
    const replayed = await row(dead);
    expect(replayed).toMatchObject({ state: 'queued', attempts: 0 });
    expect((await probe.getJobs()).map((m) => m.id)).toEqual([`${dead}.${replayed?.generation}`]);
  });

  it('counts the ready and the dead jobs of a kind in stats()', async () => {
    const d = driver();
    const k = kind();
    await d.enqueue(input(k));
    await d.enqueue(input(k));
    const dead = await d.enqueue({ ...input(k), maxAttempts: 1, priority: 5 });
    expect((await d.claim([k], 'w1', 5_000, 1)).map((j) => j.id)).toEqual([dead]);
    await d.fail(dead, 'Error: boom', undefined, 'w1');
    expect((await d.stats()).filter((s) => s.kind === k).map((s) => [s.depth, s.dead])).toEqual([[2, 1]]);
  });

  it('resumes a WaitFor job through a wake message of its new generation', async () => {
    const d = driver();
    let runs = 0;
    const def = job({ kind: kind(), schema: z.object({}), async handle(_p, ctx) {
      runs += 1;
      if (runs === 1) throw ctx.waitFor(`wake.done:${ctx.id}`);
      return { runs };
    } });
    const id = await d.enqueue(input(def.kind));
    const w = worker(d, [def]);
    await w.runOnce();
    expect((await row(id))?.state).toBe('waiting');
    await probe.drain();
    expect(await d.resume(`wake.done:${id}`)).toBe(1);
    const resumed = await row(id);
    expect((await probe.getJobs()).map((m) => m.id)).toEqual([`${id}.${resumed?.generation}`]);
    await w.runOnce();
    expect(await row(id)).toMatchObject({ state: 'succeeded', result: { runs: 2 } });
  });

  it('writes a dispatch with tx in the transaction, and a rollback leaves no row and no wake message', async () => {
    const container = createContainer();
    container.instance(DB, db);
    const manager = new QueueManager({ default: 'bullmq', drivers: { bullmq: { url: redisTestUrl(), prefix } } }, container);
    closers.push(() => manager.close());
    const def = job({ kind: kind(), schema: z.object({}), async handle() {} });
    let id = '';
    const rollback = new Error('rollback');
    await expect(
      db.transaction(async (tx) => {
        id = await manager.dispatch(def, {}, { tx });
        const [inside] = await tx.select({ state: jobs.state }).from(jobs).where(eq(jobs.id, id));
        expect(inside).toEqual({ state: 'queued' });
        expect(await row(id)).toBeUndefined();
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(await row(id)).toBeUndefined();
    expect(await messages()).toBe(0);
    const kept = await db.transaction((tx) => manager.dispatch(def, {}, { tx }));
    expect((await row(kept))?.state).toBe('queued');
    expect(await messages()).toBe(0);
  });

  it('writes Redis keys of the wake queues only after an enqueue, a run and a dead job', async () => {
    const d = driver();
    const ok = job({ kind: kind(), schema: z.object({}), async handle() {} });
    const bad = job({ kind: kind(), schema: z.object({}), maxAttempts: 1, async handle() {
      throw new Error('boom');
    } });
    await d.enqueue(input(ok.kind));
    const dead = await d.enqueue({ ...input(bad.kind), maxAttempts: 1 });
    await d.enqueue(input(kind()));
    expect(await worker(d, [ok, bad]).runOnce()).toBe(2);
    expect((await row(dead))?.state).toBe('dead');
    expect((await d.deadLetters(100)).map((j) => j.id)).toContain(dead);
    const keys = await redis.keys(`${prefix}:*`);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((key) => !key.startsWith(`${prefix}:wake-default:`))).toEqual([]);
  });

  it('sends the queue gauges of a bullmq driver through QueueMetrics', async () => {
    const d = driver();
    const k = kind();
    await d.enqueue(input(k));
    const dead = await d.enqueue({ ...input(k), maxAttempts: 1, priority: 5 });
    await d.claim([k], 'w1', 5_000, 1);
    await d.fail(dead, 'Error: boom', undefined, 'w1');
    const values = new Map<string, number>();
    const sink: GaugeSink = { gauge: (name, value, tags) => void values.set(`${name}{${tags?.queue ?? ''}}`, value) };
    const sent = await new QueueMetrics({ driver: d, kinds: () => [k], sink: () => sink, intervalMs: 1_000 }).send();
    expect(sent.find((s) => s.kind === k)).toMatchObject({ depth: 1, dead: 1 });
    expect([values.get(`queue.depth{${k}}`), values.get(`queue.dead{${k}}`), values.has(`queue.oldest.age.seconds{${k}}`)]).toEqual([1, 1, true]);
  });
});
