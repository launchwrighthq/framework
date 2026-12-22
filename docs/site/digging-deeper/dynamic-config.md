---
title: Dynamic Config
sources:
  - modules/config/README.md
  - modules/config/module.toml
  - modules/config/ts/src/config.mts
  - modules/config/ts/src/index.mts
  - modules/config/ts/src/tokens.mts
  - modules/config/ts/src/events.mts
  - modules/config/ts/src/provider.mts
  - modules/config/ts/src/commands/config.command.mts
  - modules/config/ts/src/services/registry.mts
  - modules/config/ts/src/services/service.mts
  - modules/config/ts/src/services/shapes.mts
  - modules/config/ts/src/services/cache.mts
  - modules/config/ts/src/services/reader.mts
  - modules/config/ts/src/services/writer.mts
  - modules/config/ts/src/services/sync.mts
  - modules/config/ts/src/services/bucket.mts
  - modules/config/ts/src/services/flags.mts
  - modules/config/ts/src/services/flag-value.mts
  - modules/config/ts/src/services/types.mts
  - modules/config/ts/src/services/python-registry.mts
  - modules/config/ts/src/public/routes.mts
  - modules/config/ts/src/testing/index.mts
  - modules/config/py/src/launchwright/config/services/reader.py
synced:
  commit: 289dd5760
  hash: sha256:17ae0ff023e755f202e3372007ec9a1a82620e5044d27d695bc6a7807b818edc
---

# Dynamic Config

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
- [The Registry](#the-registry)
  - [Key Flags](#key-flags)
  - [Key Families](#key-families)
- [Reading Values](#reading-values)
  - [Precedence](#precedence)
  - [Typed Accessors](#typed-accessors)
- [Changing Values](#changing-values)
  - [Scopes](#scopes)
  - [Guards](#guards)
  - [The Audit Trail](#the-audit-trail)
- [Feature Flags](#feature-flags)
- [Reacting to Changes](#reacting-to-changes)
- [Public Keys](#public-keys)
- [Config Commands](#config-commands)
- [Dynamic Config in Python](#dynamic-config-in-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The static config of [Configuration](../getting-started/configuration.md) changes with a deploy.
Dynamic config holds the values that an operator changes at run time with no deploy: a limit, a
switch, a rollout. A registry declares the keys and their defaults. The database holds only the
overrides, each with an actor and a reason, and an audit table records every change. This page gives
the `podcasts` project one limit, the number of downloads per listener each day, and one feature flag
for a new player. The kernel token `CONFIG` is the static config. The token of this module is
`DYNAMIC_CONFIG`.

## Adding the Module {#adding-the-module}

```bash
lw add config
```

The module requires `kernel` and `db`. The submodule `public` needs `http`. The module keeps its rows in the tables
`config_overrides` and `config_audit`. They come from the migrations of the `db` module:

```bash
lw db schema
lw db diff config
lw db migrate
```

Until the migration runs, the boot fails with `config.load` and the message "Run `lw db migrate`".
See [Migrations](../database/migrations.md).

## Configuration {#configuration}

The config section is `config`. It holds the settings of the module itself, not the dynamic values:

| Key | Default | What it does |
|---|---|---|
| `refreshMs` | `30000` | The interval of the refresh. `0` turns it off. |
| `listen` | `true` | Open `LISTEN` on Postgres. PGlite never listens. |
| `channel` | `lw_config` | The NOTIFY channel: lower case letters, digits and `_`. |
| `machineId` | the host name | The id that machine rows match. |
| `environment` | the environment name of the run | The id that environment rows match, for example `production`. |
| `scopes` | none | The custom scopes, for example `['show']`. |
| `precedence` | machine, `scopes`, tenant, environment, global | The read order of the scopes, the winner first. See [Precedence](#precedence). |
| `pythonKeys` | none | The Python modules whose `config_key` entries join the config document. |
| `pythonPath` | none | Folders, relative to the project root, that the Python key export imports from. |
| `document` | `contracts/config.json` | The config document, relative to the project root. With `pythonKeys`, the service and `lw config` read the Python keys from it. |

A bad value fails the boot with a `BootError` that names the key, for example `config.refreshMs`.

## The Registry {#the-registry}

A registry is one zod object with one section per module. Each leaf is one key named
`<module>.<name>`. Set the summary with `.describe()` and the options with `.meta()`.
`defineConfigRegistry` takes the object and the defaults:

```ts
import { CONFIG_REGISTRY, configProvider, defineConfigRegistry } from '@launchwrighthq/config';
import { provider, z } from '@launchwrighthq/kernel';

export const podcastsConfig = defineConfigRegistry(
  z.object({
    episodes: z.object({
      downloads_per_day: z.number().int().min(0).describe('Downloads for a listener each day').meta({ scope: 'tenant' }),
    }),
  }),
  { episodes: { downloads_per_day: 3 } },
);

export const configRegistryProvider = provider({
  name: 'podcasts-config',
  register(app) {
    app.instance(CONFIG_REGISTRY, podcastsConfig);
  },
});
```

Put `configRegistryProvider` before `configProvider` in the provider list, because the provider binds
an empty registry when none is bound before it. Join registries of several modules with
`mergeConfigRegistries(a, b)`, which throws on a key in two registries. `defineConfigRegistry` throws
`config.registry.*` for a key with a bad name, a missing summary, a default that fails its schema,
and a type that JSON cannot hold, such as `z.date()`.

### Key Flags {#key-flags}

| Flag | Default | What it does |
|---|---|---|
| `scope` | `global` | With `tenant`, a tenant row can override the global row. The same as `scopes: ['tenant']`. |
| `scopes` | none | The scopes besides `global` and `machine` whose rows override the key: `environment`, `tenant` or a custom scope of `config.scopes`. An undeclared name fails the service with `config.scope.unknown`. |
| `secret` | `false` | The key is never overridable. `set` and `reset` throw `config.secret`. `list` and the CLI show `[secret]`. |
| `bootOnly` | `false` | The service reads the key once, at `start`. A write takes effect after a restart. |
| `leaf` | `false` | Treat a plain `z.object()` as one value. |
| `public` | `false` | `GET /v1/config/public` serves the value to any client. A secret key cannot be public. |
| `defaults` | none | A family only: the default of some member keys, by member key. The family default covers the other members. A key that is not a member, or a value that fails the schema, throws `config.registry.defaults`. |
| `merge` | none | `min` or `max`: a read takes the least or the greatest valid value of the rows that apply. Only for a schema of type `integer` or `number`, else `config.registry.merge`. See [Precedence](#precedence). |

### Key Families {#key-families}

A key family is one entry for many keys. A `{name}` segment in the zod shape makes one:

```ts
episodes: z.object({
  '{show}': z.object({ downloads_per_day: z.number().int().min(0).describe('Downloads of one show for a listener each day') }),
}),
```

The entry is `episodes.{show}.downloads_per_day`. A segment can also be `prefix_{name}`, for example
`episodes.limit_{plan}` with the member key `episodes.limit_premium`. TS, Python and
`contracts/config.schema.json` take the same grammar. Each member key, such as
`episodes.daily-news.downloads_per_day`, takes the schema, the default and the scopes of the family.
Give one member its own default with `defaults` in the `.meta()` of the family leaf:

```ts
downloads_per_day: z.number().int().min(0).describe('Downloads of one show for a listener each day')
  .meta({ defaults: { 'episodes.daily-news.downloads_per_day': 5 } }),
```

`describe()` gives a member key its own field when it has a stored row or a default of its own.
`familyKey(pattern, parts)` builds a member key and throws `config.family.part` for a bad part. A
plain key wins over a family. A family cannot be a flag or public, and `set` of the pattern itself
throws `config.family.key`. The typed accessors leave families out, so read a member with
`config.get(familyKey(...))`.

## Reading Values {#reading-values}

`DYNAMIC_CONFIG` is the service. `get` reads the in-process cache, so it is fast and synchronous:

```ts
import { DYNAMIC_CONFIG } from '@launchwrighthq/config';

const config = app.get(DYNAMIC_CONFIG);
const limit = config.get<number>('episodes.downloads_per_day', { tenantId });
```

The service checks each stored row when it loads it. A row that fails its schema caches its error,
and the service logs `config.stored.invalid` (with `key`, `scope`, `scopeId` and `error`) once per
key and value. `get` then reads as if the row did not exist: the next valid row, then the default
of the member key, then the default. `getOrThrow` throws `config.stored.invalid` when the invalid
row would win. `invalidRow(key, read)` gives that row with its `error` and its `stored` JSON
value. `list` marks the key `invalid` and gives the value in force. Other keys keep working.

> [!WARNING]
> Before 0.5.0, `get` returned `undefined` when an invalid row won. Code that tested for
> `undefined` to find a bad row now calls `invalidRow`.

### Precedence {#precedence}

The first row that applies wins. The default order is:

1. The machine row whose scope id is this machine.
2. The row of each custom scope, in the order of `config.scopes`, with the id in `scopeIds`.
3. The tenant row of `tenantId`.
4. The environment row of the environment of the app.
5. The global row.
6. The default of the member key, for a family with `defaults`.
7. The default of the registry.

An environment, tenant or custom row applies only to a key whose scopes name that scope. Read with custom scope
ids through `get(key, { tenantId, scopeIds })`, or through a scoped reader:

```ts
const show = config.forScope({ show: 'daily-news', tenant: tenantId });
const limit = show.get<number>('episodes.downloads_per_day');
```

`config.precedence` sets another order, for example `['show', 'machine', 'global']`. The list names
`machine` and ends with `global`. A missing `tenant` or `environment` comes just before `global`, and
the other names are the custom scopes. Another list fails boot with `config.precedence.invalid`. A
scope name that is not `tenant`, `environment` or a custom scope throws `config.scope.invalid`.

A key with `merge: 'min'` reads the least valid value of the rows that apply, in place of the
first row. `merge: 'max'` reads the greatest. On a tie, the row that comes first in precedence
order wins, and `list` gives its scope as the source. Without a row, the default applies. So a
global cap of 5 and a tenant row of 8 read as 5 under `min`.

### Typed Accessors {#typed-accessors}

```bash
lw config types
```

The command writes `src/config.gen.mts`. It holds `ConfigValues`, `FlagKey` and `typedConfig`. Run it
again after each registry change. `--out` sets the file, and `--import` sets the module that the file
imports its types from.

```ts
import { typedConfig } from './config.gen.mts';

const cfg = typedConfig(app.get(DYNAMIC_CONFIG));
cfg.episodes.downloads_per_day({ tenantId }); // number
```

An accessor calls `getOrThrow`. A flag accessor takes the actor instead of the tenant.

## Changing Values {#changing-values}

An operator changes a value with `lw config set`, with the settings page of the `console` module, or
with code. The settings page builds its form from `describe()`, which lists each key with its type,
default, value in force and source. A flag shows as a toggle with its rollout.

```ts
await config.set('episodes.downloads_per_day', 5, 'admin:ann', 'spring campaign', { scope: 'tenant', scopeId: tenantId });
await config.reset('episodes.downloads_per_day', 'admin:ann', 'campaign over', { scope: 'tenant', scopeId: tenantId });
```

`set` checks the value with the schema of the key. The `actor` and the `reason` cannot be empty. In
one transaction, `set` upserts the row, appends an audit row with the old and the new value, writes
the `config.changed` event when the `queue` module is installed, and sends `NOTIFY` on the channel.
`reset` deletes the row of one scope.

Two operators can edit one key at the same time. Pass `expected` to make `set` a compare-and-set:

```ts
import { NO_ROW } from '@launchwrighthq/config';

await config.set('episodes.downloads_per_day', 6, 'admin:ann', 'busy week', { scope: 'tenant', scopeId: tenantId, expected: 5 });
await config.set('episodes.downloads_per_day', 4, 'admin:bob', 'first override', { scope: 'tenant', scopeId: newTenantId, expected: NO_ROW });
```

`expected` is the value that the row of the target scope must hold. `NO_ROW` means that the scope
must have no row yet. The service locks the row and compares the JSON values in Postgres, so `1`
equals `1.0`. Another row throws `config.conflict` and writes nothing. The console answers 409.
`reset` takes the same `expected` and compares before it deletes the row, so a reset never
removes a value that another operator just set:

```ts
await config.reset('episodes.downloads_per_day', 'admin:ann', 'campaign over', { scope: 'tenant', scopeId: tenantId, expected: 6 });
```

### Scopes {#scopes}

`scope` is `global`, `environment`, `tenant`, `machine` or a custom scope of `config.scopes`. A
machine row without a `scopeId` is for this machine. An environment row, a tenant row or a custom
scope row needs a key whose scopes name that scope.

Two environments can share one database. A key with `scopes: ['environment']` has one value per
environment. The app reads the row of its own environment: `config.environment`, else the
environment name of the run. A write without a `scopeId` goes to that environment:

```ts
await config.set('episodes.encoder_count', 2, 'admin:ann', 'pilot', { scope: 'environment' });
await config.set('episodes.encoder_count', 8, 'admin:ann', 'launch', { scope: 'environment', scopeId: 'production' });

const production = config.forScope({ environment: 'production' }).get<number>('episodes.encoder_count'); // 8
```

A global row applies to each environment that has no row of its own. `environment` is a built-in
name, so `config.scopes` cannot hold it: the boot fails with `config.scope.invalid`.

### Guards {#guards}

`guard(prefix, check)` checks each change of the keys that start with `prefix`. Use it for a rule
that a schema cannot hold, such as a value that depends on another key:

```ts
config.guard('episodes.', async (change, { tx }) => {
  if (change.key === 'episodes.encoder_count' && !(await hasEncoders(tx, change.newValue))) {
    throw new LaunchwrightError('episodes.encoders.missing', 'Not enough encoders are ready.');
  }
});
```

`check` runs in the transaction of the change. A throw rolls the change back, with its audit row and
its event, and the console shows the message. The writes under one prefix run one at a time, on
every replica. The Python writes, `lw config set` and `lw config import` run no guard.

### The Audit Trail {#the-audit-trail}

`history(key)` returns the audit rows of a key. The value of a secret key is `[secret]` in `list`
and in `history`. `set` and `reset` take `onWrite(tx, change)` in their options. It runs in the
transaction of the change, after the override row and the audit row. A product writes its own audit
row there, and a throw rolls the change back. `set` and `reset` also take `tx`, your transaction:
the change, its audit row and its `NOTIFY` then commit or roll back with your rows. The console
settings page also writes an `audit` row: `console.settings.set` or `console.settings.reset`, with
the reason and the client address of the operator. The console config `settings.auditActions`
gives them other names, for example `config.set`. A console write for an environment, or a global write
of a key that takes scope `environment`, needs `console.settings.write` from a global role. A role of
one tenant gets 403 `console.settings.write.global`.

## Feature Flags {#feature-flags}

A flag is a config key whose value is `{ enabled, rollout? }`. A flag has the overrides, scopes,
audit rows and console editor of every other key. The `podcasts` project rolls the new player out to
a quarter of its users:

```ts
import { CONFIG_REGISTRY, defineFlag, defineFlags, FLAGS, mergeConfigRegistries } from '@launchwrighthq/config';

export const newPlayer = defineFlag('player.new_player', {
  default: true,
  rollout: { by: 'user', percent: 25 },
  summary: 'The new player for a quarter of the users',
});

// In configRegistryProvider, replace the bind of the previous section with the merged registry.
app.instance(CONFIG_REGISTRY, mergeConfigRegistries(podcastsConfig, defineFlags(newPlayer)));

const on = app.get(FLAGS).enabled('player.new_player', { userId, tenantId });
```

The rollout is `{ by: 'tenant' | 'user', percent }` with a percent from 0 to 100, or
`{ allow: [ids] }`. A flag with `enabled: false` is off for every actor. A flag with `enabled: true`
and no rollout is on for every actor.

A percent rollout takes the user id or the tenant id of the actor. The bucket of that id is the first
4 bytes of `sha256('<key>:<id>')`, as a big-endian number, modulo 10000. The flag is on when the bucket
is below `percent * 100`. The same id always gets the same answer, and a larger percent keeps every id
that was on. A percent rollout without its id is off. An invalid stored value that would win is off
too: a flag does not read past it as `get` does. A key that is not a flag throws
`config.flag.unknown`.

The bucket comes from `hashBucket(key, size)` of `@launchwrighthq/config`. `pickWeighted(items, key)`
picks one item by its integer `weight` with the same hash, as the groups of `abtests` do. Use both in
your own code for a split that matches the flags. A size that is not a positive integer throws
`config.bucket.size`, and an empty list throws `config.bucket.empty`.

## Reacting to Changes {#reacting-to-changes}

Each process refreshes its cache from the database. On Postgres, a held connection runs `LISTEN` on
the channel, and a `NOTIFY` from any process starts a refresh. The interval `refreshMs` also refreshes,
on every database. `subscribe` calls your function with the changed keys:

```ts
config.subscribe(['episodes.downloads_per_day'], (keys) => downloads.reload(keys));
```

A subscriber that throws is logged, and the others still run. `subscribe('*', fn)` listens to every
key.

When the app has the `queue` module, every `set` and `reset` also writes the event `config.changed`
through the outbox, in the same transaction. A failed event write rolls the change back. The payload
is `{ key, scope, scopeId, reset, value?, flag, actor, reason }`. Listen with
`app.events.on(configChanged, handler)`. The relay delivers the event after the commit, at least once.
See [Events](events.md) and [Queues](queues.md).

## Public Keys {#public-keys}

A key with `.meta({ public: true })` is public. The submodule `public` mounts one route for a browser
or a mobile client:

```ts
import { buildHonoApp } from '@launchwrighthq/http';
import { configRoutes } from '@launchwrighthq/config/public';

const hono = buildHonoApp(app, [configRoutes]);
```

`GET /v1/config/public` (route id `config.public`) needs no session. It answers `{ values }` with the
headers `ETag` and `Cache-Control: no-cache`, and 304 with no body when `If-None-Match` holds the
current ETag.

## Config Commands {#config-commands}

```bash
lw config set episodes.downloads_per_day 5 --reason "spring campaign" --scope tenant --id <tenant id>
lw config get episodes.downloads_per_day --tenant <tenant id>
```

| Command | What it does |
|---|---|
| `lw config export [--out <file>] [--check]` | Writes the registry to `config.document` (default `contracts/config.json`), for the Python side. With `config.pythonKeys`, the Python keys join the document. `--check` writes nothing and exits 1 when the file differs. |
| `lw config types [--out <file>] [--import <specifier>]` | Writes the typed accessors. |
| `lw config get <key> [--tenant <id>] [--for <scope>=<id>,...]` | Prints the value in force. |
| `lw config set <key> <value> --reason <text> [--actor <name>] [--scope ...] [--id <scope id>] [--expected <json> \| --expected-none]` | Sets an override. |
| `lw config reset\|unset <key> --reason <text> [--actor <name>] [--scope ...] [--id <scope id>] [--expected <json> \| --expected-none]` | Deletes the row of one scope. |
| `lw config list [--tenant <id>] [--for <scope>=<id>,...]` | Lists each key, its value in force, its source and its rows. |
| `lw config history <key> [--limit <n>]` | Lists the audit rows. |
| `lw config import [--table <name>] [--audit-table <name>\|none] [--dry-run] [--column-map <column>=<legacy>,...] [--epoch-unit s\|ms] [--scope-column <column>] [--rename <old>=<new> ...] [--rename-file <json file>] [--append]` | Moves the rows of a legacy table into the override and audit tables. |

The commands read the database of section `db`. A `pg` section without `url` takes `DATABASE_URL`
of the env file of `--env` (`dev.envFiles`), as `lw db` does. So
`lw --env staging config get episodes.downloads_per_day` reads `.env.local-staging` by default, and the
shell needs no `DATABASE_URL`. `lw contract` reads the same file for the config document.

A value is JSON when it parses, and text otherwise. A negative number is a value, so
`lw config set episodes.downloads_per_day -1` works. The command refuses any other word that starts with `-`
and prints the usage: write `--expected=-x`, or put the value after `--`. The actor defaults to
`cli:<os user>`.
`--scope environment` writes the row of the environment of the run (`lw --env`), or of `--id`, and
`--for environment=staging` reads with another environment.
`unset` is another name for `reset`. `--expected <json>` makes `set` and `unset` a
compare-and-set: the row of the scope must hold that value. `--expected-none` needs the scope to
have no row. A mismatch prints `config.conflict` and exits 1, and both flags together exit 2:

```bash
lw config unset episodes.downloads_per_day --reason "campaign over" --scope tenant --id <tenant id> --expected 6
```

`lw config get` of a key whose read skips an invalid row prints the stored value with
`(invalid: <reason>)` and exits 0. `lw config list` prints the value in force with
`invalid: <reason>`.

`lw config import` throws `config.import.not_empty` when `config_audit` already holds a row, so a
second run changes nothing. `--append` adds the rows to a `config_audit` that holds rows, and an
imported override replaces the row of its key and scope.

`lw config import` reads the merged registry, so a key that only Python declares imports too. A
legacy `reason` column becomes the reason of the override row. `--column-map updated_by=set_by`
gives the legacy name of a column, one of `key`, `value`, `old_value`, `new_value`, `updated_by`,
`updated_at`, `created_at` and `reason`. `--epoch-unit s` reads a time held as a number as epoch
seconds. The default is milliseconds.

`--scope-column owner` names the column that holds the scope of a row, in both tables. The value
`global`, an empty value or null gives a global row. `<scope>:<id>` gives a row of that scope,
for example `tenant:t1` or `show:daily-news`. A row of a scope that the key does not take stays in
history only. `--rename legacy.MAX_DOWNLOADS=episodes.downloads_per_day` (repeatable) gives an old key its new
key, in both tables. `--rename-file renames.json` reads more pairs from one JSON object of old key
to new key, and a `--rename` pair wins over the file. A file that is not such an object throws
`config.import.renames`.

A value becomes an override only when the registry has the key or its family, the key is not
secret and takes the scope, and the value passes the schema. Text that is not JSON counts as a
JSON string. When the string passes the schema, the override gets the reason `import.text`, and
the command prints `(import.text)` after the key. Every other row stays in history only, and the
command names it with the reason.

## Dynamic Config in Python {#dynamic-config-in-python}

`launchwright-config` reads the same rows with the same precedence. Export the registry with
`lw config export`, then load the document:

```python
from launchwright.config import ConfigReader, load_config_document
from launchwright.db import create_engine

engine = create_engine('postgresql://lw:lw@127.0.0.1:55432/lw_test')
reader = ConfigReader(engine, load_config_document('contracts/config.json'), machine_id='worker-1')
await reader.refresh()
limit = reader.get('episodes.downloads_per_day', tenant_id=tenant_id)
```

`reader.flags.enabled(key, actor)` gives the same flag answer as TypeScript. The actor is
`FlagActor(user_id=user_id, tenant_id=tenant_id)`, imported from `launchwright.config`. A zod refinement is not
in the JSON Schema, so Python does not check it. A key that is not in the document raises
`config.key.unknown`. `await reader.set(key, value, actor, reason, scope=, scope_id=)` writes through
the same transaction and `pg_notify`, so a TypeScript service refreshes at once.
`reader.set(..., expected=<value>)` is the compare-and-set of TypeScript, with `NO_ROW` from
`launchwright.config`. `reader.reset(..., expected=)` compares the same way before it deletes the
row. A mismatch raises `config.conflict`.

The precedence, `merge`, the member defaults and the boot-only rule are the same as in
TypeScript. A row that fails the JSON Schema or the `check` logs `config.stored.invalid` once per
key and value. `get` reads as if the row did not exist: the next valid row, then the fallback,
then the default of the member key, then the default. `get_or_throw` raises
`config.stored.invalid` when the invalid row would win, and `reader.invalid_row(key, ...)` gives
that row.

`ConfigProvider` reads section `config` with the camel case keys of TypeScript, such as
`refreshMs` and `listen`. Three keys are for Python only: `refreshSeconds` wins over `refreshMs`,
and `table` and `auditTable` name the physical override and audit tables. With `listen` (default
true), a background task holds `LISTEN` on the channel. Each `NOTIFY` of a key, from TypeScript or
Python, reads the rows of that key again. A lost connection logs a warning and opens again after 5
seconds. A reader that you build yourself runs the
same loop with `listen(reader)` in your own task.

> [!WARNING]
> `SyncContainer` builds `ConfigSettings` and `ConfigReader` at start. A bad section, a missing
> document or a missing table fails the process at start, not at the first `get`. Run
> `lw db migrate` and `lw config export` before a sync process starts.

Python reads custom scopes with `reader.get(key, scope_ids={"show": "daily-news"})` or
`reader.for_scope(show="daily-news")`. `ConfigReader(..., environment="production")` names the
environment of the reader. `ConfigProvider` takes it from `config.environment`, else from the name
of the env file: `.env.production` gives `production`. Python declares its own keys with
`config_key(key, schema, summary, default=, scopes=, restart=, fallback=, check=, parts=, defaults=,
merge=)`. List the
Python module in `config.pythonKeys`, and `lw config export` and `lw contract` merge those keys into
`contracts/config.json`. A key in both languages throws `config.registry.duplicate`. The export
runs `uv run --no-sync python -I` in the project root. The run never changes the venv, so run
`uv sync` first.

Pass the same entries to `ConfigProvider(keys=[...])`, so the reader has the callables of the code.
A key that the document holds too merges with the document entry (`with_code_keys(document, keys)`).
The code entry gives `fallback`, `check` and, when it sets them, `parts`. The document gives the
rest. Two different schemas fail boot with `config.registry.mismatch`. A document default that
fails the check fails boot with `config.registry.default`.

| Option | What it does |
|---|---|
| `fallback` | `fallback(key)` gives the value when no row applies, in place of `default`. A value that fails the checks raises `config.fallback.invalid`. |
| `check` | `check(value)` runs after the JSON Schema and refuses a value with a `ValueError`. A write raises `config.value.invalid`. Python only. |
| `parts` | `{"show": ("daily-news", "weekly")}` restricts a family part. Another member key is `config.key.unknown`, in Python and in TypeScript. |
| `defaults` | `{"episodes.daily-news.downloads_per_day": 5}` gives the default of a member key of a family. A `fallback` wins over it. A key that is not a member, or a value that fails the checks, raises `config.registry.defaults`. |
| `merge` | `"min"` or `"max"`: a read takes the least or the greatest valid value of the rows that apply. Only for a schema of type `integer` or `number`, else `config.registry.merge`. |

TypeScript sees the Python keys too. With `config.pythonKeys`, the provider reads the config
document at boot, and each entry that the TS registry does not export becomes a registry entry.
A JSON Schema check (ajv, draft 2020-12) validates a value of the entry. So `lw config get`, `set`
and `list` and the console settings page show every key, and no Python runs for them. A document
entry for a secret TS key fails the boot with `config.key.duplicate`. The document marks no entry
as Python, so a stale entry of a removed TS key reads as a Python key. Run `lw config export`
after a change of a key. `lw config export --check` exits 1 when the file is stale:

```bash
lw config export --check
# config.document.stale: contracts/config.json misses episodes.transcribe_batch. Run lw config export.
```

A write that must commit with the change of its caller uses a runner. The runner never commits:

```python
from launchwright.config import set_sync

with Session(sync_engine) as session:
    session.execute(publish_statement)
    set_sync(session, reader, "episodes.downloads_per_day", 5, "ops", "launch week", scope="tenant", scope_id=tenant_id)
    session.commit()
```

The row, the audit row and the notify commit together, and a rollback of the caller leaves none of
them. After the commit, the runner puts the change into the cache of `reader`, so the same process
reads its own write at once. Other processes see it through the notify. The runners take
`expected=` too, and so does `plan_unset`. `set` and `unset` are the async runners, and `unset_sync` is the sync delete.

## Testing {#testing}

`@launchwrighthq/config/testing` gives `createTestConfig(registry)`: a started service on an in-memory
PGlite database with the config tables, with no interval and no `LISTEN`.

```ts
import { defineFlag, defineFlags, mergeConfigRegistries } from '@launchwrighthq/config';
import { createTestConfig } from '@launchwrighthq/config/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { podcastsConfig } from '../src/config-registry.mts';

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

describe('the podcasts config', () => {
  it('lets a tenant row override the global default', async () => {
    const { config, close } = await createTestConfig(podcastsConfig);
    closers.push(close);

    await config.set('episodes.downloads_per_day', 5, 'admin:ann', 'promo', { scope: 'tenant', scopeId: 'tenant-1' });

    expect(config.get<number>('episodes.downloads_per_day', { tenantId: 'tenant-1' })).toBe(5);
    expect(config.get<number>('episodes.downloads_per_day', { tenantId: 'tenant-2' })).toBe(3);
  });

  it('turns a flag on for the allowed users only', async () => {
    const flag = defineFlag('player.new_player', { default: true, rollout: { allow: ['user-1'] }, summary: 'The new player' });
    const { config, close } = await createTestConfig(mergeConfigRegistries(podcastsConfig, defineFlags(flag)));
    closers.push(close);

    expect(config.flags.enabled('player.new_player', { userId: 'user-1' })).toBe(true);
    expect(config.flags.enabled('player.new_player', { userId: 'user-2' })).toBe(false);
  });
});
```

Call `close()` after each test. The module also tests the rollout buckets of 1000 subject ids in both
languages, from one fixture.

`set` and `reset` take `tx` in their options. The change, its audit row and its NOTIFY then commit
with the transaction of the caller. See [Joining a
Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module config](../reference/modules/config.md): every config key, export, table and command.
- [Configuration](../getting-started/configuration.md): the static config of the project.
- [Events](events.md): the `config.changed` event and its relay.
- [Queues](queues.md): the outbox that carries the event.
