# audit

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/audit` writes one audit row for each mutation and reads the rows back for the
console. A row holds the actor, the real user during impersonation, the channel, the action, the
entity, and the changed keys of the state before and after the write. Spec sections 2.11.4
(`audit` row) and 2.26.2 (`audit: true` on an endpoint) describe it. The Python side
(`launchwright-audit`) writes rows into the same table and reads them with the same SQL.

## What it gives

| Part | TS | Python |
|---|---|---|
| Log | token `AUDIT`, `AuditLog` (`record`, `query`, `count`, `distinct`, `exportCsv`, `prune`), `AuditService` | `AuditLog` (`record`, `record_sync`, `query`, `query_sync`, `count`, `count_sync`, `distinct`, `distinct_sync`, `export_csv`, `export_csv_sync`), `AuditEntry`, `build_record`, `record_sync`, `record` |
| Read | `likePattern` | `AuditQuery`, `AuditPage`, `AuditRow`, `Order`, `build_query`, `query_sync`, `query`, `build_distinct`, `distinct_sync`, `distinct`, `DistinctField`, `DISTINCT_FIELDS`, `build_export`, `export_csv_sync`, `export_csv`, `like_pattern`, `SEARCH_COLUMNS` |
| CSV | `csvCell`, `CSV_HEADER` | `csv_cell`, `CSV_HEADER` |
| System rows | `SYSTEM_TENANT_ID`, `Actor.system(name)` | `SYSTEM_TENANT_ID`, `Actor.system(name)` |
| Handler wrapper | `withAudit(handler, { action, entity, entityIdFrom })` | |
| Table | `auditLog` (also from `@launchwrighthq/audit/schema`) | `audit_table(name)`, `AUDIT_LOG` |
| Diff | `changedKeys`, `storedDiff`, `toJson`, `jsonEqual` | `changed_keys`, `stored_diff`, `to_json`, `json_equal` |
| Types | `Actor`, `AuditVia`, `AuditRecordInput`, `AuditEntry`, `AuditQuery`, `AuditOrder`, `AuditSortField`, `AuditPage`, `AuditDistinctField`, `AuditDistinctQuery` | `Actor`, `Via` |
| Provider | `auditProvider` (requires `db`) | `AuditProvider` (requires `db`) |

`Actor` is the `Actor` of the kernel: `{ userId, tenantId, via?, impersonatorId?, scopes? }`.
During impersonation, `userId` is the impersonated user and `impersonatorId` is the real user.
The row stores both, in `actor_id` and `impersonator_id`.

A row that no tenant and no user own, such as the row of a job, uses `SYSTEM_TENANT_ID` (the nil
UUID `00000000-0000-0000-0000-000000000000`) and `Actor.system(name)`. That actor has user id
`system:<name>`, the tenant `SYSTEM_TENANT_ID` and the channel `system`. An empty name throws
`audit.record.invalid`. In TS, `Actor.system` gives a kernel `Actor` object. In Python, the
`Actor` of `launchwright.audit` is a subclass of the kernel `Actor` with no new field, and
`Actor.system` gives an instance of it. It equals a kernel `Actor` with the same fields.

## Table `audit_log`

Module `audit`, key `log`. The table map (`db.tables.audit.log`) can rename it.

| Column | Type | Meaning |
|---|---|---|
| `id` | uuid | UUID v7 from TS and from Python. |
| `tenant_id` | uuid | The tenant whose data changed. |
| `at` | timestamptz | `now()` at insert. |
| `actor_id` | text | `actor.userId`. |
| `impersonator_id` | text, null | `actor.impersonatorId`. |
| `via` | text, null | `session`, `api-key`, `mcp` or `system`. The input `via` wins over `actor.via`. |
| `action` | text | A dotted verb, for example `notes.publish`. |
| `entity`, `entity_id` | text, null | What changed. Null for a row with no entity, such as a system event. |
| `before`, `after` | jsonb, null | The changed keys only, redacted. |
| `meta` | jsonb, null | Free data, redacted. |
| `reason` | text, null | The reason the actor gave (input `reason`). Not redacted. |
| `ip` | text, null | The client address (input `ip`; `withAudit` takes `ctx.ip`). |

The Python `audit_row`, `AuditEntry` and `AuditLog.record` take `reason` and `ip` too.

Indexes: `(tenant_id)`, `(tenant_id, at)`, `(entity, entity_id)`, `(actor_id, at)`.

`entity` and `entity_id` are optional in `record`, `AuditEntry`, `audit_row` and
`AuditLog.record`. A row without them stores null. An empty string still throws
`audit.record.invalid`. In Python, `AuditEntry` takes `tenant_id` by keyword only. The columns
were NOT NULL before 0.5.0: run `lw db diff <name>` after the upgrade, so a migration drops the two
constraints.

## Rules

- **Append-only.** The module has no update or delete API. `prune(olderThan)` deletes the rows
  of every tenant older than the date and gives the count. The retention jobs of `abuse` call it.
- **Changed keys only.** When `before` and `after` are both objects, each side keeps only the
  top-level keys whose value differs. A removed key is only in `before`, a new key only in
  `after`. A create (`before` null), a delete (`after` null) or a value that is not an object is
  stored whole. Values pass through JSON first: a `Date` becomes ISO text with milliseconds.
- **Redaction after the diff.** `before`, `after` and `meta` pass through `redact` of
  `@launchwrighthq/secrets`. The diff comes first, so a changed password shows as a change with
  the value `[redacted]`. A key is secret when one of its whole words is a secret word, so
  `apiKey` is secret and `monkey` is not. Config `audit.redact` adds keys, and `audit.allow`
  exempts keys from the word rule.
- **Secrets without a sealing key.** The manifest requires `secrets` for `redact` and the lists
  of `secrets.redact`, so `lw apps contract` adds `secrets` to each process that lists `audit`.
  Audit seals nothing. A process with no sealing key in its env slice boots and writes redacted
  rows. Only its first use of the sealed box throws `secrets.sealed.key` (secrets README, section
  "A process without a sealing key").
- **Tenant scope.** `record` and `query` go through `scopedQuery` of `@launchwrighthq/db` with the
  `tenantId` of the input. A tenant id that is not a UUID throws `db.tenant.invalid`.
- **Keyset pages.** `query` gives rows ordered by `(at, id)`, newest first. `order: 'asc'` gives
  the oldest first. `nextCursor` holds the `at` of the last row with microseconds, so rows in the
  same millisecond do not repeat or drop. A cursor of TS is valid in Python and the reverse.
  `from` is included and `to` is excluded. `limit` must be 1 to `audit.maxLimit`, else the
  query throws `db.page.invalid`. Another order throws `audit.query.order`.
- **Sort and offset.** `order` also takes `at`, `actor` (the actor user id), `action` or
  `entity`, ascending, and `-at`, `-actor`, `-action` or `-entity`, descending. `desc` is `-at`
  and `asc` is `at`. Rows with the same actor, action or entity follow by `(at, id)` in the same
  direction. A row with no entity sorts as an empty text: first ascending, last descending. A cursor holds
  the sort value too, and a cursor of another order throws `audit.query.cursor`. `offset` skips
  rows for a page by number: `{ offset: 20, limit: 10, order: 'actor' }` gives rows 21 to 30 by
  actor. An offset that is not an integer of 0 or more, or an offset above 0 with a cursor,
  throws `audit.query.offset`. `exportCsv` takes the same `order`.
- **Count.** `count(filters)` gives the number of rows that match the filters of `query`
  (`actor`, `entity`, `entityId`, `action`, `from`, `to`, `q`) in the tenant, for a total and a
  page count. It takes no page and no order.
- **Filter values.** `distinct(field, { tenantId, q?, limit? })` gives each value of
  `actor`, `action`, `entity` or `tenantId` (Python `tenant_id`) once, in ascending order, for
  a filter list. Null values are left out. `q` keeps a value that holds the text, in any case.
  `limit` is 1 to `audit.maxLimit`, default `audit.maxLimit`. `tenantId: null` reads the rows of
  every tenant, for an operator page: the caller checks the access. An absent `tenantId` throws
  `db.tenant.missing`, and another field throws `audit.distinct.field`.
- **Text search.** `q` keeps a row when `action`, `entity`, `entity_id`, `actor_id` or `reason`
  holds the text, in any case (`ILIKE`). `%`, `_` and `\` in `q` match only themselves.
- **`withAudit`.** It loads `before` (optional), runs the handler, then records the row with the
  actor and the tenant of `ctx.actor`. A handler that throws records nothing. A failed audit write
  throws. The write is not in the transaction of the handler. Option `reason(input, result, ctx)`
  fills `reason`, and `ctx.ip` fills `ip`.
- **CSV export.** `exportCsv(filters, { actor?, ip?, columns? })` gives the rows that match the filters of
  `query`, `q` and `order` included, as CSV with the header `CSV_HEADER` and `\r\n` line ends.
  `columns: AuditCsvColumn[]` (`{ name, value(row) }`, `value` gives a string or null) replaces the
  header and the cells, for a product with its own export format. An empty list or a column
  without a name throws `audit.export.columns`. A cell that
  starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet
  does not run it. More than `audit.exportMax` rows throw `audit.export.too-large` and write
  nothing. With `actor`, the export records an `audit.export` row with the filters and the count.

Error codes: `audit.record.invalid`, `audit.record.failed`, `audit.value.json`,
`db.page.invalid` (a page limit), `audit.query.limit` (a `distinct` limit), `audit.query.cursor`,
`audit.query.order`, `audit.query.offset`,
`audit.distinct.field`, `audit.export.too-large`, `audit.export.columns`, `audit.prune.invalid`.

## Config keys

Section `audit`:

| Key | Side | Default | Meaning |
|---|---|---|---|
| `redact` | TS, Python | `[]` | More object keys to redact. A key is also secret when one of its whole words is `password`, `secret`, `token`, `key` or `authorization`, or the plural. |
| `allow` | TS, Python | `[]` | Keys that the word rule never redacts, such as `sort_key`. They add to `secrets.redact.allow`, and the words of `secrets.redact.words` apply to audit rows too. A key of `redact` stays secret. |
| `maxLimit` | TS, Python | `200` | The largest page that `query` gives. |
| `exportMax` | TS, Python | `10000` | The most rows that `exportCsv` and `export_csv` write. |
| `table` | Python | `audit_log` | The physical table name of a Python writer. Set it when `db.tables` renames `audit.log`. TS accepts the key and does not use it. |

Breaking in 0.4.0: redaction matches whole words of a key, not a substring. A key such as
`monkey` or `keyboard` is no longer redacted. To keep a value of such a key redacted, add the key
to `audit.redact`.

A bad key fails `app.boot()` with `BootError` that names the key, for example `audit.maxLimit`,
and the env file. Without the `db` provider, boot fails with `kernel.provider.missing`.
`AuditProvider.eager` lists `AuditSettings` and `AuditLog`, so a Python `SyncContainer` builds
them at start and a bad section fails there. Breaking in 0.4.0: a process with a bad
`audit` section now fails at start, not at the first `get`. Fix the section before the deploy.

## Drivers

The module has no driver kind.

## Example

```ts
import { AUDIT, auditProvider, withAudit } from '@launchwrighthq/audit';
import { dbProvider } from '@launchwrighthq/db';
import { createApp } from '@launchwrighthq/kernel';

const app = createApp({ providers: [dbProvider, auditProvider], config: { db: { url }, audit: { redact: ['phone'] } } });
await app.boot();

// Wrap a handler: (input, ctx) => Promise<result>. ctx has `actor` and `get`.
const publish = withAudit(async (input: { id: string }, ctx) => ctx.get(NOTES).publish(input.id), {
  action: 'notes.publish',
  entity: 'note',
  entityIdFrom: (input) => input.id,
  before: (input, ctx) => ctx.get(NOTES).find(input.id),
});

// The console viewer.
const page = await app.get(AUDIT).query({ tenantId, entity: 'note', limit: 50 });
const next = await app.get(AUDIT).query({ tenantId, entity: 'note', limit: 50, cursor: page.nextCursor });
const third = await app.get(AUDIT).query({ tenantId, order: 'actor', offset: 20, limit: 10 });
const actions = await app.get(AUDIT).distinct('action', { tenantId, q: 'note' });
```

```py
from launchwright.audit import Actor, AuditEntry, record, record_sync
from launchwright.db import session

entry = AuditEntry(
    action="notes.archive", entity="note", entity_id=cid,
    tenant_id=tenant_id, before=old, after=new,
)
job = Actor(user_id="job", tenant_id=tenant_id, via="system")
sweeper = Actor.system("sweeper")        # a row of no tenant: tenant_id=SYSTEM_TENANT_ID

async with session(engine) as s:          # the row commits with the write it describes
    await s.execute(update_stmt)
    await record(s, entry, actor=job)

with SyncSession(sync_engine) as s:       # app code that stays sync
    s.execute(update_stmt)
    record_sync(s, entry, actor=job)
    s.commit()
```

### Python builder and runners

The Python writer has three parts:

- `build_record(entry, actor=, at=, table=, redact_keys=, row_id=)` returns the insert
  statement of one row. It opens no connection. The row `at` is `at`, and the id is
  `uuid7(at)` unless `row_id` gives one.
- `record_sync(session, entry, actor=, table=, redact_keys=, clock=)` runs the statement on a
  sync `Session` or `Connection`. `record(...)` is the same on an `AsyncSession` or
  `AsyncConnection`. Both return the row id.
- A runner never commits and never rolls back. A rollback of the caller leaves no row.
- `AuditLog.record_sync(session, entry, actor=)` uses the table and the redact keys of section
  `audit`. The time comes from the kernel `Clock`, so a `FakeClock` sets it in tests.
- Each writer takes `allow`, the keys that the word rule of `redact` does not redact.
  `AuditLog` takes it from `audit.allow`.

### Python reader

The Python reader runs the SQL of `AuditService.query` and `exportCsv`, so a page, a cursor and
a CSV file are the same on both sides.

- `AuditQuery(tenant_id, limit=50, actor=, entity=, entity_id=, action=, from_=, to=, q=,
  order=, cursor=, offset=0)` holds the filters. `order` is one of `Order`: `desc` (None),
  `asc`, `at`, `-at`, `actor`, `-actor`, `action`, `-action`, `entity` or `-entity`.
- `build_distinct(field, tenant_id=, q=, limit=, table=, max_limit=)` returns the select of the
  values of one field. `distinct_sync(session, field, ...)` and `distinct(session, field, ...)`
  run it and return a list of text. `AuditLog.distinct(field, tenant_id=, q=, limit=)` and
  `distinct_sync(session, field, ...)` use the table and `maxLimit` of section `audit`.
- `build_query(f, table=, max_limit=)` returns the select of one page. `query_sync(session, f)`
  runs it on a sync `Session` or `Connection`, and `query(session, f)` on an async one. Both
  return `AuditPage(rows, next_cursor)`, each row an `AuditRow`.
- `export_csv_sync(session, f, actor=, ip=, table=, export_max=, redact_keys=, allow=, clock=)`
  returns the CSV text. `export_csv(...)` is the same on an async session. With `actor`, it
  writes the `audit.export` row in the transaction of the caller, and the caller commits.
- `AuditLog.count(f)` and `count_sync(session, f)` give the number of rows that match the filters
  of `f`; the page and the order of `f` do not apply.
- `AuditLog.query(f)`, `query_sync(session, f)`, `export_csv(f, actor=, ip=)` and
  `export_csv_sync(session, f, actor=, ip=)` use the table, `maxLimit` and `exportMax` of
  section `audit`. `query` and `export_csv` without `conn` open one transaction.

```py
from launchwright.audit import AuditQuery

page = await log.query(AuditQuery(tenant_id=tenant_id, q="refund", order="asc", limit=50))
more = await log.query(AuditQuery(tenant_id=tenant_id, q="refund", order="asc", cursor=page.next_cursor))
```

## Console

The audit log viewer is `auditConsole` of `@launchwrighthq/console/audit`. It lives in `console`,
because `console` depends on `audit` and `audit` must not depend on `console`, `api` or `rbac`.
The console README describes the route and the leaf `audit.read`.

## User data

`ip` is a personal column. The audit rows have no `user_id` column, so the `audit` user data hook
of `auth` does the erasure. It replaces the actor id and the impersonator id with
`erasedActor(userId)`. A row of a request that the user sent loses `ip` and the `place` key of
`before` and `after`.

## Tests

```bash
pnpm --filter @launchwrighthq/audit test
pnpm lw-test audit
```

TS tests run on PGlite. `py/tests/integration/test_cross_language.py` runs
`ts/tests/support/cross.mts` with Node against the Postgres of `lw test`: TS creates the table and
records `fixtures/sample.json`, Python records the same input, and TS pages through both rows. The
stored diff, redaction and actor columns must be equal.
`py/tests/integration/services/test_record.py` writes one row with each runner and compares
the rows, and checks that a rollback of the caller leaves no row.
`py/tests/integration/services/test_query.py` checks the text search, both orders, the pages, the
export and a system row on Postgres.

## Links

- Reference: [audit](../../docs/site/reference/modules/audit.md).
- Guide: [Audit Log](../../docs/site/security/audit-log.md).
