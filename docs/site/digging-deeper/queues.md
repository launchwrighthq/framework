---
title: Queues
sources:
  - modules/queue/README.md
  - modules/queue/module.toml
  - modules/queue/env.toml
  - modules/queue/ts/src/config.mts
  - modules/queue/ts/src/tokens.mts
  - modules/queue/ts/src/provider.mts
  - modules/queue/ts/src/services/job.mts
  - modules/queue/ts/src/services/manager.mts
  - modules/queue/ts/src/services/kinds.mts
  - modules/queue/ts/src/services/worker.mts
  - modules/queue/ts/src/services/execute.mts
  - modules/queue/ts/src/services/tenants.mts
  - modules/queue/ts/src/services/metrics.mts
  - modules/queue/ts/src/drivers/queue/contract.mts
  - modules/queue/ts/src/drivers/queue/fake.mts
  - modules/queue/ts/src/testing/index.mts
  - modules/queue/py/src/launchwright/queue/services/job.py
  - modules/queue/py/src/launchwright/queue/services/manager.py
  - modules/queue/py/src/launchwright/queue/services/kinds.py
  - modules/queue/py/src/launchwright/queue/services/worker.py
  - modules/queue/py/src/launchwright/queue/services/retention.py
  - modules/queue/py/src/launchwright/queue/services/affinity.py
  - modules/queue/py/src/launchwright/queue/services/sync_worker.py
  - modules/queue/py/src/launchwright/queue/services/import_effect.py
  - modules/queue/py/src/launchwright/queue/services/effect_page.py
  - modules/queue/py/src/launchwright/queue/testing/bind.py
  - contracts/jobs/states.json
  - contracts/jobs/table.json
synced:
  commit: 2a8fa7438
  hash: sha256:d80b28fc6bff93a8528e405e0b51889432d40834a01a388106d92755c35623c8
---

# Queues

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
  - [Choosing a Driver](#choosing-a-driver)
- [Creating Jobs](#creating-jobs)
  - [The Job Context](#the-job-context)
- [Dispatching Jobs](#dispatching-jobs)
  - [Delays and Priority](#delays-and-priority)
  - [The Tenant of a Job](#the-tenant-of-a-job)
  - [Unique Jobs](#unique-jobs)
  - [Dispatching in a Transaction](#dispatching-in-a-transaction)
  - [Dispatching Many Jobs](#dispatching-many-jobs)
- [Retries and Backoff](#retries-and-backoff)
- [Effects That Never Repeat](#effects-that-never-repeat)
  - [Reconcile Checks](#reconcile-checks)
- [Failed and Dead Jobs](#failed-and-dead-jobs)
  - [Waiting Jobs](#waiting-jobs)
- [Running the Worker](#running-the-worker)
  - [Leases and Heartbeats](#leases-and-heartbeats)
  - [Lanes](#lanes)
  - [Process Roles](#process-roles)
- [Operator Controls](#operator-controls)
- [Queue Metrics](#queue-metrics)
- [Queues in Python](#queues-in-python)
  - [Sync Workers](#sync-workers)
  - [Writing in the Caller's Transaction](#writing-in-the-callers-transaction)
  - [Retention in Python](#retention-in-python)
- [Jobs Across Languages](#jobs-across-languages)
  - [Node and Python on One Queue](#node-and-python-on-one-queue)
- [Testing](#testing)
  - [Python Tests in a Rolled-Back Transaction](#python-tests-in-a-rolled-back-transaction)
- [Reference](#reference)

## Introduction {#introduction}

A queue runs slow or fragile work outside the request that asks for it. A request writes a job
row and returns. A worker process claims the job later, runs its handler and records the result.
The `queue` module gives jobs that survive a restart, a lease with a heartbeat so that a crashed
worker loses its jobs, a retry with backoff, a dead set for jobs that cannot succeed, and the
outbox that [Events](events.md) uses. This page transcodes the audio of an uploaded episode of
the `podcasts` project in a job.

## Adding the Module {#adding-the-module}

```bash
lw add queue
```

`lw add` also adds the modules that `queue` requires: `kernel` and `db`. It writes the entry
`modules.queue` in `launchwright.config.ts`, adds the package to `package.json`, and merges the
env keys of the module into `env.toml`. Then create the queue tables:

```bash
lw db schema
lw db diff queue
lw db migrate
```

The module adds the tables `queue_jobs`, `queue_effects`, `queue_pauses`, `queue_outbox`,
`queue_outbox_deliveries`, `queue_inbound` and `queue_schedules`. `lw db diff` also writes the partial indexes of
`queue_jobs`: the claim, lease and dedupe indexes of `contracts/jobs/table.json`.

> [!WARNING]
> Version 0.4 adds the nullable columns `state_data` (`jsonb`) and `affinity` (`text`) to
> `queue_jobs`. The Python claim reads both, and the TS claim reads `affinity`, so a database
> without them fails at the first claim. An existing project runs `lw db schema`,
> `lw db diff queue_jobs_state_affinity` and `lw db migrate`. The migration rewrites no row.

## Configuration {#configuration}

The config section is `queue`. The `podcasts` API runs eight jobs at a time and tries a failed
job four times:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    db: {},
    queue: {
      worker: { concurrency: 8 },
      maxAttempts: 4,
    },
  },
});
```

A key that you leave out takes its default. The [reference page](../reference/modules/queue.md)
lists every key. Boot builds each configured driver. A missing driver key fails the boot with
`BootError` that names the key, for example `queue.drivers.sqs.region`.

### Choosing a Driver {#choosing-a-driver}

`queue.default` names the driver of every job. The default is `postgres`, which stores the jobs in
the `queue_jobs` table of your database and needs no other service.

| Driver | Languages | Needs | Capabilities |
|---|---|---|---|
| `postgres` | TS, Python | the `db` module | `delay`, `priority`, `deadLetter`, `dedupe`, `transactional` |
| `rabbitmq` | TS, Python | `url` and the `db` module | the same as `postgres` |
| `bullmq` | TS, Python | `url` of a Redis and the `db` module | the same as `postgres` |
| `sqs` | TS | `queueUrl`, `region` | `delay` (15 minutes at most), `deadLetter` with a dead letter queue |
| `fake` | TS, Python | nothing | `delay`, `priority`, `deadLetter`, `dedupe` |

A Node app and a Python app share jobs on `postgres`, `rabbitmq` and `bullmq`. See
[Node and Python on One Queue](#node-and-python-on-one-queue).

The `rabbitmq` and `bullmq` drivers keep every job in the `queue_jobs` table too. The broker
carries one wake message for each job that becomes claimable, so an idle worker claims the job
without the wait of `worker.pollMs`. The throughput of both drivers is that of `postgres`: Redis
or RabbitMQ removes the poll delay and takes no load off the database.

The `sqs` driver of the manager checks its config at boot and loads the SQS driver and the AWS SDK
on its first call. A project on another driver loads no AWS SDK types. Import the driver class
from `@launchwrighthq/queue/sqs` when you build one by hand.

A job or a dispatch option that needs a capability the driver lacks fails at once with
`queue.capability`. To switch to BullMQ, set the default and give the driver its key:

```ts
queue: { default: 'bullmq', drivers: { bullmq: { url: process.env['REDIS_URL'] } } },
```

The `bullmq` driver has these keys:

| Key | Default | Meaning |
|---|---|---|
| `url` | required | The Redis URL. |
| `prefix` | `lw` | The BullMQ key prefix. |
| `stalledIntervalMs` | 5000 | The shortest time between two stalled checks of one wake queue in one process. |
| `pollOnly` | `[]` | Kind patterns whose jobs get no wake message (see [Lanes](#lanes)). |
| `pollSliceMs` | 100 | The sleep between two reads of the wake queues. |
| `wakeLockMs` | 30000 | The BullMQ lock of a taken wake message. A taker that dies holds the message for this long. |
| `maxStalls` | 1 | The stalls of one wake message after which BullMQ marks it failed. |
| `connectTimeoutMs` | 5000 | The connect timeout and the timeout of one Redis command. |

The TS driver keeps the job rows in the database of `DB`. A Python app takes the database URL and
the table names from section `db`, so a Python app on `bullmq` needs the `db` section. Without a
database URL, its boot fails with key `queue.drivers.bullmq.dbUrl`.

In a project, read the URL through `env.toml` and the config, as [Environment](../getting-started/environment.md)
describes. See the [driver page](../reference/drivers/queue-queue.md) for the keys of each driver.

## Creating Jobs {#creating-jobs}

`job()` defines a job and registers it by its kind. The kind is dotted snake case with two parts
or more. The schema checks the payload, and the handler does the work:

```ts
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { TRANSCODER } from './transcoder.mts';

export const transcodeEpisode = job({
  kind: 'podcasts.transcode_episode',
  schema: z.object({ episodeId: z.string() }),
  maxAttempts: 4,
  async handle({ episodeId }, ctx) {
    ctx.log.info('podcasts.transcode.start', { episodeId, attempt: ctx.attempts });
    await ctx.container.get(TRANSCODER).run(episodeId, ctx.signal);
  },
});
```

Import the file that defines a job in every process that dispatches or runs it. The registry lives
in the process. A worker finds the handler by kind, and a kind with no handler in that worker
fails with `queue.job.unknown`.

A job definition can also set:

| Field | Meaning |
|---|---|
| `maxAttempts` | The attempts before the job is dead. The default is `queue.maxAttempts` (5). |
| `backoff` | `{ baseMs, maxMs }` for this job. See [Retries and Backoff](#retries-and-backoff). |
| `needs` | Driver capabilities, such as `['delay', 'dedupe']`. Boot fails when the driver lacks one. |
| `onLeaseLoss` | `retry` (default), `hold` or `fail`. See [Leases and Heartbeats](#leases-and-heartbeats). |
| `maxLeaseLosses` | The lease losses before the job is dead. The default is 3. |

`handle` may return a JSON value of `queue.resultMaxBytes` (default 64 KB) at most. The worker saves
it as the `result` of the job. A larger value sends the job to `dead` with `queue.job.result`.

A job with no input uses `z.void()` as its schema. Two definitions with one kind throw
`queue.job.duplicate`.

### The Job Context {#the-job-context}

The second argument of `handle` is a `JobContext`:

| Field | Meaning |
|---|---|
| `id`, `kind` | The job row id and the kind. |
| `attempts`, `maxAttempts` | The number of claims so far, this one included, and the limit. |
| `lastError` | The error of the last failed attempt, or `null`. |
| `tenantId` | The tenant of the job, or `null` for a system job. |
| `signal` | An `AbortSignal`. It aborts when the worker loses the lease, the job is cancelled or the worker stops. |
| `cancelRequested` | `true` after an operator asked to cancel the running job. |
| `effect` | `effect(name, key, call, options)` runs an external call at most once. See [Effects That Never Repeat](#effects-that-never-repeat). |
| `waitFor` | `waitFor(event, timeoutMs?)` gives a `WaitFor` to throw. See [Waiting Jobs](#waiting-jobs). |
| `container` | A container scope for this run. The worker disposes it after the handler. |
| `log` | A logger with the job id and kind. |

For a tenant job, `ctx.container` holds `TENANT_SCOPE`, and each query of the handler runs in the
tenant of the job. See [The Tenant of a Job](#the-tenant-of-a-job). Pass `ctx.signal` to each `fetch` or child process that the
handler starts, so that a lost lease stops the work.

## Dispatching Jobs {#dispatching-jobs}

`QUEUE` is the token of the `QueueManager`. `dispatch(def, payload, options)` checks the payload
against the schema, writes the job and returns the job id:

```ts
import { QUEUE } from '@launchwrighthq/queue';
import { transcodeEpisode } from './jobs/transcode-episode.mts';

const id = await app.get(QUEUE).dispatch(transcodeEpisode, { episodeId: 'ep-42' });
```

A payload that fails the schema throws `queue.payload.invalid`, and no job is written. The payload
is stored as JSON and never holds a secret value.

### Delays and Priority {#delays-and-priority}

`runAt` sets the earliest time a worker can claim the job. `priority` is an integer from -32768 to
32767, and a higher number runs first. The default is 0:

```ts
const queue = app.get(QUEUE);

// The show owner can still undo the publish for ten minutes.
await queue.dispatch(transcodeEpisode, { episodeId: 'ep-42' }, { runAt: new Date(Date.now() + 10 * 60_000) });

// A paid show jumps the line.
await queue.dispatch(transcodeEpisode, { episodeId: 'ep-43' }, { priority: 10 });
```

A future `runAt` needs the `delay` capability. A priority other than 0 needs `priority`. A delay
above the `maxDelayMs` of the driver fails with `queue.delay.max`. On `sqs` that limit is 15
minutes.

### The Tenant of a Job {#the-tenant-of-a-job}

A job belongs to the tenant of the code that dispatches it. `dispatch` stores the
[ambient tenant](../database/tables-tenancy.md#the-ambient-tenant) in the job row, and the worker
runs the handler as that tenant. The queries of the handler, and the jobs and events that it adds,
stay in the tenant. This works the same on every driver, in `dispatchMany` and through the outbox.

The option `tenantId` names another tenant, and `null` makes a job with no tenant:

```ts
await queue.dispatch(transcodeEpisode, { episodeId: 'ep-42' }); // the tenant of the request
await queue.dispatch(transcodeEpisode, { episodeId: 'ep-42' }, { tenantId: northId });
await queue.dispatch(rebuildCharts, undefined, { tenantId: null }); // a system job
```

A handler of a job with no tenant has no ambient tenant. A query on a tenant table there throws
`db.tenant.missing`, so the handler names its tenants with `asTenant`, `forEachTenant` or
`acrossTenants`. To start one job per tenant on a cron, see
[One Job per Tenant](scheduling.md#one-job-per-tenant).

### Unique Jobs {#unique-jobs}

`dedupeKey` allows at most one live job per kind, tenant and key. A second dispatch with the key of a
queued, running, failed or waiting job returns the id of that job and adds none. The key needs
the `dedupe` capability, or `exactlyOnceWindow` on an SQS FIFO queue:

```ts
await queue.dispatch(transcodeEpisode, { episodeId: 'ep-42' }, { dedupeKey: 'episode:ep-42' });
await queue.dispatch(transcodeEpisode, { episodeId: 'ep-42' }, { dedupeKey: 'episode:ep-42' }); // same id
```

Two tenants with the same key get two jobs. The `dedupe_key` column holds
`tenant:<tenant id>:<key>`, and a job with no tenant stores the key as it is. SQL that reads the
column uses the stored form. `jobDedupeKey(tenantId, key)` makes it, and a queue driver of your own
calls the function in `enqueue`. The contract suite checks that.

### Dispatching in a Transaction {#dispatching-in-a-transaction}

Pass the transaction as `tx`, and the job exists only when the transaction commits. With the
`postgres`, `rabbitmq` and `bullmq` drivers, the job row is written in `tx`. A rollback leaves no
job:

```ts
await db.transaction(async (tx) => {
  const episode = await episodes.create(tx, input);
  await queue.dispatch(transcodeEpisode, { episodeId: episode.id }, { tx });
});
```

A driver without the `transactional` capability, such as `sqs`, cannot join your transaction.
For these drivers, `dispatch` writes an outbox event `queue.dispatch` in `tx` and returns the
event id. The relay enqueues the job after the commit. Before it enqueues, the relay checks that
the kind is a registered job or has a [kind contract](#jobs-across-languages), and that the payload
passes its schema. A row that fails the check
gets `dead_at`, and no job is enqueued. So the relay process must import every job that it can
enqueue.

### Dispatching Many Jobs {#dispatching-many-jobs}

`dispatchMany(def, items, { tx })` dispatches many jobs of one kind and returns their ids in the
order of `items`. Each item holds the `payload` and the options of `dispatch`, without `tx`. Every
payload passes the schema check before the first job is written. The `postgres`, `rabbitmq` and
`bullmq` drivers write the jobs with one multi-row insert per 1,000 jobs, in `tx` when you pass it. A
dedupe key of a live job gives the id of that job. Another driver gets one `dispatch` per job:

```ts
await db.transaction(async (tx) => {
  await queue.dispatchMany(
    transcodeEpisode,
    episodes.map((e) => ({ payload: { episodeId: e.id } })),
    { tx },
  );
});
```

## Retries and Backoff {#retries-and-backoff}

A handler that throws is retried. The retry time is:

```text
now + min(maxMs, baseMs * 2^(attempts - 1)) * random(0.5, 1.0)
```

The defaults are `baseMs` of 5 seconds and `maxMs` of 1 hour. Set them for all jobs in
`queue.backoff`, or for one job in its `backoff` field. This version of the example job retries
slowly and tries six times:

```ts
export const transcodeEpisode = job({
  kind: 'podcasts.transcode_episode',
  schema: z.object({ episodeId: z.string() }),
  maxAttempts: 6,
  backoff: { baseMs: 30_000, maxMs: 600_000 },
  async handle({ episodeId }, ctx) {
    await ctx.container.get(TRANSCODER).run(episodeId, ctx.signal);
  },
});
```

After `maxAttempts` claims, the job is `dead` and keeps the last error. Some errors cannot succeed
on a second try, such as an episode row that no longer exists. Throw `PermanentJobError` for them,
and the job goes to `dead` at once. A payload that fails its schema at run time does the same:

```ts
import { PermanentJobError } from '@launchwrighthq/queue';

const episode = await episodes.find(episodeId);
if (!episode) throw new PermanentJobError(`Episode ${episodeId} does not exist.`);
```

`backoffMs(attempts, backoff?, random?)` gives the delay of one attempt, for example in a test.
`stepBackoffMs(attempt, steps)` gives the wait after failed attempt `attempt` (1 is the first) from
a list of steps. After the end of the list, the last step repeats, so the caller stops at its own
attempt limit. The `mail` outbox and `payments` use it. An attempt below 1 throws
`queue.backoff.attempt`, and an empty list throws `queue.backoff.steps`.

## Effects That Never Repeat {#effects-that-never-repeat}

A retry runs the handler from its start, so each external call in it runs again. Wrap a call that
must happen once, such as a payment or a post, in `ctx.effect(name, key, call, options)`. The pair
(`name`, `key`) has one row in `queue_effects`, and the call gets the key, so a provider that takes
an idempotency key gets it too:

```ts
async handle({ episodeId }, ctx) {
  const file = await ctx.container.get(TRANSCODER).run(episodeId, ctx.signal);
  const post = await ctx.effect('feed.publish', episodeId, (key) => feed.publish(file, { idempotencyKey: key }));
  return { postId: post.id };
},
```

| Row at the start | What `ctx.effect` does |
|---|---|
| `confirmed` | Returns the saved result. No call. |
| `submitted` or `uncertain`, policy `reconcile` or `manual` | No call. The job waits on `effect.settled:<effect id>`. |
| `submitted` or `uncertain`, policy `idempotent` | Calls again with the same key. |
| None, `reserved` or `failed` | Moves the row to `submitted` in one statement that checks the job lease, then calls. |

`classify` sorts an error. The default treats HTTP 400 to 499, except 408, as `refused`, and every
other error as `unclear`. A refused call moves the row to `failed` and throws, so the retry calls
again. An unclear call moves the row to `uncertain`, and the job waits for a reconcile check.
A worker whose lease ended gets `queue.lease.lost` and makes no call. The result of the call must
be JSON of `queue.effects.resultMaxBytes` (default 64 KB) at most.

| Option | Default | Meaning |
|---|---|---|
| `policy` | `reconcile` | `reconcile`, `idempotent` or `manual`. |
| `classify` | `defaultClassify` | Gives `refused` or `unclear` for an error. |
| `payload` | `{}` | A summary that the reconcile check reads. Never a secret value. |
| `quota` | none | Quota holds of the `ratelimit` module, through `QUEUE.useQuota(quotaHolder(app))`. |

In Python, `store.page(state=, name=, limit=50, offset=0)` of the effect store returns
`EffectPage(rows, total)` for an operator view. It filters on one state (`reserved`, `submitted`,
`confirmed`, `failed` or `uncertain`) and on the exact effect name. The rows are newest first, by
`created_at` and then `id`, and `total` counts every effect that matches. `limit` is 1 to 500 and
`offset` is 0 or more. A bad argument raises `queue.effect.page`. The `postgres` and `fake` stores
read the rows and the count in one pass:

```python
failed = await manager.effects().page(state="failed", name="feed.publish", limit=20, offset=40)
```

The `queue_effects` table has no tenant column, so the route that shows the page checks access.

### Reconcile Checks {#reconcile-checks}

`QUEUE.reconciler(name, check)` registers the check of an effect name. It asks the provider whether
the call took effect:

```ts
app.get(QUEUE).reconciler('feed.publish', async (effect) => {
  const post = await feed.findByKey(effect.key);
  return post ? { status: 'done', result: { id: post.id } } : { status: 'not_done' };
});
```

The pass runs every `effects.reconcileSeconds` (30, a whole number of seconds in both runtimes)
under the leader lock `reconcileLock(names)`, one lock per set of check names. A pass takes only the due effects whose
name has a check in its process, so a Node app and a Python app with other checks share one
table. `done` confirms the effect and `not_done` fails it, and both resume the job. A confirmed
effect returns its saved result, and a failed one calls once more. `unknown` checks again after
the job backoff.

After `effects.maxChecks` (10) checks, the effect escalates. An effect whose check no pass took for
`effects.orphanSeconds` (600) escalates too, because no app has a check for its name. A check
holds its effect for `effects.checkLeaseMs` (300000, 5 minutes), and then another pass may take it
again. The pass logs
`queue.effect.escalated`, calls each `QUEUE.onEscalated` handler, and emits `effectEscalated` on
the event bus. An operator then decides it on the
[queue page of the console](../basics/console-pages.md#the-queue-page).

## Failed and Dead Jobs {#failed-and-dead-jobs}

A job moves through these states (`contracts/jobs/states.json`):

| State | Meaning |
|---|---|
| `queued` | Waits for a worker. A worker can claim it when `run_at` is now or earlier. |
| `running` | A worker holds the lease. |
| `succeeded` | The handler returned. Terminal. |
| `failed` | The last attempt failed and attempts remain. A retry is due at `run_at`. |
| `dead` | No attempt is left, or the error cannot be retried. |
| `cancelled` | An operator or the producer stopped the job. Terminal. |
| `waiting` | The handler gave up the lease until an event. |
| `paused` | An operator paused the job. Resume returns it to its state before the pause. |

A driver with the `deadLetter` capability lists the dead set. `deadLetters(limit)` returns the
oldest first, with the payload, the attempt count and `lastError`. The text of `lastError` is the
error class and message, 2000 characters at most:

```ts
const dead = await app.get(QUEUE).driver().deadLetters?.(20);
for (const j of dead ?? []) console.log(j.kind, j.attempts, j.lastError);
```

The dead set is data, not a to-do list. Fix the cause, then dispatch a new job from the stored
payload. Each worker logs `queue.job.failed` with the attempts and whether the error was
permanent. The job `queue.retention` deletes terminal jobs after `retention.jobsMs`, 7 days by
default. Each cleanup deletes at most 1,000 rows per statement, so no statement holds its locks
for the whole run, and a partial index serves each filter. See [Queue Metrics](#queue-metrics) to
alert on dead jobs.

### Waiting Jobs {#waiting-jobs}

A handler throws `ctx.waitFor(event, timeoutMs?)` to give up its lease while work runs elsewhere,
for example a GPU call. The job goes to `waiting`, and the attempt does not count.
`driver.resume(event)` queues it again, and the handler runs from its start. Inside your own
transaction, call `resumeEvent(tx, event)`. A resume that comes before the wait is kept in the
inbound table, so no order loses the event.

A job can resume an event when it ends. Dispatch it with `notify`, and its move to `succeeded`,
`dead` or `cancelled` resumes that event in the transaction of the move. A waiter then wakes with
no poll. A failed job with an attempt left resumes nothing. When the job ends before the wait,
the inbound table keeps the event, and the later wait returns at once:

```ts
await app.get(QUEUE).dispatch(transcode, { episodeId }, { notify: `transcode.done:${episodeId}` });
```

The `postgres`, `rabbitmq`, `bullmq` and `fake` drivers have the capability `notify`. `sqs`
refuses it with `queue.capability`. An event that is not 1 to 200 characters fails with
`queue.event.invalid`. A dedupe hit keeps the `notify` of the live job. Python takes the same
`notify=` keyword on `enqueue`, `enqueue_sync` and the driver `enqueue`.

## Running the Worker {#running-the-worker}

`QUEUE.worker()` builds a worker on the default driver. Call `start()` to begin the claim loop and
`stop()` at shutdown. `stop()` stops claiming and waits for the running jobs:

```ts
const worker = app.get(QUEUE).worker({ concurrency: 8 });
worker.start();

process.on('SIGTERM', () => void worker.stop());
```

The options of `worker()` override `queue.worker`: `concurrency`, `pollMs`, `leaseMs`,
`heartbeatMs`, `maintenanceMs`, `kinds` and `owner`. Without `kinds`, the worker claims every
registered job kind. List the kinds to split the work between worker processes:

```ts
app.get(QUEUE).worker({ kinds: ['podcasts.transcode_episode'], concurrency: 2 }).start();
```

The worker has two other methods. `runOnce()` claims one batch into the free slots, waits for
those jobs and returns the claimed count. `maintain()` sweeps expired leases, ticks the
scheduler and sends the queue gauges. The maintenance timer calls it every `worker.maintenanceMs`.

### Leases and Heartbeats {#leases-and-heartbeats}

A claim gives the worker a lease of `worker.leaseMs` (30 seconds). The worker renews it every
`worker.heartbeatMs` (10 seconds). A worker that crashes stops its heartbeat. The sweeper then
takes the job back. A lease loss is not a failure of the job: the attempt comes back, and
`lease_losses` grows by 1. Then `onLeaseLoss` of the job decides. `retry` queues the job, `hold`
makes it wait on `job.held:<job id>` until an operator releases it, and `fail` sends it to `dead`.
At `maxLeaseLosses` (3), the job goes to `dead` with `lease lost <n> times`. A job with a
`submitted` effect waits for the reconcile check of that effect. The `sqs` driver keeps its own
lease rules and spends an attempt.

When another worker takes the job, `ctx.signal` aborts, and the old worker records nothing.

`QUEUE.worker({ onLeaseLost })` gets each job whose lease the sweep of that worker ended, after the
change commits. The hook gets `{ id, kind, payload, tenantId, state, leaseLosses, owner }`, where
`state` is the new state and `owner` is the worker that held the lease. Use it to quarantine a
resource that the lost worker may still use. A hook error logs `queue.worker.lease_lost_failed`
and changes no job:

```ts
app.get(QUEUE).worker({
  onLeaseLost: (job) => transcoders.quarantine(job.owner, job.id),
}).start();
```

> [!WARNING]
> A handler runs at least once. A worker can finish the work and crash before it records the
> result, and then the job runs again. Make each handler safe to run twice.

### Lanes {#lanes}

Lanes split the job kinds between worker processes. `queue.lanes` maps each lane to kind patterns,
and each kind goes to the lane of its longest matching pattern, else to `defaultLane`:

```ts
queue: {
  lanes: { media: ['podcasts.transcode_*'], mail: ['mail.*'] },
  defaultLane: 'default',
},
```

A worker claims only the kinds of its lanes. `QUEUE.worker({ process: '<app>.<process>' })` takes
the lanes from `opts.lanes`, then a `--lanes a,b` flag, then `apps.<app>.processes.<process>.lanes`
of the `apps` section, then `queue.worker.lanes`. With none, it takes every lane. Two lanes with
patterns of equal length that match one registered kind fail boot with `queue.lane.ambiguous`.

With the `rabbitmq` driver, each lane has the quorum queue `<project>.<lane>`, with a delivery limit
and the dead-letter exchange `<project>.dead`. The worker claims the row and commits before it
acknowledges the wake message. A wake whose generation is lower than the row's is dropped. A wake
of a kind that the worker does not run goes back to the end of its lane while its job waits, so a
worker of that kind gets it.

With the `bullmq` driver, each lane has the BullMQ queue `wake-<lane>` under the key prefix
`prefix`. A wake message holds `{ id, generation, kind }`, and its BullMQ job id is
`<job id>.<generation>`, so a second wake of one job and generation adds nothing. An idle worker
takes one message of its lanes with a BullMQ lock of `wakeLockMs` (30 seconds), claims the row
and commits, then removes the message. A worker with no job kind takes no message. A lane name with a colon fails with `queue.bullmq.lane`, because BullMQ
refuses a colon in a queue name.

| Case on `bullmq` | Behavior |
|---|---|
| Another kind | A wake of a kind that the worker does not run goes back to the end of its lane while its job waits. |
| Stale message | A wake whose generation is lower than the row's claims nothing and is removed. |
| Poison message | Data that is not `{ id, generation }` logs `queue.bullmq.poison` and is removed. |
| Failed claim | A database error returns the message to its queue and raises `queue.bullmq.claim`. |
| Failed send | A Redis outage logs the warning `queue.bullmq.publish_failed`. Python logs any other error as the error `queue.bullmq.publish_error` with its stack. The dispatch returns the id, because the row is saved. |
| Failed read | `queue.bullmq.consume`. The worker logs it and polls. |
| Dead taker | A process runs the BullMQ stalled check on a wake queue before it reads it, at most once per `stalledIntervalMs`. A message whose lock ended returns to its queue `maxStalls` times (1). After the next stall, the next taker removes it and claims nothing. |
| Lost message | The claim poll finds the job within `worker.pollMs`. |

A dispatch in the caller's transaction and a job with a later `runAt` send no wake message. The
claim poll finds them.

A kind that only a poll claims needs no wake message. `pollOnly` of the `rabbitmq` driver and of
the `bullmq` driver lists kind
patterns whose jobs get no wake at enqueue, at a retry or at a resume. A worker still claims each
such job by poll. The GPU broker claims its calls this way, so a project with GPU services sets
`pollOnly: ['gpu.*']`. TS and Python read the key, and a pattern with a payload rule fails with
`queue.lane.pattern`. Do not use a lane that no process takes for this purpose. Its queue keeps
every wake, so it grows with each job.

```ts
queue: {
  default: 'rabbitmq',
  drivers: { rabbitmq: { url: process.env['RABBITMQ_URL'], pollOnly: ['gpu.*'] } },
},
```

A Python lane pattern may end with one payload rule. `podcasts.*[tier=paid]` matches a job of a
matching kind whose payload field `tier` reads `paid`, as Postgres `payload->>'tier'` reads it.
The longest pattern wins, so `podcasts.*[tier=paid]` beats `podcasts.*`. The `rabbitmq` and
`bullmq` drivers of TS and Python send the wake of such a job to the queue of the payload lane.
The TS claim reads no lane route, so a TS worker claims a job of its kinds in any lane.

### Process Roles {#process-roles}

In an app, `QUEUE.worker()` reads the process role of the kernel (`kernel.role`) and the readiness
gate. The worker claims no job while the app is not `running`. On a process with the role `web`,
`start()` logs `queue.worker.off_role` and starts nothing. Run `web` processes and `worker`
processes from one codebase:

```ts
export default defineConfig({
  name: 'podcasts',
  modules: { db: {}, queue: {} },
  kernel: { role: 'worker' },
});
```

A process that does not run jobs (the role `web`, or `kernel.remoteDb` set to `true`) has no
scheduler and sends no gauges, so it never takes a leader lock. See
[Scheduling](scheduling.md) for the scheduler.

## Operator Controls {#operator-controls}

The `postgres`, `rabbitmq`, `bullmq` and `fake` drivers give the operator controls:

| Control | Driver method | Behavior |
|---|---|---|
| Cancel | `cancel(id)` | A queued, failed, waiting or paused job is `cancelled`. A running job gets `cancel_requested_at`, and the next heartbeat sets `ctx.cancelRequested` and aborts `ctx.signal`. |
| Pause a job | `pause(id)`, `unpause(id)` | A queued, failed or waiting job goes to `paused`. Unpause returns it to its earlier state. |
| Pause a kind | `pauseKind(pattern, actorId, reason)`, `unpauseKind(pattern)` | The claim skips each kind that matches the pattern, for example `podcasts.*`. |
| Replay | `replay(id)` | A dead job goes to `queued` with no attempts and no lease losses. |
| Decide an effect | `QUEUE.decideEffect(id, decision)` | Settles an `uncertain` effect and resumes its job. |

The [queue page of the console](../basics/console-pages.md#the-queue-page) runs these controls and
writes an audit row for each one.

Python has the same controls with the same SQL: the driver methods `cancel(id)`, `pause(id)`,
`unpause(id)`, `pause_kind(pattern, actor_id, reason)`, `unpause_kind(pattern)`, `kind_pauses()`
and `replay(id)`, and `await manager.decide_effect(id, Done(result) | NotDone())`. A control on a
job in another state raises `queue.job.state`. The Python caller writes the audit row.

## Queue Metrics {#queue-metrics}

With the `observe` module installed, each worker sends three gauges. The leader worker, which holds
the lock `queue.metrics`, sends them every `metrics.intervalMs` (30 seconds):

| Gauge | Tag | Value |
|---|---|---|
| `queue.depth` | `queue` = the job kind | Ready jobs: `queued` or `failed` with `run_at` at or before now. |
| `queue.oldest.age.seconds` | `queue` | Seconds since the `run_at` of the oldest ready job. 0 without one. |
| `queue.dead` | `queue` | Jobs in `dead`. |

The `monitoring` rules `QueueBacklog`, `QueueStalled` and `QueueDeadLetters` read them. The
`postgres`, `rabbitmq`, `bullmq` and `fake` drivers give the numbers. `sqs` has no `stats()`, so a
worker on it sends no gauges.

In Python, `QueueMetrics(driver, kinds, sink).send()` sets the same gauges, for example on the
`MetricsDriver` of `launchwright.observe`. `schedule_metrics(interval_runner, metrics, settings)`
runs it every `metrics.intervalMs` under the leader lock `queue.metrics` when `metrics.enabled` is
true. So a TS and a Python process send the gauges once.

## Queues in Python {#queues-in-python}

`launchwright-queue` runs a worker over the same `queue_jobs` table. A job that TS dispatches runs
in a Python worker, and the reverse. The Python side has the `postgres`, `rabbitmq`, `bullmq` and
`fake` drivers:

```python
from pydantic import BaseModel
from launchwright.queue import JobContext, QueueManager, job

class Transcode(BaseModel):
    episode_id: str

@job("podcasts.transcode_episode", payload=Transcode, max_attempts=4)
async def transcode_episode(p: Transcode, ctx: JobContext) -> None:
    ...

manager = QueueManager({"default": "postgres", "drivers": {"postgres": {"url": url}}})
await manager.dispatch(transcode_episode, Transcode(episode_id="ep-42"))

worker = manager.worker([transcode_episode])
await worker.run(stop_event)
```

The Python `dispatch` takes `tenant_id`, `run_at`, `priority`, `dedupe_key`, `id`, `affinity` and
`notify`.

Both Python workers run each handler as the tenant of its job, so `scoped(session, table)` of
`launchwright.db` needs no tenant argument there. `tenant_id=None`, the default, stores the ambient
tenant. For a system job, dispatch inside `with as_tenant(None):`. The `beat` hook of `SyncWorker`
runs on another thread with no ambient tenant, so read `ctx.tenant_id` in it. A `dedupe_key` belongs
to the tenant, and `job_dedupe_key(tenant_id, key)` gives the same stored key as in TS.

A Python handler raises `WaitFor(event)` to give up its lease, as a TS handler
does. `ctx.effect(name, key, call, policy=, classify=, payload=, quota=)` follows the same effect
contract, `contracts/jobs/effects.json`, and `@reconciler("feed.publish")` registers a check.
`manager.reconciler(checks)` builds the pass, and `reconciler.schedule(interval_runner)` runs it
under the leader lock `reconcile_lock(names)` of its check names, as TS does. The Python pass
escalates on `effects.maxChecks` and `effects.orphanSeconds` too, and emits
`queue.effect.escalated` on the event bus. `@job(..., on_lease_loss="hold", max_lease_losses=3)`
sets the lease loss policy. A Python sweep ends the expired leases of the kinds that its worker
registers, and a kind of another app keeps its own policy. `worker(on_lease_lost=)` and
`sync_worker(on_lease_lost=)` get a `LostLease` with the fields of the TS hook.

| Option | Where | What it does |
|---|---|---|
| `id` | `dispatch`, `driver.enqueue`, `build_enqueue` | A caller job id (a UUID). A second enqueue with the id of a job of the same kind returns that job and adds nothing. An id of a job of another kind raises `queue.enqueue.row`. |
| `affinity` | `dispatch`, `driver.enqueue`, `build_enqueue` | One value of 1 to 200 characters. Only a worker of `worker(affinity=)` or `sync_worker(affinity=)` that holds the value claims the job. That worker also claims the jobs with no affinity. A TS worker never claims a job with an affinity. |
| `affinity` | `Worker`, `SyncWorker`, `manager.worker`, `manager.sync_worker` | One string (one value), a collection of strings, or a function that returns one of those or None. A collection holds 1000 values at most. A bad value raises `queue.worker.affinity` at construction. An empty collection claims only the jobs with no affinity. |
| `ctx.state`, `ctx.save_state(data)` | job context | `save_state` writes `data` (JSON, `queue.resultMaxBytes` at most, default 64 KB) to `state_data` under the job lease. A retry or a resume runs the handler again, and `ctx.state` then holds the saved value. |

The `postgres`, `rabbitmq`, `bullmq` and `fake` drivers claim a job when its affinity is null or is one of
the values of the worker. A worker calls an affinity function before each claim, on the worker
thread or loop. `driver.claim(affinity=..., only_affinity=True)` leaves the jobs with no affinity. The
workers do not set it. An error or a bad result logs `queue.worker.hook_failed hook=affinity` and skips
that claim. Each poll waits for the function, so it must not do I/O. Read the set from a cache
that your app refreshes from the database, so every replica sees the same set:

```python
worker = manager.sync_worker([render_report], affinity=lambda: region_cache.regions_of(worker_id))
```

A change to the set reaches the jobs that already wait, because the job row keeps one value.

`resume(event, priority=)` of the driver and of the writers sets the priority of each job that the
event wakes, so a resumed job runs before new work of priority 0.

An effect can span more than one run of the handler, for example a render that starts in one run
and ends after a wait. `ctx.effect_begin(name, key, policy=, payload=, quota=)` decides as
`effect` does and moves the row to `submitted` with no call. It returns `EffectBegun(id, done,
result)`, and `done` is true for a confirmed effect. `ctx.effect_settle(name, key, result,
error=, classify=)` then records the outcome as `effect` records a call:

```python
begun = await ctx.effect_begin("feed.publish", p.episode_id)
if not begun.done:
    post = await feed.publish(p.episode_id)
    await ctx.effect_settle("feed.publish", p.episode_id, {"post_id": post.id})
```

A later run of the same job gets the same `submitted` effect and makes no new submit. Without a
`submitted` row of this job, `effect_settle` raises `queue.effect.state`.

### Sync Workers {#sync-workers}

`manager.sync_worker(jobs, lanes=, quota=)` runs `def` handlers for code with no event loop:

```python
from launchwright.queue import SyncJobContext, job, process_lanes

@job("feed.publish", payload=Publish)
def publish(p: Publish, ctx: SyncJobContext) -> dict[str, str]:
    post = ctx.effect("feed.publish", p.episode_id, lambda key: feed.publish(p.episode_id, key))
    return {"post_id": post["id"]}

worker = manager.sync_worker([publish], lanes=process_lanes(root, "ai.worker"))
worker.run()
```

A thread renews the lease every `worker.heartbeatMs`. A lost lease makes the next `ctx.effect` or
`ctx.check()` raise `queue.lease.lost`, and a cancel makes `ctx.check()` raise
`queue.job.cancelled`. `SyncWorker(heartbeat_ms=None)` starts no heartbeat thread, and the lease
then ends after `lease_ms`. A driver with `shares_connection = True`, such as the driver of
`bind_queue`, refuses a heartbeat thread with `queue.worker.heartbeat`. SIGTERM and SIGHUP stop the claim, and the running job gets
`worker.drainSeconds` (60) to end. After that, the worker interrupts the handler with a Python
exception, so a handler in one long C call ends only when that call returns. A handler that
returns at the deadline is never interrupted. `process_lanes` reads the lanes of a process from
`contracts/apps.json`. An `async def` handler raises `queue.job.handler`.

To build a worker yourself, pass the settings and hooks as one object:
`Worker(driver, jobs, WorkerOptions(...))` or `SyncWorker(driver, jobs, SyncWorkerOptions(...))`. A
keyword argument with the name of a field replaces that field, so `SyncWorker(driver, jobs,
heartbeat_ms=None)` still works. An unknown name raises `TypeError`.

`sync_worker` also takes three loop hooks:

| Hook | When it runs |
|---|---|
| `before_claim()` | Before each claim. False skips the claim, and the worker idles one poll interval, for example while a live config says stop. |
| `on_idle()` | After each pass that claimed no job, after the sweep. |
| `beat(ctx)` | On the heartbeat thread after each lease renewal, with the context of the running job. |

A hook error logs `queue.worker.hook_failed` and stops nothing. A failed `before_claim` skips the
claim.

### Writing in the Caller's Transaction {#writing-in-the-callers-transaction}

A Python writer runs in the transaction of its caller. Each writer has a builder with no I/O and two
runners, and a runner never commits and never rolls back:

| Builder | Sync runner | Async runner |
|---|---|---|
| `build_enqueue(kind, payload, ...)` | `enqueue_sync(session, kind, payload, wake=)` | `enqueue(session, kind, payload, wake=)` |
| `build_resume(event)` | `resume_sync(session, event, wake=)` | `resume(session, event, wake=)` |
| `build_write_outbox(event)` | `write_outbox_sync(session, event)` | `write_outbox(session, event)` |
| `build_reserve_effect(name, key, job_id=)` | `reserve_effect_sync(session, name, key, job_id=)` | `reserve_effect(session, name, key, job_id=)` |
| `build_import_effect(name, key, state=)` | `import_effect_sync(session, name, key, state=)` | `import_effect(session, name, key, state=)` |

```python
from launchwright.queue import enqueue_sync

with Session(engine) as session:
    session.add(episode)
    enqueue_sync(session, "podcasts.transcode_episode", {"episode_id": episode.id}, wake=driver.publish_wake)
    session.commit()
```

`wake` runs only after the commit of a `Session`, an `AsyncSession` or the transaction of an
`AsyncConnection`, and a rollback drops it. A sync `Connection` has no commit hook, so the claim
poll finds the job. On `rabbitmq` and `bullmq`, pass `driver.publish_wake` as `wake` of a sync
writer to send the wake message of the job, and `driver.wake` to an async writer. On a thread that
runs an event loop, `publish_wake` of `bullmq` raises `queue.bullmq.loop` and sends nothing. `IntervalRunner(url=)` runs
periodic Python work under a leader lock, as [Scheduling](scheduling.md) describes for TS.

Pass `driver=` to `enqueue_sync` or `enqueue` with the configured driver. The job then goes to the
job table of that driver: a `postgres`, a `rabbitmq` or a `bullmq` driver. A driver with no job
rows, such as `fake`, raises `queue.capability` (`transactional`) before any SQL. Without `driver=`, the writer adds a row to the table that its
options name.

`import_effect_sync` writes one effect that is already settled or `uncertain`, for example in a
migration that copies the ledger of another system. It returns `ImportedEffect(id, inserted)`.
It takes the advisory lock of `reserve_effect` for the pair. A pair that has a row keeps that row
and returns its id with `inserted=False`, so the copy can run twice.

| `state` | What it writes | Refused |
|---|---|---|
| `uncertain` | `last_error` from `error`. `next_check_at` is the import time for policy `reconcile`, so the reconciler checks it at once, and null for `manual`. | Policy `idempotent`, a `result`, a `settled_at`. |
| `confirmed` | `result` (a JSON value, default JSON null). `settled_at` is `settled_at` or the import time. | none |
| `failed` | `last_error` from `error`. `settled_at` is `settled_at` or the import time. | A missing or empty `error`, a `result`. |

```python
from launchwright.queue import import_effect_sync

with Session(engine) as session:
    for report in old_reports:
        import_effect_sync(session, "report.render", report.id, state="confirmed",
                           result={"report_id": report.remote_id}, created_at=report.created_at)
    session.commit()
```

The other arguments are `policy="reconcile"`, `payload`, `job_id`, `calls=1`, `created_at`,
`submitted_at`, `table="queue_effects"` and `id`. `holder` stays null. `submitted_at` defaults to
`created_at`, then to the import time.

`id` keeps the id of the source row, for example when another row names the effect by that id.
Without it, the id is a new UUIDv7. A value that is not a UUID raises `queue.effect.import`. A pair
that has a row returns the id of that row, so compare the id that you get. An id that another pair
holds fails the insert with `queue.effect.import`, the id in its context and the database error
as its cause. Roll the transaction back then. Any other state, `reserved` and
`submitted` included, raises `queue.effect.import`, as does a refused argument. A bad policy
raises `queue.effect.policy`.

> [!WARNING]
> Keep the default `settled_at` for a copy. `queue.retention` deletes a settled effect by
> `settled_at`, so an old original time deletes the copied rows at its next run.

### Retention in Python {#retention-in-python}

A project with only Python workers prunes old rows without a Node process. `retention_job`
builds the job `queue.retention`, and `schedule_retention` adds its schedule when
`queue.retention.enabled` is true:

```python
from launchwright.queue import Outbox, Scheduler, retention_job, schedule_retention

prune = retention_job(manager, Outbox(url))
worker = manager.worker([prune, transcode_episode])
defs = {prune.kind: prune}
scheduler = Scheduler(
    url,
    lambda kind, key: manager.dispatch(defs[kind], {}, dedupe_key=key),
    dispatch_in=lambda kind, key, conn: manager.dispatch(defs[kind], {}, dedupe_key=key, conn=conn),
)
schedule_retention(scheduler, manager.settings)
```

The dispatch takes the job definition, so the job gets 3 attempts, as in TS. `dispatch_in` writes
the job in the transaction that claims the slot, as [Scheduling](scheduling.md#how-a-slot-runs)
describes.

The job runs the deletes of the TS job with the same SQL and the same `retention` keys. It deletes
settled effects of ended jobs after `effectsDays` (30), ended jobs and delivered or dead outbox
rows after 7 days, and inbound ids after 30 days. One delete statement takes at most `chunk`
(1000) rows. It logs `queue.retention.pruned` with the
counts. The schedule has the TS name, cron (`17 * * * *`) and leader lock, so a Node and a Python
process can both register it, and each slot runs once. `retention_job(manager, outbox,
sync=True)` gives the `def` form for a sync worker.

Each delete runs when the driver has its member: the effects through the ledger of the driver, the
jobs through `prune` (`PruningDriver`), and the inbound ids through `prune_inbound`
(`InboundPruningDriver`). A custom driver adds the member to join a step.

## Jobs Across Languages {#jobs-across-languages}

A job kind can have its handler in one language and its callers in the other. The `podcasts` API
is TS, and the Python app `ai` transcribes the audio of an episode. The kind then has one contract
file in the project, `contracts/jobs/kinds/<kind>.json`. The file name is the kind:

```json
{
  "kind": "podcasts.transcribe_episode",
  "owner": "ai",
  "payload": {
    "type": "object",
    "required": ["episodeId"],
    "properties": { "episodeId": { "type": "string" } },
    "additionalProperties": false
  }
}
```

`owner` is an app of `contracts/apps.json`, and the worker of that app handles the kind. `payload`
is a JSON Schema (draft 2020-12). The caller dispatches the kind with `remoteJob`, a reference
that has no handler. Python has `remote_job`:

::: code-group

```ts [TS]
import { QUEUE, remoteJob } from '@launchwrighthq/queue';

const transcribe = remoteJob<{ episodeId: string }>('podcasts.transcribe_episode');
await app.get(QUEUE).dispatch(transcribe, { episodeId: 'ep-42' }, { tenantId });
```

```python [Python]
from launchwright.queue import remote_job

await manager.dispatch(remote_job("podcasts.transcribe_episode"), {"episodeId": "ep-42"})
```

:::

The queue checks the contract at dispatch and when a worker starts:

| Step | Check | Error code |
|---|---|---|
| Dispatch | The kind has a contract file. | `queue.kind.unknown` |
| Dispatch | `contracts/apps.json` holds the owner app. TS reads section `apps` when the file is absent. | `queue.kind.owner.missing` |
| Dispatch | The payload passes the schema of the contract. | `queue.payload.invalid` |
| TS dispatch | When the owner app has `runtime: "python"`, the driver has a Python worker. | `queue.kind.driver` |
| Worker of the owner app | The worker has a handler for each kind that the app owns. | `queue.kind.unhandled` (`BootError`) |
| Worker of another app | The worker has no handler for a kind that another app owns. | `queue.kind.owner` (`BootError`) |

The worker check needs the app of the process. TS takes it from
`worker({ process: '<app>.<process>' })`, else from config `queue.kinds.app`. Python takes
`worker(jobs, app=...)` and `sync_worker(jobs, app=...)`, else settings `kinds.app`. With no app,
the worker checks no kind. `queue.kinds.root` sets the folder that holds `contracts/`. Its default
is the nearest folder with `launchwright.config.ts`.

A project with no `contracts/jobs/kinds/` folder checks no kind: a `remoteJob` dispatch enqueues
the payload as it is. A job that stays in one language needs no contract file. A framework module
that owns a kind ships its file in `modules/<m>/contracts/jobs/kinds/`, and the CLI copies it into
the project. [Project Structure](../getting-started/project-structure.md#job-kind-contracts) places
the contracts in the project layout.

The owner handler reports its result as an outbox event, in the transaction of its own change.
The caller subscribes to the event name, as on the [Events](events.md) page:

::: code-group

```python [Python]
from launchwright.queue import OutboxEvent, write_outbox

await write_outbox(session, OutboxEvent("podcasts.transcript_ready", {"episodeId": p.episodeId}))
```

```ts [TS]
app.events.on(transcriptReady, async ({ episodeId }) => markTranscribed(db, episodeId));
```

:::

### Node and Python on One Queue {#node-and-python-on-one-queue}

The Node API and the Python app `ai` share jobs on three drivers. Both apps read the same `queue`
section, so give them the same `queue.default` and the same driver keys:

| Driver | What both languages share |
|---|---|
| `postgres` | The `queue_jobs` table of one database. |
| `rabbitmq` | The `queue_jobs` table, and the wake messages on one broker. |
| `bullmq` | The `queue_jobs` table, and the BullMQ wake queues on one Redis. |

On `bullmq`, both languages write the same wake message to the queue `wake-<lane>`, and each takes
the messages of the other. Every feature of the job table works on it in both languages: `notify`,
`WaitFor`, a dispatch in the caller's transaction, affinity, `ctx.save_state`, the operator
controls, the gauges and the effect ledger. Node `bullmq` 6.7.13 and Python `bullmq` 3.7.0 run the
same Redis scripts, and a guard test of the module fails when one script differs. A BullMQ upgrade
moves both versions together.

The `sqs` driver has no Python worker. A TS dispatch of a kind whose owner app has
`runtime: "python"` in `contracts/apps.json` therefore fails at once on `sqs`, before the job
reaches the queue:

```
queue.kind.driver: job kind podcasts.transcribe_episode belongs to app ai (python), and queue
driver sqs has no Python worker. Use postgres, rabbitmq or bullmq.
```

The check runs on `dispatch`, `dispatchMany` and the outbox relay of a remote kind. The relay
gives the row `dead_at` with this error as the cause. When `contracts/apps.json` is absent, TS
reads config section `apps`, and an app with no `runtime` there gets no check.

## Testing {#testing}

The `fake` driver keeps jobs in memory and keeps the state machine of the contract. A test boots
the app with `queue: { default: 'fake' }`, dispatches a job, and calls `worker.runOnce()` to run
it. No timer and no background worker is involved. The job rows are in `driver.jobs`:

```ts
import { dbProvider } from '@launchwrighthq/db';
import { createApp, provider } from '@launchwrighthq/kernel';
import { type FakeQueueDriver, QUEUE, queueProvider } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { transcodeEpisode } from '../src/jobs/transcode-episode.mts';
import { TRANSCODER } from '../src/jobs/transcoder.mts';

const done: string[] = [];
let failure: Error | undefined;

const fakeTranscoder = provider({
  name: 'podcasts-test-transcoder',
  register(app) {
    app.singleton(TRANSCODER, () => ({
      run: async (episodeId: string) => {
        if (failure) throw failure;
        done.push(episodeId);
      },
    }));
  },
});

const app = createApp({
  providers: [dbProvider, queueProvider, fakeTranscoder],
  config: { db: { driver: 'pglite' }, queue: { default: 'fake' } },
});

afterEach(async () => {
  done.length = 0;
  failure = undefined;
  await app.shutdown();
});

const states = (): string[] => [...(app.get(QUEUE).driver() as FakeQueueDriver).jobs.values()].map((j) => j.state);

describe('transcode job', () => {
  it('runs a dispatched job and marks it succeeded', async () => {
    await app.boot();
    await app.get(QUEUE).dispatch(transcodeEpisode, { episodeId: 'ep-1' });

    const worker = app.get(QUEUE).worker({ scheduler: false });
    expect(await worker.runOnce()).toBe(1);

    expect(done).toEqual(['ep-1']);
    expect(states()).toEqual(['succeeded']);
  });

  it('waits for the backoff after a failed attempt', async () => {
    failure = new Error('encoder busy');
    await app.boot();
    await app.get(QUEUE).dispatch(transcodeEpisode, { episodeId: 'ep-2' });

    const worker = app.get(QUEUE).worker({ scheduler: false });
    expect(await worker.runOnce()).toBe(1);
    expect(states()).toEqual(['failed']);
    expect(await worker.runOnce()).toBe(0);
  });
});
```

With the default backoff, the first retry of the second test is due after at least 2.5 seconds (5
seconds times a random factor from 0.5 to 1), so the second `runOnce()` finds nothing. To move
time, bind a `fakeClock()` of `@launchwrighthq/testing` with `app.instance(CLOCK, clock)` before
`app.boot()`. The `fake` and `sqs` drivers read the kernel `CLOCK` for due times and retry
times, and so do the worker and the scheduler on them. The `postgres`, `rabbitmq` and `bullmq`
drivers read the database clock, `now()`, so replicas agree on time. In Python, `QueueProvider` gives the
container `Clock` to the `fake` driver and its workers.

`@launchwrighthq/queue/testing` also exports `createQueueTables` and `createQueueTestDb` for a test
that uses the `postgres` driver on PGlite, and `queueContract` to check a driver of your own. The
`fake` driver keeps the effect ledger too, so a test of `ctx.effect` counts the calls of a fake
provider. The
module runs this suite on every driver, and the real brokers use recorded exchanges, so no test
calls a live service. `QUEUE_AFFINITY_CONTRACT` of `launchwright.queue.testing` checks a claim
with a set of affinities on the Python `fake`, `postgres`, `rabbitmq` and `bullmq` drivers. The
`bullmq` suites of both languages, and the tests that pass `bullmq` jobs between Node and Python,
run on the Redis and the worker database of `lw test`.

### Python Tests in a Rolled-Back Transaction {#python-tests-in-a-rolled-back-transaction}

`bind_queue(conn, *, config=None)` of `launchwright.queue.testing` gives a `BoundQueue` on the
connection of the `sync_db` fixture. `conn` is a SQLAlchemy `Connection` or an `orm.Session` on
psycopg 3. Another DBAPI driver raises `queue.testing.bind`. `config` gives the table names, and
its `url` comes from the engine of `conn`.

| Member | What it does |
|---|---|
| `driver` | A `PostgresQueueDriver` that runs each statement on `conn` in a savepoint. It never commits and never closes `conn`. Its `shares_connection` is True. |
| `effects` | A `PostgresEffectStore` on the same connection. `effect_store(driver)` gives the same store, so the ledger of a worker is bound too. |
| `sync_worker(jobs, **options)` | A `SyncWorker` on `driver` with `heartbeat_ms=None`, so no second thread uses `conn`. |

```python
from launchwright.queue import enqueue_sync
from launchwright.queue.testing import bind_queue

def test_publishes_the_episode(sync_db) -> None:
    session = sync_db()
    job_id = enqueue_sync(session, "feed.publish", {"episode_id": "ep-1"})
    bound = bind_queue(session)
    worker = bound.sync_worker([publish])
    worker.run_once()
    assert worker.runner.run(bound.driver.state(job_id))["state"] == "succeeded"
    worker.close()
```

Postgres fixes `now()` at the start of the outer transaction. A job that is due at enqueue is
claimable, but a delayed job never becomes due and a lease never ends. A test of a delay or a
lease expiry uses the `sync_committed_db` fixture. Run a bound worker with `run_once()`. Wake
messages, `LISTEN`, the leader lock and `SyncWorker.run()` are not bound.

`Outbox.prune` and `PostgresEffectStore.prune` take an optional `{ tx }`, as `dispatch` does. See
[Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module queue](../reference/modules/queue.md): every config key, export and table.
- [Driver kind queue](../reference/drivers/queue-queue.md): the queue driver contract and the drivers.
- [Events](events.md): the outbox, the relay and `app.events.on`.
- [Scheduling](scheduling.md): schedules, the leader lock and the interval runner.
