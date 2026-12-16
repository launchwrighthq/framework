---
title: Configuration
sources:
  - modules/kernel/README.md
  - modules/kernel/ts/src/config.mts
  - modules/kernel/ts/src/services/project.mts
  - modules/kernel/ts/src/services/manager.mts
  - modules/kernel/ts/src/services/errors.mts
  - modules/kernel/ts/src/services/env-grammar.mts
  - modules/db/ts/src/config.mts
  - modules/queue/ts/src/config.mts
  - modules/cache/ts/src/config.mts
  - modules/cache/ts/src/drivers/cache/redis.mts
  - modules/http/module.toml
  - modules/dev/ts/src/services/project.mts
  - cli/src/commands/new.mts
  - cli/src/loader.mts
  - cli/src/main.mts
synced:
  commit: 6a19ea6e1
  hash: sha256:e91e350d7f792e74c08f0965fe7a4e275b44e3bad7b938afbc01e4252aecffb4
---

# Configuration

- [Introduction](#introduction)
- [The Config File](#the-config-file)
- [Module Sections](#module-sections)
  - [Top-Level Sections](#top-level-sections)
- [Drivers per Environment](#drivers-per-environment)
  - [Picking the Environment](#picking-the-environment)
  - [Driver Settings](#driver-settings)
  - [Sections per Environment](#sections-per-environment)
- [Reading Env Values](#reading-env-values)
  - [Profiles From Env Keys](#env-profiles)
- [Table Names, Theme and Locales](#tables-theme-locales)
- [Deployed Environments](#deployed-environments)
- [Validation and Boot Errors](#validation-and-boot-errors)
- [Loading the Config in the Server](#loading-the-config)
- [The podcasts Config](#the-podcasts-config)
- [Reference](#reference)

## Introduction {#introduction}

One file configures a Launchwright project: `launchwright.config.ts` in the project root. It names
the modules, the options of each module and the driver of each kind per environment. `lw` finds
the project root through this file. Each module checks its own section when the app boots, and a
bad key stops the boot with the key name. This page configures the `podcasts` project of
[Installation](installation.md): more queue workers, Redis in production, and the deployed
environments.

## The Config File {#the-config-file}

`lw new podcasts --modules http,queue,cache,dev,ci,harness` writes this file:

```ts
import { defineConfig } from '@launchwrighthq/kernel';
import { forwardTargets } from '@launchwrighthq/http';

export default defineConfig({
  name: 'podcasts',
  modules: {
    http: { forward: { targets: forwardTargets(process.env) } },
    db: {},
    queue: {},
    cache: {},
    env: {},
    tunnel: {},
    dev: {},
    testing: {},
    ci: {},
    harness: {},
  },
  apps: {
    api: { runtime: 'node', path: 'apps/api' },
  },
});
```

A module can add an import line and a first options text, as `http` does for its
[forward targets](../basics/routing.md#forward-routes). `lw new` and `lw add` write each import line
once, after the last import of the file. `lw remove` deletes the line when the file no longer uses
its names. `defineConfig` gives the file its types and
checks nothing at import time. So every tool loads
the file, even with a bad key. `parseProjectConfig` and the module providers check the values.

`lw` loads `launchwright.config.ts` as an ES module, also in a CommonJS package: a `package.json`
with no `"type": "module"`. Each `.ts` file of the project that the config imports loads as an ES
module too. The other files of the package keep their format, so `require()` of a `.js` file still
works.

The known top-level keys:

| Key | What it holds |
|---|---|
| `name` | The project name: lower case letters, digits and `-`. |
| `modules` | One entry per module, with the options of the module. |
| `drivers` | The driver of each kind per environment, for example `{ local: { cache: 'memory' } }`. |
| `environments` | Partial module sections per environment, merged over the sections. See [Sections per Environment](#sections-per-environment). |
| `tables` | The table names of framework tables: `{ <module>: { <key>: <table name> } }`. |
| `theme` | The theme package or theme name. |
| `locales` | `default` and `supported` locales. `default` must be one of `supported`. |
| `apps` | The apps of the project: runtime, path, modules and processes. See [Directory Structure](directory-structure.md#the-apps-section). Absent: the four default apps. |
| `contract` | The folders of the generated files of `lw contract`: `python` for `tables.py` and `api_client.py`, `ts` for `api.gen.mts`. |
| `check` | `ignore`: folders and files from the project root that `lw check` leaves out. See [Directory Structure](directory-structure.md#checking-the-layout). |
| `cli` | `commands`: project commands of one app. See [The lw CLI](lw-cli.md#commands-of-an-app). |
| `dev` | The section of the `dev` module: surfaces, services and tunnels. |
| `harness` | The section of the `harness` module. `disable` lists hook, rule or skill ids to leave out. |

A `stamp` key, at the top level or under `modules`, fails with `kernel.config.stamp`. The loader
fills the section `stamp` from the build variables.

## Module Sections {#module-sections}

The options of `modules.<name>` are the config section of that module. The `podcasts` API runs
eight jobs at a time and tries a failed job three times:

```ts
modules: {
  // ...
  queue: { worker: { concurrency: 8 }, maxAttempts: 3 },
},
```

A key that you leave out takes its default. The time limits, batch sizes and caps of the modules
are config keys too, such as `queue.retention.chunk` and `db.session.statementTimeoutMs`. A key
marked Python only is read by the Python side alone. The [reference page](../reference/modules/queue.md)
of each module lists every key with its type and default.

### Top-Level Sections {#top-level-sections}

Any top-level key outside the table above is also a config section. The kernel merges it over
`modules.<name>`, and the top-level key wins. `lw dev`, `lw dev services` and `lw dev tunnel`
merge the sections `dev`, `tunnel` and `db` the same way (`moduleSections` of the kernel), so
these keys work under `modules` and at the top level. For the other sections, such as `gpu` and
`queue`, `lw dev` merges them as the kernel does. [Installation](installation.md#starting-local-services)
puts `db` and `dev` at the top level.

Use the same form for the `kernel` section, because no project lists `kernel` under `modules`:

```ts
kernel: { deployedEnvs: ['production'] },
```

## Drivers per Environment {#drivers-per-environment}

Each driver kind has a default driver. The `drivers` key changes it per environment. The
`podcasts` project uses the in-memory cache on a laptop and Redis in production:

```ts
drivers: {
  local: { cache: 'memory' },
  production: { cache: 'redis' },
},
```

For the active environment, each pick becomes the `default` key of the section of its kind. A
section that sets `default` itself keeps it. So `cache: { default: 'redis' }` under `modules`
uses Redis in every environment.

### Picking the Environment {#picking-the-environment}

The `lw` commands use the environment `local`. Put `--env <name>` first on the command line, or
set `LW_ENV`, to use another one:

```bash
lw --env production db pending
LW_ENV=production lw db pending
```

A project that names another variable in `env.selector`, such as `APP_ENV`, sets that variable
instead. `--env` wins over it, and it wins over `LW_ENV`. See
[Environment](environment.md#using-the-values-in-code).

`--env` must come before the command word. `lw --env` without a name fails with
`lw --env needs an environment name, for example lw --env production db pending`. The server entry
of [Installation](installation.md#writing-the-server-entry) reads `LW_ENV` too, and `lw dev` sets
it for each surface.

### Driver Settings {#driver-settings}

The settings of a driver go under `drivers.<driver>` of the module section. The `redis` driver of
the cache needs `url`.

> [!WARNING]
> At boot, a manager builds each driver that its section lists, and the default driver. A listed
> driver with a missing setting fails the boot in every environment, not only where it is the
> default. List a driver only where its settings exist.

The `podcasts` project lists the `redis` driver only when the environment sets `REDIS_URL`:

```ts
const redisUrl = process.env['REDIS_URL'];

export default defineConfig({
  name: 'podcasts',
  modules: {
    // ...
    cache: redisUrl ? { drivers: { redis: { url: redisUrl } } } : {},
  },
});
```

In production without `REDIS_URL`, the boot stops on the missing key. The message starts with:

```text
Boot failed in module "cache": key "cache.drivers.redis.url" is missing or invalid for driver "redis"
```

A driver entry with the key `driver` uses the factory of that driver. So two entries of one
driver boot under two names, in TS and Python. The `podcasts` project keeps a second Redis cache
for sessions:

```ts
cache: { drivers: { redis: { url: redisUrl }, sessions: { driver: 'redis', url: redisUrl } } },
```

The factory gets the entry without the key `driver`. An entry without the key uses the factory of
its own name. An unknown `driver` value fails the boot with `kernel.driver.unknown`, which names
the key `cache.drivers.sessions`. The local-driver rule of
[Deployed Environments](#deployed-environments) reads the factory name, so `{ driver: 'fake' }` is
a local driver.

### Sections per Environment {#sections-per-environment}

A pick of `drivers` changes only the `default` key of a section. The `environments` key changes
any key of any section, in one environment. It holds partial module sections, keyed by the
environment name. The name has the form `[a-z][a-z0-9_-]*`.

The `podcasts` project keeps the log levels in every environment and sends logs, metrics and
errors to VictoriaLogs, VictoriaMetrics and Sentry in production only:

```ts
observe: { logs: { levels: { httpx: 'warn' } } },
environments: {
  production: {
    observe: {
      logs: { default: 'victorialogs', drivers: { victorialogs: { url: process.env.VICTORIALOGS_URL } } },
      metrics: { default: 'victoriametrics', drivers: { victoriametrics: { url: process.env.VICTORIAMETRICS_URL } } },
      errors: { default: 'sentry', drivers: { sentry: { dsn: process.env.SENTRY_DSN } } },
    },
  },
},
```

With `--env production`, the `observe` section gets the three defaults, the three drivers and the
log levels. With `local`, it gets the log levels only, so no boot builds the `victorialogs` driver
without its URL.

| Step | What happens |
|---|---|
| 1 | The sections of `modules` and the top-level sections merge (`moduleSections`). |
| 2 | `environments.<env>` of the active environment merges over them in deep. |
| 3 | Each pick of `drivers.<env>` becomes `default` of its section, where `default` is still unset. |

The merge goes key by key into each object. Any other value replaces the value below it, and a
list is one value. So `metrics: { exporters: ['victoriametrics'] }` in an overlay replaces
`exporters: ['log']` of the base section. It does not add to it.

An overlay cannot remove a key. A driver that only one environment lists goes only in the overlay
of that environment. With no environment, as in `projectSections(config)`, no overlay applies.
Python gets the overlays from `contracts/apps.json`, as
[Reading Env Values](#reading-env-values) explains.

## Reading Env Values {#reading-env-values}

A module never reads the process environment. Its values arrive through its config section. The
config file is project code, so it reads `process.env` and passes each value to its key. The
`db` module on the `pg` driver needs `url`:

```ts
db: { url: process.env['DATABASE_URL'] },
```

The env file `.env.<env>` holds the values, and `env.toml` declares each key. `lw dev` gives the
values of the env file to each app as environment variables. [Environment](environment.md)
explains the env files, and [Deployment](deployment.md#the-release-env) explains how a server gets
them.

> [!NOTE]
> A command that you run in a shell, such as `lw db migrate`, sees only the variables of that
> shell. When `db.url` is empty there, `lw db` and `lw dev` take `DATABASE_URL` from the env file
> of the environment: `.env.local`, or `.env.local-<name>` for `lw --env <name>`. With no value in
> either place, `lw db migrate` stops with `config key db.url is required when driver is "pg"`.
> `lw dev` applies the migrations, as [Installation](installation.md#creating-the-tables) shows.
> `lw deploy`, `lw monitoring` and `lw ops` evaluate the whole config with the values of that env
> file under the shell, so a shell value wins. See
> [Deployment](deployment.md#giving-credentials).

A secret value never goes into `launchwright.config.ts`. The file is in git, and the env files
are not.

Declare in `env.toml` each key that the config reads. In a project with a Python app and an
`env.toml`, `lw apps contract` writes the module sections for Python, and an undeclared key reads as unset
there. The command prints one `warning:` line for each undeclared key that a project file of the
config reads, with each section path where its value goes:

```text
warning: sections.db.url reads env key DATABASE_URL, which env.toml does not declare; contracts/apps.json reads it as unset, so Python does not get it
```

The command also writes the Python sections of each overlay of `environments` under the key
`environments` of the file, with the same rules. A warning or a left-out value of an overlay names
its path, such as `environments.production.observe.logs.drivers.victorialogs.url`. `load_settings`
merges the overlay of its environment over the sections, as the TS kernel does. A config without
`environments` writes no such key.

A key that only Node or a package reads gets no line. `LW_HTTP_FORWARD_TARGETS` gets none either:
`lw dev` and the deploy set it on node processes only. See
[Environment](environment.md#using-the-values-in-code).

### Profiles From Env Keys {#env-profiles}

The `proxy` and `llm` modules take named profiles and task chains. `envProfiles(env, prefix, { tasks,
refs })` of `@launchwrighthq/kernel` builds `{ profiles, tasks, fallback }` from the `<PREFIX>_`
keys of a string map. It reads only the map that you pass, so modules still read no environment.
`lw new` and `lw add` write one such line for each of the two modules, with an empty `tasks` list.
They also add `envProfiles` to the import from `@launchwrighthq/kernel`. The `podcasts` project
fills the lists:

```ts
import { defineConfig, envProfiles } from '@launchwrighthq/kernel';

// modules:
proxy: envProfiles(process.env, 'PROXY', { tasks: ['feeds'] }),
llm: envProfiles(process.env, 'LLM', { tasks: ['summarize'], refs: { API_KEY: 'keyRef' } }),
```

`tasks` lists the task names of your code. The `podcasts` env file then sets one proxy profile and
its chain:

```bash
PROXY_WEBSHARE_DC_DRIVER=webshare
PROXY_WEBSHARE_DC_API_KEY=...
PROXY_TASK_FEEDS=webshare_dc
PROXY_TASK_FALLBACK=webshare_dc
```

| Key | What it gives |
|---|---|
| `<PREFIX>_<NAME>_DRIVER` | The profile `<name>` in lower case, with the field `driver`. `<NAME>` is upper-case letters, digits and single `_`. |
| `<PREFIX>_<NAME>_<FIELD>` | The field `<field>` in camel case of that profile: `API_KEY` gives `apiKey`. A key belongs to the longest declared name that it starts with. |
| A `<FIELD>` in `refs` | The config key of `refs`, set to the env key name, never to the value. `LLM_DEEPSEEK_API_KEY` gives `keyRef: 'LLM_DEEPSEEK_API_KEY'`. |
| `<PREFIX>_TASK_<TASK>` | The chain of a task. The key is the task name in upper case, with each character outside `A-Z0-9` turned into `_`. `chat.reply` reads `LLM_TASK_CHAT_REPLY`. |
| `<PREFIX>_TASK_FALLBACK` | `fallback`. |

- An empty value sets nothing. Every value stays a string, and the module schema converts a number
  field.
- In a task chain, the profile name of each link becomes lower case.
- The function sets only scalar fields. A list or object field, such as `countries` of a proxy
  profile or `providerOptions` of an llm profile, stays in `launchwright.config.ts`.

A bad key throws `LaunchwrightError` with the code `kernel.env.profiles`, and `context.key` names
the key. The message never holds a value. These keys fail: a task key of a task that `tasks` does
not list, a field key of no declared profile, the reserved names `TASK` and `DIRECT`, two tasks on
one key, a task on the fallback key and a field set twice.

The Python function is `env_profiles(env, prefix, *, tasks, refs=None)` of `launchwright.kernel`:

```python
import os

from launchwright.kernel import env_profiles

proxy_env = env_profiles(os.environ, "PROXY", tasks=["feeds"])
```

Both languages run the cases of `modules/kernel/fixtures/env-profiles.cases.json`.
[Proxies](../ai/proxies.md#env-profiles) and [LLM Calls](../ai/llm-calls.md#profiles-from-env)
list the key families of each module.

## Table Names, Theme and Locales {#tables-theme-locales}

`tables` renames a table of a framework module. The `db` section gets the map when it has no
`tables` key of its own. For example, this entry names the job table `podcast_jobs`:

```ts
tables: { queue: { jobs: 'podcast_jobs' } },
```

Rename a table before its first migration, or write a migration for the rename. `theme` names
the theme of the UI, and `locales` sets the languages of the product:

```ts
theme: 'default',
locales: { default: 'en', supported: ['en', 'es'] },
```

## Deployed Environments {#deployed-environments}

The `kernel` section marks the environments that serve real users. In such an environment, a
manager refuses a local driver at boot with the code `kernel.driver.local`. The error names the
config key and the fix. A local driver is a test or development driver, such as `fake` or `log`,
or a `memory` driver that keeps state in the memory of one process. A second replica cannot see
that state.

| Key | Default | What it does |
|---|---|---|
| `kernel.deployedEnvs` | `[]` | The environment names that count as deployed (`app.deployed`). |
| `kernel.localDrivers` | `['fake', 'log', 'memory']` | The driver names that a deployed environment refuses. A driver with `allowsReplicaLocal` passes. |
| `kernel.allowLocalDrivers` | `[]` | `<kind>.<driver>` entries that a deployed environment accepts all the same, such as `mail.log`. |

The default `deployedEnvs` is empty, so no environment refuses a driver until you set it. The
`podcasts` project deploys one environment:

```ts
kernel: { deployedEnvs: ['production'] },
```

One more key marks the other side. `kernel.dev` (default `false`) is true in a process of `lw dev`:
`lw dev` gives each app process `LW_DEV=1`, and `projectSections` reads it. The serving node app
then renders its web apps through Vite, and a render error shows the stack page. Do not set the
key by hand.

A Python process reads the same `kernel` keys and refuses a local driver with the same code. Its
environment is the one that its env file names: `.env.production` gives `production`. A Python
process of a deployed environment that runs a `fake`, `log` or `memory` driver no longer boots.
Choose a real driver, or add `<kind>.<driver>` to `kernel.allowLocalDrivers`.

The `podcasts` project uses `cache: 'memory'` on a laptop only. Its production cache is `redis`,
so the boot passes. A driver that holds only a per-replica cache, where a stale copy changes no
answer, marks itself `allowsReplicaLocal` (`allows_replica_local` in Python) and passes. The cache
`memory` driver does not have the mark.

Some modules keep shared state in process memory when a peer module is absent. In a deployed
environment, they fail the boot with `kernel.driver.local` too. Examples are an inline `http`
route rate without `ratelimit`, `ops` without `db`, and `proxy` without a value cache. When a
deployed app runs one replica only, allow the key, for example `http.rate.memory`,
`ops.alert-store.memory` or `proxy.breaker.memory`:

```ts
kernel: { deployedEnvs: ['production'], allowLocalDrivers: ['http.rate.memory'] },
```

## Validation and Boot Errors {#validation-and-boot-errors}

`parseProjectConfig` checks the known top-level keys. It names every bad key in one message:

```text
launchwright.config.ts is invalid: name must be lower case letters, digits and -; drivers.local.cache Invalid input: expected string, received number
```

A `stamp` key fails with `kernel.config.stamp`, because the build sets the stamp.

Each module provider checks its own section when the app boots. A bad or missing key fails the
boot with a `BootError`. The message names the module, the key and the env file of the
environment:

```text
Boot failed in module "db": key "db.url" is invalid (is required when driver is "pg"). Check .env.local.
```

Every object of a section is strict. A key that the section does not declare fails the boot with
`config.key.unknown`. The message names the key, the section and the closest known key:

```text
Boot failed in module "queue": key "queue.worker.concurency" is not a key of section "queue"; the closest known key is "queue.worker.concurrency". Remove it or fix its name. Check .env.local.
```

The Python settings models refuse an unknown key the same way. A Python model reads only a part
of some sections, so it names the TS keys that it does not read in `ts_keys` and drops them.

A section that feeds a provider body, such as a service of `dev.services`, has an `extra` key.
Its value passes through as it is. The config of a driver entry (`drivers.<name>`) is an open
map in the section, and the driver checks its own keys when the manager builds it. The driver
config is strict too: a key that the driver does not declare fails the boot with
`config.key.unknown`, and the message names the full key, for example
`mail.drivers.resend.apiKye`.

## Loading the Config in the Server {#loading-the-config}

The server entry of the API app, `apps/api/src/main.mts` of [Installation](installation.md#writing-the-server-entry),
loads the config file and gives the sections to `createApp`:

```ts
const env = process.env['LW_ENV'] ?? 'local';
const sections = projectSections(parseProjectConfig(projectConfig), env);

const app = createApp({
  providers: [httpProvider, dbProvider, queueProvider, cacheProvider, appProvider],
  config: sections,
  env,
});
await app.boot();
```

1. `parseProjectConfig` checks the known keys and fills the defaults.
2. `projectSections` merges the module options, the top-level sections, the table map and the
   driver picks of one environment into one object per section. It adds the section `stamp` from
   the `LW_*` build variables, see [Versioning and Releases](../operations/versioning.md#reading-the-stamp),
   and the section `apps` with every default of each app filled in.
3. `createApp` validates the section of each provider and orders the providers by `requires`.
4. `app.boot()` runs `register()` of every provider, then `boot()`. A bad key stops it here.

A project with several apps passes the app name and the parsed config, so the app wires only its
own modules: `createApp({ providers, config: sections, env, app: 'api', project })`. `app` may
name a process, such as `api.worker`. The app then wires the modules of
`apps.api.processes.worker.modules` when the process sets that list.

A module that a started module requires joins the app, so an app can start modules that it does
not list. Each started module needs a passed provider. Else `createApp` fails with
`kernel.module.not_in_app`, which names the module and the key `apps.<app>.modules`. Pass the
provider, or remove the module from the list.

A provider reads its section through the `CONFIG` token, for example
`app.get(CONFIG).section<CacheConfig>('cache')`. The `lw` commands of a module load the same file
and apply the driver picks of the `lw` environment.

## The podcasts Config {#the-podcasts-config}

After this page, the config file of the `podcasts` project reads:

```ts
import { defineConfig } from '@launchwrighthq/kernel';
import { forwardTargets } from '@launchwrighthq/http';

const redisUrl = process.env['REDIS_URL'];

export default defineConfig({
  name: 'podcasts',
  modules: {
    http: { forward: { targets: forwardTargets(process.env) } },
    db: {},
    queue: { worker: { concurrency: 8 }, maxAttempts: 3 },
    cache: redisUrl ? { drivers: { redis: { url: redisUrl } } } : {},
    env: {},
    tunnel: {},
    dev: {},
    testing: {},
    ci: {},
    harness: {},
  },
  drivers: {
    local: { cache: 'memory' },
    production: { cache: 'redis' },
  },
  kernel: { deployedEnvs: ['production'] },
  db: { url: process.env['DATABASE_URL'] },
  dev: {
    services: { postgres: { migrate: true } },
    surfaces: {
      api: { cmd: 'node --import tsx apps/api/src/main.mts', port: 3000, envSlice: 'api', foreground: true },
    },
  },
});
```

## Reference {#reference}

- [Module kernel](../reference/modules/kernel.md): the keys of the `kernel` section.
- [Module db](../reference/modules/db.md), [Module queue](../reference/modules/queue.md) and
  [Module cache](../reference/modules/cache.md): the sections of the example.
- [CLI commands](../reference/cli.md): the commands that take `--env`.
