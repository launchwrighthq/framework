# analytics

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/analytics` gives product analytics to a Launchwright project: tracked events,
hourly and daily rollups, realtime counters and presence on the cache, and server-side ad
pixels, and Google Analytics 4 in the page and on the server. Spec section 2.11.4 (`analytics` row)
describes it. The module is TS only.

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
| GA4 catalogue | `@launchwrighthq/analytics/ga4`: `defineGa4Event`, `ga4Events`, `checkGa4Params`, `ga4Registry`, `ga4Config`, `ga4Tags`, `ga4PublicSettings`, `readGa4Settings`, `ga4CspSources`, `ga4WebVitals` |
| GA4 server | token `GA4` (`Ga4Service`), drivers `measurement-protocol` and `fake` of kind `ga4`, `consentOf`, route `ga4.collect`, job `analytics.ga4.send`, command `lw analytics ga4 validate` |
| Browser | `@launchwrighthq/analytics/browser`: `createConsentStore`, `initAnalytics`, `pageView`, `track`, `releaseAnalytics`, `whenAnalyticsReady`, `watchPageViews`, `createPixels`, `newEventId` |
| Components | `@launchwrighthq/analytics/react` and `@launchwrighthq/analytics/solid`: `Analytics`, `startAnalytics` |
| Testing | `@launchwrighthq/analytics/testing`: `pixelContract`, `contractEvent`, `FakePixelDriver`, `ga4Contract`, `contractGa4Request`, `FakeGa4Driver` |

The provider `analyticsProvider` needs the `db`, `cache` and `http` providers. `queue` and
`observe` are optional peers. `react` and `solid-js` are optional peers of the component subpaths.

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
- `presence.slots(tenantId, since)` gives the actor ids of each roster slot from the slot of `since`
  through the current slot, oldest first. `since` reaches back `presence.historyMs` at most.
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
| Consent | `createConsentStore({ defaults?, storage?, key?, cookie? })`, `googleConsent(state)`, `CONSENT_COOKIE`, `formatConsentCookie(state)` | Purposes `analytics` and `ads`, each `granted`, `denied` or `unset`. The choice lives in `localStorage` key `lw.consent`; a blocked storage keeps it for the page. The store mirrors the state to cookie `lw_consent` (see [Consent on the server](#consent-on-the-server)). `subscribe` tells each change once. `whenGranted(purpose, fn)` runs `fn` once. |
| GA4 | `initAnalytics({ measurementId, consent, campaign?, debug?, secretParams?, onError?, storage?, ... })` (the GA4 options are in [Google Analytics 4](#google-analytics-4)), `pageView(path, title?)`, `track(event, params)`, `setAnalyticsUser(id)`, `forgetAnalyticsUser()`, `redactAddress(address)`, `resetAnalytics()` | `dataLayer` and the `gtag` shim at once, `consent default` from the store, `config` with `send_page_view: false`. The tag script loads when `analytics` is granted; each change sends `consent update`. Every event names `send_to`. The address loses its fragment and the values of `t`, `token`, `code` and `secretParams`. The user id is kept in `lw.analytics.userId` for the next launch while `analytics` is granted; a denial removes it. `redactAddress` throws `analytics.ga4.invalid` for an address that is no URL, and `pageView` sends that to `onError`. A throw of `gtag` goes to `onError` and never into the app. |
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

## Google Analytics 4

GA4 has one event catalogue that the page and the server share, a mode that picks the transport of
each event, a server transport that joins the browser session, and a component that loads the tag
in a Partytown worker or on the main thread. The config section is `analytics.ga4`.

### Event catalogue

`@launchwrighthq/analytics/ga4` imports zod and the kernel error class only, so the page and the
server import it. It also exports `z`.

```ts
import { defineGa4Event, ga4Events, z } from '@launchwrighthq/analytics/ga4';

export const planChosen = defineGa4Event('plan_chosen', z.object({ plan: z.enum(['free', 'pro']) }), { via: 'client' });
export const purchase = ga4Events.purchase.with({ via: 'server' });
```

- `defineGa4Event(name, schema, { via? })` gives `{ name, schema, via, with({ via }) }` and
  registers it in `ga4Registry`. The last definition of a name wins.
- The definition throws `analytics.ga4.invalid` with `context.field` for a name that is not a
  letter followed by letters, digits and `_`, a name over 40 characters, a reserved prefix
  (`google_`, `ga_`, `firebase_`), a reserved name such as `session_start`, more than 25 params,
  and a param name over 40 characters.
- `checkGa4Params(event, params, { strict?, registry? })` runs before each send. It checks the
  params against the schema and refuses a string value over 100 characters. `page_location`,
  `page_referrer` and `page_title` take the GA4 limits of 1000, 420 and 300 characters.
- `ga4Events` holds the 15 recommended events: `page_view`, `login`, `sign_up`, `search`, `share`,
  `select_content`, `view_item`, `add_to_cart`, `begin_checkout`, `add_payment_info`, `purchase`,
  `refund`, `generate_lead`, `tutorial_begin`, `tutorial_complete`. The ecommerce events carry
  `items` (`ga4Item`). Each schema is strict: add a param with `.safeExtend`.
- `analytics.ga4.strict: true` refuses a name that no definition registered, with
  `analytics.ga4.unknown`.
- `GA4_LIMITS` holds the numbers: 40 characters per name, 25 params, 100 characters per value,
  200 items, 25 user properties, 25 events per request.

### Modes

`analytics.ga4.mode` picks the transport. Each event goes through one transport, because GA4 has
no event id dedupe and an event sent twice counts twice.

| Mode | Page script | Server `GA4.send` | `via` of an event without one |
|---|---|---|---|
| `client` | gtag | Off. A definition with `via: 'server'` fails boot with `analytics.ga4.via`. | `client` |
| `server` | None. The page posts to the collect route. | On | `server` |
| `hybrid` (default) | gtag | On | `client` |

`analytics.ga4.events.<name>.via` overrides the `via` of one definition. A page call of a
`server` event throws `analytics.ga4.via` in development and goes to `onError` in production. A
server send of a `client` event throws `analytics.ga4.via` too.

### Server transport

`app.get(GA4).send(events, context)` sends one or more events of one visitor. An event is
`{ name, params?, at? }`, where `name` is a string or a `Ga4Event`.

| Request field | Source |
|---|---|
| `client_id` | `context.clientId`, else the `_ga` cookie of `context.request` (`GA1.1.<a>.<b>` gives `<a>.<b>`), else cookie `lw_cid` (signed or unsigned). With none, the send throws `analytics.ga4.client_id`. |
| `session_id` | The `_ga_<stream id>` cookie of each tag, in the `GS1` and `GS2` formats. Without it, the event joins no session. |
| `user_id` | `context.userId`, raw. The page sets the same id with `setAnalyticsUser`. |
| `user_properties` | `context.userProperties`, 25 at most. |
| `consent` | `context.consent`, else cookie `lw_consent`, else `analytics.ga4.consentDefault`. |
| `timestamp_micros` | `at`, default now. An event older than 72 hours throws `analytics.ga4.too_old`. |
| `engagement_time_msec` | `1` when the event has a session and no value of its own. |
| `ip_override`, `user_agent` | `context.ip`, and `context.userAgent` or the `user-agent` header. |

- One request carries 25 events at most. A longer list goes in several requests.
- The send goes to each `ga4` tag of the surface that has an `apiSecret`, with that secret. The
  surface is `context.surface`, else the surface of the `_ga_<stream>` cookie. A send with no
  surface throws `analytics.ga4.surface`, except when one tag covers every surface.
- With the `queue` module, `send` queues job `analytics.ga4.send` per request, in `context.tx`
  when it is given. The job retries no answer and a 5xx answer. Without the queue, `send` posts at
  once with `analytics.ga4.timeoutMs`.
- The result is `{ ok, retry, status, queued, results, skipped? }`. `results` has one entry per
  tag. A send that reaches no tag with an `apiSecret` returns `{ skipped: 'no_tag' }` and counts
  `analytics_ga4_skipped_total{reason="no_tag"}`.
- `check(events, context)` runs the checks of `send` and sends nothing, so a caller can refuse a
  request before it writes state.
- In `server` mode, boot fails with `analytics.ga4.secret` when no `ga4` tag has an `apiSecret`.
- With `analytics.ga4.validate` true, the driver asks `/debug/mp/collect` first. A validation
  message throws `analytics.ga4.invalid` with its text. Absent, the server validates when the env
  is `local` or `test`.
- The session number is not sent. The Measurement Protocol has no field for it.

`lw analytics ga4 validate [--event <name>] [--params <json>] [--json]` sends one catalogue event
(default `page_view`) to the validation endpoint of each tag with an `apiSecret`. It prints each
validation message and exits 1 on one. It sends nothing to the real collect endpoint.

| Driver | Config | Behavior |
|---|---|---|
| `measurement-protocol` | `endpoint` (default `analytics.ga4.endpoint`), `timeoutMs`, `apiSecret` | `POST <endpoint>/mp/collect?measurement_id=..&api_secret=..` through `providerRequest`. `https://region1.google-analytics.com` keeps EU traffic in the EU. |
| `fake` | `apiSecret`, `status` (default 204), `messages` | Sends nothing. `sent` keeps each request, `validated` each validation request. |

`apiSecret` of the driver config is the secret of the tag `default`, the short form
`measurementId`. Map `GA4_API_SECRET` to `analytics.ga4.drivers['measurement-protocol'].apiSecret`.

### Consent on the server

The consent store writes cookie `lw_consent` on each change: `a:<g|d|u>,d:<g|d|u>` for analytics
and ads, `Path=/`, `SameSite=Lax`, `Secure` on HTTPS, 13 months. `reset()` deletes it.
`consentOf(request)` reads it, and gives undefined when the request has no such cookie.

| State | Server send |
|---|---|
| `analytics` granted | Sent. `consent.ad_user_data` and `consent.ad_personalization` follow `ads`. |
| `analytics` denied or unset | Not sent. `send` returns `{ skipped: 'consent' }` and counts `analytics_ga4_skipped_total{reason="consent"}` through `observe` when the app has it. |

`analytics.ga4.consentDefault` (`denied`) is the state of a visitor with no cookie.

### Server mode and the collect route

In `server` and `hybrid` modes with a tag, boot adds the route `ga4.collect` at
`analytics.ga4.server.collectPath` (default `/v1/analytics/collect`).

- The body is JSON, `{ surface?, user_id?, events: [{ name, params?, at? }] }`, with 1 to 25
  events. `at` is Unix milliseconds. The origin check of `http` needs `application/json`.
- Each client gets `analytics.ga4.server.ratePerMinute` (120) requests a minute, in the
  `ratelimit` store when the app has one.
- The route takes the client id of `_ga`, else of `lw_cid`, else makes one. Cookie `lw_cid` holds
  `<10 digits>.<Unix seconds>.<signature>` (2 years, `HttpOnly`, `Secure`, `SameSite=Lax`). The
  signature is an HMAC-SHA256 with a key from the first `apiSecret` of the sending tags, in sort order.
  The route sets a signed cookie when the request has none.
- Only the client id of a signed `lw_cid` opens or joins the cache session: key
  `analytics:ga4:session:<cid>`, 30 minutes after the last event. Every replica reads the same
  key, so two replicas agree on `session_id`. One replica starts a session (key
  `analytics:ga4:session-start:<cid>`, 5 seconds), and the others wait for it. Key
  `analytics:ga4:sessions:<cid>` counts the sessions for 30 days after the last session start.
- A new client id sends its first session with no cache write. An unsigned or forged `lw_cid` and
  a `_ga` client id send no session and write no cache key. Every check runs before a cache write.
- A signed-in request that sends `user_id` must send the id of its actor, else 400 with field
  `user_id`. A bad `page_location` answers 400 with field `events.<i>.params.page_location`.
- It redacts `page_location` with `redactAddress` and sends through `GA4`. It answers 204, also
  when consent skips the send, and 400 `{ error: { code, message, field } }` to a bad request.
- Without an analytics grant (cookie `lw_consent`, else `analytics.ga4.consentDefault`), it checks
  the events and sends nothing. It sets no `lw_cid` cookie and writes no cache session.

### Loader and start

`initAnalytics` takes these options besides the ones of the browser table:

| Option | Values | Behavior |
|---|---|---|
| `tags` | `[{ measurementId, kind?, campaign?, events? }]` | The tags of this surface. Replaces `measurementId`. |
| `loader` | `worker`, `main` (default), `off` | `worker` runs gtag in Partytown 1.0.6 and forwards `gtag` only. `main` appends the `async` script. `off` loads no script and reports `analytics.ga4.off` once in development. |
| `start` | `consent` (default), `idle`, `signal` | When the tag network starts, after the `analytics` grant. |
| `startCeilingMs` | 8000 | The latest start of `signal`. |
| `transport` | `gtag`, `server` | `server` loads no Google script and posts JSON to `collectPath`. Default `server` in `server` mode. |
| `mode`, `events`, `strict`, `vitals`, `serverContainerUrl`, `surface`, `collectPath` | | The values of `analytics.ga4`. The component reads them from the page. |
| `dev` | `import.meta.env.DEV` | Throw a catalogue or routing error. Else it goes to `onError`. |
| `partytownLib` | `/~partytown/` | The folder of the Partytown library. |
| `timers`, `beacon`, `fetch`, `webVitals` | | Injected for tests. |

A direct call with no `loader` and no `start` keeps the main thread and the consent start.

- `worker`: the page sets `window.partytown = { forward: ['gtag'], lib: '/~partytown/', debug: false }`,
  merges an existing `forward` list, and loads `/~partytown/partytown.js` as a normal script. The
  tag script gets type `text/partytown`, and the loader sends `ptupdate`. The `dataLayer` calls
  before the start reach the worker through the `gtag` forward. `partytownLib` of `build` copies
  the library.
- `idle`: the start waits for `requestIdleCallback` with a 4000 ms timeout (`IDLE_TIMEOUT_MS`), or
  2000 ms (`IDLE_FALLBACK_MS`) without it.
- `signal`: the start waits for `releaseAnalytics()` or `startCeilingMs`. A page with a hero video
  calls it at the first frame. A call before `initAnalytics` counts.
- The `dataLayer` queue and the `config` calls install at once, so no call before the start is
  lost.
- `whenAnalyticsReady()` resolves with the client id of the `_ga` cookie, or with `''` after
  20000 ms (`READY_TIMEOUT_MS`).

### Several tags

`analytics.ga4.tags` maps a tag name to its config. `analytics.ga4.measurementId` is the short form
of one tag named `default` on every surface. Setting both fails boot with key `analytics.ga4.tags`.

```ts
analytics: {
  ga4: {
    mode: 'hybrid',
    tags: {
      web: { measurementId: 'G-WEB1234567', surfaces: ['web'], apiSecret: env.GA4_API_SECRET, loader: 'worker' },
      mini: { measurementId: 'G-MINI123456', surfaces: ['mini'], apiSecret: env.GA4_MINI_API_SECRET, loader: 'main', campaign: { source: 'telegram', medium: 'miniapp' } },
      ads: { measurementId: 'AW-123456789', surfaces: ['web'], kind: 'ads' },
    },
  },
},
```

| Tag key | Default | Meaning |
|---|---|---|
| `measurementId` | required | `G-...` for a GA4 stream, `AW-...` for a Google Ads tag. |
| `surfaces` | `['web', 'mini']` | The surfaces of the tag. |
| `kind` | `ga4` | `ga4` or `ads`. It must match the id. An `ads` tag gets its `config` call and no GA4 event. |
| `apiSecret` | none | The Measurement Protocol secret. A `ga4` tag without one gets no server send. |
| `loader` | `analytics.ga4.loader.<surface>` | The loader of its surfaces. Two loaders on one surface fail boot with key `analytics.ga4.tags.<name>.loader`. |
| `campaign` | none | `{ source?, medium?, name? }` of the first `config` call. |
| `events` | every event | The event names that go to this tag only. |

- The page loads gtag.js once, with the first tag of its surface. Each tag gets its own `config`
  call. An event names `send_to` with the GA4 tags of the surface that take it.
- The server sends one request per `ga4` tag of the surface, with its own secret, and reads the
  session from the `_ga_<stream>` cookie of each tag.
- Register adds the public settings to the client settings of each page (part `ga4`):
  `measurementId`, `mode`, `start`, `startCeilingMs`, `vitals`, `strict`, `events`,
  `serverContainerUrl`, `collectPath` and per surface the loader and the tags without `apiSecret`.
  `readGa4Settings()` reads them in the page.

### Component

```tsx
import { createConsentStore } from '@launchwrighthq/analytics/browser';
import { Analytics } from '@launchwrighthq/analytics/solid';

const consent = createConsentStore();

export default function Root(props) {
  return (
    <>
      <Analytics consent={consent} />
      {props.children}
    </>
  );
}
```

- `<Analytics>` of `/react` and `/solid` reads the GA4 settings of its surface from the page
  payload. The surface is `mini` when the payload marks a Mini App page, else `web`. Props go over
  the settings, for tests and for an app without the `client` module.
- It starts the tracker in its first render. `startAnalytics(props)` starts it at module scope.
- It sends one `page_view` for the first screen and one per client router navigation, with the
  redacted address and the page title, 100 ms (`NAVIGATION_SETTLE_MS`) after the navigation. It
  never sends one address twice in a row. The router watch wraps `history.pushState`,
  `replaceState` and `popstate`.
- `userId` is a string (set it), `null` (sign-out, forget it) or a store `{ get, subscribe }`. A
  Solid app passes a store, because a Solid component runs once.
- It renders no element, and it does nothing during a server render.

### CSP sources

`ga4CspSources(cfg, { surface?, allowEval? })` gives `{ script, worker, connect, img }` for
`documentCsp` of `http`. `cfg` is a parsed `analytics.ga4`, its public settings or the settings of
one page.

| Mode and loader | Sources |
|---|---|
| `client` or `hybrid`, `main` | `script`: `https://www.googletagmanager.com/gtag/`, the gtag.js scripts only, so a Tag Manager container (`gtm.js`) of any account does not load. `connect` and `img`: `https://*.google-analytics.com`, `https://*.analytics.google.com`, `https://www.googletagmanager.com`. |
| `client` or `hybrid`, `worker` | The `main` sources, `worker`: `'self'` and `blob:`. `'unsafe-eval'` in `script` only with `allowEval` true. |
| `server`, loader `off`, a surface with no tag | None. |

Without `surface`, the result is the union of both surfaces. The origin of `serverContainerUrl`
goes into `connect`. An `ads` tag gets the GA4 sources only.

```ts
app.instance(WEB_DOCUMENT_HEADERS, (html) => ({ 'content-security-policy': documentCsp(html, ga4CspSources(cfg.ga4)) }));
```

### Web vitals

With `vitals: true`, the page loads web-vitals 6.2.3 after the start and sends one `web_vitals`
event per metric (LCP, INP, CLS, FCP, TTFB) with `metric_name`, `value`, `rating`, `metric_id` and
`navigation_type`. The event goes through the transport of the mode. `ga4WebVitals` is its
definition, so `strict` mode accepts it. The default is off.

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
| `presence.historyMs` | `1800000` | How far back `presence.slots` reads, and how long the cache keeps a roster slot. |
| `counters.windows` | `['minute','hour','day']` | The windows of `counters.incr`. |
| `counters.keep` | `48` | The windows of each length that the cache keeps. |
| `pixels.default` | `fake` | The driver of `AD_PIXELS.driver()`. |
| `pixels.drivers.<name>` | `{}` | The config of each pixel driver. `send` uses every name here. |
| `pixels.dedupeTtlMs` | `172800000` | How long an event id that a driver took is remembered. |
| `stats.cron` | `null` | With `queue`: the cron of job `analytics.stats`. Null: not scheduled. |
| `stats.snapshotsCron` | `null` | With `queue`: the cron of job `analytics.snapshots`. Null: not scheduled. |
| `ga4.measurementId` | none | The short form: one GA4 tag named `default` on every surface. Not with `ga4.tags`. |
| `ga4.tags.<name>` | none | The named tags, each `{ measurementId, surfaces, kind, apiSecret, loader, campaign, events }`. |
| `ga4.mode` | `hybrid` | `client`, `server` or `hybrid`: the transport of each event. |
| `ga4.loader.web` | `worker` | Where gtag.js runs on the web surface: `worker`, `main` or `off`. |
| `ga4.loader.mini` | `main` | Where gtag.js runs in the Mini App: `worker`, `main` or `off`. |
| `ga4.start` | `idle` | When the tag network starts: `consent`, `idle` or `signal`. |
| `ga4.startCeilingMs` | `8000` | The latest start of `signal`, in milliseconds. |
| `ga4.vitals` | `false` | Send the web vitals as `web_vitals` events. |
| `ga4.strict` | `false` | Refuse a GA4 event name without a definition. |
| `ga4.events.<name>` | `{}` | `{ via }`: the transport of one event, over its definition. |
| `ga4.consentDefault` | `denied` | The consent state of a visitor with no `lw_consent` cookie. |
| `ga4.allowEval` | `false` | Add `'unsafe-eval'` to the script sources of the worker loader. The directive covers the whole document, so a script that an HTML injection adds can then call `eval` on the main thread too. Only the Partytown worker needs it. |
| `ga4.serverContainerUrl` | none | The HTTPS address of a server-side tag container that gtag sends to. |
| `ga4.validate` | env `local` or `test` | Ask the GA4 validation endpoint before each server send. |
| `ga4.timeoutMs` | `5000` | The timeout of a server send. |
| `ga4.endpoint` | `https://www.google-analytics.com` | The Measurement Protocol origin. |
| `ga4.default` | `fake` | The ga4 driver: `measurement-protocol` or `fake`. |
| `ga4.drivers.<name>` | `{}` | The config of each ga4 driver. |
| `ga4.server.collectPath` | `/v1/analytics/collect` | The path of the collect route. |
| `ga4.server.ratePerMinute` | `120` | Collect requests per client and minute. |

Pixel driver keys:

| Driver | Required | Optional |
|---|---|---|
| `meta-capi` | `pixelId`, `accessToken` | `apiVersion` (`v21.0`), `testCode`, `actionSource` (`website`), `names`, `endpoint` |
| `google` | `measurementId`, `apiSecret` | `names`, `endpoint` |
| `tiktok` | `pixelCode`, `accessToken` | `apiVersion` (`v1.3`), `testCode`, `names`, `endpoint` |
| `fake` | none | `names`, `statuses` (HTTP status by event id) |

The ga4 driver keys are in [Server transport](#server-transport).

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
drivers run the `pixel` contract suite against them and never open a socket. The
`measurement-protocol` driver runs the `ga4` contract suite (`ga4Contract`) on
`fixtures/ga4/*.json` and `fixtures/contract/ga4.cases.json`. A test of a project boots with
`analytics.ga4.default: 'fake'` and reads `FakeGa4Driver.sent`.

## Links

- Reference: [analytics](../../docs/site/reference/modules/analytics.md).
- Guide: [Analytics](../../docs/site/payments-growth/analytics.md).
