# queue

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/queue` gives durable jobs to a Launchwright project: queue drivers, job
definitions, a worker with a lease and a heartbeat, retry with backoff, a dead-letter set, a
scheduler, a leader lock, an event outbox, inbound dedupe, an effect ledger with reconcile, queue
lanes and operator controls. The Python side
(`launchwright-queue`) has the `postgres`, `rabbitmq` and `bullmq` drivers, a worker over the
same job table, the `waiting` state, the outbox and its relay, the queue gauges, the operator controls, the
scheduler and the leader lock. Spec
sections 2.6, 2.11.2, 2.22 and 2.25.5 describe it. The job rows and states are
`contracts/jobs/table.json` and `contracts/jobs/states.json`. The event rows are
`contracts/events/envelope.schema.json`.

## What it gives

| Part | Exports |
|---|---|
| Manager | `QueueManager`, token `QUEUE`: `dispatch`, `dispatchMany`, `worker`, `register`, `checkJobs`, `driver`, `reconciler`, `useQuota`, `quotaHook`, `onEscalated`, `decideEffect`, `lanes`, `workerLanes`, `checkNames`, `reconcilePass` |
| Jobs | `job`, `JobDef`, `JobContext`, `PermanentJobError`, `backoffMs`, `registeredJobs`, `leasePolicies`, `standaloneContext` |
| Kind contracts | `remoteJob`, `RemoteJob`, `isRemoteJob`, `KindContracts`, `KindContract`, `KINDS_DIR`; `QueueManager.kinds`, `kindsRoot`, `checkKinds` |
| Effects | `EffectOptions`, `EffectQuota`, `Effect`, `EffectStore`, `PostgresEffectStore`, `FakeEffectStore`, `reserveEffect`, `defaultClassify`, `settledEvent`, `Reconciler`, `reconcileLock`, `EFFECT_ESCALATED`, `effectEscalated`, `EffectEscalatedEvent` |
| Wait and resume | `WaitFor`, `resumeEvent(db, event)`, driver `suspend` and `resume` |
| Lanes | `Lanes`, `lanesFlag(argv)`, `processLanes(apps, app, process)`, `laneClashes(lanes)`, `patternsOverlap(a, b)`, `laneArguments`, `decodeWake` |
| Worker | `QueueWorker`, `Worker`: `start`, `stop`, `runOnce`, `maintain` |
| Drivers | `QueueDriver`, `PostgresQueueDriver`, `BullMqQueueDriver`, `RabbitMqQueueDriver`, `FakeQueueDriver`; `SqsQueueDriver` from `@launchwrighthq/queue/sqs` |
| Schedules | `schedule`, `ScheduleOptions`, `ScheduleTenants`, `unschedule`, `Scheduler`, `nextRun`, token `ACTIVE_TENANTS` (`ActiveTenants`) |
| Leader lock | `leader(name, db)`, `LEADER_LOCK` (lock class `queue.leader`) |
| Key lock | `withKeyLock(db, key, waitMs, fn, opts?)`, `KEY_LOCK` (lock class `queue.key`), `KeyLockOptions` |
| Interval runner | `IntervalRunner` (`every`, `start`, `stop`, `run`), token `INTERVALS`, `IntervalOptions`, `IntervalOutcome` |
| Metrics | `QueueMetrics`, `GaugeSink`, `QUEUE_GAUGES`, `METRICS_LOCK`; `QueueManager.useMetrics`, `metrics` |
| Outbox | `outbox` (`write`, `relay`, `on`, `within`), `Outbox`, `OutboxListenerOptions`, `OutboxContext`, `outboxEffectKey`, `OutboxEffectStore`, token `OUTBOX`, `outboxRelayJob` |
| Inbound | `dedupeInbound(db, source, id)` |
| Tables | `jobs`, `outboxEvents`, `outboxDeliveries`, `inbound`, `schedules`; `@launchwrighthq/queue/schema` also has `effects` and `pauses` |
| Provider | `queueProvider`, config schema `queueConfig` |
| Testing | `@launchwrighthq/queue/testing`: `queueContract`, `createQueueTestDb`, `createQueueTables` |

## Config keys

Section `queue`:

| Key | Default | Meaning |
|---|---|---|
| `default` | `postgres` | The driver of every job. |
| `drivers.<name>` | `{}` | The config of each driver (see Drivers). |
| `worker.concurrency` | 4 | The most jobs that one worker runs at once. |
| `worker.pollMs` | 1000 | The wait of an idle worker before the next claim. |
| `worker.leaseMs` | 30000 | The lease of a claim (contract: 30 s). |
| `worker.heartbeatMs` | 10000 | The heartbeat interval (contract: 10 s). |
| `worker.maintenanceMs` | 1000 | The interval of the sweep and the scheduler tick. |
| `worker.drainSeconds` | 60 | The time that the Python `SyncWorker` gives the running job after SIGTERM or SIGHUP. |
| `backoff.baseMs`, `backoff.maxMs` | 5000, 3600000 | The retry delay (contract: 5 s, cap 1 h). |
| `maxAttempts` | 5 | The attempts of a job that sets none. |
| `resultMaxBytes` | 65536 | The largest job result and saved job state, in bytes of JSON. A larger result fails the job for good. Python reads it too. |
| `lanes`, `defaultLane` | `{}`, `default` | Kind patterns per lane (spec 2.6.1). |
| `worker.lanes` | every lane | The lanes of the workers of this process when neither `--lanes` nor section `apps` names some. |
| `effects.reconcileSeconds`, `effects.maxChecks`, `effects.batch` | 30, 10, 100 | The reconcile pass (spec 2.3.4). |
| `effects.orphanSeconds` | 600 | An effect whose check no pass took for this long escalates: no app has a check for its name. |
| `effects.checkLeaseMs` | 300000 | How long one check holds an effect before another pass may take it again. |
| `effects.resultMaxBytes` | 65536 | The largest saved result of an effect, in bytes of JSON. Python reads it too. |
| `effects.pageMax` | 500 | Python: the largest page of `EffectStore.page`. |
| `scheduler.enabled` | true | The worker dispatches schedules while it holds the leader lock. |
| `scheduler.lock` | `queue.scheduler.<app>` | The name of the scheduler lock. The default uses the app of the worker (`process` or `kinds.app`), else `queue.scheduler`. |
| `outbox.transport` | true | `app.events.emit()` writes an outbox row, and the relay runs the `app.events.on` handlers. |
| `outbox.relay` | true | Schedules `queue.outbox_relay` on `outbox.relayCron`. Python reads it in `schedule_relay`. |
| `outbox.relayCron` | `*/5 * * * * *` | Every 5 s (a cron with a seconds field). |
| `outbox.batch`, `outbox.maxAttempts` | 100, 10 | Rows per relay call; failed deliveries before `dead_at`. |
| `outbox.leaseMs` | 60000 | The lease of a claimed batch. A row without a mark at the end of the lease is delivered again. |
| `outbox.relayMaxBatches` | 50 | The most batches of one relay run, so a busy outbox does not hold the lock for ever. Python passes it as `max_batches` of `relay_job`. |
| `retention.enabled`, `retention.cron` | true, `17 * * * *` | The hourly retention job. Python reads the `retention` keys too (Python retention, below). |
| `retention.jobsMs`, `.outboxMs`, `.inboundMs` | 7 d, 7 d, 30 d | The age at which old rows go. |
| `retention.effectsDays` | 30 | The age at which a `confirmed` or `failed` effect of a terminal job goes. An `uncertain` effect never goes. |
| `retention.chunk` | 1000 | The most rows of one delete statement of the retention job. Python reads it too. |
| `metrics.enabled`, `metrics.intervalMs` | true, 30000 | The queue gauges (below), and how often the leader sends them. Python reads them in `schedule_metrics`. |
| `kinds.root` | the nearest folder with `launchwright.config.ts` | The project root that holds `contracts/jobs/kinds/` and `contracts/apps.json`. |
| `kinds.app` | none | The app of this process. Its worker must handle each kind that the app owns (Job kind contracts, below). |

Boot builds every configured driver. A missing key fails with `BootError` that names the key, for
example `queue.drivers.sqs.region`, and the env file. Boot also fails when a registered job names a
capability in `needs` that the default driver lacks (code `queue.capability`, key `queue.default`),
and when two lanes have patterns of equal length that match one job kind (code
`queue.lane.ambiguous`, key `queue.lanes`).

## Drivers

| Driver | Languages | Config | Capabilities |
|---|---|---|---|
| `postgres` | TS, Python | none: it uses `DB` | `delay`, `priority`, `deadLetter`, `dedupe`, `transactional` |
| `rabbitmq` | TS, Python | `url` (required), `project` (`lw`), `deliveryLimit` (5), `pollOnly` (`[]`), `pollSliceMs` (100, the sleep between two polls of the queues); `lanes` and `defaultLane` come from the section | the same as `postgres` |
| `bullmq` | TS, Python | `url` (required, the Redis URL), `prefix` (`lw`), `stalledIntervalMs` (5000), `pollOnly` (`[]`), `pollSliceMs` (100, the sleep between two reads of the wake queues), `wakeLockMs` (30000), `maxStalls` (1), `connectTimeoutMs` (5000); `lanes` and `defaultLane` come from the section; the job rows use `DB` | the same as `postgres` |
| `sqs` standard | TS | `queueUrl`, `region` (required), `endpoint`, `deadLetterQueueUrl` | `delay` (15 min at most), `deadLetter` with a DLQ URL |
| `sqs` FIFO (`.fifo` URL) | TS | the same | `exactlyOnceWindow`, `deadLetter` with a DLQ URL |
| `fake` | TS, Python | none | `delay`, `priority`, `deadLetter`, `dedupe` |

A Node app and a Python app share jobs on `postgres`, `rabbitmq` and `bullmq`. Both languages
read and write one job table for each of them. On `rabbitmq` and `bullmq`, both languages also
read and write the same wake queues. A TS dispatch of a kind that a Python app owns fails with
`queue.kind.driver` on `sqs` (Job kind contracts, below).

- `postgres` claims with `FOR UPDATE SKIP LOCKED`. Each state change is one guarded `UPDATE` that
  names the state it leaves, so a change outside `contracts/jobs/states.json` cannot happen.
- `rabbitmq` keeps the jobs in Postgres rows. It sends a wake message `{ id, generation, kind }` for
  each job that becomes claimable, on the quorum queue of the lane of the job kind (see Lanes). A
  lost wake message costs one poll interval. An enqueue in the caller's transaction sends no wake.
- `bullmq` keeps the jobs in Postgres rows, as `rabbitmq` does. It sends a wake message
  `{ id, generation, kind }` for each job that becomes claimable, on the BullMQ queue `wake-<lane>` of
  the lane of the job kind, on Redis. An idle worker takes the message, claims the row and
  commits, then removes the message. A lost wake message costs one poll interval, and a send that
  fails never fails the enqueue. An enqueue in the caller's transaction sends no wake. Retries,
  dead jobs, dedupe, delay and priority are those of the job table. The section
  "Python `bullmq` driver" below has the message layout, the failure rules and the config.
- The throughput of `rabbitmq` and `bullmq` is that of `postgres`: each job is a row, and each
  claim is a row update. The broker removes the poll delay of an idle worker. It takes no load off
  the database.
- `sqs` sends a new message for each retry, with the next `attempts` and `lastError`. A lease is the
  visibility timeout. Use one SQS queue per set of job kinds.

A capability that a dispatch needs and the driver lacks fails at once with `queue.capability`: a
future `runAt` needs `delay`, a priority other than 0 needs `priority`, a `dedupeKey` needs
`dedupe` or `exactlyOnceWindow`. A delay above `maxDelayMs` fails with `queue.delay.max`.

## Jobs and the worker

- A job kind is dotted snake case with two parts or more, for example `mail.send`.
- `dispatch` validates the payload with the job schema (`queue.payload.invalid`).
- `dispatchMany(def, items, { tx })` checks every payload, then adds the jobs through the driver
  `enqueueMany` (one multi-row insert per 1,000 jobs in `postgres`, `rabbitmq` and `bullmq`), or with one
  `dispatch` per job on a driver without it. It gives the ids in the order of `items`.
- A handler error is retried at `now + min(maxMs, baseMs * 2^(attempts - 1)) * random(0.5, 1.0)`.
  After `maxAttempts`, the job is `dead` with `last_error` (the error class and message).
- A payload that fails its schema and a `PermanentJobError` go to `dead` at once.
- The worker renews the lease each `heartbeatMs`. When the job is cancelled or another worker takes
  it, `ctx.signal` aborts.
- `ctx.container` is a scope per run. For a tenant job it holds `TENANT_SCOPE`.
- An enqueue stores the ambient tenant of `db` (`currentTenant()`) in `tenant_id`, on every driver
  and through the outbox. The option `tenantId` names another tenant, and `tenantId: null` makes a
  job with no tenant. The worker runs the handler as the tenant of the row, so its queries and the
  jobs that it adds stay in that tenant. A job with no tenant runs with no ambient tenant.
- A `dedupeKey` belongs to the tenant of its job: at most one live job per kind, tenant and key. Each
  driver stores `jobDedupeKey(tenantId, key)`, which is `tenant:<tenant id>:<key>`. A job with no
  tenant stores the key as it is. The console and a SQL query show the stored key. A driver of
  a project calls `jobDedupeKey` in its `enqueue`, and the contract suite checks it.
- The maintenance timer sweeps leases that ended and ticks the scheduler.
- `handle` may return a JSON value of `resultMaxBytes` (default 64 KB) at most. The worker saves it in `result` when the job
  succeeds. A larger value sends the job to `dead` with `queue.job.result`.
- A handler throws `ctx.waitFor(event, timeoutMs?)` or `new WaitFor(event)` to give up its lease.
  The job goes to `waiting` and the attempt does not count. `driver.resume(event)`, or
  `resumeEvent(tx, event)` in the caller's transaction, queues it again, and the handler runs from
  its start. A resume that comes before the suspend is kept in the inbound table, as in Python.
- `dispatch(def, payload, { notify })` and the driver `enqueue({ notify })` store a wait event on
  the job. The move to `succeeded`, `dead` or `cancelled` resumes it in the transaction of the
  move, the lease sweep and the operator cancel included. The capability is `notify`: `postgres`,
  `rabbitmq`, `bullmq` and `fake` have it, and `sqs` refuses it with `queue.capability`. A bad
  event fails with `queue.event.invalid`. Python takes `notify=` on `enqueue`, `enqueue_sync` and
  `QueueManager.dispatch`.
- An enqueue stores the current trace of the kernel in the `trace` column
  (`{ traceparent, request_id }`), or `enqueue({ trace })` when given. The worker runs the job
  inside a child span of it, so the log lines of the job carry the `traceId` and the `requestId`
  of the request that queued it. A job without a trace starts a new trace. Every driver carries
  it. Python `build_enqueue(trace=...)` and the Python workers do the same.

### Process role and readiness

In an app, `QUEUE.worker()` reads the kernel process role and the readiness gate:

- The worker claims no job and runs no maintenance pass while the app is not `running` (the
  `starting` state, a readiness hold, the lame-duck window).
- On a process with `kernel.role` `web`, `start()` logs `queue.worker.off_role` and starts nothing.
- On a process that does not run `jobs` (role `web`, or `kernel.remoteDb` true), the worker has no
  scheduler and sends no queue gauges, so it takes no leader lock of a scheduled job.

A worker built on a bare container, without an app, has no gate.

## Effects that never repeat

A handler wraps each external call in `ctx.effect(name, key, call, options)` (spec 2.3). The pair
(`name`, `key`) has one row in `queue_effects`, with the states of `contracts/jobs/effects.json`.
The call gets the key, so a provider that takes an idempotency key gets it.

| Row at the start | What `ctx.effect` does |
|---|---|
| `confirmed` | Returns the saved result. No call. |
| `submitted` or `uncertain`, policy `reconcile` or `manual` | No call. The job waits on `effect.settled:<effect id>`. |
| `submitted` or `uncertain`, policy `idempotent` | Calls again with the same key. |
| None, `reserved` or `failed` | Moves the row to `submitted` in one statement that checks the job lease, then calls. |

| Option | Default | Meaning |
|---|---|---|
| `policy` | `reconcile` | `reconcile`, `idempotent` or `manual`. |
| `classify` | `defaultClassify` | HTTP 400 to 499 except 408 is `refused`. Every other error is `unclear`. |
| `payload` | `{}` | A summary that the reconcile check reads. Never a secret value. |
| `quota` | none | Quota holds through the hook of `QUEUE.useQuota(quotaHolder(app))` of `ratelimit`. |

- The return value of the call must be JSON and at most 64 KB. A run reads it back as JSON.
- A refused call moves the row to `failed` and throws the error, so the retry calls again.
- An unclear call moves the row to `uncertain`. Policy `idempotent` throws the error, and the job
  retries with backoff. The other policies make the job wait for the effect.
- A call again with the same key (policy `idempotent`) keeps the quota hold of the row. It
  reserves no second hold.
- Fencing: a worker whose lease ended gets `queue.lease.lost` and makes no call.
- A late result of a worker that lost its lease confirms the row. It never fails a row that the
  reconciler settled.
- The quota hold uses the effect id as its owner. It is reserved before `submitted`, committed at
  `confirmed`, released at `failed`, and kept through `uncertain`. A refused reserve makes the job
  wait on `effect.quota:<name>:<key>` until the next window.
- `reserveEffect(tx, { name, key })` writes the intent (`reserved`) in the producer's transaction.
- An outbox listener gets the same `ctx.effect` as its second argument (spec 2.3.7):
  `outbox.on(event, async (e, ctx) => ctx.effect(name, call, options))`. The key is
  `<event id>:<listener name>` (`outboxEffectKey`), `job_id` stays null, and the move to
  `submitted` checks the lease of the claimed outbox row. An effect that waits for reconcile throws
  `WaitFor`, so the relay delivers the row again with backoff.

`QUEUE.reconciler(name, check)` registers the check of an effect name. The check returns
`{ status: 'done', result }`, `{ status: 'not_done' }` or `{ status: 'unknown' }`. The provider
runs the pass every `effects.reconcileSeconds` as interval task `queue.effects.reconcile`.

- A pass takes only the due effects whose name has a check in its process. It claims each one
  for 5 minutes (`CHECK_LEASE_MS`), so a second pass skips it during the check. A Node app and a
  Python app with other checks each settle their own effects.
- The leader lock is `reconcileLock(names)`: one lock per set of check names. The replicas of one
  app share it, and an app with other checks runs its own pass.
- `done` confirms the effect and `not_done` fails it, and both resume the job. `unknown` or an
  error checks again after the job backoff.
- After `effects.maxChecks` checks, the effect escalates. An effect whose check no pass took for
  `effects.orphanSeconds` escalates too, because no app has a check for its name.
- An escalation logs `queue.effect.escalated`, calls each `QUEUE.onEscalated` handler, and emits
  `effectEscalated` on the kernel event bus with the payload `{ id, name, key, job_id, checks,
  reason }` of the Python queue. With `outbox.transport`, the outbox carries it to the
  `app.events.on` handlers.
- `driver.effects.escalated(limit)` lists the effects that wait for an operator: the escalated
  ones and those of policy `manual`. An `idempotent` effect is not in the list, because its job
  retries by itself. `QUEUE.decideEffect(id, { status: 'done', result } | { status: 'not_done' })`
  settles one, and the caller writes the audit row.

## Lease loss

A sweep ends an expired lease (spec 2.3.5). The attempt comes back and `lease_losses` grows by 1.
The worker sweeps only the kinds that its process registers, by their policy: another app or
runtime sweeps its own kinds. `driver.sweep()` with no policies sweeps every kind by the default.
Each `submitted` effect of the job becomes `uncertain`. With a `reconcile` or `manual` effect, the
job waits on `effect.settled:<effect id>`. An `idempotent` effect does not hold the job, because
the job calls again with the same key. Otherwise the policy of the kind decides: `onLeaseLoss: 'retry'`
(default) queues the job, `'hold'` makes it wait on `job.held:<job id>` until
`driver.resume('job.held:<id>')`, and `'fail'` sends it to `dead`. At `maxLeaseLosses` (default 3)
the job goes to `dead` with `last_error = 'lease lost <n> times'`. The `sqs` driver keeps its own
lease rules and spends an attempt.

`QUEUE.worker({ onLeaseLost })` gets each job whose lease the sweep of that worker ended, after the
change commits: `{ id, kind, payload, tenantId, state, leaseLosses, owner }`. `state` is the new
state, and `owner` is the worker that held the lease. Use it to quarantine a resource that the
lost worker may still use. A hook error logs `queue.worker.lease_lost_failed` and changes no job.
`driver.sweep(policies, onLeaseLost)` of `postgres`, `rabbitmq`, `bullmq` and `fake` takes the same
hook.
The Python `on_lease_lost` of `worker()` and `sync_worker()` gets the same fields as `LostLease`.

## Lanes

```ts
queue: {
  driver: 'rabbitmq',
  lanes: { task: ['tenant.*'], operator: ['op.*'], maintenance: ['queue.*', 'prune.*'] },
  defaultLane: 'default',
  worker: { lanes: ['task'] },
}
```

Each kind goes to the lane of its longest matching pattern, else to `defaultLane`. The worker
claims only the kinds of its lanes. `QUEUE.worker({ process: '<app>.<process>' })` takes the
first of these that names lanes (`QUEUE.workerLanes`):

1. `opts.lanes`.
2. A `--lanes a,b` flag in `opts.argv`, default `process.argv`.
3. `apps.<app>.processes.<process>.lanes` of section `apps`. A `process` that names no process
   throws `queue.lane.process`.
4. Config `queue.worker.lanes`.

With no lanes, it takes every lane. `laneClashes(config.queue.lanes)` lists each pair of patterns
in two lanes that have equal length and can match one kind, for `lw check`. Boot fails with
`queue.lane.ambiguous` when a registered kind matches such a pair.

With the `rabbitmq` driver, each lane has the quorum queue `<project>.<lane>` with
`x-delivery-limit` and the dead-letter exchange `<project>.dead`. An idle worker takes one wake
message of its lanes, claims the row and commits, then acknowledges the message. A failed claim
gives the message back unacknowledged. A wake whose generation is lower than the row's is dropped.
A wake of a kind that the worker does not run goes back to the end of its lane as a new
message while its job waits, so the delivery limit does not count it. The worker reads on at once,
and sleeps `pollSliceMs` when a wake that it sent back comes around again. A wake with no kind, which an older release sends, is dropped instead.
A message that fails to decode, or passes the delivery limit, goes to the dead-letter queue.

With the `bullmq` driver, each lane has the BullMQ queue `wake-<lane>` under the key prefix
`prefix`. An idle worker takes one wake message of its lanes, claims the row and commits, then
removes the message. A failed claim returns the message to its queue. A wake whose generation is
lower than the row's claims nothing and is removed. A wake of a kind that the worker does not run
goes back to the end of its lane, as with `rabbitmq`. A message whose data is not
`{ id, generation }` logs `queue.bullmq.poison` and is removed. A lane name with a colon fails at
construction with `queue.bullmq.lane`, because BullMQ refuses a colon in a queue name.

`pollOnly` of the `rabbitmq` driver and of the `bullmq` driver lists kind patterns whose jobs get
no wake message at enqueue, at a retry or at a resume, for example `['gpu.*']` for the calls that
a GPU worker claims by poll. A worker still claims such a job by poll. TS (`rabbitMqQueueConfig`,
`bullMqQueueConfig`) and Python (`RabbitMqConfig`, `BullMqConfig`) read the key. A pattern with a
payload rule raises `queue.lane.pattern`.

### Payload rules (Python)

A Python lane pattern may end with one payload rule: `tenant.*[binding=api]` matches a job of a
matching kind whose payload field `binding` reads `api`. The field reads as Postgres
`payload->>'binding'` reads it: text as it is, JSON for a number or a boolean. The longest pattern
wins, so `tenant.*[binding=api]` beats `tenant.*`.

```py
queue = {"lanes": {"task": ["tenant.*"], "task-api": ["tenant.*[binding=api]"]}}
```

- A worker of lane `task-api` claims only the `tenant.*` jobs with `binding` `api`, and a worker
  of lane `task` claims the others. The claim reads the rule in SQL (`Lanes.routes`).
- Two payload rules of equal length in two lanes that one payload can match fail the boot check
  with `queue.lane.ambiguous`. A pattern with a broken rule fails with `queue.lane.pattern`.
- The `rabbitmq` or `bullmq` wake of an enqueue and a resume goes to the queue of the payload
  lane. A wake with no payload goes to the lane of the kind, and the claim poll finds the job.
- TS sends the wake of an enqueue and a resume to the queue of the payload lane too. The TS
  claim reads no lane route: a TS worker claims a job of its kinds in any lane.

## Operator controls

| Control | Driver method (`postgres`, `rabbitmq`, `bullmq`, `fake`) | Behavior |
|---|---|---|
| Cancel | `cancel(id)` | A queued, failed, waiting or paused job is `cancelled`. A running job gets `cancel_requested_at`: the next heartbeat sets `ctx.cancelRequested`, aborts `ctx.signal`, and the job ends `cancelled`. |
| Pause a job | `pause(id)`, `unpause(id)` | A queued, failed or waiting job goes to `paused`. Resume returns it to `paused_from`. A resume event of a paused waiting job makes resume queue it. |
| Pause a kind | `pauseKind(pattern, actorId, reason)`, `unpauseKind(pattern)`, `kindPauses()` | The claim skips a kind that matches a pattern of `queue_pauses`, for example `tenant.*`. |
| Replay | `replay(id)` | A dead job goes to `queued` with `attempts = 0` and `lease_losses = 0`. |
| Effect decision | `QUEUE.decideEffect(id, decision)` | Settles an `uncertain` effect and resumes its job. |

The console page and its audit rows belong to the `console` module.

Python has the same controls with the TS statements (`services/controls.py`): the driver methods
`cancel(id)` (returns `cancelled` or `requested`), `pause(id)`, `unpause(id)`,
`pause_kind(pattern, actor_id, reason)`, `unpause_kind(pattern)`, `kind_pauses()` (a list of
`KindPause`) and `replay(id)` on `postgres`, `rabbitmq`, `bullmq` and `fake`, and
`await manager.decide_effect(id, Done(result) | NotDone(), quota=)`. A control on a job in
another state raises `queue.job.state`, and a bad pattern raises `queue.pause.pattern`. The
caller writes the audit row.

## Schedules and the leader lock

`schedule(name, cron, def)` registers a job on a cron in UTC (5 fields, or 6 with seconds first).
The worker that holds the scheduler lock of its app dispatches each due slot once, with the dedupe
key `schedule:<name>:<slot>`. A new schedule first runs at its next slot.

`schedule(name, cron, def, { tenants: 'each' })` starts one job per active tenant at each slot, and
each job runs in its tenant. The dedupe key of the slot belongs to the tenant, so each tenant gets
its own job. The default
`'none'` starts one job with no tenant. The active tenants come from the token `ACTIVE_TENANTS`,
which the `tenancy` module binds. Without it, an app with `db.defaultTenant: true` has its default
tenant only. In any other app the slot stays due and the tick fails with `queue.schedule.tenants`,
after the other schedules ran.

The lock is `queue.scheduler.<app>`, where the app comes from `worker({ process })` or config
`queue.kinds.app`. A worker without an app takes `queue.scheduler`. Config `queue.scheduler.lock`
names another lock. `schedulerLockName(app)` gives the default name. So two apps on one database
each have a leader, and each leader runs the schedules of its own app.

Two leaders can register one name, such as `queue.outbox_relay`. They share its row in
`queue_schedules`. A leader claims a due slot in the row (it moves `next_run_at` only while the row
still names the slot). So one slot runs once. On a driver with the `transactional` capability
(`postgres`, `rabbitmq`, `bullmq`), the manager claims the slot and enqueues its job in one
transaction, so a failed dispatch leaves the slot due and no job. The enqueue in the transaction
sends no wake message, and the claim poll finds the job. On another driver, such as `sqs` or
`fake`, the manager dispatches first with the dedupe key `schedule:<name>:<ISO time>`, then claims.
A failed dispatch leaves the slot due, and a second dispatch of one slot adds no job where the
driver has `dedupe` or `exactlyOnceWindow`. `new Scheduler(db, dispatch, log, clock, lock, mode, activeTenants)`
takes the mode `'transaction'` or `'dispatch-first'` (the default) when you build it alone, and
`activeTenants` gives the `ActiveTenants` function. A leader that rewrites the row of another cron or kind logs `queue.schedule.changed`. A
repeated log means that two apps register one name with two definitions: give them two names.

`leader(name, db)` takes `pg_try_advisory_lock(LEADER_LOCK, hashtext(name))` on one connection that `db.reserve()` holds
and keeps that connection until `release()`. A crashed leader frees the lock with its connection.
Pass the root `Db`, not a transaction.

The held connection has an error listener: when it fails, `held` turns false at once. Each
`acquire()` while held reads `pg_locks` for the lock of its own session. When the check fails or
the lock is gone, `acquire()` drops that connection and tries to take the lock again on a new one.
So a connection that the server ended never keeps `held` true while another process leads.

## Key locks

`withKeyLock(db, key, waitMs, fn)` runs `fn` while it holds `key` alone, in this process and across
processes. Callers in one process queue in arrival order and hold no connection. With `pg`, the
first caller then waits on the server in `pg_advisory_lock(KEY_LOCK, hashtext(key))` with
`lock_timeout` set to the time left. `statement_timeout` is off for that one statement, so `waitMs`
can be longer than `db.session.statementTimeoutMs`. No loop runs on the connection. Every caller runs `fn`, one at
a time. A caller that waits longer than `waitMs` gets
`LaunchwrightError('queue.lock.timeout')`, and `fn` does not run. With PGlite, the queue of the
process is the whole lock.

```ts
await withKeyLock(db, `wallet:${userId}`, 5_000, () => wallet.debit(userId, amount));
```

## Interval runner

`INTERVALS` is an `IntervalRunner` for short periodic work that is not a job.

```ts
app.get(INTERVALS).every('stats.rollup', 60_000, async ({ signal }) => rollup(signal));
app.get(INTERVALS).every('cache.warm', 300_000, warm, { atStart: true, leader: false });
app.get(INTERVALS).every('domains.check', () => settings.checkMinutes() * 60_000, checkDomains);
```

- `every(name, everyMs, work)` takes a number of milliseconds or a function. The runner reads a
  function before each wait, so a config change takes effect at the next run. A first value that
  is not a positive integer throws `queue.interval.every`. A later value that is not one, or a read
  that throws, logs `queue.interval.every`, and the last good value stays.
- A tick of a task whose last run is still open is skipped (`busy`), so a run never overlaps itself.
- With `leader` (the default), each run takes leader lock `<name>`, or `lock` when given, and
  gives it back after the run. A process without the lock skips the tick (`not_leader`). A run that
  gets the lock after the runner stopped gives it back and does no work (`not_leader`).
- No task runs before the app is `running`. `atStart` runs the task once as soon as it is.
- On a process that does not run `jobs`, `every()` adds nothing.
- A failed run logs `queue.interval.failed`. The next tick runs as usual.
- The provider starts the runner at boot and stops it at shutdown. `run(name)` runs one tick now.

## Metrics

When the `observe` module is installed and the app binds its `METRICS`, the provider gives each
worker the queue gauges of the monitoring catalogue. The `monitoring` rules `QueueBacklog`,
`QueueStalled` and `QueueDeadLetters` read them.

| Gauge | Tag | Value |
|---|---|---|
| `queue.depth` | `queue` = the job kind | Ready jobs: `queued` or `failed` with `run_at` at or before now. |
| `queue.oldest.age.seconds` | `queue` | Seconds since the `run_at` of the oldest ready job. 0 without one. |
| `queue.dead` | `queue` | Jobs in `dead`. |

- The worker maintenance timer calls `QueueMetrics.tick()`. Every `metrics.intervalMs`, the worker
  that holds leader lock `queue.metrics` reads `stats()` of the driver and sets one sample per gauge
  and kind. A registered kind with no job gets 0, so a backlog that clears goes back to 0.
- `stats()` is an optional driver method. `postgres`, `rabbitmq`, `bullmq` and `fake` have it (one
  grouped `SELECT` on the job table). `sqs` does not, so a worker on it sends no gauges.
- `observe` is an optional peer. Without it, or with `metrics.enabled` false, nothing is sent.
- Python: `QueueMetrics(driver, kinds, sink).send()` sets the same samples from `stats()` of the
  `postgres`, `rabbitmq`, `bullmq` or `fake` driver. `sink` is a `GaugeSink`, for example the
  `MetricsDriver` of `launchwright.observe`. `schedule_metrics(interval_runner, metrics,
  settings)` runs it every `metrics.intervalMs` as task `queue.metrics` under the leader lock of
  that name when `metrics.enabled`, so a TS and a Python process send the gauges once. A driver
  without `stats()` raises `queue.metrics.driver`.

## Outbox

- `outbox.write(tx, { name, payload, tenantId })` writes an event row in the transaction of the
  state change. The name is `<module>.<event>` in snake case.
- The provider sets the kernel event bus transport to the outbox. Inside
  `outbox.within(tx, fn)`, `app.events.emit()` writes its row in `tx`. Outside it, the row commits
  on its own.
- The tenant of a row is the `tenantId` argument of `outbox.write()` or of
  `outbox.within(tx, fn, { tenantId })`, else the ambient tenant. `tenantId: null` makes a system
  event. A `tenantId` field of the payload never sets the tenant. The relay runs each listener as
  the tenant of the row.
- The `queue.` event names are reserved. `app.events.emit()`, `outbox.write()` and
  `Outbox.publish()` refuse them with `queue.event.reserved`. `queue.effect.escalated` is the one
  name that the event bus transport writes, because the reconcile pass emits it.
- `outbox.on(event, handler)` adds a listener that runs after the commit. The relay job
  (`queue.outbox_relay`) delivers rows under leader lock `queue.outbox`. A listener gets each event
  at least once, so it drops a second delivery by the envelope `id`.
- The relay claims a batch in one statement (`FOR UPDATE SKIP LOCKED`, then `lease_until` = now +
  `outbox.leaseMs`) and commits. It runs the listeners outside any relay transaction, so a listener
  can write through `DB`, also on PGlite. Then one short statement per row sets `delivered_at` or
  records the failure. A relay that stops before that statement leaves the row leased, and the row
  is delivered again after `lease_until`.
- A listener error is retried with backoff. When every failed listener of a row throws
  `PermanentJobError`, the row gets `dead_at` at once.
- Each listener that runs gets a row in `queue_outbox_deliveries` (`event_id`, `listener`,
  `attempts`, `last_error`, `delivered_at`). A retry of the event runs only the listeners without
  `delivered_at`, so one failed listener does not run the others again. The listener name is
  `outbox.on(event, handler, { name })`, default `<event>#<n>` in the order of `on()` calls. Give a
  name when that order can change between releases. A second listener with one name on one event
  throws `queue.outbox.listener`.
- `outbox.write(tx, { ..., orderingKey })`: rows with one ordering key reach the listeners one at a
  time, in `occurred_at` order. The relay takes such a row only when no earlier row of the key is
  waiting (not delivered and not dead). A dead row does not hold the rows after it.

## Job kind contracts

A job kind that crosses languages has one contract file in the project,
`contracts/jobs/kinds/<kind>.json`. The file name is the kind. The file has three fields:

| Field | Meaning |
|---|---|
| `kind` | The job kind, in dotted snake case. |
| `owner` | An app of `contracts/apps.json`. The worker of this app handles the kind. |
| `payload` | The JSON Schema of the payload (draft 2020-12). |

```json
{
  "kind": "media.transcribe",
  "owner": "ai",
  "payload": {
    "type": "object",
    "required": ["videoId"],
    "properties": { "videoId": { "type": "string" } },
    "additionalProperties": false
  }
}
```

The other language dispatches the kind with a reference that has no handler:

```ts
import { QUEUE, remoteJob } from '@launchwrighthq/queue';

const transcribe = remoteJob<{ videoId: string }>('media.transcribe');
await app.get(QUEUE).dispatch(transcribe, { videoId }, { tenantId });
```

```python
from launchwright.queue import remote_job

await queue.dispatch(remote_job("media.transcribe"), {"videoId": video_id})
```

| Step | Behavior | Error code |
|---|---|---|
| Dispatch | The kind needs a contract file. | `queue.kind.unknown` |
| Dispatch | `contracts/apps.json` must hold the owner app. TS reads section `apps` when the file is absent. | `queue.kind.owner.missing` |
| Dispatch | The payload must pass the schema of the contract. | `queue.payload.invalid` |
| TS dispatch | When the owner app has `runtime: "python"`, the default driver must keep its jobs where a Python worker reads them: `postgres`, `rabbitmq` or `bullmq`. The `fake` driver keeps them in the memory of one process, so it fails. | `queue.kind.driver` |
| Worker of the owner app | The worker must have a handler for each kind that the app owns. | `queue.kind.unhandled` (`BootError`) |
| Worker of another app | The worker must have no handler for a kind that another app owns. | `queue.kind.owner` (`BootError`) |

The worker check needs the app of the process. TS takes the app of `worker({ process: '<app>.<process>' })`,
else config `queue.kinds.app`. Python takes `worker(jobs, app=...)` and `sync_worker(jobs, app=...)`,
else settings `kinds.app`. With no app, the worker checks no kind. The handlers of the check are
every job of the manager in TS, and the `jobs` argument in Python.

The driver check runs on `dispatch`, `dispatchMany` and the outbox relay of a remote kind, before
the job reaches the driver. The TS app list reads the `runtime` of each app of
`contracts/apps.json`, else of config section `apps`. An owner with no `runtime` gets no driver
check. A Python dispatch needs no check, because Python has no `sqs` driver. The error context
holds `kind`, `owner`, `runtime`, `driver` and `drivers`:

```
queue.kind.driver: job kind media.transcribe belongs to app ai (python), and queue driver sqs
has no Python worker. Use postgres, rabbitmq or bullmq.
```

In the outbox relay, the row gets `dead_at`, and its `PermanentJobError` (`queue.job.permanent`)
has the `queue.kind.driver` error as its cause.

A transactional dispatch of a remote kind on a driver without `transactional` writes a
`queue.dispatch` event. The relay checks the kind contract before it enqueues the job.

A project with no `contracts/jobs/kinds/` folder keeps the old behavior: a `remoteJob` dispatch
enqueues the payload with no check, and the worker checks no kind. A job that stays in one
language needs no contract file. The manager reads the contract files once.

A framework module that owns a kind ships the file in `modules/<m>/contracts/jobs/kinds/`. The
CLI copies it into the project with `syncKindContracts` (`cli/src/services/kind-contracts.mts`).

### Result of a remote job

The owner handler reports its result as an outbox event. It writes the event in the transaction
of its own change, and the relay delivers the event after the commit. A handler in the other
language subscribes to the event name.

```python
from launchwright.queue import OutboxEvent, write_outbox

await write_outbox(session, OutboxEvent("transcripts.ready", {"videoId": p.videoId}))
```

```ts
app.events.on(transcriptReady, async ({ videoId }) => markTranscribed(db, videoId));
```

### `app.events.on` with the queue

With `outbox.transport` true (the default), `register()` of the queue provider changes
`app.events.on(event, handler)`: the handler goes to the outbox, not to the in-process list. So:

- `emit()` writes the row and runs no handler. Inside `outbox.within(tx, fn)` the row is in `tx`,
  so a rollback drops the event and no handler runs.
- The relay runs the handler after the commit, at least once, with a new container scope per
  delivery. The payload is the JSON of the row, so a `Date` arrives as a string. For the event of a
  tenant, the scope holds `TENANT_SCOPE`.
- A handler error does not fail `emit()`. The relay retries it with backoff (see above).
- The relay process runs the handlers, so it must boot the providers that add them.
- Add handlers in `boot()`. A handler that a provider adds in `register()` before the queue
  provider registers stays in process and runs at `emit()`.

With `outbox.transport` false, `app.events.on` keeps the kernel behaviour: the handler runs at
`emit()`, before the commit.
- `dispatch(def, payload, { tx })` on a driver without `transactional` writes a `queue.dispatch`
  event in `tx`. Only this path writes `queue.dispatch`. The relay enqueues the job after the
  commit. Before it enqueues, it checks the row: the kind must be a registered job (`jobOf(kind)`),
  and the payload must pass the job schema. A row that fails a check gets `dead_at` and a
  `last_error` that names the cause, and no job is enqueued. So the relay process must import
  every job that it can enqueue.

## Tables

`@launchwrighthq/queue/schema` exports seven tables: `queue_jobs`, `queue_effects`,
`queue_pauses`, `queue_outbox`, `queue_outbox_deliveries`, `queue_inbound` and `queue_schedules`
(table keys `queue.jobs`, `queue.effects`, `queue.pauses`, `queue.outbox`,
`queue.outbox_deliveries`, `queue.inbound`, `queue.schedules`). v0.2 adds
`queue_outbox.ordering_key` with the partial index `<table>_ordering`, and the deliveries table
with a foreign key to the outbox (`ON DELETE CASCADE`). A project runs `lw db schema` and
`lw db diff` to get the migration.
`lw db schema` picks them up. `queue_jobs` declares the partial claim, lease and dedupe indexes of
`contracts/jobs/table.json` (`<table>_claim`, `<table>_lease`, `<table>_dedupe`), so `lw db diff`
writes them into a migration. Without them the queue works, and the dedupe rule still holds
through an advisory lock.

The schema for effects that never repeat and for operator controls (spec 2.3, 2.6.4) adds these
columns and tables. Existing job rows get 0 or null, and no column or table goes away.

| Change | Columns | Purpose |
|---|---|---|
| `queue_jobs` gains five columns | `lease_losses` (0), `cancel_requested_at`, `paused_from`, `result`, `generation` (0) | The lease loss count, a cancel request for a running job, the state before a pause, the return value of the handler, and the wake generation. |
| New table `queue_effects` (key `queue.effects`) | `id`, `job_id`, `name`, `key`, `state`, `policy`, `payload`, `result`, `last_error`, `calls`, `checks`, `next_check_at`, `holder`, `created_at`, `submitted_at`, `settled_at` | The effect ledger. The unique index `<table>_key` holds one row per `name` and `key`. `<table>_reconcile` finds `uncertain` effects by `next_check_at`, and `<table>_job` finds the effects of a job. |
| New table `queue_pauses` (key `queue.pauses`) | `pattern` (primary key), `actor_id`, `reason`, `created_at` | Paused job kinds. The claim skips a kind that matches a pattern. |

`contracts/jobs/effects.json` holds the effect states and transitions. `contracts/jobs/states.json`
holds the job state `paused` and the lease loss transitions. The dedupe index now also covers
`paused`, so a paused job keeps its dedupe key.

v0.4 adds two nullable columns to `queue_jobs` and changes no row:

| Column | Type | Purpose |
|---|---|---|
| `state_data` | `jsonb` | Handler state that a Python run saves with `ctx.save_state` for the next run of the job. |
| `affinity` | `text` | Only a Python worker with this affinity claims the job. The TS claim skips a job with an affinity. |

Breaking change: the Python claim reads both columns and the TS claim reads `affinity`, so a
database without them fails at the first claim. Migration step: run `lw db schema`, then `lw db diff queue_jobs_state_affinity`,
then `lw db migrate`. The migration holds two `ALTER TABLE ... ADD COLUMN` statements with no
default, so it rewrites no row.

v0.17 adds the nullable `jsonb` column `trace` to `queue_jobs` and to `queue_outbox`: the
`traceparent` and the request id of the producer. The relay runs each listener inside a child
span of the event trace, and the envelope carries `trace`. Breaking change: the Python claim
and the Python relay read the column, so a database without it fails at the first claim. Run
`lw db schema`, `lw db diff queue_trace` and `lw db migrate`. The migration rewrites no row.

Migration path: `queueIndexSql()` is gone. A project that applied its statements by hand already
has the three indexes. Its next `lw db diff` writes `CREATE INDEX` for them, which fails on an
existing index. Delete those three statements from that migration file, or change each one to
`CREATE INDEX IF NOT EXISTS`, before `lw db migrate`. The snapshot then knows the indexes, and
later diffs leave them alone.

## Python

```py
from pydantic import BaseModel
from launchwright.queue import JobContext, QueueManager, job

class Render(BaseModel):
    video_id: str

@job("media.render", payload=Render, max_attempts=3)
async def render(p: Render, ctx: JobContext) -> None:
    ...

manager = QueueManager({"default": "postgres", "drivers": {"postgres": {"url": url}}})
worker = manager.worker([render])
await worker.run(stop_event)
```

`QueueProvider` reads section `queue`. When `queue.drivers.postgres.url` is absent, it takes
`db.url`, and the table names of `db.tables.queue.jobs`, `db.tables.queue.inbound`,
`db.tables.queue.effects` and `db.tables.queue.pauses` (driver keys `table`, `inboundTable`,
`effectsTable` and `pausesTable`). A missing URL fails boot with key `queue.drivers.postgres.url`.
A SQLAlchemy URL such as `postgresql+psycopg://` works: each psycopg connection of the queue reads
it through `libpq_url` of `launchwright.kernel`.

The Python claim skips a kind that a pattern of `queue_pauses` matches, as TS does. An enqueue with
a `dedupe_key` returns the live job of the key in the same tenant, a `paused` one included. The row
stores `job_dedupe_key(tenant_id, key)`, the same text as in TS, so both languages find one job.

Both Python workers run each handler in the tenant of its job, so `scoped(session, table)` of
`launchwright.db` needs no tenant argument. `manager.dispatch`, `driver.enqueue`, `enqueue`,
`enqueue_sync` and `build_enqueue` store the ambient tenant when `tenant_id` is None. A job that a
handler adds therefore belongs to the same tenant. For a system job, enqueue inside
`with as_tenant(None):`. Its handler has no ambient tenant. The `beat` hook of `SyncWorker` runs
on another thread with no ambient tenant, so read `ctx.tenant_id` there.

The Python outbox follows the same rule. An `OutboxEvent` with `tenant_id=None` and
`Outbox.publish` store the ambient tenant, and the relay runs each listener in the tenant of the
row. In Python, None always means the ambient tenant, while `tenantId: null` in TS means none.

### Python `SyncWorker`

Product Python stays sync (spec 2.6.3). `manager.sync_worker(jobs, lanes=, quota=)` runs `def`
handlers. A handler of the other form raises `queue.job.handler`.

```py
from launchwright.queue import SyncJobContext, job

@job("report.send", payload=Send)
def send(p: Send, ctx: SyncJobContext) -> dict[str, str]:
    sent = ctx.effect("report.upload", p.report_id, lambda key: client.upload(p.file_id, key))
    return {"report_id": sent["id"]}

worker = manager.sync_worker([send], lanes=process_lanes(root, "reports.worker"))
worker.run()
```

| Rule | Behavior |
|---|---|
| Loop | The main thread claims one job, runs the handler and completes the job. The return value is the job `result` (JSON, `resultMaxBytes` at most, default 64 KB). |
| Heartbeat | A thread renews the lease every `worker.heartbeatMs` (10,000). A renewal that finds another owner, or a lease that ran out with no renewal, sets `ctx.lease_lost`. The next `ctx.effect` or `ctx.check()` then raises `queue.lease.lost`. `SyncWorker(heartbeat_ms=None)` starts no thread, and the lease then ends after `lease_ms`. A driver with `shares_connection = True` (`bind_queue`) refuses a heartbeat thread with `queue.worker.heartbeat`. |
| Cancel | A renewal that sees `cancel_requested_at` sets `ctx.cancel_requested`. `ctx.check()` then raises `queue.job.cancelled`. |
| Drain | SIGTERM and SIGHUP stop the claim. The running job gets `worker.drainSeconds` (60) to end. After that, the worker interrupts the handler, logs `queue.worker.drain_timeout`, and the sweep ends the lease. The interrupt is a Python exception, so a handler in one long C call ends only when that call returns. A handler that returns at the deadline is never interrupted. An interrupt that finds no thread logs `queue.worker.interrupt_failed`. A job claimed during the drain goes back to `queued` with its attempt given back. |
| Wait | `ctx.wait_for(event, timeout=None)` raises `WaitFor`: the job leaves `running` for `waiting`, and the attempt does not count. |

`SyncWorker` hooks (`sync_worker(..., before_claim=, on_idle=, beat=)`):

| Hook | When it runs |
|---|---|
| `before_claim()` | Before each claim. False skips the claim, and the worker idles one poll interval, for example while a live config says stop. |
| `on_idle()` | After each pass that claimed no job, after the sweep. |
| `beat(ctx)` | On the heartbeat thread after each lease renewal, with the context of the running job, for example to renew a lease of the product. |

A hook error logs `queue.worker.hook_failed hook=<name>` and stops nothing. A failed
`before_claim` skips the claim.

`process_lanes(root, "<app>.<process>")` reads the lanes of a process from
`contracts/apps.json`. It returns None when the process lists no lanes, and the worker then takes
every lane.

### Effects that never repeat in Python

`ctx.effect(name, key, call, policy=, classify=, payload=, quota=)` follows
`contracts/jobs/effects.json` on both workers, with the TS table `queue_effects` (spec 2.3). The
async `JobContext.effect` also takes an `async def` call.

| Row at the start | What `ctx.effect` does |
|---|---|
| `confirmed` | Returns the saved result. No call. |
| `submitted` or `uncertain`, policy `reconcile` or `manual` | No call. The job waits on `effect.settled:<effect id>`. |
| `submitted` or `uncertain`, policy `idempotent` | Calls again with the same key. |
| None, `reserved` or `failed` | Moves the row to `submitted` in one statement that checks the job lease, then calls. A worker without the lease gets `queue.lease.lost` and makes no call. |

A refused call (`classify`, default HTTP 400 to 499 except 408) moves the row to `failed`, and the
retry calls again. Any other error moves it to `uncertain`. A late result of a worker that lost
its lease confirms the row, and never fails a row that the reconciler settled.

`@reconciler("report.upload")` registers a check that returns `Done(result)`, `NotDone()` or
`Unknown()`. `manager.reconciler(checks, quota=, events=)` builds the pass, and
`reconciler.schedule(interval_runner)` runs it every `effects.reconcileSeconds` (30) as task
`queue.effects.reconcile` under the leader lock `reconcile_lock(names)` of its check names, as TS
does. A pass claims only the due effects whose name it has a check for, so a TS pass and a Python
pass share one table. After `effects.maxChecks` (10) checks the effect escalates. An effect whose
check no pass took for `effects.orphanSeconds` (600) escalates too. An escalation logs and emits
`queue.effect.escalated` on the event bus. `store.escalated(limit)` lists the effects that wait for
an operator, without the `idempotent` ones.

`store.page(state=, name=, limit=50, offset=0)` returns `EffectPage(rows, total)` for an operator
view. It filters on one state (`reserved`, `submitted`, `confirmed`, `failed` or `uncertain`) and
on the exact effect name. The rows are newest first, by `created_at` and then `id`. `total` counts
every effect that matches. `limit` is 1 to 500 and `offset` is 0 or more. A bad argument raises
`queue.effect.page`, with the argument and its value in the context. The Postgres store reads the
rows and the count on one connection, and the fake store does the same in memory. The product
route checks access, because `queue_effects` has no tenant column.

```py
failed = await manager.effects().page(state="failed", limit=20, offset=40)
```

A split effect spans more than one call, for example a driver segment that starts in one run and
ends after a wait:

```py
begun = ctx.effect_begin("report.upload", key, payload={"file": file_id})
if not begun.done:
    ...  # the external work, in this run or a later one
    sent = ctx.effect_settle("report.upload", key, result)  # or error=exc
```

- `effect_begin(name, key, policy=, payload=, quota=)` decides as `effect` does and moves the row
  to `submitted` with no call. It returns `EffectBegun(id, done, result)`: `done` is True for a
  confirmed effect, with its saved `result`.
- A `submitted` row of the same job continues: a later run of the handler gets the same effect
  and makes no new submit. A row of another job, or one in `uncertain`, makes the job wait as
  `effect` does.
- `effect_settle(name, key, result, error=, classify=)` records the outcome as `effect` records
  a call: a result confirms the row, a refused error fails it, and any other error moves it to
  `uncertain`. A confirmed row returns its saved result. With no `submitted` row of this job it
  raises `queue.effect.state`.

`quota=[{"policy": "exports.daily", "subject": tenant_id}]` holds a quota through the hook of the
worker (`quota=` of `sync_worker` and `worker`, for example `ratelimit.quota_holder(engine,
quotas)`). The hook gets the items as mappings and the effect id as owner. The hold commits at
`confirmed`, is released at `failed` and stays through `uncertain`. A call again of an
`idempotent` row in `submitted` or `uncertain` keeps the hold of the row. A refused reserve makes
the job wait until `retry_after_ms`.

A sweep ends an expired lease (spec 2.3.5) of the kinds that the worker registers. A kind of
another app or runtime keeps its own policy. The attempt comes back and `lease_losses` grows by 1.
A `submitted` effect becomes `uncertain`, and the job waits for it. A `submitted` effect of policy
`idempotent` has no reconcile, so its job follows the lease loss policy. `@job(...,
on_lease_loss="hold" | "fail", max_lease_losses=3)` sets the policy of a kind, and the job goes to
`dead` with `lease lost <n> times` at the limit.

### Python job ids, handler state and affinity

| Option | Where | Behavior |
|---|---|---|
| `id` | `dispatch`, `driver.enqueue`, `build_enqueue` | A caller job id (a UUID). A second enqueue with the id of a job of the same kind returns that job and adds nothing. An id of a job of another kind raises `queue.enqueue.row`; an id that is not a UUID raises `queue.enqueue.invalid`. |
| `affinity` | `dispatch`, `driver.enqueue`, `build_enqueue` | Only a worker of `worker(affinity=)` or `sync_worker(affinity=)` that holds the value claims the job. A worker with an affinity also claims the jobs with none. 1 to 200 characters. |
| `affinity` | `Worker`, `SyncWorker`, `manager.worker`, `manager.sync_worker` | One string (one value), a collection of strings, or a function that returns one of those or None. A collection holds 1000 values at most, and each value has 1 to 200 characters. A bad value raises `queue.worker.affinity` at construction. An empty collection claims only the jobs with no affinity. |
| `ctx.state`, `ctx.save_state(data)` | job context | `save_state` writes `data` (JSON, 64 KB at most) to `state_data` under the job lease. A retry or a resume runs the handler again, and `ctx.state` then holds the saved value. A larger value raises `queue.job.state_data`; a lost lease raises `queue.lease.lost` or `queue.job.state`. |

The worker calls an affinity function before each claim, on the worker thread or loop. An error
or a bad result logs `queue.worker.hook_failed hook=affinity` and skips that claim. The function
must not do I/O, because each poll waits for it. Read the set from a cache that the product
refreshes from the database, so every replica sees the same set:

```py
worker = manager.sync_worker(jobs, affinity=lambda: region_cache.regions_of(worker_id))
```

The claim of the `postgres`, `rabbitmq` and `bullmq` drivers is `affinity IS NULL OR affinity =
ANY(<values>)`. The `fake` driver keeps the same rule. A TS worker claims only the jobs with no
affinity.

`driver.claim(..., affinity=, only_affinity=True)` leaves the jobs with no affinity, so it claims
only the jobs whose affinity it holds. `claim_one` and `wait_job` take the same option. The default is
False, and the workers do not set it.

`resume(event, priority=)` of the driver and of the writers (`build_resume`, `resume_sync`,
`resume`) sets the priority of each job that the event wakes, so a resumed job runs before new
work of priority 0.

### Python writers in the caller's transaction

Each writer has a builder with no I/O and two runners (spec 2.4.2). A runner never commits and
never rolls back.

| Builder | Sync runner | Async runner |
|---|---|---|
| `build_enqueue(kind, payload, ...)` | `enqueue_sync(session, kind, payload, wake=)` | `enqueue(session, kind, payload, wake=)` |
| `build_resume(event)` | `resume_sync(session, event, wake=)` | `resume(session, event, wake=)` |
| `build_write_outbox(event)` | `write_outbox_sync(session, event)` | `write_outbox(session, event)` |
| `build_reserve_effect(name, key, job_id=)` | `reserve_effect_sync(session, name, key, job_id=)` | `reserve_effect(session, name, key, job_id=)` |
| `build_import_effect(name, key, state=)` | `import_effect_sync(session, name, key, state=)` | `import_effect(session, name, key, state=)` |

`import_effect_sync` writes one effect that is already `uncertain`, `confirmed` or `failed`, for
example in a migration that copies another ledger. It returns `ImportedEffect(id, inserted)`.
It takes the advisory lock of `reserve_effect` for the pair. A pair that has a row keeps that row
and returns its id with `inserted=False`, so a copy can run twice.

| `state` | What it writes | Refused |
|---|---|---|
| `uncertain` | `last_error` from `error`. `next_check_at` is the import time for policy `reconcile`, so the reconciler checks it at once, and null for `manual`. | Policy `idempotent`, a `result`, a `settled_at`. |
| `confirmed` | `result` (a JSON value, default JSON null). `settled_at` is `settled_at` or the import time. | none |
| `failed` | `last_error` from `error`. `settled_at` is `settled_at` or the import time. | A missing or empty `error`, a `result`. |

- The other arguments are `policy="reconcile"`, `payload`, `job_id`, `calls=1` (0 or more),
  `created_at`, `submitted_at`, `table="queue_effects"` and `id`.
- `id` keeps the id of a source row; it must parse as a UUID. Without it, the id is a new UUIDv7.
  A pair that has a row returns the id of that row. An id that another pair holds raises
  `queue.effect.import` with the id in the context and the database error as the cause; roll back.
- `holder` stays null. `submitted_at` defaults to `created_at`, then to the import time.
  `created_at` defaults to the import time.
- Any other state, `reserved` and `submitted` included, raises `queue.effect.import`, as does a
  refused argument. A bad policy raises `queue.effect.policy`.
- Keep the default `settled_at` for a copy. `queue.retention` deletes a settled effect by
  `settled_at`, so an old original time deletes the copied rows at its next run.

```py
imported = import_effect_sync(session, "report.push", action.key, state="confirmed",
                              result={"id": action.remote_id}, created_at=action.created_at)
```

`wake` (for example `publish_wake` of a `rabbitmq` or a `bullmq` driver) runs only after the commit of a `Session` or
an `AsyncSession`, or after the commit of the transaction of an `AsyncConnection`. A rollback drops it. A sync
`Connection` has no commit hook, so the claim poll finds the job. The hook is `after_commit` of the `db` module. An async `wake` runs as a task on the running event loop. In a thread with no running
loop, it runs to its end before the commit returns. A failed `wake` logs
`queue.after_commit.failed` and raises nothing, because the rows are saved already.

`enqueue_sync` and `enqueue` take `driver=`, the configured queue driver. With it, the job goes to
the job table of that driver: a `postgres`, a `rabbitmq` or a `bullmq` driver. A driver with no
job rows, such as `fake`, raises
`queue.capability` with context `{driver, capability: 'transactional'}` before any SQL. Without
`driver=`, the writer adds a row to the table that its options name, whatever the configured
driver is.

### Python interval runner

`IntervalRunner(url=)` runs each task of `every(name, seconds, work, lock=)` under the leader lock
of its name, or of `lock` (a string, or a function read at each run), as `interval.mts` does. A tick reports `ran`, `failed`, `busy`, `not_leader` or `not_ready`.
A run that gets its lock after `serve` or `stop` ended the runner does no work.
`serve(stop)` runs the tasks in an async process, and `serve_sync(stop)` in a sync one.

- `IntervalRunner(sticky=True)` keeps each leader lock after a run, so one process stays the
  leader of a task. A lock name that changes gives the old lock back. `stop()`, and the end of
  `serve`, give every kept lock back. Until the next `serve`, a tick of a task with a leader lock
  then takes no lock and reports `not_leader`.
- `every(name, seconds, work)` takes a number or a function. The runner reads a function before
  each wait, so a config change takes effect at the next run. A value that is not positive, or a
  function that raises, logs `queue.interval.every`, and the last good value stays. `interval(name)` gives the next wait.

### Python outbox relay

`relay_job(outbox, sync=)` is the job `queue.outbox_relay` of TS `jobs/relay.job.mts`, with
`max_attempts` 1. A run takes leader lock `queue.outbox`, delivers up to 50 batches
(`MAX_BATCHES`) and stops at an empty batch, a lost lease or a cancel. A second relay at the same
time returns at once. `run_relay(outbox)` runs it once and returns the rows taken.
`schedule_relay(scheduler, settings)` adds schedule `queue.outbox_relay` on `outbox.relayCron`
when `outbox.relay` is true, the TS name and cron, so each slot runs once.

### Python `rabbitmq` driver

The driver keeps the job rows in Postgres, as TS does, and sends a wake message
`{id, generation, kind}` for each job that becomes claimable. The message goes to the quorum queue
`<project>.<lane>` of the job kind, with `deliveryLimit` (5) and the dead-letter exchange
`<project>.dead` (spec 2.6.1). `queue.lanes` maps each lane to its kind patterns, and the longest
pattern wins. A kind that matches no pattern goes to `queue.defaultLane`. Config
`queue.drivers.rabbitmq`: `url` (the AMQP URL), `project` (default `lw`), `deliveryLimit`,
`dbUrl`, `table`, `inboundTable` and `effectsTable`. The provider takes `db.url` and the table map
when they are absent.

An idle worker waits on the queues of its lanes. It claims the row and commits, then
acknowledges the message. A failed claim gives the message back. A wake whose generation is lower
than the row's is stale and dropped. A wake of a kind that the worker does not run goes back to its
lane as a new message, as in TS. A message that fails to decode goes to the dead-letter queue.
The row stays the truth, and the claim poll finds a job whose wake was lost.

An idle pika connection sends no heartbeat, so the broker closes it after its heartbeat timeout.
Before each send and each read, `PikaWake` reads the pending frames and opens a new connection
when the broker closed the old one. A close during the call opens a new connection and runs the
call once more. A send that still fails (`queue.rabbitmq.connect` or `queue.rabbitmq.publish`)
is a warning in the log: the enqueue or the resume returns as usual, because the row is saved
and the next poll finds it. A failed read raises `queue.rabbitmq.consume`, and the worker logs it.

### Python `bullmq` driver

`BullMqQueueDriver(config)` is the `postgres` driver under the name `bullmq`, as in TS. The job
rows stay in Postgres, and the row is the truth. BullMQ on Redis carries one wake message for each
job that becomes claimable. The driver changes only the wake path, as the `rabbitmq` driver does.
So every feature of the job table works on `bullmq` in both languages: `notify`, `WaitFor`, an
enqueue in the caller's transaction, affinity, `ctx.save_state`, the operator controls, `stats()`
and the gauges, the effect ledger, the lease loss policies and retention.

```py
drivers = {"bullmq": {"url": redis_url, "dbUrl": database_url}}
manager = QueueManager({"default": "bullmq", "drivers": drivers})
worker = manager.worker([render])
await worker.run(stop_event)
```

Both languages write one wake message layout:

| Part | Value |
|---|---|
| Queue | One BullMQ queue per lane, named `wake-<lane>`, under key prefix `prefix`. |
| Job name | The job kind. |
| Job data | `{ "id": "<job id>", "generation": <integer>, "kind": "<job kind>" }`. An older release writes no `kind`. |
| BullMQ job id | `<job id>.<generation>`. A second wake of one job and generation adds nothing. |
| BullMQ options | `jobId`, `attempts: 1`, `removeOnComplete: true`, `removeOnFail: true`. No delay and no priority. |
| Lane | The lane of the kind and the payload, so a payload rule works, in TS and in Python. |

The driver sends a wake message in these cases:

1. An enqueue of a due job outside a caller's transaction, `enqueueMany` included. A job with a
   later `runAt` gets none, and the claim poll finds it.
2. Each job that a change makes claimable: a resume, a replay, a retry that is due.
3. Python: the `wake=` of a writer runner, after the commit. Pass `driver.publish_wake` to a sync
   runner, or `driver.wake` to an async one. `publish_wake` blocks, so on a thread that runs an
   event loop it raises `queue.bullmq.loop` and sends nothing. The writer runner logs it as
   `queue.after_commit.failed`, and the claim poll finds the job.

A kind that matches a `pollOnly` pattern gets no wake message.

The worker calls `takeWake` (TS) or `wait_job` (Python) while it is idle, with its lanes, kinds,
owner, lease and poll time:

| Step | Behavior |
|---|---|
| Take | The driver reads the wake queues of the lanes, every lane when none is named. It moves one message to active with a BullMQ lock of `wakeLockMs` (30 s), and never blocks on Redis. A worker with no job kind takes no message and sleeps until its poll time ends. With no message, it sleeps `pollSliceMs` and reads again until the poll time ends. |
| Claim | It claims the row by id and generation, with the affinity and the lane routes in Python. It commits, then completes the message, which removes it. |
| Another kind | A message whose `kind` is not a kind of this worker claims nothing. The driver removes it and adds it again at the end of its lane while the job is due and its kind is not paused. It reads the next lane at once, and sleeps `pollSliceMs` when a wake that it sent back comes around again. |
| Stale message | A message whose generation is lower than the row's, or whose job is not claimable by this worker, claims nothing. The message is removed. So is a message with no `kind` whose job is of another kind. |
| Poison message | Data that is not `{ id, generation }` logs the warning `queue.bullmq.poison`. The message is removed. |
| Failed claim | A database error returns the message to wait and raises `queue.bullmq.claim` with the cause. |
| Failed send | A Redis outage logs the warning `queue.bullmq.publish_failed` with the job id. Any other error is a defect of the wake path: Python logs it as the error `queue.bullmq.publish_error` with its stack, and starts no pause. The enqueue or the resume returns as usual, because the row is saved. |
| Failed read | Raises `queue.bullmq.consume` with the cause. The worker logs it and polls. |
| Dead taker | Each process that takes wake messages runs the BullMQ stalled check on a wake queue before it reads it, at most once per `stalledIntervalMs`. A message whose lock ended returns to wait `maxStalls` times (1). On the next stall, BullMQ marks the message and returns it to wait. The next taker fails and removes it, and claims nothing for it. |
| Failed remove | A message that the driver cannot remove or return logs the warning `queue.bullmq.settle_failed`. The stalled check ends the take. |
| Lost message | The claim poll of the worker finds the job within `worker.pollMs`. |

- Redis never holds an enqueue or a worker for long. TS keeps no offline queue, so a command
  fails at once while the connection is down. TS waits `connectTimeoutMs` (5 s) at most for the
  connect, for the first connect result and for the answer to one command, and it ends a
  connection that gives no answer in that time. Python gives each Redis call a connect timeout and
  a read timeout of `connectTimeoutMs`, with one retry, so one failed send holds its enqueue for
  about two times `connectTimeoutMs` at most when the host drops packets.
- After a failed send, the Python driver sends no wake message for `stalledIntervalMs`. Each
  enqueue in that time logs `queue.bullmq.publish_failed` with the code `queue.bullmq.down` and
  returns at once. Each process keeps its own time.
- TS `driver.recoverStalled(lanes?)` runs the stalled check without a read. It keeps the
  `stalledIntervalMs` limit.
- TS logs each connection error of its own Redis connection at debug as `queue.bullmq.redis_error`.
- The Python driver keeps one Redis client for sends on a private event loop, and one client for
  reads per event loop of a worker. `close()` closes the send client. `await driver.aclose()` also
  closes the read client of the running loop.
- A worker with no affinity for a job removes the wake message of that job as stale. The worker
  with the affinity then finds the job by poll.

Config `queue.drivers.bullmq` (`bullMqQueueConfig` in TS, `BullMqConfig` in Python):

| Key | Default | Meaning |
|---|---|---|
| `url` | required | The Redis URL. |
| `prefix` | `lw` | The BullMQ key prefix. |
| `stalledIntervalMs` | 5000 | The shortest time between two stalled checks of one wake queue in one process. |
| `pollOnly` | `[]` | Kind patterns, without a payload rule, whose jobs get no wake message. A payload rule raises `queue.lane.pattern`. |
| `pollSliceMs` | 100 | The sleep between two reads of the wake queues. |
| `wakeLockMs` | 30000 | The BullMQ lock of a taken wake message. A taker that dies holds the message for this long. |
| `maxStalls` | 1 | The stalls of one wake message after which BullMQ marks it failed. |
| `connectTimeoutMs` | 5000 | The connect timeout and the timeout of one Redis command. |
| `lanes`, `defaultLane` | from section `queue` | The lane map. The TS manager and the Python provider fill them. |
| `dbUrl`, `table`, `inboundTable`, `effectsTable`, `pausesTable` | from section `db` | Python only. The provider takes `db.url` and the table map when they are absent. TS takes the job table from `DB`. |

- A missing `url` fails boot with key `queue.drivers.bullmq.url`.
- A Python process with `queue.default = 'bullmq'` and no database URL fails boot with key
  `queue.drivers.bullmq.dbUrl`.
- A lane name with a colon raises `queue.bullmq.lane` at construction.
- The BullMQ and Redis packages load on the first wake call, so a process on another driver never
  imports them.

The throughput of `bullmq` is that of `postgres`. Redis removes the poll delay of an idle worker
and takes no load off the database.

Both libraries run their own Lua scripts on the same Redis keys, so the two versions move as a
pair. Node `bullmq` is pinned to `6.7.13` in `ts/package.json`, and Python `bullmq` to `==3.7.0`
in `py/pyproject.toml`. Without comments and blank lines, the 64 Redis scripts of this pair are
equal. A BullMQ upgrade moves both
pins in one commit. The guard test `py/tests/guards/drivers/queue/test_bullmq.py` compares the
scripts of the two installed packages and fails with the name of each script that differs.

### Waiting jobs

A handler raises `WaitFor(event, until=None)` to give up its lease while work runs elsewhere,
for example a GPU call. The job goes to `waiting` (contracts/jobs/states.json), and the attempt
does not count. `await driver.resume(event)` makes every job that waits for the event due, and
`sweep` ends a wait at `until`. The handler then runs again from its start. A waiting row keeps
the event in `lease_owner` and the end of the wait in `lease_until`, so the job table needs no
new column, and a TS worker never claims it. A waiting job keeps its dedupe key live on both
sides: a TS enqueue with the key returns the waiting job, and the partial index `<table>_dedupe`
covers `waiting`. A project gets the changed index from its next `lw db diff`. The
capability is `wait`; `postgres`, `rabbitmq`, `bullmq` and `fake` have it. On a driver without it,
the job goes to `dead`.

A `resume` can come before the `suspend` of its job, for example when the GPU call ends before
the handler returns. A `resume` that finds no waiting job therefore records the event in the
inbound table (`source` `queue.resume`, `external_id` the event; config `inboundTable`, default
`queue_inbound`). The next `suspend` with that event deletes the record and makes the job due at
once. One advisory lock per event serializes `suspend` and `resume`, so no order loses the event.
A record that no `suspend` takes goes with the inbound rows at `retention.inboundMs`.

### Python outbox, scheduler and leader lock

| Part | What it does |
|---|---|
| `write_outbox(conn, OutboxEvent(name, payload, tenant_id=))` | Writes one event row in the open transaction of a psycopg `AsyncConnection` or a SQLAlchemy `AsyncConnection` or `AsyncSession`. `write_outbox_sync` takes a sync SQLAlchemy `Connection` or `Session`. The name rules and errors are the ones of TS. |
| `Outbox(url, table=, deliveries=)` | `on(name, handler, listener=)` adds a listener. A sync handler runs in a worker thread (`asyncio.to_thread`); `listener` is its name in the deliveries table, default `<event>#<n>` as in TS, and a second one of one name raises `queue.outbox.listener`. `relay()` delivers one batch with the lease, retry, dead, `ordering_key` and per-listener delivery rules of TS: a retry skips each listener with a delivered row. `prune(before)` deletes old rows with their delivery rows. It uses the TS tables `queue_outbox` and `queue_outbox_deliveries` (default `<table>_deliveries`). `OutboxEvent(..., ordering_key=)` sets the ordering key. `publish(name, payload)` is the event bus transport (`events.set_transport(outbox.publish)`): it writes an event of the ambient tenant, and of the `queue.` names it accepts only `queue.effect.escalated`. |
| `Scheduler(url, dispatch, table=, app=, lock=)` | `add(name, cron, kind)`, then `tick(now)` dispatches each due slot under leader lock `scheduler_lock_name(app)` (`queue.scheduler.<app>`, else `queue.scheduler`), or `lock`. With `dispatch_in=`, it claims the slot and enqueues its job on one connection in one transaction, so a failed dispatch leaves the slot due and no job. Without it, it dispatches first and then claims the slot, so a failed dispatch leaves the slot due. The dedupe key of a slot is the TS key `schedule:<name>:<ISO time>`, so a TS and a Python scheduler never run one slot twice. `add(..., tenants="each")` starts one job per active tenant at each slot. It needs `Scheduler(..., active_tenants=)`, an async function that gives the tenant ids, else `add` raises `queue.schedule.tenants`. The scheduler calls `dispatch` inside `as_tenant(tenant)`, or `as_tenant(None)` for a schedule with no tenant. It uses the TS table `queue_schedules`. |
| `next_run(cron, after)` | The next time of a cron of 5 fields, or 6 with seconds first, in UTC. Names work for months and days. A bad cron raises `queue.schedule.cron`. |
| `LeaderLock(name, url)` | The advisory lock `pg_try_advisory_lock(LEADER_LOCK, hashtext(name))` of TS on one kept connection. `acquire()` checks that connection on each call, so a dead connection reads as a lost lock and the call takes the lock again. |

### Python retention

The Python job `queue.retention` runs the deletes of TS `jobs/retention.job.mts` with the same
SQL, the ages of settings `queue.retention` and its `chunk` (1000 rows per delete statement):

| Rows | Deleted when |
|---|---|
| Effects | `confirmed` or `failed`, settled more than `effectsDays` (30) days ago, and the job ended or is gone. An `uncertain` effect stays. |
| Jobs | `succeeded`, `dead` or `cancelled`, last changed more than `jobsMs` (7 d) ago. |
| Outbox events | Delivered or dead more than `outboxMs` (7 d) ago, with their delivery rows. |
| Inbound ids | Received more than `inboundMs` (30 d) ago, resume records included. |

```py
from launchwright.queue import Outbox, Scheduler, retention_job, schedule_retention

prune = retention_job(manager, Outbox(url, table="queue_outbox"))
worker = manager.worker([prune, *jobs])  # retention_job(..., sync=True) for the SyncWorker
defs = {prune.kind: prune}
scheduler = Scheduler(
    url,
    lambda kind, key: manager.dispatch(defs[kind], {}, dedupe_key=key),
    dispatch_in=lambda kind, key, conn: manager.dispatch(defs[kind], {}, dedupe_key=key, conn=conn),
)
schedule_retention(scheduler, manager.settings)
```

The dispatch takes the `JobDef`, so the job gets its `max_attempts` of 3, as in TS.
`manager.dispatch(..., conn=)` writes the job on that psycopg connection, in its transaction, and
sends no wake message. A kind as a
string gets `queue.maxAttempts`.

`schedule_retention(scheduler, settings)` adds schedule `queue.retention` on `retention.cron`
(`17 * * * *`) when `retention.enabled` is true, and returns whether it did. TS registers the same
name, cron and kind in table `queue_schedules`. So a TS and a Python process can both register it,
and the claim of the slot runs each slot once. A run logs
`queue.retention.pruned jobs=<n> effects=<n> events=<n> inbound=<n>`. `run_retention(driver,
outbox, settings)` runs the deletes once and returns the counts as `Pruned`. The `fake` driver
deletes its jobs and effects in memory, as the TS `fake` driver does. It has no inbound ids.

## Example

```ts
import { z } from '@launchwrighthq/kernel';
import { job, QUEUE } from '@launchwrighthq/queue';

export const sendWelcome = job({
  kind: 'mail.welcome',
  schema: z.object({ userId: z.string() }),
  maxAttempts: 8,
  async handle({ userId }, ctx) {
    await ctx.container.get(MAIL).sendWelcome(userId);
  },
});

// In a request: the job row commits with the user row.
await db.transaction(async (tx) => {
  const user = await users.create(tx, input);
  await app.get(QUEUE).dispatch(sendWelcome, { userId: user.id }, { tx, tenantId: user.tenantId });
});

// In the worker process.
const worker = app.get(QUEUE).worker({ concurrency: 8 });
worker.start();
process.on('SIGTERM', () => void worker.stop());
```

## User data

The jobs, the outbox events and the effects carry the payload that each module writes, for
example the place of a sign-in in `auth.device_new`. These tables have no `user_id` column, so
erasure does not read them. The retention job deletes them after `retention.jobsMs` and
`retention.outboxMs` (7 days each). `actor_id` of a pause is the id of an operator.

## Tests

- `ts/tests/contract/queue.test.mts` runs `queueContract` on `fake`, `postgres` and `rabbitmq`
  (PGlite, a stub AMQP channel) and `sqs` (an in-memory SQS behind `aws-sdk-client-mock`). The
  case names are in `fixtures/contract/queue.cases.json`, the same in both languages.
- BullMQ needs Redis Lua with `cmsgpack`, which `ioredis-mock` does not have. So
  `ts/tests/integration/drivers/queue/bullmq.test.mts` runs `queueContract` on `bullmq` on the
  Redis and the worker database of `lw test`, with one key prefix per test. It also checks the
  wake message, a lost wake, an unreachable Redis, a stale and a poison message, a failed claim,
  the stalled check, the job table features and a dispatch with `tx`.
- `ts/tests/unit/drivers/queue/bullmq.test.mts` checks the config defaults, the Python keys,
  `queue.bullmq.lane` and `queue.lane.pattern`. It opens no Redis connection.
- The pg leader and concurrent relay cases, the Python postgres contract and the cross-language
  test run in the `integration` tier on the worker database of `lw test`.
- `@launchwrighthq/queue/testing` gives `redisTestUrl()` (the Redis index of the worker, for
  bullmq) and `rabbitTestUrl()`: it creates the vhost `lwt_<run>_w<N>` through the management API
  of `LW_TEST_RABBITMQ_API_URL` and gives its AMQP URL. `<run>` is `LW_TEST_RUN_ID` (`p<pid>` of
  `lw test`). `lw test gc` deletes the vhosts of runs that ended.
- `py/tests/integration/drivers/queue/test_rabbitmq.py` runs `PikaWake` on the RabbitMQ of
  `lw test`, in one vhost `lwt_py_<hex>` per test (`tests/support/rabbit_vhost.py`). Deleting the
  vhost closes its connections, as a broker does with an idle connection.
- `py/tests/integration/test_cross_language.py` runs `ts/tests/support/ts-dispatch.mts`: TS
  dispatches a job into the worker database, and the Python worker claims and completes it.
- `py/tests/integration/drivers/queue/test_bullmq.py` runs the Python queue contract and the
  affinity contract on `bullmq`, on the Redis (`redis_test_url()`) and the worker database of
  `lw test`, with one key prefix per test. It also checks the wake cases of the TS file, a
  writer with `driver=` and `save_state`. `tests/support/wake_queue.py` reads one wake queue raw.
- `py/tests/unit/drivers/queue/test_bullmq.py` checks the config, the provider fill from section
  `db` and both boot errors (`queue.drivers.bullmq.url`, `queue.drivers.bullmq.dbUrl`).
- `py/tests/integration/test_cross_language_bullmq.py` runs `ts/tests/support/ts-bullmq.mts`,
  which runs one action of the TS `BullMqQueueDriver` and prints JSON. It checks a job from TS
  to a Python worker and back through the wake message. It also compares the parsed Redis hash
  of a wake message that each language adds.
- `py/tests/guards/drivers/queue/test_bullmq.py` compares the Redis scripts of Node `bullmq`
  and Python `bullmq` (the version pair, above).
- The Python `FakeQueueDriver` and `Worker` take a `Clock` (default `SystemClock`), so a test moves
  retry times with `FakeClock`.
- The manager builds the `fake` and `sqs` drivers with the kernel `CLOCK` (Python: the
  `fake` driver with the container `Clock`), so a test that binds a fake clock moves their due and
  retry times, and the times of the worker and the scheduler on them. The `postgres`, `rabbitmq`
  and `bullmq` drivers keep the database clock, `now()`, so replicas agree on time despite clock
  drift.
- `QUEUE_AFFINITY_CONTRACT` (`fixtures/contract/affinity.cases.json`) checks a claim with a set
  of affinities, with and without `only_affinity`, on the Python `fake`, `postgres`, `rabbitmq` and `bullmq` drivers. TS has no such case,
  because a TS worker claims only the jobs with no affinity.

### Python tests in a rolled-back transaction

`launchwright.queue.testing.bind_queue(conn, *, config=None)` gives a `BoundQueue` on the
connection of the `sync_db` fixture. `conn` is a SQLAlchemy `Connection` or an `orm.Session`,
on psycopg 3. Another DBAPI driver raises `queue.testing.bind`. `config` gives the table names,
and its `url` comes from the engine of `conn`.

| Member | Behavior |
|---|---|
| `driver` | A `PostgresQueueDriver` that runs each statement on `conn` in a savepoint. It never commits and never closes `conn`. Its `shares_connection` is True. |
| `effects` | A `PostgresEffectStore` on the same connection. `effect_store(driver)` gives the same, so the ledger of a worker is bound too. |
| `sync_worker(jobs, **options)` | A `SyncWorker` on `driver` with `heartbeat_ms=None`, so no second thread uses `conn`. |

```py
def test_sends_the_report(sync_db) -> None:
    session = sync_db()
    job_id = enqueue_sync(session, "report.send", {"report_id": "r1"})
    bound = bind_queue(session)
    worker = bound.sync_worker([send])
    worker.run_once()
    assert worker.runner.run(bound.driver.state(job_id))["state"] == "succeeded"
    worker.close()
```

Postgres fixes `now()` at the start of the outer transaction. A job that is due at enqueue is
claimable. A delayed job never becomes due, and a lease never ends, so a test of a delay or a
lease expiry uses `sync_committed_db`. Run a bound worker with `run_once()`. Wake messages,
`LISTEN`, the leader lock and `SyncWorker.run()` are not bound.

## Links

- Reference: [queue](../../docs/site/reference/modules/queue.md).
- Guide: [Queues](../../docs/site/digging-deeper/queues.md).
