---
title: Tables and Tenancy
sources:
  - modules/db/README.md
  - modules/db/module.toml
  - modules/db/ts/src/config.mts
  - modules/db/ts/src/provider.mts
  - modules/db/ts/src/tokens.mts
  - modules/db/ts/src/services/columns.mts
  - modules/db/ts/src/services/names.mts
  - modules/db/ts/src/services/table.mts
  - modules/db/ts/src/services/tenant.mts
  - modules/db/ts/src/services/tenant-context.mts
  - modules/db/ts/src/services/tenant-schema.mts
  - modules/db/ts/src/services/request-tenant.mts
  - modules/db/ts/src/services/tenant-scan.mts
  - playground/packages/db/src/schema/notes.mts
  - playground/packages/db/src/extend/auth.mts
synced:
  commit: 2a8fa7438
  hash: sha256:dd3e97fd9db2c6bc05ca054e0d6075e6a530324bd1b3a073a8d47059ba8a1e95
---

# Tables and Tenancy

- [Introduction](#introduction)
- [Defining a Table](#defining-a-table)
  - [Table Names](#table-names)
  - [Indexes and Constraints](#indexes-and-constraints)
- [Column Kinds](#column-kinds)
  - [Null and Default Values](#null-and-default-values)
  - [Money and Currency](#money-and-currency)
  - [References](#references)
- [Renaming Framework Tables](#renaming-framework-tables)
  - [Rename by Identity](#rename-by-identity)
  - [One Map per App](#one-map-per-app)
- [Extending a Framework Table](#extending-a-framework-table)
  - [A One-to-One Table](#a-one-to-one-table)
- [Tenancy](#tenancy)
  - [Tenant Tables](#tenant-tables)
  - [Unique Keys](#unique-keys)
  - [Queries on a Tenant Table](#queries-on-a-tenant-table)
  - [The Ambient Tenant](#the-ambient-tenant)
  - [Work Over Several Tenants](#work-over-several-tenants)
  - [Raw SQL and Views](#raw-sql-and-views)
  - [The Tenant Scope](#the-tenant-scope)
  - [A Single-Tenant Project](#a-single-tenant-project)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

Every table of a Launchwright project belongs to a module and has a key. A framework module, such
as `auth`, defines its tables with `table()`. Your project defines its own tables with the same
function and the module name `app`. Because every table has a module and a key, the project can
rename a framework table, extend it with columns and generate the same table for Python.

This page defines the `episodes` table of the `podcasts` project, renames a framework table and
adds a column to `auth_users`. It also explains the option `tenant: true`, which keeps the rows of
one tenant apart from the rows of another.

## Defining a Table {#defining-a-table}

`table(module, key, columns, options?)` makes a Drizzle table. A product table has the module `app`.
The project keeps its tables in `packages/db/src/schema/`, one file for each table or group:

```ts
// packages/db/src/schema/episodes.mts
import { col, table } from '@launchwrighthq/db';

export const episodes = table(
  'app',
  'episodes',
  {
    id: col.id(),
    title: col.text(),
    summary: col.text().nullable(),
    durationSeconds: col.integer().default(0),
    publishedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  { tenant: true },
);
```

`tenant: true` adds the column `tenant_id` and keeps each query in one tenant.
[Tenant Tables](#tenant-tables) explains the option.

`lw db schema` imports each `.mts` file of `packages/db/src/schema/` and `packages/db/src/extend/`.
A file that exports a plain Drizzle table fails with `db.schema.plain-table`. Always use `table()`.

In a project with domain modules, each schema file belongs to one module, which lists it in
`tables` of its `domain.toml`. The Python tables then split into one file per schema file, so a
schema file name must be a Python module name, such as `episodes` or `show_notes`. See
[Project Structure](../getting-started/project-structure.md#table-ownership) and
[Python Access](python-access.md#split-tables-per-schema-file).

### Table Names {#table-names}

The physical name comes from the table map. By default it is `<module>_<key>`, and the key alone
for the module `app`. So `episodes` is the table `episodes`, and the `users` table of `auth` is
`auth_users`. The column name in SQL is the snake case form of the key: `durationSeconds` is
`duration_seconds`.

The type of a table carries its default name as a literal: the key for the module `app`, else
`<module>_<key>`. Drizzle keys the row of a join by that name, so each table of a join has its own
typed field:

```ts
import { users } from '@launchwrighthq/auth/schema';

const rows = await db.select().from(episodes).innerJoin(users, eq(users.tenantId, episodes.tenantId));
rows[0]?.episodes.title;
rows[0]?.auth_users.email;
```

The name type does not follow the table map, and `extend()` keeps the name type of its base table.

`tableIdentifier(module, key)` gives the stable identifier `<module>_<key>` (here `app_episodes`).
The identifier does not change when the map renames the table. Python uses it as the variable name
of the generated table (see [Python Access](python-access.md)).

### Indexes and Constraints {#indexes-and-constraints}

The option `extra` adds indexes and constraints, as the third argument of Drizzle's `pgTable`
does. A table with no other option can take that function as its fourth argument. The column
`tenant_id` gets an index without any extra code. The `podcasts` project adds an index for the
episode list of a tenant, in publication order:

```ts
import { check, index, sql } from '@launchwrighthq/db';

export const episodes = table(
  'app',
  'episodes',
  {
    id: col.id(),
    title: col.text(),
    publishedAt: col.timestamp().nullable(),
  },
  {
    tenant: true,
    extra: (t) => [
      index('episodes_published_index').on(t.tenantId, t.publishedAt.desc()),
      check('episodes_title_length', sql`char_length(title) <= 200`),
    ],
  },
);
```

`@launchwrighthq/db` exports `check`, `index`, `unique`, `uniqueIndex`, `foreignKey`, `primaryKey`
and `sql`, so a table file needs no other import. A check constraint has a name. `lw db diff` adds,
drops and compares checks by name and condition, and two conditions that differ only in whitespace
are equal.

> [!NOTE]
> Name a partial index. The generated name of a partial index is the same as the name of a full
> index on the same columns, and the two collide.

## Column Kinds {#column-kinds}

`col` is a thin layer over the Drizzle `pg-core` builders. A table also accepts any Drizzle builder.

| Kind | Column |
|---|---|
| `col.id()` | A uuid primary key. Drizzle inserts a UUID v7. Another writer gets `gen_random_uuid()`. |
| `col.tenantId()` | `tenant_id`, a uuid with an index, for a table that filters by hand with `scopedQuery`, as the framework tables do. A table with `tenant: true` gets the column by itself and refuses this one. |
| `col.text()`, `col.integer()`, `col.bool()` | `text`, `integer` and `boolean`. |
| `col.timestamp()` | `timestamp with time zone`, read as a `Date`. |
| `col.createdAt()`, `col.updatedAt()` | A timestamp that defaults to now. `updatedAt` also changes on each update through Drizzle. |
| `col.json<T>({ nullAs, type })` | `jsonb`, or `json` with `type: 'json'`, typed as `T`. `nullAs` is what a Python `None` writes. |
| `col.bytes()` | `bytea`, read as a `Uint8Array`. |
| `col.locale()` | A BCP 47 language tag such as `en` or `pt-BR`. |
| `col.money()`, `col.currency()` | An amount in minor units, and an ISO 4217 code (`char(3)`). |
| `col.ref(() => column, { onDelete })` | A uuid foreign key. |
| `col.sql<T>(type, name?)` | A column of any SQL type, such as `double precision`, `varchar(40)` or `integer[]`. `T` is the TS type of a value. |
| `col.enum<T>(type, values, name?)` | A column of the Postgres enum type `type`, or `mood[]` for an array. `lw db diff` does not create the type, so write `CREATE TYPE` in a migration. |

### Null and Default Values {#null-and-default-values}

Every kind is NOT NULL. The kinds `text`, `integer`, `bool`, `timestamp`, `json`, `bytes`,
`locale`, `money`, `currency` and `ref` have `.nullable()`, which allows NULL. Call it before
`.default()`:

```ts
summary: col.text().nullable(),
language: col.locale().default('en'),
```

`col.json<T>()` types the value. The `podcasts` project stores the chapters of an episode:

```ts
chapters: col.json<Array<{ title: string; startSeconds: number }>>().default([]),
```

`nullAs` sets what a Python `None` writes to a JSON column. `'json'`, the default, writes the JSON
`null`. `'sql'` writes an SQL NULL, and the generated `tables.py` gives the column
`none_as_null=True`. A nullable column that Python clears takes `'sql'`:

```ts
transcript: col.json<{ lines: string[] }>({ nullAs: 'sql' }).nullable(),
```

`type: 'json'` gives the SQL type `json` in place of `jsonb`, for a table that already holds such
a column. It takes `nullAs` too: `col.json<T>({ type: 'json', nullAs: 'sql' }).nullable()`.

`col.id()` and a column with `$defaultFn(now)` get their value from the writer at insert time.
`now` comes from `@launchwrighthq/db`. The snapshot names both defaults as `runtimeDefault`
(`uuidv7`, `now`), so a Python insert through `tables.py` computes them too. `$defaultFn(uuid4)`
gives a random UUID version 4 as text, and `$defaultFn(jsonDefault(value))` gives each row its own
copy of a JSON literal such as `[]`. `$defaultFn(unixSeconds)` gives the seconds since the Unix
epoch with a fraction, for example on `col.sql<number>('double precision')`. The snapshot carries
these three as well. Another `$defaultFn`
is not in the snapshot. [Python Access](python-access.md) shows the generated columns.

### Money and Currency {#money-and-currency}

`col.money()` is a bigint of minor units, for example cents. One `col` call makes one column, so
`money()` does not add the currency. Keep the currency in its own `col.currency()` column:

```ts
export const sponsorships = table('app', 'sponsorships', {
  id: col.id(),
  amount: col.money(),
  currency: col.currency().default('EUR'),
}, { tenant: true });
```

### References {#references}

`col.ref(target, { onDelete })` makes a uuid foreign key. The target is a function, so two tables
can refer to each other. `onDelete` is `cascade`, `restrict`, `set null` or `no action`:

```ts
import { shows } from './shows.mts';

export const episodes = table('app', 'episodes', {
  id: col.id(),
  showId: col.ref(() => shows.id, { onDelete: 'cascade' }),
  title: col.text(),
}, { tenant: true });
```

A product table can also refer to a framework table. Import the table from the module package, for
example `import { users } from '@launchwrighthq/auth/schema'`.

## Renaming Framework Tables {#renaming-framework-tables}

A project renames any table in `launchwright.config.ts`. The `tables` key is a map from module and
table key to the new name. The `podcasts` project prefixes its job table:

```ts
export default defineConfig({
  name: 'podcasts',
  modules: { db: { url: process.env['DATABASE_URL'] }, queue: {} },
  tables: { queue: { jobs: 'podcast_jobs' } },
});
```

The rename applies to queries, to migrations and to the generated Python tables. When the map
changes after the table exists, `lw db diff` writes `ALTER TABLE ... RENAME`, never a drop.
[Migrations](migrations.md#renaming-a-table) shows the file. The module fixes the column names. A
name must have lower case letters, digits and `_`, at most 63 characters. Any other name fails with
`db.table.name`. A new name that is the default name of another renamed table fails with
`db.table.chain`.

`db.tableName(module, key)` gives the physical name under the map of that `Db`, for a name that
goes into a value, such as `to_regclass($1)` or a lock key:

```ts
db.tableName('queue', 'jobs'); // 'podcast_jobs'
```

`tableName(module, key)` from `@launchwrighthq/db` gives the default name (`queue_jobs`). A `Db`
with a map renames that name in each query, also inside `sql.identifier()`, so SQL that you write
by hand can use it as an identifier. Config key `db.renameBy` changes that rule, as
[Rename by Identity](#rename-by-identity) shows.

With the default `db.renameBy: 'name'`, two tables cannot share one default name.
`table('app', 'queue_jobs')` and `table('queue', 'jobs')` both have the default name `queue_jobs`.
A `Db` renames a table by its default name in the SQL text, so the map above would also send each
query on the app table to `podcast_jobs`. Such a pair fails with `db.table.ambiguous`, with or
without a map. `lw db schema` and `lw db diff` fail with it, and so does the boot of `dbProvider`.
The message names both tables and the shared name:

```text
Tables app.queue_jobs and queue.jobs share the default name queue_jobs. Rename the key of one table.
```

Rename the key of your own table, then run `lw db diff <name>`. The module and the key identify a
table, so the file holds a `DROP TABLE` of the old name and a `CREATE TABLE` of the new one. To keep
the rows, replace the two statements with `ALTER TABLE "<old>" RENAME TO "<new>";` and a rename of
each index and constraint whose name starts with the old name. A table that does not share its
default name keeps it under any map.

### Rename by Identity {#rename-by-identity}

A project that moves to Launchwright can keep a table of its own with the default name of a
framework table, such as `api_keys` beside the `keys` table of the `api` module. With the default
`db.renameBy: 'name'`, the map renames each identifier with that name, so each query on the
product table reaches the framework table. Set `renameBy: 'identity'`, and the map renames only
the tables that `table()` and `extend()` made:

```ts
export default defineConfig({
  name: 'podcasts',
  modules: { db: { url: process.env['DATABASE_URL'], renameBy: 'identity' }, api: {} },
  tables: { api: { keys: 'api_platform_keys' } },
});
```

A query on the `keys` table of the module now names `api_platform_keys`. A query on the table of
`pgTable('api_keys', ...)` names `api_keys`. Hand-written SQL names a framework table by its
table object, as in `` sql`select * from ${apiKeys}` ``, or by `db.tableName('api', 'keys')`.
`sql.identifier(tableName('api', 'keys'))` gives `api_keys` under this rule.

The rule also lets a product table of `table()` share a default name with a framework table.
`table('app', 'api_keys')` and the `keys` table of the `api` module both have the default name
`api_keys`. Under `renameBy: 'identity'`, the pair passes when the map above gives the module table
another name, so each query reaches its own table. Without that entry, both tables keep the name
`api_keys`, and `lw db diff` and the boot of `dbProvider` fail with `db.table.ambiguous`.
Give `testDb` the same values, `testDb({ tables, tableMap, renameBy: 'identity' })`, so the test
database names both tables as the app does.

### One Map per App {#one-map-per-app}

`dbProvider` opens `DB` with the map of `db.tables` and binds the map as `TABLE_MAP`. A table that
`table()` or `extend()` made keeps its default name. Each query of a `Db` names every table under
the map of that `Db`, so two apps with two maps work in one process. No map lives in the process.

Code that needs a name outside a query reads `db.tableName(module, key)` or `app.get(TABLE_MAP)`.
`setTableMap` and `getTableMap` are deprecated. The first only checks the map, and the second
gives `{}`.

## Extending a Framework Table {#extending-a-framework-table}

`extend(base, columns)` gives the same physical table with more columns. The `podcasts` project
adds a `favoriteShow` column to the users table of the `auth` module. The project keeps such files
in `packages/db/src/extend/`:

```ts
// packages/db/src/extend/auth.mts
import { users } from '@launchwrighthq/auth/schema';
import { col, extend } from '@launchwrighthq/db';

export const appUsers = extend(users, {
  favoriteShow: col.text().nullable(),
  listenCount: col.integer().default(0),
});
```

Framework code keeps the base type of `users`. Your code reads `appUsers`, which has the base
columns and the extension columns with full types. `lw db schema` merges the base table and the
extension by module and key, so the next `lw db diff` adds the columns. The extension keeps the
`tenant` option of its base table.

`extend()` refuses two cases, so framework code that inserts rows keeps working:

| Error code | When |
|---|---|
| `db.extend.exists` | The table already has a column with that name. |
| `db.extend.not-null` | A NOT NULL column has no SQL default. A runtime default (`$defaultFn`) does not count. |

### A One-to-One Table {#a-one-to-one-table}

For a large extension, add a table of your own that has one row for each user. Key it by the user
id:

```ts
import { users } from '@launchwrighthq/auth/schema';

export const userProfiles = table('app', 'user_profiles', {
  id: col.id(),
  userId: col.ref(() => users.id, { onDelete: 'cascade' }),
  bio: col.text().nullable(),
}, { tenant: true });
```

## Tenancy {#tenancy}

The database client keeps the rows of each tenant apart. You mark a table with `tenant: true`, and
the client adds the tenant to each query on it. A query with no tenant is an error, so a forgotten
filter never reads the rows of another tenant. [Tenancy](../security/tenancy.md) explains how the
tenant of a request is found.

All tenants share the tables. Postgres row policies take no part: `lw db schema` fails with
`db.schema.unsupported` on a table that declares a policy or row level security.

The framework tables, such as `auth_users`, do not have the option. They carry `tenant_id`, and
each module filters its own queries. The client adds no filter there. Read them through the services
of the module, or with [`scopedQuery`](models-repositories.md#the-scoped-query).

### Tenant Tables {#tenant-tables}

The `tenant` option says whether the rows of a table belong to tenants:

```ts
import { col, table } from '@launchwrighthq/db';

export const shows = table('app', 'shows', {
  id: col.id(),
  slug: col.text().unique(),
  title: col.text(),
}, { tenant: true });

export const languages = table('app', 'languages', { code: col.text().primaryKey() }, { tenant: false });
```

`tenant: false` marks a table that all tenants share. In a project with the `tenancy` module,
`lw check` reports `db.tenant.undeclared` for a project table with neither value.
`lw make:table <area> --tenant` and `--shared` write the option.

`tenant: true` does this:

| Part | Result |
|---|---|
| Column | `tenant_id uuid not null`, with the key `tenantId` and an index, after your own columns. An insert takes the tenant of the request or job, so the insert type does not require it. A `tenantId` column of your own throws `db.tenant.declared`. |
| Unique keys | Each unique key starts with the tenant. See [Unique Keys](#unique-keys). |
| Primary key | A UUID, a sequence or a key with an SQL default stays. Any other key without the tenant throws `db.tenant.primary`. |
| With `softDelete: true` | Each unique key also gets `WHERE deleted_at IS NULL`. |

A child table, such as the chapters of an episode, declares `tenant: true` too. It then has its own
column, and no read needs a join to find the tenant.

A natural key must hold the tenant. Write it in `extra`:

```ts
import { col, primaryKey, table } from '@launchwrighthq/db';

export const categories = table(
  'app',
  'categories',
  { code: col.text(), label: col.text() },
  { tenant: true, extra: (t) => [primaryKey({ columns: [t.tenantId, t.code] })] },
);
```

To turn a filled table into a tenant table, use `lw tenant adopt`. See
[Converting a Single-Tenant Project](../security/tenancy.md#converting-a-project).

### Unique Keys {#unique-keys}

In a tenant table, a unique column, a unique index and a unique constraint get `tenant_id` as the
first column. So two tenants can both have the show `daily-build`. A key keeps the name that you
gave it. A generated name holds the tenant, such as `shows_tenant_id_slug_unique`.

`acrossTenants(key)` marks a unique index or a unique constraint that stays unique over all tenants:

```ts
import { acrossTenants, col, table, uniqueIndex } from '@launchwrighthq/db';

export const shows = table(
  'app',
  'shows',
  { id: col.id(), slug: col.text().unique(), publicCode: col.text() },
  { tenant: true, extra: (t) => [acrossTenants(uniqueIndex().on(t.publicCode))] },
);
```

### Queries on a Tenant Table {#queries-on-a-tenant-table}

Write the query without the tenant. The client adds it to the SQL:

```ts
import { eq } from 'drizzle-orm';

await db.insert(episodes).values({ title: 'Pilot' }); // tenant_id is the tenant of the request
await db.select().from(episodes).where(eq(episodes.title, 'Pilot'));
// where "tenant_id" = $1 and ("title" = $2)
```

| Query | Result |
|---|---|
| Select, update, delete, alias, subquery, CTE, set operation, relational query, `$count` | Each tenant table gets the tenant condition. Your own condition goes into parentheses. |
| Right join and full join | Each tenant table becomes a filtered subquery with the same name. |
| Insert, `insert ... select` | The rows get the tenant. A row or a `set` with another tenant throws `db.tenant.mismatch`. |
| `onConflictDoUpdate`, `onConflictDoNothing` | The target gets `tenant_id`, except a primary key and a key in `acrossTenants()`. The update changes only a row of the tenant. |
| `prepare(name)` | Throws `db.tenant.prepared`. A named statement would keep the tenant of its first use. |
| No tenant | Throws `db.tenant.missing` and names the table. |

A query takes the tenant when it runs, not when the code builds it. A query on any other table
keeps the SQL of Drizzle.

### The Ambient Tenant {#the-ambient-tenant}

The tenant of a query is the ambient tenant. It follows the work through each `await`, so product
code never passes it on. These places set it:

| Place | Tenant |
|---|---|
| A request | The [tenant middleware](../security/tenancy.md#the-tenant-middleware) sets it from the host. On a host with no tenant, a session or an API key sets its own. |
| A job | The tenant of the job row. See [The Tenant of a Job](../digging-deeper/queues.md#the-tenant-of-a-job). |
| An outbox listener | The tenant of the event row. |
| A command | `lw --tenant <slug> <command>`. See [Running as a Tenant](../getting-started/lw-cli.md#running-as-a-tenant). |

`currentTenant()` gives the ambient tenant or `undefined`. `requireTenant()` gives it or throws
`db.tenant.missing`. `asTenant(id, fn)` runs a part of the work as one tenant, also inside the work
of another one:

```ts
import { asTenant } from '@launchwrighthq/db';

const drafts = await asTenant(tenantId, () => db.select().from(episodes));
```

A request or a job sets its tenant once. A second, different tenant throws `db.tenant.rebound`.
A server that does not use `buildHonoApp` opens the frame itself, then binds the tenant:

```ts
import { bindRequestTenant, runInAppFrame } from '@launchwrighthq/db';

await runInAppFrame(app, async () => {
  const scope = app.createScope();
  bindRequestTenant(scope, tenantId); // the ambient tenant, and TENANT_SCOPE of the scope
  await handle(scope);
});
```

An `afterCommit` callback runs in the tenant that registered it. A `listen()` callback runs in no
tenant, so it calls `asTenant` itself.

### Work Over Several Tenants {#work-over-several-tenants}

Work that crosses tenants names itself, so one search finds every place:

| Helper | Reads | Writes |
|---|---|---|
| `asTenant(id, fn)` | That tenant. | That tenant. |
| `forEachTenant(fn)` of `@launchwrighthq/tenancy` | One active tenant after the other. | The tenant of the turn. |
| `inTenants(ids, fn)` | The rows of the given tenants. | Throws `db.tenant.many`. |
| `acrossTenants(reason, fn)` | The rows of every tenant. | Allowed. An insert must name its `tenantId`. |

```ts
import { acrossTenants, inTenants } from '@launchwrighthq/db';
import { lt } from 'drizzle-orm';

const both = await inTenants([acmeId, northId], () => db.select().from(episodes));

await acrossTenants('delete the old episodes of every tenant', () =>
  db.delete(episodes).where(lt(episodes.createdAt, cutoff)),
);
```

The reason is a short text for the reader. An empty one throws `db.tenant.reason`.

### Raw SQL and Views {#raw-sql-and-views}

The client cannot filter SQL that you write by hand. `execute()` or an SQL fragment that names a
tenant table throws `db.tenant.raw`. The rule reads a table object, and an `sql.identifier()` in
table position. `rawInTenant(reason, fn)` allows the statement and gives the tenant to `fn`. The SQL
must then hold its own condition:

```ts
import { rawInTenant, sql } from '@launchwrighthq/db';

const result = await rawInTenant('number the episodes', (tenant) =>
  db.execute(sql`select title, row_number() over (order by published_at) as n
    from ${episodes} where tenant_id = ${tenant}`),
);
```

`acrossTenants` allows raw SQL too.

> [!WARNING]
> The client does not read plain SQL text. `db.execute(sql.raw('select title from episodes'))` reads
> the rows of every tenant. In a project with the `tenancy` module, `lw check` finds such text in
> TypeScript files and reports `db.tenant.raw` with the file and the line.

Postgres runs a view without the filter of the client, so a view over a tenant table counts as raw
SQL. The client does not know the tables behind an `existing()` view, and refuses it too.
`sharedView(view)` marks one that holds no tenant rows:

```ts
import { sharedView } from '@launchwrighthq/db';
import { pgView, text } from 'drizzle-orm/pg-core';

const chartLabels = sharedView(pgView('chart_labels', { label: text() }).existing());
```

### The Tenant Scope {#the-tenant-scope}

`TENANT_SCOPE` holds the tenant of a request or a job for code that reads the container. The
framework modules filter their own tables with it. `tenantScope(id)` makes a `TenantScope` for one
tenant id, and throws `db.tenant.invalid` when the id is not a UUID. The scope has two methods:

| Method | What it gives |
|---|---|
| `of(table)` | The filter `tenant_id = <id>`. It throws `db.tenant.column` for a table without `tenant_id`. |
| `stamp(row)` | The row with `tenantId` set. It throws `db.tenant.mismatch` when the row has another tenant. |

A request and a tenant job bind the scope. `bindRequestTenant(container, id)` sets the scope and the
ambient tenant in one call. `asTenant` changes only the ambient tenant. Without a binding,
`get(TENANT_SCOPE)` throws `db.tenant.missing`.

> [!WARNING]
> On a table that declares `col.tenantId()` by hand, only `scopedQuery` and `scope.of(table)`
> filter. A raw `db.select()` there reads the rows of every tenant.

### A Single-Tenant Project {#a-single-tenant-project}

A single-tenant project sets `defaultTenant: true`. Each scope, and each query on a tenant table
outside a bound tenant, then gets the tenant `DEFAULT_TENANT_ID`
(`00000000-0000-0000-0000-000000000000`):

```ts
db: { url: process.env['DATABASE_URL'], defaultTenant: true },
```

The `tenancy` module refuses this key in an app with a tenant table. The boot then fails with
`tenancy.db.defaultTenant`, because work that forgot its tenant would write to the default tenant.

## Testing {#testing}

`createTestDb(tables)` from `@launchwrighthq/db/testing` opens an in-memory PGlite database with the
tables that you pass. A test of a table checks the rules of this page. `extend()` refuses a NOT NULL
column without a default, a query reads only its own tenant, and a query with no tenant fails:

```ts
import { afterEach, describe, expect, it } from 'vitest';
import { asTenant, col, type Db, extend } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { episodes } from '@podcasts/db/schema/episodes';

const A = '0190f0f0-0000-7000-8000-00000000000a';
const B = '0190f0f0-0000-7000-8000-00000000000b';

let db: Db | undefined;
afterEach(async () => {
  await db?.close();
  db = undefined;
});

describe('the episodes table', () => {
  it('refuses a NOT NULL extension column without a default', () => {
    expect(() => extend(episodes, { rank: col.integer() })).toThrow(
      expect.objectContaining({ code: 'db.extend.not-null' }),
    );
  });

  it('reads only the rows of its own tenant', async () => {
    const test = (db = await createTestDb([episodes]));
    await asTenant(A, () => test.insert(episodes).values({ title: 'Pilot' }));
    await asTenant(B, () => test.insert(episodes).values({ title: 'Other' }));
    const rows = await asTenant(A, () => test.select().from(episodes));
    expect(rows.map((row) => row.title)).toEqual(['Pilot']);
  });

  it('refuses a query with no tenant', async () => {
    const test = (db = await createTestDb([episodes]));
    await expect(async () => test.select().from(episodes)).rejects.toMatchObject({ code: 'db.tenant.missing' });
  });
});
```

`tenantIsolation` of the `tenancy` module makes the same proof for every tenant table and every GET
route of a project. See [Proving Isolation](../security/tenancy.md#proving-isolation).

[Models and Repositories](models-repositories.md#testing) covers the other test databases.

## Reference {#reference}

- [Module db](../reference/modules/db.md): the config keys and the exports.
- [Getting Started](getting-started.md): the client and the config.
- [Migrations](migrations.md): `lw db schema` and `lw db diff`.
- [Models and Repositories](models-repositories.md): `scopedQuery` and the repository classes.
- [Tenancy](../security/tenancy.md): the tenant of a request.
- [Soft Delete and Erasure](soft-delete-erasure.md): `softDelete: true` and `.personal()`.
