import { randomUUID } from 'node:crypto';
import { uuidv7 } from '@launchwrighthq/db';
import { BaseDriver, type Clock, LaunchwrightError, systemClock, type TraceCarrier, z } from '@launchwrighthq/kernel';
import type { Job, Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { checkEnqueue } from '../../services/checks.mts';
import { type ClaimedJob, type DeadJob, type EnqueueInput, enqueueTrace, QUEUE_SPEC_VERSION, type QueueDriver } from './contract.mts';

/**
 * Config of the `bullmq` driver.
 * - `url`: the Redis URL. Required.
 * - `prefix`: the BullMQ key prefix. Default `lw`.
 * - `stalledIntervalMs`: how often BullMQ returns jobs with an ended lease to the queue. Default 5000.
 */
export const bullMqQueueConfig = z.strictObject({
  url: z.string().min(1),
  prefix: z.string().min(1).default('lw'),
  stalledIntervalMs: z.number().int().positive().default(5_000),
});
export type BullMqQueueConfig = z.infer<typeof bullMqQueueConfig>;

/** The job data in BullMQ: the payload plus the job columns that BullMQ does not keep. */
interface Data {
  payload: unknown;
  tenantId: string | null;
  runAt: string;
  priority: number;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  dedupeKey: string | null;
  /** The trace of the producer. Data of an older release has none. */
  trace?: TraceCarrier | null;
}

interface Held {
  job: Job<Data>;
  token: string;
  owner: string;
}

/** The queue that holds dead jobs. BullMQ has no dead-letter queue, so the driver adds one. */
const DEAD = 'lw.dead_letter';

/** The BullMQ classes and the Redis connection of a driver. */
interface Sdk {
  Queue: typeof Queue;
  Worker: typeof Worker;
  connection: Redis;
}

/** Our priority (higher first, -32768 to 32767) as a BullMQ priority (lower first, 1 and up). */
const bullPriority = (p: number): number => 32768 - p;

function lockError(cause: unknown, id: string, action: string): LaunchwrightError {
  return new LaunchwrightError('queue.job.state', `Cannot ${action} job ${id}: BullMQ refused the lock. It was taken, or its lease ended.`, {
    cause,
    context: { id, action },
  });
}

/**
 * BullMQ on Redis: one BullMQ queue per job kind, read with manual job fetching. BullMQ retries are
 * off (`attempts: 1`); the driver keeps `attempts`, `maxAttempts` and `lastError` in the job data and
 * moves a retry to the delayed set. A dead job moves to the queue `lw.dead_letter`.
 * Dedupe uses BullMQ deduplication, which holds until the job completes or fails.
 */
export class BullMqQueueDriver extends BaseDriver implements QueueDriver {
  private readonly cfg: BullMqQueueConfig;
  private readonly given: Redis | undefined;
  private sdk: Promise<Sdk> | undefined;
  private readonly queues = new Map<string, Queue<Data>>();
  private readonly workers = new Map<string, Worker<Data>>();
  private readonly held = new Map<string, Held>();
  /** The clock of the run and retry times. BullMQ times its delayed set on the Redis clock. */
  readonly clock: Clock;

  constructor(cfg: Record<string, unknown>, connection?: Redis, clock: Clock = systemClock) {
    super('bullmq', QUEUE_SPEC_VERSION, ['delay', 'priority', 'deadLetter', 'dedupe']);
    this.cfg = bullMqQueueConfig.parse(cfg);
    this.given = connection;
    this.clock = clock;
  }

  /** BullMQ, ioredis and the connection, loaded on the first call, so an app on another driver never loads them. */
  private load(): Promise<Sdk> {
    this.sdk ??= Promise.all([import('bullmq'), import('ioredis')]).then(([bull, redis]) => ({
      Queue: bull.Queue,
      Worker: bull.Worker,
      connection: this.given ?? new redis.Redis(this.cfg.url, { lazyConnect: true, maxRetriesPerRequest: null }),
    }));
    return this.sdk;
  }

  private async queue(kind: string): Promise<Queue<Data>> {
    const sdk = await this.load();
    let q = this.queues.get(kind);
    if (!q) {
      q = new sdk.Queue<Data>(kind, { connection: sdk.connection, prefix: this.cfg.prefix });
      this.queues.set(kind, q);
    }
    return q;
  }

  private async worker(kind: string): Promise<Worker<Data>> {
    const sdk = await this.load();
    let w = this.workers.get(kind);
    if (!w) {
      w = new sdk.Worker<Data>(kind, null, {
        connection: sdk.connection,
        prefix: this.cfg.prefix,
        autorun: false,
        stalledInterval: this.cfg.stalledIntervalMs,
        // The driver counts attempts itself, so BullMQ never fails a job for stalling.
        maxStalledCount: Number.MAX_SAFE_INTEGER,
      });
      this.workers.set(kind, w);
      void w.startStalledCheckTimer();
    }
    return w;
  }

  async enqueue(j: EnqueueInput): Promise<string> {
    checkEnqueue(this, j);
    const queue = await this.queue(j.kind);
    // BullMQ stamps the job once its connection is ready and counts `delay` from that stamp,
    // so the clock is read after the connection: the first enqueue of a process waits for it.
    await queue.waitUntilReady();
    const now = this.clock.now();
    const runAt = j.runAt && j.runAt.getTime() > now ? j.runAt : new Date(now);
    const data: Data = {
      payload: j.payload ?? {},
      tenantId: j.tenantId,
      runAt: runAt.toISOString(),
      priority: j.priority ?? 0,
      attempts: 0,
      maxAttempts: j.maxAttempts ?? 5,
      lastError: null,
      dedupeKey: j.dedupeKey ?? null,
      trace: enqueueTrace(j),
    };
    const added = await queue.add(j.kind, data, {
      jobId: uuidv7(),
      attempts: 1,
      delay: runAt.getTime() - now,
      priority: bullPriority(data.priority),
      removeOnComplete: true,
      removeOnFail: true,
      ...(j.dedupeKey !== undefined ? { deduplication: { id: `${j.kind}:${j.dedupeKey}` } } : {}),
    });
    return added.id as string;
  }

  async claim(kinds: string[], owner: string, leaseMs: number, limit: number): Promise<ClaimedJob[]> {
    const out: ClaimedJob[] = [];
    for (const kind of kinds.length > 0 ? kinds : [...this.queues.keys()].filter((k) => k !== DEAD)) {
      const w = await this.worker(kind);
      while (out.length < limit) {
        const token = `${owner}:${randomUUID()}`;
        const job = (await w.getNextJob(token, { block: false })) as Job<Data> | undefined;
        if (!job) break;
        const id = job.id as string;
        const attempts = job.data.attempts + 1;
        if (attempts > job.data.maxAttempts) {
          // A job whose lease ended on its last attempt: the sweeper rule of contracts/jobs/states.json.
          await this.bury({ job, token, owner }, { ...job.data, lastError: 'lease expired' });
          continue;
        }
        await job.updateData({ ...job.data, attempts });
        await job.extendLock(token, leaseMs);
        this.held.set(id, { job, token, owner });
        out.push({
          id,
          kind,
          payload: job.data.payload,
          tenantId: job.data.tenantId,
          priority: job.data.priority,
          runAt: new Date(job.data.runAt),
          attempts,
          maxAttempts: job.data.maxAttempts,
          lastError: job.data.lastError,
          dedupeKey: job.data.dedupeKey,
          ...(job.data.trace ? { trace: job.data.trace } : {}),
        });
      }
      if (out.length >= limit) break;
    }
    return out;
  }

  private take(id: string, owner: string | undefined, action: string): Held {
    const h = this.held.get(id);
    if (!h || (owner !== undefined && h.owner !== owner)) {
      throw new LaunchwrightError('queue.job.state', `Cannot ${action} job ${id}: this process does not hold its lease.`, { context: { id, action } });
    }
    return h;
  }

  async complete(id: string, owner?: string): Promise<void> {
    const h = this.take(id, owner, 'complete');
    this.held.delete(id);
    try {
      await h.job.moveToCompleted(null, h.token, false);
    } catch (cause) {
      throw lockError(cause, id, 'complete');
    }
  }

  private async bury(h: Held, data: Data): Promise<void> {
    const id = h.job.id as string;
    await (await this.deadQueue()).add(h.job.name, { ...data, kind: h.job.name, id } as Data, { jobId: id, removeOnComplete: true });
    try {
      await h.job.moveToFailed(new Error(data.lastError ?? 'dead'), h.token, false);
    } catch (cause) {
      throw lockError(cause, id, 'fail');
    }
  }

  private deadQueue(): Promise<Queue<Data>> {
    return this.queue(DEAD);
  }

  async fail(id: string, error: string, retryAt?: Date, owner?: string): Promise<void> {
    const h = this.take(id, owner, 'fail');
    this.held.delete(id);
    const data: Data = { ...h.job.data, lastError: error };
    if (retryAt === undefined || data.attempts >= data.maxAttempts) {
      await this.bury(h, data);
      return;
    }
    try {
      await h.job.updateData({ ...data, runAt: retryAt.toISOString() });
      if (retryAt.getTime() <= this.clock.now()) await h.job.moveToWait(h.token);
      else await h.job.moveToDelayed(retryAt.getTime(), h.token);
    } catch (cause) {
      throw lockError(cause, id, 'fail');
    }
  }

  async heartbeat(id: string, leaseMs: number, owner?: string): Promise<void> {
    const h = this.take(id, owner, 'heartbeat');
    let ok: number;
    try {
      ok = await h.job.extendLock(h.token, leaseMs);
    } catch (cause) {
      this.held.delete(id);
      throw lockError(cause, id, 'heartbeat');
    }
    if (!ok) {
      this.held.delete(id);
      throw lockError(undefined, id, 'heartbeat');
    }
  }

  async deadLetters(limit: number): Promise<DeadJob[]> {
    const jobs = await (await this.deadQueue()).getJobs(['waiting', 'prioritized', 'delayed'], 0, Math.max(0, limit - 1), true);
    return jobs.map((j) => {
      const d = j.data as Data & { id: string; kind: string };
      return { id: d.id, kind: d.kind, payload: d.payload, tenantId: d.tenantId, attempts: d.attempts, lastError: d.lastError };
    });
  }

  async close(): Promise<void> {
    this.held.clear();
    for (const w of this.workers.values()) await w.close();
    for (const q of this.queues.values()) await q.close();
    this.workers.clear();
    this.queues.clear();
    const sdk = this.sdk;
    this.sdk = undefined;
    if (sdk && this.given === undefined) await (await sdk).connection.quit();
  }
}
