---
title: Scheduling
sources:
  - modules/queue/README.md
  - modules/queue/ts/src/config.mts
  - modules/queue/ts/src/provider.mts
  - modules/queue/ts/src/tokens.mts
  - modules/queue/ts/src/services/schedule.mts
  - modules/queue/ts/src/services/tenants.mts
  - modules/queue/ts/src/services/leader.mts
  - modules/queue/ts/src/services/lock.mts
  - modules/queue/ts/src/services/interval.mts
  - modules/queue/ts/src/testing/index.mts
  - modules/queue/py/src/launchwright/queue/services/schedule.py
  - modules/queue/py/src/launchwright/queue/services/leader.py
synced:
  commit: 2a8fa7438
  hash: sha256:0ad43d648f381dcef733ca2ba4ed33a88d3857aec8de6a2f7320bc744a0e28ff
---

# Scheduling

- [Introduction](#introduction)
- [Defining a Schedule](#defining-a-schedule)
  - [Cron Expressions](#cron-expressions)
  - [Where to Register](#where-to-register)
  - [One Job per Tenant](#one-job-per-tenant)
  - [Two Apps on One Database](#two-apps-on-one-database)
- [How a Slot Runs](#how-a-slot-runs)
  - [Missed Slots](#missed-slots)
  - [Turning the Scheduler Off](#turning-the-scheduler-off)
- [Built-in Schedules](#built-in-schedules)
- [Short Tasks with the Interval Runner](#short-tasks-with-the-interval-runner)
- [Leader Locks](#leader-locks)
- [Key Locks](#key-locks)
- [Scheduling in Python](#scheduling-in-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A schedule runs a job at fixed times, such as every hour. A deployed app runs several worker
processes, and each one must not start the same slot. The `queue` module solves this with one
leader per app: the worker that holds the scheduler lock of its app dispatches each due slot once.
The job then runs on any worker. This page refreshes the RSS feeds of the `podcasts` project every
hour, and rolls up listener counts every minute.

## Defining a Schedule {#defining-a-schedule}

`schedule(name, cron, def)` registers a job on a cron. The job must take no input, so its schema
is `z.void()`:

```ts
import { z } from '@launchwrighthq/kernel';
import { job, schedule } from '@launchwrighthq/queue';
import { FEEDS } from './feeds.mts';

export const refreshFeeds = job({
  kind: 'podcasts.refresh_feeds',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    await ctx.container.get(FEEDS).refreshAll(ctx.signal);
  },
});

schedule('podcasts.refresh_feeds', '0 * * * *', refreshFeeds);
```

A second `schedule()` call with the same name replaces the first. An empty name throws
`queue.schedule.name`. `registeredSchedules()` lists the schedules of the process.

`schedule()` returns a release function. Call it in the `shutdown()` of the provider that made the
schedule. The schedule stays while another `schedule()` call of that name still holds it, so the
shutdown of one app leaves the schedules of another app in the process. `unschedule(name)` removes
a schedule for every holder, and the table row stays:

```ts
import { type App, provider } from '@launchwrighthq/kernel';

const releases = new WeakMap<App, () => void>();

export const podcastsProvider = provider({
  name: 'podcasts',
  boot(app) {
    releases.set(app, schedule('podcasts.refresh_feeds', '0 * * * *', refreshFeeds));
  },
  shutdown(app) {
    releases.get(app)?.();
    releases.delete(app);
  },
});
```

### Cron Expressions {#cron-expressions}

A cron has five fields (minute, hour, day of month, month, day of week), or six with the seconds
first. All times are UTC. A bad cron throws `queue.schedule.cron` when you call `schedule()`.
`nextRun(cron, after)` gives the next time after a date:

```ts
import { nextRun } from '@launchwrighthq/queue';

nextRun('0 * * * *', new Date('2026-11-14T10:30:00Z')).toISOString();
```

```text
2026-11-14T11:00:00.000Z
```

### Where to Register {#where-to-register}

The registry lives in the process. Call `schedule()` in a file that the worker process imports,
for example from the `boot()` of a provider. The worker that holds the lock dispatches only the
schedules that its own process registered. So register each schedule in every worker process.

### One Job per Tenant {#one-job-per-tenant}

A schedule starts one job with no tenant. `tenants: 'each'` starts one job per active tenant at each
slot, and each job runs in its tenant:

```ts
schedule('podcasts.refresh_feeds', '0 * * * *', refreshFeeds, { tenants: 'each' });
```

The dedupe key of the slot belongs to the tenant, so each tenant gets its job once. The active
tenants come from the token `ACTIVE_TENANTS`:

| App | Tenants |
|---|---|
| With the `tenancy` module | The active tenants. The module binds the token. |
| With `db.defaultTenant: true` and no token | The default tenant. |
| Any other app | None. The slot stays due, and the tick fails with `queue.schedule.tenants`. |

An app with its own list of tenants binds the token itself. The function returns the tenant ids:

```ts
import { ACTIVE_TENANTS } from '@launchwrighthq/queue';

app.singleton(ACTIVE_TENANTS, (c) => async () => c.get(NETWORKS).activeIds());
```

### Two Apps on One Database {#two-apps-on-one-database}

Each app has its own scheduler lock, `queue.scheduler.<app>`. The app comes from
`worker({ process: '<app>.<process>' })` or config `queue.kinds.app`. A worker without an app takes
`queue.scheduler`. So an API app and a worker app can share one database, and each one runs its own
schedules. Config `queue.scheduler.lock` names another lock:

```ts
modules: {
  queue: { scheduler: { lock: 'podcasts.scheduler' } },
},
```

Both apps register the built-in schedules, such as `queue.outbox_relay`, so both leaders tick
their row. A leader claims a due slot in the row, so a slot runs once.
Give one name one cron and one job in every app. A leader that rewrites the row of another cron or
kind logs `queue.schedule.changed`, and a log that repeats means that two apps disagree.

## How a Slot Runs {#how-a-slot-runs}

The worker maintenance timer (`worker.maintenanceMs`, 1 second) ticks the scheduler. A tick does
this:

1. It takes the scheduler lock of its app. A worker without the lock returns.
2. It reads the rows of every registered schedule in `queue_schedules` with one query. A new schedule, or a changed cron or
   kind, gets its next due time and does not run at once.
3. For a due schedule, it claims the slot and dispatches the job with the dedupe key
   `schedule:<name>:<slot>`, where `<slot>` is the due time in ISO format. The claim moves the row
   to the next due time, but only while the row still names the slot. Another leader that claimed
   it first wins, and this one skips it.

The order of the claim and the dispatch depends on the default queue driver:

| Driver | Order | A failed dispatch |
|---|---|---|
| With `transactional` (`postgres`, `rabbitmq`, `bullmq`) | One transaction claims the slot and writes the job. The job gets no wake message, so the claim poll finds it. | Rolls back both. The slot stays due, and the next tick tries again. |
| Without it (`sqs`, `fake`) | The dispatch runs first, then the claim. | Leaves the slot due, and the next tick tries again. |

The dedupe key means that two schedulers never run one slot twice, also when a lock changes hands.
The key needs a queue driver with `dedupe` or `exactlyOnceWindow`. On a driver without them, the
scheduler dispatches without a key. `new Scheduler(db, dispatch, log, clock, lock, mode, activeTenants)`
takes the mode `'transaction'` or `'dispatch-first'` (the default) when you build it outside the
manager. `activeTenants` is a function that returns the value of `ACTIVE_TENANTS`, or `undefined`,
for the schedules with `tenants: 'each'`.

### Missed Slots {#missed-slots}

A missed slot runs once. If every worker was down for three hours, the next tick runs the job one
time, then moves the schedule to the next due time after now. The scheduler does not replay the
missed hours.

### Turning the Scheduler Off {#turning-the-scheduler-off}

Set `queue.scheduler.enabled` to `false`, or pass `scheduler: false` to `worker()`, so that a
worker never dispatches schedules:

```ts
modules: {
  queue: { scheduler: { enabled: false } },
},
```

A process that does not run jobs also has no scheduler: the role `web`, or `kernel.remoteDb` set to
`true`. A laptop on the staging database therefore never dispatches the staging schedules.

## Built-in Schedules {#built-in-schedules}

The provider registers two schedules at boot:

| Schedule | Default cron | What it does |
|---|---|---|
| `queue.outbox_relay` | `*/5 * * * * *` (every 5 seconds) | Delivers the event outbox, `queue.outbox.relayMaxBatches` batches (50) per run at most. Config `queue.outbox.relayCron` and `queue.outbox.relay`. |
| `queue.retention` | `17 * * * *` (hourly) | Deletes old terminal jobs, delivered events and inbound ids, `queue.retention.chunk` rows (1000) per statement. Config `queue.retention.cron` and `queue.retention.enabled`. |

Other modules add their own: the `cache` module schedules `cache.sweep`, and `mail` schedules
`mail.outbox` when you turn its outbox on.

## Short Tasks with the Interval Runner {#short-tasks-with-the-interval-runner}

A cron job fits work that runs at wall-clock times. For short periodic work that is not worth a
job row, use the interval runner. The token `INTERVALS` gives an `IntervalRunner`:

```ts
import { INTERVALS } from '@launchwrighthq/queue';

app.get(INTERVALS).every('podcasts.stats_rollup', 60_000, async ({ signal }) => rollup(signal));
app.get(INTERVALS).every('podcasts.cache_warm', 300_000, warm, { atStart: true, leader: false });
app.get(INTERVALS).every('podcasts.feed_check', () => settings.feedCheckMinutes() * 60_000, checkFeeds);
```

| Rule | Behavior |
|---|---|
| Interval | A number of milliseconds, or a function that the runner reads before each wait, so a config change takes effect at the next run. A later value that is not a positive integer, or a read that throws, logs `queue.interval.every`, and the last good value stays. |
| Overlap | A tick of a task whose last run is still open is skipped (`busy`). A run never overlaps itself. |
| Leader | With `leader` (the default), each run takes the leader lock `<name>` and gives it back. A process without the lock skips the tick (`not_leader`), and so does a run that gets the lock after the runner stopped. Set `leader: false` for work that every replica must do, such as a local cache refresh. |
| Lock | `lock` names the leader lock when it is not the task name: a string, or a function that each run reads. The Python `IntervalRunner.every(name, seconds, work, lock=)` takes the same option. |
| Start | No task runs before the app is `running`. `atStart` runs the task once as soon as it is. |
| Role | On a process that does not run `jobs`, `every()` adds nothing. |
| Failure | A failed run logs `queue.interval.failed`. The next tick runs as usual. |

`every()` throws `queue.interval.duplicate` for a second task of one name and
`queue.interval.every` for a first interval that is not a positive integer. The provider starts the
runner at boot and stops it at shutdown. `run(name)` runs one tick now and returns its outcome:
`ran`, `failed`, `busy`, `not_leader` or `not_ready`.

> [!NOTE]
> A task of the interval runner is not retried, and a crash loses the run in flight. Use a job when
> the work must finish.

## Leader Locks {#leader-locks}

`leader(name, db)` gives a leader lock. It takes the Postgres advisory lock
`pg_try_advisory_lock(LEADER_LOCK, hashtext(name))` on one connection that `db.reserve()` holds, and
keeps that connection until `release()`. `LEADER_LOCK` is the lock class `queue.leader` of the `db`
lock registry. A crashed leader frees the lock with its connection. Pass the root
`Db`, never a transaction:

```ts
import { DB } from '@launchwrighthq/db';
import { leader } from '@launchwrighthq/queue';

const lock = leader('podcasts.export', app.get(DB));
if (await lock.acquire()) {
  try {
    await exportCatalog();
  } finally {
    await lock.release();
  }
}
```

`acquire()` returns `true` when this holder has the lock. Called again while held, it reads
`pg_locks` for the lock of its own session. When the check fails, it drops the connection and tries
again on a new one. So a connection that the server ended never keeps `held` true while another
process leads. `held` reads the state without a call.

## Key Locks {#key-locks}

`withKeyLock(db, key, waitMs, fn)` runs `fn` while it holds `key` alone, in this process and in
other processes. Callers in one process queue in arrival order. A caller that waits longer than
`waitMs` gets `queue.lock.timeout`, and `fn` does not run:

```ts
import { withKeyLock } from '@launchwrighthq/queue';

await withKeyLock(db, `show:${showId}`, 5_000, () => shows.reorderEpisodes(showId, order));
```

An error of `fn` goes to the caller after the lock is free. The key lock waits for its turn. The
leader lock never waits: it returns `false` at once. The wait can be longer than
`db.session.statementTimeoutMs`, because `statement_timeout` is off for the wait alone.

## Scheduling in Python {#scheduling-in-python}

`launchwright.queue` has the same scheduler, with the same table `queue_schedules`, the same slot
claim and the same dedupe key. A TS scheduler and a Python scheduler never run one slot twice.
`Scheduler(url, dispatch, app="podcasts")` takes lock `queue.scheduler.podcasts`, and `lock=` takes
another `LeaderLock`. With `dispatch_in=`, the Python scheduler claims the slot and writes the job
on one connection in one transaction. Without it, it dispatches first and then claims the slot:

```python
from datetime import UTC, datetime

from launchwright.queue import LeaderLock, Scheduler, next_run
from psycopg import AsyncConnection

async def dispatch(kind: str, dedupe_key: str) -> str:
    return await manager.dispatch(kind, {}, dedupe_key=dedupe_key)

async def dispatch_in(kind: str, dedupe_key: str, conn: AsyncConnection) -> str:
    return await manager.dispatch(kind, {}, dedupe_key=dedupe_key, conn=conn)

scheduler = Scheduler(url, dispatch, dispatch_in=dispatch_in)
scheduler.add("podcasts.refresh_feeds", "0 * * * *", "podcasts.refresh_feeds")
await scheduler.tick(datetime.now(UTC))

next_run("0 * * * *", datetime.now(UTC))
lock = LeaderLock("podcasts.export", url)
```

A bad cron raises `queue.schedule.cron`. Python has no key lock.

`add(..., tenants="each")` starts one job per active tenant. The scheduler then needs
`active_tenants`, an async function that returns the tenant ids. Without it, `add` raises
`queue.schedule.tenants`. The scheduler calls `dispatch` as the tenant of each job, so the functions
above need no change:

```python
async def active_tenants() -> list[str]:
    return await networks.active_ids()

scheduler = Scheduler(url, dispatch, active_tenants=active_tenants)
scheduler.add("podcasts.refresh_feeds", "0 * * * *", "podcasts.refresh_feeds", tenants="each")
```

`schedule_retention(scheduler, settings)` adds the built-in schedule `queue.retention` when
`queue.retention.enabled` is true. It has the TS name, cron and kind, so a Node process and a
Python process can both register it, and each slot runs once. [Queues](queues.md#retention-in-python)
shows the job that it dispatches.

`schedule_relay(scheduler, settings)` adds the built-in schedule `queue.outbox_relay` on
`outbox.relayCron` when `queue.outbox.relay` is true. The worker runs the job of
`relay_job(outbox)`. [Events](events.md#events-in-python) describes the relay.

`IntervalRunner(url=)` is the Python interval runner. It runs each task of
`every(name, seconds, work)` under the leader lock of its name, as the TS runner does. A tick
reports `ran`, `failed`, `busy`, `not_leader` or `not_ready`. `serve(stop)` runs the tasks in an
async process, and `serve_sync(stop)` in a sync one:

```python
from launchwright.queue import IntervalRunner

runner = IntervalRunner(url=url, sticky=True)
runner.every("podcasts.stats_rollup", lambda: reader.get("podcasts.rollup_seconds"), rollup)
runner.serve_sync(stop_event)
```

`every` takes a number of seconds or a function. The runner reads a function before each wait, so
a config change takes effect at the next run. A value that is not positive, or a function that
raises, logs `queue.interval.every`, and the last good value stays. `interval(name)` gives the next
wait.

With `sticky=True`, the runner keeps each leader lock after a run, so one process stays the leader
of a task. A lock name that changes gives the old lock back. `stop()` and the end of `serve` give
every kept lock back.

`schedule_metrics(runner, metrics, settings)` adds the task `queue.metrics`, which sends the queue
gauges under the leader lock of that name. See [Queue Metrics](queues.md#queue-metrics).

## Testing {#testing}

A test drives the scheduler with its own clock values. `Scheduler.tick(now)` takes the time, so
no timer runs. A `tick()` without a time reads the clock of the fourth argument of `Scheduler`,
`systemClock` by default. The dispatch function records the dedupe keys, and the test database is PGlite with
the queue tables:

```ts
import { createQueueTestDb } from '@launchwrighthq/queue/testing';
import { schedule, Scheduler, unschedule } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { refreshFeeds } from '../src/jobs/refresh-feeds.mts';

afterEach(() => unschedule('podcasts.refresh_feeds'));

describe('feed schedule', () => {
  it('dispatches each hourly slot once', async () => {
    const db = await createQueueTestDb();
    const keys: string[] = [];
    const scheduler = new Scheduler(db, async (_def, { dedupeKey }) => {
      keys.push(dedupeKey);
      return 'job-id';
    });
    schedule('podcasts.refresh_feeds', '0 * * * *', refreshFeeds);

    await scheduler.tick(new Date('2026-11-14T10:30:00Z'));
    expect(keys).toEqual([]);

    await scheduler.tick(new Date('2026-11-14T11:00:01Z'));
    expect(keys).toEqual(['schedule:podcasts.refresh_feeds:2026-11-14T11:00:00.000Z']);

    await scheduler.tick(new Date('2026-11-14T11:00:02Z'));
    expect(keys).toHaveLength(1);

    await scheduler.stop();
    await db.close();
  });
});
```

The first tick only records the next due time, so nothing runs. The second tick dispatches the
11:00 slot, and the third finds nothing due. To test the interval runner, build one without an app:
`new IntervalRunner()` then `every(name, ms, work)` and `await runner.run(name)`, which returns
`'ran'`.

## Reference {#reference}

- [Module queue](../reference/modules/queue.md): the config keys `scheduler`, `outbox` and `retention`.
- [Queues](queues.md): jobs, the worker and process roles.
- [Events](events.md): the outbox that `queue.outbox_relay` delivers.
- [Deployment](../getting-started/deployment.md): worker processes of a deployed app.
