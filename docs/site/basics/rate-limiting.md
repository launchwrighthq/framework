---
title: Rate Limiting
sources:
  - modules/ratelimit/README.md
  - modules/ratelimit/ts/src/config.mts
  - modules/ratelimit/ts/src/provider.mts
  - modules/ratelimit/ts/src/services/limiter.mts
  - modules/ratelimit/ts/src/services/algorithm.mts
  - modules/ratelimit/ts/src/services/tenant-limiter.mts
  - modules/ratelimit/ts/src/http/middleware.mts
  - modules/ratelimit/ts/src/commands/ratelimit.command.mts
  - modules/ratelimit/ts/src/console/index.mts
  - modules/ratelimit/ts/src/console/services/ratelimit.page.tsx
  - modules/ratelimit/ts/src/services/rate-store.mts
  - modules/ratelimit/ts/src/services/quotas.mts
  - modules/ratelimit/ts/src/events.mts
  - modules/ratelimit/ts/src/testing/index.mts
  - modules/ratelimit/py/src/launchwright/ratelimit/jobs/sweep_job.py
  - modules/ratelimit/py/src/launchwright/ratelimit/services/quota_holder.py
  - contracts/events/ratelimit.json
  - modules/http/README.md
  - modules/http/ts/src/services/rate.mts
  - modules/http/ts/src/services/app.mts
  - modules/http/ts/src/services/rate-register.mts
  - modules/http/py/src/launchwright/http/services/rate_register.py
  - modules/api/README.md
  - playground/launchwright.config.ts
synced:
  commit: e1eef5e35
  hash: sha256:64663ef0b2915a1ca56aba5a705385a16ede30d52afd28295ce1be81425cc79b
---

# Rate Limiting

- [Introduction](#introduction)
- [Inline Rates](#inline-rates)
- [Adding the Module](#adding-the-module)
  - [Choosing a Store](#choosing-a-store)
- [Named Policies](#named-policies)
  - [Policy Options](#policy-options)
  - [Algorithms](#algorithms)
- [Keys and Subjects](#keys-and-subjects)
- [Limiting a Route](#limiting-a-route)
- [Limiting in Code](#limiting-in-code)
  - [Refunds and Reservations](#refunds-and-reservations)
  - [Counts per Tenant](#counts-per-tenant)
- [Daily Quotas](#daily-quotas)
  - [Quotas in Python](#quotas-in-python)
- [Limiting an Endpoint](#limiting-an-endpoint)
- [When the Store Fails](#when-the-store-fails)
- [Inspecting Policies](#inspecting-policies)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A rate limit stops one caller from using more than its share. The `ratelimit` module gives every
module one way to do it. You name your policies in config, and routes, endpoints and code refer to
a policy by its name. A refused HTTP request answers 429 with `Retry-After` and the
`X-RateLimit-*` headers. The `http`, `api`, `auth`, `abuse` and `telegram` modules use the same
module, so one store holds all counters, and every replica of the app sees the same count. This page
limits the writes of the `podcasts` API.

## Inline Rates {#inline-rates}

The quickest limit is a rate in the option of a route: `rateLimit: '60/min'`. The units are `s`,
`sec`, `second`, `m`, `min`, `minute`, `h`, `hour`, `d` and `day`. The unit `ms` is only for the `window` of a policy, never for an inline rate. A number before the unit
widens the window: `100/15m` is 100 requests in 15 minutes. The default key is the route and the
client address (`ctx.ip`):

```ts
r.api({ version: 'v1' }, (a) => {
  a.get('/episodes', episodes.listEpisodes, { rateLimit: '60/min' });
});
```

Every response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`, the end
of the window in epoch seconds. Over the limit, the answer is 429 with `Retry-After`. Without the
`ratelimit` module, the counter lives in `RATE_STORE` of `@launchwrighthq/http`, which is the memory
of one process by default. N replicas then allow N times the rate. With the module, the count lives
in the configured store, and all processes share it. The module also binds `RATE_STORE` to its
default store, so a hand-mounted `rateLimit()` and an inline rate of an `api` endpoint count there
too. A `RATE_STORE` that the project binds stays.

`buildHonoApp` keeps a rate register: the inline rates of the route tables, each `rateLimit()`
middleware that it mounts, and the inline rates of `api` endpoints and of config `api.rateLimit`.
In a deployed environment, a register that counts in process memory fails the build with
`kernel.driver.local` and names the first route. A store counts in memory when its `local` flag is
`true`, as `MemoryRateStore` sets it. Add the `ratelimit` module with a shared store, or bind
`RATE_STORE` to a shared store. An app with one replica can add `http.rate.memory` to
`kernel.allowLocalDrivers`. A container with no `RATE_STORE` throws `kernel.unbound`: no module
keeps a memory store of its own.

Your own middleware joins the register with `withInlineRates(middleware, () => [{ spec: '10/min' }])`.

Python runs the same check. `create_app` reads every `rate_limit()` dependency of the routes when
the app starts, before it serves, and raises `BootError('kernel.driver.local')` for a memory store
in a deployed environment. The allow entry is the same.

## Adding the Module {#adding-the-module}

Add `ratelimit` to the modules of the project and boot its provider. Config section `ratelimit`
holds the store and the policies:

```ts
// launchwright.config.ts
modules: {
  ratelimit: {
    store: 'redis',
    drivers: { redis: { url: process.env['REDIS_URL'] ?? '' } },
    policies: {
      'episodes.write': { limit: 30, window: '1m', by: ['user'] },
    },
  },
},
```

Boot builds every configured store. A missing key fails `app.boot()` with a `BootError` that names
the key, for example `ratelimit.drivers.redis.url`.

`lw add ratelimit` also writes an entry for each module that `ratelimit` requires and the project
does not hold yet: `http`, `cache` and `db`. The `http` and `cache` entries are `{}`. Keep them,
because they are the install record of those modules. An app takes its modules from the `modules`
of the config, and the closure of an app adds a required module only when the config lists it. A
config written by hand without `http` and `cache` still boots a TS app, because the `ratelimit`
provider requires only `kernel`. That app then has no `http` module to serve the `rateLimit:`
routes, and no `cache` module for the `cache` store.

### Choosing a Store {#choosing-a-store}

| Store | Counts in | Algorithms |
|---|---|---|
| `memory` | One process. Use it for local development. | All three. |
| `redis` | Redis, with one Lua script for each take. | All three. |
| `database` | The table `ratelimit_buckets`. It needs the `db` provider. | All three. |
| `cache` | The `cache` module, with `incr`. | `fixed-window` and `sliding-window`. |
| `fake` | Memory, with a record of calls. For tests. | All three. |

When you set no `store`, the default is `database` when the `db` provider is bound, else `memory`.
The `memory` store counts in one process, and a deployed environment refuses it with
`kernel.driver.local`. The `redis` and `database` stores hold one count for all
replicas. The `cache` store does so when its cache driver is shared. The `database` store deletes expired rows with the job `ratelimit.sweep`, which
runs under a leader lock when the `queue` module is installed. Set `policies.<name>.store` to put
one policy on another store.

## Named Policies {#named-policies}

A policy has a name, a limit, a window and a key. The name is any text, and a dot groups policies by
area, such as `auth.sign-in`. A policy can also be a rate string: `'episodes.read': '600/min'`.
The `podcasts` project has one policy for writes and one for uploads of one podcast:

```ts
policies: {
  'episodes.write': { limit: 30, window: '1m', by: ['user'] },
  'episodes.upload': { limit: 5, window: '1h', by: ['podcastId'] },
},
```

### Policy Options {#policy-options}

| Key | Default | Meaning |
|---|---|---|
| `limit` | required | Takes per window. For a token bucket, the refill per window. |
| `window` | required | `500ms`, `1s`, `1m`, `15m`, `1h`, `1d`, or a number of milliseconds. |
| `algorithm` | `fixed-window` | `fixed-window`, `sliding-window` or `token-bucket`. |
| `burst` | `limit` | The size of a token bucket. Only with `token-bucket`. |
| `by` | `['ip']` | The subject fields of the key, or a function `(subject) => string`. |
| `onStoreError` | `deny` for `auth.*`, else `allow` | The answer when the store fails. |
| `store` | `ratelimit.store` | The store of this policy. |
| `onMissing` | `throw` | What to do when a `by` field is missing: `throw` or `skip`. |
| `hash` | `false` | Keys the bucket by the SHA-256 of the subject, so no address or email sits in the store. |
| `anchor` | `clock` | `first-hit` starts a fixed window at the first take of a bucket. |
| `dynamic.limit`, `dynamic.window` | none | Keys of [dynamic config](../digging-deeper/dynamic-config.md) that set the limit and the window on each take. `dynamic.limit` can be a function `(subject) => key`, so one policy and one bucket serve subjects with different limits. |
| `dynamic.minLimit`, `dynamic.maxLimit` | `1`, `limit` | The clamps of the dynamic limit. With `minLimit: 0`, a value of 0 closes the policy. |

A bad policy fails boot with its key, for example `ratelimit.policies.p.burst`. The
[reference page](../reference/modules/ratelimit.md) lists every key.

### Algorithms {#algorithms}

| Algorithm | Rule |
|---|---|
| `fixed-window` | Passes while the count of the current window is below `limit`. The count goes to 0 at each window start. |
| `sliding-window` | Weighs the previous window by the time left in it, so a burst at a window edge does not pass twice. |
| `token-bucket` | The bucket holds `burst` tokens and gets `limit` tokens per window. A take needs one token. |

All three refuse a take without a change, so a caller that the limit refuses does not use up more of
the limit. A token bucket fits an API that allows bursts. The `cache` store cannot run it, and boot
refuses that pair with the key `ratelimit.policies.<name>.algorithm`.

## Keys and Subjects {#keys-and-subjects}

The `by` list names the fields of the subject. A bucket key is `rl:<policy>:<kind>:<subject>`, and
each field gives its value, joined with `:`. For a route, the subject comes from the request:

| Field | Value |
|---|---|
| a route parameter | The decoded parameter of the route, such as `podcastId`. |
| `ip` | The client address (`ctx.ip`). |
| `user`, `tenant`, `api-key` | From the actor of the request. |
| `bot` | The route parameter `bot`. |

A policy keyed by `user`, `tenant`, `api-key` or a function runs after the guards, so the actor is
known. `ip/64` keys an IPv6 address by its /64 network, because one host holds a whole /64 and
could take a new address for each request. An IPv4 address counts as itself.

A missing field never gives an empty part. All callers without the field would share one bucket, and
a proxy that stops sending the client address would refuse everyone. The take throws
`ratelimit.subject.missing` with the names of the missing fields. With `onMissing: 'skip'`, the
take passes with no count and logs `ratelimit.subject.skipped`.

> [!WARNING]
> A client address is only as good as `http.trustedProxies`. Behind a proxy with no trusted
> proxy list, every request has the address of the proxy, and one caller uses the limit of all.
> See [Requests and Responses](requests-responses.md#client-address-and-host).

## Limiting a Route {#limiting-a-route}

Set `rateLimit` on a group or a route to the name of a policy. The route option overrides the group
option:

```ts
r.api({ version: 'v1', auth: ['session', 'api-key'] }, (a) => {
  a.post('/episodes', episodes.createEpisode, { rateLimit: 'episodes.write' });
});
```

A name that is not a rate and that no policy has fails `buildHonoApp` with `http.rate.policy`, so a
typo never starts a server. The answer of a policy that refuses:

```text
HTTP/1.1 429 Too Many Requests
retry-after: 2
x-ratelimit-limit: 2
x-ratelimit-remaining: 0
x-ratelimit-reset: 1794639840

{"error":{"code":"ratelimit.limited","message":"Too many requests"}}
```

The values of `retry-after` and `x-ratelimit-reset` depend on the time of the request and are one
example. `Retry-After` is the wait before a take can pass, in whole seconds, at least 1. An inline rate
with the `ratelimit` module answers with the same body. An inline rate without the module answers
with the code `http.rate.limited`.

## Limiting in Code {#limiting-in-code}

`RATELIMIT` is the limiter. `take(name, subject)` charges the bucket of the subject and answers
`{ ok, policy, limit, remaining, resetAt, retryAfterMs }`. Use it for a limit that no route owns.
The upload service of `podcasts` allows five uploads an hour for each podcast:

```ts
import { HttpError } from '@launchwrighthq/http';
import { RATELIMIT } from '@launchwrighthq/ratelimit';

const take = await ctx.get(RATELIMIT).take('episodes.upload', { podcastId: input.podcastId });
if (!take.ok) {
  throw new HttpError(429, 'episodes.upload_limited', 'Too many uploads for this podcast.', {
    headers: { 'retry-after': String(Math.ceil(take.retryAfterMs / 1000)) },
  });
}
```

`resetAt` is the time of a full bucket in milliseconds since the epoch. `retryAfterMs` is 0 when
`ok` is true. `peek(name, subject)` answers the same without a take, and `reset` clears a bucket.
`take(name, subject, { cost: 3 })` charges more than one.

`take(name, subject, { limit: plan.uploadsPerHour })` and `peek` take the limit of one call, for
example from the plan of a customer. It replaces the limit of the policy, and the bucket stays the
same. A limit of 0, from the call or from dynamic config, refuses before the store, so a store outage
never opens a closed policy.

`take(name, subject, { tx })`, `peek` and `refund` with `{ tx }` run on a Drizzle transaction of
the caller, so a take rolls back with it. Only the `database` store can do this; another store
throws `ratelimit.store.capability`. In a transaction, a store failure throws, and `onStoreError`
does not apply. Python takes `conn=` on `take` and `peek`.

### Refunds and Reservations {#refunds-and-reservations}

`refund(take)` gives the cost back. A window takes it back only while it is still the window of the
take, so a refund never erases a take of a later window. A later request that no longer has the take
calls `refund(await limiter.peek(name, subject, { cost }))` with the cost of the take. The limiter
keeps no record of takes, so refund each take once. `reserve([{ policy, subject }])` takes
from each policy before work that can fail, such as a password check. When one policy refuses,
every take that passed goes back. `release(reservation)` gives the takes back after a success.

### Counts per Tenant {#counts-per-tenant}

A bucket belongs to no tenant unless its key names one. `tenantLimiter(limiter)` gives a view that
puts the [ambient tenant](../database/tables-tenancy.md#the-ambient-tenant) into each key. One email
then has one count per tenant, and a full bucket of one tenant refuses nobody in another:

```ts
import { RATELIMIT, rateLimitPolicy, tenantLimiter } from '@launchwrighthq/ratelimit';

const limiter = tenantLimiter(app.get(RATELIMIT));

await limiter.take('episodes.upload', { podcastId });
const middleware = rateLimitPolicy('episodes.upload', { limiter }); // the same count on a route
```

The key is `rl:<policy>:<kind>:tenant:<tenant id>:<subject>`. The view has `take`, `peek`, `reset`,
`refund`, `reserve`, `release`, `has`, `policy` and `route`. A call that names a subject throws
`db.tenant.missing` with no tenant.

The plain limiter takes one tenant by hand: the option `tenant` of `take`, `peek`, `reset` and of an
item of `reserve`. The quotas and Python have no view, so put the tenant into the subject there.

## Daily Quotas {#daily-quotas}

A quota counts per subject and local day. It holds a cost before a call and counts it only at a
commit, so a failed call uses no quota and an unclear call keeps its hold. The `podcasts` project
lets each show publish 20 episodes a day, inside a ceiling of 100 for its network:

```ts
ratelimit: {
  quotas: {
    'episodes.daily': { window: 'day', limit: 20, parent: 'episodes.network' },
    'episodes.network': { window: 'day', limit: { config: 'network_ceiling.episodes' } },
  },
},
```

| Key | Default | Meaning |
|---|---|---|
| `window` | required | `day`: the local day of the subject, from midnight to midnight in its time zone. |
| `limit` | required | A number, or `{ config: '<key>' }`, a key of dynamic config. |
| `parent` | none | A quota that each reserve of this quota also holds in. |
| `holdSeconds` | `3600` | The sweep settles a hold with no commit or release after this time. |

`QUOTAS` gives `reserve`, `commit`, `release`, `refund` and `usage`:

```ts
import { QUOTAS } from '@launchwrighthq/ratelimit';

const quotas = app.get(QUOTAS);
const held = await quotas.reserve([{ policy: 'episodes.daily', subject: showId, tz: 'Europe/Berlin', parentSubjects: { 'episodes.network': networkId } }], 'publish:' + episodeId);
if ('refused' in held) throw new Error(`Daily limit reached. Try again in ${held.retryAfterMs} ms.`);
await publish(episodeId);
await quotas.commit(held.id);
```

A reserve holds the cost in the window of each item and of each parent, in one statement. It
refuses when `used + held + cost` passes the limit of one window, and `retryAfterMs` runs to the
next local midnight of that window. `release(id)` drops the open holds, and a second commit
changes nothing. `usage(policy, subject)` gives `limit`, `used`, `held`, `remaining` and `resetAt`
of today. Both answers of `reserve` have `windows` with the same fields for each item and each parent,
so a page can show what is left without a second read.

`refund(id)` gives a committed reservation back, for example when an episode is taken down. It answers
`true` when something went back, and a second call changes nothing. `refund(id, { cost: 1, tx })`
gives a part back, never more than the committed cost. Each call with a `cost` is a refund of its own,
so run it in the transaction that records the reason. The refund lowers the day of the reserve.

`reserve`, `commit`, `release` and `refund` take the transaction of the caller in their last
argument, `{ tx }`. The holds then commit or roll back with the work of the caller:

```ts
await db.transaction(async (tx) => {
  const held = await quotas.reserve([{ policy: 'episodes.daily', subject: showId }], 'publish:' + episodeId, { tx });
  if ('refused' in held) return;
  await episodes.markPublished(episodeId, { tx });
  await quotas.commit(held.id, { tx });
});
```

`Quotas` emits an event on the kernel event bus after each change of a window, because `usage`
and the console show the windows. A refused reserve, a second commit and a release that finds no
open hold emit nothing. The rate limiter emits no event: its counters change on every request.
Each event joins the transaction of its change: the outbox row commits with the holds, and an
in-process handler runs after the commit (see [Events](../digging-deeper/events.md#inside-a-transaction)).
Without `{ tx }`, `Quotas` opens that transaction itself. It logs a handler that fails after its
commit as `ratelimit.quota.event`, and the call still gives its result, so a caller always gets the
id of a hold that exists. With `{ tx }`, the handler failure reaches the commit of your
transaction.

| Event | TS constant | Payload |
|---|---|---|
| `ratelimit.quota_reserved` | `quotaReserved` | `reservationId`, `owner`, and `items` with `policy`, `subject` and `cost` of each item. |
| `ratelimit.quota_committed` | `quotaCommitted` | `reservationId`. |
| `ratelimit.quota_released` | `quotaReleased` | `reservationId`. |
| `ratelimit.quota_refunded` | `quotaRefunded` | `reservationId`, and `cost`, the most that went back to one window. |

A queue effect can hold a quota for its whole life. Bind the hook once with
`app.get(QUEUE).useQuota(quotaHolder(app))`, then pass `quota` to `ctx.effect`. The hold commits
when the effect is confirmed, is released when it fails, and stays while it is uncertain. The
sweep commits a hold past `holdSeconds` whose effect is `confirmed`, so an operator decision on the
console still counts the call. It expires each other hold past `holdSeconds`, except one whose
effect is `submitted` or `uncertain`. See
[Queues](../digging-deeper/queues.md#effects-that-never-repeat).

### Quotas in Python {#quotas-in-python}

Python runs the same quotas on the same tables. Each writer has a builder and two runners, sync and
async, which run in the session of the caller and never commit:

```python
from launchwright.ratelimit import quota

held = quota.reserve_sync(session, quotas, [{"policy": "episodes.daily", "subject": show_id}], owner=f"publish:{episode_id}")
if not held.refused:
    quota.commit_sync(session, quotas, held.id)
session.commit()
```

`reserve` gives `QuotaHeld(id)` or `QuotaRefused(retry_after_ms, policy)`, both with `windows`.
`commit` and `release` give `True` when a hold moved. `quota.refund_sync(session, quotas, id, cost=1)`
gives a committed cost back and answers `True` when something went back. `quota_holder(engine, quotas, events=bus)` gives the quota hook of
the Python queue worker. It runs each call in its own transaction and emits `QUOTA_RESERVED`,
`QUOTA_COMMITTED` and `QUOTA_RELEASED` on `bus` after the commit, with the payload keys of the TS
events. Without `events`, it emits nothing. An event that fails after the commit goes to the
`logger=` argument (default `launchwright.ratelimit`) as `ratelimit.quota.event`, and the call
still gives its result. `quota.usage_sync(session, quotas, policy, subject, tz=...)` and
`await quota.usage(...)` give the same numbers as the TS `usage`, with `reset_at` in milliseconds.

A `{ config }` limit is read for one item. An item takes `scope`, the id of each config scope of the
read, such as `{"tenant": tenant_id}`. The read of a parent quota gets the item of the child.
`Quotas(settings, read_config=...)` takes a reader `read_config(key, item)`, and a reader of the key
alone, such as `ConfigReader.get`, still works and sees no scope. `RatelimitProvider` reads with
`reader.for_scope(**item.scope).get(key)` of the `config` module. `usage` and `usage_sync` take
`scope=` for the same read:

```python
item = {"policy": "episodes.network", "subject": network_id, "scope": {"tenant": tenant_id}}
held = quota.reserve_sync(session, quotas, [item], owner=f"publish:{episode_id}")
```

A limit key with `merge="min"` reads the least valid row across the scopes of the item, the global
row included. The network ceiling of `episodes.network` then holds as `min(global, group)`. The
default of the key takes no part in the merge, so store the fleet ceiling as a global row. With no
global row, a group row above the default wins:

| Global row | Group row | Limit |
|---|---|---|
| 50 | 20 | 20 |
| 50 | 80 | 50 |
| none | 150 | 150 |

A Python worker can run the `ratelimit.sweep` job too. It needs `launchwright-queue`.
The job takes the TS leader lock and the TS schedule slot, so one process sweeps each slot:

```python
from launchwright.ratelimit.jobs.sweep_job import schedule_sweep, sweep_job

sweep = sweep_job(engine, quotas, url=db_url)
schedule_sweep(scheduler, quotas)
worker = manager.worker([sweep, *other_jobs])
```

`sweep_job(engine, quotas, url=db_url, sync=True)` gives the `def` form for a `SyncWorker`, with
the same kind, leader lock, 3 attempts and stop rule. It runs the sweep on `ctx.runner`, the
runner loop of the worker. A pool connection belongs to one event loop, so give the sync form its
own `AsyncEngine`. An engine that another loop also uses fails with a loop error:

```python
sweep_engine = create_async_engine(db_url)
worker = manager.sync_worker([sweep_job(sweep_engine, quotas, url=db_url, sync=True), *other_jobs])
```

## Limiting an Endpoint {#limiting-an-endpoint}

An `endpoint()` takes `rateLimit` too. It is a per-caller bucket that also covers calls through the
MCP server. A policy keyed by `user` gives each user one bucket. The playground limits note writes
this way:

```ts
export const createNote = endpoint({
  summary: 'Write a note',
  permission: 'notes.write',
  rateLimit: 'notes.write',
  async handle({ input, ctx }) {
    return ctx.get(NOTES).create(input.title);
  },
});
```

```ts
ratelimit: { policies: { 'notes.write': { limit: 30, window: '1m', by: ['user'] } } },
```

A list charges several buckets, and `cost` lets one call take more than one from a policy:

```ts
rateLimit: ['notes.write', { policy: 'tenant.write', cost: 5 }],
```

The call charges the entries in order. The first one over its limit answers 429, and the policies
before it get their takes back. An inline rate, such as `60/min`, stays charged.

Config `api.rateLimit` sets one bucket across all endpoints, per caller. Without it, the policy
`api.default` applies when it exists. Config `api.badBearer` limits failed keys and tokens per client
address, so nobody can guess keys without limit. See [Module api](../reference/modules/api.md).

## When the Store Fails {#when-the-store-fails}

A store that fails gives the `onStoreError` answer of the policy. `allow` passes the take with the
full limit. `deny` refuses it with a wait of the window, at most 60 seconds. The default is `deny`
for a policy whose name starts with `auth.` and `allow` for the rest, so a Redis outage never opens
the sign-in and never closes the product. The limiter logs `ratelimit.store.unavailable` once per
`logIntervalMs` (60000) for each store. The line names the store, the policy, the answer and the
class and code of the error. It never holds a driver message, because such a message can hold a
subject value.

A module can add a built-in policy with `ensure(name, rate, { by, onStoreError })` of the limiter.
The name holds a `:`, so it never meets a policy of your config. The sign-in limits of `auth` use
it: without a named `auth.*` policy, a bucket counts in the policy `auth:<bucket>:<rate>` of the
default store. That policy allows on a store outage, unless `auth.limits.failClosed` is `true`.

## Inspecting Policies {#inspecting-policies}

`lw ratelimit status` lists each policy with its rule, its store and up to 10 current buckets.
`lw ratelimit status <policy> <field>=<value>` shows one bucket and takes nothing:

```bash
lw ratelimit status
lw ratelimit status episodes.upload podcastId=p1
```

The console page Rate limits (`/ratelimit`) is a tab of the Operations entry of the sidebar. It
lists each policy with its algorithm, limit, window, keys, store and store error rule. A click on a
policy opens its current buckets in a sheet, with the time each bucket is full again. The page
reads `GET /v1/console/ratelimit/policies`. It needs the leaf `ratelimit.read` through a global
role, because all tenants share the buckets. Pass `ratelimitConsole` from
`@launchwrighthq/ratelimit/console` to `consoleRoutes`, and add `RATELIMIT_PAGES` from
`@launchwrighthq/ratelimit/console/react` to the pages of `ConsoleApp`. See
[Console Pages](console-pages.md#mounting-the-routes).

## Testing {#testing}

Set `store: 'fake'` in the test config. `FakeRateStoreDriver` is the memory store that records calls.
`{ lwRemoteAddr }` in the third argument of `hono.request` sets the client address. This test
checks the policy of the writes and the outage answer:

```ts
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { FakeRateStoreDriver, RATE_STORES, ratelimitProvider } from '@launchwrighthq/ratelimit';
import { afterEach, describe, expect, it } from 'vitest';

describe('POST /episodes', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('refuses the third write with 429 and keeps other callers', async () => {
    app = createApp({
      providers: [httpProvider, fixedSizingProvider, ratelimitProvider],
      config: { ratelimit: { store: 'fake', policies: { 'episodes.write': { limit: 2, window: '1m' } } } },
    });
    await app.boot();
    const table = routes((r) => r.post('/episodes', () => 'ok', { rateLimit: 'episodes.write' }));
    const hono = buildHonoApp(app, [table]);
    const send = (ip: string) => hono.request('/episodes', { method: 'POST' }, { lwRemoteAddr: ip });

    expect((await send('203.0.113.1')).status).toBe(200);
    expect((await send('203.0.113.1')).status).toBe(200);
    const third = await send('203.0.113.1');
    expect(third.status).toBe(429);
    expect(third.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(await third.json()).toEqual({ error: { code: 'ratelimit.limited', message: 'Too many requests' } });
    expect((await send('203.0.113.2')).status).toBe(200);
  });

  it('refuses every call of a deny policy when the store is down', async () => {
    app = createApp({
      providers: [httpProvider, fixedSizingProvider, ratelimitProvider],
      config: { ratelimit: { store: 'fake', policies: { 'auth.sign-in': { limit: 5, window: '1m' } } } },
    });
    await app.boot();
    (app.get(RATE_STORES).driver('fake') as FakeRateStoreDriver).down = true;
    const table = routes((r) => r.post('/sign-in', () => 'ok', { rateLimit: 'auth.sign-in' }));
    const res = await buildHonoApp(app, [table]).request('/sign-in', { method: 'POST' }, { lwRemoteAddr: '203.0.113.9' });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
  });
});
```

A new store driver runs the contract suite `rateStoreContract` from
`@launchwrighthq/ratelimit/testing`. See [Contract Suites](../testing/contract-suites.md).

## Reference {#reference}

- [Module ratelimit](../reference/modules/ratelimit.md): the exports, the config keys, the table and
  the store drivers.
- [Module http](../reference/modules/http.md): the route option `rateLimit` and the inline limiter.
- [CLI commands](../reference/cli.md): `lw ratelimit status`.
- [Routing](routing.md), [Errors](errors.md) and [Validation](validation.md): the related guides.
