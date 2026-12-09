---
title: Providers
sources:
  - modules/kernel/README.md
  - modules/kernel/ts/src/config.mts
  - modules/kernel/ts/src/provider.mts
  - modules/kernel/ts/src/services/app.mts
  - modules/kernel/ts/src/services/lifecycle.mts
  - modules/kernel/ts/src/services/peers.mts
  - modules/cache/ts/src/provider.mts
  - modules/http/ts/src/provider.mts
  - modules/auth/ts/src/services/peers.mts
  - modules/mail/ts/src/services/peers.mts
  - modules/cache/ts/src/services/peers.mts
synced:
  commit: 29ff05ad0
  hash: sha256:4cf73274416aaf49cedecfb0bf134fc73178432945cb76009c46be175bd1c221
---

# Providers

- [Introduction](#introduction)
- [Writing a Provider](#writing-a-provider)
  - [The Provider Fields](#the-provider-fields)
  - [Register](#register)
  - [Boot](#boot)
  - [Shutdown](#shutdown)
- [Provider Order](#provider-order)
  - [Requires](#requires)
  - [The Kernel Provider](#the-kernel-provider)
  - [The Providers of One App](#providers-of-one-app)
- [Config Sections](#config-sections)
- [Boot Rules](#boot-rules)
- [Readiness Holds](#readiness-holds)
- [Boot Errors](#boot-errors)
- [Where Providers Live](#where-providers-live)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A provider is how a module joins an app. It binds the services of the module, checks the config of
the module, and starts and stops the module. Every module has one provider, for example
`cacheProvider` and `httpProvider`. A project has one more for its own bindings.

The running example is the `podcasts` project of [Installation](../getting-started/installation.md).
It adds a provider that binds a feed service and warms the episode cache when the app boots.

## Writing a Provider {#writing-a-provider}

`provider()` takes the description of a provider and returns it. It adds types and no behavior.
This is the whole provider of `podcasts`:

```ts
import { CACHE } from '@launchwrighthq/cache';
import { CONFIG, provider, z } from '@launchwrighthq/kernel';
import { FEED, FeedService } from '../domain/feed.mts';

const podcastsConfig = z.strictObject({ warmOnBoot: z.boolean().default(true) });
type PodcastsConfig = z.infer<typeof podcastsConfig>;

export const podcastsProvider = provider({
  name: 'podcasts',
  requires: ['cache'],
  config: { section: 'podcasts', schema: podcastsConfig },
  register(app) {
    app.singleton(FEED, (c) => new FeedService(c.get(CACHE)));
  },
  boot(app) {
    if (!app.get(CONFIG).section<PodcastsConfig>('podcasts').warmOnBoot) return;
    const release = app.lifecycle.hold('podcasts.warm-feed');
    void app.get(FEED).episodes().then(release, (err: unknown) => {
      app.log.error('podcasts.warm.failed', { error: err instanceof Error ? err.message : String(err) });
      release();
    });
  },
});
```

`FEED` and `FeedService` come from [Kernel and Container](kernel-container.md).

### The Provider Fields {#the-provider-fields}

| Field | Meaning |
|---|---|
| `name` | The module name. Boot errors and `app.bindings()` show it. Each name is unique in an app. |
| `requires` | The provider names that must register and boot first. |
| `config` | `{ section, schema }`: the config section and its zod schema. Use `z.strictObject`, as the framework sections do: the boot then fails with `config.key.unknown` for a key that the schema does not declare. |
| `register(app)` | Binds services. It runs for every provider before any `boot()`. |
| `boot(app)` | Starts the module. It may be async. |
| `shutdown(app)` | Stops the module. It may be async. |

### Register {#register}

`register()` binds services and nothing else. It starts no connection and reads no other service
that needs boot. It may call `app.get` for a service that has no I/O, such as the config store. All
`register()` calls end before the first `boot()`, so a provider can rely on every binding that its
`requires` list names.

A provider can also add a boot rule here (see [Boot Rules](#boot-rules)).

### Boot {#boot}

`boot()` does the work that needs I/O or a check across modules. The `boot()` of `cacheProvider`
calls `checkDrivers()` of the cache manager, so a missing Redis URL fails the boot. The `boot()` of
`httpProvider` binds the metrics and the vitals line of the `observe` module when it is present.

A module that works with or without another package loads it with `optionalPeer(name, load)` of
the kernel. It returns `undefined` when the package is not installed. Any other load failure throws
`kernel.peer.load`. `httpProvider` loads `@launchwrighthq/observe` this way.

A package ships its `.mts` sources, and `skipLibCheck` covers only `.d.ts` files. So a consumer's
`tsc` checks the sources of each package that it imports. A literal `import('<peer>')` or
`typeof import('<peer>')` then fails that check when the peer is absent. `auth`, `mail` and `cache`
show the safe form: a variable specifier in `load`, and a local interface with only the members
that the module calls. A job file of such a module exports a plain job definition typed with the
local interface, and `schedule()` of the queue registers it.

```ts
const QUEUE_PEER = '@launchwrighthq/queue';
const queue = await optionalPeer<QueuePeer>(QUEUE_PEER, () => import(/* @vite-ignore */ QUEUE_PEER));
```

No loader transforms an import with a variable specifier. Node then loads the peer itself, and
Node only strips types. A peer whose sources need more, such as `llm` with its constructor
parameter properties, fails to load in a Vitest worker that runs without `tsx`. For such a peer,
keep the literal import in a plain `.mjs` file with a `.d.mts` file beside it, as
`services/llm-peer.mjs` of `broadcasts` does. The compiler reads only the `.d.mts` file, and each
loader still sees the literal. The `deps` gate step lists that file in `PEER_IMPORT_ALLOW`.

The kernel exports the shared shapes of two peers as types. For `queue`, they are `QueuePeer`,
`PeerJobDef`, `PeerJobContext` and `PeerLeaderLock`. For `observe`, they are `ObservePeer`,
`PeerMetrics` and `PeerMetricsDriver`. A module that calls more members extends the interface in
its own file. The tests of `queue` and `observe` assign the real modules to the kernel types.

A unit test of the module assigns the real peer module to its interface, so a peer change that
breaks the module fails the type check. A `@types/<x>` package whose types a shipped source file
reaches is a `dependency` of the package, not a dev dependency. For example, `db` and `testing`
list `@types/pg`, `mail` lists `@types/mjml` and `@types/html-to-text`, `deploy` lists
`@types/ssh2`, `llm` lists `@types/nunjucks`, and `notify` lists `@types/web-push`. `@types/node`
stays a dev dependency, because every node app lists it. The types of an optional peer, such as
`@types/react`, come from the consumer that installs the peer. The `deps` gate step runs
`tools/repo/check-imports.mjs`, which fails on an import in `src/` of a `dependencies` package
whose `@types` package is a dev dependency only.

The app awaits each `boot()` before it starts the next one. A `boot()` that waits for a slow
service delays the boot of every later provider. Work that may take long and may retry uses a
[readiness hold](#readiness-holds).

### Shutdown {#shutdown}

`app.shutdown()` runs `shutdown()` of each booted provider in reverse boot order. Then it disposes
the singletons. `cacheProvider` releases the sweep schedule of its own app and closes the cache
drivers. Another app in the same process keeps its schedule. A provider
whose `boot()` never ran, or failed, gets no `shutdown()`.

A failed `shutdown()` does not stop the others. The app collects the errors and throws one
`kernel.shutdown` error at the end.

## Provider Order {#provider-order}

### Requires {#requires}

`createApp` sorts the providers so that each one follows the providers in its `requires` list. The
list you pass has no order of its own. Both passes use the sorted order. A provider that registers
later wins a token that two providers bind. For `podcasts`, `requires: ['cache']` puts
`podcastsProvider` after `cacheProvider`, so `c.get(CACHE)` finds the manager.

Three mistakes fail in `createApp`, before any provider runs:

| Code | Cause |
|---|---|
| `kernel.provider.missing` | A `requires` name has no provider in the list. Add the module to the project. |
| `kernel.provider.cycle` | Two providers require each other, directly or through others. |
| `kernel.provider.duplicate` | Two providers have one name. |

`requires` names providers. The `requires` of `module.toml` names modules and has the same shape.
[Modules and Manifests](modules-manifests.md) covers it.

### The Kernel Provider {#the-kernel-provider}

`createApp` adds `kernelProvider` to the list when the list has no provider named `kernel`. It
declares the `kernel` config section and registers nothing, because `createApp` binds the core
tokens itself. A module provider writes `requires: ['kernel']` to follow it, as `cacheProvider` does.

### The Providers of One App {#providers-of-one-app}

A project with several apps runs one app in each process. Pass `app` and `project` to `createApp`.
`project` is the parsed config (`parseProjectConfig`). `app` is `<app>` or `<app>.<process>`. The
app starts the modules that `apps.<app>.processes.<p>.modules` lists, else those of
`apps.<app>.modules`. When `config` holds section `apps` from `projectSections`, the app comes from
there, else from `project`:

```ts
const app = createApp({
  providers: [httpProvider, cacheProvider, podcastsProvider],
  config: sections,
  app: 'api',
  project: parseProjectConfig(config),
});
```

A module that a started module requires starts too. `createApp` closes the list over the
`requires` of the passed providers. A required module joins when the project holds it. The app
keeps the provider of each started module, and every provider that is not a project module.

Each started module needs a passed provider. `createApp` refuses a started module with no provider
before any provider runs. Pass the provider, or remove the module from `apps.<app>.modules`.

| Code | Cause |
|---|---|
| `kernel.module.not_in_app` | A started module has no passed provider, or `app.get` reads a token of a project module that the app does not start. The message names the key `apps.<app>.modules`. In Python, `make_sync_container` raises the same code for a started module with no provider, and `kernel.provider.missing` for a requirement with no provider. |
| `kernel.apps.project` | `createApp` got `app` without `project`. |
| `kernel.apps.invalid` | Section `apps` has a bad shape, a module that `modules` does not hold, two apps with one path, a bad `servedBy`, a process `modules` entry that its app does not list, `ssr` or `miniApp` on an app that is not `web`, or a web app with SSR on and no `node` app to serve it. |
| `kernel.apps.unknown` | The project has no app of that name, or the app has no process of that name. |

## Config Sections {#config-sections}

A provider that declares `config: { section, schema }` owns that section of the project config. At
`createApp`, the kernel parses the section with the schema. A section that the project leaves out
parses as `{}`, so a schema with defaults needs no entry. The `podcasts` project turns the warm-up off:

```ts
export default defineConfig({
  name: 'podcasts',
  modules: { cache: {}, http: {} },
  podcasts: { warmOnBoot: false },
});
```

The provider reads the parsed section with `app.get(CONFIG).section<PodcastsConfig>('podcasts')`.
The section is data and can come from `modules.podcasts` or from the top-level key `podcasts`.
[Configuration](../getting-started/configuration.md) explains the merge. A module never reads
`process.env`. The config file passes each env value to a key.

A bad key throws `BootError` and names the module, the key and the env file. A section that no
provider declares has no schema. `section()` of it throws `kernel.config.missing`.

The loader fills two sections that no project key sets. Section `stamp` names the running code
(`version`, `release`, `commit`, `builtAt`), and a `stamp` key in the config throws
`kernel.config.stamp`. Section `apps` holds the resolved apps of the project.

## Boot Rules {#boot-rules}

A boot rule checks something that no single provider owns, such as two keys that must agree. A
provider adds it in `register()` with `app.bootRule(name, check)`. All rules run after the last
`register()` and before the first `boot()`. A check returns nothing when the config passes, a reason
string, or `{ key, reason }`.

```ts
register(app) {
  app.bootRule('podcasts.cache-stores', (a) =>
    a.get(CACHE).driver().supports('store')
      ? undefined
      : { key: 'cache.default', reason: 'the feed needs a cache that stores values' },
  );
},
```

A finding fails the boot with `BootError('kernel.boot.rule')`. The message names the module, the
rule, the key and the env file. A check that throws fails the boot the same way, with the error as
the cause. A second rule with one name throws `kernel.boot.rule.duplicate`.

A Python provider adds a rule in `register(app)` with `app.boot_rule(name, check)`, with the same
codes. [TypeScript and Python](typescript-python.md) shows the Python provider.

## Readiness Holds {#readiness-holds}

An app is `starting` until every `boot()` ends and every readiness hold is released. Then it is
`running`. The health route of `http` answers 503 while the state is not `running`, so a load
balancer sends no traffic to a process that is still warming up.

`app.lifecycle.hold(name)` returns a function that releases the hold. A hold opens only while the app
is `starting`, and each name opens once. The provider of `podcasts` holds the app until the first
episode list is in the cache. It releases the hold when the load fails too, so a failed warm-up
never blocks the app. `app.lifecycle.whenReady()` resolves true at `running`, and false when the app
drains or stops first.

## Boot Errors {#boot-errors}

A `register()` or `boot()` that throws an error gets a `BootError` with the code `kernel.boot`. The
message names the module and the phase:

```text
Boot failed in module "podcasts" during boot: <the message of the cause>. Check .env.local.
```

The original error stays as `cause`, and `context` holds `module`, `phase` and `envFile`. A
`BootError` that a provider throws itself passes through unchanged. Use `BootError` when the fix is
a config key, and add the key to the message.

## Where Providers Live {#where-providers-live}

A module has `src/provider.mts` and exports one provider from its package, for example
`cacheProvider` from `@launchwrighthq/cache`. A project keeps its own bindings in
`src/providers/app.provider.mts` of each Node app, `apps/api/` by default. That file
holds project bindings,
`extend()` calls and event listeners ([Events](../digging-deeper/events.md)). The server entry lists the providers:

```ts
const app = createApp({
  providers: [httpProvider, cacheProvider, podcastsProvider],
  config: sections,
  env,
});
```

The Python kernel has the same concept on dishka. [TypeScript and Python](typescript-python.md)
shows the Python provider.

## Testing {#testing}

A provider test builds the app with the provider and a fake driver, boots it and checks the result.
It never mocks a Launchwright module. This test checks the warm-up of `podcasts` with the `fake`
cache driver. It assumes that `loadEpisodes` returns a list and reads no database:

```ts
import { cacheProvider, CACHE } from '@launchwrighthq/cache';
import { type App, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { podcastsProvider } from '../../src/providers/app.provider.mts';

describe('podcastsProvider', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('holds the app until the feed is warm', async () => {
    app = createApp({
      providers: [cacheProvider, podcastsProvider],
      config: { cache: { default: 'fake' } },
      env: 'test',
    });
    await app.boot();
    expect(await app.lifecycle.whenReady()).toBe(true);
    expect(await app.get(CACHE).get('episodes:list')).toBeDefined();
  });
});
```

## Reference {#reference}

- [Module kernel](../reference/modules/kernel.md): `Provider`, `provider`, `createApp` and the boot rules.
- [Module cache](../reference/modules/cache.md) and [Module http](../reference/modules/http.md): two module providers.
- [Kernel and Container](kernel-container.md): the bindings that `register()` makes.
- [Modules and Manifests](modules-manifests.md): the manifest that lists the provider of a module.
- [Request Lifecycle](request-lifecycle.md): the boot of an app in a server.
- [Configuration](../getting-started/configuration.md): the config sections of a project.
