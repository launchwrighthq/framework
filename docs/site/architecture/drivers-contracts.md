---
title: Drivers and Contracts
sources:
  - contracts/README.md
  - modules/kernel/README.md
  - modules/kernel/ts/src/services/driver.mts
  - modules/kernel/ts/src/services/manager.mts
  - modules/kernel/ts/src/testing/contract.mts
  - modules/kernel/py/src/launchwright/kernel/testing/contract.py
  - modules/kernel/py/src/launchwright/kernel/driver.py
  - modules/cache/README.md
  - modules/cache/ts/src/config.mts
  - modules/cache/ts/src/index.mts
  - modules/cache/ts/src/drivers/cache/contract.mts
  - modules/cache/ts/src/drivers/cache/fake.mts
  - modules/cache/ts/src/services/guard.mts
  - modules/cache/ts/src/services/manager.mts
  - modules/cache/ts/src/testing/contract.mts
  - modules/cache/ts/src/testing/index.mts
  - modules/cache/ts/tests/contract/cache.test.mts
  - modules/cache/fixtures/contract/cache.cases.json
  - cli/src/commands/make.mts
synced:
  commit: 54b8a7846
  hash: sha256:c300c48927e679cd2b29923cd0ef91d43006739df0b2db64e8c113d4c545a498
---

# Drivers and Contracts

- [Introduction](#introduction)
- [Drivers](#drivers)
  - [The Driver Interface](#the-driver-interface)
  - [Capabilities](#capabilities)
  - [The Contract File](#the-contract-file)
- [Managers](#managers)
  - [Choosing a Driver](#choosing-a-driver)
  - [Checking Drivers at Boot](#checking-drivers-at-boot)
  - [Adding a Driver](#adding-a-driver)
- [The Rules of Every Driver Kind](#the-rules)
- [Contract Suites](#contract-suites)
  - [The Cases File](#the-cases-file)
  - [Running a Suite](#running-a-suite)
- [Write a Driver](#write-a-driver)
  - [The Driver Class](#the-driver-class)
  - [Registering It](#registering-it)
  - [Running the Contract Suite](#running-the-contract-suite)
- [Shared Contracts](#shared-contracts)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A driver connects a module to one provider or one local backend. The `cache` module has the drivers
`redis`, `memory`, `database`, `none` and `fake`. The product code calls the module, and the config
picks the driver. A change of driver is a change of one config key.

A contract is the test suite that proves a driver. One suite exists for each driver kind, and every
driver of the kind runs it. This page covers drivers, managers and contracts. It ends with a driver
that the `podcasts` project writes for its cache, from the class to the passing contract suite. The
project is the one of [Installation](../getting-started/installation.md).

## Drivers {#drivers}

### The Driver Interface {#the-driver-interface}

Every driver implements `Driver` of the kernel:

| Member | Meaning |
|---|---|
| `name` | The driver name, for example `memory`. |
| `specVersion` | The version of the interface of the driver kind. A breaking change bumps it. |
| `capabilities` | The set of capability names that the driver gives. |
| `supports(cap)` | True when `capabilities` holds `cap`. |
| `allowsReplicaLocal` | Optional. True for a per-replica cache that a deployed environment accepts. See [Checking Drivers at Boot](#checking-drivers-at-boot). |

`BaseDriver` implements the four required members. A driver class extends it and passes the name, the spec
version and the capabilities to `super`. Each kind adds its own methods. The `CacheDriver` of the
`cache` module adds `get`, `set`, `del`, `delPrefix` and `incr`, and an optional `close`.

The subpath `@launchwrighthq/kernel/driver` exports `Driver` and `BaseDriver` alone. A driver that
must load without the kernel root imports them from there. The captcha drivers of `abuse` do this,
so the `@launchwrighthq/abuse/checks` entry runs in an app without the kernel app.

### Capabilities {#capabilities}

The core interface of a kind stays small. An optional ability is a named capability. A caller or a
manager checks `driver.supports(name)` and fails fast when the driver lacks it. The `cache` kind has
two capabilities:

| Capability | Meaning |
|---|---|
| `store` | The driver keeps values. The `none` driver does not. |
| `shared` | Other processes see the same values, as with Redis. |

A driver lists only the capabilities that it gives in full. The contract suite adjusts its checks
to the capabilities, so a driver without `store` must miss on every `get`.

### The Contract File {#the-contract-file}

Each kind has a contract file, `drivers/<kind>/contract.mts` (`contract.py` in Python). It holds the
interface, the capability names and the spec version. This is the head of the cache contract:

```ts
/** The version of the CacheDriver interface. A breaking change bumps it. */
export const CACHE_SPEC_VERSION = '1';

export type CacheCapability = 'store' | 'shared';
```

This block is cut. The file also holds the `CacheDriver` interface, with a comment on each method.
The comments state the rules that the suite checks, such as "a key without `ttlMs` does not expire".

## Managers {#managers}

A manager holds the drivers of one kind. A module subclasses `Manager`, names the kind and lists the
built-in driver factories. `CacheManager` is the example:

```ts
export class CacheManager extends Manager<CacheDriver> {
  protected readonly kind = 'cache';
  protected readonly drivers: Record<string, DriverFactory<CacheDriver>> = {
    redis: (cfg) => new RedisCacheDriver(cfg),
    memory: (cfg) => new MemoryCacheDriver(cfg),
    none: () => new NoneCacheDriver(),
    fake: () => new FakeCacheDriver(),
    // database: ... (needs the db module, cut here)
  };
}
```

This block is cut. The real class also builds the `database` driver and adds methods such as
`get`, `set` and `wrap`.

### Choosing a Driver {#choosing-a-driver}

A manager takes a `ManagerConfig`: the `default` driver name and the settings of each driver in
`drivers`. `driver()` gives the default driver. `driver('redis')` gives a named one. A manager builds
each driver once and keeps it. A factory gets the settings of its driver and the container.

A name that no factory has throws `kernel.driver.unknown`. The message lists the known drivers. A
factory that throws gets wrapped in `kernel.driver.build`, with the key when the cause names one.
[Configuration](../getting-started/configuration.md#drivers-per-environment) shows how a project
picks a driver for each environment.

`build(name, overrides)` gives a new driver on each call, for a driver per account or binding. Its
settings are the configured settings of `name` with each top-level key of `overrides` on top, and
the factory validates them. The manager does not cache or close the driver, and `driver(name)` keeps
its own. Python takes `build(name, **overrides)`. The errors are those of `driver()`.

```ts
const showCache = app.get(CACHE).build('redis', { prefix: 'show:42:' }); // the redis settings, own prefix
await showCache.close?.(); // the caller closes it
```

A driver entry with the key `driver` uses the factory of that driver. So two drivers of one kind
run under two names, in TS and Python. The factory gets the entry without the key `driver`. An
entry without the key uses the factory of its own name. `factoryName(name)` (Python
`factory_name`) gives the factory name of an entry.

```ts
cache: {
  default: 'feeds',
  drivers: {
    feeds: { driver: 'redis', url: redisUrl, prefix: 'feeds:' },
    episodes: { driver: 'redis', url: redisUrl, prefix: 'episodes:' },
  },
}
```

### Checking Drivers at Boot {#checking-drivers-at-boot}

The `boot()` of a module provider calls `checkDrivers()`. It builds the default driver and every
driver that the config lists, so a bad key fails the boot and not the first call. Each failure is a
`BootError` that names the module, the key and the env file:

| Code | Fails when |
|---|---|
| `kernel.driver.unknown` | The config names a driver, or a `driver` key, that no factory has. |
| `kernel.driver.config` | A driver cannot build, for example a missing key. The key reads `<kind>.drivers.<name>.<key>`. |
| `config.key.unknown` | The config of a driver holds a key that the driver does not declare, for example `mail.drivers.resend.apiKye`. Every driver config is strict. |
| `kernel.driver.local` | The environment is in `kernel.deployedEnvs` and the driver is in `kernel.localDrivers`, which is `fake`, `log` and `memory` by default. |
| `kernel.driver.capability` | A driver lacks a capability of the manager's `requiredCapabilities`. |

The local-driver check reads the factory name, so `{ driver: 'fake' }` is a local driver. Python
`check_drivers()` makes the same check during the boot of the container. A deployed environment
refuses `memory` because each replica holds its own copy of the state. The cache `memory` driver
fails the check. To allow a local driver in a deployed environment, add `<kind>.<driver>` to
`kernel.allowLocalDrivers`, for example `cache.memory` for an app with one replica.

A driver that holds only a per-replica cache sets `allowsReplicaLocal: true` (Python
`allows_replica_local = True`). The check then accepts it under any name. Set it only when a
stale copy on another replica changes no answer.

### Adding a Driver {#adding-a-driver}

A project adds a driver without a change to the framework. `extend(name, factory)` adds a factory, or
replaces the factory of that name, and drops a driver that it already built:

```ts
app.get(CACHE).extend('counting', () => new CountingCache());
```

The config then selects the driver by name. The call must run before `boot()` of the module
provider, which is the `register()` of a project provider that requires the module. [Write a
Driver](#write-a-driver) shows the whole path.

## The Rules of Every Driver Kind {#the-rules}

1. The contract file `drivers/<kind>/contract.mts` (or `contract.py`) holds the interface, the
   capabilities and the spec version.
2. The core interface is small. An optional ability is a named capability. A module checks
   `driver.supports(name)` at boot and fails fast.
3. A kind whose drivers call a provider accepts `providerOptions: { <driver>: {...} }` on each call.
   Data that only one provider has comes back in `providerMetadata`.
4. One contract suite per kind checks every driver, `fake` included. A project runs the same suite on
   its own driver.
5. Every kind has a `fake` driver. A kind has a `log` or `none` driver where a no-op is useful.
6. A breaking change bumps the spec version and ships a codemod.

## Contract Suites {#contract-suites}

`defineContract(kind, specVersion, cases, opts)` of `@launchwrighthq/kernel/testing` builds a suite.
A case has a `name` and a `run(driver)` function. The `cache` module exports its suite as
`cacheContract` from `@launchwrighthq/cache/testing`. The suite holds 13 cases, among them
"a value expires after its ttl" and "invalid values and arguments fail with cache.invalid".

### The Cases File {#the-cases-file}

The names of the cases live in a JSON file that both languages read:
`modules/<module>/fixtures/contract/<kind>.cases.json`. The TS suite and the Python suite use one
file, so the two cannot drift. The head of the cache file reads:

```json
{
  "kind": "cache",
  "specVersion": "1",
  "cases": [
    { "name": "get of a missing key gives a miss" },
    { "name": "set then get returns the value, or a miss without store" },
    { "name": "values pass as JSON" }
  ]
}
```

This block shows the first three of 13 cases. The cache suite passes the file in the option
`casesFile` as `moduleFixture(import.meta.url, 'contract/cache.cases.json')`. Python reads the folder
with `module_fixture("launchwright.cache", "contract")`. Both resolve to the copy in an installed
npm package or wheel, and to `modules/cache/fixtures/` in a framework checkout. With the option
`casesFile`, `defineContract` checks the file. A code case that the file lacks fails with `kernel.contract.case`. A file case with no code
runs through the `data` function when it has `input` and `expect`, and fails with
`kernel.contract.missing` otherwise. A wrong `kind` or `specVersion`, or a repeated name, fails with
`kernel.contract.invalid`.

### Running a Suite {#running-a-suite}

`runContract(suite, make)` registers a Vitest `describe` block. It builds a new driver with `make()`
for each case. The first case checks that the driver's `specVersion` equals the suite's. The cache
module runs the suite on all its drivers in one file:

```ts
runContract(cacheContract, () => new MemoryCacheDriver());
runContract(cacheContract, () => new NoneCacheDriver());
runContract(cacheContract, () => new FakeCacheDriver());
```

A driver for a hosted provider runs the suite against recorded HTTP exchanges. The test then needs no
credential and makes no live call.

## Write a Driver {#write-a-driver}

The `podcasts` project wants to know how often the feed hits the cache. It writes the driver
`counting`, a cache that counts hits. The driver follows five steps: read the contract, extend
`BaseDriver`, register it, select it in the config, and run the suite.

### The Driver Class {#the-driver-class}

The class extends `BaseDriver` and implements `CacheDriver`. It passes the name, the spec version
constant and the capabilities that it gives in full. This driver stores values, so it gives `store`.
It delegates the storage to `MemoryCacheDriver`:

```ts
import { CACHE_SPEC_VERSION, type CacheDriver, MemoryCacheDriver } from '@launchwrighthq/cache';
import { BaseDriver } from '@launchwrighthq/kernel';

export class CountingCache extends BaseDriver implements CacheDriver {
  hits = 0;
  private readonly inner = new MemoryCacheDriver();

  constructor() {
    super('counting', CACHE_SPEC_VERSION, ['store']);
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const value = await this.inner.get<T>(key);
    if (value !== undefined) this.hits += 1;
    return value;
  }

  set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    return this.inner.set(key, value, ttlMs);
  }

  del(key: string): Promise<void> {
    return this.inner.del(key);
  }

  delPrefix(prefix: string): Promise<void> {
    return this.inner.delPrefix(prefix);
  }

  incr(key: string, by?: number, ttlMs?: number): Promise<number | null> {
    return this.inner.incr(key, by, ttlMs);
  }
}
```

### Registering It {#registering-it}

The project provider adds the factory in `register()`. It requires `cache`, so the manager exists.
Every `register()` ends before the first `boot()`, so `checkDrivers()` finds the driver:

```ts
import { CACHE } from '@launchwrighthq/cache';
import { provider } from '@launchwrighthq/kernel';
import { CountingCache } from '../domain/counting-cache.mts';

export const podcastsProvider = provider({
  name: 'podcasts',
  requires: ['cache'],
  register(app) {
    app.get(CACHE).extend('counting', () => new CountingCache());
  },
});
```

The config selects the driver by name:

```ts
modules: {
  cache: { default: 'counting' },
},
```

### Running the Contract Suite {#running-the-contract-suite}

The contract test of the project runs the suite of the kind on the new driver. The file mirrors the
driver file, in the `contract` tier:

```ts
import { runContract } from '@launchwrighthq/kernel/testing';
import { cacheContract } from '@launchwrighthq/cache/testing';
import { CountingCache } from '../../src/domain/counting-cache.mts';

runContract(cacheContract, () => new CountingCache());
```

Run it with `lw test`:

```bash
lw test apps/api/tests/contract/counting-cache.test.mts
```

The driver passes when every case passes, the spec version case included. A driver that fails
a case does not match the kind, so fix the driver and leave the suite as it is. In the framework
repo, `lw make:driver <module> <kind> <name>` writes the driver file. It also writes `contract.mts`,
`fake.mts`, the cases file and the contract suite when the kind lacks them, and adds the driver to
the contract test.

## Shared Contracts {#shared-contracts}

A driver contract is one kind of contract. The `contracts/` folder at the root of the repo holds the
other kind: JSON Schemas that the TS side and the Python side both read. A change there is
a change for both languages.

| File | Holds |
|---|---|
| `env.schema.json` | The format of one `env.toml` file. |
| `jobs/table.json` | The columns of the job table. |
| `jobs/states.json` | The job states and the allowed changes. |
| `jobs/effects.json` | The states of one row of the effect ledger and the allowed changes. |
| `llm-routing.schema.json` | The task-to-profile chains of the `llm` module, and the limits of each task (`timeoutMs`, `attempts`, `budgetMs`). |
| `storage-keys.schema.json` | The object key templates and the presign rules of `storage`. |
| `config.schema.json` | The document that the `config` module exports from the zod config sections. |
| `events/envelope.schema.json` | The outbox row of one event. |
| `lab/meta.schema.json`, `lab/answer.schema.json`, `lab/run.schema.json` | The `meta.json` of one experiment of the `lab` module, one stored answer, and the `run.json` of one run. |

A TS job producer and a Python worker use the same job rows with no adapter. [TypeScript and
Python](typescript-python.md) explains the two sides.

## Testing {#testing}

Most tests of product code use the `fake` driver and need no contract suite. The fake of the cache
records each call in `calls` and throws `cache.unavailable` while `down` is true. The manager wraps
each driver in a guard, so an outage gives a miss and never an error. This test proves that the feed
survives a cache outage:

```ts
import { CACHE, cacheProvider, type FakeCacheDriver, type GuardedCacheDriver } from '@launchwrighthq/cache';
import { type App, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

describe('cache outage', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('gives a miss when the cache is down', async () => {
    app = createApp({ providers: [cacheProvider], config: { cache: { default: 'fake' } }, env: 'test' });
    await app.boot();
    const guarded = app.get(CACHE).driver() as GuardedCacheDriver;
    (guarded.inner as FakeCacheDriver).down = true;
    expect(await app.get(CACHE).get('episodes:list')).toBeUndefined();
  });
});
```

## Reference {#reference}

- [Module kernel](../reference/modules/kernel.md): `Driver`, `BaseDriver`, `Manager`, `defineContract` and `runContract`.
- [Module cache](../reference/modules/cache.md) and [driver kind cache](../reference/drivers/cache-cache.md): the example kind. Each kind has a generated page like it.
- [Kernel and Container](kernel-container.md) and [Providers](providers.md): where a manager is bound.
- [TypeScript and Python](typescript-python.md): the Python contract suite.
- [Fakes](../testing/fakes.md) and [Contract Suites](../testing/contract-suites.md): the testing guides.
