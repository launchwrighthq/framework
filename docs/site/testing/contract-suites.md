---
title: Contract Suites
sources:
  - modules/testing/README.md
  - modules/testing/ts/src/services/templates/contract.mts
  - modules/testing/ts/src/services/make-contract.mts
  - modules/testing/ts/src/services/anatomy.mts
  - modules/kernel/ts/src/testing/contract.mts
  - modules/kernel/ts/src/testing/index.mts
  - modules/kernel/ts/src/services/driver.mts
  - modules/kernel/ts/src/services/manager.mts
  - modules/kernel/ts/src/config.mts
  - modules/kernel/py/src/launchwright/kernel/testing/contract.py
  - modules/cache/ts/src/drivers/cache/memory.mts
  - modules/cache/ts/src/testing/contract.mts
  - modules/cache/ts/tests/contract/cache.test.mts
  - modules/cache/fixtures/contract/cache.cases.json
synced:
  commit: ba2a3a671
  hash: sha256:57aaa0b4171aa6fc10686c16905915e68b7808ff442917a783d3e1c9588dee70
---

# Contract Suites

- [Introduction](#introduction)
- [Running a Suite on Your Driver](#running-a-suite-on-your-driver)
  - [Writing the Driver](#writing-the-driver)
  - [Binding the Driver to the Suite](#binding-the-driver-to-the-suite)
  - [Registering the Driver](#registering-the-driver)
  - [Python](#python)
- [Reading a Failure](#reading-a-failure)
- [The Cases File](#the-cases-file)
- [Defining a Suite for a New Kind](#defining-a-suite-for-a-new-kind)
  - [Cases With Data](#cases-with-data)
  - [Generating the Files](#generating-the-files)
- [Checking Case Names](#checking-case-names)
- [Reference](#reference)

## Introduction {#introduction}

A driver kind, such as `cache` or `mail.transport`, is an interface that many drivers implement. A
contract suite is the list of checks that every driver of the kind must pass. The suite runs on the
`fake` driver and on each real driver, so a test that passes on the fake tests real behavior. When
your project adds a driver, you run the suite of the kind on it. This page adds a driver to the cache
of the `podcasts` project. It prefixes every key with `podcasts:`.

## Running a Suite on Your Driver {#running-a-suite-on-your-driver}

The steps follow [Drivers and Contracts](../architecture/drivers-contracts.md): write the class,
bind it to the suite, then register it.

### Writing the Driver {#writing-the-driver}

A driver extends `BaseDriver` and implements the interface of its kind. The constructor takes the
name, the spec version constant of the kind and the capabilities that the driver gives in full. This
driver wraps the memory driver of the cache module:

```ts
import { type CacheDriver, CACHE_SPEC_VERSION, MemoryCacheDriver } from '@launchwrighthq/cache';
import { BaseDriver } from '@launchwrighthq/kernel';

export class PodcastsCache extends BaseDriver implements CacheDriver {
  private readonly inner = new MemoryCacheDriver();

  constructor(private readonly prefix = 'podcasts:') {
    super('podcasts', CACHE_SPEC_VERSION, ['store']);
  }

  get<T = unknown>(key: string): Promise<T | undefined> {
    return this.inner.get<T>(this.prefix + key);
  }

  set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    return this.inner.set(this.prefix + key, value, ttlMs);
  }

  del(key: string): Promise<void> {
    return this.inner.del(this.prefix + key);
  }

  delPrefix(prefix: string): Promise<void> {
    return this.inner.delPrefix(this.prefix + prefix);
  }

  incr(key: string, by?: number, ttlMs?: number): Promise<number | null> {
    return this.inner.incr(this.prefix + key, by, ttlMs);
  }
}
```

A driver that claims a capability must honor it. The `store` capability says that values persist. A
driver without it must miss on every `get` and return `null` from `incr`.

### Binding the Driver to the Suite {#binding-the-driver-to-the-suite}

`runContract(suite, make)` registers a `describe` block. It builds a new driver for each case. The
first case checks that the `specVersion` of the driver equals the one of the suite. The file is
`tests/contract/cache.test.mts`, named after the kind:

```ts
import { runContract } from '@launchwrighthq/kernel/testing';
import { cacheContract } from '@launchwrighthq/cache/testing';
import { PodcastsCache } from '../../src/podcasts-cache.mts';

runContract(cacheContract, () => new PodcastsCache());
```

Run it like any test:

```bash
lw test apps/api/tests/contract/cache.test.mts
```

A driver that calls a provider runs the suite against recorded HTTP exchanges, so a test never needs
a credential. [Recorded HTTP](recorded-http.md) shows the setup.

### Registering the Driver {#registering-the-driver}

A kind with a manager takes `manager.extend(name, factory)` in a provider of your project. The config
then picks the driver by name, as [Configuration](../getting-started/configuration.md#drivers-per-environment)
shows:

```ts
manager.extend('podcasts', () => new PodcastsCache());
```

```ts
drivers: { production: { cache: 'podcasts' } },
```

A deployed environment refuses a driver whose name is in `kernel.localDrivers` with
`kernel.driver.local`. The default list is `fake`, `log` and `memory`. The name `podcasts` passes,
but the driver keeps each value in the memory of one process, so each replica has its own copy. A
driver that is a per-replica cache by design sets `allowsReplicaLocal` to `true`, and a deployed
environment then accepts it. For an app with one replica, `kernel.allowLocalDrivers` accepts one
`<kind>.<driver>` entry, such as `cache.memory`.

### Python {#python}

The Python helper is `contract_tests(suite, make)`. It returns a pytest function with one test for
each case. Assign it to a `test_` name in the file `tests/contract/test_cache.py`:

```python
from launchwright.cache import MemoryCacheDriver
from launchwright.cache.testing import CACHE_CONTRACT
from launchwright.kernel.testing import contract_tests

test_memory_contract = contract_tests(CACHE_CONTRACT, MemoryCacheDriver)
```

## Reading a Failure {#reading-a-failure}

Each case is one `it`, and its title is the case name. A red run names the case and the driver
check that failed. For example, the cache suite has the case `get returns a copy`. A driver that
returns the stored object fails it. Fix the driver, not the suite.

> [!WARNING]
> Never edit the suite or the cases file of a framework module to make your driver pass. The suite
> defines the kind. A case that your driver cannot meet means that the driver does not implement the
> kind.

## The Cases File {#the-cases-file}

Each kind lists its case names in `fixtures/contract/<kind>.cases.json`. TypeScript and Python read
the same file, so both suites check the same behaviors. The cache file starts like this:

```json
{
  "kind": "cache",
  "specVersion": "1",
  "cases": [
    { "name": "get of a missing key gives a miss" },
    { "name": "set then get returns the value, or a miss without store" }
  ]
}
```

The real file lists 13 cases. `runContract` runs the cases in file order. A suite with a case that the
file lacks fails with `kernel.contract.case`. A file with a wrong `kind`, a wrong `specVersion`, a
repeated name or no `cases` array fails with `kernel.contract.invalid`.

## Defining a Suite for a New Kind {#defining-a-suite-for-a-new-kind}

A module that adds a kind exports a suite built with `defineContract(kind, specVersion, cases, options)`
from `@launchwrighthq/kernel/testing`. Each case has a `name` and a `run(driver)` function. Pass the
cases file in `casesFile`, and find it with `moduleFixture(import.meta.url, '<path>')` of
`@launchwrighthq/kernel`:

```ts
import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { TRANSCRIBER_SPEC_VERSION, type TranscriberDriver } from '../drivers/transcriber/contract.mts';

export const transcriberContract = defineContract<TranscriberDriver>(
  'transcriber',
  TRANSCRIBER_SPEC_VERSION,
  [
    {
      name: 'a missing episode gives an empty transcript',
      async run(driver) {
        expect(await driver.transcript('missing')).toEqual('');
      },
    },
  ],
  { casesFile: moduleFixture(import.meta.url, 'contract/transcriber.cases.json') },
);
```

`moduleFixture` gives the URL of `fixtures/<path>` of the module that holds the calling file. An
installed npm package or wheel reads its own copy of the file. A framework checkout reads
`modules/<module>/fixtures/`. A source file with no `package.json` above it fails with
`kernel.fixture.package`. The Python suite reads its folder with
`module_fixture("launchwright.<module>", "contract")` of `launchwright.kernel`, which gives a `Path`.

A package carries a fixture folder only when it lists the folder. The npm package lists `contract`
in `launchwright.fixtures` of `ts/package.json`. The wheel has the entry
`"../fixtures/contract" = "launchwright/<module>/fixtures/contract"` in the hatch `force-include`
table of `py/pyproject.toml`. Without the entry, the suite of an installed package cannot find its
cases file.

### Cases With Data {#cases-with-data}

A file case with `input` and `expect` needs no code when the suite passes `data`. The `data` option
runs the input on the driver and returns the result. An object `expect` is a partial match. Any other
`expect` is a strict equal. A file case with neither code nor data fails with `kernel.contract.missing`:

```ts
{ casesFile: moduleFixture(import.meta.url, 'contract/transcriber.cases.json'),
  data: (driver, input) => driver.transcript(String(input)) }
```

### Generating the Files {#generating-the-files}

`lw make:contract <module>.<kind>` works in the framework repo or in a module folder, where
`modules/<module>/module.toml` exists. It writes the cases file, the TypeScript and Python suites, and
the test file on the fake driver. The suites read the cases through `moduleFixture` and
`module_fixture`. The command also adds `contract` to `launchwright.fixtures` of `ts/package.json`
and the `force-include` entry to `py/pyproject.toml`. A second kind joins the existing suite files. The command stops before
the first write when the cases file exists:

```bash
lw make:contract transcripts.transcriber
```

In a project with no `modules/` folder, such as `podcasts`, the command fails with
`no module for the driver kind transcriber`. Write the cases file by hand at
`fixtures/contract/transcriber.cases.json`, with the shape of [The Cases File](#the-cases-file). Then
write the suite with `defineContract` as above, and bind each driver with `runContract`. Fill the
cases in the file.

## Checking Case Names {#checking-case-names}

`lw module check` compares the case names of the cases file with each language suite:

| Rule | Finding |
|---|---|
| `contract.cases-file` | A suite without a cases file. |
| `contract.missing` | A case in the file that a language suite lacks. |
| `contract.extra` | A suite case that the file does not list. |
| `contract.computed` | The suite builds names in code, so the check cannot find a missing name. Spell each name as a plain string. |

A case with `input` and `expect` needs no code in the suite.

## Reference {#reference}

- [Drivers and Contracts](../architecture/drivers-contracts.md): the driver model and the spec version.
- [Module cache](../reference/modules/cache.md) and [Driver kind cache](../reference/drivers/cache-cache.md):
  the suite of this page.
- [Fakes](fakes.md): the fake driver that every suite runs on.
- [Recorded HTTP](recorded-http.md): contract tests of a driver that calls a provider.
- [TypeScript and Python](../architecture/typescript-python.md): the two language sides of one suite.
