# stats

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/stats` keeps hourly and daily totals of any table, so a dashboard does not scan
the raw rows. A rollup is declared beside its table, or written by hand for a join. Generated
Postgres triggers catch a late write to an old hour from any writer. The module also counts
distinct people per UTC day and stores snapshots of figures that no total can hold. A storage
driver kind picks where the totals live. The module is TS only.

| Part | Exports |
|---|---|
| Declared rollups | `rollupOf`, `count`, `sum`, `DeclaredRollup`, types `RollupDef`, `Measure`, `DimSource`, `PersonFact` |
| Custom sources | `defineSource`, `statRow`, `personRow`, types `CustomSourceDef`, `CustomFact` |
| Engine | token `STATS` (`StatsEngine`): `register`, `run`, `runAll`, `markDirty`, `read`, `people`, `status`, `sources`, `source`, `triggerState` |
| Snapshots | token `SNAPSHOTS` (`SnapshotStore`), `STALE_CADENCES`, types `Snapshot`, `SnapshotSpec` |
| Storage drivers | token `STATS_DRIVERS` (`StatsDriverManager`), `PostgresStatsDriver`, `FakeStatsDriver`, `postgresStatsConfig`, `fakeStatsConfig`, type `StatsDriver`, `STATS_SPEC_VERSION` |
| Account hooks | `statsFoldHook`, `statsUserDataHook` |
| Jobs | `statsRunJob` (`stats.run`), `statsSnapshotsJob` (`stats.snapshots`) |
| Tables | `statsBuckets`, `statsDays`, `statsMarks`, `statsState`, `statsPersonDays`, `statsSnapshots`, `statsTables`; also `@launchwrighthq/stats/schema` |
| Shapes | types `StatSource`, `ReadQuery`, `ReadAnswer`, `ReadRow`, `PeopleQuery`, `PeopleAnswer`, `PeopleRow`, `SourceStatus`, `RunReport`, `TriggerSql`; `windowsOf`, `floorHour`, `ceilHour`, `floorDay`, `HOUR_MS`, `DAY_MS` |
| Command | `lw stats triggers`, `lw stats status`, `lw stats run` |
| Testing | `@launchwrighthq/stats/testing`: `statsContract`, `contractSource`, `CONTRACT_TENANT`, `FakeStatsDriver` |

The provider `statsProvider` needs the `db` provider. `queue` is an optional peer. The `analytics`
and `audience` modules require `stats`.

## Declared rollups

`rollupOf(table, def)` declares a rollup over one table. The engine writes the projection SQL and
the trigger SQL from the declaration. Add it in the `register` of a provider with
`addStatSource(app, orderStats)`: the engine registers each added source when it is built, and
`lw stats`, which only registers the providers, sees it too.

```ts
import { count, rollupOf, sum } from '@launchwrighthq/stats';
import { isNotNull } from 'drizzle-orm';
import { orders } from '../schema/orders.mts';

export const orderStats = rollupOf(orders, {
  key: 'orders',
  at: orders.paidAt,
  where: isNotNull(orders.paidAt),
  dims: { plan: orders.plan, country: orders.country },
  measures: {
    paid: count(),
    revenue: sum(orders.amountCents),
    refunded: count({ where: isNotNull(orders.refundedAt) }),
  },
  people: { payers: { who: orders.userId, dims: ['country'] } },
});
```

| Field | Meaning |
|---|---|
| `key` | Lower case letters, digits, `_` and `-`, starting with a letter, 63 characters at most. A metric is `<key>.<measure>`. |
| `at` | A `timestamp with time zone` column. Its UTC hour is the bucket of a row. A null `at` counts nowhere. |
| `where` | Optional. The rows that count. |
| `dims` | Up to 4 named dimensions: a column, or SQL over the columns of the table. A null value is `''`. |
| `measures` | At least one. `count({ where? })` adds 1 per row. `sum(column, { where? })` adds an integer column. |
| `people` | Optional. Named person facts: `who` is the person column, `where` narrows the rows, `dims` names up to 2 dims of the rollup. |
| `tenant` | The tenant column. Default: the `tenantId` column of the table. |
| `trailingHours` | Default 2. The hours that each run counts again. |
| `backfillDays` | Default 7. The history that one run adds. |
| `retainedDays` | Optional. The raw rows that a sweep keeps. Totals before that cut stay through a reset. |
| `driver` | Optional. The storage driver of this rollup. Default: config `stats.driver`. |

The declaration walks the Drizzle SQL of each field and collects the columns that it reads. A
column or a table other than `table` throws `stats.rollup.foreign` with the field and the column.
The version of a declared rollup is the first 12 hex characters of the sha256 of its generated
SQL. A changed declaration therefore counts the whole history again, with no version to raise.

The types of `read` and `people` come from the declaration. A wrong measure, dim or fact name does
not compile.

| Code | When |
|---|---|
| `stats.rollup.invalid` | A bad key, more than 4 dims, no measure, a name that is both a dim and a measure, a fact with more than 2 dims or an unknown dim, an `at` without a time zone, or a `trailingHours`, `backfillDays` or `retainedDays` below 1. |
| `stats.rollup.foreign` | A field reads a column or a table of another table. Use `defineSource` for a join. |
| `stats.rollup.key` | The table has no primary key. The update trigger pairs old and new rows by it. |
| `stats.rollup.tenant` | The table has no `tenantId` column and the declaration names no `tenant`. |
| `stats.rollup.sum` | `sum()` of a column that is not `smallint`, `integer`, `bigint` or a serial. Store the amount in integer units, such as cents. |

## Custom sources

`defineSource(def)` takes hand-written projection SQL, for a join, a cohort or a fact that another
table dates. Its SQL is Postgres SQL, so a custom source always runs on the `postgres` driver.

```ts
import { defineSource, statRow } from '@launchwrighthq/stats';
import { and, eq, gte, lt, min } from 'drizzle-orm';

export const paidSignups = defineSource({
  key: 'paid-signups',
  version: 1,
  dims: ['plan'],
  measures: ['paid'],
  rows: (db, w) =>
    db
      .select(statRow({ tenantId: users.tenantId, at: users.createdAt, measure: 'paid', dims: [orders.plan] }))
      .from(users)
      .innerJoin(orders, eq(orders.userId, users.id))
      .where(and(gte(users.createdAt, w.from), lt(users.createdAt, w.to))),
  first: async (db) => (await db.select({ at: min(users.createdAt) }).from(users))[0]?.at ?? null,
});
```

| Field | Meaning |
|---|---|
| `key` | As for a declared rollup. |
| `version` | A whole number. Raise it when `rows` changes meaning: the next run counts the whole history again. |
| `dims` | The names of `d1` to `d4`, in order. At most 4. |
| `measures` | At least one name. |
| `rows(db, window)` | The projected rows of `[from, to)`, built with `statRow`. |
| `first(db)` | The moment of the first fact, or null. The backfill stops there. |
| `touched(db, since, until)` | Optional. SQL that answers the `hour` of each fact that writes in `[since, until)` moved. For a writer too hot to mark. |
| `fingerprint()` | Optional. A string from inputs outside the rows, such as a rate. A new value counts the history again. |
| `retainedDays` | Optional, as for a declared rollup. |
| `trailingHours` | Default 48. |
| `backfillDays` | Default 7. |
| `people` | Optional. `{ <fact>: { dims?, rows(db, window) } }`, rows built with `personRow`. |
| `driver` | Only `postgres`. Another name throws `stats.source.driver`. |

`statRow({ tenantId, at, measure, dims?, value? })` gives the projection columns of one fact:
`tenant_id`, `hour` (the UTC hour of `at`), `key`, `measure`, `d1` to `d4` and `value` (default
1). A missing dim is `''`. `personRow({ tenantId, fact, subject, d1?, d2?, at })` gives the person
columns. A bad key or shape throws `stats.source.invalid`.

A custom source gets no trigger. Its writers call `markDirty(key, moments, { untilMs?, tx? })`, or
the source gives `touched`.

## Triggers

Each declared rollup gets three statement-level triggers on its table, `stats_mark_<key>_ins`,
`_upd` and `_del` (a `-` of the key becomes `_`). Each inserts the hours that a statement changed
into the mark log `stats_marks`:

| Event | Hours it marks |
|---|---|
| insert | The `at` hour of each new row. |
| update | The old and the new `at` hour of each row where a column that the rollup reads changed. Rows pair by primary key. |
| delete | The `at` hour of each deleted row. |

A trigger marks only an hour older than `trailingHours - 1` hours before the UTC hour of `now()`.
An insert into the current hour therefore writes no mark. A statement that changes one million
old rows writes one mark per distinct hour. The mark log is append-only, so two writers that mark
one hour never wait on one row lock. Every writer is covered: TS, Python, raw SQL and a manual fix.

The triggers go through the migration flow. `lw stats triggers` boots the app, reads the declared
rollups that the providers registered and writes one migration `<nnnn>_stats_triggers.sql` into
the folder of `db.migrations` (default `packages/db/migrations`). It holds the triggers of each
rollup whose hash differs from the last trigger migration, and drops the triggers of a removed
rollup. Each block opens with a marker line `-- stats-trigger <key> <hash> <table>`. With no
change, it prints `no trigger change`. Run `lw db migrate` next.

`lw stats triggers --check` writes nothing. When a migration is owed, it prints
`stats.triggers.pending` with each key and exits 1. A project gate runs it.

At run time the engine reads the comment of each trigger function from `pg_proc`. The comment is
`stats:<key>:<hash>`. A missing function or another hash refuses the source with
`stats.trigger.missing` or `stats.trigger.stale`, and the message names `lw stats triggers`.

## The run

`run(key, { tx? })` runs one source in one transaction. `runAll()` runs every source in
registration order. One failed source does not stop the others, and `runAll` then throws
`stats.run.failed` with each failed key. A run:

1. Reads the state of the source. A missing state, a new version or a new fingerprint drops what
   the driver holds after the retention cut, and starts again. With a retention cut, the same run
   counts again from the cut.
2. Refuses a declared rollup whose trigger is missing or stale.
3. Counts again from the start of the trailing window to now. The window starts `trailingHours`
   before the current UTC hour, or earlier when a transaction was open at this run or at the last
   run. A write of a long transaction that was too new to mark is then still counted.
4. Counts again the marked hours, and the hours that `touched` gives, after the retention cut.
5. Backfills `backfillDays` before the covered span, down to `first()` or the retention cut. The
   source is then complete.
6. Hands the projection of each counted hour to the driver, then the person rows of each whole
   UTC day.
7. Deletes the marks that it read and whose `until` has passed.
8. Writes the state: version, fingerprint, covered span, last run, rows written, milliseconds and
   the dimension warnings.

Every hour and day is UTC, whatever the session time zone. A count of more than
`stats.maxDimValues` distinct values of one dim in one hour adds `{ dim, hour, values }` to the
warnings of the status. The run goes on. A person id in a dim makes the totals as large as the
raw table, and the warning shows it.

`markDirty(key, moments, { untilMs?, tx? })` inserts a mark for each old hour of `moments`. Each
run counts the hour again until `untilMs` from now has passed. An hour that a trigger would not
mark gets no mark. It gives the number of marks inserted. A declared rollup does not need it.

## Reads

`read(source, query)` answers several measures, the current window and an optional previous
window, as totals, a series or groups. `source` is the rollup or its key.

```ts
const tiles = await app.get(STATS).read(orderStats, {
  tenantId,
  measures: ['paid', 'revenue'],
  from, to,
  compare: 'previous',
  groupBy: ['plan'],
  where: { country: 'DE' },
});
// { asOf, current: [{ plan: 'pro', paid: 12, revenue: 34900 }], previous: [{ plan: 'pro', paid: 9, revenue: 26100 }] }
```

| Option | Values |
|---|---|
| `measures` | One or more measure names. |
| `from`, `to` | The window. `from` rounds down and `to` rounds up to whole hours. |
| `compare` | Absent, `'previous'` (the window of the same length that ends at `from`), or `{ from, to }`. |
| `grain` | `'total'` (default), `'hour'` or `'day'`. A series gives one row per UTC hour or day of the current window, with `at`. |
| `groupBy`, `where` | Dim names of the source. |

The answer is `{ asOf, current, previous? }`. `asOf` is the moment up to which the answer is
exact. An unknown measure or dim throws `stats.read.unknown`.

The engine gives the driver the span that the stored totals cover. The `postgres` driver reads one
statement, named `stats.read.<key>`: a `UNION ALL` of the day rows for whole covered days, the
hourly rows for the covered edge hours, and the source's own rows for the hours outside the
coverage, summed with one `FILTER` per measure and window. A year at `grain: 'day'` reads 365 day
rows per group. A source with no state, an old version or a new fingerprint counts its whole
range live: the answer is the same, only slower.

When a run lands during a read, the read plans again, up to three times, then throws
`stats.read.moving`.

## Distinct people

`people(source, { tenantId, facts, from, to, compare?, groupBy? })` counts distinct subjects per
fact, exact on every driver. `from` and `to` must be UTC midnights, else `stats.people.range`. An
unknown fact or dim throws `stats.people.unknown`. The answer is `{ asOf, current, previous? }`.

```ts
const payers = await app.get(STATS).people(orderStats, { tenantId, facts: ['payers'], from, to, groupBy: ['country'] });
```

The `postgres` driver keeps one row per tenant, fact, UTC day, subject and two dims in
`stats_person_days`, with `at` the first moment of that day. A read counts the stored rows plus
the source's own rows outside the coverage.

When the app binds them, boot registers two hooks, each at order 70. `statsFoldHook` on
`ACCOUNT_FOLD_HOOKS` moves the person rows of a folded account onto the keeper and keeps the
earlier `at`. `statsUserDataHook` on `USER_DATA` erases the person rows of a user. Each hook calls
every driver that a registered source uses.

## Status

`status()` answers one row per source, in registration order:

| Field | Meaning |
|---|---|
| `key`, `kind` | The source key, and `declared` or `custom`. |
| `driver` | The storage driver of the source. |
| `lastRunAt`, `rows`, `ms` | The last run, the rows it wrote and its time. |
| `complete`, `coveredFrom` | Whether the backfill reached the first fact, and the start of the covered span. |
| `trigger` | `ok`, `missing`, `stale`, or `none` for a custom source. |
| `warnings` | The dims past `stats.maxDimValues`: `{ dim, hour, values }`. |
| `held` | The rows that the driver stores for the source. |

`lw stats status` prints it as a table, and `--json` as JSON.

## Snapshots

`SNAPSHOTS` (`SnapshotStore`) keeps answers that no total holds, such as a top list, in
`stats_snapshots`:

- `register({ key, ranges, everyMs, everyMsFor?, compute })` adds a snapshot. A key registers
  once, else `stats.snapshot.duplicate`.
- `get(key, range)` gives the stored value, or one computed now and stored.
- `read(key, range)` gives null when the value is older than `STALE_CADENCES` (3) cadences.
- `refresh(budgetMs?)` computes the due snapshots, oldest first, within `budgetMs` (default
  180000). One failure does not stop the others, and the call then throws `stats.snapshot.failed`.

An unregistered key throws `stats.snapshot.unknown`.

## Jobs

With the `queue` module, boot schedules job `stats.run` (`runAll`) on `stats.cron` and job
`stats.snapshots` (`refresh`) on `stats.snapshotsCron`. The queue runs a schedule on the replica
that holds its leader lock, so one replica runs each job. A null cron schedules nothing.

## Storage drivers

The engine keeps the declarations, the triggers, the marks, the state and the projection queries
on Postgres for every driver. A driver of kind `stats` stores what the projection answers and reads
it back. The projection stays a query, so a driver in the same database sums it in SQL and no
source row passes through Node.

| Driver | Stores | `asOf` |
|---|---|---|
| `postgres` (default) | Hourly rows in `stats_buckets`, day rows in `stats_days` and person rows in `stats_person_days`. A recount compares the new rows with the stored rows and writes only the changed ones, so a run over unchanged data writes nothing. | The statement time while no stored row serves the read. Once stored rows serve it, the last run: a late change to a stored hour shows after the next run. |
| `fake` | The projected rows in memory, summed at read time, plus the live rows outside the coverage. For unit tests. | The read time of its clock. |

`stats.driver` names the driver of every declared rollup, and a declared rollup may name its own
with `driver`. A custom source always uses `postgres`. In a deployed environment, boot refuses
`fake` with `kernel.driver.local` unless `kernel.allowLocalDrivers` lists `stats.fake`. An unknown
driver name throws `stats.driver.unknown` with the config key.

A driver implements `StatsDriver` of `ts/src/drivers/stats/contract.mts`:

| Member | Meaning |
|---|---|
| `apply(db, source, hours, rows)` | The rows of the projection query `rows` replace what the driver held for `hours`. A row absent from `rows` is gone. A repeated call with the same input changes nothing. |
| `applyPeople(db, source, days, rows)` | The same for the person rows of whole UTC days. |
| `read(ctx, source, query)` | The answer of a read, with `asOf`. `ctx` gives the covered span and the live projection outside it. |
| `people(ctx, source, query)` | Exact distinct subjects, with `asOf`. |
| `reset(db, source, { keepBefore? })` | Drops what the driver holds for a source, and keeps the hours before `keepBefore`. |
| `erase(db, subject)`, `fold(db, from, to)` | The account hooks. |
| `held(db, source)` | The rows that the driver stores for the source. |

To add a driver, write a class that implements `StatsDriver`, run the contract suite on it, and
register its factory with `app.get(STATS_DRIVERS).extend(name, factory)` in a provider. A
ClickHouse driver, self-hosted or managed, is planned and not built. It fits this contract, so it
needs no change to a declaration or a read.

## Config keys

Section `stats`:

| Key | Default | Meaning |
|---|---|---|
| `driver` | `postgres` | The storage driver of every declared rollup that names none. |
| `drivers.<name>` | `{}` | The config of a driver. A key `driver` picks the factory, so a second entry can reuse a built-in driver under another name. `postgres` and `fake` take no other key. |
| `cron` | `*/5 * * * *` | With `queue`: the cron of job `stats.run`. Null: not scheduled. |
| `snapshotsCron` | `* * * * *` | With `queue`: the cron of job `stats.snapshots`. Null: not scheduled. |
| `maxDimValues` | `1000` | The distinct values of one dim in one hour before a run adds a warning. |

## Commands

| Command | Does |
|---|---|
| `lw stats triggers` | Writes one migration with the triggers of the changed and removed declared rollups. Prints `no trigger change` when none differs. |
| `lw stats triggers --check` | Writes nothing. Prints `stats.triggers.pending` with each key and exits 1 when a migration is owed. |
| `lw stats status [--json]` | The status of each source. |
| `lw stats run [key]` | Runs one source, or every source, once in the terminal. |

Each command boots the app and reads the sources that the providers registered.

## Errors

| Code | When |
|---|---|
| `stats.rollup.invalid`, `stats.rollup.foreign`, `stats.rollup.key`, `stats.rollup.tenant`, `stats.rollup.sum` | A bad declaration (see [Declared rollups](#declared-rollups)). |
| `stats.source.invalid` | A bad custom source, or a `statRow` with more than 4 dims. |
| `stats.source.driver` | A custom source names a driver other than `postgres`. |
| `stats.source.duplicate` | A key is registered twice. |
| `stats.source.unknown` | A run, read or mark of a key that no source has. |
| `stats.trigger.missing`, `stats.trigger.stale` | A run of a declared rollup whose trigger migration is not applied or is old. |
| `stats.run.failed` | `runAll` had a failed source. The context lists the keys. |
| `stats.read.unknown` | A read names a measure or a dim that the source lacks. |
| `stats.read.moving` | Runs landed during four plans of one read. |
| `stats.people.range` | A people read whose `from` or `to` is not a UTC midnight. |
| `stats.people.unknown` | A people read names a fact or a dim that the source lacks. |
| `stats.driver.unknown` | A config key names a driver with no factory. |
| `stats.snapshot.duplicate`, `stats.snapshot.unknown`, `stats.snapshot.failed` | The snapshot store. |

## User data

`stats_person_days` holds the subject of each person fact. The account hooks erase and move those
rows. The other tables hold sums and counts only.

## Tests

```bash
pnpm lw-test modules/stats     # PGlite: the declarations, the triggers, the run, the reads and both drivers
```

The contract suite `statsContract` of `@launchwrighthq/stats/testing` feeds projected rows and
checks sums, groups, series, compare windows, distinct people, erase, fold, reset, a repeated
`apply` and an `asOf` that never runs ahead of the data. `fake` and `postgres` run it, and a
driver of a project runs it too:

```ts
import { runContract } from '@launchwrighthq/kernel/testing';
import { statsContract } from '@launchwrighthq/stats/testing';

runContract(statsContract, () => new MyStatsDriver());
```

## Links

- Reference: [stats](../../docs/site/reference/modules/stats.md).
- Guide: [Rollups](../../docs/site/database/rollups.md).
