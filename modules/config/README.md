# config

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/config` gives dynamic config: values that an operator changes at run time,
with no deploy. A zod registry holds the keys and their defaults. The database holds only the
overrides, each with an actor and a reason, and an append-only audit table records every
change. Feature flags are config keys with a stable rollout. The Python side
(`launchwright-config`) reads the same rows with the same precedence and gives the same flag
answers.

The kernel token `CONFIG` is the static project config. This module's token is `DYNAMIC_CONFIG`.

## What it gives

| Part | Exports |
|---|---|
| Registry | `defineConfigRegistry`, `mergeConfigRegistries`, `entriesRegistry`, `ConfigRegistry`, `ConfigEntry`, `ConfigKeyMeta`, `ConfigMerge`, `entryTakes`, `defaultOf` |
| Python keys in TS | `withPythonKeys`, `pythonConfigRegistry`, `readConfigDocument` |
| Families and scopes | `familyKey`, `familyParts`, `familyPartsOf`, `familyRegex`, `FamilyParts`, `isFamilyKey`, `FAMILY_PATTERN`, `scopeOrder`, `BUILTIN_SCOPES`, `SCOPE_NAME` |
| Document | `exportConfigDocument`, `mergeConfigDocuments`, `configDocumentText`, `configDocumentDrift`, `isConfigDocument`, `DEFAULT_DOCUMENT_PATH`, `projectConfigDocument`, `pythonConfigDocument`, `ConfigDocument` |
| Section schemas | `sectionJsonSchema`, `sectionSchemaDocument`, `sectionSchemaText`, `SectionSchemaDocument` (see Section schemas) |
| Service | `ConfigService` with `get`, `getOrThrow`, `invalidRow`, `forScope`, `set`, `reset`, `guard`, `list`, `describe`, `history`, `subscribe`, `refresh`, `start`, `stop`, `flags`, `useChangeEvents`; `NO_ROW` |
| Legacy import | `importLegacyConfig`, `LEGACY_COLUMNS`, `LegacyColumn`, `ImportedRow`, `IMPORT_TEXT_REASON` |
| Flags | `defineFlag`, `defineFlags`, `Flags` (`enabled`, `keys`), `flagBucket`, `flagOn`, `flagValueSchema`, `FlagActor`, `FlagValue` |
| Buckets | `hashBucket(key, size)`, `pickWeighted(items, key)`: the stable bucket of a key (the first 4 bytes of SHA-256 modulo `size`) and the weighted pick that flag rollouts and the groups of `abtests` share. A bad size throws `config.bucket.size`, an empty list `config.bucket.empty` |
| Typed accessors | `renderConfigTypes`, command `lw config types` |
| Events | `configChanged` (`config.changed`), `ConfigChangedPayload`, `ChangeEventWriter` |
| Tokens | `DYNAMIC_CONFIG` (the service), `CONFIG_REGISTRY` (the registry), `FLAGS` (the flags of the service) |
| Tables | `configOverrides` (`config_overrides`), `configAudit` (`config_audit`), `configTables`; also from `@launchwrighthq/config/schema` |
| Refresh | `pgListen(db)`: `LISTEN lw_config` on one pool connection |
| Provider | `configProvider`, config schema `configSection` |
| Command | `lw config export\|types\|get\|set\|reset\|list\|history` (`commands/config.command.mts`) |
| Testing | `@launchwrighthq/config/testing`: `createTestConfig(registry)` on PGlite |

## Config keys

Section `config`:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `refreshMs` | integer | `30000` | The interval refresh. `0` turns it off. |
| `listen` | boolean | `true` | Open `LISTEN <channel>` on Postgres. PGlite never listens. |
| `channel` | string | `lw_config` | The NOTIFY channel. Lower case letters, digits and `_`. |
| `machineId` | string | the host name | The id that machine rows match. |
| `environment` | string | the environment name of the run | The id that environment rows match, for example `production`. |
| `scopes` | string[] | none | The custom scopes, for example `["account", "group"]`. |
| `precedence` | string[] | machine, `scopes`, tenant, environment, global | The read order of the scopes, the winner first (see Reads and precedence). |
| `pythonKeys` | string[] | none | The Python modules whose `config_key` entries join the config document. |
| `pythonPath` | string[] | none | Folders, relative to the project root, that the Python key export imports from. |
| `document` | string | `contracts/config.json` | The config document, relative to the project root. `lw config export` writes it. With `pythonKeys`, the provider and `lw config` read the Python keys from it. |
| `table`, `auditTable` | string | `config_overrides`, `config_audit` | Python only: the physical override and audit tables of a Python reader. TS uses the tables of its schema. |
| `refreshSeconds` | number | none | Python only: the interval refresh in seconds. It wins over `refreshMs` when set. |

A bad value fails boot with a `BootError` that names the key, for example `config.refreshMs`.
Boot loads every override row, so missing tables fail boot with `config.load`.

## Drivers

The module has no driver kind. It needs the `db` module. The submodule `public` needs `http` for
`configRoutes`. The `queue` module is an optional peer (see Live changes).

## The registry

One zod object has one section per module. Each leaf is one key, `<module>.<name>`. Set the
summary with `.describe()` and the flags with `.meta()`:

| Flag | Default | Meaning |
|---|---|---|
| `scope` | `global` | `tenant`: a tenant row can override the global row. The same as `scopes: ['tenant']`. |
| `scopes` | none | The scopes besides `global` and `machine` whose rows override the key: `environment`, `tenant` or a custom scope of `config.scopes`. Another name that the config does not declare fails the service with `config.scope.unknown`. |
| `secret` | `false` | Never overridable. `set` and `reset` throw `config.secret`. Stored rows are ignored. `list`, `describe` and the CLI show `[secret]`. The export leaves the key out. |
| `bootOnly` | `false` | The service reads the key once, at `start`. A write is stored and takes effect after a restart. The export sets `restart: true`. |
| `leaf` | `false` | Treat a plain `z.object()` as one value. A refined object is always one value. |
| `public` | `false` | `GET /v1/config/public` serves the value to any client. A secret key cannot be public (`config.registry.public`). |
| `defaults` | none | A family only: the default of some member keys, by member key, for example `{ 'retry.limit.scan': 5 }`. The family default covers the other members. A key that is not a member, or a value that fails the schema, throws `config.registry.defaults`. |
| `merge` | none | `min` or `max`: a read takes the least or the greatest valid value of the rows that apply, in place of the first row in precedence order. Only for a schema of type `integer` or `number`; another schema throws `config.registry.merge`. |

`defineConfigRegistry` throws `config.registry.*` for a key that does not match the contract
pattern, a key outside a section, a missing default (it takes a zod `.default()` when the
defaults object has none), a default that fails its schema, a missing summary, and a type that
JSON cannot hold, such as `z.date()`. `mergeConfigRegistries` throws on a key in two registries.

A key family is one entry for many keys. A `{name}` segment in the zod shape makes one, for
example `proxy: z.object({ share: z.object({ '{provider}': z.number().describe('...') }) })`
gives `proxy.share.{provider}`. A segment can also be `prefix_{name}`, for example
`recipe.auto_activate_{channel}` with the member key `recipe.auto_activate_email`. TS,
Python and `contracts/config.schema.json` take the same grammar. Each member key, such as `proxy.share.webshare`, takes the
schema, the default and the scopes of the family. `registry.entry(key)` and `registry.find(key)`
find the family of a member key, and a plain key wins over a family. `familyKey(pattern, parts)`
builds a member key and throws `config.family.part` for a bad part. A family cannot be a flag or
public (`config.registry.family`). `set` and `reset` of the pattern itself throw
`config.family.key`. The typed accessors leave families out: read a member with
`config.get(familyKey(...))`.

The provider binds an empty `CONFIG_REGISTRY` when no provider bound one before it. A project
binds its own, in any provider: `app.instance(CONFIG_REGISTRY, mergeConfigRegistries(a, b))`.

## Reads and precedence

`get(key, { tenantId, scopeIds })` reads the in-process cache. The service tries the scopes of
`precedence` in order, and the first row that applies wins. The default order is:

1. the machine row whose scope id is this machine,
2. the row of each custom scope in the order of `config.scopes`, with the id in `scopeIds`,
3. the tenant row of `tenantId`,
4. the environment row of the environment of the service, or of `scopeIds.environment`,
5. the global row,
6. the default.

An environment, tenant or custom row applies only to a key whose scopes name that scope. `config.precedence`
sets another order, for example `['account', 'group', 'machine', 'global']`. The rules are the
ones of the Python reader: the list names `machine` and ends with `global`, and its other names
are the custom scopes, so `config.scopes` can stay empty. When `config.scopes` is set, it must
name the same custom scopes. A missing `tenant` or `environment` comes just before the global row,
tenant first. A custom scope with the name of a built-in scope, such as `environment`, fails boot
with `config.scope.invalid`. Another list fails boot with `config.precedence.invalid` and the key `config.precedence`.
`service.precedence` holds the full order, and `scopeOrder(scopes, precedence)` computes it.

`forScope({ account: 'a1', group: 'g1', tenant: 't1' })` gives the reads of those ids: `get(key)`
and `getOrThrow(key)`. A name other than `tenant`, `environment` and the custom scopes throws
`config.scope.invalid`. `ts/tests/unit/services/scopes.test.mts` and `service.test.mts` pin the
order.

A key with `merge: 'min'` reads the least valid value of the rows that apply to the read, and
`merge: 'max'` the greatest. On a tie, the row that comes first in precedence order wins, and
`list` gives its scope as the source. Without a row, the default applies.

The service checks each stored row when it loads it. An invalid row caches its error and logs
`config.stored.invalid` (with `key`, `scope`, `scopeId` and `error`) once per key and value. `get`
then reads as if the row did not exist: the next valid row, then the default of the member key,
then the default. `getOrThrow` throws `config.stored.invalid` when the invalid row would win, and
`invalidRow(key, read)` gives that row with its `error` and its `stored` JSON value. `list` marks
the key `invalid` with the `error`, and gives the value in force. Other keys keep working.

### Environment rows

Two environments can share one database. A key with `scopes: ['environment']` then has one value
per environment. The service takes its environment from `config.environment`, else from the
environment name of the run: `createApp({ env })` in TS, `lw --env` for `lw config`, and the env
file in Python (`.env.production` gives `production`). A process with no environment name reads the
global row, unless the read names an environment.

```ts
await config.set('gpu.limit.max_gpus', 4, 'ann', 'pilot', { scope: 'environment' }); // this environment
await config.set('gpu.limit.max_gpus', 8, 'ann', 'launch', { scope: 'environment', scopeId: 'production' });
config.get('gpu.limit.max_gpus'); // 4
config.forScope({ environment: 'production' }).get('gpu.limit.max_gpus'); // 8
```

A global row applies to every environment that has no row of its own.

## Writes

`set(key, value, actor, reason, { scope, scopeId })` validates the value with the key's schema.
In one transaction it upserts the row, appends an audit row with the old and the new value,
writes the `config.changed` event when the `queue` module is installed, and sends
`NOTIFY lw_config, '<key>'`. `actor` and `reason` cannot be empty. A machine row without a
scope id is for this machine. `reset` deletes the row of one scope and appends an audit row with
no new value. The service stores the JSON input value, so Python checks the same JSON.

`set(key, value, actor, reason, { expected })` is a compare-and-set. `expected` is the value
that the row of the target scope must hold, or `NO_ROW` when the scope must have no row yet. The
service locks the row in the transaction and compares the JSON values in Postgres, so `1` equals
`1.0`. Another row throws `config.conflict` and writes nothing. The console answers 409.
`reset(key, actor, reason, { expected })` compares the same way before it deletes the row, so a
clear never removes a value that another operator just set.

`set` and `reset` take `onWrite(tx, change)` in their options. It runs in the transaction of the
change, after the override row and the audit row, with `{ key, scope, scopeId, oldValue,
newValue, reset, actor, reason }` (`ConfigWriteChange`). A product writes its own audit row
there. A throw rolls the change back.

`guard(prefix, check)` adds a check for the keys that start with `prefix`, for a rule that a JSON
Schema cannot hold, such as a limit that depends on another key:

```ts
config.guard('gpu.', async (change, { tx }) => {
  if (await sharesAboveTotal(tx, change)) throw new LaunchwrightError('gpu.limit.shares', 'The shares are above the total.');
});
```

`check` runs in the transaction of each `set` and `reset` that changes a row, after the override
row and the audit row and before `onWrite`. A read through `tx` holds the change. A throw rolls the
change back, with its audit row and its event. The error keeps its code and message, and its
context gets `key` and `guard` (the prefix). The writes under one prefix run one at a time, on
every replica, so two changes cannot pass the check together. A guard lives in its process: the
Python writes, `lw config set` and `lw config import` run none, so the reader of the values must
still refuse a bad one.

## Public keys

A key with `.meta({ public: true })` is public. `publicValues({ tenantId })` gives the value in
force of each public key and an ETag (a quoted sha256 prefix of the JSON). A winning row that is
invalid gives the default. `configRoutes` of `@launchwrighthq/config/public` (the submodule `public`, which needs `http`) holds `GET /v1/config/public` (route id
`config.public`, no session, no CSRF check): it answers `{ values }` with the headers `ETag` and
`Cache-Control: no-cache`, and 304 with no body when `If-None-Match` holds the current ETag. Pass
`configRoutes` to `buildHonoApp`. The console route `GET /v1/console/settings/:key/history` reads
`history()` (see the `console` README). `history()` shows `[secret]` for each value of a secret
key, as `list()` does, so the console route and `lw config history` never give a secret value.

## Legacy rows import

```bash
lw config import [--table dynamic_config] [--audit-table dynamic_config_audit|none] [--dry-run]
                 [--column-map <column>=<legacy>,...] [--epoch-unit s|ms] [--scope-column <column>]
                 [--rename <old>=<new> ...] [--rename-file <json file>] [--append]
```

`importLegacyConfig(db, registry, { table, auditTable, dryRun, columns, epochUnit, scopeColumn,
renames, append })` moves the rows of a legacy table into `config_overrides` and `config_audit`
in one transaction:

| Legacy table | Columns read | Goes to |
|---|---|---|
| `--table` | `key`, `value` (JSON text), `updated_by` or `changed_by`, `updated_at` or `at`, `reason` | An override row of the scope of the row with the actor, the time and the reason of the row, else the reason `imported from <table>`. |
| `--audit-table` | `key`, `old_value`, `new_value` or `value`, `reason`, `updated_by` or `changed_by`, `created_at` or `at` | One `config_audit` row each, oldest first, with the actor, the reason, the time and the scope. |

`--scope-column owner` (option `scopeColumn`) names the column that holds the scope of a row, in
both tables. The value `global`, an empty value or null gives a global row. `<scope>:<id>` gives a
row of that scope, for example `tenant:t1` or `account:a1`. A row of a scope that the key does not
take, or another value, stays in history only.

`--rename legacy.MAX_UPLOADS=quota.max_uploads` (repeatable, option `renames`) gives an old key its
new key, in both tables. `--rename-file renames.json` reads more pairs from one JSON object of old
key to new key; a `--rename` pair wins over the file. A file that is not such an object throws
`config.import.renames`.

`--column-map updated_by=set_by,key=name` (option `columns`) gives the legacy name of a column,
for both tables. The columns are the ones of `LEGACY_COLUMNS`: `key`, `value`, `old_value`,
`new_value`, `updated_by`, `updated_at`, `created_at` and `reason`. A mapped column replaces the
names that the import tries. `--epoch-unit s` (option `epochUnit`) reads a time held as a number,
or as text that holds one, as epoch seconds. The default is milliseconds.

The command reads the merged registry: the TS keys and the Python keys of the config document.
A value becomes an override only when the registry has the key or its family, the key is not
secret and takes the scope, and the value passes the schema. Text that is not JSON counts as a
JSON string: when the string passes the schema, the override gets the reason `import.text`
(`IMPORT_TEXT_REASON`) and the command prints `(import.text)` after the key. Every other row
stays in history only, and the command names it with the reason. With `--audit-table none`, each
imported value gets one audit row. The history of a secret key keeps `[secret]` in place of each
value, so `config_audit` never holds a secret. Without `--append`, the import writes nothing and
throws `config.import.not_empty` when `config_audit` holds a row, so a second run changes
nothing. `--append` (option `append`) adds the rows to a `config_audit` that holds rows, and an
override row replaces the row of its key and scope.

## Refresh and subscribers

- On Postgres, a held connection runs `LISTEN lw_config`. A NOTIFY from any process starts a
  refresh. A lost connection is opened again on the next interval tick.
- The interval (`refreshMs`) refreshes on every database, PGlite too.
- One load runs at a time. Calls during a load share one more load.
- `subscribe(keys | '*', fn)` calls `fn` with the changed keys after a write or a refresh
  changes one of them. A subscriber that throws is logged, and the others still run.

## Feature flags

A flag is a config key whose value is `{ enabled, rollout? }`. So a flag has the overrides, the
scopes, the audit rows, the history and the console editor of every other key.

```ts
import { defineFlag, defineFlags, FLAGS, mergeConfigRegistries } from '@launchwrighthq/config';

export const newRanking = defineFlag('feed.new_ranking', {
  default: true,
  rollout: { by: 'user', percent: 25 },
  summary: 'The new feed ranking for a quarter of the users',
});
app.instance(CONFIG_REGISTRY, mergeConfigRegistries(appConfig, defineFlags(newRanking)));

app.get(FLAGS).enabled('feed.new_ranking', actor); // or config.flags.enabled(...)
```

- `defineFlag(key, { default, rollout?, summary, scope? })`. `default` is on (true) or off
  (false). `scope: 'tenant'` lets a tenant row override the global row.
- The rollout is `{ by: 'tenant' | 'user', percent }` (0 to 100) or `{ allow: [ids] }`.
- `enabled: false` is off for every actor. `enabled: true` without a rollout is on for every actor.
- A percent rollout takes the user id or the tenant id of the actor. The bucket of that id is the
  first 4 bytes of `sha256('<key>:<id>')` (UTF-8, big-endian), mod 10000. The flag is on when the
  bucket is below `percent * 100`. So the same id always gets the same answer, and a larger
  percent keeps every id that was on.
- An allow list matches the user id or the tenant id of the actor.
- A percent rollout without its id (no `userId`, for example) is off. An invalid stored value that
  would win is off: a flag does not read past it as `get` does. A key that is not a flag throws `config.flag.unknown`.
- `enabled(key, actor)` reads the value in force for `actor.tenantId`, so a machine, tenant or
  global row wins over the default as for every key.
- `set` checks a flag value with `flagValueSchema`. A registry key with `.meta({ flag: true })`
  and a default that is not a flag value throws `config.registry.flag`.
- `describe()` gives type `flag`. The console settings page shows it as a toggle with the rollout.
- Python: `reader.flags.enabled(key, FlagActor(user_id=..., tenant_id=...))` gives the same
  answer. `fixtures/flags/rollout.json` holds 1000 subject ids with their buckets, and both
  languages check every one.

## Typed accessors

`lw config types` writes `src/config.gen.mts` (option `--out`). It holds `ConfigValues` (the
value type per key), `FlagKey` and `typedConfig(config)`:

```ts
import { typedConfig } from './config.gen.mts';

const cfg = typedConfig(app.get(DYNAMIC_CONFIG));
cfg.feed.mode(); // 'fast' | 'safe'
cfg.abuse.signup_limit_per_hour({ tenantId }); // number
cfg.feed.new_ranking(actor); // boolean: a flag accessor takes the actor
```

A key accessor calls `getOrThrow`, so an invalid winning row throws `config.stored.invalid`. The
type is the zod output type. Option `--import` sets the module that the file imports its types
from (default `@launchwrighthq/config`). Run the command again after a registry change.

## Live changes

- `subscribe(keys, fn)` fires in every process after a change: at once through `LISTEN/NOTIFY` on
  Postgres, and on the interval elsewhere.
- When the app has the `queue` module (it binds `OUTBOX`), boot sets a change event writer. Every
  `set` and `reset` then writes a `config.changed` event through the outbox in its own
  transaction. A failed event write rolls the change back.
- The payload is `{ key, scope, scopeId, reset, value?, flag, actor, reason }`. `value` is the
  stored value after a `set`. The envelope actor is `{ type: 'admin', id: <actor> }`. The tenant
  of the event is the scope id of a tenant row when that id is a UUID, else null.
- Listen with `app.events.on(configChanged, handler)`. The relay delivers the event after the
  commit, at least once.
- Without the `queue` package, or without `queueProvider` in the app, no event is written.
- `ConfigService.useChangeEvents(writer)` sets a writer by hand, for example in a test.

## Console descriptor

`describe({ tenantId, scopeIds })` gives one field per key: `type` (`boolean`, `integer`,
`number`, `string`, `enum`, `array`, `object`, `json` or `flag`), `nullable` (the type or a branch
of `anyOf` or `oneOf` takes null), `options` for an
enum, the JSON `schema`, `default`, `effective`, `source` (`default`, `global`, `environment`,
`tenant`, `machine` or a custom scope), `invalid`, `description`, `scope`, `scopes`, `secret` and
`bootOnly`. A family gives one field for its pattern and one field per member key with a stored
row or a default of its own (`defaults`), each with `family` set to the pattern. The console builds its form from it. `list()` gives
the operator view: the value in force, its source, and every stored row.

A field of a key that takes `environment` also holds `environment`, the environment of the read.

The console settings page (`console` module) shows a scope picker when a key takes `environment` or
a custom scope. The operator gives a scope id, the page reads with it, and a change can go to that id. A
family card asks for each `{name}` part and saves the member key.

## The config document

`lw config export` writes the registry to `config.document` (default `contracts/config.json`,
option `--out`). The format
is `contracts/config.schema.json`: one entry per key with `key`, `module`, `scope`, the JSON
Schema of the value, `default`, `summary` and `restart`. Machine rows are allowed for every
key, so the document has no `machine` scope. Secret keys are not in the document. A family
entry has the pattern as its key. A key with `environment` or a custom scope also has `scopes`,
every scope besides `global` and `machine`, sorted. A family with member defaults has `defaults`, and a key
with `merge` has `merge`.

When `config.pythonKeys` names Python modules, the export also runs `uv run --no-sync python -I`
in the project root. The run never changes the venv, so sync it first. The Python code imports
each module (after the folders of `config.pythonPath`) and prints every module-level
`ConfigDocEntry` of `config_key`, list or tuple of them, and `ConfigRegistry`. `projectConfigDocument(registry, { cwd, config, python })` merges those entries
with the TS export, sorted by key. A key in TS and in Python, or two Python entries with one key,
throws `config.registry.duplicate`. A failed run throws `config.python.export` with the cause,
and output that is not a document throws `config.python.output`. Without `pythonKeys`, no Python
runs. `configDocumentText(doc)` gives the file text, so `lw contract` writes the same bytes, to
`config.document` as well.

`lw config export --check` writes nothing. It builds the same document and compares it with the
file. When the file is the same text, it prints `<file> is current (<n> keys)` and exits 0.
Otherwise it prints `config.document.stale: <file> <drift>. Run lw config export.` and exits 1.
`configDocumentDrift(doc, text)` gives the drift: the file does not exist, is not JSON, misses
keys, has extra keys, differs at keys, or differs in format or key order.

### Python keys in the TS registry

With `config.pythonKeys`, the provider reads the config document at boot when the file exists.
`withPythonKeys(registry, { root, section })` joins the project registry with the Python entries
of the document. The project root is the nearest folder with `launchwright.config.ts`. The TS
export holds every key of the TS registry except the secret ones, so each other entry of the
document comes from Python. `pythonConfigRegistry(registry, doc)` turns each Python entry into a
`ConfigEntry` with `python: true`:

- ajv (draft 2020-12, the draft of the Python reader) checks a value against the JSON Schema of
  the entry. Formats are not checked, as in Python. An error gives `config.value.invalid` with
  the ajv message, for example `must be >= 1`.
- `restart: true` gives `bootOnly`. `scope` and `scopes` give the scopes. A key with `{name}`
  segments is a family. `parts` (from `config_key(parts=...)`) restricts a family part to its
  values: another member key is `config.key.unknown`, and a bad `parts` throws
  `config.registry.parts`.
- A schema that ajv cannot compile throws `config.registry.type`. A missing default, or a
  default that fails the schema, throws `config.registry.default`.

`mergeConfigRegistries` throws `config.key.duplicate` when a TS entry and a Python entry have one
key, for example a Python entry for a secret TS key. The document marks no entry as Python. So
at boot an entry of an exported TS key reads as that TS key, and a stale entry of a removed TS key
reads as a Python key. `lw config export` refuses a key that both languages declare
(`config.registry.duplicate`), and `--check` finds a stale entry. A file that is not a config document throws
`config.document.invalid`. Each error fails boot with a `BootError` of module `config`.
`CONFIG_REGISTRY` keeps the TS registry: `DYNAMIC_CONFIG` holds the joined one, so `get`, `set`,
`list` and the console settings page see every key. `lw config get`, `set`, `reset`, `list`,
`history` and `import` join the same keys from the document in `cwd`. `lw config export` and
`lw config types` take the TS registry only. Run `lw config export` after a change of a Python key,
and `lw config export --check` in the gate.

## Commands

```bash
lw config export [--out <file>] [--check]
lw config types [--out <file>] [--import <specifier>]
lw config get <key> [--tenant <id>] [--for <scope>=<id>,...]
lw config set <key> <value> --reason <text> [--actor <name>] [--scope global|environment|tenant|machine|<custom>] [--id <scope id>]
               [--expected <json> | --expected-none]
lw config reset|unset <key> --reason <text> [--actor <name>] [--scope ...] [--id <scope id>] [--expected <json> | --expected-none]
lw config list [--tenant <id>] [--for <scope>=<id>,...]
lw config history <key> [--limit <n>]
lw config import [--table <name>] [--audit-table <name>|none] [--dry-run] [--column-map <column>=<legacy>,...] [--epoch-unit s|ms]
                 [--scope-column <column>] [--rename <old>=<new> ...] [--rename-file <json file>] [--append]
```

A value is JSON when it parses, else text. `unset` is another name for `reset`. `--expected
<json>` makes `set` and `unset` a compare-and-set: the row of the scope must hold that value, and
`--expected-none` needs the scope to have no row. A mismatch prints `config.conflict` and exits 1,
and both flags together exit 2. `lw config get` of a key whose read skips an invalid row prints
the stored value with `(invalid: <reason>)` and exits 0; `lw config list` prints the value in
force with `invalid: <reason>`. The actor defaults to `cli:<os user>`. The command
takes the project registry, the project config (sections `db` and `config`) and an optional
`connect` function. `--for account=a1,group=g1` reads with custom scope ids, and
`--for environment=staging` with another environment. `--scope environment` writes the row of the
environment of the run (`lw --env`), or of `--id`. `--scope` takes a custom scope of the config, and the service refuses another name with `config.scope.invalid`.

A `pg` section `db` without `url` takes `DATABASE_URL` of the env file of `--env` (`dev.envFiles`),
as `lw db` does. So `lw --env staging config get <key>` reads `.env.local-staging` by default, and
the shell needs no `DATABASE_URL`. `lw contract` reads the same file for the config document.

## Python

```py
from launchwright.config import ConfigReader, load_config_document
from launchwright.db import create_engine

engine = create_engine("postgresql://lw:lw@127.0.0.1:55432/lw_test")
reader = ConfigReader(engine, load_config_document("contracts/config.json"), machine_id="gpu-1")
await reader.refresh()
limit = reader.get("abuse.signup_limit_per_hour", tenant_id=tenant_id)
```

- The precedence, the cached errors, `merge`, the member defaults and the boot-only rule are the
  same as in TS. A row that fails the JSON Schema or the `check` logs `config.stored.invalid` once
  per key and value, and `get` reads as if the row did not exist: the next valid row, then the
  fallback, then the default of the member key, then the default. `get_or_throw` raises
  `config.stored.invalid` when the invalid row would win, and `reader.invalid_row(key, ...)`
  gives that row. A TS write that the Python `check` refuses so reads as the default in Python.
- `jsonschema` checks each value. A zod refinement is not in the JSON Schema, so Python does not
  check it.
- A key that is not in the document (a secret key, for example) raises `config.key.unknown`.
- `reader.flags.enabled(key, actor)` gives the flag answer of TS (see Feature flags). Python
  finds a flag by its default: a key whose default is not a flag value raises
  `config.flag.unknown`.
- `ConfigProvider` reads section `config` with the camel case keys of TS, and the snake case
  names work too: `document` (required), `machineId`, `environment` (default the name in the env
  file, `production` for `.env.production`), `table` (default `config_overrides`),
  `auditTable` (default `config_audit`), `channel` (default `lw_config`), `listen` (default
  true), `scopes` (default none), `precedence` (default the TS order), `refreshMs` (default
  30000) and `refreshSeconds` (no default; it wins over `refreshMs` when set). It needs the
  `AsyncEngine` of `DbProvider`. `ConfigProvider(keys=[...])` adds keys that Python code
  declares. A key that the document holds too merges with the document entry
  (`with_code_keys(document, keys)`): the code entry gives `fallback`, `check` and, when it sets
  them, `parts`, and the document gives the rest. Two different schemas fail boot with
  `config.registry.mismatch`, and a document default that fails the check with
  `config.registry.default`.
- Background tasks keep the cache fresh: the interval refresh, and with `listen` a
  `LISTEN <channel>` on one connection of the engine. Each NOTIFY of a key, from TS or Python,
  runs `reader.refresh_key(key)`, which reads the rows of that key again. A lost connection logs
  a warning and opens again after 5 seconds. `listen(reader)` and `listen_once(reader)` run the
  same loop in your own task.
- `ConfigProvider.eager` lists `ConfigSettings` and `ConfigReader`, so `make_sync_container`
  builds the reader at start. A bad section, a missing document or a missing table now fails at
  start, not at the first `get`. Create the config tables and write the
  document with `lw config export` before a sync process starts.

### Python writes

`await reader.set(key, value, actor, reason, scope=, scope_id=)` checks the value against the
schema. In one transaction it upserts the row, appends an audit row and sends
`pg_notify('lw_config', key)`, so a TS `ConfigService` refreshes at once. `reset(...)` deletes
the row of one scope and returns False when there was none. The errors are the ones of TS:
`config.value.invalid`, `config.actor.missing`, `config.reason.missing`, `config.scope.denied`
and `config.scope.invalid`. A key with `restart: true` stores the write, and the value changes
at the next start. `updated_at` is the time of the reader `Clock`.

`reader.set(..., expected=<value>)` is the compare-and-set of TS: the row of the scope must hold
`<value>`, or with `expected=NO_ROW` the scope must have no row. Another row raises
`config.conflict` and writes nothing. The runners `set_sync` and `set` take the same `expected`.
`reader.reset(..., expected=)`, `plan_unset(..., expected=)` and the runners `unset_sync` and
`unset` compare the same way before they delete the row. `build_expect(change)` gives the locked
read that compares.

### Python writes in the caller's transaction

A write that must commit with the caller's change uses a runner:

```py
from launchwright.config import set, set_sync, unset, unset_sync

with SyncSession(sync_engine) as s:
    s.execute(update_stmt)
    set_sync(s, reader, "quota.daily_exports", 5, "ops", "cap", scope="account", scope_id="a1")
    s.commit()                      # the row, the audit row and the notify commit together

async with AsyncSession(engine) as s:
    await unset(s, reader, "quota.daily_exports", "ops", "back", scope="account", scope_id="a1")
    await s.commit()
```

- `reader.plan_set(...)` and `reader.plan_unset(...)` check the change and return a
  `ConfigChange`. They raise the errors of `reader.set`.
- `build_set(change, at=)` returns three statements: the audit row with the old value, the upsert
  and `pg_notify`. `build_unset(change)` returns the audit row, a `pg_notify` when the row exists,
  and the delete. A builder opens no connection.
- `set_sync` and `unset_sync` run on a sync `Session` or `Connection`. `set` and `unset` run on
  an `AsyncSession` or `AsyncConnection`. `unset_sync` and `unset` return False when the scope
  had no row.
- A runner never commits and never rolls back. Postgres sends the notify at commit, so a rollback
  of the caller leaves no row, no audit row and no notify.
- After the commit of the caller, a runner puts the change into the cache of `reader`
  (`reader.apply_change`), so the same process reads its own write at once. A rollback drops
  it. Other processes see the change through the notify.

### Python registry, key families and custom scopes

`ConfigRegistry` holds the keys of the document and the keys that Python declares with
`config_key(key, schema, summary, default=, scopes=, restart=, fallback=, check=, parts=,
defaults=, merge=)`. A
key family has `{name}` or `prefix_{name}` segments, for example `proxy.share.{provider}`. Each
member key, such as `proxy.share.webshare`, takes the schema, the default and the scopes of the
family. `family_key(pattern, provider=...)` builds a member key. The TS registry has the same
families and custom scopes (see The registry).

| Option | Meaning |
|---|---|
| `fallback` | `fallback(key)` gives the value when no row applies, in place of `default`. It takes the member key of a family. A value that fails the checks raises `config.fallback.invalid`. The document keeps `default`. |
| `check` | `check(value)` runs after the JSON Schema and refuses a value with a `ValueError`, for example `TypeAdapter(Span).validate_python`. A write raises `config.value.invalid` with its message, and a stored row caches it as an invalid row. Python only: TS checks the JSON Schema. |
| `parts` | `{"provider": ("webshare", "iproyal")}` restricts a family part. Another member key is `config.key.unknown`. The export writes `parts` into the document, and TS reads it. A name that is not a part, or an empty list, raises `config.registry.parts`. |
| `defaults` | `{"retry.limit.scan": 5}` gives the default of a member key of a family. The family `default` covers the other members, and a `fallback` wins over both. A key that is not a member, or a value that fails the checks, raises `config.registry.defaults`. The export writes `defaults` into the document, and TS reads it. |
| `merge` | `"min"` or `"max"`: a read takes the least or the greatest valid value of the rows that apply. Only for a schema of type `integer` or `number`; another value or schema raises `config.registry.merge`. The export writes `merge` into the document, and TS reads it. |

A custom scope is a name in `config.scopes`, for example `["account", "group"]`. A key takes a
row of a custom scope when its `scopes` name it. The read gives the ids:
`reader.get(key, scope_ids={"account": "a1", "group": "g1"})`. The default precedence is the machine
row, then each custom scope in the order of `config.scopes`, then the tenant row, then the
environment row, then the global row, then the default.

`ConfigReader(..., environment="production")` names the environment of the reader. A key with
`scopes=("environment",)` reads the row of that environment, or of
`scope_ids={"environment": "staging"}`. `reader.set(..., scope="environment")` writes the row of the
environment of the reader, or of `scope_id`.

`config.precedence` sets another order, the winner first, for example
`["account", "group", "machine", "global"]`. Its names other than `global`, `environment`, `tenant`
and `machine` are the custom scopes, so `config.scopes` can stay empty. When `config.scopes` is
set, it must name the same custom scopes. The list must name `machine` and end with `global`.
A missing `tenant` or `environment` comes just before the global row, tenant first. Another list fails the boot
with `config.precedence.invalid` and the key `config.precedence`. `reader.precedence` holds the
full order.

`reader.for_scope(account="a1", group="g1", tenant="t1")` gives a `ScopedReader` with those ids.
Its `get(key)`, `get_or_throw(key)` and `winner(key)` read with the precedence of the reader. An
unknown scope name raises `config.scope.invalid`. `py/tests/integration/services/test_reader.py`
pins the order account, group, machine, global.

## Section schemas

Each module section lives twice: the TS zod schema in `config.mts` and the Python settings
model. `sectionSchemaDocument({ <section>: <zod schema> })` gives one JSON Schema (draft
2020-12, the input form with the defaults) per section, as `{ version: 1, sections }`, and
`sectionSchemaText(doc)` gives the file text. Python reads that file:

- `load_section_schemas(path)` gives the schema of each section. A file that is not a section
  schema document raises `config.sections.document`.
- `check_section(schema, raw)` gives the errors of a raw section against the TS rules, one line
  each with its path.
- `section_drift(schema, model)` names each key where a settings model differs: a key that only
  Python reads, or a key whose two defaults differ. A key that only TS declares does not count.

`tools/tests/guards/repo/config-sections.test.mts` runs `section_drift` for each Python provider
whose section a TS provider declares. Its `PYTHON_ONLY` register lists the keys that only Python
reads, with the reason. A new difference fails the guard.

## Example

```ts
import { CONFIG_REGISTRY, configProvider, defineConfigRegistry, DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { dbProvider } from '@launchwrighthq/db';
import { createApp, provider, z } from '@launchwrighthq/kernel';

export const abuseConfig = defineConfigRegistry(
  z.object({
    abuse: z.object({
      signup_limit_per_hour: z.number().int().min(0).describe('Most sign-ups from one address in one hour').meta({ scope: 'tenant' }),
    }),
  }),
  { abuse: { signup_limit_per_hour: 20 } },
);

const appProvider = provider({
  name: 'app',
  register(app) {
    app.instance(CONFIG_REGISTRY, abuseConfig);
  },
});

const app = createApp({ providers: [dbProvider, appProvider, configProvider], config: projectConfig });
await app.boot();

const config = app.get(DYNAMIC_CONFIG);
config.get<number>('abuse.signup_limit_per_hour', { tenantId });
await config.set('abuse.signup_limit_per_hour', 50, 'admin:ann', 'spring campaign', { scope: 'tenant', scopeId: tenantId });
config.subscribe(['abuse.signup_limit_per_hour'], (keys) => limiter.reload(keys));
```

## User data

`config_overrides` and `config_audit` hold the user id of an operator in `updated_by`, and no
personal column.

## Tests

- `ts/tests/unit/` runs on PGlite. `ts/tests/integration/services/listener.test.mts` runs
  LISTEN/NOTIFY on the worker database of the test Postgres that `lw test` starts.
- `ts/tests/integration/provider.test.mts` boots two apps (with `queue`) on that database. A
  change and a flag flip on one app fire `subscribe` on both and give the same answers on both,
  and the other app relays the `config.changed` events.
- `fixtures/flags/rollout.json` is the output of `flagFixture()` in `ts/tests/support/flags.mts`.
  A TS test checks it, and `py/tests/unit/services/test_flags.py` checks every subject in Python.
- `ts/tests/unit/services/types.test.mts` runs `lw config types` on `ts/tests/support/types.mts`
  and compares the file with `fixtures/golden/config-types/config.gen.mts`.
  `ts/tests/guards/config-types.test.mts` compiles `fixtures/golden/config-types/use.mts` with the
  TS compiler: the typed reads pass and each `@ts-expect-error` line fails.
- `fixtures/registry/document.json` is the export of `ts/tests/support/registry.mts`. A TS test
  checks it, and the Python tests load it.
- `py/tests/integration/test_cross_language.py` runs `ts/tests/support/cross-writer.mts` with
  Node. TS sets values through `ConfigService`, and Python reads them through `ConfigReader`.
- `ts/tests/support/scoped.mts` holds a registry with a family and custom scopes. The unit tests
  of the registry, the scopes, the service, the document and the command use it.
- `ts/tests/integration/services/python-keys.test.mts` runs the Python key export on the
  interpreter of the workspace `.venv` with a module that a test writes in a temp folder.
- `ts/tests/support/python-document.mts` writes a config document with Python entries. The
  tests of `python-registry`, the provider and the command read Python keys from it.
- `py/tests/integration/services/test_listen.py` writes with a second reader and waits for the
  NOTIFY to reach the listening reader. `test_writer.py` checks that a runner write reaches the
  cache at commit and not after a rollback, and the compare-and-set of both runners.

## Links

- Reference: [config](../../docs/site/reference/modules/config.md).
- Guide: [Dynamic Config](../../docs/site/digging-deeper/dynamic-config.md).
