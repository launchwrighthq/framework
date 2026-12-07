import { z } from '@launchwrighthq/kernel';
import { MAX_RESULT_BYTES } from './drivers/queue/contract.mts';
import { CLEANUP_CHUNK } from './services/cleanup.mts';
import { MAX_EFFECT_RESULT_BYTES } from './services/effects.mts';

/**
 * Config section `queue`.
 * - `default`: the driver that jobs use: `postgres` (default), `bullmq`, `rabbitmq`, `sqs` or `fake`.
 * - `drivers.<name>`: the config of each driver (see each driver file).
 * - `worker`: concurrency, poll interval, lease and heartbeat of `QUEUE.worker()`.
 * - `backoff`, `maxAttempts`: the retry defaults of contracts/jobs/states.json.
 * - `resultMaxBytes`: the largest job result and saved job state, in bytes of JSON.
 * - `lanes`, `defaultLane`: kind patterns per lane. `worker.lanes` is the fallback lanes
 *   of a process; `QUEUE.worker()` reads `--lanes` and the process lanes of section `apps` first.
 * - `effects`: the reconcile pass of the effect ledger.
 * - `scheduler`: the worker ticks the schedules under the leader lock when `enabled`. `lock` names
 *   the lock (default `queue.scheduler.<app>` with an app, else `queue.scheduler`).
 * - `outbox`: `transport` routes kernel events to the outbox, and `app.events.on` handlers to the
 *   relay; `relay` schedules the relay job.
 * - `retention`: the retention job deletes old terminal jobs, delivered events and inbound ids.
 *   `chunk` is the most rows of one delete statement.
 * - `metrics`: with the `observe` module, a worker under leader lock `queue.metrics` sends the
 *   `queue.*` gauges every `intervalMs`.
 * - `kinds`: the job kind contracts. `root` is the project root that holds `contracts/jobs/kinds/`
 *   (default: the nearest folder with `launchwright.config.ts`). `app` is the app of this process,
 *   whose worker must handle the kinds that the app owns.
 */
export const queueConfig = z.strictObject({
  default: z.string().default('postgres'),
  drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  worker: z
    .strictObject({
      concurrency: z.number().int().positive().default(4),
      pollMs: z.number().int().positive().default(1_000),
      leaseMs: z.number().int().positive().default(30_000),
      heartbeatMs: z.number().int().positive().default(10_000),
      maintenanceMs: z.number().int().positive().default(1_000),
      /** The time that the Python `SyncWorker` gives the running job after SIGTERM or SIGHUP. */
      drainSeconds: z.number().positive().default(60),
      /** The lanes this process takes when neither `--lanes` nor its process in section `apps` names some. Default: every lane. */
      lanes: z.array(z.string().min(1)).optional(),
    })
    .prefault({}),
  backoff: z
    .strictObject({
      baseMs: z.number().int().positive().default(5_000),
      maxMs: z.number().int().positive().default(3_600_000),
    })
    .prefault({}),
  maxAttempts: z.number().int().positive().default(5),
  resultMaxBytes: z.number().int().positive().default(MAX_RESULT_BYTES),
  lanes: z.record(z.string().min(1), z.array(z.string().min(1))).default({}),
  defaultLane: z.string().min(1).default('default'),
  effects: z
    .strictObject({
      reconcileSeconds: z.number().int().positive().default(30),
      maxChecks: z.number().int().positive().default(10),
      /** An effect whose check no pass took for this long escalates: no app has a check for its name. */
      orphanSeconds: z.number().int().positive().default(600),
      batch: z.number().int().positive().default(100),
      /** How long one check holds an effect before another pass may take it again. */
      checkLeaseMs: z.number().int().positive().default(300_000),
      /** The largest saved result of an effect, in bytes of JSON. */
      resultMaxBytes: z.number().int().positive().default(MAX_EFFECT_RESULT_BYTES),
      /** Python only: the largest page of the effect rows of an operator view. */
      pageMax: z.number().int().positive().default(500),
    })
    .prefault({}),
  scheduler: z.strictObject({ enabled: z.boolean().default(true), lock: z.string().min(1).optional() }).prefault({}),
  outbox: z
    .strictObject({
      transport: z.boolean().default(true),
      relay: z.boolean().default(true),
      /** A cron with a seconds field: every 5 s by default. */
      relayCron: z.string().default('*/5 * * * * *'),
      batch: z.number().int().positive().default(100),
      maxAttempts: z.number().int().positive().default(10),
      /** The lease of a claimed relay batch. An unmarked row is delivered again after it. */
      leaseMs: z.number().int().positive().default(60_000),
      /** The most batches of one relay run, so a busy outbox does not hold the lock for ever. */
      relayMaxBatches: z.number().int().positive().default(50),
    })
    .prefault({}),
  retention: z
    .strictObject({
      enabled: z.boolean().default(true),
      cron: z.string().default('17 * * * *'),
      jobsMs: z.number().int().positive().default(7 * 86_400_000),
      outboxMs: z.number().int().positive().default(7 * 86_400_000),
      inboundMs: z.number().int().positive().default(30 * 86_400_000),
      effectsDays: z.number().int().positive().default(30),
      chunk: z.number().int().positive().default(CLEANUP_CHUNK),
    })
    .prefault({}),
  metrics: z
    .strictObject({
      enabled: z.boolean().default(true),
      intervalMs: z.number().int().positive().default(30_000),
    })
    .prefault({}),
  kinds: z
    .strictObject({
      root: z.string().min(1).optional(),
      app: z.string().min(1).optional(),
    })
    .prefault({}),
});
export type QueueConfig = z.infer<typeof queueConfig>;
