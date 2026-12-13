---
title: Audit Log
sources:
  - modules/audit/README.md
  - modules/audit/ts/src/config.mts
  - modules/audit/ts/src/index.mts
  - modules/audit/ts/src/services/types.mts
  - modules/audit/ts/src/services/audit-log.mts
  - modules/audit/ts/src/services/with-audit.mts
  - modules/audit/ts/src/services/diff.mts
  - modules/api/README.md
  - modules/abuse/README.md
  - modules/abuse/ts/src/provider.mts
synced:
  commit: 54b8a7846
  hash: sha256:bb5ca3aaf96f5d29cde8958d81c30c8b4d608f132faabb4bf41d8f51968a5617
---

# Audit Log

- [Introduction](#introduction)
- [Recording a Row](#recording-a-row)
  - [Calling the Log](#calling-the-log)
  - [Wrapping a Handler](#wrapping-a-handler)
  - [Endpoints with audit true](#endpoints)
  - [Writing in a Transaction](#writing-in-a-transaction)
- [What a Row Holds](#what-a-row-holds)
  - [Changed Keys Only](#changed-keys-only)
  - [Redaction](#redaction)
  - [Impersonation](#impersonation)
- [Reading Rows](#reading-rows)
  - [Pages](#pages)
  - [Filter Values](#filter-values)
  - [CSV Export](#csv-export)
- [Retention](#retention)
- [Writing from Python](#writing-from-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `audit` module writes one row for each mutation and reads the rows back. A row holds the actor and the real user during an impersonation.
It also holds the channel, the action, the entity, and the changed keys of the state before and
after the write. The log is append-only: the module has no update and no delete
method. The TypeScript package is `@launchwrighthq/audit`. The Python package `launchwright-audit`
writes into the same table.

This page audits the publish action of the `podcasts` project. An editor publishes an episode, and
the log keeps who did it, through which channel and what changed.

```bash
lw add audit
```

The module requires `db`. It has no driver kind. Many modules write rows themselves, such as
[Authentication](authentication.md#impersonation) for impersonation and
[Approvals](approvals.md) for each decision.

## Recording a Row {#recording-a-row}

### Calling the Log {#calling-the-log}

`app.get(AUDIT)` is the log. `record` takes the actor, the action, the entity and the two states:

```ts
import { AUDIT } from '@launchwrighthq/audit';

await app.get(AUDIT).record({
  actor,
  action: 'episodes.publish',
  entity: 'episode',
  entityId: episode.id,
  before: { status: 'draft' },
  after: { status: 'published' },
  tenantId: actor.tenantId,
  reason: 'Scheduled with the host',
});
```

The action is a dotted verb. `entity` and `entityId` are optional, and a row without them, such as a
system event, stores null. `meta` holds free data. `reason` holds the reason that the actor gave,
and it is not redacted. `ip` holds the client address. An invalid input, an empty `entity`
included, throws `audit.record.invalid`, and a failed write throws `audit.record.failed`.

### Wrapping a Handler {#wrapping-a-handler}

`withAudit` wraps a handler `(input, ctx) => Promise<result>`. It loads `before`, runs the handler,
and records the row with the actor and tenant of `ctx.actor`. A handler that throws records nothing.
A failed audit write throws, so the caller sees it.

```ts
import { withAudit } from '@launchwrighthq/audit';

const publish = withAudit(async (input: { id: string }, ctx) => ctx.get(EPISODES).publish(input.id), {
  action: 'episodes.publish',
  entity: 'episode',
  entityIdFrom: (input) => input.id,
  before: (input, ctx) => ctx.get(EPISODES).find(input.id),
});
```

Options `after`, `meta` and `reason` fill the other fields. Without `after`, the row stores the result
of the handler.

### Endpoints with audit true {#endpoints}

An endpoint of the `api` module sets `audit: true` and gets `withAudit` for free. The default action is
the permission of the endpoint. The default entity is the action without its last part. The default
entity id is `input.id`, then `result.id`. The row gets the client address in `ip`.

```ts
export const publishEpisode = endpoint({
  summary: 'Publish an episode',
  input: z.object({ id: z.string().uuid() }),
  output: z.object({ id: z.string().uuid() }),
  permission: 'episodes.publish',
  audit: true,
  async handle({ input, ctx }) {
    return ctx.get(EPISODES).publish(input.id, ctx.actor);
  },
});
```

The row of this endpoint has the action `episodes.publish` and the entity `episodes`. An object form,
`audit: { action, entity, entityId, before }`, sets each part.

### Writing in a Transaction {#writing-in-a-transaction}

The write of `withAudit` is not in the transaction of the handler. When the row must commit with the
change, pass the transaction to `record`: `record(input, { tx })`. The older `{ db: tx }` form
still works. A module that needs this guarantee does it in its own service, and `prune(olderThan,
{ tx })` takes a transaction too.

## What a Row Holds {#what-a-row-holds}

The table is `audit_log`. The `db.tables.audit.log` map renames it.

| Column | Meaning |
|---|---|
| `id` | A UUID v7. |
| `tenant_id` | The tenant whose data changed. |
| `at` | The time of the insert. |
| `actor_id`, `impersonator_id` | `actor.userId` and the real user of an impersonation. |
| `via` | `session`, `api-key`, `mcp` or `system`. The input value wins over `actor.via`. |
| `action`, `entity`, `entity_id` | What was done and to what. `entity` and `entity_id` are null for a row with no entity. |
| `before`, `after` | The changed keys only, redacted. |
| `meta`, `reason`, `ip` | Free data, the reason and the client address. |

`ip` is a personal column. The rows have no `user_id` column, so the `audit` user data hook of
`auth` does the erasure of a user. It replaces the actor id and the impersonator id with
`erasedActor(userId)`. A row of a request that the user sent loses `ip` and the `place` key of
`before` and `after`. [Soft Delete and Erasure](../database/soft-delete-erasure.md#erasing-a-user)
explains the erasure.

> [!WARNING]
> Before version 0.5, `entity` and `entity_id` were NOT NULL. After the upgrade, run
> `lw db diff audit_entity_optional`, so a migration drops the two constraints. In TS,
> `AuditEntry.entity` and `entityId` are `string | null`.

### Changed Keys Only {#changed-keys-only}

When `before` and `after` are both objects, each side keeps only the top-level keys whose value
differs. A removed key is only in `before`. A new key is only in `after`. A create, a delete or a value
that is not an object is stored whole. Values pass through JSON first, so a `Date` becomes ISO text.

### Redaction {#redaction}

`before`, `after` and `meta` pass through `redact` of the [secrets module](secrets.md#redaction) after
the diff. A changed password shows as a change with the value `[redacted]`. `redact` hides each object
key when one of its whole words is `password`, `secret`, `token`, `key` or `authorization`, or the
plural, in any case. So `apiKey`, `accessToken` and `client_secret` are hidden, and `monkey` is not.
Config `audit.redact` adds more keys, and `audit.allow` lists keys that the word rule never hides.
`audit.allow` adds to `secrets.redact.allow`, and the words of `secrets.redact.words` apply to audit
rows too, as [Project Lists](secrets.md#project-lists) shows:

```ts
audit: { redact: ['phone'], allow: ['sort_key'] },
```

A key of `redact` stays hidden even when `allow` names it.

The audit manifest requires `secrets` for `redact`, so `lw apps contract` adds `secrets` to each
process that lists `audit`. Audit seals nothing. A process with no sealing key in its env slice boots
and writes redacted rows, as [A Process Without a Sealing Key](secrets.md#process-without-a-sealing-key)
shows.

> [!WARNING]
> Version 0.4 matches whole words, not a substring. A key such as `monkey` or `keyboard` is no
> longer redacted. To keep such a key redacted, add it to `audit.redact`.

### Impersonation {#impersonation}

During an [impersonation](authentication.md#impersonation), `actor.userId` is the impersonated user
and `actor.impersonatorId` is the real user. The row stores both. A reviewer sees who acted and as
whom.

A row that no tenant and no user own, such as the row of a job, uses `SYSTEM_TENANT_ID` (the nil
UUID) and `Actor.system(name)`. That actor has the user id `system:<name>`, the tenant
`SYSTEM_TENANT_ID` and the channel `system`. An empty name throws `audit.record.invalid`:

```ts
import { Actor, SYSTEM_TENANT_ID } from '@launchwrighthq/audit';

await app.get(AUDIT).record({
  actor: Actor.system('feed-sweeper'),
  action: 'feeds.sweep',
  entity: 'feed',
  entityId: feedId,
  tenantId: SYSTEM_TENANT_ID,
});
```

## Reading Rows {#reading-rows}

### Pages {#pages}

`query` gives rows ordered by `(at, id)`, newest first. `order: 'asc'` gives the oldest first. It always filters to the `tenantId` of the
input. A tenant id that is not a UUID throws `db.tenant.invalid`. `limit` must be between 1 and
`audit.maxLimit` (200). `from` is included and `to` is excluded.

```ts
const page = await app.get(AUDIT).query({ tenantId, entity: 'episode', limit: 50 });
const next = await app.get(AUDIT).query({ tenantId, entity: 'episode', limit: 50, cursor: page.nextCursor });
```

The filters are `actor`, `entity`, `entityId`, `action`, `from`, `to` and `q`. `q` keeps a row when
`action`, `entity`, `entity_id`, `actor_id` or `reason` holds the text, in any case. `%`, `_` and
`\` in `q` match only themselves. `nextCursor` is `null` on the last page, and a cursor of TS is
valid in Python and the reverse. The console viewer is `auditConsole` of `@launchwrighthq/console/audit`. It lives in the
`console` module, and its leaf is `audit.read`. A bad cursor throws `audit.query.cursor`, and a bad
page limit throws `db.page.invalid`.

`order` also sorts by `at`, `actor` (the actor user id), `action` or `entity`. A field name sorts
ascending, and a leading `-` sorts descending, so `desc` is `-at` and `asc` is `at`. Rows with the
same value follow by `(at, id)` in the same direction. A row with no entity sorts as an empty text,
so it comes first ascending. Another order throws `audit.query.order`. A cursor
holds the sort value too, so a cursor of another order throws `audit.query.cursor`.

`offset` skips rows for a page by number. This call gives rows 21 to 30, sorted by actor:

```ts
const third = await app.get(AUDIT).query({ tenantId, order: 'actor', offset: 20, limit: 10 });
```

An offset that is not an integer of 0 or more throws `audit.query.offset`. So does an offset above 0
with a cursor.

`count(filters)` gives the number of rows that match the filters of a query, for a total and a
page count beside an offset page:

```ts
const total = await app.get(AUDIT).count({ tenantId, action: 'notes.publish' });
const pages = Math.max(1, Math.ceil(total / 10));
```

### Filter Values {#filter-values}

`distinct(field, { tenantId, q?, limit? })` gives each value of `actor`, `action`, `entity` or
`tenantId` once, in ascending order. The console endpoint `GET /v1/console/audit/filters?field=`
gives the values of `actor`, `action` or `entity` in the tenant, for the filter menus of the audit
page. Null values are left out.
`q` keeps a value that holds the text, in any case. `limit` is 1 to `audit.maxLimit`, and the default
is `audit.maxLimit`. A bad `limit` of `distinct` throws `audit.query.limit`.

```ts
const actions = await app.get(AUDIT).distinct('action', { tenantId, q: 'episodes' });
```

`tenantId: null` reads the rows of every tenant, for an operator page. The caller checks the access.
An absent `tenantId` throws `db.tenant.missing`, and another field throws `audit.distinct.field`.

### CSV Export {#csv-export}

`exportCsv(filters, { actor?, ip?, columns? })` gives the rows that match the filters of `query`, `q` and
`order` included, as CSV. It takes every `order` of `query`, and no `offset` or cursor. The CSV
has the header `CSV_HEADER` and `\r\n` line ends. A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a
leading `'`. So a spreadsheet does not run it. More than `audit.exportMax` (10000) rows throw
`audit.export.too-large` and write nothing. With `actor`, the export records an `audit.export` row
with the filters and the count.

`columns` replaces the header and the cells. Each column is `{ name, value(row) }`, and `value` gives
a string or null for one `AuditEntry`. The formula guard applies to each cell:

```ts
const csv = await audit.exportCsv({ tenantId, action }, {
  columns: [
    { name: 'created_at', value: (r) => r.at.toISOString() },
    { name: 'operator', value: (r) => r.actorId },
    { name: 'target', value: (r) => (r.entity === null ? null : `${r.entity}:${r.entityId}`) },
  ],
});
```

## Retention {#retention}

`prune(olderThan)` deletes the rows of every tenant older than the date and gives the count. The
`audit` module does not schedule it. The `abuse` provider adds the retention policy `audit.log` at
boot when `AUDIT` is bound, with `retention.audit.days` (365). See
[Abuse Protection](abuse-protection.md#retention). A project without `abuse` calls `AUDIT.prune`
from its own scheduled job:

```ts
await app.get(AUDIT).prune(new Date(Date.now() - 365 * 86_400_000));
```

## Writing from Python {#writing-from-python}

`launchwright.audit` writes into the same table. Write through the session of the change, so the row
commits with it:

```python
from launchwright.audit import Actor, AuditEntry, record, record_sync
from launchwright.db import session, sync_session

entry = AuditEntry(
    action="episodes.archive", entity="episode", entity_id=episode_id,
    tenant_id=tenant_id, before=old, after=new,
)
job = Actor(user_id="job", tenant_id=tenant_id, via="system")

async with session(engine) as s:
    await s.execute(update_stmt)
    await record(s, entry, actor=job)

with sync_session(sync_engine) as s:
    s.execute(update_stmt)
    record_sync(s, entry, actor=job)
```

`record` runs on an `AsyncSession` or `AsyncConnection`, and `record_sync` on a sync `Session` or
`Connection`. Both return the row id. A runner never commits and never rolls back, so a rollback of
the caller leaves no row. `build_record(entry, actor=, at=)` returns the insert statement alone and
opens no connection. `AuditLog.record_sync(session, entry, actor=)` takes the table, the redact
keys and the `allow` keys of the section `audit`. `Actor.system("feed-sweeper")` and
`SYSTEM_TENANT_ID` of `launchwright.audit` give the system row of TS. `entity` and `entity_id`
default to `None`, so `AuditEntry` takes `tenant_id` by keyword only. The key `audit.table` names
the physical table of a Python writer (default `audit_log`). Set it when `db.tables` renames
`audit.log`. TS accepts the key and does not use it.

Python reads the rows with the SQL of TS, so a page, a cursor and a CSV file are the same on both
sides. Here `log` is the `AuditLog` of the container:

```python
from launchwright.audit import AuditQuery

page = await log.query(AuditQuery(tenant_id=tenant_id, q="publish", order="asc", limit=50))
more = await log.query(AuditQuery(tenant_id=tenant_id, q="publish", order="asc", cursor=page.next_cursor))
```

`AuditQuery` takes `offset=0`, and its `order` is one of `Order`: `desc` (None), `asc`, `at`,
`-at`, `actor`, `-actor`, `action`, `-action`, `entity` or `-entity`.
`AuditLog.distinct(field, tenant_id=, q=, limit=)` and `distinct_sync(session, field, ...)` give
the filter values, a list of text. `AuditLog.count(f)` and `count_sync(session, f)` give the number
of rows that match the filters of `f`.

`AuditLog.query`, `query_sync(session, f)`, `export_csv(f, actor=, ip=)` and
`export_csv_sync(session, f, actor=, ip=)` take the table, `maxLimit` and `exportMax` of the
section `audit`. With `actor`, an export writes the `audit.export` row in the transaction of the
caller.

> [!WARNING]
> A Python `SyncContainer` builds `AuditSettings` and `AuditLog` at start. A process with a bad
> `audit` section fails at start, not at the first `get`.

## Testing {#testing}

`AuditService` runs on the PGlite database of `createTestDb`. This test records an impersonated
publish and reads it back:

```ts
import { auditLog, AuditService, type Actor } from '@launchwrighthq/audit';
import { createTestDb } from '@launchwrighthq/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const TENANT = '0190f0f0-0000-7000-8000-000000000001';
const ada: Actor = { userId: 'ada', tenantId: TENANT, via: 'session', impersonatorId: 'support-1' };

let db: Awaited<ReturnType<typeof createTestDb>>;
let log: AuditService;

beforeEach(async () => {
  db = await createTestDb([auditLog]);
  log = new AuditService(db, { redact: ['phone'], maxLimit: 50 });
});

afterEach(async () => {
  await db.close();
});

describe('publish audit', () => {
  it('stores the changed keys and both users', async () => {
    await log.record({
      actor: ada,
      action: 'episodes.publish',
      entity: 'episode',
      entityId: 'e1',
      before: { title: 'Pilot', status: 'draft' },
      after: { title: 'Pilot', status: 'published' },
      tenantId: TENANT,
    });
    const page = await log.query({ tenantId: TENANT, entity: 'episode', limit: 10 });
    expect(page.rows[0]).toMatchObject({
      actorId: 'ada',
      impersonatorId: 'support-1',
      before: { status: 'draft' },
      after: { status: 'published' },
    });
  });
});
```

## Reference {#reference}

- [Module audit](../reference/modules/audit.md): config keys, the table and the exports.
- [Authorization](authorization.md): `endpoint` permissions pair with `audit: true`.
- [Approvals](approvals.md): each decision writes a row.
- [Abuse Protection](abuse-protection.md): the retention job that prunes the log.
