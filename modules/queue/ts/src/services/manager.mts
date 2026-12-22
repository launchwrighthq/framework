// The queue manager: drivers by name, dispatch, workers and the boot capability check.
import { DB, type Db } from '@launchwrighthq/db';
import { APP, type App, BootError, CLOCK, type Clock, CONFIG, type Container, type DriverFactory, EVENTS, LaunchwrightError, LOGGER, type Logger, Manager, messageOf, projectRoot, storeApps, z } from '@launchwrighthq/kernel';
import { BullMqQueueDriver } from '../drivers/queue/bullmq.mts';
import type { EnqueueInput, QueueDriver } from '../drivers/queue/contract.mts';
import { FakeQueueDriver } from '../drivers/queue/fake.mts';
import { PostgresQueueDriver, postgresQueueConfig } from '../drivers/queue/postgres.mts';
import { RabbitMqQueueDriver } from '../drivers/queue/rabbitmq.mts';
import { DeferredSqsQueueDriver } from './sqs-deferred.mts';
import { type QueueConfig, queueConfig } from '../config.mts';
import { checkEnqueue } from './checks.mts';
import type { EffectQuota, ReconcileCheck } from './effects.mts';
import { type AnyJobDef, type JobDef, jobOf, parsePayload, PermanentJobError, registeredJobs, registerJob } from './job.mts';
import { type ContractApp, contractApps, isRemoteJob, KindContracts, type RemoteJob } from './kinds.mts';
import { Lanes, lanesFlag, processLanes } from './lanes.mts';
import { type EffectDecision, type EscalatedEffect, effectEscalated, escalatedEvent, Reconciler } from './reconcile.mts';
import { type EventEnvelope, type Outbox, writeQueueEvent } from './outbox.mts';
import { type GaugeSink, QueueMetrics } from './metrics.mts';
import { Scheduler, schedulerLockName } from './schedule.mts';
import { silentLog } from './silent-log.mts';
import { rowTenant } from './tenants.mts';
import { ACTIVE_TENANTS } from '../tokens.mts';
import { QueueWorker, type Worker, type WorkerDeps, type WorkerOptions } from './worker.mts';

export interface DispatchOptions {
  /** The earliest run time. Needs `delay` when it is in the future. */
  runAt?: Date;
  /** A higher number runs first. Needs `priority`. */
  priority?: number;
  /** At most one live job per kind, tenant and key. Needs `dedupe` or `exactlyOnceWindow`. */
  dedupeKey?: string;
  /** The tenant of the job. Null makes a system job. Default the ambient tenant, else null. */
  tenantId?: string | null;
  /** A wait event that the end of the job resumes. Needs `notify`. */
  notify?: string;
  /**
   * The caller's transaction. A driver with `transactional` writes the job row in it. For another
   * driver, an outbox event `queue.dispatch` goes in it, and the relay enqueues the job after the commit.
   */
  tx?: Db;
}

/** One job of `dispatchMany`: its payload and the options of `dispatch`, without `tx`. */
export type DispatchItem<P> = { payload: P } & Omit<DispatchOptions, 'tx'>;

/**
 * The outbox event that carries a dispatch to a driver without `transactional`. Only `dispatch()`
 * writes it: the outbox refuses every `queue.` name from the event bus and from `outbox.write()`.
 */
export const DISPATCH_EVENT = 'queue.dispatch';

/** The payload of a `queue.dispatch` row. The relay checks it, because the row is data in the database. */
const dispatchEvent = z.strictObject({
  kind: z.string(),
  payload: z.unknown(),
  runAt: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), 'runAt is not a date')
    .optional(),
  priority: z.number().int().optional(),
  dedupeKey: z.string().min(1).optional(),
  maxAttempts: z.number().int().min(1).optional(),
});

type DispatchEvent = z.infer<typeof dispatchEvent>;

/** The app clock (`CLOCK`), so a delay, a retry time and a schedule read the time that callers compute `runAt` from. */
function clockOf(c: Container): Clock | undefined {
  return c.has(CLOCK) ? c.get(CLOCK) : undefined;
}

/** The manager of the `queue` driver kind. */
export class QueueManager extends Manager<QueueDriver> {
  protected readonly kind = 'queue';
  protected readonly drivers: Record<string, DriverFactory<QueueDriver>> = {
    // postgres, rabbitmq and bullmq keep jobs in Postgres rows on the database clock, now(), so replicas agree on time despite clock drift.
    postgres: (cfg, c) => {
      postgresQueueConfig.parse(cfg);
      return new PostgresQueueDriver(c.get(DB));
    },
    rabbitmq: (cfg, c) => new RabbitMqQueueDriver({ lanes: this.settings.lanes, defaultLane: this.settings.defaultLane, ...cfg }, c.get(DB), undefined, undefined, this.log),
    bullmq: (cfg, c) => new BullMqQueueDriver({ lanes: this.settings.lanes, defaultLane: this.settings.defaultLane, ...cfg }, c.get(DB), undefined, undefined, this.log),
    sqs: (cfg, c) => new DeferredSqsQueueDriver(cfg, clockOf(c)),
    fake: (_cfg, c) => new FakeQueueDriver({ clock: clockOf(c) }),
  };

  readonly settings: QueueConfig;
  private readonly local = new Map<string, AnyJobDef>();
  private readonly opened = new Set<QueueDriver>();
  private gauges: (() => GaugeSink) | undefined;
  private readonly checks = new Map<string, ReconcileCheck>();
  private readonly escalations = new Set<(e: EscalatedEffect) => Promise<void> | void>();
  private quota: EffectQuota | undefined;
  private contracts: { found: KindContracts | undefined } | undefined;

  constructor(config: z.input<typeof queueConfig> | QueueConfig, container: Container) {
    const settings = queueConfig.parse(config);
    super(settings, container);
    this.settings = settings;
  }

  override driver(name?: string): QueueDriver {
    const d = super.driver(name);
    this.opened.add(d);
    return d;
  }

  private get log(): Logger | undefined {
    return this.container.has(LOGGER) ? this.container.get(LOGGER) : undefined;
  }

  /** Adds job definitions for this manager's workers, besides the ones that `job()` registered. */
  register(...defs: AnyJobDef[]): this {
    for (const def of defs) {
      registerJob(def);
      this.local.set(def.kind, def);
    }
    return this;
  }

  /** Every job this manager runs: the process registry and `register()`, by kind. */
  jobs(): Map<string, AnyJobDef> {
    const out = new Map<string, AnyJobDef>();
    for (const def of registeredJobs()) out.set(def.kind, def);
    for (const [kind, def] of this.local) out.set(kind, def);
    return out;
  }

  /**
   * Registers the reconcile check of the effects named `name`. The check answers
   * `done` with the result, `not_done`, or `unknown`. Throws `queue.effect.reconciler` for a second
   * check of one name.
   */
  reconciler(name: string, check: ReconcileCheck): this {
    if (this.checks.has(name)) {
      throw new LaunchwrightError('queue.effect.reconciler', `Effect "${name}" has a reconcile check already.`, { context: { name } });
    }
    this.checks.set(name, check);
    return this;
  }

  /** Sets the quota hook of `ctx.effect` options `quota`, for example `quotaHolder(app)` of `ratelimit`. */
  useQuota(quota: EffectQuota): this {
    this.quota = quota;
    return this;
  }

  /** The quota hook that `useQuota()` set, or undefined. */
  quotaHook(): EffectQuota | undefined {
    return this.quota;
  }

  /** The names of the effects that this process has a reconcile check for. */
  checkNames(): string[] {
    return [...this.checks.keys()];
  }

  /**
   * Calls `handler` for each `queue.effect.escalated` of this process's reconcile pass. Returns a
   * function that removes it. The pass also emits the event on the kernel event bus.
   */
  onEscalated(handler: (e: EscalatedEffect) => Promise<void> | void): () => void {
    this.escalations.add(handler);
    return () => this.escalations.delete(handler);
  }

  /** The lane map of config `queue.lanes` and `queue.defaultLane`. */
  lanes(): Lanes {
    return new Lanes(this.settings.lanes, this.settings.defaultLane);
  }

  /** The reconcile pass of the default driver, or undefined for a driver with no effect ledger. */
  reconcilePass(): Reconciler | undefined {
    const d = this.driver();
    if (!d.effects || !d.resume) return undefined;
    return new Reconciler({
      store: d.effects,
      resume: (event) => d.resume?.(event) ?? Promise.resolve(0),
      checks: this.checks,
      log: this.log ?? silentLog,
      quota: () => this.quota,
      maxChecks: this.settings.effects.maxChecks,
      orphanMs: this.settings.effects.orphanSeconds * 1000,
      checkLeaseMs: this.settings.effects.checkLeaseMs,
      backoff: this.settings.backoff,
      batch: this.settings.effects.batch,
      resultMaxBytes: this.settings.effects.resultMaxBytes,
      ...(d.clock ? { clock: d.clock } : {}),
      escalated: async (e) => {
        for (const h of this.escalations) await h(e);
        if (this.container.has(EVENTS)) await this.container.get(EVENTS).emit(effectEscalated, escalatedEvent(e));
      },
    });
  }

  /**
   * An operator's decision on an `uncertain` effect: `done` confirms it with the result, `not_done`
   * fails it. The job that waits for it resumes. The caller writes the audit row.
   */
  async decideEffect(id: string, decision: EffectDecision): Promise<void> {
    const pass = this.reconcilePass();
    if (!pass) throw new LaunchwrightError('queue.effect.ledger', `Queue driver "${this.driver().name}" has no effect ledger.`, { context: { driver: this.driver().name } });
    await pass.decide(id, decision);
  }

  /** The project root of the kind contracts: config `queue.kinds.root`, else the nearest `launchwright.config.ts`. */
  kindsRoot(): string {
    return this.settings.kinds.root ?? projectRoot(process.cwd());
  }

  /**
   * The job kind contracts of the project, read once per manager. Undefined when the project has no
   * `contracts/jobs/kinds/` folder: dispatch and the worker then check no kind.
   */
  kinds(): KindContracts | undefined {
    this.contracts ??= { found: KindContracts.load(this.kindsRoot()) };
    return this.contracts.found;
  }

  /** The apps that may own a kind, with their runtime: `contracts/apps.json`, else config section `apps`. */
  private ownerApps(): ContractApp[] {
    const fromFile = contractApps(this.kindsRoot());
    if (fromFile !== undefined) return fromFile;
    if (!this.container.has(CONFIG)) return [];
    // A hand-built section may hold an app with no runtime: that app gets no driver check.
    return storeApps(this.container.get(CONFIG)).map((a) => {
      const runtime: unknown = a.runtime;
      return typeof runtime === 'string' ? { name: a.name, runtime } : { name: a.name };
    });
  }

  /**
   * Checks the handlers of a worker of app `app` against the kind contracts. Throws BootError
   * `queue.kind.unhandled` and `queue.kind.owner`. Does nothing with no kinds folder or no app.
   */
  checkKinds(app: string | undefined): void {
    const contracts = this.kinds();
    if (contracts === undefined || app === undefined) return;
    contracts.checkWorker(app, this.jobs().keys());
  }

  /**
   * Throws BootError when the default driver lacks a capability that a registered job names in `needs`.
   * The provider calls it at boot, so the project fails before the first dispatch.
   */
  checkJobs(): void {
    const d = this.driver();
    try {
      this.lanes().check(this.jobs().keys());
    } catch (cause) {
      throw new BootError('queue.lane.ambiguous', `Boot failed in module "queue": ${messageOf(cause)} Make one pattern of config queue.lanes longer.`, {
        cause,
        context: { module: 'queue', key: 'queue.lanes' },
      });
    }
    const envFile = this.container.has(CONFIG) ? this.container.get(CONFIG).envFile : '.env';
    for (const def of this.jobs().values()) {
      const missing = (def.needs ?? []).filter((cap) => !d.supports(cap));
      if (missing.length === 0) continue;
      throw new BootError(
        'queue.capability',
        `Boot failed in module "queue": key "queue.default" selects driver "${d.name}", which lacks the capabilities ${missing.map((c) => `"${c}"`).join(', ')} that job "${def.kind}" needs. Check ${envFile}.`,
        { context: { module: 'queue', key: 'queue.default', envFile, job: def.kind, driver: d.name, capabilities: missing } },
      );
    }
  }

  /**
   * Validates the payload against the job schema and enqueues the job on the default driver.
   * Throws `queue.payload.invalid` for a bad payload and `queue.capability` for an option the driver lacks.
   * A `remoteJob` reference is checked against its kind contract: `queue.kind.unknown`,
   * `queue.kind.owner.missing` and `queue.payload.invalid`, and `queue.kind.driver` when a Python
   * owner app has no worker on the default driver. With no kinds folder, its payload goes as it is.
   * Returns the job id, or the outbox event id for a transactional dispatch on a driver without `transactional`.
   */
  async dispatch<P>(def: JobDef<P> | RemoteJob<P>, payload: P, opts: DispatchOptions = {}): Promise<string> {
    const input = this.enqueueInput(def, payload, opts);
    const d = this.driver();
    if (opts.tx === undefined || d.supports('transactional')) return d.enqueue({ ...input, ...(opts.tx ? { tx: opts.tx } : {}) });
    // The outbox event carries no notify event, so a driver without `notify` refuses it here.
    if (input.notify !== undefined) checkEnqueue(d, input);
    const event: DispatchEvent = {
      kind: input.kind,
      payload: input.payload,
      maxAttempts: input.maxAttempts,
      ...(opts.runAt ? { runAt: opts.runAt.toISOString() } : {}),
      ...(opts.priority !== undefined ? { priority: opts.priority } : {}),
      ...(opts.dedupeKey !== undefined ? { dedupeKey: opts.dedupeKey } : {}),
    };
    return writeQueueEvent(opts.tx, { name: DISPATCH_EVENT, payload: event, tenantId: input.tenantId });
  }

  /**
   * Dispatches many jobs of one kind and gives their ids in the order of `items`. Each payload
   * passes the checks of `dispatch` first. A driver with `enqueueMany` adds the jobs with one
   * multi-row insert per 1,000 jobs, in `tx` when given. Another driver, or a `tx` on a driver
   * without `transactional`, gets one `dispatch` per job.
   */
  async dispatchMany<P>(def: JobDef<P> | RemoteJob<P>, items: readonly DispatchItem<P>[], opts: { tx?: Db } = {}): Promise<string[]> {
    const d = this.driver();
    if (d.enqueueMany === undefined || (opts.tx !== undefined && !d.supports('transactional'))) {
      const ids: string[] = [];
      for (const { payload, ...item } of items) ids.push(await this.dispatch(def, payload, { ...item, ...opts }));
      return ids;
    }
    const inputs = items.map(({ payload, ...item }) => this.enqueueInput(def, payload, item));
    return d.enqueueMany(inputs, opts.tx);
  }

  /** The driver input of one dispatch, after the payload check. */
  private enqueueInput<P>(def: JobDef<P> | RemoteJob<P>, payload: P, opts: Omit<DispatchOptions, 'tx'>): EnqueueInput {
    const value = isRemoteJob(def) ? this.remotePayload(def.kind, payload) : this.localPayload(def, payload);
    return {
      kind: def.kind,
      payload: value === undefined ? {} : value,
      tenantId: rowTenant(opts.tenantId),
      maxAttempts: (isRemoteJob(def) ? undefined : def.maxAttempts) ?? this.settings.maxAttempts,
      ...(opts.runAt ? { runAt: opts.runAt } : {}),
      ...(opts.priority !== undefined ? { priority: opts.priority } : {}),
      ...(opts.dedupeKey !== undefined ? { dedupeKey: opts.dedupeKey } : {}),
      ...(opts.notify !== undefined ? { notify: opts.notify } : {}),
    };
  }

  private localPayload<P>(def: JobDef<P>, payload: P): unknown {
    registerJob(def);
    return parsePayload(def, payload);
  }

  /** The payload of a remote kind after the check of its contract and its driver, or the payload as it is with no kinds folder. */
  private remotePayload(kind: string, payload: unknown): unknown {
    const contracts = this.kinds();
    if (contracts === undefined) return payload;
    const apps = this.ownerApps();
    const value = contracts.checkDispatch(kind, payload, apps.map((a) => a.name));
    contracts.checkDriver(kind, this.factoryName(this.settings.default), apps);
    return value;
  }

  /** The payload of an outbox dispatch of a kind with no registered job: the check of its kind contract. */
  private outboxRemotePayload(e: EventEnvelope, kind: string, payload: unknown): unknown {
    if (this.kinds()?.get(kind) === undefined) {
      throw new PermanentJobError(`Outbox event ${e.id} "${DISPATCH_EVENT}" names job kind "${kind}", which is not a registered job or a kind contract, so no job is enqueued.`, {
        context: { eventId: e.id, kind },
      });
    }
    try {
      return this.remotePayload(kind, payload);
    } catch (cause) {
      throw new PermanentJobError(`Outbox event ${e.id} "${DISPATCH_EVENT}" fails the kind contract of "${kind}", so no job is enqueued: ${messageOf(cause)}`, {
        cause,
        context: { eventId: e.id, kind },
      });
    }
  }

  /**
   * The outbox listener of `queue.dispatch`: enqueues the job after the commit. The kind must be a
   * registered job or a kind contract, the payload must pass its schema, and a Python owner app of a
   * kind contract must have a worker on the default driver. Otherwise it throws
   * `PermanentJobError`, the relay gives the row `dead_at` with the error, and no job is enqueued.
   */
  async enqueueFromOutbox(e: EventEnvelope): Promise<void> {
    const event = dispatchEvent.safeParse(e.payload);
    if (!event.success) {
      throw new PermanentJobError(`Outbox event ${e.id} "${DISPATCH_EVENT}" has an invalid payload, so no job is enqueued: ${event.error.message}`, {
        cause: event.error,
        context: { eventId: e.id },
      });
    }
    const p = event.data;
    const def = jobOf(p.kind);
    let value: unknown;
    if (!def) {
      value = this.outboxRemotePayload(e, p.kind, p.payload);
    } else {
      try {
        value = parsePayload(def, p.payload);
      } catch (cause) {
        throw new PermanentJobError(`Outbox event ${e.id} "${DISPATCH_EVENT}" carries a payload that fails the schema of job "${def.kind}", so no job is enqueued.`, {
          cause,
          context: { eventId: e.id, kind: def.kind },
        });
      }
    }
    await this.driver().enqueue({
      kind: p.kind,
      payload: value === undefined ? {} : value,
      tenantId: e.tenant_id,
      ...(p.maxAttempts !== undefined ? { maxAttempts: p.maxAttempts } : {}),
      ...(p.runAt ? { runAt: new Date(p.runAt) } : {}),
      ...(p.priority !== undefined ? { priority: p.priority } : {}),
      // A second delivery of the event must not add a second job.
      dedupeKey: p.dedupeKey ?? `outbox:${e.id}`,
    });
  }

  /** Wires the `queue.dispatch` listener on an outbox. */
  listen(outbox: Outbox): () => void {
    return outbox.on(DISPATCH_EVENT, (e) => this.enqueueFromOutbox(e), { name: 'queue.enqueue' });
  }

  /**
   * Sends the `queue.*` gauges to `sink` from each worker that this manager builds after the call.
   * The provider passes the `observe` METRICS default driver when the app has it.
   */
  useMetrics(sink: () => GaugeSink): this {
    this.gauges = sink;
    return this;
  }

  /**
   * The queue gauges of the default driver: undefined without a sink, with `metrics.enabled` false,
   * or with a driver that has no `stats()`.
   */
  metrics(): QueueMetrics | undefined {
    const d = this.driver();
    if (!this.gauges || !this.settings.metrics.enabled || !d.stats) return undefined;
    return new QueueMetrics({
      driver: d,
      kinds: () => this.jobs().keys(),
      sink: this.gauges,
      db: this.container.has(DB) ? this.container.get(DB) : undefined,
      intervalMs: this.settings.metrics.intervalMs,
      log: this.log,
    });
  }

  /** The app of the container, for the process role and the readiness gate. Undefined in a bare container. */
  private get app(): App | undefined {
    return this.container.has(APP) ? this.container.get(APP) : undefined;
  }

  /**
   * The lanes of a worker, the first that gives some: `opts.lanes`, a `--lanes` flag
   * of `argv` (default the process argv), the lanes of process `<app>.<process>` in section `apps`,
   * then config `queue.worker.lanes`. Undefined: every lane.
   */
  workerLanes(opts: { lanes?: string[] | undefined; argv?: readonly string[] | undefined; process?: string | undefined } = {}): string[] | undefined {
    if (opts.lanes) return opts.lanes;
    const flag = lanesFlag(opts.argv ?? process.argv);
    if (flag) return flag;
    if (opts.process !== undefined) {
      const [app = '', name = ''] = opts.process.split('.');
      const apps = this.container.has(CONFIG) ? storeApps(this.container.get(CONFIG)) : [];
      if (!apps.some((a) => a.name === app && a.processes.some((p) => p.name === name))) {
        throw new LaunchwrightError('queue.lane.process', `"${opts.process}" names no process of section apps. Use <app>.<process>.`, { context: { process: opts.process } });
      }
      const lanes = processLanes(apps, app, name);
      if (lanes) return lanes;
    }
    return this.settings.worker.lanes;
  }

  /**
   * A worker on the default driver. With `scheduler.enabled` and a `DB` binding, it also dispatches
   * the schedules while it holds the scheduler lock of its app (config `queue.scheduler.lock`, else
   * `queue.scheduler.<app>` for the app below, else `queue.scheduler`). With a metrics sink (`useMetrics`), it also sends
   * the queue gauges under leader lock `queue.metrics`. Call `start()`, and `stop()` at shutdown.
   * In an app, the worker claims nothing until the app is ready, `start()` does nothing on a process
   * that does not run `worker`, and the scheduler and gauges exist only where the app runs `jobs`.
   * With kind contracts, the app of `opts.process` (else config `queue.kinds.app`) must handle each
   * kind it owns and no kind of another app: BootError `queue.kind.unhandled` and `queue.kind.owner`.
   */
  worker(
    opts: Partial<WorkerOptions> & { concurrency?: number; scheduler?: boolean; argv?: readonly string[]; process?: string; onLeaseLost?: WorkerDeps['onLeaseLost'] } = {},
  ): Worker {
    const w = this.settings.worker;
    const appName = opts.process?.split('.')[0] ?? this.settings.kinds.app;
    this.checkKinds(appName);
    const lanes = this.workerLanes(opts);
    const app = this.app;
    const runsJobs = app?.runs('jobs') ?? true;
    const useScheduler = (opts.scheduler ?? this.settings.scheduler.enabled) && this.container.has(DB) && runsJobs;
    const scheduler = useScheduler
      ? new Scheduler(
          this.container.get(DB),
          (def, { dedupeKey, ...o }) => this.dispatch(def, undefined, this.driver().supports('dedupe') || this.driver().supports('exactlyOnceWindow') ? { ...o, dedupeKey } : o),
          this.log,
          this.driver().clock,
          this.settings.scheduler.lock ?? schedulerLockName(appName),
          this.driver().supports('transactional') ? 'transaction' : 'dispatch-first',
          () => (this.container.has(ACTIVE_TENANTS) ? this.container.get(ACTIVE_TENANTS) : undefined),
          this.container,
        )
      : undefined;
    return new QueueWorker(
      {
        driver: this.driver(),
        jobs: () => this.jobs(),
        container: this.container,
        log: this.log ?? silentLog,
        backoff: this.settings.backoff,
        scheduler,
        metrics: runsJobs ? this.metrics() : undefined,
        lanes: this.lanes(),
        quota: this.quota,
        resultMaxBytes: this.settings.resultMaxBytes,
        effectResultMaxBytes: this.settings.effects.resultMaxBytes,
        onLeaseLost: opts.onLeaseLost,
        ...(app ? { enabled: app.runs('worker'), ready: () => app.lifecycle.ready } : {}),
      },
      {
        concurrency: opts.concurrency ?? w.concurrency,
        pollMs: opts.pollMs ?? w.pollMs,
        leaseMs: opts.leaseMs ?? w.leaseMs,
        heartbeatMs: opts.heartbeatMs ?? w.heartbeatMs,
        maintenanceMs: opts.maintenanceMs ?? w.maintenanceMs,
        ...(opts.kinds ? { kinds: opts.kinds } : {}),
        ...(lanes ? { lanes } : {}),
        ...(opts.owner ? { owner: opts.owner } : {}),
      },
    );
  }

  /** Closes every driver this manager built. */
  async close(): Promise<void> {
    const errors: unknown[] = [];
    for (const d of this.opened) {
      try {
        await d.close?.();
      } catch (err) {
        errors.push(err);
      }
    }
    this.opened.clear();
    if (errors.length > 0) {
      throw new LaunchwrightError('queue.close', `Cannot close ${errors.length} queue driver(s).`, { cause: errors.length === 1 ? errors[0] : new AggregateError(errors) });
    }
  }
}

