---
title: Soft Delete and Erasure
sources:
  - modules/db/ts/src/services/table.mts
  - modules/db/ts/src/services/soft-delete.mts
  - modules/db/ts/src/services/soft-delete-schema.mts
  - modules/db/ts/src/services/personal.mts
  - modules/db/ts/src/services/erase.mts
  - modules/db/ts/src/services/user-data.mts
  - modules/db/ts/src/config.mts
  - modules/db/py/src/launchwright/db/services/soft_delete.py
  - modules/auth/ts/src/services/user-data.mts
  - modules/auth/ts/src/services/user-data-hooks.mts
  - modules/auth/ts/src/commands/auth.command.mts
synced:
  commit: ba2a3a671
  hash: sha256:6da0b04e0f594271f27b4ed3b056dc3c1f010a2c7a09775b5b63b19d879d95e2
---

# Soft Delete and Erasure

- [Introduction](#introduction)
- [Soft Delete](#soft-delete)
  - [Unique Indexes](#unique-indexes)
  - [Queries](#queries)
  - [The Guard](#the-guard)
- [Personal Columns](#personal-columns)
- [Erasing a User](#erasing-a-user)
  - [Export](#export)
  - [Restore and Purge](#restore-and-purge)
  - [User Data Hooks](#user-data-hooks)
- [Python](#python)
- [Reference](#reference)

## Introduction {#introduction}

Two markers in the table definition drive the export and the erasure of a user. A soft-delete
table keeps a deleted row for a grace period. A personal column holds data such as an email, a
name or a phone, and erasure wipes it. Each module marks its own tables, so `auth` erases a user
across every module with no module-specific code.

## Soft Delete {#soft-delete}

Pass `softDelete: true` in the options of `table()`. The table gets a nullable `deleted_at`
column, with the key `deletedAt`. The fourth argument is then an object, and `extra` holds the
indexes:

```ts
import { col, table, uniqueIndex } from '@launchwrighthq/db';

export const subscribers = table(
  'newsletter',
  'subscribers',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    email: col.text().personal(),
    name: col.text().nullable().personal(),
  },
  { softDelete: true, extra: (t) => [uniqueIndex().on(t.tenantId, t.email)] },
);
```

A table that defines its own `deletedAt` or `deleted_at` column fails with
`db.softDelete.column`. An `extend()` of a soft-delete table is a soft-delete table too.

### Unique Indexes {#unique-indexes}

Each unique index of a soft-delete table gets `WHERE deleted_at IS NULL`. A `unique()` constraint
and a `.unique()` column become such an index, with the same name. A deleted email can sign up
again, and two live rows still cannot share it. A `NULLS NOT DISTINCT` unique fails with
`db.softDelete.unique`.

### Queries {#queries}

`scopedQuery` hides the deleted rows of a soft-delete table. `withDeleted()` gives the same
queries with them:

```ts
import { eq } from 'drizzle-orm';
import { restore, scopedQuery, softDelete, tenantScope } from '@launchwrighthq/db';

const q = scopedQuery(db, subscribers, tenantScope(tenantId));
await softDelete(db, subscribers, eq(subscribers.email, 'ann@example.com'));
await q.select(); // the live rows
await q.withDeleted().select(); // every row
await restore(db, subscribers, eq(subscribers.email, 'ann@example.com'));
```

| Helper | What it does |
|---|---|
| `softDelete(db, table, where?, at?)` | Sets `deleted_at` on the live rows that match. Gives the changed rows. |
| `restore(db, table, where?)` | Clears `deleted_at` on the deleted rows that match. |
| `notDeleted(table)` | The filter `deleted_at IS NULL`, for a query that you write. |
| `withDeleted(table)` | The table itself, for a query that reads deleted rows too. |
| `purgeSoftDeleted(db, table, before)` | Hard-deletes the rows deleted before `before`, 1,000 rows per statement. |
| `softDeleteTables(tables?)` | One table of each soft-delete module and key. |

### The Guard {#the-guard}

The repository guard `tools/tests/guards/repo/soft-delete-select.test.mts` refuses a line with
`.from(<soft-delete table>)` outside the `db` module, unless the line calls `withDeleted(`. Write
`db.select().from(withDeleted(subscribers)).where(notDeleted(subscribers))` when you need a hand
query.

## Personal Columns {#personal-columns}

Call `.personal()` on a column of `col` that holds personal data. Erasure wipes the column of
the user rows:

| Column | Wipe |
|---|---|
| Nullable, not in a unique index or constraint | `NULL` |
| NOT NULL, or in a unique index or constraint | `erased:` and a SHA-256 hash of the old value with a random salt per row |
| NOT NULL JSON | The JSON `null` |
| `.personal({ hash: true })` | The hash, also when the column takes `NULL` |

The hash links to nothing and keeps a unique column unique. A NOT NULL column of another type,
such as an integer, fails with `db.personal.type`. For a builder outside `col`, call
`personal(builder)`. The snapshot carries the wipe of each column (`personal`) and the
`softDelete` flag of each table.

## Erasing a User {#erasing-a-user}

`auth` binds `USER_DATA_SERVICE`, and `lw auth user` calls it:

```bash
lw auth user export 0190f0f0-0000-7000-8000-0000000000a1
lw auth user erase 0190f0f0-0000-7000-8000-0000000000a1
lw auth user restore 0190f0f0-0000-7000-8000-0000000000a1
```

A table holds rows of a user in a `user_id` column, in a column with a foreign key to
`auth_users`, or as the `auth_users` row itself. `eraseUser(userId)` runs in one transaction. It
wipes the personal columns of those rows in every table, sets `deleted_at` in each soft-delete
table, and runs each user data hook. The `auth` hook ends the sessions and the trusted browsers
of the user and sets the status `erased`. The session guard refuses that user, and `ACCOUNTS`
reads it as deleted. A second erasure of the same user is safe: it wipes the columns again and
keeps the first deletion time.

The tables are every table that `table()` and `extend()` made in the process. Import the schema
of each module in the process that erases.

### Export {#export}

`exportUser(userId)` gives each row of the user by physical table name, deleted rows included,
and the data of each hook by module. It leaves out the columns whose name ends in `secret`,
`hash` or `password`.

### Restore and Purge {#restore-and-purge}

Within `db.softDelete.graceDays` (default 30) of the erasure, `restoreUser(userId)` clears
`deleted_at` on the user rows and sets the status back to `active`. The wiped columns stay
wiped.

Job `auth.erasure_purge` runs daily at 03:47 when the app has the queue. It hard-deletes each
soft-deleted row past the grace period, and each `erased` user row with its cascaded rows.

### User Data Hooks {#user-data-hooks}

A hook covers data that the markers cannot reach, such as a user id in a column with another
name. The contract lives in `db`, so a module below `auth` binds one with no dependency on
`auth`:

```ts
import { USER_DATA, type UserDataHook } from '@launchwrighthq/db';

const hook: UserDataHook = {
  module: 'analytics',
  order: 50,
  async erase({ tx, tenantId, userId }) {
    // Change only the rows of this user, in the transaction of the erasure.
  },
};

if (app.has(USER_DATA)) app.get(USER_DATA).register(hook);
```

`export` and `restore` are optional. A second hook of one module fails with
`auth.userData.duplicate`. The `audit` hook keeps each audit row and replaces the actor id with
`erasedActor(userId)`, a one-way hash that is the same for each row of the user. Test each hook
with two users, so it never changes a row of the other user.

## Python {#python}

`tables.py` carries the markers in `Table.info["soft_delete"]` and `Column.info["personal"]`.
`launchwright.db` has the same helpers:

```python
from launchwright.db import erase_rows, scoped, soft_delete

q = scoped(session, subscribers, tenant_id)
await soft_delete(session, subscribers, subscribers.c.email == "ann@example.com")
rows = await q.select()  # the live rows
every = await q.with_deleted().select()
await erase_rows(session, subscribers, subscribers.c.email == "bob@example.com")
```

`not_deleted`, `with_deleted`, `restore`, `purge_soft_deleted`, `personal_columns` and
`is_soft_delete` match the TS names. `erase_rows` without a filter fails with `db.erase.filter`.

## Reference {#reference}

- [Module db](../reference/modules/db.md): the config keys and the exports.
- [Module auth](../reference/modules/auth.md): the routes, the commands and the permissions.
- [Tables and Tenancy](tables-tenancy.md): `table()`, `col` and `scopedQuery`.
- [Audit Log](../security/audit-log.md): the rows that erasure keeps.
