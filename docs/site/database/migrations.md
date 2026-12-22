---
title: Migrations
sources:
  - modules/db/README.md
  - modules/db/module.toml
  - modules/db/ts/src/config.mts
  - modules/db/ts/src/provider.mts
  - modules/db/ts/src/commands/db.command.mts
  - modules/db/ts/src/services/diff.mts
  - modules/db/ts/src/services/migrate.mts
  - modules/db/ts/src/services/lock-classes.mts
  - modules/db/ts/src/services/adopt.mts
  - modules/db/ts/src/testing/template.mts
  - modules/db/ts/src/services/seed.mts
  - modules/db/ts/src/services/backfill.mts
  - modules/db/ts/src/services/snapshot.mts
  - cli/src/commands/upgrade.mts
  - playground/packages/db/migrations/0000_init.sql
synced:
  commit: 45cf97413
  hash: sha256:bc58d2039f6135e90278ebcbaf0a6e1a2bb9143af7ebdcf8a82409f0df70a483
---

# Migrations

- [Introduction](#introduction)
- [The Migration Stream](#the-migration-stream)
- [Writing a Migration](#writing-a-migration)
  - [Merging the Schema](#merging-the-schema)
  - [Generating the SQL](#generating-the-sql)
  - [Renaming a Table](#renaming-a-table)
  - [Writing SQL by Hand](#writing-sql-by-hand)
  - [What the Snapshot Cannot Hold](#what-the-snapshot-cannot-hold)
- [Running Migrations](#running-migrations)
  - [Applying Migrations](#applying-migrations)
  - [Listing Pending Migrations](#listing-pending-migrations)
  - [The Lock and Failed Migrations](#the-lock-and-failed-migrations)
  - [A Migration Outside a Transaction](#outside-a-transaction)
  - [Failing the Boot](#failing-the-boot)
- [Resetting a Database](#resetting-a-database)
- [Adopting a drizzle-kit History](#adopting-a-drizzle-kit-history)
  - [The First Diff](#the-first-diff)
  - [The First Migrate](#the-first-migrate)
- [Adopting a Database From a Baseline](#adopting-from-a-baseline)
  - [Recording a Different Schema](#recording-a-different-schema)
- [Importing a SQLAlchemy Schema](#importing-a-sqlalchemy-schema)
- [Seeding Data](#seeding-data)
- [Module Upgrades and Backfills](#module-upgrades-and-backfills)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A migration is a SQL file that changes the database. A Launchwright project has one migration
stream for the tables of the framework modules, the extensions and the product tables. You never
write the SQL of a new table by hand. `lw db diff` compares the tables in your code with the state
of the last diff and writes the SQL for the change.

This page follows the `podcasts` project. It adds the `episodes` table of
[Tables and Tenancy](tables-tenancy.md) to the database, renames it, runs a hand-written data
change and seeds a local database.

## The Migration Stream {#the-migration-stream}

These paths belong to the stream:

| Path | Holds |
|---|---|
| `packages/db/src/schema/`, `packages/db/src/extend/` | The table sources of the project. |
| `packages/db/.lw/schema.gen.mts` | The merged tables as one TypeScript file. |
| `contracts/db/snapshot.json` | The merged tables as JSON. Python reads it. |
| `packages/db/migrations/<nnnn>_<name>.sql` | One migration file. |
| `packages/db/migrations/meta/snapshot.json` | The state after the last `lw db diff`. |
| `packages/db/seeds/<name>.mts` | One seed file. |

The `migrations` key of the `db` section changes the migration folder. Migration files run in name
order. The table `db_migrations` (key `migrations` of module `db`) holds the applied files with a
checksum of each one.

## Writing a Migration {#writing-a-migration}

### Merging the Schema {#merging-the-schema}

`lw db schema` imports the table sources, merges the base tables and the extensions by module and
key, and applies the table map. It writes the two merged files named in the table above, and needs no database. The CLI adds the
tables of each installed module (`@launchwrighthq/<module>/schema`) to the sources:

```bash
lw db schema
```

The command prints one line with the path of the TypeScript file and the number of tables. It
needs no database. With config key `db.python.tables`, `lw db schema` and `lw db diff` also write
that `tables.py` for the Python side. `lw db tables` writes it alone. See
[Python Access](python-access.md#the-tables-py-file).

### Generating the SQL {#generating-the-sql}

`lw db diff <name>` runs the merge, then compares the result with
`packages/db/migrations/meta/snapshot.json` and writes the next file. The name has lower case
letters, digits and `_`. Add the `episodes` table to `packages/db/src/schema/episodes.mts`, then run:

```bash
lw db diff init
```

In a new project, the first diff holds every table of the enabled modules, and the file is
`0000_init.sql`. The last line of the output has the form
`wrote packages/db/migrations/0000_init.sql (<n> statements)`. The count depends on the modules of
the project. The next block is the part of the file that creates `episodes` (a cut block). The
generated names follow the table, and `--> statement-breakpoint` separates the statements:

```sql
CREATE TABLE "episodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL
);

--> statement-breakpoint
CREATE INDEX "episodes_tenant_id_index" ON "episodes" USING btree ("tenant_id");
```

The option `tenant: true` of the table gives the `tenant_id` column and its index. On a filled table,
the new column needs a value for each row, so use `lw tenant adopt` there. See
[Converting a Single-Tenant Project](../security/tenancy.md#converting-a-project).

When nothing changed since the last diff, the command writes no file and prints
`no schema change, no migration written`. Review the file, then commit it with the table source.

`lw db diff --check` writes nothing. It compares the schema with the snapshot of the last diff, as
`lw db diff` does. With a change, it prints `db.diff.pending` and each statement that no migration
holds, and exits 1. With no change, it exits 0. Run it in CI to find a schema change without a
migration:

```bash
lw db diff --check
```

> [!NOTE]
> `diff` runs `drizzle-kit/api` in the process and needs no database. `drizzle-kit` asks a question
> when one diff both drops and adds tables or columns. `lw db diff` runs two diffs, drops first, so
> it never asks.

### Renaming a Table {#renaming-a-table}

A rename in the table map becomes a rename in SQL. The `podcasts` project renames `episodes`:

```ts
tables: { app: { episodes: 'podcast_episodes' } },
```

`lw db diff rename_episodes` then writes `ALTER TABLE "episodes" RENAME TO "podcast_episodes";`
and renames the constraints and indexes whose generated names follow the table. It never drops the
table. The module and the key identify a table, so the rename keeps the rows.

### Writing SQL by Hand {#writing-sql-by-hand}

`lw db create <name>` writes an empty file `<nnnn>_<name>.sql` for SQL that the diff cannot know,
such as a data change. It does not change the diff snapshot. A file that has only `--` comments runs
nothing:

```bash
lw db create backfill_durations
```

The `podcasts` project fills a new column of old rows. Put a `--> statement-breakpoint` line
between two statements, as the generated files do:

```sql
UPDATE "episodes" SET "duration_seconds" = 0 WHERE "duration_seconds" IS NULL;
```

### What the Snapshot Cannot Hold {#what-the-snapshot-cannot-hold}

The snapshot carries partial indexes, the column order of an index and check constraints by name. It
also carries an identity column, such as `integer().generatedAlwaysAsIdentity()`. `lw db diff`
writes `ADD GENERATED ... AS IDENTITY` for a column that gains an identity and `DROP IDENTITY` for
a column that loses it.

The snapshot does not carry row level security, generated columns, non-btree or concurrent
indexes, index expressions or operator classes. It does not carry the sequence name or a sequence
option of an identity, such as `startWith`. A table that uses one fails `lw db schema` with
`db.schema.unsupported`, and the message names the column of the identity. Write that SQL in a
migration with `lw db create`.

## Running Migrations {#running-migrations}

### Applying Migrations {#applying-migrations}

`lw db migrate` applies the pending files in name order. It opens the database from the `db`
section of the environment of the command (see
[Picking an Environment](../getting-started/lw-cli.md#picking-an-environment)):

```bash
lw db migrate
```

The command prints one line before and one line after each file, with the time the file took.
With one pending file, the output is:

```text
applying 0000_init.sql
applied 0000_init.sql in 0.1s
```

A file that fails gets its `applying` line and no `applied` line. With nothing to apply, the
output is `no pending migrations`. A file that you change after it ran
fails the next run with `db.migration.changed`. Restore the file and put the change in a new
migration.

### Listing Pending Migrations {#listing-pending-migrations}

`lw db pending` prints the pending files and exits with 1 when there is one. A deploy script uses
the exit code:

```bash
lw db pending
```

When the database holds a migration that the folder lacks, the command prints
`db.migrations.unknown` with the names and exits with 3. The database then runs a newer commit than
the checkout, so check out a commit that holds those files. The `migrate` step of `lw deploy run`
refuses to deploy on exit 3. `unknownMigrations(db, dir)` gives the same names in code.

### The Lock and Failed Migrations {#the-lock-and-failed-migrations}

A run holds the session advisory lock of the lock class `db.migration` (`MIGRATION_LOCK`) on one
connection. A second runner waits, then finds nothing to apply. The lock registry
`fixtures/lock-classes.json` of the `db` module gives each lock class its number, and
`lockClass(name)` reads it. TypeScript and Python read the same file. Each file runs in its own transaction with
`lock_timeout` of five seconds, except a file
[outside a transaction](#outside-a-transaction).

A file that gives up a lock wait (SQLSTATE 55P03) or loses a deadlock (40P01) rolls back alone. It
logs `db.migration.lock_retry` and runs again after 15 seconds, at most 20 attempts. Any other
failure throws `db.migration.failed` with the message of Postgres, and the files before it stay applied. In code, `migrate(db,
dir, options)` takes `lockTimeoutMs`, `attempts`, `retryMs`, `clock` and `log` to change these values.

### A Migration Outside a Transaction {#outside-a-transaction}

Postgres refuses `CREATE INDEX CONCURRENTLY` inside a transaction. Put `-- lw:no-transaction` on the
first line of the file. The run then executes one statement at a time, with the same `lock_timeout`
and the same retry:

```sql
-- lw:no-transaction
DROP INDEX CONCURRENTLY IF EXISTS "episodes_title_index";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "episodes_title_index" ON "episodes" ("title");
```

The run records the file after its last statement. After a failure, a lock retry or a crash, the file
starts again from its first statement, so each statement must be safe to run twice. A failed
concurrent build leaves an invalid index, and `IF NOT EXISTS` would keep it. So drop the index first,
as the example does. A run that finds an invalid index throws `db.migration.index`.

### Failing the Boot {#failing-the-boot}

With `migrations` set in the `db` section, the app refuses to boot while a migration is pending. The
error has the code `db.migrations.pending`. Its message lists the pending files and tells you to
run `lw db migrate`. The deploy runs `lw db migrate` before the new release starts, as
[Deployment](../getting-started/deployment.md) explains.

The Python `DbProvider` makes the same check at boot when `db.python.checkMigrations` is true. It
reads the same folder with the same checksum rule.
[Python Access](python-access.md#the-provider) shows the key.

## Resetting a Database {#resetting-a-database}

`lw db reset` drops the schema of `db` with every table and applies all migrations again. A project
with the one migration `0000_init.sql` prints:

```bash
lw db reset
```

```text
reset the local database; applied 0000_init.sql
```

The command runs with no question in `test`, and in `local` when the database is on this machine. In
`local` with a database on another machine, and in each other environment, it names the database and
asks for the word `DELETE`:

```bash
lw --env staging db reset
```

```text
lw db reset drops every table of this database:
  environment: staging
  host: db.podcasts.example
  database: podcasts
Type DELETE to go on:
```

A script can give the word through a pipe: `echo DELETE | lw --env staging db reset`. Another word, or
no input, changes nothing, and the command exits with 2.

## Adopting a drizzle-kit History {#adopting-a-drizzle-kit-history}

A product that moves onto Launchwright can keep its drizzle-kit migrations and its databases. The
`podcasts` project had three drizzle-kit migrations before the move. Move the drizzle-kit folder
out of the migration folder, then name it in the `db` section:

```ts
db: {
  adopt: { from: 'drizzle-kit', folder: 'packages/db/drizzle' },
},
```

The folder keeps `meta/_journal.json`, the `meta/<nnnn>_snapshot.json` files and each `<tag>.sql`
file of the journal. Do not change a file of the history after you adopt it. A folder that is the
migration folder fails with `db.adopt.folder`.

### The First Diff {#the-first-diff}

While the migration folder has no `meta/snapshot.json`, `lw db diff` starts from the snapshot of
the last journal entry. Write the tables of the project with `table()`, then run:

```bash
lw db diff add_episode_rating
```

The first file holds only the changes after the drizzle-kit history, not a `CREATE TABLE` of every
table. When your tables match the history, the first diff writes no file, and `lw db diff --check`
exits 0.

The first diff carries check constraints, identity columns and partial index conditions. It
compares both sides in one form, so a condition that drizzle-kit prints as
`"episodes"."rating" > 0` equals the `"rating" > 0` of the Launchwright snapshot. A number or
boolean default compares by value, so `'0'` equals `0`, and UNIQUE NULLS NOT DISTINCT stays.

> [!WARNING]
> Write each check, each identity column and each partial index of the history in its `table()`
> file before the first diff. The first diff drops one that no `table()` file has.

The start leaves out six kinds that the Launchwright snapshot does not carry: enums, sequences,
views, roles, schemas and row level security. The first diff never names them, so it does not drop
them. The snapshot must have drizzle-kit format version 7. Another version fails with
`db.adopt.snapshot`; run `drizzle-kit up` first.

### The First Migrate {#the-first-migrate}

`lw db migrate` reads the table `drizzle.__drizzle_migrations` and compares each journal entry with
its row, by `created_at` and by the sha256 of the file. On a database that holds the whole history,
the run writes one baseline row and runs no statement of the history:

```text
applying 0000_add_episode_rating.sql
applied 0000_add_episode_rating.sql in 0.1s
adopted the drizzle-kit history: baseline drizzle-kit:0002_episode_notes, ran 0 drizzle-kit migrations
```

The `adopted` line comes after the migration lines, because the command prints it when the run
ends.

On an empty database, the run applies the whole history in one transaction first, so a new dev or
test database gets the same schema. Any other state fails and writes nothing:

| Code | The database |
|---|---|
| `db.adopt.missing` | lacks a journal entry. The error names the first one. |
| `db.adopt.changed` | holds another hash for a journal entry, or a baseline of another history. |
| `db.adopt.unknown` | holds a row that no journal entry names. |

The baseline and the migrations run under the migration lock, so a second replica waits and then
finds nothing to do. `lw db pending` and the boot check list the baseline first while the database
lacks it. `lw db reset` also drops `drizzle.__drizzle_migrations`, so the next migrate applies the
history again.

A test database gets the same schema when you give `testDb` the value of `db.adopt`:

```ts
const database = await testDb({
  migrations: 'packages/db/migrations',
  adopt: { from: 'drizzle-kit', folder: 'packages/db/drizzle' },
});
```

The migration gate of `lw dev` reads `db.adopt` from the config. With
`services.postgres.migrate: true`, it adopts the history before it applies the migrations.

> [!NOTE]
> The Python test fixtures do not read `db.adopt`. They apply the Launchwright migrations alone.

## Adopting a Database From a Baseline {#adopting-from-a-baseline}

A product with another migration tool, such as Alembic, keeps its databases. The first Launchwright
migrations make the same schema from nothing: the baseline. Name its last file:

```ts
db: {
  adopt: { from: 'baseline', through: '0001_baseline_raw.sql' },
},
```

`lw db adopt --baseline` runs the baseline in a scratch database `lw_adopt_<8 hex>` on the same
server by default. The role needs CREATEDB, and `pg_hba.conf` needs a rule that lets the role
connect to the `lw_adopt_*` databases: database `all`, or `/^lw_adopt_` on Postgres 16 and later.
The command compares `pg_dump --schema-only` of both databases, normalized and sorted, so the order
of the statements and of the columns does not count:

```bash
lw db adopt --baseline --exclude-table alembic_version
```

On an equal schema, the command records each baseline file as applied and prints
`fingerprint sha256:<hex>`. On a different schema, it exits 1, changes nothing and prints the first
50 differing lines. `-` marks a line that only the baseline has, and `+` a line that only the
database has. A column line keeps its name, type, default, `NOT NULL`, collation and inline
constraint, so a changed type is one `-` line and one `+` line. `--check` compares and writes
nothing. `--pg-dump <program>` names another `pg_dump`, whose major version must be at least the
server's. A `pg_dump` run that takes longer than `db.toolTimeoutMs` (default 600000, 10 minutes)
stops and fails. The importer of `lw db import` has the same limit.

The compare drops the column option `pg_attver`. pg_dump 17 prints
`ALTER TABLE ... ALTER COLUMN ... SET (pg_attver=<counter>)` for each column, and the counter differs
between two databases of one schema. The other options of a `SET (...)` list stay.

A `db.url` role without CREATEDB, or a server without the `pg_hba.conf` rule, such as a production
server, passes `--scratch-url <url>`. The URL is an admin URL of another Postgres server, and the
same two needs apply there. A connection to that URL creates the scratch database on its server,
and the same connection drops it at the end:

```bash
lw db adopt --baseline --scratch-url "$ADOPT_SCRATCH_URL" --exclude-table alembic_version
```

A refused create or connection fails with `db.adopt.scratch`. The message gives the Postgres
message and names CREATEDB, `pg_hba.conf` and `--scratch-url` as the fix.

`lw db migrate` runs the baseline as usual on an empty database, such as a test database. On a
database that has tables but not the first baseline file, it fails with `db.adopt.baseline`. Run
`lw db adopt --baseline` there first. A migration table with only part of the baseline fails with
`db.adopt.partial`.

### Recording a Different Schema {#recording-a-different-schema}

`--force-record` records the baseline also on a database whose schema differs. Use it only after
you read the diff and accept each line:

```bash
lw db adopt --baseline --force-record --exclude-table alembic_version
```

The command writes the same rows with the same checksums as an equal database gets. It prints the
differing lines to stderr, then `recorded the baseline as applied: <files>`, and exits 0. The flag
needs `--baseline`. With `--check`, the command exits 2, because `--check` writes nothing.

## Importing a SQLAlchemy Schema {#importing-a-sqlalchemy-schema}

`lw db import --from-sqlalchemy` writes `table()` files from a SQLAlchemy `MetaData`, once, when a
project moves its schema to Launchwright:

```bash
lw db import --from-sqlalchemy podcasts.models:metadata --app ai --out packages/db/src/schema --group groups.json
```

The command runs the importer of `launchwright.db` in the Python app `ai`. It writes one file per
group of the group map `{ "<group>": ["<table>", ...] }`, and a table that the map does not name gets
a file of its own. Each column is a `col.sql` or a `col.enum` column. Checks, btree indexes, named
foreign keys and a composite primary key go to the extra config.

The command prints one `unsupported <kind> <name>` line for each object that the snapshot cannot
carry, such as an enum type, an expression index, or a trigger, a function or a grant that a DDL
listener of the `MetaData` adds. Write those in one raw SQL migration with
`lw db create`, before the baseline. Then `lw db diff baseline` writes the baseline migration, and
`lw db adopt --baseline` records it on the database that SQLAlchemy made.

## Seeding Data {#seeding-data}

A seed is a file `packages/db/seeds/<name>.mts` with a default export. It gets the database in its
own transaction, so a failed seed writes nothing. The `podcasts` project seeds one episode:

```ts
// packages/db/seeds/episodes.mts
import type { Seed } from '@launchwrighthq/db';
import { episodes } from '@podcasts/db/schema/episodes';

const seed: Seed = async ({ db, out }) => {
  await db.insert(episodes).values({ title: 'Pilot' });
  out('seeded the pilot episode');
};

export default seed;
```

`lw db seed` runs all seeds in name order. `lw db seed episodes` runs only the named seeds. A name
without a file fails with `db.seed.unknown` before any seed runs.

A seed that writes a tenant table needs a tenant. The command takes the first of these:

1. The tenant id of `--tenant <uuid>`.
2. The tenant of `lw --tenant <slug> db seed`.
3. The default tenant, with `db.defaultTenant: true`.

With none of them, a query on a tenant table throws `db.tenant.missing`. A seed for several tenants
names each one with `asTenant`.

```bash
lw --tenant acme db seed episodes
```

## Module Upgrades and Backfills {#module-upgrades-and-backfills}

A new version of a module can change its tables. The change shows in your next `lw db diff`, so you
review it as any other migration. A change to the data of a table ships as a backfill instead. A
backfill is a function that `lw upgrade` runs once per database. `runBackfill(db, name, fn)` runs
`fn` in a transaction with an advisory lock, and writes the record into the same transaction. A
failed backfill leaves no record, and the next run tries it again.

Module authors write backfills. A backfill is the default export function of the file
`<package>/upgrades/<version>.mts` in a module package, for example `upgrades/1.2.0.mts`. The function
gets `{ db, app, module, version, out }`, where `db` is the transaction that also records the
backfill. `lw upgrade` runs each backfill after the installed version, up to the target version, in
version order. It records each one as `<module>@<version>`. A project writes data changes with
`lw db create` instead.

The table `db_upgrades` (key `upgrades` of module `db`) holds the names of the backfills that ran.
`appliedBackfills(db)` lists them. `lw upgrade --no-backfill` skips them, and
`lw upgrade --backfills-from <version>` runs them later.

## Testing {#testing}

`testDb({ migrations })` from `@launchwrighthq/db/testing` builds a PGlite database from your real
migration folder. It loads a snapshot once for each test file and rolls back each test. Call it at
the top of the file. The `podcasts` project checks that `episodes` exists after all migrations:

```ts
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { testDb } from '@launchwrighthq/db/testing';

const database = await testDb({ migrations: 'packages/db/migrations' });

describe('the migrations', () => {
  it('create the episodes table', async () => {
    const result = await database.db.execute(sql`select count(*)::int as n from episodes`);
    expect((result as unknown as { rows: Array<{ n: number }> }).rows[0]?.n).toBe(0);
  });
});
```

Read `database.db` inside a test. Outside a test it throws `db.testing.outside`. A run with the same
migrations builds no new snapshot. A test that needs two connections at once, concurrent
transactions or an extension that PGlite lacks runs on the test Postgres with `driver: 'pg'`.
[Models and Repositories](models-repositories.md#testing) shows it.

## Reference {#reference}

- [Module db](../reference/modules/db.md): the config keys, tables and commands.
- [CLI commands](../reference/cli.md): `lw db` and `lw upgrade`.
- [Tables and Tenancy](tables-tenancy.md): the tables that the diff reads.
- [Python Access](python-access.md): the snapshot that `lw db schema` writes.
- [Deployment](../getting-started/deployment.md): the `migrate` step.
