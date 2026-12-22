---
title: Getting Started
sources:
  - modules/db/README.md
  - modules/db/module.toml
  - modules/db/env.toml
  - modules/db/ts/src/config.mts
  - modules/db/ts/src/index.mts
  - modules/db/ts/src/provider.mts
  - modules/db/ts/src/tokens.mts
  - modules/db/ts/src/services/client.mts
  - modules/db/ts/src/services/sql.mts
  - modules/db/ts/src/services/listen.mts
  - modules/db/ts/src/services/vitals.mts
synced:
  commit: a6a67e957
  hash: sha256:9b709d8cf9a75d72b2eba44efe3c080b6af5d11a72da88e0844e7105eb47be31
---

# Getting Started

- [Introduction](#introduction)
- [The Module in Your Project](#the-module-in-your-project)
- [Configuring the Database](#configuring-the-database)
  - [Postgres and PGlite](#postgres-and-pglite)
  - [The Postgres Schema](#the-postgres-schema)
  - [Pool, Session and TLS](#pool-session-and-tls)
- [Booting the Database](#booting-the-database)
- [Running Queries](#running-queries)
  - [Transactions](#transactions)
  - [Holding One Connection](#holding-one-connection)
- [SQL Helpers](#sql-helpers)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `db` module gives a project its database. It opens one Drizzle client, binds it to the
container token `DB` and checks the connection when the app boots. The tables, the tenant filter
and the migrations build on this client. This page sets up the database of the `podcasts` project
from [Installation](../getting-started/installation.md): PGlite on a laptop and Postgres in
production. The next pages add the `episodes` table, a migration and a repository.

## The Module in Your Project {#the-module-in-your-project}

`lw new` enables `db` in every project, as the output of
[Installation](../getting-started/installation.md) shows. The command writes the entry `modules.db`
in `launchwright.config.ts` and the env key `DATABASE_URL` in `env.toml`. It also creates the folder
`packages/db/` with the folders `src/schema/`, `src/extend/` and `migrations/`. You add nothing.

`lw add db` serves a project that lacks the module. It adds `db` and the module that it requires,
`kernel`. The command writes the config entry, adds the package `@launchwrighthq/db` to
`package.json`, merges the env key and adds the stubs of the module:

```bash
lw add db
```

When the project has `db` already, the command prints `module db is in launchwright.config.ts already`.

`DATABASE_URL` is required and secret. It goes to the apps `api` and `ai`.
[Environment](../getting-started/environment.md) explains how the env file holds it.

## Configuring the Database {#configuring-the-database}

The section is `db`. The `podcasts` project reads the URL from the environment and passes it to the
`url` key. A module never reads the process environment itself:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    db: {
      url: process.env['DATABASE_URL'],
      migrations: 'packages/db/migrations',
    },
  },
});
```

The `migrations` key names the migration folder. When it is set, the boot fails while a migration
is pending. [Migrations](migrations.md) explains the migration files.

The key `python` holds the settings of the Python side: `sessionClass`, the sync session class of
`DbProvider`, `tables`, the path of the generated `tables.py`, and `checkMigrations`, the
pending-migration check of the Python boot. The key `testing` holds `batchTemplate`, one
transaction per migration file in the Python test template.
[Python Access](python-access.md#the-provider) explains them.

### Postgres and PGlite {#postgres-and-pglite}

The module has no driver kind and no manager. The key `driver` picks one of two clients behind the
same `Db`: `pg` (a node-postgres pool, the default) or `pglite` (PGlite in the process). `pg` needs
`url`. `pglite` keeps its data in memory, or in the folder `dataDir`, which it creates with its
missing parent folders. The `podcasts` project uses
PGlite on a laptop:

```ts
db: { driver: 'pglite', dataDir: '.lw/pglite' },
```

> [!NOTE]
> PGlite ignores `pool`, `session` and `ssl`. Python always uses Postgres, so an app with a Python
> side needs a Postgres URL in every environment where Python runs.

### The Postgres Schema {#the-postgres-schema}

`schema` is the Postgres schema of the tables. It is the only `search_path` of each connection, in
TypeScript and in Python. The default is `public`. A value has lower case letters, digits and `_`.
`migrate()` creates the schema:

```ts
db: { url: process.env['DATABASE_URL'], schema: 'podcasts' },
```

A generated migration names no schema. One migration folder therefore serves any `schema`, and two
runs with two schemas share one database without a collision.

### Pool, Session and TLS {#pool-session-and-tls}

Three optional keys tune a `pg` connection. `pool` sets the size and the times of the pool,
`session` sets the server timeouts of each connection, and `ssl` turns TLS on. The `podcasts` API
limits a statement to five seconds and checks the server certificate:

```ts
db: {
  url: process.env['DATABASE_URL'],
  pool: { max: 20, idleTimeoutMs: 10_000 },
  session: { statementTimeoutMs: 5_000, applicationName: 'podcasts-api' },
  ssl: { verify: true },
},
```

A statement that runs longer than `statementTimeoutMs` fails with SQLSTATE 57014. A lock wait that
runs longer than `lockTimeoutMs` fails with 55P03. Python sends the same `session` keys on each
connection of its engines.

TS and Python bound each connection even without config, so one slow dependency cannot hold the
pool:

| Key | Default | What happens past it |
|---|---|---|
| `pool.connectTimeoutMs` | 5,000 ms | A new connection, or the wait for a free one, fails with `db.pool.timeout`. A query error carries it as its cause. |
| `session.statementTimeoutMs` | 30,000 ms | The server cancels the statement (SQLSTATE 57014). |
| `session.idleInTransactionTimeoutMs` | 60,000 ms | The server ends a session that stays idle inside a transaction. |

Set a key to 0 to turn a session timeout off. Python sends `pool.connectTimeoutMs` as the
`connect_timeout` of each connection, in whole seconds. With `ssl` set, the TLS parameters of `url`
(`sslmode`, `sslrootcert`, `sslcert`, `sslkey` and `ssl`) leave the URL, because node-postgres lets
the URL win. The [reference page](../reference/modules/db.md) lists every key with its type and
default.

## Booting the Database {#booting-the-database}

`dbProvider` binds these tokens: `DB` (one `Db` for the app), `TABLE_MAP` (the table names of the
app), `TENANT_SCOPE` (the tenant of one request or job) and `DEFAULT_TENANT` (the value of
`db.defaultTenant`). The server entry registers it with the
other providers:

```ts
import { DB, dbProvider } from '@launchwrighthq/db';
import { createApp, parseProjectConfig, projectSections } from '@launchwrighthq/kernel';
import projectConfig from '../../../launchwright.config.ts';

const env = process.env['LW_ENV'] ?? 'local';
const sections = projectSections(parseProjectConfig(projectConfig), env);

const app = createApp({ providers: [dbProvider], config: sections, env });
await app.boot();
const db = app.get(DB);
```

At boot, the provider runs `select 1`. A database that does not answer fails the boot with
`BootError('db.connect')`. A missing `url` with the `pg` driver fails with the code
`kernel.config.invalid` and the key `db.url`:

```text
Boot failed in module "db": key "db.url" is invalid (is required when driver is "pg"). Check .env.local.
```

The pool logs each `error` event of an idle connection as `db.pool.error`, with the message and the
SQLSTATE. A network fault or a failover then costs one connection and never ends the process.

`watchDbVitals(db, sink, clock?)` makes the `Db` note its vitals on a `DbVitalsSink` from that
moment on. The `Db` then notes the time of each statement by family (`select`, `insert`, `update`,
`delete`, `other`), the wait of each pool checkout and the pool gauges `total`, `idle` and
`waiting`. PGlite notes the statement time only. A second watch of one `Db` throws
`db.vitals.twice`, and a watch of a transaction or a single client throws `db.vitals.source`.
`dbProvider` starts no watch. The `observe` vitals line calls `watchDbVitals` for `DB` at boot, and
[Logging and Metrics](../basics/logging-metrics.md) shows that line.

## Running Queries {#running-queries}

`Db` wraps Drizzle and does not extend its class. It has the query API of Drizzle (`select`,
`insert`, `update`, `delete`, `execute`, `with`, `$count`). Three more members help with the table
map. `tables` is the map of this `Db`. `tableName(module, key)` gives a physical name for SQL that
you write by hand. `orm` is the Drizzle database, for any other Drizzle API. `dialect` is `pg` or
`pglite`.

A table comes from `table()`, which [Tables and Tenancy](tables-tenancy.md) explains. The
`episodes` table of the example has the option `tenant: true`. The client adds the tenant of the
request or job to each query on it:

```ts
import { eq } from 'drizzle-orm';
import { DB } from '@launchwrighthq/db';
import { episodes } from '@podcasts/db/schema/episodes';

const db = app.get(DB);

await db.insert(episodes).values({ title: 'Pilot' });
const rows = await db.select().from(episodes).where(eq(episodes.title, 'Pilot'));
```

A query on such a table with no tenant throws `db.tenant.missing`. Code outside a request or a job,
such as a script, names its tenant with `asTenant(tenantId, fn)`. See
[The Ambient Tenant](tables-tenancy.md#the-ambient-tenant).

> [!WARNING]
> The framework tables, and each table that declares `tenant_id` by hand, do not have the option. A
> raw `db.select()` there reads the rows of every tenant. Read them through `scopedQuery`. See
> [Models and Repositories](models-repositories.md#the-scoped-query).

### Transactions {#transactions}

`transaction(fn)` gives `fn` a `Db`. The transaction commits when `fn` returns and rolls back when
it throws. A nested `transaction` call opens a savepoint:

```ts
await db.transaction(async (tx) => {
  await tx.insert(episodes).values({ title: 'Episode 2' });
  await tx.transaction(async (inner) => {
    await inner.insert(episodes).values({ title: 'Draft' });
  });
});
```

`tx.afterCommit(fn)` runs `fn` after the outermost transaction commits, and a rollback drops it.
A failed `fn` makes `transaction()` throw `db.after_commit`, and the rows stay committed. A
service method that writes takes `{ tx }` (`WriteOptions`) and then runs in your transaction.
[Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction) shows both.

`close()` closes the pool or PGlite. It throws `db.close.transaction` when you call it inside a
transaction.

### Holding One Connection {#holding-one-connection}

`connection(fn)` runs `fn` on one pooled connection that it holds until `fn` ends. Use it for a
session advisory lock or a `SET`. With PGlite, with a single client or inside a transaction, `fn`
gets the same `Db`. A connection that failed while held does not go back to the pool.

`reserve()` holds one pooled connection until you call `release()`. Use it for a session that
outlives one call, such as a leader lock. The `ReservedConnection` gives `db`, a `Db` on that
connection only, and `lost`, the error of the connection after it failed. `release(error?)` gives
the connection back, and the pool drops it after an error. With PGlite, with a single client or
inside a transaction, `db` is the same `Db`.

`listen(channel, onNotify, onLost?)` runs `LISTEN` and calls `onNotify` with the payload of each
`NOTIFY`. With `pg`, one pool connection stays held until you call the returned `Unlisten`
function. `onLost` runs when that connection fails. Call `listen` again to go on. With PGlite, only
a `NOTIFY` of the same instance arrives:

```ts
const changed: string[] = [];
const unlisten = await db.listen('episodes_changed', (payload) => changed.push(payload));
await db.execute(sql`select pg_notify('episodes_changed', ${episodeId})`);
await unlisten();
```

A channel name has lower case letters, digits and `_`, at most 63 characters, else `listen` throws
`db.listen.channel`. Inside a transaction or on a held connection it throws `db.listen.scope`.

## SQL Helpers {#sql-helpers}

The module exports small helpers for the SQL that Drizzle does not cover:

| Helper | What it gives |
|---|---|
| `anyChanged(...columns)` | The `setWhere` of an upsert, so an unchanged row is not written. |
| `setChanges(table, set)` | The `where` term of an UPDATE that writes only when a value changes. |
| `pgError(err)` | `{ code, constraint? }` of the Postgres error behind `err`. |
| `isSqlState(err, code, constraint?)` | True for that SQLSTATE. `SQLSTATE` names the common codes. |
| `likeEscape(text)`, `likeContains(text)` | A LIKE pattern that matches `text` as it is. |
| `searchWhere(q, { id, text }, extra?)`, `searchTerm(q)` | The `where` term of a search box: an exact match on the `id` columns or ILIKE on the `text` columns, plus the conditions of `extra(term)`. The term is trimmed and loses one leading `@`. A uuid column matches only a UUID term. An empty term gives no condition. |

The `podcasts` import job rewrites an episode title only when it changed. The API wraps a foreign
key error with a clear error code:

```ts
import { sql } from 'drizzle-orm';
import { anyChanged, isSqlState, SQLSTATE } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';

await db
  .insert(episodes)
  .values(rows)
  .onConflictDoUpdate({
    target: episodes.id,
    set: { title: sql`excluded.title` },
    setWhere: anyChanged(episodes.title),
  });

if (isSqlState(err, SQLSTATE.foreignKeyViolation)) {
  throw new LaunchwrightError('podcasts.show.missing', 'The show does not exist.', { cause: err });
}
```

## Testing {#testing}

`@launchwrighthq/db/testing` gives test databases. `createTestDb(tables)` opens an in-memory PGlite
database with the tables that you pass. Close it after each test, as the
[testing rules](../testing/getting-started.md) ask:

```ts
import { afterEach, describe, expect, it } from 'vitest';
import { asTenant, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { episodes } from '@podcasts/db/schema/episodes';

let db: Db | undefined;
afterEach(async () => {
  await db?.close();
  db = undefined;
});

describe('the episodes table', () => {
  it('stores an episode that a query reads back', async () => {
    const test = (db = await createTestDb([episodes]));
    await asTenant(DEFAULT_TENANT_ID, async () => {
      await test.insert(episodes).values({ title: 'Pilot' });
      expect(await test.select().from(episodes)).toHaveLength(1);
    });
  });
});
```

[Migrations](migrations.md#testing) and [Models and Repositories](models-repositories.md#testing)
show the databases that run your migrations and roll back each test.

## Reference {#reference}

- [Module db](../reference/modules/db.md): every config key, env key, table and command.
- [Tables and Tenancy](tables-tenancy.md), [Migrations](migrations.md),
  [Models and Repositories](models-repositories.md) and [Python Access](python-access.md): the
  rest of this section.
- [Configuration](../getting-started/configuration.md): the config file and drivers per environment.
- [Kernel and Container](../architecture/kernel-container.md): tokens and providers.
