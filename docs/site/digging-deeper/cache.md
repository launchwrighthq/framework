---
title: Cache
sources:
  - modules/cache/README.md
  - modules/cache/module.toml
  - modules/cache/env.toml
  - modules/cache/ts/src/config.mts
  - modules/cache/ts/src/tokens.mts
  - modules/cache/ts/src/provider.mts
  - modules/cache/ts/src/services/manager.mts
  - modules/cache/ts/src/services/guard.mts
  - modules/cache/ts/src/services/tenant-cache.mts
  - modules/cache/ts/src/services/sweep.mts
  - modules/cache/ts/src/jobs/sweep.job.mts
  - modules/cache/ts/src/services/peers.mts
  - modules/cache/ts/src/drivers/cache/fake.mts
  - modules/cache/ts/src/testing/index.mts
synced:
  commit: 1c9f602f6
  hash: sha256:cba6940a60bef9c920fc99a0b23c179ae3324dde075ceda741924fde710113e0
---

# Cache

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
  - [Choosing a Driver](#choosing-a-driver)
- [Reading and Writing](#reading-and-writing)
- [Remembering a Value](#remembering-a-value)
- [Counters](#counters)
- [Removing Values](#removing-values)
- [Keys per Tenant](#keys-per-tenant)
- [When the Cache Is Down](#when-the-cache-is-down)
- [The Database Driver](#the-database-driver)
  - [The Sweeper](#the-sweeper)
- [Cache in Python](#cache-in-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A cache keeps the result of slow work so that the next request skips it. The `cache` module gives
one manager over several stores. You pick the store in config: memory for one process, Redis for
a fleet, or your Postgres database when you run no Redis. The manager makes one promise: a cache
outage gives a miss and a warning, never an error to the caller. This page caches the episode
list of a show in the `podcasts` project, and counts the plays of an episode.

## Adding the Module {#adding-the-module}

```bash
lw add cache
```

`lw add` also adds the modules that `cache` requires: `kernel` and `db`. It writes the entry
`modules.cache` in `launchwright.config.ts` and merges the key `REDIS_URL` into `env.toml`. The key
is optional. Remove it when you do not use Redis.

## Configuration {#configuration}

The config section is `cache`. The `podcasts` project uses Redis, and prefixes each key with
`podcasts:` so that two apps on one Redis never meet:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    db: {},
    cache: {
      default: 'redis',
      drivers: { redis: { url: process.env['REDIS_URL'], prefix: 'podcasts:' } },
    },
  },
});
```

Boot builds each configured driver. A missing key fails the boot with `BootError` that names it,
for example `cache.drivers.redis.url`. No driver connects at boot. The
[reference page](../reference/modules/cache.md) lists every key.

### Choosing a Driver {#choosing-a-driver}

| Driver | Capabilities | Use |
|---|---|---|
| `memory` | `store` | One process. Keys expire, and a cap removes the least recently used entry. The default. |
| `redis` | `store`, `shared` | Production. Every app on one Redis shares the values. |
| `database` | `store`, `shared` | A project without Redis. Every app on one Postgres shares the values. |
| `none` | none | Turns the cache off. Every `get` is a miss, and `incr` returns `null`. |
| `fake` | `store` | Tests. It records each call and can simulate an outage. |

A deployed environment refuses the `memory` driver: the boot fails with `kernel.driver.local`, and
the error names the key `cache.default`. Each replica holds its own memory, so two replicas see two
caches. Choose `redis` or `database` for a deployed app. When the app runs on one replica only, add
`cache.memory` to `kernel.allowLocalDrivers`.

Set `default` to the name of the driver. A value passes as compact JSON, so `get` returns a copy.
A `Date` comes back as an ISO string. The Redis drivers of TS and Python write the same text, so
each language reads the keys of the other.

To use another driver per environment, set `drivers.<env>.cache` in `launchwright.config.ts`, as
[Configuration](../getting-started/configuration.md#drivers-per-environment) shows.

## Reading and Writing {#reading-and-writing}

The token `CACHE` gives the `CacheManager`. `get` returns the value, or `undefined` on a miss.
`set` stores a value with an optional time to live in milliseconds:

```ts
import { CACHE } from '@launchwrighthq/cache';

const cache = app.get(CACHE);

await cache.set('show:7:title', 'The Daily Build', 60_000);
const title = await cache.get<string>('show:7:title');
```

A `set` without a TTL removes an earlier expiry, so the key stays until you delete it. A value that
JSON cannot hold, a TTL that is not a positive integer, or a step that is not an integer throws
`cache.invalid`. That is a caller bug, so it always reaches the caller.

## Remembering a Value {#remembering-a-value}

`wrap(key, ttlMs, fn)` is the method you use most. It returns the cached value. On a miss, it runs
`fn`, stores the result and returns it:

```ts
const episodes = await cache.wrap(`show:${showId}:episodes`, 60_000, () => loadEpisodes(showId));
```

Concurrent calls for one key in one process share one run of `fn`. When 50 requests miss at the
same moment, the database sees one query. An error of `fn` reaches every waiting caller and is not
cached. TS does not cache an `undefined` result, so a loader that returns nothing runs again on
the next call.

## Counters {#counters}

`incr(key, by?, ttlMs?)` adds to an integer and returns the new value. The step is 1 by default.
The TTL applies only when the key has no expiry, so a counter window does not move on each call:

```ts
const plays = await cache.incr(`episode:${episodeId}:plays`, 1, 3_600_000);
```

`incr` is atomic. Parallel calls never lose a step. It returns `null` on the `none` driver and
during an outage, so treat the number as a hint and keep your source of truth in the database. A
value that is not an integer gives `cache.command`.

## Removing Values {#removing-values}

`del(key)` removes one key. `delPrefix(prefix)` removes every key with the prefix. Glob characters
in the prefix are literal:

```ts
await cache.del(`show:${showId}:title`);
await cache.delPrefix(`show:${showId}:`);
```

Remove the values of a show when an episode goes live. The `episode_published` listener of
[Events](events.md) is a good place for this call.

## Keys per Tenant {#keys-per-tenant}

The keys of the cache belong to no tenant. When two tenants use the key `front-page`, the second one
reads the value of the first. `tenantCache(cache)` gives a view that keeps them apart:

```ts
import { CACHE, tenantCache } from '@launchwrighthq/cache';

const cache = tenantCache(app.get(CACHE));

await cache.wrap('front-page', 60_000, () => loadFrontPage()); // one value per tenant
await cache.delPrefix(''); // every key of this tenant in the view
```

The view has `get`, `set`, `del`, `delPrefix`, `incr` and `wrap`. It stores the key `k` as
`tenant:<tenant id>:k`, with the [ambient tenant](../database/tables-tenancy.md#the-ambient-tenant)
at the time of the call. A call with no tenant throws `db.tenant.missing`. In `wrap`, callers of one
tenant share one run of `fn`, and callers of two tenants never do.

Use the plain cache for a value that all tenants share. To remove one key of the view for a tenant
from other work, call `del` inside `asTenant(tenantId, fn)`. Python has no view, so put the tenant
into the key there.

## When the Cache Is Down {#when-the-cache-is-down}

The manager wraps each driver in a guard. When a driver throws any error other than
`cache.invalid`:

- `get` returns a miss.
- `set`, `del` and `delPrefix` resolve.
- `incr` returns `null`.
- `wrap` runs `fn` and returns its value.

The guard logs the warning `cache unavailable, serving a miss` once per `warnIntervalMs` at most
(one minute by default). The fields are `driver`, `op`, `code`, `error` and `skipped`, the count of
failures since the last warning. The log never holds a key or a value. The Redis driver fails a
command after `commandTimeoutMs` (500 ms) and does not retry it, so an outage costs one timeout
per call at most.

> [!WARNING]
> A cache outage sends all load to the source. Size the database for the miss case, or an outage
> of Redis becomes an outage of the app.

## The Database Driver {#the-database-driver}

The `database` driver keeps one row per tenant and key in the table `cache_entries`. Run
`lw db schema`, `lw db diff cache` and `lw db migrate` to create it. The columns are `tenant`,
`key`, `value` (jsonb) and `expires_at`. The primary key is `(tenant, key)`.

```ts
cache: { default: 'database', drivers: { database: { tenant: 'api' } } },
```

`tenant` is the space of every row that the driver writes. The empty string is the shared space.
The database clock decides expiry, and `get` ignores an expired row.

### The Sweeper {#the-sweeper}

An expired row stays in the table until the sweeper deletes it. When the `database` driver is
configured and the app has the `queue` module, boot schedules the job `cache.sweep` on
`cache.drivers.database.sweepCron` (every 5 minutes). The job takes the leader lock `cache.sweep`,
so one process deletes, in batches of `sweepBatch` (1000) rows. A process without the lock logs
`cache.sweep.skipped`. A bad cron fails the boot with the key
`cache.drivers.database.sweepCron`.

Cache loads `queue` through `optionalPeer` with a local interface, so a project without the
package type-checks the cache sources. Without the `queue` module, nothing deletes the expired
rows. Call `sweepExpired` from your own timer:

```ts
import { sweepExpired } from '@launchwrighthq/cache';

await sweepExpired(db, { batch: 1000, signal });
```

See [Scheduling](scheduling.md) for the leader lock and the interval runner.

## Cache in Python {#cache-in-python}

`launchwright-cache` has the same drivers on redis-py and psycopg. The names follow Python
style:

```python
from launchwright.cache import CacheManager, CacheProvider
from launchwright.kernel import make_container

container = make_container([CacheProvider()], {"cache": {"default": "memory"}})
cache = await container.get(CacheManager)

episodes = await cache.wrap(f"show:{show_id}:episodes", 60_000, lambda: load_episodes(show_id))
plays = await cache.incr(f"episode:{episode_id}:plays", 1, ttl_ms=3_600_000)
await cache.delete_prefix(f"show:{show_id}:")
```

`get(key, default=None)` returns `default` on a miss. `delete` replaces `del`, because `del` is a
Python keyword. Python caches a `None` result of `wrap`. The Python settings take keys in camel
case or snake case. Python schedules no sweeper job: call `sweep_expired` or
`DatabaseCacheDriver.sweep()` yourself.

## Testing {#testing}

The `fake` driver keeps values in memory, records each call in `calls`, and throws while `down` is
`true`. The manager gives a guarded driver, and `inner` is the fake behind it:

```ts
import { CACHE, cacheProvider, type FakeCacheDriver, type GuardedCacheDriver } from '@launchwrighthq/cache';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

const app = createApp({
  providers: [cacheProvider],
  config: { cache: { default: 'fake' } },
  logger: jsonLogger({ write: () => undefined }),
});

afterEach(async () => {
  await app.shutdown();
});

describe('episode cache', () => {
  it('loads the episodes once for two calls', async () => {
    await app.boot();
    const cache = app.get(CACHE);
    let loads = 0;
    const load = async () => (loads += 1, ['ep-1', 'ep-2']);

    await cache.wrap('show:7:episodes', 60_000, load);
    await cache.wrap('show:7:episodes', 60_000, load);

    expect(loads).toBe(1);
  });

  it('runs the loader when the cache is down', async () => {
    await app.boot();
    const cache = app.get(CACHE);
    const fake = (cache.driver() as GuardedCacheDriver).inner as FakeCacheDriver;
    fake.down = true;

    expect(await cache.get('show:7:episodes')).toBeUndefined();
    expect(await cache.wrap('show:7:episodes', 60_000, async () => ['ep-1'])).toEqual(['ep-1']);
    expect(await cache.incr('episode:ep-1:plays')).toBeNull();
  });
});
```

`@launchwrighthq/cache/testing` also exports `cacheContract`, the suite that every driver passes,
and `testRedis()` for a test on the Redis of `lw test`. Run your own driver through the suite with
`runContract(cacheContract, () => new MyDriver(config))`. `runContract` comes from
`@launchwrighthq/kernel/testing`.

## Reference {#reference}

- [Module cache](../reference/modules/cache.md): every config key and export.
- [Driver kind cache](../reference/drivers/cache-cache.md): the cache driver contract.
- [Queues](queues.md): the module that runs the sweeper job.
- [Scheduling](scheduling.md): the leader lock of `cache.sweep`.
