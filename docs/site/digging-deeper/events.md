---
title: Events
sources:
  - modules/kernel/README.md
  - modules/kernel/ts/src/events.mts
  - modules/kernel/py/src/launchwright/kernel/events.py
  - modules/db/ts/src/services/client.mts
  - modules/db/py/src/launchwright/db/services/commit.py
  - modules/queue/README.md
  - modules/queue/ts/src/config.mts
  - modules/queue/ts/src/provider.mts
  - modules/queue/ts/src/services/outbox.mts
  - modules/queue/ts/src/jobs/relay.job.mts
  - modules/queue/py/src/launchwright/queue/services/outbox.py
  - modules/notify/ts/src/events.mts
  - contracts/events/*.json
  - modules/*/ts/src/events.mts
  - tools/repo/event-register.mts
synced:
  commit: 45cf97413
  hash: sha256:bdfe0b210ae4cb88e2643bd44ff5b15ef18c6774d261c09724d6583289a10ef6
---

# Events

- [Introduction](#introduction)
- [Defining Events](#defining-events)
- [Listening for Events](#listening-for-events)
  - [Handlers Run After the Commit](#handlers-run-after-the-commit)
  - [Naming a Listener](#naming-a-listener)
- [Emitting Events](#emitting-events)
  - [Inside a Transaction](#inside-a-transaction)
  - [The Tenant of an Event](#the-tenant-of-an-event)
- [The Event Envelope](#the-event-envelope)
- [Writing to the Outbox Directly](#writing-to-the-outbox-directly)
- [Delivery and Failures](#delivery-and-failures)
  - [Ordering Events](#ordering-events)
  - [Dropping a Second Delivery](#dropping-a-second-delivery)
- [The Event Register](#the-event-register)
- [Reacting to Framework Services](#reacting-to-framework-services)
- [Events in Python](#events-in-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

An event says that something happened in your app, such as "an episode was published". Other
code reacts to it without the code that emits it knowing who listens. The kernel gives the event
bus, and the `queue` module makes each event durable: the event row commits with your state change,
and a relay delivers it to the listeners after the commit. This page adds a
`podcasts.episode_published` event to the `podcasts` project. A listener rebuilds the RSS feed
of a show when an episode goes live.

## Defining Events {#defining-events}

`defineEvent` names an event and types its payload. The name is `<module>.<event>` in snake case,
and the event part says what changed, for example `episode_published`. The constant is camelCase.
Put the definitions in one file, so the emitter and the listeners import the same value:

```ts
import { defineEvent } from '@launchwrighthq/kernel';

export interface EpisodePublished {
  episodeId: string;
  showId: string;
}

export const episodePublished = defineEvent<EpisodePublished>('podcasts.episode_published');
```

A module can export the definitions of its own events. The `notify` module exports `addressGone`
(`notify.address_gone`) the same way. The payload must be a JSON object, and it never holds a
secret value.

> [!WARNING]
> The names that start with `queue.` are reserved. `app.events.emit()` and `outbox.write()`
> refuse them with `queue.event.reserved`.

## Listening for Events {#listening-for-events}

`app.events.on(event, handler)` adds a handler and returns a function that removes it. The handler
gets the payload and a container scope. Add handlers in the `boot()` of a provider:

```ts
import { provider, token } from '@launchwrighthq/kernel';
import { episodePublished } from './events.mts';

export interface FeedBuilder {
  rebuild(showId: string): Promise<void>;
}

export const FEED = token<FeedBuilder>('podcasts.feed');

export const podcastsProvider = provider({
  name: 'podcasts',
  requires: ['queue'],
  boot(app) {
    app.events.on(episodePublished, async ({ showId }, scope) => {
      await scope.get(FEED).rebuild(showId);
    });
  },
});
```

The scope is new for each delivery. The kernel disposes it when the handler returns.

### Handlers Run After the Commit {#handlers-run-after-the-commit}

With the `queue` module and its default `outbox.transport` of `true`, `app.events.on` does not
keep the handler in the process. It adds the handler to the outbox. Three facts follow:

- `emit()` writes an event row and runs no handler.
- The relay runs the handler after the commit, at least once.
- The payload is the JSON of the row, so a `Date` arrives as a string.

A handler error does not fail `emit()`. The relay retries the handler with a backoff. The process
that runs the relay must boot the providers that add the handlers.

> [!NOTE]
> Add handlers in `boot()`. A handler that a provider adds in `register()` before the `queue`
> provider registers stays in the process and runs at `emit()`.

With `outbox.transport` set to `false`, `app.events.on` keeps the kernel behavior: `emit()` runs
the handlers in order, in one scope, before the commit.

```ts
export default defineConfig({
  name: 'podcasts',
  modules: {
    db: {},
    queue: { outbox: { transport: false } },
  },
});
```

### Naming a Listener {#naming-a-listener}

The outbox records each listener run in `queue_outbox_deliveries`. A retry of an event runs only the
listeners that have no `delivered_at`, so one failed listener does not run the others again. The
name of a listener defaults to `<event>#<n>`, in the order of the `on()` calls. Give a name when
that order can change between releases. Use `outbox.on` for this, because `app.events.on` takes no
options:

```ts
import { outbox } from '@launchwrighthq/queue';

outbox.on(episodePublished, async (event) => {
  await rebuildFeed(event.payload.showId);
}, { name: 'podcasts.rebuild-feed' });
```

A second listener with one name on one event throws `queue.outbox.listener`. `outbox.on` gives the
handler the full [envelope](#the-event-envelope), not only the payload.

## Emitting Events {#emitting-events}

`app.events.emit(event, payload)` emits an event:

```ts
await app.events.emit(episodePublished, { episodeId: 'ep-42', showId: 'show-7' });
```

Outside a transaction, the row commits on its own. A state change that you made before the call
and the event row then commit apart. Use a transaction when the event must exist only if the
change does.

### Inside a Transaction {#inside-a-transaction}

Pass the transaction of the change as the `tx` option of `emit()`. With the `queue` outbox, the
event row joins `tx`, so a rollback drops the event, and no handler runs:

```ts
await db.transaction(async (tx) => {
  await episodes.markPublished(tx, 'ep-42');
  await app.events.emit(episodePublished, { episodeId: 'ep-42', showId: 'show-7' }, { tx });
});
```

With `outbox.transport` set to `false`, the in-process handlers of an `emit()` with `tx` run after
`tx` commits, and never after a rollback. A handler that fails then makes `db.transaction()` throw
`db.after_commit` with `kernel.event.handler` as the cause, after the commit. An `emit()` without
`tx` runs the handlers at once, as before.

`outbox.within(tx, fn)` runs `fn` so that each `emit()` inside it writes its row in `tx`, also an
`emit()` without the option. When both give a transaction, the one of `within()` wins:

```ts
import { outbox } from '@launchwrighthq/queue';

await db.transaction(async (tx) => {
  await episodes.markPublished(tx, 'ep-42');
  await outbox.within(tx, () => app.events.emit(episodePublished, { episodeId: 'ep-42', showId: 'show-7' }));
});
```

### The Tenant of an Event {#the-tenant-of-an-event}

An event belongs to the tenant of the code that emits it. The event row stores the
[ambient tenant](../database/tables-tenancy.md#the-ambient-tenant), and the relay runs each listener
as that tenant. An event that no tenant emits has the tenant `null`, which marks a system event. A
`tenantId` field in the payload never sets the tenant.

The `tenantId` option of `outbox.within(tx, fn, { tenantId })` names another tenant, and `null` makes
a system event:

```ts
await outbox.within(tx, () => app.events.emit(episodePublished, payload), { tenantId: northId });
```

A listener of a system event has no ambient tenant, so it names the tenant of each query on a tenant
table with `asTenant`. With `outbox.transport` set to `false`, a handler runs in the tenant of the
`emit()` call.

`within` also takes an `actor` (`{ type, id }`) that is stored in the envelope.

## The Event Envelope {#the-event-envelope}

A listener of `outbox.on` gets the envelope of `contracts/events/envelope.schema.json`:

| Field | Meaning |
|---|---|
| `id` | A UUID v7. A listener uses it to drop a second delivery. |
| `name` | `<module>.<event>` in snake case, for example `podcasts.episode_published`. |
| `version` | The payload schema version, 1 or more. A breaking payload change adds 1. |
| `occurred_at` | The time of the state change, in UTC. |
| `tenant_id` | The tenant, or `null` for a system event. The listener runs as this tenant. |
| `actor` | `{ type, id }`. `type` is `user`, `admin`, `api_key`, `service` or `system`. |
| `payload` | The event data, a JSON object. |

The `EventEnvelope` type of `@launchwrighthq/queue` has these fields.

## Writing to the Outbox Directly {#writing-to-the-outbox-directly}

`outbox.write(tx, event)` writes one row in the transaction and returns the event id. Use it when
code has a transaction and no `app`, or when you set the version, the actor or an ordering key.
Without `tenantId`, the row takes the ambient tenant:

```ts
const id = await outbox.write(tx, {
  name: 'podcasts.episode_published',
  payload: { episodeId: 'ep-42', showId: 'show-7' },
  tenantId,
  version: 1,
  actor: { type: 'user', id: userId },
});
```

`write` throws `queue.outbox.name` for a name that is not `<module>.<event>` in snake case, and
`queue.outbox.payload` for a payload that is not a JSON object.

## Delivery and Failures {#delivery-and-failures}

The job `queue.outbox_relay` delivers the rows under the leader lock `queue.outbox`. It runs on
`outbox.relayCron`, every 5 seconds by default. Each run takes batches of `outbox.batch` rows
(100) until none is due, at most `outbox.relayMaxBatches` batches (50).

A failed listener is retried with the backoff of the `queue` config. A row gets `dead_at` after
`outbox.maxAttempts` failed deliveries (10), or at once when every failed listener throws
`PermanentJobError`. A relay that stops before it marks a row leaves the row leased. Another relay
delivers it again after `outbox.leaseMs` (60 seconds).
The lease deadline and the retry time come from the kernel `CLOCK`, so a fake clock that a test
binds moves them too.

```ts
import { PermanentJobError } from '@launchwrighthq/queue';

outbox.on(episodePublished, async (event) => {
  if (!(await showExists(event.payload.showId))) {
    throw new PermanentJobError(`Show ${event.payload.showId} is gone.`);
  }
  await rebuildFeed(event.payload.showId);
}, { name: 'podcasts.rebuild-feed' });
```

### Ordering Events {#ordering-events}

Rows with one `orderingKey` reach the listeners one at a time, in `occurred_at` order. The relay
takes such a row only when no earlier row of the key waits. A dead row does not hold the rows
after it:

```ts
await outbox.write(tx, {
  name: 'podcasts.episode_published',
  payload: { episodeId: 'ep-43', showId: 'show-7' },
  tenantId,
  orderingKey: 'show-7',
});
```

### Dropping a Second Delivery {#dropping-a-second-delivery}

A listener gets each event at least once. A listener that makes an external call wraps it in the
`ctx.effect` of its second argument, as a job does in [Queues](queues.md#effects-that-never-repeat).
The key of the effect is `<event id>:<listener name>`, so a second delivery makes no second call:

```ts
outbox.on(episodePublished, async (event, ctx) => {
  await ctx.effect('feed.ping', () => feedHub.ping(event.payload.showId));
}, { name: 'podcasts.ping-hub' });
```

An effect that waits for its reconcile check sends the row back to the relay with backoff. Use the envelope `id` to drop a repeat. A listener that
writes through `DB` can call `dedupeInbound(db, source, id)`. It returns `true` the first time and
`false` after that:

For a write to your own database, use the envelope `id` to drop a repeat:

```ts
import { dedupeInbound } from '@launchwrighthq/queue';

outbox.on(episodePublished, async (event) => {
  if (!(await dedupeInbound(db, 'podcasts.rebuild-feed', event.id))) return;
  await rebuildFeed(event.payload.showId);
}, { name: 'podcasts.rebuild-feed' });
```

## The Event Register {#the-event-register}

`contracts/events/<module>.json` lists every event that a framework module emits. Each entry
gives the name, the TS constant as its `title`, and the JSON Schema of the payload. The guard
`tools/tests/guards/repo/event-register.test.mts` fails the gate in these cases:

- Module source defines an event or writes an outbox row whose name the register does not list.
- A name does not start with the module of its file.
- A TS event constant is not camelCase, or differs from the `title` of its entry. A Python event
  constant is not UPPER_SNAKE.
- A register entry has no source that emits it.

`node --import tsx tools/repo/event-register.mts` runs the same check and prints each finding.
The register is for the framework. A project defines its own events in its own code.

Each service that changes a row that a consumer can see emits an event after the commit:

| Module | Events |
|---|---|
| `auth` | `userCreated`, `userActive`, `signedIn`, `deviceNew`, `sessionEnded`, `identityLinked`, `identityUnlinked`, `accountMerged`, `visitorAttached` |
| `payments` | `checkoutStarted`, `paymentSettled`, `paymentRefunded`, `paymentDisputed`, `subscriptionUpdated` |
| `config` | `configChanged` |
| `notify` | `addressGone`, `preferenceChanged`, `quietWindowChanged`, `muteSaved`, `muteRemoved`, `subscriptionSaved`, `subscriptionRemoved` |
| `webhooks` | `endpointFailing`, `endpointCreated`, `endpointUpdated`, `endpointDeleted`, `secretRotated` |
| `rbac` | `roleCreated`, `roleDeleted`, `roleAssigned`, `roleUnassigned`, `permissionsGranted`, `permissionsRevoked` |
| `tenancy` | `tenantCreated`, `tenantUpdated`, `domainAdded`, `domainRemoved`, `domainStateChanged` |
| `api` | `keyCreated`, `keyRevoked`, `keyRotated`, `clientRegistered`, `grantCreated`, `grantRevoked` |
| `approvals` | `requestCreated`, `requestApproved`, `requestRejected`, `requestCancelled` |
| `broadcasts` | `campaignCreated`, `campaignUpdated`, `campaignDeleted`, `campaignStateChanged` |
| `mail` | `addressSuppressed`, `addressUnsuppressed`, `templatePublished`, `templateToggled` |
| `telegram` | `chatBlocked`, `chatUnblocked`, `botRoleGranted`, `botRoleRevoked` |
| `lora` | `loraRegistered`, `loraReviewed` |
| `llm` | `promptPublished`, `priceSet` |
| `referrals` | `referralClaimed`, `referralConfirmed`, `referralRejected`, `rewardEarned` |
| `partners` | `partnerCreated`, `partnerStateChanged`, `memberAdded`, `memberRemoved` |
| `audience` | `userAcquired` |
| `userbots` | `accountLost` |

`auth`, `payments`, `config`, `accountLost`, `addressGone` and `endpointFailing` write the outbox row in the
transaction of the change. The other events go through `app.events.emit()` with the executor of
the write. When you pass your own transaction to a service method (`{ tx }` in TypeScript, `conn=`
in Python), the event joins it: with the `queue` outbox, the event row commits or rolls back with
your change, and an in-process handler runs only after your commit. Without your transaction, the
row commits on its own, just after the change. No payload holds a secret, a key, a token or a hash.

A remove, a revoke or a grant emits only when a row changed, so a second grant of a held role
emits nothing. A set, such as a notification preference, emits on each call.

## Reacting to Framework Services {#reacting-to-framework-services}

A framework event is the seam for code that must run when a framework service changes state. You
listen to the event, and you do not subclass or wrap the service. This listener gives each new
tenant of the `podcasts` project a default show:

```ts
import { outbox } from '@launchwrighthq/queue';
import { tenantCreated } from '@launchwrighthq/tenancy';

outbox.on(tenantCreated, async (event) => {
  await shows.createDefault(event.payload.tenantId, event.payload.name);
}, { name: 'podcasts.default-show' });
```

The listener runs after the commit, at least once, so `createDefault` must skip a tenant that
already has its show. Use [Decorating a Binding](../architecture/kernel-container.md#decorating-a-binding)
only when the change must happen inside the call of the service, before the caller gets the
result.

## Events in Python {#events-in-python}

`launchwright.kernel` has `define_event` and `EventBus`. `launchwright.queue` writes to the same
outbox table with `write_outbox`, so a TS listener reads an event that Python wrote:

```python
from launchwright.kernel import EventBus, define_event
from launchwright.queue import OutboxEvent, write_outbox

episode_published = define_event("podcasts.episode_published")

bus = EventBus()
bus.on(episode_published, lambda payload: print(payload["showId"]))
await bus.emit(episode_published, {"episodeId": "ep-42", "showId": "show-7"})

await write_outbox(
    conn,
    OutboxEvent(
        name="podcasts.episode_published",
        payload={"episodeId": "ep-42", "showId": "show-7"},
    ),
)
```

`write_outbox` takes an async connection or session, and `write_outbox_sync` takes a sync
`Connection` or `Session`. Both write in the open transaction of the caller and never commit. The row takes the ambient tenant
of `launchwright.db`, or the `tenant_id` that you give to `OutboxEvent`. Write inside
`with as_tenant(None):` for a system event.
A job of the other language reports its result this way, as
[Jobs Across Languages](queues.md#jobs-across-languages) shows.

`Outbox.publish(name, payload)` is the Python event bus transport. It writes one event row
of the ambient tenant, which commits on its own:

```python
from launchwright.queue import Outbox

outbox = Outbox(url)
bus.set_transport(outbox.publish)
```

`bus.emit(event, payload, conn=conn)` gives the transport the open transaction of the change, so
the row joins it and a rollback drops it. A SQLAlchemy `AsyncConnection` or `AsyncSession` and a
psycopg `AsyncConnection` work. Without a transport, the bus runs the handlers after `conn`
commits, and never after a rollback. `launchwright.db` adds that commit hook for a SQLAlchemy
`AsyncConnection` on psycopg, an `AsyncSession` or a `Session`. The hook of an `AsyncConnection`
waits for the end of its commit and never polls. A handler that fails after the commit is logged
as `kernel.event.handler`, and `await bus.settled()` waits for the handlers that a commit started:

```python
async with engine.begin() as conn:
    await conn.execute(insert_episode)
    await bus.emit(episode_published, {"episodeId": "ep-42", "showId": "show-7"}, conn=conn)
await bus.settled()
```

`publish` refuses a name that starts with `queue.` with `queue.event.reserved`. The one exception
is `queue.effect.escalated`, which the reconciler emits.

> [!NOTE]
> The two buses differ when a transport is set. The TS `emit()` runs the in-process handlers and
> then calls the transport. The Python `emit()` calls only the transport, and the consumer of the
> transport calls `dispatch`.

A project with only Python workers runs the relay in Python, with the `QueueManager` of
[Queues](queues.md#queues-in-python). `relay_job(outbox)` is the job
`queue.outbox_relay` of TS, with one attempt. A run takes the leader lock `queue.outbox`, delivers
up to `max_batches` batches (pass `settings.outbox.relay_max_batches`, default 50) and stops at an
empty batch, a lost lease or a cancel. `schedule_relay` adds the
schedule with the TS name and cron when `queue.outbox.relay` is true, so a TS and a Python relay
run each slot once:

```python
from launchwright.queue import Outbox, Scheduler, relay_job, schedule_relay

outbox = Outbox(url)
relay = relay_job(outbox)
worker = manager.worker([relay])
scheduler = Scheduler(
    url,
    lambda kind, key: manager.dispatch(relay, {}, dedupe_key=key),
    dispatch_in=lambda kind, key, conn: manager.dispatch(relay, {}, dedupe_key=key, conn=conn),
)
schedule_relay(scheduler, manager.settings)
```

With `dispatch_in`, the scheduler claims a slot and enqueues its job in one transaction, so a
failed dispatch leaves the slot due and adds no job. The enqueue sends no wake message, and the
claim poll of the worker finds the job. Without `dispatch_in`, the scheduler dispatches first and
then claims the slot.

The Python relay runs each listener as the tenant of its row, as the TS relay does.

`await run_relay(outbox)` runs the relay once and returns the rows it took. It returns 0 when
another relay holds the lock. `relay_job(outbox, sync=True)` gives the `def` form for a sync worker.

## Testing {#testing}

A test boots the app on PGlite, emits inside `within()`, and calls `outbox.relay()` to deliver the
rows. No timer and no worker is involved. The handler of the example runs against a recording
`FEED`:

```ts
import { DB, dbProvider } from '@launchwrighthq/db';
import { createApp, provider } from '@launchwrighthq/kernel';
import { outbox, queueProvider } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { episodePublished } from '../src/events.mts';
import { FEED, podcastsProvider } from '../src/provider.mts';

const rebuilt: string[] = [];
const recordingFeed = provider({
  name: 'podcasts-test-feed',
  register(app) {
    app.singleton(FEED, () => ({ rebuild: async (showId: string) => void rebuilt.push(showId) }));
  },
});

const app = createApp({
  providers: [dbProvider, queueProvider, recordingFeed, podcastsProvider],
  config: { db: { driver: 'pglite' }, queue: { default: 'fake' } },
});

afterEach(async () => {
  rebuilt.length = 0;
  await app.shutdown();
});

describe('podcasts events', () => {
  it('rebuilds the feed after the relay delivers the event', async () => {
    await app.boot();
    const db = app.get(DB);
    await createQueueTables(db);

    await db.transaction(async (tx) => {
      await outbox.within(tx, () => app.events.emit(episodePublished, { episodeId: 'ep-1', showId: 'show-7' }));
    });
    expect(rebuilt).toEqual([]);

    await outbox.relay();
    expect(rebuilt).toEqual(['show-7']);
  });
});
```

The event handler does not run at `emit()`, so the first `expect` holds. A test of the rollback
throws inside the transaction and checks that `outbox.relay()` returns `0`.

`outbox` uses the outbox of the app that booted last. Two apps in one process each bind their own
outbox, and the shutdown of one app unbinds only its own. `bindOutbox(undefined)` unbinds every
outbox.

## Reference {#reference}

- [Module kernel](../reference/modules/kernel.md): the event bus, `defineEvent` and the `EVENTS` token.
- [Module queue](../reference/modules/queue.md): the outbox config keys and the relay job.
- [Queues](queues.md): jobs, workers and the worker process that runs the relay.
- `contracts/events/`: the event register of each module, with the payload schemas.
- [Scheduling](scheduling.md): the schedule that runs `queue.outbox_relay`.
