---
title: Python Access
sources:
  - modules/db/README.md
  - modules/db/module.toml
  - modules/db/py/pyproject.toml
  - modules/db/py/src/launchwright/db/__init__.py
  - modules/db/py/src/launchwright/db/provider.py
  - modules/db/py/src/launchwright/db/settings.py
  - modules/db/py/src/launchwright/db/services/engine.py
  - modules/db/py/src/launchwright/db/services/tables.py
  - modules/db/py/src/launchwright/db/services/tenant.py
  - modules/db/py/src/launchwright/db/services/page.py
  - modules/db/py/src/launchwright/db/testing/__init__.py
  - modules/db/py/src/launchwright/db/testing/fixtures.py
  - modules/db/py/src/launchwright/db/testing/sessions.py
  - modules/db/ts/src/commands/db.command.mts
  - modules/db/ts/src/services/tables-py.mts
  - modules/api/ts/src/commands/contract.command.mts
  - playground/apps/ai/src/playground_ai/jobs.py
synced:
  commit: 1c9f602f6
  hash: sha256:71ef0c57b936915431330fcdf856d391c0700a3fe66ea64bde5887e28242aa93
---

# Python Access

- [Introduction](#introduction)
- [The Generated Tables](#the-generated-tables)
  - [The Snapshot](#the-snapshot)
  - [The tables.py File](#the-tables-py-file)
  - [Split Tables per Schema File](#split-tables-per-schema-file)
  - [Loading Tables at Runtime](#loading-tables-at-runtime)
- [Connecting](#connecting)
  - [Engine and Session](#engine-and-session)
  - [The Provider](#the-provider)
- [Reading and Writing Rows](#reading-and-writing-rows)
  - [The Tenant Filter](#the-tenant-filter)
  - [Paging Rows](#paging-rows)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The Python side of a project reads and writes the same Postgres tables as the TypeScript side. It
does not define the tables a second time. `lw db schema` writes a snapshot of the merged tables, and
`launchwright-db` builds SQLAlchemy tables from it. A table of the product, a framework table and
an extension column all appear in Python with the same names.

This page connects the Python worker of the `podcasts` project to the `episodes` table of
[Tables and Tenancy](tables-tenancy.md). A job in the worker reads an episode and writes its
summary. The distribution is `launchwright-db`, imported as `launchwright.db`. Python always uses
Postgres.

## The Generated Tables {#the-generated-tables}

### The Snapshot {#the-snapshot}

`lw db schema` writes `contracts/db/snapshot.json`. The file is one JSON object with the format
`version` `1`, the `dialect` `postgresql` and an array `tables`. Each table has its `module` and
`key`, its `identifier` (`<module>_<key>`), the physical `name` from the table map and the field
`tenantScoped`. The entry also lists the columns, the indexes, the unique constraints and the foreign
keys, and the check constraints. The field `enums` lists each Postgres enum type that a column
names, with its values. A column has two optional fields. `runtimeDefault` is the default that the
writer computes at insert time: `uuidv7` for `col.id()`, `now` for `$defaultFn(now)`, `uuid4` for
`$defaultFn(uuid4)`, `unixSeconds` for `$defaultFn(unixSeconds)`, and `{ "literal": value }` for
`$defaultFn(jsonDefault(value))`. `nullAs` (`sql` or `json`) comes from `col.json({ nullAs })`, and
an absent `nullAs` is `json`. The `type` of a `col.json` column is `jsonb`, or `json` with
`type: 'json'`.

Because the file holds the merged schema, extension columns are in it. After the `favoriteShow`
extension of `auth_users`, the Python table `auth_users` has the column `favorite_show`.

### The tables.py File {#the-tables-py-file}

`lw contract` writes the snapshot, and for each Python app of the `apps` section it writes
`tables.py` into each package of `<path>/src/`. A package is a folder that has an `__init__.py`.
The `podcasts` app `ai` has one package, `podcasts_ai`, so the file is
`apps/ai/src/podcasts_ai/tables.py`. Config `contract.python` names other folders instead:

```bash
lw contract
```

`lw contract --check` writes nothing and fails when a generated file differs.

A project without the module `api` writes the file with `lw db tables`. It reads the snapshot that
`lw db schema` wrote and renders `tables.py` with the same function as `lw contract`. Both run the
renderer of `launchwright.db` with `uv run --no-sync python`. The run never changes the venv, so
run `uv sync` first. A missing `uv`, a failed run or a run longer than 2 minutes fails with
`db.python.run`. Config key
`db.python.tables` names one path for the file. Without it, `lw db tables` writes to the same
folders as `lw contract`:

```ts
// launchwright.config.ts
db: { url: process.env['DATABASE_URL'], python: { tables: 'apps/ai/src/podcasts_ai/tables.py' } },
```

```bash
lw db tables           # wrote apps/ai/src/podcasts_ai/tables.py
lw db tables --check   # exit 1 and the first line that differs, when the snapshot changed
```

With `db.python.tables` set, `lw db schema` and `lw contract` write the file too, and `lw check`
reports `db.tables.stale` while the file differs from the snapshot. The generated file has
one `sa.Table` for each table, named by identifier, and a shared `metadata`. The docstring at the
top says that it is generated, so do not edit it. The first line, `# ruff: noqa: E501, RUF022`,
lets ruff pass a long generated line. This is the entry for `episodes`, cut to the
columns that this page uses:

```python
from launchwright.db import uuidv7

app_episodes = sa.Table(
    'episodes',
    metadata,
    sa.Column('id', sa.Uuid(as_uuid=False), primary_key=True, nullable=False, server_default=sa.text('gen_random_uuid()'), default=uuidv7),
    sa.Column('tenant_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('title', sa.Text(), nullable=False),
    sa.Column('summary', sa.Text(), nullable=True),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
    sa.Index('episodes_tenant_id_index', 'tenant_id', unique=False),
)
```

The variable name is the identifier, so a rename in the table map does not change your Python
code. The first argument is the physical name. `uuid` columns read as `str`, as in TypeScript.

A column with `runtimeDefault` gets `default=uuidv7` or `default=utc_now`, and the file imports
them from `launchwright.db`. So a Python insert gets a UUID v7 id, as a Drizzle insert does. A
`uuid4` default gets `default=uuid4`, a `unixSeconds` default gets `default=unix_seconds` (the
seconds since the Unix epoch as a float), and a JSON literal default gets
`default=json_default(<value>)`, which gives each row its own copy of the value. A JSON
column with `nullAs` `sql` gets `none_as_null=True`, so `None` writes an SQL NULL. `nullAs` `sql`
on a column that is not `json` or `jsonb` fails with `db.snapshot.invalid`.

> [!NOTE]
> An `insert().from_select()` computes a Python default once for the whole statement, so every row
> gets the same id. Pass `include_defaults=False` there, and the server default fills the column.

The type map covers `uuid`, `text`, `varchar(n)`, `char(n)`, the integer and `serial` types,
`boolean`, `timestamp`, `date`, `time`, `interval`, `json`, `jsonb`, `bytea`, `real`,
`double precision` and `numeric(p, s)`. `<type>[]` is an array of a mapped type, and a name in
`enums` is a Postgres enum. A SQL type with no mapping fails the generation with `db.type.unknown`,
which names the table, the column and the type. No `tables.py` is written then.

### Split Tables per Schema File {#split-tables-per-schema-file}

A project has domain modules when a folder under `apps/<x>/` or `packages/<x>/` holds a
`domain.toml`. Then the renderer also writes one file per schema file beside each target file:

| File | Holds |
|---|---|
| `tables/<file>.py` | The tables that `packages/db/src/schema/<file>.mts` exports. |
| `tables/_base.py` | The shared `metadata`, and each table of no schema file, such as a table of a framework module. |
| `tables/__init__.py` | A re-export of every table and `metadata`. |

The target file re-exports every table and `metadata`, so an existing import keeps working. All
files share one `metadata`, so a foreign key to a table of another file resolves. Next to
`tables.py`, Python imports the `tables/` package, which gives the same names. A domain module
imports only the file of its own schema file, never the aggregate file:

```python
# apps/ai/src/podcasts_ai/modules/digest/jobs/summarize.py
from podcasts_ai.tables.episodes import app_episodes
```

A schema file name must be a Python module name: letters, digits and underscores, with a letter
first. Another name fails with `db.python.tables.file`, and so does a table that two schema files
export. `lw db tables --check` and `lw check` compare each file. See
[Project Structure](../getting-started/project-structure.md#table-ownership) for the owner of
each schema file.

### Loading Tables at Runtime {#loading-tables-at-runtime}

A script or a test that has no generated file loads the tables from the snapshot:

```python
from launchwright.db import load_tables

tables = load_tables("contracts/db/snapshot.json")  # keyed by identifier
episodes = tables["app_episodes"]
```

`generate_tables_py(snapshot, out_path)` writes a `tables.py` file from a snapshot, and
`read_snapshot` reads one. A file that does not match the format raises
`LaunchwrightError('db.snapshot.invalid')`.

## Connecting {#connecting}

### Engine and Session {#engine-and-session}

`create_engine(url, schema="public", session=None, **options)` gives an async SQLAlchemy engine
over psycopg 3. It takes a URL that starts with `postgresql://` or `postgres://`. Any other start
raises `db.url`. A `schema` other than `public` becomes the only `search_path` of each connection,
as on the TypeScript side:

```python
from launchwright.db import create_engine

engine = create_engine(database_url, schema="podcasts", pool_size=5)
```

`session` takes a `DbSessionSettings` with the TS keys of `db.session`: `statementTimeoutMs`,
`lockTimeoutMs`, `idleInTransactionTimeoutMs` and `applicationName`, with the TS defaults: a
statement stops after 30,000 ms, and an idle transaction ends its session after 60,000 ms. Set 0 to
turn a timeout off. `lockTimeoutMs` has no default and keeps the server value.
`DbSettings.pool.connect_timeout_ms` (key `db.pool.connectTimeoutMs`, default 5,000) goes to each
connection as `connect_timeout` in whole seconds. The engine joins the timeouts into one `options`
string of `-c` settings: the `options` of the URL, the session settings, the `options` of the
caller, then `search_path`. A later `-c` wins. `applicationName` goes as the connection parameter
`application_name`, as in the TS client.

`session(engine)` is an async context with one transaction. It commits when the block ends and
rolls back when the block raises. `Session` is the type `AsyncSession`, for the arguments of jobs
and services.

Sync code has the same pair. `create_sync_engine(settings)` gives a sync engine from a `DbSettings`,
with its URL, `schema`, `session`, `echo` and `pool_size`. `sync_session(engine)` is one transaction with
`expire_on_commit=False`, and `SyncSession` is `sqlalchemy.orm.Session`. `session_class=` opens a
session of a project class, and `factory=` takes a sessionmaker, which wins over the class:

```python
from launchwright.db import DbSettings, create_sync_engine, sync_session

engine = create_sync_engine(DbSettings(url=database_url, schema="podcasts"))
with sync_session(engine) as session:
    session.execute(app_episodes.update().values(title="Pilot"))
```

A project session class carries listeners, such as an `after_begin` guard. `sync_sessionmaker(engine,
GuardedSession)` gives a sessionmaker of that class with `expire_on_commit=False`, for code that
opens several sessions.

### The Provider {#the-provider}

`DbProvider` reads the section `db`, the same section that the TypeScript side reads. It ignores the
keys that only TypeScript uses, such as `driver` and `adopt`. From `tables`, it reads only the name
of the migration table. It provides at APP scope the `AsyncEngine`, a sync `sa.Engine` with the
same settings and an `orm.sessionmaker[orm.Session]` on that engine, and one `AsyncSession` for
each REQUEST scope. The container disposes each engine when it closes.

`DbProvider.eager` lists `DbSettings`, `AsyncEngine`, `sa.Engine` and the sessionmaker. A
`SyncContainer` resolves them at start, so a bad `db` section or `db.python.sessionClass` stops the
process at start with its own error, not at the first `get`. Fix the `db` section before you deploy
the release.

| Key | Default | Meaning |
|---|---|---|
| `url` | required | The Postgres URL. |
| `echo` | `false` | Logs each statement. |
| `pool_size` | `5` | The size of the pool. |
| `schema` | `public` | The `search_path` of each connection. |
| `migrations` | none | The migration folder, relative to the process folder. `python.checkMigrations` reads it. |
| `session` | `statementTimeoutMs` 30000, `idleInTransactionTimeoutMs` 60000 | The server settings of each connection, as on the TS side. |
| `pool.connectTimeoutMs` | `5000` | The `connect_timeout` of each connection, sent in whole seconds. Python reads no other `pool` key. |
| `deleteChunk` | `1000` | `DbSettings.delete_chunk`: the `chunk` to pass to `purge_soft_deleted`. |
| `python.sessionClass` | `sqlalchemy.orm.Session` | The dotted path of the class of the sessionmaker, such as `podcasts_ai.db.GuardedSession`. A path that does not import, or a class that is not an `orm.Session`, fails with `db.python.sessionClass`. |
| `python.checkMigrations` | `false` | True: the boot fails with `db.migrations.pending` while a file of `migrations` is pending, as the TS boot does. Without `migrations`, the boot fails with `db.python.checkMigrations`. |
| `testing.batchTemplate` | `false` | True: the test template applies each migration file in its own transaction. The fixture `db_batch_template` reads it from `contracts/apps.json`. |

`pending_migrations(url, folder, *, schema="public", table="db_migrations")` gives the files of
`folder` that the database has not applied, in name order. It uses the checksum rule of the TS
runner, so both sides agree on one folder. A file whose text changed after it ran raises
`db.migration.changed`. `uuidv7()` and `utc_now()` are the runtime defaults that `tables.py` names.

```python
from launchwright.db import pending_migrations

pending = pending_migrations(database_url, "packages/db/migrations", schema="podcasts")
```

## Reading and Writing Rows {#reading-and-writing-rows}

A job takes the engine and opens a session. The `podcasts` worker reads an episode and writes its
summary. The job pattern follows `launchwright.queue`: a payload model, a job name and a
`PermanentJobError` for a job that cannot succeed. [Queues](../digging-deeper/queues.md) explains the
worker:

```python
# apps/ai/src/podcasts_ai/jobs.py
import sqlalchemy as sa
from launchwright.db import session
from launchwright.queue import JobContext, JobDef, PermanentJobError, job
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncEngine

from podcasts_ai.tables import app_episodes

SUMMARIZE = "podcasts.summarize"


class Summarize(BaseModel):
    episode_id: str


def summarize_job(engine: AsyncEngine) -> JobDef:
    @job(SUMMARIZE, payload=Summarize, max_attempts=3)
    async def summarize(p: Summarize, ctx: JobContext) -> None:
        async with session(engine) as s:
            title = (
                await s.execute(sa.select(app_episodes.c.title).where(app_episodes.c.id == p.episode_id))
            ).scalar_one_or_none()
            if title is None:
                raise PermanentJobError(f"{SUMMARIZE}: no episode {p.episode_id}", context={"job": ctx.id})
            await s.execute(
                sa.update(app_episodes).where(app_episodes.c.id == p.episode_id).values(summary=f"About {title}", updated_at=sa.func.now())
            )

    return summarize
```

Python writes a row with SQLAlchemy Core. A column with a runtime default gets it from `tables.py`,
so a new `episodes` row gets a UUID v7 id, as from TypeScript. The database fills the other
defaults that it knows, such as `now()`. The `updatedAt` hook of `col.updatedAt()` runs only in
Drizzle, so a Python update sets `updated_at` itself.

### The Tenant Filter {#the-tenant-filter}

`scoped(session, table, tenant_id)` is the Python form of `scopedQuery`. For a table with `tenant_id`,
each query filters on the tenant. The two versions of the same read:

::: code-group

```ts [TypeScript]
import { scopedQuery, tenantScope } from '@launchwrighthq/db';

const rows = await scopedQuery(db, episodes, tenantScope(tenantId)).select();
```

```python [Python]
from launchwright.db import scoped

rows = await scoped(s, app_episodes, tenant_id).select()
```

:::

The Python helper has the methods `select`, `first`, `count`, `insert`, `update` and `delete`, and
`where` for the filter alone. It raises the same error codes as the TypeScript helper:

| Error code | When |
|---|---|
| `db.tenant.missing` | The table has `tenant_id` and the tenant is `None`. It raises at the `scoped` call. |
| `db.tenant.invalid` | The tenant id is not a UUID. |
| `db.tenant.mismatch` | A row or a change names another tenant. |

`insert` sets `tenant_id` from the scope and gives the inserted rows. For a table without
`tenant_id`, the tenant is not used. On a soft-delete table, the filter also hides the deleted
rows, and `with_deleted()` gives the same queries with them. `tables.py` marks such a table with
`info={"soft_delete": True}`, and a personal column with `info={"personal": <wipe>}`.
[Soft Delete and Erasure](soft-delete-erasure.md#python) lists the Python helpers.

```python
episodes = scoped(s, app_episodes, tenant_id)
await episodes.insert({"title": "Pilot"})
pilot = await episodes.first(app_episodes.c.title == "Pilot")
```

### Paging Rows {#paging-rows}

`paged(select, page, max_size=200)` is the Python form of `paged`. `page` is a `PageInput` with
`page` (default 1) and `page_size` (alias `pageSize`, default 25, at most 200). A bad page raises
`db.page.invalid`, as in TypeScript:

```python
import sqlalchemy as sa
from launchwright.db import PageInput, paged

query = sa.select(app_episodes).where(episodes.where()).order_by(app_episodes.c.title)
rows = (await s.execute(paged(query, PageInput(page=2, pageSize=50)))).mappings().all()
```

`page_window(page, page_size, max_size=200)` gives the `limit` and the `offset` without a query.
[Models and Repositories](models-repositories.md#paging-rows) shows the TypeScript form.

## Testing {#testing}

`launchwright.db.testing` and the pytest plugin of `launchwright-db` give the databases of tests.
Both need a real Postgres. `lw test` starts it and sets `LW_TEST_DATABASE_URL`. Without that
variable, a test fails with `testing.services`. It does not skip.

| Fixture | What it gives |
|---|---|
| `db` | An `AsyncSession` in an outer transaction that rolls back after the test. A `commit()` in your code works on a savepoint. |
| `committed_db` | The worker database with real commits, for code that opens its own connection. It gives `url` and `engine`. The tables with rows are truncated before each test. |
| `db_migrations` | A session fixture that you override. It names the migration folder. `None` gives an empty schema. |
| `sync_db` | The sync form of `db`: a session factory in one outer transaction that rolls back after the test. Each call `sync_db()` gives a new session on the test connection, of the class of `db_session_class`. |
| `db_session_class` | The session class of `sync_db`: the class of `db.python.sessionClass` in `contracts/apps.json`, else `sqlalchemy.orm.Session`. |
| `sync_committed_db` | The sync form of `committed_db`, with `url` and a sync `engine`. |
| `fresh_database` | The URL of a database of this test only, cloned from the template of `db_migrations`, with real commits. It is dropped after the test, so the test may change the schema. Close each session of the test before it ends: the drop has no `with (force)` and fails after 5 s on an open session. |
| `definition_unchanged` | A check at teardown. The test fails with `db.testing.definition_changed` when it changed the definition of the worker database. The message names each added (`+`) and removed (`-`) line. |
| `db_batch_template` | `db.testing.batchTemplate` in `contracts/apps.json`, else `False`. |

Override `db_migrations` in `conftest.py` so the tests run on the real schema of the project. The
fixture has session scope, so one override applies to every test file of the run:

```python
# apps/ai/tests/conftest.py
from pathlib import Path

import pytest


@pytest.fixture(scope="session")
def db_migrations() -> Path:
    return Path(__file__).resolve().parents[3] / "packages" / "db" / "migrations"
```

A test then uses the `db` fixture. The test writes through `scoped` and reads back:

```python
from launchwright.db import scoped
from sqlalchemy.ext.asyncio import AsyncSession

from podcasts_ai.tables import app_episodes

TENANT = "0190f0f0-0000-7000-8000-00000000000a"


async def test_reads_back_an_inserted_episode(db: AsyncSession) -> None:
    episodes = scoped(db, app_episodes, TENANT)
    await episodes.insert({"title": "Pilot"})
    assert (await episodes.first())["title"] == "Pilot"
```

The fixtures `db_session_class` and `db_batch_template` read `db.python.sessionClass` and
`db.testing.batchTemplate` from the `db` section of `contracts/apps.json`, which
`lw apps contract` writes. The project is the nearest folder with `launchwright.config.ts` from the
pytest root. Without the file or the key, they give `orm.Session` and `False`. A file that is not
JSON, or a value that does not validate, fails with `db.testing.contract`. A `conftest.py` can
still override either fixture.

With `python: { sessionClass: 'podcasts_ai.db.GuardedSession' }` in the `db` section, `sync_db()`
gives a `GuardedSession`. A test that needs one session calls `sync_db()` once:

```python
def test_marks_an_episode_read(sync_db: SyncSessions) -> None:
    s = sync_db()
    s.execute(app_episodes.update().values(summary="read"))
    s.commit()  # a savepoint: the test transaction still rolls back
```

Make `definition_unchanged` autouse in `conftest.py` to catch a test that changes the schema of the
shared worker database. A test that must change the schema takes `fresh_database` instead:

```python
# apps/ai/tests/conftest.py
@pytest.fixture(autouse=True)
def schema_guard(definition_unchanged: None) -> None:
    return None
```

When one transaction for all migration files fails with SQLSTATE 53200
(`max_locks_per_transaction`), set `db.testing.batchTemplate` to `true` and run
`lw apps contract`. The template then gets one transaction per file, and its name stays the same,
so TS and Python still share it.

The template of a schema is the same for both languages, so the TypeScript tests and the Python
tests of one `lw test` run share one template database. The name of the template holds the
Postgres user of `LW_TEST_DATABASE_URL`, so two roles on one server never share a template. The name
also holds the lane of the run. `lw test` gives each run of a checkout its own lane, so two runs at
once never share a database. [Test Tiers](../testing/test-tiers.md) explains the integration
tier that these tests belong to.

## Reference {#reference}

- [Module db](../reference/modules/db.md): the Python package, the config keys and the commands.
- [Migrations](migrations.md): `lw db schema` and the snapshot.
- [Models and Repositories](models-repositories.md): the TypeScript form of `scoped`.
- [TypeScript and Python](../architecture/typescript-python.md): how the two sides share contracts.
- [Queues](../digging-deeper/queues.md): the Python worker.
