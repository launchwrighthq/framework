---
title: TypeScript and Python
sources:
  - contracts/README.md
  - modules/kernel/README.md
  - modules/kernel/py/src/launchwright/kernel/__init__.py
  - modules/kernel/py/src/launchwright/kernel/manager.py
  - modules/kernel/py/src/launchwright/kernel/provider.py
  - modules/kernel/py/src/launchwright/kernel/settings.py
  - modules/kernel/py/src/launchwright/kernel/boot.py
  - modules/kernel/py/src/launchwright/kernel/health.py
  - modules/kernel/py/src/launchwright/kernel/crypto.py
  - modules/kernel/py/src/launchwright/kernel/signature.py
  - modules/kernel/py/src/launchwright/kernel/services/fetch.py
  - modules/kernel/fixtures/shared-helpers.cases.json
  - modules/kernel/py/src/launchwright/kernel/driver.py
  - modules/kernel/py/src/launchwright/kernel/testing/contract.py
  - modules/cache/README.md
  - modules/cache/ts/src/config.mts
  - modules/cache/ts/src/provider.mts
  - modules/cache/ts/src/services/manager.mts
  - modules/cache/py/src/launchwright/cache/__init__.py
  - modules/cache/py/src/launchwright/cache/provider.py
  - modules/cache/py/src/launchwright/cache/settings.py
  - modules/cache/py/src/launchwright/cache/drivers/cache/contract.py
  - modules/cache/py/src/launchwright/cache/services/manager.py
  - modules/cache/py/tests/contract/test_cache.py
  - modules/lab/README.md
  - modules/auth/py/src/launchwright/auth/__init__.py
  - modules/webhooks/py/src/launchwright/webhooks/__init__.py
synced:
  commit: 6a19ea6e1
  hash: sha256:7c8dcba0d40f9f93f2293788077ade5dbf11f6bc4531cdafa8e8ee2d74f897c4
---

# TypeScript and Python

- [Introduction](#introduction)
- [One Concept, Two Languages](#one-concept-two-languages)
- [Using a Module from Python](#using-a-module-from-python)
  - [Installing the Package](#installing-the-package)
  - [Settings](#settings)
  - [Building the Container](#building-the-container)
- [Writing a Python Provider](#writing-a-python-provider)
  - [Decorating a Service](#decorating-a-service)
- [Drivers in Python](#drivers-in-python)
  - [Names that Differ](#names-that-differ)
  - [Sync Code](#the-sync-facade)
  - [Writing in the Caller's Transaction](#writing-in-the-callers-transaction)
- [What Both Sides Share](#what-both-sides-share)
- [Which Side Does What](#which-side-does-what)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

Launchwright has a TypeScript side and a Python side. The TypeScript side runs the HTTP server, the
console and the client apps. The Python side runs work that suits Python, such as a queue worker or
an AI job. Both sides use the same concepts, the same config sections and the same data contracts.

A module has a package for each side that it supports. The `cache` module has `@launchwrighthq/cache`
and `launchwright-cache`. This page shows the running example of the `podcasts` project of
[Installation](../getting-started/installation.md) on both sides. A Python worker of `podcasts` reads
the episode list through the same cache as the API.

## One Concept, Two Languages {#one-concept-two-languages}

The Python kernel (`launchwright-kernel`) gives each TypeScript concept a Python form. The container
is dishka.

| Concept | TypeScript | Python |
|---|---|---|
| Package | `@launchwrighthq/kernel` | `launchwright-kernel`, imported as `launchwright.kernel` |
| Container | `createApp`, `Container` | `make_container`, a dishka `AsyncContainer` |
| Key of a binding | `token<T>(name)` | The type itself |
| Provider | `provider({ name, requires, config, register, boot, shutdown })` | A subclass of `Provider` with `name`, `requires`, `section`, `settings_model`, `eager`, `register` and `boot` |
| Lifetimes | `singleton`, `scoped`, `transient`, `instance` | dishka scopes `APP` and `REQUEST`, and `from_context` |
| Config section | `ConfigStore.section<T>(name)`, zod | `Settings.section(name, Model)`, pydantic |
| Driver | `Driver`, `BaseDriver` | `Driver`, `BaseDriver` |
| Driver manager | `Manager` with `driver`, `build(name, overrides)`, `extend`, `checkDrivers` | `Manager` with `driver`, `build(name, **overrides)`, `extend`, `check_drivers` |
| Boot rules | `app.bootRule(name, check)` | `app.boot_rule(name, check)` on the `BootContext` of `register` |
| Lifecycle | `app.lifecycle`, `app.stop()`, `stopOnSignals(app)` | `Lifecycle` at APP scope, `stop_container(container)`, `run_until_signal(container)` |
| Errors | `LaunchwrightError`, `BootError` | `LaunchwrightError`, `BootError` |
| Contract suite | `defineContract`, `runContract` | `define_contract`, `contract_tests` |
| Env profiles | `envProfiles(env, prefix, { tasks, refs })` | `env_profiles(env, prefix, *, tasks, refs=None)` |

The TS container is a service locator that a provider fills. The Python container is built once from
the providers, and a class asks for a service by type. The two read the same manifest, the same
`requires` order and the same driver rules.

## Using a Module from Python {#using-a-module-from-python}

### Installing the Package {#installing-the-package}

`lw add cache` adds the Python package to the `pyproject.toml` of a project that has one. A module
with `languages = ["ts", "py"]` has both packages. A module with `["ts"]` only has no Python side.
[Modules and Manifests](modules-manifests.md) covers the field.

### Settings {#settings}

`Settings` is a read-only mapping from a section name to its values. `section(name, Model)` validates
one section with pydantic. A missing section validates as an empty mapping, so a model with defaults
needs no entry. The `cache` module reads the same section as the TS side:

```python
from launchwright.cache import CacheSettings

settings = {"cache": {"default": "memory", "warnIntervalMs": 60_000}}
```

`CacheSettings` takes snake case and camel case keys, so the shared config works as it is. A bad key
raises a `BootError` that names the module, the key and the env file.

### Building the Container {#building-the-container}

`make_container(providers, settings)` runs the `register(app)` of each provider, then the boot
rules, then validates each section and runs the `boot()` of each provider in `requires` order. It
returns the dishka container. A service is a type. Ask the container for it.
The worker of `podcasts` fills the episode cache the way the API does:

::: code-group

```ts [TypeScript]
import { CACHE, cacheProvider } from '@launchwrighthq/cache';
import { createApp } from '@launchwrighthq/kernel';

const app = createApp({ providers: [cacheProvider], config: { cache: { default: 'memory' } } });
await app.boot();
const episodes = await app.get(CACHE).wrap('episodes:list', 60_000, loadEpisodes);
await app.shutdown();
```

```python [Python]
import asyncio

from launchwright.cache import CacheManager, CacheProvider
from launchwright.kernel import make_container


async def load_episodes() -> list[dict[str, str]]:
    return [{"id": "1", "title": "Pilot"}]


async def main() -> None:
    container = make_container([CacheProvider()], {"cache": {"default": "memory"}})
    cache = await container.get(CacheManager)
    episodes = await cache.wrap("episodes:list", 60_000, load_episodes)
    print(episodes)
    await container.close()


asyncio.run(main())
```

:::

Closing the container closes the manager, which closes its drivers. The TS `shutdown()` does the
same. `await stop_container(container)` is the Python `app.stop()`: it runs the lame-duck window
and the drain hooks of the `Lifecycle` with the `kernel.lifecycle` keys, then closes the container.
A hook still open at the deadline is cancelled, and a failed hook gives `kernel.drain`.

`await run_until_signal(container)` is the Python `stopOnSignals(app)`. It waits for SIGTERM or
SIGINT on the running loop, runs `stop_container` and exits the process. The exit code is 0 after
the drain and 1 after a failed drain. A second signal cancels the drain and exits 130
(`EXIT_AGAIN`). The old signal handlers come back before the exit. Call it in the main thread,
else `kernel.signal.thread`:

```python
asyncio.run(run_until_signal(container))  # the process exits with the code of the stop
```

`wrap` has the single-flight rule on both sides: concurrent calls for one key share one run of the
loader.

`make_container(providers, settings, app="worker.broker")` builds the container of one app or
process, as `createApp({ app })` does in TS. It reads `contracts/apps.json` under `root` (default:
the project root of the current folder) and wires only the providers of the modules of that app or
process, with the modules that they require. An unknown app raises `kernel.apps.unknown`, an app
that does not run Python raises `kernel.apps.runtime`, and a listed module with no passed provider
raises `kernel.module.not_in_app`. A type of a module outside the app raises dishka's
`NoFactoryError`. The result is a plain `AsyncContainer`, so code on an event loop, such as a
broker app, takes it as it is. [Sync Code](#the-sync-facade) builds the same selection.

The container provides `Target` at APP scope: the `app` and the `process` of that call, and the
`host` name. `name` is `<app>.<process>`, or `<app>` without a process, and `instance` is
`<name>@<host>`. Both are `None` in a container without an app.

## Writing a Python Provider {#writing-a-python-provider}

A Python provider is a dishka `Provider` with a few class fields. `name` is the module name.
`requires` lists the providers that boot first. `boot(settings)` runs once, in `requires` order, and
fails fast. A `@provide` method binds a service. This is the Python twin of the provider of
`podcasts`:

```python
from dishka import Scope, provide
from launchwright.cache import CacheManager
from launchwright.kernel import Provider

from podcasts.feed import FeedService


class PodcastsProvider(Provider):
    name = "podcasts"
    requires = ("cache",)
    scope = Scope.APP

    @provide
    def feed(self, cache: CacheManager) -> FeedService:
        return FeedService(cache)
```

A provider that sets `section` and `settings_model` gets its section validated at boot, and the model
instance comes from the container at APP scope. `CacheProvider` does this with `CacheSettings`. A
later provider overrides an earlier binding of one type, as a later TS binding wins a token. A
`requires` name with no provider raises `kernel.provider.missing`, and a cycle raises
`kernel.provider.cycle`.

`register(app)` runs for every provider before any `boot()`. `app` is a `BootContext`: it holds
`settings`, `kernel`, `lifecycle`, `health`, `env`, `deployed`,
`allows_driver(kind, driver, *, replica_local=False)` and `has(type)`.
A provider adds a boot rule and a drain hook there, as a TS provider does in `register()`:

```python
from launchwright.kernel import BootContext, Provider, RuleFinding


def cache_is_set(app: BootContext) -> RuleFinding | None:
    if app.settings.get("cache"):
        return None
    return RuleFinding("cache.default", "the feed needs a cache")


class PodcastsProvider(Provider):
    name = "podcasts"

    def register(self, app: BootContext) -> None:
        app.boot_rule("podcasts.cache-set", cache_is_set)
        app.lifecycle.on_drain("podcasts", finish_current_feed)  # async (ctx: DrainContext) -> None
```

A check returns None, a reason, or `RuleFinding(key, reason)`. A finding, or a check that raises,
fails the boot with `BootError('kernel.boot.rule')`. The environment is the one that the env file
names: `.env.production` gives `production`. In an environment of `kernel.deployedEnvs`,
`check_drivers()` refuses a local driver with `kernel.driver.local`, as in TS. So a Python process
of such an environment that runs a `fake`, `log` or `memory` driver does not boot. Choose a real
driver, or add `<kind>.<driver>` to `kernel.allowLocalDrivers`. A driver class with
`allows_replica_local = True` passes the check.

`app.health` is the `HealthRegistry` of the app, with the shape of the TS registry. A provider adds a
check there with `app.health.register(name, check)`, where `check` is an async function that returns
`HealthResult(ok, detail)`. A check that raises reports `ok=False`. The container provides the
registry at APP scope, and `create_app` of `launchwright.http` answers `GET <http.health.path>` with
the results, as the TS route does (see [Routing](../basics/routing.md#built-in-routes)).

`eager` lists the types whose factory reads the config, such as a settings model or an engine.
`make_sync_container` resolves them at start, so a bad config fails there and not at the first
`get`.

### Decorating a Service {#decorating-a-service}

A Python provider wraps a service of another module with the `decorate` of dishka. The method takes
the earlier instance and returns the wrapper, which keeps the lifetime of that instance:

```python
from dishka import Scope, decorate
from launchwright.kernel import Provider
from launchwright.llm import LlmManager

from podcasts.llm_count import CountingLlm


class LlmCountProvider(Provider):
    name = "podcasts-llm-count"
    requires = ("llm",)
    scope = Scope.APP

    @decorate
    def count(self, inner: LlmManager) -> LlmManager:
        return CountingLlm(inner)
```

`bindings(providers)` names the provider of each such `decorate` in `decorated_by`. The TS side is
`app.decorate`, as [Kernel and Container](kernel-container.md#decorating-a-binding) shows.

## Drivers in Python {#drivers-in-python}

A Python driver kind has the same shape as the TS kind. The contract file is `contract.py`, the
manager sets `kind`, `drivers` and `required_capabilities` as class attributes, and each driver
extends `BaseDriver`. `check_drivers()` builds the default driver and every configured driver and
checks the capabilities. [Drivers and Contracts](drivers-contracts.md) explains each rule.

### Names that Differ {#names-that-differ}

The meaning is the same, and the spelling follows each language:

| TypeScript | Python |
|---|---|
| `del(key)`, `delPrefix(prefix)` | `delete(key)`, `delete_prefix(prefix)` |
| `ttlMs` | `ttl_ms` |
| `get(key)` gives `undefined` on a miss | `get(key, default=None)` gives `default` on a miss |
| `extend(name, (cfg, container) => driver)` | `extend(name, lambda cfg: driver)` |
| `Clock.now()`, epoch milliseconds | `Clock.timestamp()`, epoch seconds |
| `Clock.date()`, a `Date` | `Clock.now()`, a UTC `datetime` |
| `Clock.sleep(ms)` | `Clock.sleep(seconds)` |
| `checkDrivers()` | `check_drivers()` |

A Python `extend` factory takes the driver config only. It gets no container.

### Sync Code {#the-sync-facade}

Python code without an event loop calls an async module through a blocking view.
`to_sync(obj, timeout=None)` gives a view of any async object, and `manager.sync()` returns
`to_sync(manager)`. `make_sync_container(app, providers, settings, eager=())` builds the container
of one app for sync code:

```python
from launchwright.cache import CacheManager, CacheProvider
from launchwright.kernel import make_sync_container, to_sync

container = make_sync_container("worker", [CacheProvider()], {"cache": {"default": "memory"}})
cache = container.get(CacheManager)
episodes = cache.wrap("episodes:list", 60_000, load_episodes)
container.close()
```

A coroutine method of the view blocks until it ends. An async iterator becomes an iterator, and an
async context manager becomes a context manager. `get(T)` of the sync container returns the view
when the class has async methods. All calls run on one event loop on a daemon thread, so a client
that a driver opens stays usable. After `os.fork`, the child starts a new loop on its first call.
A driver call goes through its own view: `to_sync(manager.driver()).list(prefix)`.

`resolve(T)` returns the instance with no view. `await container.aget(T)` resolves a type from
async code and returns the instance itself. `close()` closes the container, and `stop()` drains
the app first. A container built without `runner` runs on `default_runner` and never stops it, so
the other containers of the process keep their loop. A container built with `runner` owns it:
`close()` and `stop()` stop its loop. `run_until_signal()` blocks until SIGTERM or SIGINT, then
runs `stop()` and exits with the codes of the async `run_until_signal`. At start, the container resolves each type of `eager` and of `Provider.eager` of
each wired provider. A failure raises its own error at start and closes the container.

| Error code | Cause |
|---|---|
| `kernel.sync.in_loop` | A call from inside a running event loop. Await the call instead, and resolve a type with `await container.aget(T)`. |
| `kernel.sync.timeout` | A call, or one step of an iterator, ran longer than `timeout`, or `kernel.sync.timeoutSeconds` of the config. The key has no default. The coroutine is cancelled. |
| `kernel.settings.invalid` | `kernel.sync.timeoutSeconds` is 0 or less. A TS app fails its boot with `kernel.config.invalid` for the same value. |
| `kernel.module.not_in_app` | A module that the app starts has no passed provider, or `get(T)` of a type that only a module outside the app provides, or that no wired provider gives. The message names the key `apps.<app>.modules`. |
| `kernel.provider.missing` | A wired provider requires a module whose provider is not passed. |
| `kernel.apps.missing` | `contracts/apps.json` does not exist. Run `lw apps contract`. |

`make_sync_container` reads the apps of `contracts/apps.json`. `app` is `<app>` or
`<app>.<process>`. The container wires the providers of the modules that the process lists
(`processes.<p>.modules`), else those of the app, and every provider without a module name. A
module that a wired provider requires joins when its provider is passed, for the list of a process
too.

### Writing in the Caller's Transaction {#writing-in-the-callers-transaction}

A Python writer of `audit`, `config` and `queue` runs in the transaction of its caller. Each writer
has a builder that returns statements and opens no connection, and two runners, sync and async. A
runner never commits and never rolls back, so the rows of the writer commit with the rows of the
caller:

```python
from launchwright.queue import enqueue_sync

with Session(sync_engine) as session:
    session.add(episode)
    enqueue_sync(session, "episodes.transcribe", {"episode_id": episode.id}, wake=publish_wake)
    session.commit()
```

A rollback of the caller leaves no row. A step after commit, such as the wake of an enqueue, runs
only after the commit. The audit writer is `record_sync`, and the config writers are `set_sync` and
`unset_sync`. The [Queues](../digging-deeper/queues.md), [Audit Log](../security/audit-log.md) and
[Dynamic Config](../digging-deeper/dynamic-config.md) pages show each writer.

## What Both Sides Share {#what-both-sides-share}

The two sides share data, not code. The `contracts/` folder at the repo root holds JSON Schemas that
both languages read, so a TS producer and a Python worker agree with no adapter:

| Contract | What it fixes |
|---|---|
| `jobs/table.json`, `jobs/states.json` | The job table, the states and the allowed changes. A TS producer writes the rows and a Python worker claims them. |
| `storage-keys.schema.json` | The object key templates and the presign rules. |
| `llm-routing.schema.json` | The syntax of the task-to-profile chains of the `llm` module, and the limits of each task. |
| `env.schema.json` | The format of `env.toml`, which both sides read. |
| `events/envelope.schema.json` | The outbox row of one event. |
| `jobs/effects.json` | The states of one row of the effect ledger of the `queue` module. |
| `lab/meta.schema.json`, `lab/answer.schema.json`, `lab/run.schema.json` | The `meta.json` of one experiment of the `lab` module, one stored answer, and the `run.json` of one run. TS writes the files from its zod schemas, and the pydantic models of `launchwright.lab` check the same shapes. |
| `apps.json` | The apps of the project, which `lw contract` writes. Python reads it with `load_apps(root)`. With a Python app, it also holds `sections`, the module sections that Python `load_settings` reads when its caller passes none, and `environments`, the overlay of each environment that `load_settings` merges over them. |

The Python kernel has the shared helpers of the TS kernel: `provider_request` (with
`provider_request_async`), `status_suffix`, `retry_after_ms`, `safe_url`, `hmac_hex`, `hmac_base64`,
`check_timestamp` and `parse_signature_header`. `provider_request(send, call, options)` takes the
send function, so the kernel needs no HTTP client: `urllib_send` follows no redirect, and
`client_send(client)` sends through an `httpx.AsyncClient` with no redirect. `client_send_sync(client)`
does the same through a blocking `httpx.Client`. Both, and `client_stream`, keep the timeout of the
client when the call sets no `timeout_ms`. The error codes are the codes of `providerRequest`.
`expect="raw"` gives the answer of the send function unread, for a caller that needs its bytes or its headers. A streamed
answer, such as server-sent events, uses `expect: 'stream'` in TS and
`provider_stream(client_stream(client), call, options)` in Python, or
`provider_stream_sync(client_stream_sync(client), call, options)` with a blocking client. Each gives
the unread body of a status that passes. Both kernels test the helpers with the vectors of
`modules/kernel/fixtures/shared-helpers.cases.json`. A module never copies one of them, and the
shared-helpers guard test fails on a copy.

A module with a `drivers` folder in TS or Python calls a provider API through `providerRequest` or
`provider_request` only. The guard test `tools/tests/guards/repo/provider-http.test.mts` fails on a
direct call of `fetch`, an httpx client or urllib in a `drivers` or `services` folder of such a
module. It skips the `ui` and `browser` folders of TS, which call the app's own API.
`tools/fixtures/provider-http/allowed.txt` lists the files that have one for a lasting reason, such
as a probe or a call that is not a provider API, and the list only shrinks. The guard fails on a
reason that starts with "not moved yet". Instance metadata calls (IMDS, the ECS credential
endpoint) are provider calls too. A body of bytes or a form goes through `providerRequest` as it is,
and `bytes` goes through `provider_request` as it is. The drivers of `ci`, `deploy` and `ops` check a provider
body with `readProviderBody(schema, body, { area, supplier, what })` of `kernel/fetch`. A body that
does not match the zod schema throws `<area>.read`, which names the first field and no value.

`contracts/operations/<module>.json` lists the public operations of each `shared` module and of each
surface, with the TS name and the Python name. An operation in one runtime only names its reason.
The guard test `tools/tests/guards/repo/operations.test.mts` fails on an export that the file does
not list. `node --import tsx tools/repo/operations.mts --write` adds a stub entry for a new export.

`contracts/drift/` holds shared vectors for behavior that both runtimes have: signed timestamps,
`whsec_` secrets, API key formats, the `safe_fetch` deadline and address rules, and
`queue.effects.reconcileSeconds`.
A test in each runtime reads the same file and gives the same result. For example, Python
`safe_fetch` has the deadline of TS `safeFetch`: 10 seconds for the whole fetch (`timeout_ms`), then
`http.fetch.timeout`.

Each driver kind also shares a cases file. `modules/<module>/fixtures/contract/<kind>.cases.json`
names the cases, and the TS suite and the Python suite both run them. TS finds the file with
`moduleFixture(import.meta.url, 'contract/<kind>.cases.json')`, and Python with
`module_fixture("launchwright.<module>", "contract")`. The npm package and the wheel each carry a copy,
so an installed package reads its own file.

## Which Side Does What {#which-side-does-what}

Each framework module states a runtime role in `module.toml`: `shared`, `ts` or `py`. A `shared`
module, such as `cache`, `db`, `queue` or `llm` chat, is full in both languages, because each process
needs it inside the process. A `ts` or `py` module has one owner language. The other language gets
at most a small surface, such as a check or the job types. [Project Structure](../getting-started/project-structure.md#framework-roles)
gives the role of each module.

A `shared` module has each driver kind in both languages. The contract suite runs in each language.
A driver kind in one language only needs an entry in `[runtime-only]` of `module.toml`, with a
reason. The cache module has the drivers `redis`, `memory`, `database`, `none` and `fake` on both
sides.

Python apps check a session and an API key through `verify_session` and `verify_api_key` of
`launchwright-auth`, and the signature of an inbound webhook through `verify_inbound` of
`launchwright-webhooks`. These are the verify surfaces of two `ts` modules, and they write nothing.
Python also writes audit, config and queue rows in the transaction of its caller. Sign-in flows,
user writes, role editing, outbound webhooks, mail and the console stay in TypeScript. A Python
process that needs one of them sends a job or an outbox event to the TS app. A new project starts
with the TS side and adds Python for the work that needs it.

The `lab` module is TS with a Python run surface. `@launchwrighthq/lab` owns the Lab app, the
server, the checks, the `ui` experiments and the TS data runs. `launchwright-lab` owns the model
runs and the Python data runs, through the console script `lw-lab`. `lw lab run` starts `lw-lab`
for these runs, and both sides write one `run.json`. See [Lab](../digging-deeper/lab.md#runs).

## Testing {#testing}

A Python driver runs the contract suite of its kind. `contract_tests(suite, make)` returns a pytest
function with one test for each case. The first case checks the driver's `spec_version`. Assign the
result to a `test_` name:

```python
from launchwright.cache import FakeCacheDriver, MemoryCacheDriver
from launchwright.cache.testing import CACHE_CONTRACT
from launchwright.kernel.testing import contract_tests

test_memory_contract = contract_tests(CACHE_CONTRACT, MemoryCacheDriver)
test_fake_contract = contract_tests(CACHE_CONTRACT, FakeCacheDriver)
```

A project driver `CountingCache` from [Drivers and Contracts](drivers-contracts.md#write-a-driver)
gets one more line with its own class. Run the tests with `lw test`, which runs Vitest and then
pytest:

```bash
lw test
```

A test of a provider builds the container with `make_container`, uses the `fake` driver and closes
the container at the end.

## Reference {#reference}

- [Module kernel](../reference/modules/kernel.md): the TS exports and the Python concepts of the kernel.
- [Module cache](../reference/modules/cache.md): the cache module on both sides.
- [Kernel and Container](kernel-container.md) and [Providers](providers.md): the TS forms of the concepts.
- [Drivers and Contracts](drivers-contracts.md): the driver rules and the contract suites.
- [Python Access](../database/python-access.md): the Python read side of the database.
- [Contract Suites](../testing/contract-suites.md): running a suite on a project driver.
