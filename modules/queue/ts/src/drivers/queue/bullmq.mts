import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, systemClock, z } from '@launchwrighthq/kernel';
import type { Job, Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { DEFAULT_LANE, kindMatches, Lanes } from '../../services/lanes.mts';
import { SentWakes, type WakeMessage, wakeMessage } from '../../services/wake.mts';
import { type ClaimedJob, type EnqueueInput, errorText, type Wake } from './contract.mts';
import { PostgresQueueDriver, pythonTableKeys } from './postgres.mts';

/** How long `takeWake` sleeps between two reads of its queues: the default of key `pollSliceMs`. */
const POLL_SLICE_MS = 100;

/**
 * Config of the `bullmq` driver.
 * - `url`: the Redis URL. Required.
 * - `prefix`: the BullMQ key prefix. Default `lw`.
 * - `stalledIntervalMs`: the shortest time between two stalled checks of one wake queue. Default 5000.
 * - `lanes`, `defaultLane`: the lane map; the queue manager fills them from `queue.lanes` and `queue.defaultLane`.
 * - `pollOnly`: kind patterns, without a payload rule, whose jobs get no wake message. A worker claims them by poll. Default `[]`.
 * - `pollSliceMs`: how long `takeWake` sleeps between two reads of its queues. Default 100.
 * - `wakeLockMs`: the BullMQ lock of a taken wake message. A taker that dies holds the message for this long. Default 30000.
 * - `maxStalls`: the stalls of one wake message after which BullMQ marks it failed. Default 1.
 * - `connectTimeoutMs`: the longest wait for the TCP connect to Redis, for the first connect result and for the answer to one command. Default 5000.
 */
export const bullMqQueueConfig = z.strictObject({
  url: z.string().min(1),
  prefix: z.string().min(1).default('lw'),
  stalledIntervalMs: z.number().int().positive().default(5_000),
  lanes: z.record(z.string().min(1), z.array(z.string().min(1))).default({}),
  defaultLane: z.string().min(1).default(DEFAULT_LANE),
  pollOnly: z.array(z.string().min(1)).default([]),
  pollSliceMs: z.number().int().positive().default(POLL_SLICE_MS),
  wakeLockMs: z.number().int().positive().default(30_000),
  maxStalls: z.number().int().positive().default(1),
  connectTimeoutMs: z.number().int().positive().default(5_000),
  /** The database URL of the Python driver. */
  dbUrl: z.string().min(1).optional(),
  ...pythonTableKeys,
});
export type BullMqQueueConfig = z.infer<typeof bullMqQueueConfig>;

/** The BullMQ classes and the Redis connection of a driver. `first` gives the error of the first connect, or undefined. */
interface Sdk {
  Queue: typeof Queue;
  Worker: typeof Worker;
  connection: Redis;
  first: Promise<unknown>;
}

/** A wake message that this process holds under the lock of `token`. */
interface Taken {
  job: Job<WakeMessage>;
  token: string;
}

/** Resolves when the connect that is open on `c` ends: with its error, or with undefined. */
function firstConnect(c: Redis): Promise<unknown> {
  if (c.status === 'wait') return c.connect().then(() => undefined, (err: unknown) => err);
  if (c.status !== 'connecting' && c.status !== 'connect') return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const done = (): void => {
      c.off('ready', done);
      c.off('close', done);
      resolve(undefined);
    };
    c.once('ready', done);
    c.once('close', done);
  });
}

/**
 * Jobs live in Postgres rows, as with the `postgres` driver. BullMQ carries a wake message
 * `{ id, generation, kind }` per job that becomes claimable, on the BullMQ queue `wake-<lane>` of the
 * job kind, under the key prefix `prefix`. A worker takes the message, claims the row and commits,
 * then removes the message. The row stays the truth, and the claim poll finds a job whose wake was
 * lost. An enqueue in the caller's transaction sends no wake: the row is not visible before the commit.
 * A command fails at once while the connection is down, and after 5 s when Redis gives no answer,
 * so an enqueue and a worker never wait longer for Redis.
 */
export class BullMqQueueDriver extends PostgresQueueDriver {
  readonly cfg: BullMqQueueConfig;
  readonly lanes: Lanes;
  private sdk: Promise<Sdk> | undefined;
  private readonly queues = new Map<string, Queue<WakeMessage>>();
  private readonly workers = new Map<string, Worker<WakeMessage>>();
  /** When this process ran the stalled check of each lane, on the driver clock. Another replica keeps its own times, and Redis runs one check per interval. */
  private readonly checkedAt = new Map<string, number>();

  constructor(
    cfg: Record<string, unknown>,
    db: Db,
    private readonly given?: Redis,
    clock?: Clock,
    private readonly log?: Logger,
  ) {
    super(db, 'bullmq', undefined, clock);
    this.cfg = bullMqQueueConfig.parse(cfg);
    this.lanes = new Lanes(this.cfg.lanes, this.cfg.defaultLane);
    for (const lane of this.lanes.names) {
      if (lane.includes(':')) {
        throw new LaunchwrightError('queue.bullmq.lane', `Lane "${lane}" has a colon, and BullMQ refuses a colon in a queue name. Rename the lane in config queue.lanes.`, { context: { lane } });
      }
    }
    for (const pattern of this.cfg.pollOnly) {
      if (/[[\]]/.test(pattern)) {
        throw new LaunchwrightError('queue.lane.pattern', `pollOnly pattern "${pattern}" has a payload rule; use a kind pattern such as gpu.*.`, { context: { lane: 'pollOnly', pattern } });
      }
    }
  }

  /** The BullMQ queue of `lane`: `wake-<lane>`. */
  queueOf(lane: string): string {
    return `wake-${lane}`;
  }

  private redisError(err: unknown): void {
    this.log?.debug('queue.bullmq.redis_error', { error: errorText(err) });
  }

  /** BullMQ, ioredis and the connection, loaded on the first wake call, so an app on another driver never loads them. */
  private load(): Promise<Sdk> {
    this.sdk ??= Promise.all([import('bullmq'), import('ioredis')]).then(([bull, redis]) => {
      // BullMQ needs maxRetriesPerRequest null. Without the offline queue, a command fails at once while the connection is down.
      // commandTimeout fails a command that gets no answer, and socketTimeout ends the silent connection, so the next command fails at once.
      const timeout = this.cfg.connectTimeoutMs;
      const limits = { connectTimeout: timeout, commandTimeout: timeout, socketTimeout: timeout };
      const connection = this.given ?? new redis.Redis(this.cfg.url, { lazyConnect: true, maxRetriesPerRequest: null, enableOfflineQueue: false, ...limits });
      if (this.given === undefined) connection.on('error', (err) => this.redisError(err));
      return { Queue: bull.Queue, Worker: bull.Worker, connection, first: this.bounded(firstConnect(connection)) };
    });
    return this.sdk;
  }

  /** The result of `first`, or a `queue.bullmq.connect` error when `first` is open after `connectTimeoutMs` on the driver clock. */
  private async bounded(first: Promise<unknown>): Promise<unknown> {
    const stop = new AbortController();
    const timeout = this.cfg.connectTimeoutMs;
    const late = (this.clock ?? systemClock).sleep(timeout, stop.signal).then(
      () => new LaunchwrightError('queue.bullmq.connect', `Redis gave no connect result in ${timeout} ms.`, { context: { key: 'url' } }),
      () => undefined,
    );
    try {
      return await Promise.race([first, late]);
    } finally {
      stop.abort();
    }
  }

  /** The SDK on a ready connection. Throws `queue.bullmq.connect` while Redis is down: ioredis connects again by itself. */
  private async ready(): Promise<Sdk> {
    const sdk = await this.load();
    const cause = await sdk.first;
    if (sdk.connection.status !== 'ready') {
      throw new LaunchwrightError('queue.bullmq.connect', 'Redis is not connected. The connection retries by itself.', { cause, context: { key: 'url' } });
    }
    return sdk;
  }

  private async queue(lane: string): Promise<Queue<WakeMessage>> {
    const sdk = await this.ready();
    let q = this.queues.get(lane);
    if (!q) {
      q = new sdk.Queue<WakeMessage>(this.queueOf(lane), { connection: sdk.connection, prefix: this.cfg.prefix });
      q.on('error', (err) => this.redisError(err));
      this.queues.set(lane, q);
    }
    return q;
  }

  /** The BullMQ worker that reads the wake queue of `lane`. It runs no processor: `takeWake` fetches by hand. */
  private async worker(lane: string): Promise<Worker<WakeMessage>> {
    const sdk = await this.ready();
    let w = this.workers.get(lane);
    if (!w) {
      w = new sdk.Worker<WakeMessage>(this.queueOf(lane), null, {
        connection: sdk.connection,
        prefix: this.cfg.prefix,
        autorun: false,
        lockDuration: this.cfg.wakeLockMs,
        stalledInterval: this.cfg.stalledIntervalMs,
        // With the default 1, a stalled message returns to wait once. BullMQ marks it failed on the next stall, and `next` removes it.
        maxStalledCount: this.cfg.maxStalls,
        // A message of another producer may carry no remove option.
        removeOnComplete: { count: 0 },
        removeOnFail: { count: 0 },
      });
      w.on('error', (err) => this.redisError(err));
      this.workers.set(lane, w);
    }
    return w;
  }

  /** Closes and forgets BullMQ objects, so the next call builds them again. One whose first command failed stays broken. */
  private forget(held: Map<string, { close(): Promise<void> }>): void {
    for (const o of held.values()) o.close().catch((err: unknown) => this.redisError(err));
    held.clear();
  }

  /** Sends one wake message to the queue of the job's lane. A failure is a warning: the claim poll finds the job instead. A `pollOnly` kind gets none. */
  async publish(wake: Wake): Promise<void> {
    if (this.cfg.pollOnly.some((p) => kindMatches(p, wake.kind))) return;
    try {
      const queue = await this.queue(this.lanes.laneOf(wake.kind, wake.payload));
      // A second wake of one job and generation has the same BullMQ id, so it adds nothing.
      await queue.add(wake.kind, { id: wake.id, generation: wake.generation, kind: wake.kind }, { jobId: `${wake.id}.${wake.generation}`, attempts: 1, removeOnComplete: true, removeOnFail: true });
    } catch (err) {
      this.forget(this.queues);
      this.log?.warn('queue.bullmq.publish_failed', { id: wake.id, error: errorText(err) });
    }
  }

  protected override async woken(wakes: Wake[]): Promise<void> {
    for (const w of wakes) await this.publish(w);
  }

  override async enqueue(j: EnqueueInput): Promise<string> {
    const id = await super.enqueue(j);
    const due = j.runAt === undefined || j.runAt.getTime() <= (this.clock ?? systemClock).now();
    // A new row has generation 0. A dedupe hit holds its own generation, so this wake is stale there and dropped.
    if (due && j.tx === undefined) await this.publish({ kind: j.kind, id, generation: 0, payload: j.payload });
    return id;
  }

  override async enqueueMany(list: readonly EnqueueInput[], tx?: Db): Promise<string[]> {
    const ids = await super.enqueueMany(list, tx);
    if (tx !== undefined) return ids;
    const now = (this.clock ?? systemClock).now();
    for (const [i, j] of list.entries()) {
      const id = ids[i];
      if (id !== undefined && (j.runAt === undefined || j.runAt.getTime() <= now)) await this.publish({ kind: j.kind, id, generation: 0, payload: j.payload });
    }
    return ids;
  }

  /** Runs the BullMQ stalled check on the wake queue of `lane`, when `stalledIntervalMs` passed since the last one of this process. */
  private async stalled(lane: string, w: Worker<WakeMessage>): Promise<void> {
    const now = (this.clock ?? systemClock).now();
    const last = this.checkedAt.get(lane);
    if (last !== undefined && now - last < this.cfg.stalledIntervalMs) return;
    this.checkedAt.set(lane, now);
    await w.backend.moveStalledJobsToWait();
  }

  /**
   * Returns the wake messages of a dead taker to their queues: the BullMQ stalled check on the wake
   * queue of each lane, every lane when none is named. A message whose lock ended returns to wait
   * once, and the next read removes it after its second stall. `takeWake` runs the check by itself.
   */
  async recoverStalled(lanes: readonly string[] = []): Promise<void> {
    try {
      for (const lane of lanes.length > 0 ? lanes : this.lanes.names) await this.stalled(lane, await this.worker(lane));
    } catch (cause) {
      this.forget(this.workers);
      throw new LaunchwrightError('queue.bullmq.consume', 'Cannot run the stalled check of the BullMQ wake queues.', { cause });
    }
  }

  /** The next message of the wake queues of `lanes`, reading every `pollSliceMs` until `timeoutMs` passes. One pass at least. It never blocks on Redis. */
  private async next(lanes: readonly string[], owner: string, timeoutMs: number): Promise<Taken | null> {
    const clock = this.clock ?? systemClock;
    const end = clock.now() + timeoutMs;
    for (;;) {
      for (const lane of lanes) {
        const w = await this.worker(lane);
        await this.stalled(lane, w);
        const token = `${owner}:${randomUUID()}`;
        const job = (await w.getNextJob(token, { block: false })) as Job<WakeMessage> | undefined;
        // BullMQ gave up on a message that stalled twice. Only a worker with a processor fails it by itself.
        if (job?.deferredFailure) await this.settle({ job, token }, 'failed');
        else if (job) return { job, token };
      }
      if (clock.now() >= end) return null;
      await clock.sleep(Math.min(this.cfg.pollSliceMs, Math.max(1, end - clock.now())));
    }
  }

  /** Removes a taken message, as done or as failed, or returns it to wait. A failure is a warning: the stalled check returns the message, and its next taker removes it. */
  private async settle({ job, token }: Taken, to: 'removed' | 'wait' | 'failed'): Promise<void> {
    try {
      if (to === 'wait') await job.moveToWait(token);
      else if (to === 'failed') await job.moveToFailed(new LaunchwrightError('queue.bullmq.stalled', job.deferredFailure), token, false);
      else await job.moveToCompleted(null, token, false);
    } catch (err) {
      this.log?.warn('queue.bullmq.settle_failed', { queue: job.queueName, message: job.id, to, error: errorText(err) });
    }
  }

  async takeWake(lanes: readonly string[], kinds: string[], owner: string, leaseMs: number, timeoutMs: number): Promise<ClaimedJob | null> {
    const clock = this.clock ?? systemClock;
    const end = clock.now() + timeoutMs;
    let names = lanes.length > 0 ? lanes : this.lanes.names;
    const sent = new SentWakes();
    for (;;) {
      const taken = await this.read(names, owner, end - clock.now());
      if (!taken) return null;
      const wake = wakeMessage(taken.job.data);
      if (!wake) {
        this.log?.warn('queue.bullmq.poison', { queue: taken.job.queueName, message: taken.job.id });
        await this.settle(taken, 'removed');
        return null;
      }
      if (wake.kind === undefined || kinds.includes(wake.kind)) return this.settleWake(taken, wake, () => this.claimOne(wake.id, wake.generation, kinds, owner, leaseMs));
      const again = await this.settleWake(taken, wake, () => this.waitingWake(wake.id, wake.generation));
      // The new message has the BullMQ id of the taken one, so it goes out after the removal.
      if (again) await this.publish(again);
      const left = end - clock.now();
      if (left <= 0) return null;
      // A lane that holds only wakes of other kinds must not hide the other lanes, nor make this loop spin.
      names = [...names.slice(1), ...names.slice(0, 1)];
      if (sent.cameAround(wake)) await clock.sleep(Math.min(this.cfg.pollSliceMs, left));
    }
  }

  /** `next`, with a failed read as `queue.bullmq.consume`. */
  private async read(lanes: readonly string[], owner: string, timeoutMs: number): Promise<Taken | null> {
    try {
      return await this.next(lanes, owner, timeoutMs);
    } catch (cause) {
      this.forget(this.workers);
      throw new LaunchwrightError('queue.bullmq.consume', 'Cannot read the BullMQ wake queues.', { cause });
    }
  }

  /** Runs `act` for a taken message, then removes it. A failure of `act` returns the message to wait. */
  private async settleWake<T>(taken: Taken, wake: WakeMessage, act: () => Promise<T>): Promise<T> {
    let done: T;
    try {
      done = await act();
    } catch (cause) {
      await this.settle(taken, 'wait');
      throw new LaunchwrightError('queue.bullmq.claim', `Cannot claim job ${wake.id} of a wake message. The message goes back to its queue.`, { cause, context: { id: wake.id } });
    }
    await this.settle(taken, 'removed');
    return done;
  }

  async close(): Promise<void> {
    const sdk = this.sdk;
    this.sdk = undefined;
    this.checkedAt.clear();
    for (const w of this.workers.values()) await w.close(true);
    for (const q of this.queues.values()) await q.close();
    this.workers.clear();
    this.queues.clear();
    if (sdk && this.given === undefined) (await sdk).connection.disconnect();
  }
}
