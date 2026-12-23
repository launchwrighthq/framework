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
  - modules/notify/ts/src/services/user-data-hook.mts
  - modules/telegram/ts/src/services/user-data.mts
  - modules/mail/ts/src/services/user-data-hook.mts
synced:
  commit: 616547c53
  hash: sha256:98cae910c19ac2ff549cda3140d455900c863097d9ccb5ecca517f5a68c69594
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
  - [Data That Expires](#data-that-expires)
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
    email: col.text().personal(),
    name: col.text().nullable().personal(),
  },
  { tenant: true, softDelete: true, extra: (t) => [uniqueIndex().on(t.email)] },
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
queries with them. In a request or a job, the helpers change the rows of the ambient tenant only:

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
| `purgeSoftDeleted(db, table, before)` | Hard-deletes the rows deleted before `before`, `db.deleteChunk` rows (default 1,000) per statement. On a table with `tenant: true`, it purges the ambient tenant and throws `db.tenant.missing` without one. |
| `softDeleteTables(tables?)` | One table of each soft-delete module and key. |

A nightly purge of every tenant says so with `acrossTenants`:

```ts
import { acrossTenants, purgeSoftDeleted } from '@launchwrighthq/db';

await acrossTenants('purge the old subscribers of every tenant', () => purgeSoftDeleted(db, subscribers, before));
```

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
first reads the emails of the user: the email of the user and of each identity, and the subject
of an `email` identity. Then it wipes the personal columns of the user rows in every table, sets
`deleted_at` in each soft-delete table, and runs each user data hook with the emails. The `auth`
hook ends the sessions and the trusted browsers of the user, deletes the magic links and the
email codes sent to the user's emails, empties the places (address and user agent) of the
devices and the security events, and sets the status `erased`. The session guard refuses that user, and `ACCOUNTS` reads it as
deleted. A second erasure of the same user is safe: it wipes the columns again and
keeps the first deletion time.

An account that was merged into the user belongs to the same person. The export gives its rows. The
erasure wipes them, runs each hook for that account too (with no emails) and sets its status `erased`.
A restore sets it back to `merged`. An export hook gets the kept user only.

The export, the erasure and the restore run as the tenant of the user, their hooks too. So a hook
reads and writes a table with `tenant: true` without `asTenant`.

The tables are every table that `table()` and `extend()` made in the process. Import the schema
of each module in the process that erases. A table that the table map renames erases under its
new name, and the report names it so.

To delete a user at once, call `eraseUser(userId, { hard: true })`. The same transaction runs the wipe
and the hooks. It then deletes the user's rows of each soft-delete table and the `auth_users` row, with the rows
that cascade from it. It also deletes the `auth_visitors` rows of the user, so the next person on that
browser gets no first touch of the erased user. There is no grace period and no restore. The report also holds `deleted`, the
row counts by table. A hook deletes the product rows that the markers do not reach. When a hook
fails, or a row still references the user, nothing changes.

> [!WARNING]
> A row belongs to the user with any foreign key to `auth_users`. So `hard` also deletes a soft-delete
> row of another owner that names the user, for example as its assignee.

### Export {#export}

`exportUser(userId)` gives each row of the user by physical table name (the name under the table
map), deleted rows included, and the data of each hook by module. It leaves out the columns whose name ends in `secret`,
`hash` or `password`.

### Restore and Purge {#restore-and-purge}

Within `db.softDelete.graceDays` (default 30) of the erasure, `restoreUser(userId)` clears
`deleted_at` on the user rows and sets the status back to `active`. The wiped columns stay
wiped.

Job `auth.erasure_purge` runs daily at 03:47 when the app has the queue. For every tenant, it
hard-deletes each soft-deleted row past the grace period, and each `erased` user row with its visitors
and its cascaded rows.

### User Data Hooks {#user-data-hooks}

A hook covers data that the markers cannot reach, such as a user id in a column with another
name. The contract lives in `db`, so a module below `auth` binds one with no dependency on
`auth`:

```ts
import { USER_DATA, type UserDataHook } from '@launchwrighthq/db';

const hook: UserDataHook = {
  module: 'analytics',
  order: 50,
  async erase({ tx, tenantId, userId, emails = [] }) {
    // Change only the rows of this user, in the transaction of the erasure.
  },
};

if (app.has(USER_DATA)) app.get(USER_DATA).register(hook);
```

The context holds `tx`, `tenantId`, `userId`, `now` and `emails`. `emails` holds the email
addresses of the user in lower case, read before the marker pass hashes `auth_users.email`. A
hook reads them to reach rows keyed by an address, not by the user id. `export` gets them too.
`restore` does not, because the addresses are wiped by then.

`export` and `restore` are optional. A second hook of one module fails with
`auth.userData.duplicate`. Test each hook with two users, so it never changes a row of the other
user.

The framework binds these hooks, in run order:

| Module | `order` | What the hook does |
|---|---|---|
| `auth` | 10 | Deletes the sessions and the trusted browsers and the magic links and email codes sent to the user's emails, sets the places of the devices and the security events to `{}`, and sets the status `erased`. Restore sets `active`. Export gives the magic links and the email codes without their hashes. |
| `telegram` | 50 | Deletes the `telegram_users` rows of the user, the blocked entry of each private chat, the deep link tokens, and each role whose Telegram user no other row of the tenant names. A group chat bound to the user loses its binding. Export gives the roles and the bound chats. |
| `notify` | 60 | Deletes the push subscriptions, the pending deliveries, the digest items, the inbox and the quiet window, and wipes the address and the payload of the other deliveries. It matches the user id alone, because a notification without a tenant has a NULL `tenant_id`. Export gives those rows. |
| `mail` | 70 | Matches the `mail_outbox` rows whose `user_id` is the user, and the rows whose recipient is one of the user's emails, bare or as `Name <address>`, in the tenant, or with no tenant and no `user_id`. A row with no tenant that names another user stays, because the address can belong to a user of another tenant. Sets each `pending` row to `failed` with `last_error` `mail.recipient.erased`, so no mail goes out, then hashes the recipient and sets the payload to the JSON `null`. Export gives those rows without the payload, which can hold a one-time token. |
| `audit` | 90 | Keeps each audit row and replaces the actor id with `erasedActor(userId)`, a one-way hash that is the same for each row of the user. A row of a request that the user sent loses `ip` and the `place` key of `before` and `after`. |

The `notify`, `telegram` and `mail` hooks have no `restore`: a user who comes back subscribes and
writes to the bot again, and a wiped outbox row cannot come back. The personal columns of the framework tables are `auth_users` (email, display
name, time zone), `auth_identities` (subject, email, secret), `auth_devices` (user agent, name,
time zone), `notify_subscriptions` (address, keys, user agent), `notify_deliveries` (address,
payload), `mail_outbox` (recipient, payload), `telegram_users` (username) and `audit_log` (ip). The
README of each other module that keys rows by user says why it holds no personal column.

### Data That Expires {#data-that-expires}

Some rows hold personal data that erasure does not change, and a retention job removes them:

| Rows | What they hold | When they go |
|---|---|---|
| `queue_outbox` event `auth.device_new` | The user id, the device id and the place of the sign-in (address, user agent, time zone) | The relay delivers the event within seconds. Job `queue.retention` (hourly at :17) deletes it `queue.retention.outboxMs` (7 days) after its delivery or its death. A project that turns off `queue.outbox.relay` or `queue.retention.enabled` keeps the event longer. |
| `mail_outbox` rows of other addresses | A recipient and a payload | Job `mail.outbox.purge` deletes the `sent` and `failed` rows after `mail.outbox.retentionDays` (30). |
| `auth_magic_links`, `auth_email_codes` | An email | Erasure deletes the rows of the user's emails. Job `auth.purge` deletes the others one day after they expire. |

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
