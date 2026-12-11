// The worker: claims jobs, runs their handlers with a heartbeat, and records the result.
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { type Clock, type Container, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import { type ClaimedJob, errorText, type LostLease, type QueueDriver } from '../drivers/queue/contract.mts';
import type { EffectQuota } from './effects.mts';
import { executeJob } from './execute.mts';
import { type AnyJobDef, leasePolicies } from './job.mts';
import { Lanes } from './lanes.mts';
import { EffectLedger } from './ledger.mts';
import type { QueueMetrics } from './metrics.mts';
import type { Scheduler } from './schedule.mts';

export interface WorkerOptions {
  /** The job kinds to claim. Default: every registered kind of `lanes`, read again before each claim. */
  kinds?: string[];
  /** The lanes to take. Default: every lane. */
  lanes?: string[];
  /** The most jobs that run at once. */
  concurrency: number;
  /** The worker id in `lease_owner`. Default `<host>:<pid>:<random>`. */
  owner?: string;
  pollMs?: number;
  leaseMs?: number;
  heartbeatMs?: number;
  maintenanceMs?: number;
}

export interface Worker {
  readonly owner: string;
  /** Starts the claim loop and the maintenance timer. */
  start(): void;
  /** Stops claiming, waits for the running jobs, and gives the leader lock back. */
  stop(): Promise<void>;
  /** Claims one batch into the free slots and waits until those jobs finish. Returns the claimed count. */
  runOnce(): Promise<number>;
  /** Sweeps expired leases, runs the scheduler tick and sends the queue gauges. The maintenance timer calls it. */
  maintain(): Promise<void>;
}

export interface WorkerDeps {
  driver: QueueDriver;
  jobs: () => Map<string, AnyJobDef>;
  container: Container;
  log: Logger;
  backoff?: { baseMs: number; maxMs: number };
  scheduler?: Scheduler | undefined;
  /** The queue gauges. Each maintenance pass calls `tick()`. */
  metrics?: QueueMetrics | undefined;
  /** False on a process whose role runs no worker (`app.runs('worker')`): `start()` does nothing. Default true. */
  enabled?: boolean | undefined;
  /** The readiness gate of the app: no claim and no maintenance pass while it is false. Default: always ready. */
  ready?: (() => boolean) | undefined;
  /** The lane map of config `queue.lanes`. Default: one lane, `default`. */
  lanes?: Lanes | undefined;
  /** The quota hook of `ctx.effect` options `quota`. */
  quota?: EffectQuota | undefined;
  /** Config `queue.resultMaxBytes` and `queue.effects.resultMaxBytes`. Default 64 KB each. */
  resultMaxBytes?: number | undefined;
  effectResultMaxBytes?: number | undefined;
  /** Called once per job whose lease the sweep ended. An error goes to the log as `queue.worker.lease_lost_failed`. */
  onLeaseLost?: ((job: LostLease) => void | Promise<void>) | undefined;
}

export class QueueWorker implements Worker {
  readonly owner: string;
  private readonly running = new Map<string, Promise<void>>();
  private readonly stopping = new AbortController();
  private loop: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;
  private maintaining: Promise<void> | undefined;
  private slotFreed: (() => void) | undefined;
  private readonly pollMs: number;
  private readonly leaseMs: number;
  private readonly heartbeatMs: number;
  private readonly maintenanceMs: number;
  /** The clock of the driver, so a retry time and the claim of the driver read one time. */
  private readonly clock: Clock;
  private readonly lanes: Lanes;
  private readonly ledger: EffectLedger | undefined;

  constructor(
    private readonly deps: WorkerDeps,
    private readonly opts: WorkerOptions,
  ) {
    if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1) {
      throw new LaunchwrightError('queue.worker.concurrency', `Worker concurrency ${opts.concurrency} is not an integer of 1 or more.`);
    }
    this.owner = opts.owner ?? `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
    this.pollMs = opts.pollMs ?? 1_000;
    this.leaseMs = opts.leaseMs ?? 30_000;
    this.heartbeatMs = opts.heartbeatMs ?? 10_000;
    this.maintenanceMs = opts.maintenanceMs ?? 1_000;
    this.clock = deps.driver.clock ?? systemClock;
    this.lanes = deps.lanes ?? new Lanes();
    const { driver } = deps;
    this.ledger = driver.effects && driver.resume ? new EffectLedger(driver.effects, (event) => driver.resume?.(event) ?? Promise.resolve(0), deps.log, deps.quota, deps.effectResultMaxBytes) : undefined;
  }

  /** Waits `pollMs` on the clock. A stop ends the wait early and is no error. */
  private async pause(signal: AbortSignal): Promise<void> {
    try {
      await this.clock.sleep(this.pollMs, signal);
    } catch (err) {
      if (!signal.aborted) throw err;
    }
  }

  private kinds(): string[] {
    return this.opts.kinds ?? this.lanes.select(this.deps.jobs().keys(), this.opts.lanes);
  }

  /** Starts one claimed job in a slot. */
  private launch(j: ClaimedJob): Promise<void> {
    const run = this.execute(j).finally(() => {
      this.running.delete(j.id);
      this.slotFreed?.();
    });
    this.running.set(j.id, run);
    return run;
  }

  /** Claims into the free slots and starts each job. Returns the started runs. */
  private async fill(): Promise<Array<Promise<void>>> {
    const free = this.opts.concurrency - this.running.size;
    const kinds = this.kinds();
    if (free < 1 || kinds.length === 0) return [];
    const claimed = await this.deps.driver.claim(kinds, this.owner, this.leaseMs, free);
    return claimed.map((j) => this.launch(j));
  }

  async runOnce(): Promise<number> {
    const runs = await this.fill();
    await Promise.all(runs);
    return runs.length;
  }

  start(): void {
    if (this.loop) return;
    if (this.deps.enabled === false) {
      this.deps.log.info('queue.worker.off_role', { owner: this.owner });
      return;
    }
    this.loop = this.claimLoop();
    this.timer = setInterval(() => void this.maintain(), this.maintenanceMs);
    void this.maintain();
  }

  private async claimLoop(): Promise<void> {
    const signal = this.stopping.signal;
    while (!signal.aborted) {
      if (!this.isReady()) {
        await this.pause(signal);
        continue;
      }
      let started = 0;
      try {
        started = (await this.fill()).length;
      } catch (err) {
        this.deps.log.error('queue.worker.claim_failed', { owner: this.owner, error: errorText(err) });
      }
      if (signal.aborted) break;
      if (this.running.size >= this.opts.concurrency) {
        await new Promise<void>((resolve) => {
          this.slotFreed = resolve;
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
        this.slotFreed = undefined;
      } else if (started === 0) {
        await this.idle(signal);
      }
    }
  }

  /**
   * Waits for work: a wake message of the lanes (`takeWake`), a driver `wait`, or the poll interval.
   * A worker with no kind takes no wake message, because it can run none of their jobs.
   */
  private async idle(signal: AbortSignal): Promise<void> {
    const { driver } = this.deps;
    if (this.kinds().length === 0) return this.pause(signal);
    try {
      if (driver.takeWake) {
        const job = await driver.takeWake(this.opts.lanes ?? [], this.kinds(), this.owner, this.leaseMs, this.pollMs);
        if (job) void this.launch(job);
        return;
      }
      if (driver.wait) {
        await Promise.race([driver.wait(this.kinds(), this.pollMs), this.pause(signal)]);
        return;
      }
    } catch (err) {
      this.deps.log.warn('queue.worker.wait_failed', { owner: this.owner, error: errorText(err) });
    }
    await this.pause(signal);
  }

  private isReady(): boolean {
    return this.deps.ready?.() ?? true;
  }

  maintain(): Promise<void> {
    if (!this.isReady()) return Promise.resolve();
    this.maintaining ??= (async () => {
      try {
        await this.deps.driver.sweep?.(leasePolicies(this.deps.jobs().values()), this.deps.onLeaseLost && ((job) => this.leaseLost(job)));
        await this.deps.scheduler?.tick();
      } catch (err) {
        this.deps.log.error('queue.worker.maintenance_failed', { owner: this.owner, error: errorText(err) });
      }
      try {
        await this.deps.metrics?.tick();
      } catch (err) {
        this.deps.log.warn('queue.worker.metrics_failed', { owner: this.owner, error: errorText(err) });
      } finally {
        this.maintaining = undefined;
      }
    })();
    return this.maintaining;
  }

  private async leaseLost(job: LostLease): Promise<void> {
    try {
      await this.deps.onLeaseLost?.(job);
    } catch (err) {
      this.deps.log.warn('queue.worker.lease_lost_failed', { owner: this.owner, id: job.id, kind: job.kind, error: errorText(err) });
    }
  }

  async stop(): Promise<void> {
    this.stopping.abort();
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.loop;
    await this.maintaining;
    await Promise.all([...this.running.values()]);
    await this.deps.scheduler?.stop();
    await this.deps.metrics?.stop();
  }

  private execute(j: ClaimedJob): Promise<void> {
    return executeJob(j, {
      driver: this.deps.driver,
      owner: this.owner,
      leaseMs: this.leaseMs,
      heartbeatMs: this.heartbeatMs,
      clock: this.clock,
      def: this.deps.jobs().get(j.kind),
      container: this.deps.container,
      log: this.deps.log,
      backoff: this.deps.backoff,
      ledger: this.ledger,
      resultMaxBytes: this.deps.resultMaxBytes,
    });
  }
}
