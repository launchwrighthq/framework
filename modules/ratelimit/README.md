# ratelimit

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/ratelimit` gives every module one way to limit a caller. A project names its
policies in config, and code and routes refer to a policy by name.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/ratelimit` | `import { RATELIMIT, ratelimitProvider, rateLimitPolicy } from '@launchwrighthq/ratelimit'` |
| Python | `launchwright-ratelimit` | `from launchwright.ratelimit import RateLimiter, RatelimitProvider` |

## What it gives

| Part | Exports |
|---|---|
| Limiter | token `RATELIMIT` (`RateLimiter`): `take`, `peek`, `reset`, `refund`, `reserve`, `release`, `has`, `policy`, `policies`, `view`, `route`, `effective`, `useSettings` |
| Tenant view | `tenantLimiter(limiter)` (see [Counts per tenant](#counts-per-tenant)) |
| http | `rateLimitPolicy(name, { subject? })`, `subjectOf(ctx)`, `rateHeaders(take)`; the provider binds `RATE_POLICIES` of `http` |
| Stores | token `RATE_STORES` (`RateStoreManager`); `MemoryRateStoreDriver`, `RedisRateStoreDriver`, `DatabaseRateStoreDriver`, `CacheRateStoreDriver`, `FakeRateStoreDriver` |
| Algorithms | `step`, `outcome`, `keepMs`, `slidingUsed`, `windowStart` (pure functions) |
| Quotas | token `QUOTAS` (`Quotas`): `reserve`, `commit`, `release`, `refund`, `sweep`, `usage`; `quotaHolder` (the `EffectQuota` hook of `queue`) |
| Table | `buckets` (`ratelimit_buckets`), `quotaWindows` (`ratelimit_quota_windows`), `quotaReservations` (`ratelimit_reservations`), `ratelimitTables`; also `@launchwrighthq/ratelimit/schema` |
| Job | `ratelimit.sweep` (the sweeper of the `database` store and of the quota holds) |
| Command | `lw ratelimit status` |
| Console | `@launchwrighthq/ratelimit/console`: `ratelimitConsole`, leaf `ratelimit.read` |
| Testing | `@launchwrighthq/ratelimit/testing`: `rateStoreContract`, `FakeRateStoreDriver` |

## Config keys

Section `ratelimit`:

| Key | Default | Meaning |
|---|---|---|
| `store` | `database` when `db` is bound, else `memory` | The default store: `memory`, `redis`, `database`, `cache` or `fake`. A deployed environment refuses `memory` with `kernel.driver.local`. |
| `drivers.<name>` | none | The config of each store driver. Boot builds each one. |
| `drivers.redis.url` | none, required for `redis` | The Redis URL. |
| `drivers.redis.prefix`, `.commandTimeoutMs`, `.connectTimeoutMs` | `""`, `500`, `2000` | A key prefix and the timeouts. |
| `drivers.cache.driver` | the default cache driver | The `cache` driver that holds the counters. |
| `policies.<name>` | none | A policy object, or a rate such as `5/min`. |
| `quotas.<name>` | none | A daily quota (see Quotas). |
| `logIntervalMs` | `60000` | The shortest time between two store outage lines of one store. |
| `sweep.enabled`, `sweep.cron`, `sweep.batch` | `true`, `*/10 * * * *`, `1000` | The sweeper of the `database` store and of the quota holds. |
| `sweep.quotaDays` | `30` | The days that a past quota window and its settled holds stay. |

A policy object:

| Key | Default | Meaning |
|---|---|---|
| `limit` | required | Takes per window. For a token bucket, the refill per window. |
| `window` | required | `500ms`, `1s`, `1m`, `15m`, `1h`, `1d`, or a number of milliseconds. |
| `algorithm` | `fixed-window` | `fixed-window`, `sliding-window` or `token-bucket`. |
| `burst` | `limit` | The bucket size of a token bucket: the most takes at once. Only with `token-bucket`. |
| `by` | `['ip']` | The subject fields of the key, or a function `(subject) => string`. |
| `onStoreError` | `deny` for `auth.*`, else `allow` | The answer when the store fails. |
| `store` | `ratelimit.store` | The store of this policy. |
| `onMissing` | `throw` | A subject without a `by` field: `throw` gives `ratelimit.subject.missing`, `skip` passes the take without a count and logs `ratelimit.subject.skipped` once per `logIntervalMs`. |
| `hash` | `false` | Keys the bucket by the SHA-256 of the subject part, so no address or email sits in the store. |
| `anchor` | `clock` | `first-hit`: a fixed window starts at the first take of the bucket. Only with `fixed-window`, on the `memory`, `fake` and `database` stores. |
| `dynamic.limit`, `dynamic.window` | none | Keys of dynamic config (the `config` module) that set the limit and the window on each take. `dynamic.limit` may also be a function of the subject that gives the key (`LimitKeyFn`). |
| `dynamic.minLimit`, `dynamic.maxLimit`, `dynamic.minWindow`, `dynamic.maxWindow` | `1`, `limit`, `window`, none | The clamps of the dynamic values. By default config may only tighten the policy. With `minLimit: 0`, a value of 0 closes the policy. |

Boot builds every configured store. A missing key fails `app.boot()` with `BootError` that names
the key, for example `ratelimit.drivers.redis.url` or `ratelimit.store`. A policy whose store
cannot run its algorithm fails with `ratelimit.policies.<name>.algorithm`. A bad policy fails with
its key, for example `ratelimit.policies.p.burst`.

## Algorithms

All three refuse a take without a change, so a refused caller does not use up the limit.

| Algorithm | State | Rule |
|---|---|---|
| `fixed-window` | the count of the current window | Passes while the count is below `limit`. The count goes to 0 at each window start. |
| `sliding-window` | the counts of the current and the previous window | The counter approximation: `prev * (W - elapsed) / W + count` must stay at `limit` or below. The previous window fades out over the current one. It is not a log of each take. |
| `token-bucket` | the tokens and the time of the last take | The bucket holds `burst` tokens and gets `limit` tokens per window. A take needs one token. |

`take(policy, subject, { cost?, limit?, tx? })` gives `{ ok, policy, limit, remaining, resetAt, retryAfterMs }`.
`resetAt` is the time of a full bucket in milliseconds since the epoch. `retryAfterMs` is 0 when
`ok`, else the wait before a take can pass. `peek(policy, subject, { cost?, limit?, tx? })` gives the
same without a take.

`limit` is the limit of one call, for example the limit of a customer's plan. It replaces the limit
of the policy and of dynamic config, and no clamp applies. The bucket stays the same, so calls with
two limits share one count. It is an integer of 0 or more (`ratelimit.limit`).

A limit of 0, from the call or from dynamic config, refuses before the store. So a closed policy
stays closed during a store outage, also with `onStoreError: 'allow'`. The answer has `limit: 0` and
a wait of one window, at most 60 seconds. A policy that dynamic config closed stays closed for a call
with a `limit`.

## Takes in the transaction of a caller

`take`, `peek` and `refund` take `{ tx }`, a Drizzle transaction of the caller. The take then runs
on that transaction, holds the row lock of its bucket until the transaction ends, and commits or
rolls back with it. A charge inside a savepoint goes back when the savepoint rolls back. The store needs the
`transaction` capability (`inTransaction(tx)` of the driver): only `database` has it, and another
store throws `ratelimit.store.capability`. In a transaction, a store failure throws its error, for
example `ratelimit.store.database`, and the `onStoreError` answer does not apply: the failed
statement ends the transaction of the caller.

## Keys and subjects

A bucket key is `rl:<policy>:<fw|sw|tb|fa>:<subject>` (`fa` is an anchored fixed window). Each
`by` field gives its value, URI encoded, joined with `:`. A function `by` gives the whole subject
part. With `hash: true` the subject part is its SHA-256 in hex (`hashPart`). TS and Python build
the same keys.

A missing or empty field never gives an empty part. Subjects without the field would share one
bucket, so a proxy that stops sending the client address would refuse every caller. The take
throws `ratelimit.subject.missing` with the names of the missing fields, or passes without a count
under `onMissing: 'skip'` (`skipped: true`). An inline route rate (`60/min`) skips: a runtime that
gives no client address (Bunny) passes the rate and logs `ratelimit.subject.skipped`.

A `by` field `ip/64` keys an IPv6 address by its /64 network (`2001:db8:1:2::/64`). One host holds
a whole /64 and could take a fresh address, and so a fresh bucket, for each request. An IPv4
address, also inside `::ffff:`, counts as itself. Any field and prefix length works, for example
`ip/56`.

## Counts per tenant

A bucket belongs to no tenant unless its key names one. `tenantLimiter(limiter)` gives a view with
`take`, `peek`, `reset`, `refund`, `reserve`, `release`, `has`, `policy` and `route` that puts the
ambient tenant of the `db` module into each key: `rl:<policy>:<tag>:tenant:<id>:<subject>`. So one
email has one count per tenant, and a full bucket of one tenant refuses nobody in another.

```ts
import { RATELIMIT, rateLimitPolicy, tenantLimiter } from '@launchwrighthq/ratelimit';

const limiter = tenantLimiter(app.get(RATELIMIT));
await limiter.take('auth.sign-in', { ip, email });
const middleware = rateLimitPolicy('auth.sign-in', { limiter }); // the same count on a route
```

A call that names a subject throws `db.tenant.missing` without an ambient tenant. A subject without
a `tenant` field gets the ambient tenant, so a policy may also key `by: ['tenant']`. With
`hash: true` the tenant id stays readable before the hash. The plain limiter does not change. It
takes one tenant by hand as the option `tenant` of `take`, `peek`, `reset` and a `reserve` item. The
quotas and Python have no view: put the tenant into the subject there.

## Refund, reserve and release

`take` gives `bucket` (`key`, `start` of its window, `cost`) on a take that a store counted. With
a limit key function, `bucket.limitKey` holds the key of the subject, so `refund` gives the take
back with the limit of that subject. `bucket.limit` holds the `limit` of the call. An answer of
`peek` has a `bucket` too, also when it refuses.

- `refund(take)` gives the cost back, for example after a sign-in failure that turned out a
  success. A window gets it back only while it is still the window of the take, so a refund
  never erases a take of a later window. A token bucket gets the tokens back, up to its burst.
  A refused or skipped take gives false. The store needs the `refund` capability: `memory`,
  `fake`, `redis` (`REFUND_SCRIPT`), `database` and `cache` have it.
- `refund(await peek(policy, subject, { cost }))` gives back a take of an earlier request, for
  example a job that failed later. Pass the cost of that take. The limiter keeps no record of
  takes, so the caller makes sure that it refunds each take once. A window that ended since the take
  is gone, and the refund then lowers the count of the current window, never below 0.
- `reserve([{ policy, subject, cost?, limit? }])` takes from each policy before the work that may fail,
  such as a password check. Parallel attempts read distinct counts, so at most the limit pass.
  When a policy refuses, every take that passed goes back, so a refused attempt costs nothing.
  The answer has `ok`, `takes`, `retryAfterMs` (the longest wait) and `fills` (a failure of this
  attempt fills a bucket, so the next one is refused).
- `release(reservation)` gives every take of the reservation back, after a success.

## Quotas

A quota counts per subject and local day. It holds a cost before a call and counts it only at a
commit, so a failed call uses no quota and an unclear one keeps its hold.

```ts
ratelimit: {
  quotas: {
    'exports.daily': { window: 'day', limit: { config: 'hard_limit.{format}.exports' }, parent: 'exports.group' },
    'exports.group': { window: 'day', limit: { config: 'group_ceiling.exports' } },
  },
}
```

| Key | Default | Meaning |
|---|---|---|
| `window` | required | `day`: the local day of the subject, from midnight to midnight in its time zone. |
| `limit` | required | A number, or `{ config: '<key>' }`, a key of dynamic config. Each `{name}` part of the key comes from the `vars` of the reserve item. |
| `parent` | none | A quota that each reserve of this quota also holds in. |
| `holdSeconds` | `3600` | The sweep expires a hold with no commit or release after this time. |

| Operation | Behavior |
|---|---|
| `reserve(items, owner)` | Holds `cost` (default 1) in the window of each item and of each parent, in one statement. An item is `{ policy, subject, cost?, tz?, vars?, parentSubjects? }`. `tz` is an IANA zone (default `UTC`). `parentSubjects` gives the subject of a parent by quota name (default: the item's subject). It answers `{ id }`, or `{ refused: true, retryAfterMs, policy }` when `used + held + cost` passes the limit of one window. `retryAfterMs` runs to the next local midnight of that window. A refusal holds nothing. Both answers have `windows`: the window of each item and of its parents, in the form of `usage`, with the new hold when the reserve passed. |
| `commit(id)` | Moves the holds to `used`. A late commit of a released or expired hold still counts. A second commit changes nothing. |
| `release(id)` | Drops the open holds. A committed hold stays. |
| `refund(id, { cost?, tx? })` | Gives a committed reservation back: `used` of each of its windows goes down by `cost`, or by all that is left. It gives `true` when something went back. A second full refund changes nothing, and parts never add up to more than the committed cost. It lowers the window of the day of the reserve, so today's window stays when that day is over. |
| `sweep()` | Settles the holds older than `holdSeconds`, except a hold whose `owner` is the id of a `queue_effects` row in `submitted` or `uncertain`. A hold whose owner effect is `confirmed` is committed, so an operator decision on the console still counts the call. Any other hold expires. Then it deletes settled holds and windows older than `sweep.quotaDays`. The `ratelimit.sweep` job runs it under the leader lock. |
| `usage(policy, subject, { tz?, vars? })` | The window of the subject today: `policy`, `subject`, `day`, `limit`, `used`, `held`, `remaining`, `resetAt`. |

Each `refund` with a `cost` is a refund of its own, so pass the `tx` that records its reason. A
`cost` applies to every window of the reservation: reserve items apart when you refund them apart.

An unknown reservation id throws `ratelimit.quota.reservation.unknown`, and so does an id that the
sweep deleted after `sweep.quotaDays`. A config limit that holds
no number of 0 or more throws `ratelimit.quota.limit`. Boot fails with the key
`ratelimit.quotas.<name>.parent` for an unknown parent or a loop, and with
`ratelimit.quotas.<name>.limit` for a config limit without the `config` module.

`quotaHolder(quotas | container)` gives the `EffectQuota` hook of `queue`. `ctx.effect` with
`options.quota` reserves before `submitted` with the effect id as `owner`, commits at
`confirmed`, releases at `failed` and keeps the hold through `uncertain`.

Table `ratelimit_quota_windows` has one row per (`policy`, `subject`, `day`) with `ends_at`,
`used` and `held`. Table `ratelimit_reservations` has one row per window of a reservation `id`,
with `cost` (less what a refund gave back), `owner`, `state` (`held`, `committed`, `released`, `expired`), `expires_at` and
`settled_at`. The SQL is in `ts/src/services/quota-sql.mts`. A reserve inserts and locks its
windows in key order (`policy`, `subject`, `day`), so two reserves on the same windows never
deadlock.

## Anchored window

`anchor: 'first-hit'` starts a fixed window at the first take of the bucket and keeps it for
`window`. A clock-aligned window lets a caller pass twice the limit across a boundary: the limit at
the end of one window, then the limit at the start of the next. The `database` store reads the
time of the window from the database clock (`now()`), so a replica whose clock drifted cannot move
or reopen a window. Boot refuses `first-hit` on the `redis` and `cache` stores with the key
`ratelimit.policies.<name>.anchor`.

## Limits from dynamic config

`dynamic: { limit: 'signin.max_failures', window: 'signin.lock_minutes' }` reads the two keys of
the `config` module on each take. A number sets the limit and a window text or a number of
milliseconds sets the window. Each value is clamped to `minLimit` and `maxLimit`, and to
`minWindow` and `maxWindow`. The defaults let config only tighten the policy: a lower limit, a
longer window. A missing or bad value keeps the configured one. The provider reads the values
through `DYNAMIC_CONFIG` when the `config` module is installed and bound; boot fails with the key
`ratelimit.policies.<name>.dynamic` without it. `useSettings(reader)` sets another reader.

`dynamic.limit` can also be a function of the subject that gives the key (`LimitKeyFn`), so one
policy serves subjects with different limits, for example one key per trust tier:

```ts
dynamic: { limit: (s) => (s.tier === '0' ? 'api.tier0_per_minute' : 'api.per_minute'), maxLimit: 10_000 },
```

The subject field `tier` is not a `by` field, so a subject keeps one bucket when its tier changes.
A function that gives undefined keeps the configured limit. `effective(policy, subject?)` gives
the policy for one subject; without a subject it keeps the configured limit.

`rateLimitPolicy` and a route `rateLimit: '<policy>'` read the subject from the request
(`subjectOf`): the route parameters, then `ip` (the client address), `user`, `tenant` and `api-key`
from the actor, and `bot` from the route parameter `bot`. A policy keyed by `user`, `tenant`,
`api-key` or a function runs after the route guards, so the actor is known.

## Stores

| Store | Atomic step | Capabilities | Python |
|---|---|---|---|
| `memory` | one process | all three algorithms, `list` | yes |
| `redis` | one Lua script per take on a hash (`c`, `p`, `s`) | all three, `list`, `shared` | yes, the same script text |
| `database` | one `INSERT ... ON CONFLICT DO UPDATE` on `ratelimit_buckets` | all three, `list`, `shared`, `transaction` | yes, the same SQL |
| `cache` | `incr` of the `cache` module, one counter per window; a refused take subtracts its cost again | `fixed-window`, `sliding-window` | no |
| `fake` | the memory store; records calls; `down = true` simulates an outage | all three, `list` | yes |

The `cache` store cannot run a token bucket, because `incr` cannot read and write in one step.
Boot refuses a token bucket policy on it. It also cannot reset or list a bucket.

The `database` store needs the `db` provider. Table `ratelimit_buckets` (key `ratelimit.buckets`)
has `key`, `count`, `prev`, `start`, `allowed` and `expires_at`. The sweeper job
`ratelimit.sweep` deletes expired rows in batches of `sweep.batch`, under leader lock
`ratelimit.sweep`. The provider schedules it when a policy uses the `database` store and the
`queue` package is installed and bound. `queue` is an optional peer.

## Store outage

A store that fails gives the `onStoreError` answer of the policy. `allow` passes the take with the
full limit. `deny` refuses it with a wait of the window, 60 seconds at most. The limiter logs
`ratelimit.store.unavailable` once per `logIntervalMs` per store, with `store`, `policy`,
`answer`, `code`, `errorClass`, `errorCode` and `skipped` (the failures since the last line).
Python names the two error fields `error_class` and `error_code`.

A driver message can hold the SQL parameters or the command arguments, and so a bucket key with an
email or an address. So the line never holds a driver message, only the class and the code of the
deepest cause (for example `DatabaseError` and SQLSTATE `42P01`). The store errors carry the same
facts, for example `Database rate store take failed (DatabaseError 42P01).` A test in each
language checks that a failing store logs no subject value.

## Users

| Module | Policy | Without `ratelimit` |
|---|---|---|
| `http` | a route `rateLimit` that is not a rate such as `60/min` names a policy. `buildHonoApp` fails with `http.rate.policy` for an unknown name. An inline rate such as `60/min` becomes the policy `inline:<route id, or method and path>`: a fixed window keyed by `ip` in the default store, so all processes share one count. `inline(spec, route, { onStoreError })` sets the outage answer (default `allow`). | the inline fixed window in `RATE_STORE` of each process |
| `api` | `api.rateLimit` and the endpoint `rateLimit` take a policy name; with no `api.rateLimit`, the policy `api.default` applies when it exists | the inline rates |
| `auth` | `auth.<method>.<email or ip>`, then `auth.sign-in.<email or ip>` | the rates of each method, counted in `cache` |
| `abuse` | `abuse.ip-velocity`, `abuse.subnet-velocity`, `abuse.domain-velocity` | the hourly counters in `cache` |
| `telegram` | `telegram.send` keyed by `bot`, `telegram.send.chat` keyed by `bot` and `chat` | its own send gate |

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { RATELIMIT, ratelimitProvider } from '@launchwrighthq/ratelimit';

const app = createApp({
  providers: [httpProvider, ratelimitProvider],
  config: {
    ratelimit: {
      store: 'redis',
      drivers: { redis: { url: 'redis://127.0.0.1:6379/0' } },
      policies: {
        'auth.sign-in': { limit: 5, window: '1m', by: ['ip', 'email'] },
        'api.default': { limit: 600, window: '1m', burst: 100, algorithm: 'token-bucket', by: ['api-key'] },
      },
    },
  },
});
await app.boot();

const table = routes((r) => r.post('/sign-in', signIn, { rateLimit: 'auth.sign-in' }));
const hono = buildHonoApp(app, [table]);

const take = await app.get(RATELIMIT).take('auth.sign-in', { ip, email });
if (!take.ok) throw new HttpError(429, 'auth.rate.limited', 'Try again later');
```

```python
from launchwright.ratelimit import RateLimiter, RatelimitProvider

limiter = await container.get(RateLimiter)
take = await limiter.take("auth.sign-in", {"ip": ip, "email": email})
```

A refused request of `rateLimitPolicy` gets 429 with the body
`{ "error": { "code": "ratelimit.limited", "message": "Too many requests" } }`, `Retry-After` in
seconds, and `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` (epoch seconds).
Every passed response gets the three `X-RateLimit-*` headers too.

## Status and console

`lw ratelimit status` lists each policy with its rule, its store and up to 10 current buckets.
`lw ratelimit status <policy> ip=203.0.113.9 email=a@x.io` shows one bucket without a take.

`ratelimitConsole` mounts `GET /v1/console/ratelimit/policies` (id
`console.ratelimit.policies.list`, leaf `ratelimit.read`). It lists the policies with up to
`limit` buckets each (default 50). `buckets` is null for a store that cannot list. The buckets of
all tenants share one store, so the actor must hold the leaf through a global role. A leaf from a
role of one tenant gives 403 `ratelimit.read.global`.

## Python

The Python side has `take`, `peek` and `reset` on the `memory`, `redis`, `database` and `fake`
stores, with the same keys, script and SQL as TS. It has `on_missing`, `hash` and the `ip/64`
fields with the same keys. It has no `refund`, `reserve` or `release`, it counts with the static
`limit` and `window` of a policy with `dynamic` keys, and it refuses `anchor: first-hit`. `take`
and `peek` take `cost=` and `limit=` as in TS, and `conn=`, an `AsyncConnection` of the caller, on the
`database` store (`in_transaction(conn)`). `RatelimitProvider` reads section `ratelimit`.
The `database` store takes `ratelimit.drivers.database.url`, else `db.url`, and the table name of
`db.tables.ratelimit.buckets`. The section `sweep` has the TS keys and defaults
(`SweepSettings`: `enabled`, `cron`, `batch`, `quota_days`). See Python sweep.

### Python quotas

Python runs the quotas of `ratelimit.quotas` on the same tables with the same SQL as
`quota-sql.mts`. Each writer has a builder and two runners in the module
`launchwright.ratelimit.services.quota`. The package also gives it as the attribute `quota`, so
`from launchwright.ratelimit import quota` and then `quota.reserve_sync(...)` work:

| Writer | Builder | Runners |
|---|---|---|
| Reserve | `build_reserve(lines, *, reservation_id, owner, at, tables)` | `reserve_sync(session, quotas, items, *, owner)`, `await reserve(...)` |
| Commit | `build_commit(reservation_id, *, at, tables)` | `commit_sync(session, quotas, id)`, `await commit(...)` |
| Release | `build_release(reservation_id, *, at, tables)` | `release_sync(session, quotas, id)`, `await release(...)` |
| Refund | `build_refund(reservation_id, *, cost=None, at, tables)` | `refund_sync(session, quotas, id, *, cost=None)`, `await refund(...)` |
| Usage | `build_usage(policy, subject, *, tz, at, tables)` | `usage_sync(session, quotas, policy, subject, *, tz="UTC", vars=None, scope=None)`, `await usage(...)` |

A builder gives SQLAlchemy statements and does no I/O. A runner executes them in the session or
connection of the caller and never commits or rolls back. A rollback of the caller leaves no
window and no hold. `reserve` gives `QuotaHeld(id)` or `QuotaRefused(retry_after_ms, policy)`.
Both have the fields `refused` and `windows`, a tuple of `QuotaUsage`.

`Quotas(settings, read_config=, clock=, tables=)` plans the windows of the items. An item is a
`QuotaItem(policy, subject, cost=1, tz="UTC", vars={}, parent_subjects={}, scope={})` or a mapping
with the TS keys (`vars`, `parentSubjects`, `scope`). The error codes are the TS codes.

`read_config(key, item)` reads the key of a `{ config }` limit for one item. `item.scope` gives the
id of each config scope of the read, for example `{"tenant": "t1", "account": "a1"}`. The read of a
parent quota gets the item of the child. A reader that takes the key alone (`KeyRead`), such as
`ConfigReader.get`, still works and sees no scope. `usage` and `usage_sync` take `scope=` for the
same read.

`RatelimitProvider` provides `Quotas`. When a quota has a config limit, the provided `Quotas`
reads it with `scoped_read(reader)` of `services/quota_config.py`:
`reader.for_scope(**item.scope).get(key)` on the `ConfigReader` of the `config` module (install
`launchwright-ratelimit[config]` and add `ConfigProvider`). A scope that the reader does not know
raises `config.scope.invalid`. A limit key with `merge="min"` reads the least valid row across
the scopes of the item, the global row included. The default of a `merge` key takes no part, so
the ceiling for every subject must be a global row: with no global row, a group row above the default wins.
Boot fails with the key `ratelimit.quotas.<name>.limit` when
`launchwright-config` is not installed. The container fails to build when no provider gives the
`ConfigReader`.

`quota_holder(engine, quotas)` gives the `EffectQuota` hook of `queue` on an `AsyncEngine`. Each
of `reserve(items, owner)`, `commit(id)` and `release(id)` runs in its own transaction. The class
`QuotaHolder` also has `refund(id, cost=None)`. An event
that fails after that commit goes to the `logger` argument as `ratelimit.quota.event`, and the call
still gives its result.

`usage` gives `QuotaUsage(policy, day, limit, used, held, remaining, reset_at, subject)`, the same numbers
as the TS `usage` for the same rows. `day` is the local day `YYYY-MM-DD`, and `reset_at` is the
next local midnight in milliseconds since the epoch. The parents do not count.

`QuotaTables(windows, reservations, effects)` names the tables. `effects` is `queue_effects`, or
`db.tables.queue.effects` through `quota_tables(settings)`.

### Python sweep

`await sweep(engine, quotas, *, stop=None)` runs the SQL of `jobs/sweep.job.mts` and `quota-sql.mts` on an
`AsyncEngine`, one transaction per batch of `sweep.batch` (1000). It takes no lock:

1. When a policy uses the `database` store, it deletes the expired buckets.
2. When `ratelimit.quotas` holds a quota, it settles the holds past `expires_at`. A hold whose
   owner effect is `submitted` or `uncertain` stays. A hold whose owner effect is `confirmed` is
   committed. Any other hold expires. With no `effects` table, every due hold expires.
3. Then it deletes the settled holds and the windows that ended more than `sweep.quota_days` (30)
   days ago. A window with an open hold stays.

It gives `SweepCounts(deleted, holds_expired, quota_rows_deleted)`. When `stop()` is true before a
batch, the sweep ends there and gives the counts so far, as the abort signal of the TS job does.

`launchwright.ratelimit.jobs.sweep_job` needs `launchwright-queue` in the same environment, so
the package does not import it:

| Name | Use |
|---|---|
| `sweep_job(engine, quotas, *, url, sync=False)` | The `JobDef` of kind `ratelimit.sweep` for the async `Worker`. `url` is the Postgres URL of the leader lock. The sweep stops between batches after a lost lease or a cancel request. `sync=True` gives the `def` form for the `SyncWorker`, with the same kind, lock, 3 attempts and stop rule. It runs the sweep on `ctx.runner`. |
| `run_sweep(engine, quotas, lock, log, *, stop=None)` | One sweep under `lock`. Logs `ratelimit.sweep.done deleted=<n> holdsExpired=<n> quotaRowsDeleted=<n>`, or `ratelimit.sweep.skipped` and gives None when another process holds the lock. |
| `schedule_sweep(scheduler, quotas)` | Adds schedule `ratelimit.sweep` on `sweep.cron` (`*/10 * * * *`) when `sweep.enabled` and a policy uses the `database` store or a quota exists. A bad cron raises the TS `BootError` `ratelimit.boot` with key `ratelimit.sweep.cron`. |

The leader lock `ratelimit.sweep` and the schedule slot are the TS ones, so a TS and a Python
process that both register the job run one sweep per slot.

The `sync=True` form runs the `AsyncEngine` on the runner loop of the `SyncWorker`. A pool
connection belongs to one event loop, so give the sync form its own engine. An engine that
another loop also uses fails with a loop error.

## Tests

```bash
pnpm --filter @launchwrighthq/ratelimit test
pnpm --filter @launchwrighthq/ratelimit typecheck
pnpm lw-test ratelimit
```

- `ts/tests/contract/store.test.mts` runs `rateStoreContract` on every store: `redis` on
  ioredis-mock, `database` on PGlite, and `cache` on the memory and the redis cache drivers.
  `ts/tests/integration/drivers/store/stores.test.mts` runs it on the Redis and the Postgres of
  `lw test`.
- The contract has a concurrency case: 25 parallel takes on one key pass exactly the limit, for
  each algorithm that the store runs.
- `ts/tests/unit/provider.test.mts` has a route test per algorithm: 429, `Retry-After` and the
  `X-RateLimit-*` headers.
- `ts/tests/unit/services/quotas.test.mts` and `quota-holder.test.mts` run the quotas on PGlite:
  the daily ceiling, the parent ceiling, the local day, commit, release and the hold sweep.
  `ts/tests/integration/services/quotas.test.mts` runs parallel reserves on the Postgres of
  `lw test`: exactly the limit passes, and reserves that name two new windows in opposite order
  all hold.
- The Python suite runs the same contract on `memory`, `fake`, `redis` (fakeredis with Lua) and the
  test Postgres, and checks that its script text equals the TS script.
- `py/tests/integration/services/test_quota.py` runs both quota runners on the test Postgres and
  compares the rows for reserve, commit and release. It checks that a rollback of the caller
  after a reserve, a commit or a release leaves the rows as they were, the daily and the parent
  ceilings, a late commit, a second reserve that waits for the row lock of the first, and two
  callers that name two new windows in opposite order without a deadlock. It checks that both
  `usage` runners give the expected numbers.
- `py/tests/integration/services/test_sweep.py` runs the sweep on the test Postgres: a held
  reservation expires and one whose effect is confirmed commits, expired buckets go in batches,
  old settled rows go while an open hold stays, and a
  true `stop()` ends the sweep between batches. `py/tests/integration/jobs/test_sweep_job.py`
  checks the leader lock, the log lines, the schedule and the boot error of a bad cron. It runs
  `sweep_job(..., sync=True)` on a `SyncWorker`: one run deletes an expired bucket and logs
  `ratelimit.sweep.done`.
- `py/tests/integration/services/test_quota_config.py` reads a quota limit through `scoped_read`
  on a `merge="min"` key: global row 50 and group row 20 grant 20, global row 50 and group row 80
  grant 50, and a group row 150 with no global row grants 150.
- `py/tests/unit/test_provider.py` checks that the provided `Quotas` reads a config limit, and
  the boot error without the `config` module.

## Links

- Reference: [ratelimit](../../docs/site/reference/modules/ratelimit.md).
- Guide: [Rate Limiting](../../docs/site/basics/rate-limiting.md).
