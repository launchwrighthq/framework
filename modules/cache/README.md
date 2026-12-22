# cache

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `cache` module gives a cache manager with replaceable drivers. `wrap` runs a
loader once for concurrent calls of one key. A cache outage gives a miss and a warning, never an
error to the caller.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/cache` | `import { CACHE, cacheProvider } from '@launchwrighthq/cache'` |
| Python | `launchwright-cache` | `from launchwright.cache import CacheManager, CacheProvider` |

## Drivers

| Driver | TS | Python | Capabilities | Use |
|---|---|---|---|---|
| `redis` | ioredis 5 | redis-py asyncio | `store`, `shared` | Production. Apps on one Redis share values. |
| `memory` | yes | yes | `store` | One process. Expiry and a least-recently-used cap. |
| `database` | `DB` of the `db` module | psycopg 3 async | `store`, `shared` | A project without Redis. Apps on one Postgres share values. |
| `none` | yes | yes | none | Turns the cache off. Every get is a miss, `incr` returns null. |
| `fake` | yes | yes | `store` | Tests. Records calls. Set `down = true` to simulate an outage. |

Values pass as compact JSON, so `get` returns a copy. A TS `Date` comes back as an ISO string.
The redis drivers of both languages write the same text, so TS and Python read each other's keys.
The database drivers of both languages read and write the same rows.

`@launchwrighthq/db` is a dependency of `@launchwrighthq/cache`, because the `database` driver and
its table use it. `@launchwrighthq/queue` is an optional peer: it runs the sweeper job. Cache loads
it through `optionalPeer` with a local interface (`src/services/peers.mts`), so a project without
`queue` type-checks the cache sources.

## The `database` driver

The driver keeps one row per tenant and key in table `cache_entries` (table key `cache.entries`). `lw db schema` reads the table from `@launchwrighthq/cache/schema`.

| Column | Type | Meaning |
|---|---|---|
| `tenant` | text, default `''` | The tenant space of the row. The empty string is the shared space. |
| `key` | text | The cache key. The primary key is `(tenant, key)`. |
| `value` | jsonb | The value. |
| `expires_at` | timestamptz, null | The expiry. Null for a key without a TTL. It has an index. |

- One driver writes one tenant space, from `cache.drivers.database.tenant`. The `tenant` column is
  text, not a `tenant_id` uuid, so the shared space needs no tenant row.
- The database clock decides expiry. `get` ignores an expired row.
- `incr` is one `INSERT ... ON CONFLICT DO UPDATE`, so parallel calls never lose a step. An expired
  row counts as missing and starts again with the new TTL.
- `delPrefix` escapes the LIKE wildcards `%`, `_` and `\`.
- A value that `incr` cannot read as an integer gives `cache.command`.

### The sweeper

An expired row stays in the table until the sweeper deletes it. `sweepExpired(db, { batch, signal })`
deletes the expired rows of every tenant, `batch` rows per statement. It repeats until a batch is
not full, or until `signal` aborts.

When the `database` driver is configured and the app has the `queue` module, `cacheProvider`
schedules job `cache.sweep` on `sweepCron` through `schedule()` of `queue`. The job takes leader lock
`cache.sweep` (lock class `queue.leader` of the `db` lock registry). When another process holds
the lock, the job logs `cache.sweep.skipped` and deletes nothing. Shutdown removes the schedule.
Without `queue`, nothing deletes the expired rows: call `sweepExpired` from your own timer.

Python has `sweep_expired(conn, table, batch)` on an autocommit psycopg connection, and
`DatabaseCacheDriver.sweep()`. Python schedules no job.

## The driver contract

| TS | Python | What it does |
|---|---|---|
| `get(key)` | `get(key, default=None)` | The value, or a miss: `undefined` in TS, `default` in Python. |
| `set(key, value, ttlMs?)` | `set(key, value, ttl_ms=None)` | Stores the value. Without a TTL, an earlier expiry is removed. |
| `del(key)` | `delete(key)` | Removes the key. Python cannot use the name `del`. |
| `delPrefix(prefix)` | `delete_prefix(prefix)` | Removes every key with the prefix. Glob characters are literal. |
| `incr(key, by?, ttlMs?)` | `incr(key, by=1, ttl_ms=None)` | Adds to an integer. The TTL applies only when the key has no expiry, so a counter window does not move. Returns null on `none` and on an outage. |

A value that JSON cannot hold, a TTL that is not a positive integer, or a step that is not an
integer throws `cache.invalid`. That is a caller bug, so it always reaches the caller.

## The outage rule

The manager wraps each driver in `GuardedCacheDriver`. When the driver throws any other error:

- `get` returns a miss, `set`, `del` and `delPrefix` resolve, and `incr` returns null.
- The guard logs the warning `cache unavailable, serving a miss` once per `warnIntervalMs` at
  most (default one minute). The fields are `driver`, `op`, `code`, `error` and `skipped`, the
  count of failures since the last warning. The log never has a key or a value.
- `wrap` runs the loader and returns its value.

The redis drivers fail a command after `commandTimeoutMs` and do not retry it, so an outage costs
one timeout per call at most. The TS client reconnects in the background.

## Single flight

`wrap(key, ttlMs, fn)` returns the cached value. On a miss it runs `fn`, stores the result and
returns it. Concurrent calls for one key in one process share one run of `fn`. An error of `fn`
reaches every waiting caller and is not cached. TS does not cache an `undefined` result. Python
caches `None`.

## Keys per tenant

The keys of the cache belong to no tenant. `tenantCache(cache)` gives a view with `get`, `set`,
`del`, `delPrefix`, `incr` and `wrap` that stores key `k` as `tenant:<id>:k`. The id is the ambient
tenant of the `db` module, read at each call. Without one, the call throws `db.tenant.missing`.

```ts
import { CACHE, tenantCache } from '@launchwrighthq/cache';

const cache = tenantCache(app.get(CACHE));
await cache.wrap('plan', 60_000, () => loadPlan()); // each tenant has its own plan
await cache.delPrefix(''); // every key of this tenant in the view
```

Single flight stays per tenant. The plain cache does not change, so a job uses it for a value that
all tenants share. To clear one key of the view in all tenants, run `del` in `asTenant(id, fn)` for
each tenant. The `tenant` key of the `database` driver is a different, static space. Python has no
view.

## Config keys

Section `cache`. Python takes the same keys in camel case or snake case.

| Key | Default | What it does |
|---|---|---|
| `cache.default` | `memory` | The driver that the manager uses without a name. |
| `cache.warnIntervalMs` | `60000` | The shortest time between two outage warnings of one driver. |
| `cache.drivers.<name>` | `{}` | The config of each driver (see Drivers). |
| `cache.drivers.redis.url` | none, required | The Redis URL, for example `redis://127.0.0.1:6379/0`. |
| `cache.drivers.redis.prefix` | `""` | A prefix for every key. |
| `cache.drivers.redis.commandTimeoutMs` | `500` | A slower command fails and gives a miss. |
| `cache.drivers.redis.connectTimeoutMs` | `2000` | The connect timeout. |
| `cache.drivers.memory.maxEntries` | `10000` | The most entries. A set beyond it removes the least recently used one. |
| `cache.drivers.database.tenant` | `""` | The tenant space of every row that the driver writes. |
| `cache.drivers.database.sweepBatch` | `1000` | The most rows that one delete statement of the sweeper removes. |
| `cache.drivers.database.url`, `cache.drivers.database.table` | `db.url`, the table map | Python only: the Postgres URL and the table name. TS reads `DB` and the table map. |
| `cache.drivers.database.sweepCron` | `*/5 * * * *` | The cron (UTC) of job `cache.sweep`. A bad cron fails boot with this key. |
| `cache.drivers.database.url`, `.table` | `db.url`, the table map name | Python only. The TS driver uses `DB`. |

The TS `database` driver needs the `db` provider. Without `DB`, boot fails with `BootError` that names
`cache.drivers.database`.

Boot builds every configured driver. A driver with a missing required key fails `app.boot()` with
`BootError` that names the key, for example `cache.drivers.redis.url`. No driver connects at boot.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { CACHE, cacheProvider } from '@launchwrighthq/cache';

const app = createApp({
  providers: [cacheProvider],
  config: { cache: { default: 'redis', drivers: { redis: { url: 'redis://127.0.0.1:6379/0', prefix: 'api:' } } } },
});
await app.boot();

const cache = app.get(CACHE);
const plan = await cache.wrap(`plan:${id}`, 60_000, () => loadPlan(id));
const hits = await cache.incr(`rate:${ip}`, 1, 60_000); // null on an outage
await cache.delPrefix(`plan:`);
```

```python
from launchwright.cache import CacheManager, CacheProvider
from launchwright.kernel import make_container

container = make_container([CacheProvider()], {"cache": {"default": "memory"}})
cache = await container.get(CacheManager)
plan = await cache.wrap(f"plan:{plan_id}", 60_000, lambda: load_plan(plan_id))
```

## Tests

`@launchwrighthq/cache/testing` exports `cacheContract`, and `launchwright.cache.testing` exports
`CACHE_CONTRACT`. A project runs the suite on its own driver.

```bash
pnpm lw-test cache                             # both languages, with the Redis and the Postgres of lw test
pnpm --filter @launchwrighthq/cache typecheck
```

The case names of the suite are in `fixtures/contract/cache.cases.json`, the same in both
languages. `ts/tests/contract/` runs the in-process drivers and the redis driver on ioredis-mock;
`py/tests/contract/` runs the redis driver on fakeredis.

The `integration` tier runs the redis driver on the test Redis and the `database` driver on the
worker database of `lw test`, in a table with a name of its own. A concurrency case checks that
parallel `incr` calls on one key give each value from 1 to N once.

The Redis of a test worker: `redisTestUrl()` and `redis_test_url()` give `LW_TEST_REDIS_URL` (the
Redis of this checkout, set by `lw test`) with the database index of the worker: the worker number
minus 1. `await testRedis()` at the top of a TS test file and the Python fixture `redis` flush that
index before each test. Without `LW_TEST_REDIS_URL`, a test fails with `testing.services`.

## Links

- Reference: [cache](../../docs/site/reference/modules/cache.md).
- Guide: [Cache](../../docs/site/digging-deeper/cache.md).
