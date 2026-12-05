---
title: Analytics
sources:
  - modules/analytics/README.md
  - modules/analytics/env.toml
  - modules/analytics/module.toml
  - modules/analytics/ts/src/config.mts
  - modules/analytics/ts/src/provider.mts
  - modules/analytics/ts/src/tokens.mts
  - modules/analytics/ts/src/services/analytics.mts
  - modules/analytics/ts/src/services/tracking.mts
  - modules/analytics/ts/src/services/types.mts
  - modules/analytics/ts/src/services/stats.mts
  - modules/analytics/ts/src/services/snapshots.mts
  - modules/analytics/ts/src/services/pixels.mts
  - modules/analytics/ts/src/services/fold.mts
  - modules/analytics/ts/src/services/retire.mts
  - modules/analytics/ts/src/jobs/rollup.job.mts
  - modules/analytics/ts/src/drivers/pixel/contract.mts
  - modules/analytics/ts/src/drivers/pixel/fake.mts
  - modules/analytics/ts/src/browser/index.mts
  - modules/analytics/ts/src/testing/contract.mts
synced:
  commit: cabefb27f
  hash: sha256:62aa219e0309579710d3469759cfc8bb86f4e1aa295f79d5782b5324c083f8a2
---

# Analytics

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Tracking Events](#tracking-events)
  - [Defining an Event](#defining-an-event)
  - [Strict Mode](#strict-mode)
- [Rollups](#rollups)
- [The Rollup Engine](#the-rollup-engine)
  - [Reading Counts](#reading-counts)
  - [Late Writes](#late-writes)
  - [Snapshots](#snapshots)
- [Presence and Counters](#presence-and-counters)
- [Ad Pixels](#ad-pixels)
  - [Configuring Pixel Drivers](#configuring-pixel-drivers)
  - [Sending a Server Event](#sending-a-server-event)
- [In the Browser](#in-the-browser)
- [Account Merges](#account-merges)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `analytics` module answers questions about use. It stores tracked events, counts them per hour
and per day, shows who is online, keeps counters on the cache and sends conversions to ad
networks from the server. A visitor of the `podcasts` project plays episodes, and the owner asks
how many plays each show got in each hour. This page tracks `episode.played`, counts it and reports
the Pro purchase to Meta, Google and TikTok. A test of an idea belongs in
[A/B Tests](ab-tests.md).

## Adding the Module {#adding-the-module}

Add the module to the project:

```bash
lw add analytics
```

`lw add` also adds `db` and `cache`, which `analytics` requires. The module reads three optional
env keys. Each one belongs to one pixel driver and goes to the `api` app:

```text
GA4_API_SECRET
META_CAPI_ACCESS_TOKEN
TIKTOK_ACCESS_TOKEN
```

The module adds six tables: `analytics_events`, `analytics_rollups`, `analytics_stat_buckets`,
`analytics_dirty_hours`, `analytics_rollup_state` and `analytics_snapshots`. Create the migration
with `lw db diff`, as [Migrations](../database/migrations.md) shows.

Presence, counters and the dedupe of pixel events live on a cache driver. The module uses the
default driver of the `cache` module. The key `analytics.cache` names another one. An unknown name
fails the boot with the key `analytics.cache`. The provider binds four tokens: `ANALYTICS`,
`AD_PIXELS`, `STATS` and `SNAPSHOTS`.

## Tracking Events {#tracking-events}

`track(name, props, actor, at?)` writes one row to `analytics_events` in the tenant of the actor.
The actor is the `Actor` of the kernel. Analytics reads only `userId` and `tenantId`, so `userId`
can be a visitor id. An event name is lower case words joined by `.`, `:` or `-`, as in
`episode.played`. `props` is a JSON object of at most `analytics.maxPropsBytes` (16384).

The framework tracks no personal value in `props`, and the rollups hold counts only. When your
props hold one, such as an email, bind a [user data hook](../database/soft-delete-erasure.md#user-data-hooks)
that wipes it when a user is erased.

### Defining an Event {#defining-an-event}

`defineTrackedEvent(name, schema, options)` registers a zod schema for a name and returns a typed
event. `track` then checks the props against the schema and stores the parsed props. `dims` names
the props that also split the rollup count. The `podcasts` app counts plays per show:

```ts
import { ANALYTICS } from '@launchwrighthq/analytics';
import { z } from '@launchwrighthq/kernel';

const analytics = app.get(ANALYTICS);
const played = analytics.defineTrackedEvent(
  'episode.played',
  z.object({ show: z.string(), seconds: z.number() }),
  { dims: ['show'] },
);

await played.track({ show: 'tech-talk', seconds: 1800 }, { userId, tenantId });
```

A bad prop throws `analytics.event.invalid`. A bad name throws `analytics.event.name`, and an actor
without a `userId` throws `analytics.event.actor`. A second `defineTrackedEvent` for one name must
give the same schema and the same dims, else it throws `analytics.event.exists`. A definition has
at most eight dims.

> [!NOTE]
> `defineTrackedEvent` belongs to analytics. It is not `defineEvent` of the kernel, which makes an
> event for the [outbox](../digging-deeper/events.md).

### Strict Mode {#strict-mode}

By default `track` accepts any valid name. With `strict: true`, a name with no definition throws
`analytics.event.unknown`. Use it so that a typo does not make a new event:

```ts
analytics: { strict: true },
```

## Rollups {#rollups}

A rollup counts events into buckets, so a chart does not scan the events table. `rollup(from, to,
bucket)` counts the events of `[from, to)` per tenant, name, bucket and dims. The bucket is `hour` or
`day` in UTC. The range widens to whole buckets. Each event name gets a total row per bucket. An
event with `dims` also gets one row per value.

```ts
await analytics.rollup(new Date('2026-11-14T10:00:00Z'), new Date('2026-11-14T11:00:00Z'), 'hour');
```

`series` reads the counts per bucket. Without `dims` it reads the total rows. With `dims` it sums
the rows that hold those values:

```ts
const query = {
  tenantId,
  name: 'episode.played',
  bucket: 'hour' as const,
  from: new Date('2026-11-14T10:00:00Z'),
  to: new Date('2026-11-14T11:00:00Z'),
};
await analytics.series(query); // [{ bucketStart: 10:00, count: 3 }]
await analytics.series({ ...query, dims: { show: 'tech-talk' } }); // [{ bucketStart: 10:00, count: 2 }]
```

The write is an upsert that sets the count. So a second run over one range gives the same rows, and
a late event fixes its bucket in the next run. A total never sums the dim rows, so a process that
rolls up without the definition cannot count an event twice.

The provider does not schedule `rollupJob`. It is a definition with `kind: 'analytics.rollup'` and
a `handle(payload, container)` method. Without `from`, a run starts at the previous bucket. So a
run each hour with `{}` also completes the hour that closed. For a schedule that the module owns,
use the rollup engine.

## The Rollup Engine {#the-rollup-engine}

`STATS` is the `RollupEngine`. It keeps hourly counts of any registered source current, with dirty
hours and a backfill. A source answers rows of one tenant, one hour, one measure, up to four dims
and a value. `eventsSource(key, options)` is a ready source over `analytics_events`. It has the
measure `events` and the dim `name`:

```ts
import { eventsSource, STATS } from '@launchwrighthq/analytics';

const stats = app.get(STATS);
stats.register(eventsSource('plays', { names: ['episode.played'] }));
await stats.run('plays');
```

A project source builds its rows with `statRow`, so the engine can count orders, signups or any
table that has a time. `run(key)` is one transaction. It counts again the trailing 48 hours, every
hour with a fresh mark, and then backfills 7 days before the covered range until it reaches the
first fact of `first()`. A new `version` of a source deletes its buckets and counts the history again.
`runAll()` runs every source. A failed source does not stop the others, and the call then throws
`analytics.stats.failed`.

To run the engine on a schedule, give the cron in the config. The `queue` module must be present.
A null value schedules nothing, and null is the default:

```ts
analytics: { stats: { cron: '*/10 * * * *', snapshotsCron: '*/5 * * * *' } },
```

### Reading Counts {#reading-counts}

`read(query)` rounds the range to whole hours. It takes the buckets where the engine covers the
range and counts the rest live from the source. `groupBy` splits the points by dim name, and
`where` keeps the rows with given dim values. The default grain is `day`:

```ts
const points = await stats.read({
  source: 'plays',
  measure: 'events',
  tenantId,
  from: new Date('2026-11-13T00:00:00Z'),
  to: new Date('2026-11-14T12:00:00Z'),
  grain: 'hour',
});
```

Each point has `at`, `dims` and `value`.

### Late Writes {#late-writes}

A write to an hour older than the trailing window changes a bucket that the engine already
counted. `markDirty(key, moments, options)` marks those hours, so the next `run` counts them
again. Pass `db: tx` to write the mark in the transaction of the late write:

```ts
await stats.markDirty('orders', [refundedOrder.paidAt], { db: tx });
```

### Snapshots {#snapshots}

Some answers have no bucket, such as the top shows of the week. `SNAPSHOTS` keeps them in
`analytics_snapshots`. A key registers once, else the call throws `analytics.snapshot.duplicate`:

```ts
import { SNAPSHOTS } from '@launchwrighthq/analytics';

const snapshots = app.get(SNAPSHOTS);
snapshots.register({
  key: 'top-shows',
  ranges: ['day', 'week'],
  everyMs: 3_600_000,
  compute: async (range) => topShows(range),
});
const { value, computedAt } = await snapshots.get('top-shows', 'day');
```

`get` returns the stored value, or one computed now. `read` returns null when the value is older
than three cadences. `refresh(budgetMs)` computes the due snapshots, oldest first.
`topShows` is a function of the `podcasts` project.

## Presence and Counters {#presence-and-counters}

Both live on the cache. A cache outage gives a miss and never an error. `presence.beat` marks an
actor online. `presence.count` and `presence.online` read who is online, and `presence.leave`
removes the actor at once. `beat` returns false when the cache keeps nothing:

```ts
await analytics.presence.beat({ userId, tenantId }, { page: '/shows/tech-talk' });
const online = await analytics.presence.count(tenantId);
```

A beat lasts `presence.slotMs` (60 seconds) unless you pass `ttlMs`, and it never lasts longer than
`presence.maxTtlMs` (5 minutes). A counter adds to one window of each length in `counters.windows`.
`incr` gives the new count per window. `get` reads one window, and `series` reads the last windows:

```ts
await analytics.counters.incr('plays', { tenantId });
const today = await analytics.counters.get('plays', 'day', { tenantId });
const lastHours = await analytics.counters.series('plays', 'hour', 6, { tenantId });
```

The cache keeps `counters.keep` windows of each length (48). A counter fits a live number on a
dashboard. For a number that must survive a cache flush, use events and rollups.

## Ad Pixels {#ad-pixels}

An ad network counts a conversion better when the server confirms what the browser saw. The
`pixel` driver kind sends server events to Meta (`meta-capi`), Google (`google`) and TikTok
(`tiktok`). The `fake` driver sends nothing and keeps each request.

### Configuring Pixel Drivers {#configuring-pixel-drivers}

`pixels.drivers.<name>` holds the keys of each driver, and `send` uses every name in it. The
`podcasts` project reports to Meta and TikTok:

```ts
analytics: {
  pixels: {
    drivers: {
      'meta-capi': { pixelId: '123456789012345', accessToken: process.env['META_CAPI_ACCESS_TOKEN'] ?? '' },
      tiktok: { pixelCode: 'CABCDEFGHIJ1234567890', accessToken: process.env['TIKTOK_ACCESS_TOKEN'] ?? '' },
    },
  },
},
```

| Driver | Required keys | Optional keys |
|---|---|---|
| `meta-capi` | `pixelId`, `accessToken` | `apiVersion`, `testCode`, `actionSource`, `names`, `endpoint` |
| `google` | `measurementId`, `apiSecret` | `names`, `endpoint` |
| `tiktok` | `pixelCode`, `accessToken` | `apiVersion`, `testCode`, `names`, `endpoint` |
| `fake` | none | `names`, `statuses` |

Boot builds every driver in the config. A missing key fails `app.boot()` with a `BootError` that
names it, for example `analytics.pixels.drivers.meta-capi.pixelId`. The `names` map of a driver
turns a project event name into the name of the network, for example `{ purchase: 'CompletePayment' }`
for TikTok.

### Sending a Server Event {#sending-a-server-event}

`AD_PIXELS.send(event)` sends one event to every configured driver. Pass the driver names as the
second argument to send to some of them. The `podcasts` app reports a Pro purchase from the
listener of the [Payments](payments.md#reacting-to-events) page:

```ts
import { AD_PIXELS } from '@launchwrighthq/analytics';

const results = await app.get(AD_PIXELS).send({
  eventId: orderId,
  name: 'purchase',
  at: new Date(),
  user: { email, externalId: userId },
  value: 9.99,
  currency: 'USD',
});
```

Every driver hashes the email, the phone and the external id with SHA-256 before the request
leaves the process. The email is trimmed and lower case first. `eventId` is the dedupe key. The
browser pixel sends the same id, so the network keeps one event. A driver that took an id is not sent
the same id again for `pixels.dedupeTtlMs` (48 hours), and its result has `skipped: 'duplicate'`.

A send never throws for an answer of the network. Each result has `driver`, `eventId`, `ok`,
`retry`, `status` and, on failure, `error`. `retry` is true for no answer, 429 and 5xx. Every driver
prepares the event first, so an event that one driver refuses throws `analytics.pixel.invalid` and
goes to none.

## In the Browser {#in-the-browser}

`@launchwrighthq/analytics/browser` runs in the page. It imports no Node module and no kernel
code. It holds a consent store, GA4 and the ad pixel loaders. No pixel script loads before the
listener grants `ads`, and the tag of GA4 waits for `analytics`:

```ts
import { createConsentStore, createPixels, initAnalytics, newEventId, pageView } from '@launchwrighthq/analytics/browser';

const consent = createConsentStore();
initAnalytics({ measurementId: 'G-ABC123', consent });
pageView('/pricing', 'Pricing');

const pixels = createPixels({ consent, meta: ['123456789012345'], tiktok: ['CABCDEFGHIJ1234567890'] });
const eventId = pixels.conversion({ eventId: newEventId(), name: 'Purchase', value: 9.99, currency: 'USD' });
await api.post('/v1/orders', { plan: 'pro', eventId });

consent.set({ analytics: 'granted', ads: 'granted' });
```

The consent store keeps the choice of the purposes `analytics` and `ads` in `localStorage` under
`lw.consent`. A conversion waits for the grant and fires once per `eventId`. Send the same
`eventId` to your API, and pass it to `AD_PIXELS.send` on the server. Then Meta, TikTok and GA4
count the browser event and the server event once.

## Account Merges {#account-merges}

When the `auth` module binds `ACCOUNT_FOLD_HOOKS` of `db`, boot registers the fold hook of
`analytics`. A merge of two users moves the events of the folded user to the kept user. With the
`queue` module, the hook queues the job `analytics.fold` in the transaction of the merge, so a large
table does not hold it. A sign-in moves the events of the visitor, whose actor id is the visitor
id, to the user at once. The hook never refuses a merge and gives no keeper weight.

## Testing {#testing}

Boot the provider on PGlite with the in-memory cache and the `fake` pixel driver. This test of
`podcasts` tracks plays, rolls them up, counts online listeners and checks the pixel dedupe:

```ts
import { AD_PIXELS, ANALYTICS, analyticsProvider, analyticsTables, type FakePixelDriver } from '@launchwrighthq/analytics';
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, createApp, z } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const listener = { userId: 'listener-1', tenantId: TENANT };

describe('podcasts analytics', () => {
  let app: App;

  beforeEach(async () => {
    app = createApp({
      providers: [dbProvider, cacheProvider, analyticsProvider],
      config: {
        db: { driver: 'pglite' },
        cache: { default: 'memory' },
        analytics: { strict: true, pixels: { drivers: { fake: {} } } },
      },
    });
    await app.boot();
    await createTables(app.get(DB), analyticsTables);
  });

  afterEach(async () => {
    await app.shutdown();
  });

  it('counts plays per hour and per show', async () => {
    const analytics = app.get(ANALYTICS);
    const played = analytics.defineTrackedEvent('episode.played', z.object({ show: z.string(), seconds: z.number() }), { dims: ['show'] });
    await played.track({ show: 'tech-talk', seconds: 1800 }, listener, new Date('2026-11-14T10:05:00Z'));
    await played.track({ show: 'tech-talk', seconds: 600 }, listener, new Date('2026-11-14T10:40:00Z'));
    await played.track({ show: 'night-walk', seconds: 900 }, listener, new Date('2026-11-14T10:50:00Z'));

    const from = new Date('2026-11-14T10:00:00Z');
    const to = new Date('2026-11-14T11:00:00Z');
    await analytics.rollup(from, to, 'hour');

    const query = { tenantId: TENANT, name: 'episode.played', bucket: 'hour' as const, from, to };
    expect(await analytics.series(query)).toEqual([{ bucketStart: from, count: 3 }]);
    expect(await analytics.series({ ...query, dims: { show: 'tech-talk' } })).toEqual([{ bucketStart: from, count: 2 }]);
  });

  it('refuses an event without a definition when strict is on', async () => {
    await expect(app.get(ANALYTICS).track('episode.skipped', {}, listener)).rejects.toMatchObject({ code: 'analytics.event.unknown' });
  });

  it('counts who is online and the plays of the day', async () => {
    const analytics = app.get(ANALYTICS);
    await analytics.presence.beat(listener, { page: '/shows/tech-talk' });
    expect(await analytics.presence.count(TENANT)).toBe(1);
    await analytics.counters.incr('plays', { tenantId: TENANT });
    await analytics.counters.incr('plays', { tenantId: TENANT, by: 2 });
    expect(await analytics.counters.get('plays', 'day', { tenantId: TENANT })).toBe(3);
  });

  it('sends one purchase event to the pixel and drops a repeat of the event id', async () => {
    const event = { eventId: 'order-1', name: 'purchase', at: new Date(), user: { email: 'Ann@Example.com', externalId: 'listener-1' }, value: 9.99, currency: 'USD' };
    const first = await app.get(AD_PIXELS).send(event);
    const again = await app.get(AD_PIXELS).send(event);
    expect(first).toMatchObject([{ driver: 'fake', ok: true }]);
    expect(again).toMatchObject([{ skipped: 'duplicate' }]);
    expect((app.get(AD_PIXELS).driver('fake') as FakePixelDriver).sent).toHaveLength(1);
  });
});
```

The fake pixel driver keeps each prepared request in `sent`. Its `statuses` key maps an event id to an
HTTP status, so a test can check a failed send. `pixelContract` and `contractEvent` of
`@launchwrighthq/analytics/testing` are the contract suite for a pixel driver of your own. The real
drivers run it against recorded HTTP fixtures, so no test calls an ad network.

`Tracking.track`, `RollupEngine.markDirty` and `RollupEngine.run` take an optional `{ tx }` and then
run in the transaction of the caller. See [Joining a
Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module analytics](../reference/modules/analytics.md): the config keys, the env keys and the tables.
- [Driver kind pixel](../reference/drivers/analytics-pixel.md): the ad pixel driver contract.
- [A/B Tests](ab-tests.md): experiments on top of exposures and actions.
- [Payments](payments.md): the events that feed conversions.
