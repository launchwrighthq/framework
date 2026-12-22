# db

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/db` gives the database layer of a Launchwright project: a Drizzle client for
Postgres or PGlite, framework tables with renames, table extensions, a tenant filter, one merged
schema, and a migration runner with a lock. The Python side (`launchwright-db`) reads the same
tables with SQLAlchemy. Spec sections 2.6, 2.10, 2.22 and 2.25 describe it.

## What it gives

| Part | Exports |
|---|---|
| Client | `createDb`, `openDb`, `Db`, `PoolSettings`, `SessionSettings`, `SslSettings`, `logPoolErrors`, token `DB`, token `TABLE_MAP` |
| SQL helpers | `anyChanged`, `setChanges`, `pgError`, `isSqlState`, `SQLSTATE`, `likeEscape`, `likeContains` |
| Paging | `pageWindow`, `paged`, `pageInput`, `PageQuery`, `PageLimits`, `Paged<T>` (`rows`, `total`), and the keyset cursor `encodeCursor(parts)` and `decodeCursor(text)` (throws `db.page.cursor`) |
| Chunked delete | `deleteInChunks(db, table, key, where, { chunk })` and `runInChunks(step, { chunk })`: at most `chunk` rows (default `DELETE_CHUNK`, 1,000) per statement |
| Tables | `table`, `extend`, `col`, `now`, `uuid4`, `unixSeconds`, `jsonDefault`, `RuntimeDefault`, `JsonLiteral`, `JsonNull`, `LwTable`, `AnyLwTable`, `metaOf`, `isLwTable`, `ExtraItem`, `TableOptions`, `TenantIdColumn`, and for the extra config `acrossTenants`, `UniqueKey`, `check`, `index`, `unique`, `uniqueIndex`, `foreignKey`, `primaryKey`, `sql` |
| Table map | `tableName`, `tableIdentifier`, `TableMap`, and the deprecated no-ops `setTableMap` and `getTableMap` |
| Lock registry | `LOCK_CLASSES`, `lockClass`, `checkLockClasses`, `readLockClasses` (`fixtures/lock-classes.json`) |
| Tenancy | `runInTenantFrame`, `runInAppFrame`, `bindTenant`, `bindRequestTenant`, `currentTenant`, `requireTenant`, `asTenant`, `inTenants`, `acrossTenants`, `rawInTenant`, `sharedView`, `TenantScope`, `tenantScope`, `scopedQuery`, `DEFAULT_TENANT_ID`, tokens `TENANT_SCOPE` and `DEFAULT_TENANT` |
| Soft delete | `table(module, key, columns, { softDelete: true, extra })`, `TableOptions`, `softDelete`, `restore`, `notDeleted`, `withDeleted`, `isSoftDelete`, `deletedAtOf`, `purgeSoftDeleted`, `softDeleteTables`, `DELETED_AT`, `DELETED_AT_NAME`, `registeredTables` |
| Erasure | `.personal()` on a `col` column, `personal(builder, opts)`, `PersonalWipe`, `erasableTables`, `eraseRows`, `exportRows`, `restoreRows`, the user data hook contract `UserDataHook`, `UserDataContext`, `UserDataHookRegistry`, token `USER_DATA` |
| Schema | `mergeSchema`, `collectSnapshot`, `buildSnapshot`, `writeSchema`, `renderSchemaTs`, `tablesFromSnapshot` |
| Migrations | `diffSnapshots`, `writeDiff`, `pendingDiff`, `migrate`, `MigrateOptions`, `MigrateResult`, `pendingMigrations`, `unknownMigrations`, `MIGRATION_LOCK` (lock class `db.migration`) |
| drizzle-kit history | `readKitHistory`, `lastKitSnapshot`, `adoptedLine`, `kitAdopt`, `KitHistory`, `KitMigration`, config schemas `adoptConfig`, `kitAdoptConfig`, `baselineAdoptConfig` |
| Baseline | `adoptBaseline`, `baselineFiles`, `ScratchDb`, `normalizeDump`, `dumpDiff`, `dumpFingerprint`, `pgDump`, `pgDumpCommand`, `scratchDatabase` |
| Python tables | `tablesPyFiles`, `tablesPyDrift`, `checkTablesPy`, `driftMessage`, `tablesPyPath`, `readSnapshotFile`, `renderTablesPy`, `PYTHON_TABLES`, `SNAPSHOT_FILE` (`services/tables-py.mts`) |
| SQLAlchemy import | `parseImported`, `readGroups`, `planImport`, `uvImporter`, `ImportedSchema`, `ImportedSchemaInput`, `canonicalType`, `normalizeSql` |
| Provider | `dbProvider`, config schemas `dbConfig`, `dbPythonConfig`, `dbTestingConfig` |
| Commands | `lw db schema`, `lw db diff <name>`, `lw db diff --check`, `lw db migrate`, `lw db pending`, `lw db create <name>`, `lw db reset`, `lw db seed [name...] [--tenant <uuid>]`, `lw db adopt --baseline [--check \| --force-record] [--scratch-url <url>]`, `lw db import --from-sqlalchemy`, `lw db tables [--check]` (`commands/db.command.mts`) |
| Testing | `@launchwrighthq/db/testing`: `createTestDb(tables, { tableMap?, renameBy? })`, `createTables(db, tables)` |

## Config keys

Section `db`:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `driver` | `pg` or `pglite` | `pg` | The Drizzle client. |
| `url` | string | none | The Postgres URL. Required for `pg`. A missing URL fails boot with key `db.url`. Without it, `lw db`, `lw dev`, `lw config`, `lw contract` and `lw secrets reseal` take `DATABASE_URL` of the env file of `--env` (`dev.envFiles`). |
| `dataDir` | string | none | The PGlite data folder. In memory when absent. |
| `tables` | map | `{}` | The table map: `{ <module>: { <key>: '<name>' } }`. |
| `renameBy` | `name` or `identity` | `name` | How `DB` applies `tables`. `name` renames each identifier that is the default name of a renamed table. `identity` renames only the tables that `table()` and `extend()` made, so a product table with the same name keeps it. Under `identity`, two tables of `table()` with one default name pass when `tables` gives them two names. |
| `migrations` | string | none | The migration folder. When set, boot fails while a migration is pending. |
| `defaultTenant` | boolean | `false` | True for a single-tenant project. Each scope, and each query on a tenant table outside a bound tenant, then gets `DEFAULT_TENANT_ID`. The value belongs to one app: two apps in one process each keep their own. |
| `schema` | string | `public` | The Postgres schema of the tables: the only `search_path` of each connection (TS and Python). `migrate()` creates it. Lower case letters, digits and `_`. |
| `echo`, `pool_size` | boolean, integer | `false`, `5` | Python only: the SQL echo and the pool size of the Python engines. |
| `pool.max` | integer | node-postgres (10) | The most connections of the `pg` pool. |
| `pool.min` | integer | node-postgres (0) | The connections that the pool keeps open. Not above `pool.max`. |
| `pool.idleTimeoutMs` | integer | node-postgres (10000) | An idle connection closes after this time. |
| `pool.connectTimeoutMs` | integer | `5000` | A new connection, or the wait for a free one, that takes longer fails with `db.pool.timeout`. Python sends it as the `connect_timeout` of each connection, in whole seconds. |
| `pool.keepAlive` | boolean | `false` | TCP keep-alive on each connection, so a dead peer is found. |
| `pool.keepAliveDelayMs` | integer | `0` | The idle time before the first keep-alive probe. |
| `session.statementTimeoutMs` | integer | `30000` | `statement_timeout` of each connection (TS and Python). A longer statement fails with SQLSTATE 57014. 0 turns it off. |
| `session.lockTimeoutMs` | integer | server | `lock_timeout` of each connection. A longer lock wait fails with SQLSTATE 55P03. |
| `session.idleInTransactionTimeoutMs` | integer | `60000` | `idle_in_transaction_session_timeout` (TS and Python): a transaction left open longer ends its session. 0 turns it off. |
| `session.applicationName` | string | none | `application_name`, which `pg_stat_activity` shows. |
| `ssl.verify` | boolean | `true` | With `ssl` set: check the server certificate. |
| `ssl.ca` | string | none | A PEM certificate authority for the check. |
| `adopt` | object | none | How the Launchwright migrations take over an existing database. `{ from: 'drizzle-kit', folder }`: the stream starts after an earlier drizzle-kit history, and `folder` is the drizzle-kit migration folder with `meta/_journal.json`, relative to the project folder. It must not be the migration folder. See [Adopt a drizzle-kit history](#adopt-a-drizzle-kit-history). `{ from: 'baseline', through }`: the first migrations of the folder make the schema of an existing database, and `through` is the last migration file of the baseline, for example `0001_baseline_raw.sql`. The baseline is every file up to it, in name order. See [Adopt a database from a baseline](#adopt-a-database-from-a-baseline). |
| `python.sessionClass` | string | `sqlalchemy.orm.Session` | The dotted path of the sync session class of Python, such as `app.db.GuardedSession`. `DbProvider` gives an `orm.sessionmaker` of this class. A path that does not import, or a class that is not an `orm.Session`, fails with `db.python.sessionClass`: at the start of a `SyncContainer` (`DbProvider.eager`), else at the first `get`. |
| `python.tables` | string | none | The `tables.py` that `lw db tables` writes, relative to the project folder. When set, `lw db schema`, `lw db diff` and `lw contract` write it too, and `lw check` reports `db.tables.stale` while it differs. |
| `python.checkMigrations` | boolean | `false` | True: `DbProvider` of Python fails at boot with `db.migrations.pending` while a file of `db.migrations` is pending, as the TS boot does. It needs `db.migrations`, else boot fails with `db.python.checkMigrations`. |
| `softDelete.graceDays` | integer | `30` | The days a soft-deleted row stays. The `auth.erasure_purge` job then deletes it, and `lw auth user restore` can no longer bring it back. |
| `deleteChunk` | integer | `1000` | The rows of one delete statement of `deleteInChunks` and `purgeSoftDeleted`. Each `Db` carries it as `db.deleteChunk`. Python reads it as `DbSettings.delete_chunk`, the `chunk` to pass to `purge_soft_deleted`. |
| `toolTimeoutMs` | integer | `600000` | The time limit of `pg_dump` of `lw db adopt` and of the importer of `lw db import`. A longer run is stopped and fails. |
| `renderTimeoutMs` | integer | `120000` | The time limit of one render of `tables.py` by `lw db tables`, `lw db schema` and `lw contract`. |
| `testing.batchTemplate` | boolean | `false` | True: the Python test template applies each migration file in its own transaction, as `migrate()` does. Set it when one transaction for all files fails with SQLSTATE 53200 (`max_locks_per_transaction`). The Python fixture `db_batch_template` reads the value from `contracts/apps.json` (see [Test databases](#test-databases)). |

The `session` timeouts go to the server as `-c` options of each connection, after the `options`
of the URL. Python sends the same keys from `DbSettings.session` (see [Python](#python)). With `ssl` set, `sslmode`, `sslrootcert`, `sslcert`, `sslkey` and `ssl` leave the URL,
because node-postgres lets the URL win. PGlite ignores `pool`, `session` and `ssl`.

The pool logs each `error` event as `db.pool.error` with the error message and SQLSTATE. An idle
connection that fails (a network fault, a failover) then costs one connection and never ends the
process. `dbProvider` gives the pool the app logger.

`watchDbVitals(db, sink, clock?)` notes the vitals of a Db of `openDb` on a `DbVitalsSink`
(`noteSql`, `noteCheckoutWait`, `registerPool`, with `VitalsRole`, `VitalsSqlFamily` and
`VitalsPoolGauge`) from that moment on. `openDb` option `vitals` (with `clock`) starts them when the
Db opens. The Db notes the time of each statement by family (`select`, `insert`, `update`,
`delete`, `other`), the wait of each pool checkout, and the `total`, `idle` and `waiting` gauges of
the `pg` pool, all under the role `primary`. A pool client counts from its first checkout after the
watch. PGlite notes the statement time only. A second watch of one Db throws `db.vitals.twice`, and
a transaction or a single client throws `db.vitals.source`. The `observe` vitals line calls it at
boot for `DB`.

The account fold contract lives here, because `auth` runs it and modules that cannot depend on
`auth` (`payments`, `telegram`, `notify`) register hooks: token `ACCOUNT_FOLD_HOOKS`
(`FoldHookRegistry`), `AccountFoldHook<Tx>` with `FoldContext`, `RefuseQuery`, `RankQuery`,
`AdoptVisitorContext`, `ForgetDeviceContext` and `MergeOrigin`. The `auth` provider binds the token,
and a module registers its hook in `boot()` when the app has it. `@launchwrighthq/db/testing` gives
`foldTwice`, `foldContext` and `recordingFoldHook`. The `auth` README describes each member.

A generated migration names no schema, so one migration folder serves any `schema`. Two runs with
two schemas share one database and do not collide, for example two test runs. A migration that a
project wrote by hand with `"public".` in it still runs only in `public`.

Boot runs `select 1`. A database that does not answer fails boot with `BootError('db.connect')`.

## Drivers

The module has no driver kind and no `Manager`. `pg` (node-postgres pool) and `pglite` (PGlite in
process) are the two Drizzle clients behind one `Db`. Tests use PGlite.

## The `Db` type

`Db` wraps Drizzle and does not extend its class. Drizzle's `transaction()` gives a
`PgTransaction`, and a method that gives a `Db` to its callback cannot override it. So `Db` has
the query API of a `NodePgDatabase` (`select`, `insert`, `update`, `delete`, `execute`, `with`,
`$count`), plus:

- `dialect`: `pg` or `pglite`.
- `orm`: the Drizzle database or transaction itself, for any other Drizzle API.
- `tables`: the table map of this Db. `tableName(module, key)`: a physical name under it, for SQL
  that you write by hand. `renameBy`: how the queries apply the map (`renameBy` of `openDb`).
- `transaction(fn)`: `fn` gets a `Db`. A nested call opens a savepoint.
- `close()`: closes the pool or PGlite. It throws `db.close.transaction` inside a transaction.
- `connection(fn)`: runs `fn` on one pooled connection that it holds until `fn` ends, for a session
  lock or a `SET`. With PGlite, a single client or inside a transaction, `fn` gets the same Db. A
  connection that failed while held does not go back to the pool.

With PGlite, `execute()` gives PGlite results. Both clients give `rows`.

## SQL helpers

| Helper | What it gives |
|---|---|
| `anyChanged(...columns)` | The `setWhere` of an upsert: `(col IS DISTINCT FROM excluded.col OR ...)`. An unchanged row is not written, so it leaves no dead tuple. |
| `setChanges(table, set)` | The `where` term of an UPDATE that writes only when a value of `set` changes. Undefined for a `set` with no column. |
| `pgError(err)` | `{ code, constraint? }` of the Postgres error behind `err`, through the `cause` chain of Drizzle and `LaunchwrightError`. Undefined when no link has a SQLSTATE. |
| `isSqlState(err, code, constraint?)` | True for that SQLSTATE, and that constraint when given. `SQLSTATE` names the common codes. |
| `likeEscape(text)`, `likeContains(text)` | A LIKE pattern that matches `text` as it is: `%`, `_` and `\` escaped. `likeContains` adds `%` at both ends. |

```ts
await db
  .insert(prices)
  .values(rows)
  .onConflictDoUpdate({ target: prices.sku, set: { amount: sql`excluded.amount` }, setWhere: anyChanged(prices.amount) });

if (isSqlState(err, SQLSTATE.foreignKeyViolation, 'orders_user_id_fk')) throw notFound();
```

## Tables and columns

- `table(module, key, columns, extra?)` makes a drizzle table. Its name comes from the table map:
  `<module>_<key>` by default, the key alone for module `app`. A `tenant_id` column gets an index.
- The type of the table name is a literal, the default name: the key for module `app`, else
  `<module>_<key>`, in snake_case. Drizzle keys the row of a join by that type, so
  `db.select().from(a).innerJoin(b, ...)` gives rows with one typed field per table
  (`rows[0].a.id`). `extend()` keeps the name type of its base table. The type does not follow a
  table map. A module or a key that is not a literal gives `string`.
- Column names in SQL are the snake_case form of the key: `tenantId` is `tenant_id`.
- Every `col` kind is NOT NULL. Call `.nullable()` to allow NULL, before `.default()`.
- `col.id()`: uuid primary key. Drizzle inserts a UUID v7. Other writers get `gen_random_uuid()`.
- `col.money()` is a bigint of minor units. Keep the currency in a separate `col.currency()`
  column (`char(3)`). One `col` call makes one column, so `money()` does not add the currency.
- `col.json<T>({ nullAs, type })` is `jsonb`, or `json` with `type: 'json'`. `nullAs` is what a
  Python `None` writes: `'json'` (the default) the JSON `null`, `'sql'` an SQL NULL. The snapshot
  carries `nullAs` when it is set, and `tables.py` gives a `'sql'` column `none_as_null=True`.
  A column of SQL type `json` with an SQL NULL for `None` is
  `col.json<T>({ type: 'json', nullAs: 'sql' }).nullable()`.
- `col.id()` inserts a UUID v7 from TS, and a column with `$defaultFn(now)` inserts the time now.
  The snapshot names both as `runtimeDefault` (`uuidv7`, `now`), so `tables.py` gives the column
  `default=uuidv7` or `default=utc_now`. Another `$defaultFn` is not in the snapshot.
- `$defaultFn(uuid4)` inserts a random UUID version 4 as text. The snapshot names it as
  `runtimeDefault` `uuid4`, and `tables.py` gives the column `default=uuid4`.
- `$defaultFn(unixSeconds)` inserts the time now in seconds since the Unix epoch, with a fraction,
  for example on `col.sql<number>('double precision')`. The snapshot names it as `runtimeDefault`
  `unixSeconds`, and `tables.py` gives the column `default=unix_seconds`.
- `$defaultFn(jsonDefault(value))` inserts a copy of the JSON literal `value`, for example `[]`
  or `{ retries: 3 }`. Each row gets its own object. The snapshot carries it as `runtimeDefault`
  `{ "literal": value }`, and `tables.py` gives the column `default=json_default(value)`.
  `jsonDefault` refuses a value that JSON does not hold with `db.default.invalid`.
  A Python `insert().from_select()` computes such a default once for the whole statement, so
  pass `include_defaults=False` there and let the server default fill the column.
- `col.bytes()` is `bytea`. Drizzle 0.45 has no `bytea` builder, so it is a custom type.
- `col.sql<T>(type, name?)` is a column of any SQL type, for example `double precision`,
  `varchar(40)`, `integer[]` or an enum name. `T` is the TS type of a value. `name` is the SQL name
  when it is not the snake_case form of the key. `lw db import` writes these columns.
- `col.enum<T>(type, values, name?)` is a column of Postgres enum type `type` (`mood`, or `mood[]`
  for an array) with `values` in order. The snapshot lists the type in `enums`, so the Python
  `tables.py` maps the column. One enum name with two value lists fails with `db.schema.enum`.
  `lw db diff` does not create the type: write `CREATE TYPE` in a migration by hand (`lw db create`).
- `extra` takes ``check(name, sql`...`)`` for a check constraint, as well as indexes, unique
  constraints, foreign keys and a composite primary key. `@launchwrighthq/db` exports `check`,
  `index`, `unique`, `uniqueIndex`, `foreignKey`, `primaryKey` and `sql`, so a table file needs no
  other import.
- `extend(base, columns)` gives the same physical table with more columns. It throws
  `db.extend.exists` for a column name that the table has, and `db.extend.not-null` for a NOT NULL
  column without a SQL default. A runtime default (`$defaultFn`) does not count.
- A `table()` or `extend()` object keeps its default name. A Db renames it through its own map.

## Tenant tables

`table(module, key, columns, { tenant: true })` makes a tenant table. `{ tenant: false }` marks a
table that all tenants share. `metaOf(table).tenant` gives the value, or undefined for a table that
declares neither. `extend()` keeps the option of its base table.

```ts
export const orders = table(
  'app',
  'orders',
  { id: col.id(), number: col.text().unique(), publicCode: col.text() },
  { tenant: true, extra: (t) => [acrossTenants(uniqueIndex().on(t.publicCode))] },
);
```

| Part | Result of `tenant: true` |
|---|---|
| Column | `tenant_id uuid not null`, key `tenantId`, after the columns of the author, with an index. An insert takes the ambient tenant, so the insert type does not require the key. A `tenantId` column of the author throws `db.tenant.declared`. |
| Unique keys | A unique column, a unique index and a unique constraint get `tenant_id` as the first column. An expression index does too. A key keeps the name that the author gave. A generated name holds the tenant: `orders_tenant_id_number_unique`. |
| Global key | A unique index or a unique constraint in `acrossTenants()` stays unique over all tenants. |
| Primary key | A UUID, a sequence or a key with an SQL default stays. Any other key without the tenant throws `db.tenant.primary`. Use `primaryKey({ columns: [t.tenantId, t.code] })` for a natural key. |
| With `softDelete: true` | Each unique key also gets `WHERE deleted_at IS NULL`. |

`table()` checks a one-column primary key at once. It checks a composite key when code reads the
extra config, for example in `lw db schema`, because the config can name a table of a later line.
The merged snapshot carries no expression index, so write its migration by hand and put
`tenant_id` first.

### Queries on a tenant table

A Db adds the ambient tenant to each query on a tenant table. A query on another table keeps the
SQL of Drizzle.

```ts
await asTenant(tenantId, async () => {
  await db.insert(orders).values({ number: 'A-18', publicCode: 'x' }); // tenant_id is the ambient tenant
  await db.select().from(orders).where(eq(orders.number, 'A-18')); // where tenant_id = $1 and (number = $2)
});
```

| Query | Result |
|---|---|
| Select, update, delete, alias, subquery, CTE, set operation, relational query, `$count` | Each tenant table gets `tenant_id = $n`. The condition of the caller goes into parentheses. |
| Right join and full join | Each tenant table of the query becomes a filtered subquery with the same name. |
| Insert, `insert ... select` | The rows get the ambient tenant. A row or a `set` with another tenant throws `db.tenant.mismatch`. |
| `onConflictDoUpdate`, `onConflictDoNothing` | The target gets `tenant_id`, except a primary key and a key in `acrossTenants()`. The update changes only a row of the tenant. |
| SQL that names a tenant table outside the builders, as a table object or as `sql.identifier()` after `from`, `join`, `update`, `into` and the like | Throws `db.tenant.raw`, except in `rawInTenant` and `acrossTenants`. This also covers `sql.param(sql)`, SQL from a column encoder, `$defaultFn` or `$onUpdate`, and SQL that is appended to a built query. |
| A view whose query names a tenant table | Throws `db.tenant.raw`, also when the query comes from the Db: Postgres runs the view without the filter. |
| `existing()` view, or a view on a source that no `table()` declares | Throws `db.tenant.raw`, unless `sharedView(view)` says that it holds no tenant rows. |
| A second declaration of a tenant table, with `tenant: false` or as a plain `pgTable` | Throws `db.tenant.raw`. |
| A Drizzle SQL part of a kind that the Db does not know | Throws `db.tenant.raw`. |
| `prepare(name)` | Throws `db.tenant.prepared`. So does a prepared query that runs in another tenant. |
| No ambient tenant | Throws `db.tenant.missing` with the table name. |

A query takes the tenant when it runs, not when the code builds it. The Db does not refuse a tenant
table that `execute()` or an SQL fragment names in plain SQL text, and it does not refuse an
identifier that no `table()` declares, such as the name of a view. A process with no tenant table
runs none of these checks.

```ts
const labels = sharedView(pgView('courier_labels', { label: text() }).existing());
```

| Function | Ambient tenant |
|---|---|
| `runInTenantFrame(fn)`, `bindTenant(id)` | Open an empty frame for a request or a job, and set its tenant once. A second tenant throws `db.tenant.rebound`. |
| `runInAppFrame(container, fn)` | The same empty frame, with the default tenant of the app of `container`. |
| `bindRequestTenant(container, id)` | `bindTenant(id)`, and `TENANT_SCOPE` of `container` in the same call. |
| `currentTenant()`, `requireTenant()` | Give the one tenant. Without one, they give undefined and throw `db.tenant.missing`. |
| `asTenant(id, fn)` | That tenant, also inside the frame of another one. |
| `inTenants(ids, fn)` | Reads over the given tenants. A write to a tenant table throws `db.tenant.many`. |
| `acrossTenants(reason, fn)` | No filter, for reads, writes and raw SQL. An insert must name its tenant. |
| `rawInTenant(reason, fn)` | The same tenant, with raw SQL allowed. `fn` gets the tenant id. The SQL must hold its own condition. |

With config `defaultTenant: true`, `DEFAULT_TENANT_ID` is the ambient tenant where no frame has
one. Each query of `DB` uses the setting of its own app. `currentTenant()` uses the app of the
frame that `runInAppFrame` opened. In any other place it gives the default tenant only while all
booted apps of the process have the same setting. An `afterCommit` callback runs in the frame that registered it. A `listen()` callback runs
outside every frame, so it binds its own tenant.

## Soft delete and personal columns

`table(module, key, columns, { softDelete: true })` adds the nullable `deleted_at` column (key
`deletedAt`). Each unique index and unique constraint of the table becomes a unique index with
`WHERE deleted_at IS NULL`, so a deleted email can sign up again. `scopedQuery` hides the deleted
rows, and `withDeleted()` gives the queries with them. `softDelete(db, table, where?, at?)` and
`restore(db, table, where?)` set and clear `deleted_at`. `purgeSoftDeleted(db, table, before)`
hard-deletes the rows deleted before `before`, 1,000 rows per statement.

`.personal()` marks a column that holds personal data. Erasure sets a nullable column to NULL, a
NOT NULL or unique text column to `erased:` and a salted SHA-256 hex, and a NOT NULL JSON column
to the JSON `null`. `.personal({ hash: true })` asks for the hash. Any other NOT NULL type fails
with `db.personal.type`. `erasableTables()` reads the markers of every table that `table()` and
`extend()` made in the process (`registeredTables()`). `eraseRows`, `exportRows` and
`restoreRows` act on the rows that a filter selects. `auth` runs them for one user, with the hooks
of token `USER_DATA` (`UserDataHook`: `module`, `order`, `erase`, optional `export` and
`restore`; a second hook of one module throws `auth.userData.duplicate`). The guide page
`docs/site/database/soft-delete-erasure.md` has the detail.

## Table map per app

`openDb({ ..., tables })` and `createDb({ ..., tables })` give a Db with its own table map. Each
query of that Db names every table under its map. This includes the builder calls (`from`, a
join), the SQL render, `execute`, `$count` and transactions. So two apps with two maps work in one
process. A Db without `tables` uses the default names. No map lives in the process.

`dbProvider` opens `DB` with config `db.tables` and binds the map as `TABLE_MAP`. Code that puts a
table name into a value, such as `to_regclass($1)` or a lock key, reads `db.tableName(module, key)`.
`setTableMap` and `getTableMap` are deprecated: the first only checks the map, the second gives `{}`.

`renameBy` of `openDb` (config `db.renameBy`) says how a Db applies its map:

| Value | Renames | Keeps |
|---|---|---|
| `name` (default) | Each identifier that is the default name of a renamed table: a table, a column, an alias and the text of `sql.identifier()`. | Text outside an identifier. |
| `identity` | Only the tables that `table()` and `extend()` made, also under an alias and in a join. | Every other table and identifier, also when it is the default name of a renamed table. |

With `identity`, a product table of plain Drizzle (`pgTable('api_keys', ...)`) stays reachable
when the map renames the framework table with the default name `api_keys`. Hand-written SQL then
names a framework table by its table object (`` sql`select * from ${apiKeys}` ``) or by
`db.tableName(module, key)`. `sql.identifier(tableName(module, key))` gives the default name.
Each build method and the render of the dialect run under the map of the Db. A table of `table()`
reads its name from that map, so a table keeps its default name outside a query, for
`getTableName()` and the row keys of a join. Both values refuse a chained map with
`db.table.chain`.

A Db with `renameBy: 'name'` renames a table by its default name in the SQL text. Two identities with one default name,
such as `table('app', 'telegram_users')` and `table('telegram', 'users')`, fail with
`db.table.ambiguous`, with or without a map. `buildSnapshot` runs the check before its
`db.table.duplicate` check, so `lw db schema` and `lw db diff` fail with it. The `boot` of
`dbProvider` runs it over `registeredTables()`. The message names both identities and the shared
name, and says to rename the key of one table. A table with no shared default name keeps its name
under a map that renames another table.

A Db with `renameBy: 'identity'` renames each table of `table()` by its module and key. So a pair
with one default name, such as `table('audit', 'log')` and `table('app', 'audit_log')`, passes when
the map gives the two tables two names (`audit: { log: 'audit_events' }`). The pair fails with
`db.table.ambiguous` when both keep one name, and the message says to give one of them another
name in `db.tables`. `buildSnapshot`, `collectSnapshot`, `createTables` and the `boot` of
`dbProvider` take the mode from config `db.renameBy` or the Db. Two tables that end with one
physical name still fail with `db.table.duplicate` in `buildSnapshot`.

## Tenant scope

`scopedQuery(db, table, scope?)` is the repository helper. For a table with `tenant_id`:

- No scope throws `LaunchwrightError('db.tenant.missing')` at once. No query can read every tenant.
- `select`, `first`, `count`, `update` and `delete` add `tenant_id = <scope>` to each condition.
- `insert` sets `tenantId`. A row or a change for another tenant throws `db.tenant.mismatch`.

For a table without `tenant_id`, the scope is not used. `tenantScope(id).of(table)` gives the
filter alone, and `stamp(row)` sets the tenant. `TENANT_SCOPE` is a scoped binding: without an
instance in the scope, `get` throws `db.tenant.missing`, unless `defaultTenant` is true. Set it with
`bindRequestTenant(container, id)`, which sets the ambient tenant too.

On a table with `tenant: true`, the Db adds the filter and `scopedQuery` does not repeat it. The
scope must be the ambient tenant when there is one, else the query rejects with
`db.tenant.mismatch`. With no ambient tenant, the query runs in the tenant of the scope.

## Schema and migrations

1. `lw db schema` imports the schema sources, merges base tables and extensions by module and
   key, and writes `packages/db/.lw/schema.gen.mts` and `contracts/db/snapshot.json`.
   The default sources are the `.mts` files in `packages/db/src/schema/` and
   `packages/db/src/extend/`. The CLI adds module schemas (`@launchwrighthq/<m>/schema`) through
   `sources`. A source that exports a plain drizzle table fails with `db.schema.plain-table`.
2. `lw db diff <name>` compares the snapshot with the one in `packages/db/migrations/meta/snapshot.json`
   and writes `packages/db/migrations/<nnnn>_<name>.sql`. A table whose module and key stay the
   same but whose name changes gets `ALTER TABLE ... RENAME`, never a drop. Its constraints and
   indexes with generated names are renamed too.
3. `lw db migrate` applies the pending files in name order. The run holds the session advisory lock
   of lock class `db.migration` on one connection, with no lock or statement timeout on that wait. A second runner
   waits, then finds nothing to apply. Each file runs in its own transaction with `lock_timeout`
   5 s. A file that gives up a lock wait (SQLSTATE 55P03) or loses a deadlock (40P01) rolls back
   alone, logs `db.migration.lock_retry` and runs again after 15 s, 20 attempts at most. Any other
   failure throws `db.migration.failed` with the message of Postgres, and the files before it stay applied. `migrate(db, dir,
   { lockTimeoutMs, attempts, retryMs, clock, log })` changes these values. Applied files are in
   table `db_migrations` (key `migrations` of module `db`). A changed applied file fails with
   `db.migration.changed`.

   A file whose first line is `-- lw:no-transaction` runs outside a transaction, one statement at a
   time, with the same `lock_timeout` and the same retry. Use it for `CREATE INDEX CONCURRENTLY`,
   and put `--> statement-breakpoint` between two statements. Its row is written after the last
   statement. After a failure, a lock retry or a crash, the file starts again from its first
   statement, so each statement must be safe to run twice. Postgres leaves an invalid index after a
   failed concurrent build, and `IF NOT EXISTS` keeps it. The run then throws `db.migration.index`,
   so drop the index first:

   ```sql
   -- lw:no-transaction
   DROP INDEX CONCURRENTLY IF EXISTS "notes_body";
   --> statement-breakpoint
   CREATE INDEX CONCURRENTLY "notes_body" ON "notes" ("body");
   ```

   The command prints one line before and one line after each file, as the file runs:

   ```text
   applying 0012_tags.sql
   applied 0012_tags.sql in 0.4s
   applying 0013_slugs.sql
   applied 0013_slugs.sql in 2.9s
   ```

   The duration has one decimal, in seconds. A failed file gets its `applying` line and no
   `applied` line. With nothing to apply, the command prints `no pending migrations`. With
   `db.adopt`, the `adopted the drizzle-kit history: ...` line comes after the migration lines. The
   `migrate` step of the deploy module turns each `applying` and `applied` line into a milestone of
   the run. `migrate(db, dir, { onMigration })` gets the same events in code:
   `{ name, state: 'applying' }` before a file runs, and `{ name, state: 'applied', ms }` after it.
   The duration comes from `clock`. An adopted baseline gives no event. `lw db reset` prints no
   per-file lines: it ends with one line, `reset the <env> database; applied <names>`.
4. `lw db pending` lists the pending files and exits 1 when there is one. When the database holds
   a migration that the folder lacks, it prints `db.migrations.unknown` with the names and exits 3.
   `unknownMigrations(db, dir)` gives those names. `lw db diff --check`
   writes nothing. It compares the schema with the snapshot of the last diff, as `lw db diff`
   does, prints `db.diff.pending` and each statement that no migration holds, and exits 1. With no
   change, it exits 0. Run it in CI to find a schema change without a migration.
5. `lw db create <name>` writes an empty `<nnnn>_<name>.sql` for hand-written SQL, such as a data
   change. It does not change the diff snapshot. A part with only `--` comments runs nothing.
6. `lw db reset` drops the schema of `db` with every table and applies all migrations again. It
   works on the environment of `lw --env <name>` (default `local`). It runs with no question in
   `test`, and in `local` when the database is on this machine: PGlite, a loopback address or a Unix
   socket. In each other case it prints the environment, the host and the database name, and asks for
   the word `DELETE`. A pipe can give the word: `echo DELETE | lw --env staging db reset`. Another
   word, or no input, changes nothing and exits 2.
7. `lw db seed [name ...]` runs the seed files `packages/db/seeds/<name>.mts` in name order, or only
   the named ones. A seed exports `default async ({ db, out }) => {}`. Each seed runs in its own
   transaction, so a failed seed writes nothing. The seeds run in the tenant of `--tenant <uuid>`,
   else in the tenant that the caller bound (`lw --tenant`), else in the default tenant when
   `db.defaultTenant` is true, else in no tenant.
8. `lw db tables` reads `contracts/db/snapshot.json` and writes `tables.py` with the renderer of
   `launchwright.db` (through `uv run --no-sync`: the run never changes the venv, so sync it
   first). The target is `db.python.tables`. Without it, the target is `tables.py` in each folder of `contract.python`, else in each package of each Python app,
   the same targets as `lw contract`. No target fails with `db.tables.target`, and no snapshot
   with `db.tables.snapshot`. `lw db tables --check` writes nothing. It prints
   `db.tables.stale: <file> line <n>: expected "<text>", found "<text>"` for each stale file and
   exits 1. A project needs no module `api` for it.

`lw db schema`, `lw db tables` and `lw contract` get the files from one function,
`tablesPyFiles(snapshot, { cwd, config, python, folders, schemaFiles })`. `lw check` calls
`checkTablesPy({ cwd, config })` when the config sets `db.python.tables`. It loads
`@launchwrighthq/db` of the project and needs `uv`. When the package does not load, `lw check`
prints a `db.tables.stale` warning.

`diff` calls `drizzle-kit/api` in process, with no database. drizzle-kit asks a question when one
diff both drops and adds tables or columns. `diffSnapshots` runs two diffs (drops, then adds), so
it never asks. Split statements in a migration file with `--> statement-breakpoint`.

The snapshot carries partial indexes (``index(name).on(...).where(sql`...`)``) and the column
order of an index (`.desc()`, `.nullsFirst()`). An index name can call `tableName(module, key)`:
the snapshot reads the table config under its map, so the name follows the map. Name a partial
index, because its generated name is the same as a full index on the same columns.

The snapshot carries check constraints by name, with the condition in a normal form: bare column
names and each run of whitespace outside quotes as one space. Two conditions that differ only in
whitespace are equal, so `lw db diff` writes nothing for them. A changed condition gives
`DROP CONSTRAINT` and `ADD CONSTRAINT` with the same name. A check that names a dropped column is
dropped before the column. Two checks with one name on one table fail with `db.schema.check`.

The snapshot also keeps the name of a foreign key and of a composite primary key when the table
gives one (`foreignKey({ name, ... })`, `primaryKey({ name, ... })`).

The snapshot carries an identity column of type `smallint`, `integer` or `bigint`, such as
`integer().generatedAlwaysAsIdentity()`. The column entry gets `identity: { always }`. `lw db diff`
writes `ADD GENERATED ALWAYS AS IDENTITY` or `ADD GENERATED BY DEFAULT AS IDENTITY` for a column
that gains an identity, `DROP IDENTITY` for a column that loses it, and `SET GENERATED` for a
change between the two kinds. The snapshot does not carry a sequence name or a sequence option
(`startWith`, `increment`, `minValue`, `maxValue`, `cache`, `cycle`). An identity that sets one
fails with `db.schema.unsupported`, and the message names the column.

The snapshot does not carry row level security, generated columns, non-btree or concurrent
indexes, index expressions or operator classes. Such a table fails with `db.schema.unsupported`.
Write that SQL in a migration by hand.

### Split tables in a project with domain modules

A project has domain modules when a folder under `apps/<x>/` or `packages/<x>/` holds a
`domain.toml`. The search skips `node_modules`, `dist`, `.venv` and dot folders. Without a domain
module, the target is one file with every table.

With a domain module, the renderer also writes these files beside each target file:

| File | Holds |
|---|---|
| `tables/<file>.py` | The tables that `packages/db/src/schema/<file>.mts` exports. |
| `tables/_base.py` | The shared `metadata`, and each table of no schema file, such as a framework module table. |
| `tables/__init__.py` | A re-export of every table and `metadata`. |

The target file re-exports every table and `metadata` from `tables/`, so an existing import keeps
working. All files share one `metadata`, so a foreign key to a table of another file resolves. A
target named `tables.py` sits beside the `tables/` folder. Python then imports the package, and
`tables/__init__.py` gives the same names. A domain module imports `<package>.tables.<file>`.

A schema file name must be a Python module name: letters, digits and underscores, with a letter
first. Another name fails with `db.python.tables.file`, and so does a table that two schema files
export. One renderer run gives every file. `lw db tables --check` and `lw check` compare each file.

## Adopt a drizzle-kit history

A product that moves onto Launchwright can keep its drizzle-kit migrations and its databases.
Move the drizzle-kit folder out of the migration folder, for example to `packages/db/drizzle/`,
and name it in the config:

```ts
db: {
  adopt: { from: 'drizzle-kit', folder: 'packages/db/drizzle' },
},
```

The folder keeps its `meta/_journal.json`, its `meta/<nnnn>_snapshot.json` files and each
`<tag>.sql` file of the journal. Do not change a file of the history after you adopt it.

- `lw db diff <name>` starts from the snapshot of the last journal entry while the migration folder
  has no `meta/snapshot.json`. The first Launchwright migration then holds only the changes after
  the history. When the `table()` files match the history, the first diff writes no file.
  - The first diff carries check constraints, identity columns and partial index conditions. It
    compares both sides in one form: no `"<table>".` qualifier before a column, and each run of
    whitespace outside quotes as one space. So a condition that drizzle-kit and Launchwright print
    in two ways gives no statement.
  - The first diff compares a number or boolean default by value: the `1` or `true` of drizzle-kit
    equals the SQL text of the snapshot, and a quoted literal such as `'0'` equals `0`. A real
    change still gives `SET DEFAULT`. It also compares UNIQUE NULLS NOT DISTINCT.
  - The first diff writes a statement for a real difference. A check, an identity or a partial
    index of the history that no `table()` file has is dropped. Write each one in its `table()`
    file before the first diff.
  - The start leaves out six kinds that the Launchwright snapshot does not carry: enums,
    sequences, views, roles, schemas and row level security. The first diff never names them, so
    it does not drop them.
  - The snapshot must have drizzle-kit format version 7 (drizzle-kit 0.31). Another version fails
    with `db.adopt.snapshot`; run `drizzle-kit up` on the folder first.
- `lw db migrate` reads table `drizzle.__drizzle_migrations`, which the drizzle-orm migrator writes.
  It pairs each journal entry with the row whose `created_at` is the journal `when`, and compares
  the sha256 of the file text with the row `hash`.
  - Every entry has its row with the same hash: the run writes one baseline row,
    `drizzle-kit:<last tag>`, in the migration table and runs no statement of the history.
  - The table is missing or has no row: the run applies the whole history in journal order in one
    transaction, as the drizzle-orm migrator does, and writes the baseline row in that transaction.
    It strips `"public".` from the statements, as `lw db diff` does, so the history follows
    `db.schema`. It does not write `drizzle.__drizzle_migrations`.
  - Any other state fails and writes nothing. `db.adopt.missing` names the first entry with no
    row. `db.adopt.changed` names the first entry whose row holds another hash. `db.adopt.unknown`
    names a row (by `created_at`) that no journal entry names.
  - Then the run applies the Launchwright migrations as usual. The baseline and the migrations run
    under the migration lock (`db.migration`), so a second replica waits and then finds nothing to do.
- The baseline row holds a checksum of every hash of the history. A later run with another history
  in the folder fails with `db.adopt.changed` and names the baseline.
- `lw db pending` and the boot check list the baseline first while the database lacks it.
- `lw db reset` also drops `drizzle.__drizzle_migrations`, so the next migrate applies the history
  again.
- `testDb({ migrations, adopt })`, `committedDb({ migrations, adopt })` and `applySchema` take the
  value of `db.adopt`, with the folder relative to the test working folder. The test database then
  gets the history, the baseline row and the files, as on an empty database. The schema hash also
  holds the tag and text of each drizzle-kit migration. `adopt` without `migrations` fails with
  `db.testing.schema`.
- The migration gate of `lw dev` reads `db.adopt` (see the dev module README).
- The Python test fixtures (`launchwright.db.testing`) apply the migration files with their own
  code and do not read `db.adopt`. The hash of an adopted history matches no Python template.

## Adopt a database from a baseline

A product with another migration tool (for example Alembic) keeps its databases. The first
Launchwright migrations make the same schema from nothing: the baseline. Name its last file:

```ts
db: {
  adopt: { from: 'baseline', through: '0001_baseline_raw.sql' },
},
```

`lw db adopt --baseline` takes the database of `db.url` (driver `pg`):

1. It creates the scratch database `lw_adopt_<8 hex>` on the same server and connects to it. The
   role needs CREATEDB, and `pg_hba.conf` needs a rule that lets the role connect to the
   `lw_adopt_*` databases: database `all`, or `/^lw_adopt_` on Postgres 16 and later. With
   `--scratch-url <url>`, a connection to that URL creates it on that server instead, for a
   `db.url` role without CREATEDB or a server without that rule, such as a production server. The
   URL is an admin URL of another Postgres server, and the same two needs apply there. A refused
   create or connection fails with `db.adopt.scratch`, which gives the Postgres message and this
   fix. A database that was created is dropped first. It runs each baseline file there, one
   transaction per file.
2. It runs `pg_dump --schema-only --no-owner --no-privileges --no-comments --no-tablespaces` on
   the schema `db.schema` of both databases. The password goes to `pg_dump` in `PGPASSWORD`, never
   in an argument. The dump of the database leaves out the migration table and each
   `--exclude-table <name>`, for example `alembic_version`. `--pg-dump <program>` names another
   `pg_dump`: a path, or a command line split on spaces, such as
   `docker run --rm --network host -e PGPASSWORD postgres:17 pg_dump`. Its major version must be at
   least the server's. A SQLAlchemy URL such as `postgresql+psycopg://` reaches `pg_dump` and the
   scratch database as `postgresql://`, which libpq reads.
3. It normalizes both dumps: no comment, no `SET` line, no psql meta command such as `\restrict`.
   Each statement is one item and each column or constraint line of a `CREATE TABLE` is one item,
   so the order of the statements and of the columns does not count. The items are sorted. A
   column definition keeps its name, type, default, `NOT NULL`, collation and inline constraint,
   so a changed type is one `-` line and one `+` line.
   The column option `pg_attver` is dropped. pg_dump 17 prints
   `ALTER TABLE ... ALTER COLUMN ... SET (pg_attver=<counter>)` for each column, and the counter
   differs between two databases of one schema. The other options of the `SET (...)` list stay. A
   statement with only `pg_attver` is dropped.
4. Equal: it writes one row per baseline file in the migration table, under the migration lock
   (`db.migration`), and prints `fingerprint sha256:<hex>`, the sha256 of the normalized dump.
   Different: it exits 1, changes nothing, and prints the first 50 differing lines. `-` marks a
   line that only the baseline has, `+` a line that only the database has.
5. It drops the scratch database in both cases, through the same connection that created it.

`--force-record` records the baseline also on a database whose schema differs. It writes the same
rows with the same checksums as an equal database gets. It prints the differing lines to stderr,
then `recorded the baseline as applied: <files>`, and exits 0. Use it only after you read the diff
and accept each line. Without the flag, a different database still fails with
`db.adopt.different`. `--force-record` needs `--baseline`. With `--check`, the command fails with
exit 2, because `--check` writes nothing.

`--check` compares and prints the same output, and writes nothing. A database that holds the whole
baseline prints `the baseline is already recorded`. A migration table that holds only part of the
baseline fails with `db.adopt.partial`. A `through` that is not a file of the migration folder fails
with `db.adopt.through`.

`lw db migrate` runs the baseline as usual on an empty database, such as a test or a local one. On
a database that has tables but not the first baseline file, it fails with `db.adopt.baseline`
and runs nothing: run `lw db adopt --baseline` there first.

## Import a SQLAlchemy schema

```bash
lw db import --from-sqlalchemy app.models:metadata --app admin --out packages/db/src/schema --group groups.json
```

The command runs `uv run python -m launchwright.db.commands.import_command <module:metadata>` in
the folder of the app (`apps.<app>.path`, default `apps/<app>`). It reads the JSON of the importer and writes one
`table()` file per group to `--out`. The group map is `{ "<group>": ["<table>", ...] }`. A table
that the map does not name is a group of its own, in `<table>.mts`. A table in two groups fails with
`db.import.groups`.

- Each table is a table of module `app`, so its physical name stays the same.
- Each column is ``col.sql<T>('<type>')`` with the drizzle form of the type: `FLOAT` gives
  `double precision`, `CHARACTER VARYING(40)` gives `varchar(40)`, `TIMESTAMP WITHOUT TIME ZONE`
  gives `timestamp`. The server default stays SQL text. A column of a native enum type is
  ``col.enum<'a' | 'b'>('<enum>', ['a', 'b'])`` with the values of the importer.
- Checks, btree indexes (also partial ones), named foreign keys with their `ON DELETE` and
  `ON UPDATE` actions and a composite primary key (named `<table>_pkey`, the Postgres default) go to
  the extra config. A `UNIQUE` constraint is `unique(name)` and a unique index is
  `uniqueIndex(name)`, as in the source database. The return type is `ExtraItem[]`, so two tables
  that reference each other typecheck.
- The command prints one `unsupported <kind> <name>` line per object that the snapshot cannot
  carry: each object that the importer lists (an enum, a trigger, a function or a grant, for
  example), a non-btree or expression index, a foreign key to a table that is not imported, and a
  table in another schema. Write those
  in one raw SQL migration (`lw db create`).

Put the `CREATE TYPE` of each enum in a migration before the baseline. Then `lw db diff baseline`
writes the baseline migration, and a second `lw db diff` writes nothing. `lw db adopt --baseline`
with `through` set to the baseline file then records both on the database that SQLAlchemy made.
A table with a `tenant_id` column gets the tenant index of `table()`, which the old database may
not have: `lw db adopt --baseline` then shows it as a difference.

## Snapshot format (`contracts/db/snapshot.json`)

One JSON object. `lw db schema` writes it. Python reads it with `load_tables`.

| Field | Type | Meaning |
|---|---|---|
| `version` | `1` | The format version. |
| `dialect` | `"postgresql"` | Always Postgres. |
| `tables` | array | One entry per physical table, sorted by `identifier`. |
| `enums` | object | Optional. Each Postgres enum type that a `col.enum` column names, with its values in order: `{ "mood": ["calm", "loud"] }`. |

A table entry:

| Field | Type | Meaning |
|---|---|---|
| `module`, `key` | string | The identity of the table. The table map does not change it. |
| `identifier` | string | `<module>_<key>` in snake_case. The variable name in generated code. |
| `name` | string | The physical name from the table map. |
| `tenantScoped` | boolean | True when the table has `tenant_id`. |
| `columns` | array | In definition order: base columns, then extension columns. |
| `primaryKey` | string array | The columns of a composite primary key. Empty for a one-column key. |
| `primaryKeyName` | string, optional | The name of the composite primary key. Absent: `<table>_<columns>_pk`. |
| `indexes` | array | `{ name, columns, unique, desc?, nullsFirst?, where? }`. `name` null: `<table>_<columns>_index`. `desc`: the descending columns. `nullsFirst`: the columns with NULLS FIRST (the others have NULLS LAST). `where`: the condition of a partial index, SQL text with bare column names. A field that is absent has no columns or no condition. |
| `uniques` | array | `{ name, columns, nullsNotDistinct? }`. `name` null: `<table>_<columns>_unique`. `nullsNotDistinct` true: UNIQUE NULLS NOT DISTINCT (`.nullsNotDistinct()`). Absent: two NULLs are distinct. |
| `foreignKeys` | array | `{ name?, columns, table, foreignColumns, onDelete, onUpdate }`. `table` is a physical name. `name` is absent for a generated name. |
| `checks` | array, optional | `{ name, expression }`, sorted by name. `expression` is the condition with bare column names and collapsed whitespace. Absent: the table has no check. |

A column entry: `key` (TS property), `name` (SQL name), `type` (lower case SQL type, for example
`uuid`, `timestamp with time zone`, `char(3)`), `notNull`, `primaryKey` (one-column key), `unique`
(one-column constraint, named `<table>_<column>_unique`), and `default` (SQL text such as `now()`
or `'en'`, or null). A foreign key without `name` is named `<table>_<columns>_<foreign table>_<foreign columns>_fk`.
Three fields are optional: `runtimeDefault` (`uuidv7` for `col.id()`, `now` for `$defaultFn(now)`,
`uuid4` for `$defaultFn(uuid4)`, `unixSeconds` for `$defaultFn(unixSeconds)`,
`{ "literal": value }` for `$defaultFn(jsonDefault(value))`),
the default that the writer computes at insert time, `nullAs` (`sql` or `json`) of a JSON
column from `col.json({ nullAs })`, and `identity` (`{ "always": true }` for GENERATED ALWAYS AS
IDENTITY, `{ "always": false }` for GENERATED BY DEFAULT AS IDENTITY). An absent `nullAs` is
`json`. An absent `identity` is a column with no identity. The format version stays `1`, because
the field is optional. The `type` of a `col.json` column is `jsonb`, or `json` with `type: 'json'`.

`modules/db/fixtures/schema/snapshot.json` is an example. A TS test checks it against the fixture
tables, and the Python tests load it.

## Python

```py
import sqlalchemy as sa
from launchwright.db import create_engine, generate_tables_py, load_tables, session

tables = load_tables("contracts/db/snapshot.json")      # keyed by identifier
users = tables["auth_users"]                              # users.name is the physical name

engine = create_engine("postgresql://lw:lw@127.0.0.1:55432/lw_test")
async with session(engine) as s:                          # commits at the end of the block
    rows = (await s.execute(sa.select(users).where(users.c.tenant_id == tenant_id))).all()

generate_tables_py("contracts/db/snapshot.json", "src/app_ai/tables.py")
```

- `create_engine(url, schema="public", session=None, **options)` gives an async engine over
  psycopg 3.
- `session(engine)` is an async context with one transaction. `Session` is `AsyncSession`.
- `DbProvider` reads section `db` (`url` required, `echo`, `pool_size`, `schema`, `migrations`,
  `tables`, `session`, `python`, `testing`). It provides at APP scope the `AsyncEngine`, the sync
  `sa.Engine` of `create_sync_engine` and an `orm.sessionmaker[orm.Session]` on it, and an
  `AsyncSession` per REQUEST scope. The sessionmaker makes sessions of the class of
  `db.python.sessionClass` (`DbPythonSettings`).
- `DbProvider.eager` lists `DbSettings`, `AsyncEngine`, `sa.Engine` and the sessionmaker. A
  `SyncContainer` resolves them at start, so a bad `db` section or `db.python.sessionClass` fails
  there with its own error (such as `db.python.sessionClass`), not at the first `get`.
  BREAKING: such a process now stops at start. Fix the `db` section, or remove the bad key, before
  you deploy the release.
- `DbSettings.session` (`DbSessionSettings`) holds the TS keys `statementTimeoutMs`,
  `lockTimeoutMs`, `idleInTransactionTimeoutMs` and `applicationName`, with the TS defaults:
  30,000 ms and 60,000 ms for the two timeouts. `DbSettings.pool` (`DbPoolSettings`) holds
  `connectTimeoutMs`, default 5,000, which goes as the `connect_timeout` of each connection. Both engines join the three timeouts into one `connect_args` `options` string of `-c`
  settings, in this order: the `options` of the URL, the session settings, the `connect_args`
  `options` of the caller, then `search_path`. A later `-c` wins, and no `options` value is lost.
  `applicationName` goes as the connection parameter `application_name`, as in the TS client: it
  wins over the URL, and an `application_name` in the `connect_args` of the caller wins over it.
- `pending_migrations(url, folder, *, schema="public", table="db_migrations")` gives the files
  of `folder` that the database has not applied, in name order, with the checksum rule of the TS
  runner: the sha256 of the UTF-8 text of the file, with no newline change. A file whose text
  changed after it was applied raises `db.migration.changed`. It does not read `db.adopt`.
  `read_migrations(folder)` and `migration_checksum(data)` give the files and the checksum.
- With `db.python.checkMigrations` true, `DbProvider.boot` runs `pending_migrations` on
  `db.migrations` (relative to the process folder, as on the TS side) with `db.schema` and the
  migration table of `db.tables`, and fails with `db.migrations.pending` while a file is pending.
- `uuidv7()` and `utc_now()` are the runtime defaults that `tables.py` names for
  `runtimeDefault` `uuidv7` and `now`.
- `unix_seconds()` is the runtime default of `runtimeDefault` `unixSeconds`: the seconds since the
  Unix epoch as a float.
- `uuid4()` is the runtime default of `runtimeDefault` `uuid4`: a random UUID version 4 as text.
  `json_default(value)` gives the default function of a `{ "literal": value }` runtime default.
  Each call returns a deep copy of `value`, so no two rows share one list or dict.
- `create_sync_engine(settings)` gives a sync engine from a `DbSettings`, with its URL, `schema`,
  `session`, `echo` and `pool_size`. Extra keyword options go to `sqlalchemy.create_engine`. A
  `poolclass` option drops `pool_size`. The `options` string is the same as for `create_engine`.
- `sync_session(engine, *, session_class=orm.Session, factory=None)` is the sync form of
  `session`: one transaction, `expire_on_commit=False`. A `factory`, such as a sessionmaker or
  the `sync_db` fixture, wins over `session_class`. `SyncSession` is `sqlalchemy.orm.Session`.
- `sync_sessionmaker(engine, session_class)` gives an `orm.sessionmaker` of `session_class` with
  `expire_on_commit=False`. `import_session_class(path)` imports the class of a dotted path, and
  `None` gives `orm.Session`.
- uuid columns read as `str`, the same as in TS.
- The type map covers `uuid`, `text`, `varchar`, `varchar(n)`, `char(n)`, the integer types and
  their `serial` forms, `boolean`, `timestamp` with and without time zone and with a precision,
  `date`, `time`, `interval`, `json`, `jsonb`, `bytea`, `real`, `double precision` and
  `numeric(p, s)`. `<type>[]` is an array of a mapped type, with one dimension per `[]`. A name in
  the `enums` field of the snapshot is a Postgres enum (`create_type=False`: a migration creates it).
- A SQL type with no mapping fails `load_tables` and `generate_tables_py` with
  `LaunchwrightError('db.type.unknown')`. The message and the context name the table, the column
  and the type. No `tables.py` is written.
- `load_tables` and `generate_tables_py` keep the `name` of a foreign key and the `checks` of the
  snapshot. A column with `runtimeDefault` gets `default=uuidv7`, `default=utc_now`, `default=uuid4`,
  `default=unix_seconds` or `default=json_default(<value>)`, and the file imports them from `launchwright.db`. A JSON column with `nullAs` `sql` gets `none_as_null=True`.
  `nullAs` `sql` on a column that is not `json` or `jsonb` fails with `db.snapshot.invalid`. The generated `tables.py` starts with `# ruff: noqa: E501, RUF022`, because a
  generated line can be longer than the line limit.
- `after_commit(conn, deliver)` keeps `deliver` until `conn` commits, and drops it on a
  rollback. `conn` is a `Session`, an `AsyncSession` or an `AsyncConnection` on psycopg. It
  returns True when it keeps `deliver`, None when `conn` holds no open transaction, and False for
  any other type, such as a sync `Connection`. A session gets one pair of listeners for all its
  commits. An `AsyncConnection` delivers after its commit ends: the hook waits on the commit lock
  of the psycopg connection and never polls. `launchwright.db` adds it to the kernel `EventBus`
  at import, and the queue writers send the wake of a job through it.
- `libpq_url(url)` of `launchwright.kernel` turns a SQLAlchemy URL (`postgresql+psycopg://`) into
  the `postgresql://` URL that psycopg and libpq read. The `queue`, `secrets` and test database
  code of Python call it before each `psycopg.connect`.
- `with as_tenant(tenant_id):` sets the ambient tenant of the block, in sync and async code. The
  Python queue worker does it for each handler. `current_tenant()` gives that tenant or None, and
  `require_tenant()` raises `db.tenant.missing` without one. `as_tenant(None)` gives a block with
  no tenant. Parallel asyncio tasks each keep their own tenant. A new `threading.Thread` starts
  with none; `asyncio.to_thread` keeps it. Python does not read `defaultTenant`.
- Python adds no filter by itself: a query outside `scoped()` reads the rows of every tenant.
- `scoped(session, table, tenant_id=None)` is the Python form of `scopedQuery`. For a table with
  `tenant_id`, it takes the given tenant, else the ambient one. With neither, it raises
  `LaunchwrightError('db.tenant.missing')` at once, and an id that is not a UUID raises
  `db.tenant.invalid`. The query keeps that tenant. `select`, `first`, `count`, `update` and `delete`
  add `tenant_id = <tenant>` to each condition. `insert` sets `tenant_id`. A row or a change for
  another tenant raises `db.tenant.mismatch`. For a table without `tenant_id`, the tenant is not
  used.

```py
from launchwright.db import as_tenant, scoped

with as_tenant(tenant_id):  # not needed in a queue handler
    notes = scoped(s, tables["app_notes"])
    await notes.insert({"body": "hello"})
    rows = await notes.select(tables["app_notes"].c.body == "hello")
```

### The importer of `lw db import`

`python -m launchwright.db.commands.import_command <module>:<attribute>` prints the schema of a
SQLAlchemy `MetaData` as JSON on stdout. `lw db import --from-sqlalchemy` runs it in the Python environment of
the app. `<attribute>` is a `MetaData`, a dotted path such as `Base.metadata`, or an object with a
`metadata` attribute, such as a declarative base. A bad target exits with 2 and prints
`db.import.target: <message>` on stderr.

| Field | Meaning |
|---|---|
| `tables` | `{ name, schema, columns, checks, indexes, foreign_keys }`, sorted by schema and name. |
| `columns` | `{ name, type, nullable, default, primary_key }`. `type` is the lower case SQL type: `float` is `double precision`, an autoincrement integer key is `serial`, `bigserial` or `smallserial`. `default` is the SQL text of the server default, or null. |
| `checks` | `{ name, sql }`. An unnamed check gets the Postgres name: `<table>_<column>_check` for a column check, else `<table>_check`. A generated name keeps 63 bytes at most, as in Postgres: the longer of the table part and the column part loses one byte at a time. |
| `indexes` | `{ name, columns, unique, where, using, constraint }`. `constraint` true marks a `UNIQUE` constraint (unnamed: `<table>_<columns>_key`). `where` is the SQL text of a partial index. |
| `foreign_keys` | `{ name, columns, ref_table, ref_columns, on_delete, on_update }`. Unnamed: `<table>_<columns>_fkey`. Actions are lower case or null. |
| `enums` | `{ name, values }` of each native enum type. |
| `unsupported` | `{ kind, name, table }` of each object that a `table()` file cannot carry: `enum`, `index` (an expression, a sort order or another option), `sequence`, `identity`, `computed`, or another constraint kind such as `exclude`. The DDL listeners (`before_create`, `after_create`) of the `MetaData` (`table` null) and of each table give `trigger`, `function` and `grant` rows, named by the object, a `ddl` row for other SQL, and a `listener` row for a Python function. Put these in one raw SQL migration. |
| `shortened` | `{ kind, name, full, table }` of each generated name of a `check`, `unique` or `foreign_key` that passes 63 bytes. `full` is the name before the cut. `lw db import` prints one `shortened` line for each. |

## Example

```ts
import { eq } from 'drizzle-orm';
import { col, type Db, extend, scopedQuery, table, type TenantScope } from '@launchwrighthq/db';

export const users = table('auth', 'users', {
  id: col.id(),
  tenantId: col.tenantId(),
  email: col.text().nullable().unique(),
  displayName: col.text(),
  createdAt: col.createdAt(),
});

export const appUsers = extend(users, { credits: col.integer().default(0) });

export class UserRepository {
  constructor(
    protected db: Db,
    protected scope: TenantScope,
  ) {}

  find(id: string) {
    return scopedQuery(this.db, users, this.scope).first(eq(users.id, id));
  }

  create(displayName: string) {
    return scopedQuery(this.db, users, this.scope).insert({ displayName });
  }
}

// In a provider: app.scoped(USERS, (c) => new UserRepository(c.get(DB), c.get(TENANT_SCOPE)));
// Per request: scope.instance(TENANT_SCOPE, tenantScope(tenantId));
```

## Test databases

`@launchwrighthq/db/testing` and `launchwright.db.testing` give the databases of tests (testing spec
2.10). The schema comes from a migration folder (`migrations`) or from tables (`tables`, TS only).
`tableMap` and `renameBy` (the values of `db.tables` and `db.renameBy`) name the tables that the
schema makes, go into the schema hash, and name the tables of each query of the test Db.

| TS | Python | What it gives |
|---|---|---|
| `await testDb({ migrations })` | fixture `db` | A PGlite database per test file, loaded from the snapshot `.lw/cache/pglite/<schema hash>.tar`. Each test runs in a transaction that rolls back after it. `db.transaction()` opens a savepoint. A run with the same schema hash builds no snapshot. Python has no PGlite: `db` is an `AsyncSession` on the worker database in an outer transaction, with `join_transaction_mode="create_savepoint"`. |
| `await testDb({ migrations, driver: 'pg' })` | | The same rollback on the worker database of the test Postgres (integration tier). |
| `await committedDb({ migrations })` | fixture `committed_db` | The worker database with real commits, for code that opens its own connection. Before each test (not after), it truncates the tables with rows and resets the used sequences. Gives `db` and `url` (Python: `url` and `engine`). |
| | fixtures `sync_db`, `sync_committed_db`, `db_session_class` | The sync forms of `db` and `committed_db`, for sync product code. `sync_db` is a session factory (`SyncSessions`) in one outer transaction that rolls back after the test. Each call `sync_db()` gives a new session of the class of `db_session_class` on the test connection, with `join_transaction_mode="create_savepoint"` and `expire_on_commit=False`: a `commit()` or `begin()` of the code works on a savepoint. A test that needs one session calls `sync_db()` once. `sync_committed_db` gives `url` and a sync `engine` (`SyncCommittedDb`). |
| `templateDatabase(url, schemaHash, { build })` | `template_database(url, schema, build=...)` | The template `lwt_<owner>_<schema>_tpl`, built once under a Postgres advisory lock and marked `datistemplate`. Its comment names the checkout and the schema, for `lw test gc`. |
| `workerDatabase(url, template, n?)`, `workerDatabaseUrl()` | `worker_database(url, template, n)` | The clone `lwt_<owner>_<schema>_w<N>` of worker `N` (Vitest `VITEST_POOL_ID`, xdist `gw<N-1>`). No run drops it. While another session reads the template (SQLSTATE 55006), Python tries the clone again after 0.5, 1, 2 and 4 seconds, then fails with `db.testing.template_busy`. |
| | fixture `fresh_database`, `fresh_clone(url, template)`, `source_template(migrations, batch=False)` | A database of one test only, `lwt_<owner>_<schema>_f<8 hex>`, cloned from the template of `db_migrations`, with real commits. The fixture gives its URL and drops it after the test, so the test may change the schema. The drop has no `with (force)`, so the test closes its sessions first: a session still open fails the drop after 5 s. `source_template` gives the server URL and the template name of `migrations`, and builds the template when it is missing. |
| | fixture `definition_unchanged`, `schema_definition(url)`, `definition_unchanged(url, before)` | A check at teardown: the test fails with `db.testing.definition_changed` when it changed the definition of the worker database (a relation, column, constraint, function, trigger, enum or domain outside the system schemas). The message names each added (`+`) and removed (`-`) line. Request the fixture, or make it autouse in `conftest.py`. |

Call `testDb` and `committedDb` at the top of a test file: they register the hooks of the file.
In Python, override the session fixture `db_migrations` in `conftest.py` to name the migrations.
The session fixtures `db_session_class` and `db_batch_template` read `db.python.sessionClass` and
`db.testing.batchTemplate` from the `db` section of `contracts/apps.json` (`lw apps contract`
writes it). The project is the nearest folder with `launchwright.config.ts` from the pytest root.
Without the file or the key, they give `orm.Session` and false. A file that is not JSON or a value
that does not validate fails with `db.testing.contract`. A `conftest.py` can still override
either fixture. With `db_batch_template` true, `apply_migrations(url, folder, batch=True)` builds the
template with one transaction per file under the session form of the migration lock (`db.migration`). The
template name stays the same, so TS and Python still share it.
`<owner>` is 8 hex of the SHA-256 of the text `<user>@<checkout>`, or `<user>@<checkout>#<lane>`
for a lane from 1. `<user>` is the decoded user of
the server URL, empty when the URL has none. `<checkout>` is the checkout path (`LW_TEST_CHECKOUT`,
else the nearest folder with `.git`). Two workspaces of one host sync to one checkout path, and each
connects with its own Postgres role, so each role gets its own databases. `<lane>` is
`LW_TEST_LANE` (`laneNumber()`, Python `lane_number()`), unset means 0. `lw test` and the runner
presets give each run of a checkout its own lane, so two runs at once never share a database. Lane
0 keeps the names without a lane. `<schema>` is 8 hex of the SHA-256 of the name and text of each migration
file, the same in both languages, so TS and Python share one template.

Every worker database URL sets `lock_timeout=15s` and `idle_in_transaction_session_timeout=60s`, so
a leaked lock or session fails with a name. The real Postgres comes from `LW_TEST_DATABASE_URL`,
which `lw test` sets. Without it, a test fails with `testing.services`, and never skips.

PGlite cannot do every job. A test that needs one of these is an integration test on the test
Postgres:

- two connections at once;
- concurrent transactions (`SKIP LOCKED`, advisory locks);
- `LISTEN` and `NOTIFY` across connections;
- an extension that PGlite does not ship.

## Tests

- `ts/tests/unit/` runs on PGlite. `ts/tests/integration/` and `py/tests/integration/` run on
  the worker database of `lw test` (`LW_TEST_DATABASE_URL`); the pg concurrency and schema cases
  of `migrate` are there.
- `py/tests/integration/test_cross_language.py` runs `ts/tests/support/cross-writer.mts` with Node.
  TS writes rows to the worker database through Drizzle, and Python reads them through
  `load_tables`.
- `ts/tests/integration/commands/db.command.test.mts` runs `lw db import` with the real importer
  on `py/tests/support/import_fixture.py` (a check, a partial index, a float, a `UNIQUE`
  constraint, an enum and a foreign key with `ON UPDATE`). A second `lw db diff` writes nothing.
  Then `lw db adopt --baseline` records the baseline on the database that SQLAlchemy made. It runs
  the host `pg_dump` when its major version is at least the server's, else `pg_dump` of the
  `postgres:<major>` image through Docker. `[testing] binaries` lists `docker`, `pg_dump` and `uv`.

## Links

- Reference: [db](../../docs/site/reference/modules/db.md).
- Guide: [Python Access](../../docs/site/database/python-access.md).
