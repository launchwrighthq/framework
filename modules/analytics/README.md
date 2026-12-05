# analytics

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/analytics` gives product analytics to a Launchwright project: tracked events,
hourly and daily rollups, realtime counters and presence on the cache, and server-side ad
pixels. Spec section 2.11.4 (`analytics` row) describes it. The module is TS only.

| Part | Exports |
|---|---|
| Service | token `ANALYTICS` (`Analytics`), `AnalyticsService` |
| Events | `defineTrackedEvent`, `track`, table `analyticsEvents` |
| Rollups | `rollup`, `series`, `rollupJob` (`analytics.rollup`), table `analyticsRollups` |
| Rollup engine | token `STATS` (`RollupEngine`), `statRow`, `eventsSource`, token `SNAPSHOTS` (`SnapshotStore`), tables `analyticsStatBuckets`, `analyticsDirtyHours`, `analyticsRollupState`, `analyticsSnapshots` |
| Realtime | `presence` (`CachePresence`), `counters` (`CacheCounters`) |
| Account merges | `analyticsFoldHook`, `moveEvents`, `foldPayload`, job `analytics.fold` |
| Upgrade | `dropEmptyExposures` (the A/B table of v0.1) |
| Ad pixels | token `AD_PIXELS` (`AdPixelManager`), drivers `meta-capi`, `google`, `tiktok`, `fake` |
| Browser | `@launchwrighthq/analytics/browser`: `createConsentStore`, `initAnalytics`, `pageView`, `track`, `createPixels`, `newEventId` |
| Testing | `@launchwrighthq/analytics/testing`: `pixelContract`, `contractEvent`, `FakePixelDriver` |

The provider `analyticsProvider` needs the `db` and `cache` providers.

## Events

`track(name, props, actor, at?)` writes one row to `analytics_events` in the tenant of the actor.
The name is lower case words joined by `.`, `:` or `-`, for example `checkout.completed`. The props
are a JSON object of `analytics.maxPropsBytes` at most. `at` defaults to now.

`defineTrackedEvent(name, schema, { dims })` registers a zod schema for one name. `track` then
checks the props against it and stores the parsed props. A bad prop throws
`analytics.event.invalid`. With `analytics.strict: true`, a name without a definition throws
`analytics.event.unknown`. This function is local to analytics. It is not the kernel `defineEvent`.

The table has the index `(tenant_id, name, at)` and the primary key `(id, at)`. It has no other
unique constraint, so a project can make it a range partition on `at` in a hand-written migration.

## Rollups

`rollup(from, to, bucket)` counts the events of `[from, to)` per tenant, name, bucket (`hour` or
`day`, in UTC) and dims. It widens the range to whole buckets. Each event name gets a total row
per bucket with `dims` `{}`. The `dims` of an event definition name the props that also split the
count, for example `dims: ['plan']`. Such an event also gets one row per value. A total never sums
dim rows, so a process that rolls up without the definition cannot count an event twice.

The write is an upsert on `(tenant_id, name, bucket, bucket_start, dims_hash)` that sets the count.
So a second run over the same range gives the same rows, and a late event fixes its bucket on the
next run. `series({ tenantId, name, bucket, from, to, dims? })` reads the counts per bucket: the
total rows without `dims`, or the sum of the dim rows that hold `dims`.

The `queue` module is not merged yet. `rollupJob` is `{ kind: 'analytics.rollup', schema, handle }`.
`handle(payload, container)` runs one rollup. Without `from`, it starts at the previous bucket.
Without `to`, it ends now. So a run each hour with `{}` also completes the hour that closed.

## Rollup engine

`STATS` (`RollupEngine`, v0.2 spec 2.14) keeps counts of any registered source current, with
dirty hours and backfill.

```ts
const stats = app.get(STATS);
stats.register({
  key: 'orders',
  version: 1,
  dims: ['plan'],
  measures: ['paid', 'revenue'],
  rows: (db, w) => db.select(statRow({ tenantId: orders.tenantId, at: orders.paidAt, measure: 'paid', dims: [orders.plan] })).from(orders).where(and(gte(orders.paidAt, w.from), lt(orders.paidAt, w.to))),
  first: async (db) => (await db.select({ at: min(orders.paidAt) }).from(orders))[0]?.at ?? null,
});
stats.register(eventsSource('events', { names: ['page.view'] })); // a ready source on analytics_events
await stats.run('orders');
await stats.markDirty('orders', [refundedOrder.paidAt], { db: tx }); // a late write to an old hour
await stats.read({ source: 'orders', measure: 'paid', tenantId, from, to, grain: 'day', groupBy: ['plan'] });
```

- A source answers rows of `(tenant_id, hour, measure, d1, d2, d3, d4, value)` for a window;
  `statRow` builds them. At most 4 dims. The buckets are `analytics_stat_buckets`, one row per
  tenant, metric `<key>.<measure>`, UTC hour and dims.
- `run(key)` is one transaction. It counts again the trailing `trailingHours` (default 48) up to
  now, every hour with a fresh mark in `analytics_dirty_hours`, and then backfills
  `backfillDays` (default 7) before the covered range until it reaches `first()`. The state per
  source is `analytics_rollup_state` (`covered_from`, `covered_to`, `complete`, last rows and ms).
  A new `version` deletes the buckets of the source and counts the history again.
- `markDirty(key, moments, { untilMs?, db? })` marks the hours older than the trailing window.
  A mark written again moves `marked_at` forward, so a run that read the old mark leaves the new
  one fresh. A counted mark past `until` is deleted.
- `read(query)` rounds the range to whole hours, takes the buckets where the state covers it and
  counts the rest live from `rows`. `where` filters and `groupBy` splits by dim name. One point per
  `hour` or `day` (default).
- `runAll()` runs every source. A failed source does not stop the others; the call then throws
  `analytics.stats.failed` with the source keys.

`SNAPSHOTS` (`SnapshotStore`) keeps answers that no bucket holds, such as a top list, in
`analytics_snapshots`: `register({ key, ranges, everyMs, everyMsFor?, compute })`, `get(key,
range)` (the stored value, or one computed now), `read(key, range)` (null when older than three
cadences) and `refresh(budgetMs?)` (the due ones, oldest first; failures throw
`analytics.snapshot.failed` after the others ran).

With the `queue` module, `analytics.stats.cron` schedules job `analytics.stats` (`runAll`) and
`analytics.stats.snapshotsCron` schedules job `analytics.snapshots` (`refresh`). Both are null by
default, so nothing is scheduled.

## Presence and counters

Both use the cache driver `analytics.cache`, or the default driver of the `cache` module. A cache
outage gives a miss, never an error.

- `presence.beat(actor, meta?, ttlMs?)` marks the actor online for `ttlMs` (default
  `presence.slotMs`, at most `presence.maxTtlMs`). It returns false when the cache keeps nothing.
- `presence.online(tenantId)` gives the actors whose last beat has not expired, with their meta.
  `presence.count(tenantId)` gives the number. `presence.leave(actor)` removes the actor at once.
- `counters.incr(name, { tenantId?, by? })` adds to the window of each length in
  `counters.windows` (`minute`, `hour`, `day`, in UTC). `counters.get(name, window)` and
  `counters.series(name, window, size)` read them. The cache keeps `counters.keep` windows.

The cache has no list command. So presence keeps a roster per tenant and time slot: an `incr`
gives each new actor of a slot an index. `online` reads the slots of the last `maxTtlMs`. Every
write is one `set` or one `incr`, so two processes never overwrite each other. One `online` call
costs about one cache read per slot, per roster entry and per actor.

## Browser: GA4, consent and pixels

`@launchwrighthq/analytics/browser` (submodule `browser`, v0.2 spec 2.13) runs in the page. It
imports no Node module and no kernel code.

| Part | Exports | Behavior |
|---|---|---|
| Consent | `createConsentStore({ defaults?, storage?, key? })`, `googleConsent(state)` | Purposes `analytics` and `ads`, each `granted`, `denied` or `unset`. The choice lives in `localStorage` key `lw.consent`; a blocked storage keeps it for the page. `subscribe` tells each change once. `whenGranted(purpose, fn)` runs `fn` once. |
| GA4 | `initAnalytics({ measurementId, consent, campaign?, debug?, secretParams?, onError?, storage? })`, `pageView(path, title?)`, `track(event, params)`, `setAnalyticsUser(id)`, `forgetAnalyticsUser()`, `redactAddress(address)`, `resetAnalytics()` | `dataLayer` and the `gtag` shim at once, `consent default` from the store, `config` with `send_page_view: false`. The tag script loads when `analytics` is granted; each change sends `consent update`. Every event names `send_to`. The address loses its fragment and the values of `t`, `token`, `code` and `secretParams`. The user id is kept in `lw.analytics.userId` for the next launch. A throw of `gtag` goes to `onError` and never into the app. |
| Pixels | `createPixels({ consent, meta?, tiktok?, google?, names?, storage?, onError? })`, `newEventId()` | `conversion({ eventId, name, value?, currency?, contentIds? })` fires once per `eventId` (kept in `sessionStorage` key `lw.pixels.fired`): Meta `trackSingle` with `eventID`, TikTok `ttq.instance(code).track` with `event_id`, Google Ads `conversion` with `transaction_id`. No script loads before `ads` is granted; a waiting conversion fires at the grant. Each loaded pixel gets the state of the store and every change: the ads tag `consent default` and `consent update` from `googleConsent`, Meta `fbq('consent', 'grant' or 'revoke')`, TikTok `grantConsent()` or `revokeConsent()`. After a revoke, a new conversion waits for the next grant. |

One conversion has one `eventId`. Send the same id to the server with `AD_PIXELS.send({ eventId })`,
so Meta CAPI, the TikTok Events API and GA4 count the browser event and the server event once.

```ts
import { createConsentStore, createPixels, initAnalytics, newEventId, pageView } from '@launchwrighthq/analytics/browser';

const consent = createConsentStore();
initAnalytics({ measurementId: 'G-ABC123', consent });
pageView('/pricing', 'Pricing');
const pixels = createPixels({ consent, meta: ['123456789012345'], tiktok: ['CABCDEFGHIJ1234567890'] });
const eventId = pixels.conversion({ eventId: newEventId(), name: 'Purchase', value: 9, currency: 'EUR' });
await api.post('/v1/orders', { plan: 'pro', eventId });
consent.set({ analytics: 'granted', ads: 'granted' });
```

## Account merges

When `auth` binds `ACCOUNT_FOLD_HOOKS` of `db`, boot registers the fold hook of `analytics`
(order 70, v0.2 spec 2.3). `queue` is an optional peer.

- A merge moves the events of the folded user to the kept user. With the `queue` module, the hook
  queues job `analytics.fold` (`foldJob`, payload `{ tenantId, from, into }`) in the merge
  transaction, so a large events table does not hold the merge. Without it, the hook moves the
  events in the merge transaction.
- A sign-in moves the events of the visitor (actor id = the visitor id) to the user at once.
- The hook never refuses a merge and gives no keeper weight. A second run moves nothing more.

`analyticsFoldHook(opts)` and `moveEvents(db, payload)` are exported for a project that binds its
own registry.

## The end of experiments

A/B tests moved to the `abtests` module (v0.2 spec 2.4). The service `experiment`, `results`,
`listExperiments`, `hashBucket`, `pickWeighted` and the table `analytics.exposures` are gone.
`hashBucket` and `pickWeighted` are in `config` now.

`lw upgrade` to 0.2.0 runs the backfill `ts/upgrades/0.2.0.mts` once per database. It drops
`analytics_exposures` only when the table holds no row. A table with rows stops the upgrade with
`analytics.exposures.not_empty` and the row count: copy the rows to `abtests_events` first.
`dropEmptyExposures(db)` is the same step for a project that runs it by hand.

## Ad pixels

`AD_PIXELS.send(event)` sends one server event to every driver in `analytics.pixels.drivers`, or to
the drivers that `send(event, only)` names. Every driver prepares the event first, so an event that
one driver refuses goes to none. A driver that took an event id is not sent the same id again for
`pixels.dedupeTtlMs`. A send never throws for an answer of the network. It gives
`{ driver, eventId, ok, retry, status, error? }`.

| Driver | API | Secret | User data |
|---|---|---|---|
| `meta-capi` | Meta Conversions API, `POST /<apiVersion>/<pixelId>/events` | `accessToken` in the body | `em`, `ph`, `external_id` as SHA-256; `fbc` and `fbp` |
| `google` | GA4 Measurement Protocol, `POST /mp/collect` | `apiSecret` in the URL query (Google's rule) | `sha256_email_address`, `sha256_phone_number`; `user_id` as SHA-256 |
| `tiktok` | TikTok Events API, `POST /open_api/<apiVersion>/event/track/` | `accessToken` in the `Access-Token` header | `email`, `phone`, `external_id` as SHA-256; `ttclid` and `ttp` |
| `fake` | none | none | records each request in `sent` |

The drivers hash the email trimmed and lower case. Meta hashes the phone as digits. TikTok and
Google hash it in E.164 form (`+` and digits). `event_id` is the dedupe key that the browser pixel
sends too. Google has no event id dedupe, so `google` sends it as the param `event_id`, and as
`transaction_id` for an event with a value. The `names` map of a driver turns a project name into
the network name, for example `{ purchase: 'CompletePayment' }` for TikTok.

## Config keys

Section `analytics`:

| Key | Default | Meaning |
|---|---|---|
| `strict` | `false` | Refuse an event name without a definition. |
| `maxPropsBytes` | `16384` | The largest props object, as JSON. |
| `cache` | default driver | The cache driver for presence, counters and pixel dedupe. An unknown name fails boot with key `analytics.cache`. |
| `presence.slotMs` | `60000` | The length of one roster slot. |
| `presence.maxTtlMs` | `300000` | The longest beat TTL. |
| `counters.windows` | `['minute','hour','day']` | The windows of `counters.incr`. |
| `counters.keep` | `48` | The windows of each length that the cache keeps. |
| `pixels.default` | `fake` | The driver of `AD_PIXELS.driver()`. |
| `pixels.drivers.<name>` | `{}` | The config of each pixel driver. `send` uses every name here. |
| `pixels.dedupeTtlMs` | `172800000` | How long an event id that a driver took is remembered. |
| `stats.cron` | `null` | With `queue`: the cron of job `analytics.stats`. Null: not scheduled. |
| `stats.snapshotsCron` | `null` | With `queue`: the cron of job `analytics.snapshots`. Null: not scheduled. |

Pixel driver keys:

| Driver | Required | Optional |
|---|---|---|
| `meta-capi` | `pixelId`, `accessToken` | `apiVersion` (`v21.0`), `testCode`, `actionSource` (`website`), `names`, `endpoint` |
| `google` | `measurementId`, `apiSecret` | `names`, `endpoint` |
| `tiktok` | `pixelCode`, `accessToken` | `apiVersion` (`v1.3`), `testCode`, `names`, `endpoint` |
| `fake` | none | `names`, `statuses` (HTTP status by event id) |

Boot builds every pixel driver in the config. A missing key fails `app.boot()` with `BootError`
that names it, for example `analytics.pixels.drivers.meta-capi.pixelId`, and the env file.

## Example

```ts
import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { createApp, z } from '@launchwrighthq/kernel';
import { AD_PIXELS, ANALYTICS, analyticsProvider } from '@launchwrighthq/analytics';

const app = createApp({
  providers: [dbProvider, cacheProvider, analyticsProvider],
  config: {
    db: { url: 'postgresql://lw:lw@127.0.0.1:5432/app' },
    cache: { default: 'redis', drivers: { redis: { url: 'redis://127.0.0.1:6379/0' } } },
    analytics: { pixels: { drivers: { 'meta-capi': { pixelId: '123456789012345', accessToken: '...' } } } },
  },
});
await app.boot();

const analytics = app.get(ANALYTICS);
const paid = analytics.defineTrackedEvent('order.paid', z.object({ plan: z.string(), amount: z.number() }), { dims: ['plan'] });
await paid.track({ plan: 'pro', amount: 9 }, actor);
await analytics.presence.beat(actor, { page: '/checkout' });
await analytics.counters.incr('orders', { tenantId: actor.tenantId });
await app.get(AD_PIXELS).send({ eventId: orderId, name: 'Purchase', at: new Date(), user: { email, externalId: actor.userId }, value: 9, currency: 'EUR' });
```

## User data

`analytics_events` holds the user or visitor id in `actor_id` and the `props` that the project
tracks. The framework tracks no personal value in `props`. A project that tracks one binds a
`USER_DATA` hook that wipes it. The rollups and the stat buckets hold counts only.

## Tests

```bash
pnpm --filter @launchwrighthq/analytics test       # PGlite, the fake cache, recorded HTTP fixtures
pnpm --filter @launchwrighthq/analytics typecheck
```

`fixtures/pixel/*.json` hold the recorded request and the answers of each network. The real
drivers run the `pixel` contract suite against them and never open a socket.

## Links

- Reference: [analytics](../../docs/site/reference/modules/analytics.md).
- Guide: [Analytics](../../docs/site/payments-growth/analytics.md).
