---
title: Rollups
sources:
  - modules/stats/README.md
  - modules/stats/module.toml
  - modules/stats/ts/src/config.mts
  - modules/stats/ts/src/provider.mts
  - modules/stats/ts/src/tokens.mts
  - modules/stats/ts/src/services/declare.mts
  - modules/stats/ts/src/services/custom.mts
  - modules/stats/ts/src/services/types.mts
  - modules/stats/ts/src/services/engine.mts
  - modules/stats/ts/src/services/engine-run.mts
  - modules/stats/ts/src/services/triggers.mts
  - modules/stats/ts/src/services/snapshots.mts
  - modules/stats/ts/src/services/drivers.mts
  - modules/stats/ts/src/commands/stats.command.mts
  - modules/stats/ts/src/commands/stats-triggers.mts
  - modules/stats/ts/src/commands/stats-status.mts
  - modules/stats/ts/src/drivers/stats/contract.mts
  - modules/stats/ts/src/drivers/stats/postgres.mts
  - modules/stats/ts/src/drivers/stats/fake.mts
  - modules/stats/ts/src/testing/contract.mts
synced:
  commit: a80aa1268
  hash: sha256:a3b9023e5a3485da1fdb8ba3c1a173b975b430b06918661d08720c09a06c8b67
---

# Rollups

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Declaring a Rollup](#declaring-a-rollup)
  - [Measures and Dims](#measures-and-dims)
  - [Registering the Rollup](#registering-the-rollup)
- [The Trigger Migration](#the-trigger-migration)
- [Reading a Rollup](#reading-a-rollup)
  - [A Tile With a Compare](#a-tile-with-a-compare)
  - [A Series](#a-series)
  - [Distinct People](#distinct-people)
- [A Custom Source for a Join](#a-custom-source-for-a-join)
  - [Marking Late Writes](#marking-late-writes)
- [Runs and the Status](#runs-and-the-status)
- [Snapshots](#snapshots)
- [Choosing a Driver](#choosing-a-driver)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A dashboard that counts a large table on each request gets slower as the table grows. A rollup
keeps the totals of the table per UTC hour and per UTC day, so a read sums a few stored rows. The
`stats` module owns the rollups. You declare a rollup beside its table, and the module writes the
SQL that counts it. Generated Postgres triggers record each old hour that a late write changes, so
no product code marks a write by hand.

This page follows the `podcasts` project. It counts the plays of each show and the seconds
played, compares this week with the last one, and counts the distinct listeners per day.

## Adding the Module {#adding-the-module}

```bash
lw add stats
lw db diff stats
lw db migrate
```

`lw add` also adds `db`, which `stats` requires. The module adds six tables: `stats_buckets`,
`stats_days`, `stats_marks`, `stats_state`, `stats_person_days` and `stats_snapshots`.
[Migrations](migrations.md) shows the diff. The provider binds `STATS`, `SNAPSHOTS` and
`STATS_DRIVERS`.

The `analytics` and `audience` modules require `stats`, so a project with one of them has it
already.

## Declaring a Rollup {#declaring-a-rollup}

The `podcasts` project writes one row per play:

```ts
// packages/db/src/schema/plays.mts
import { col, table } from '@launchwrighthq/db';

export const plays = table('app', 'plays', {
  id: col.id(),
  tenantId: col.tenantId(),
  userId: col.text(),
  show: col.text(),
  country: col.text().nullable(),
  seconds: col.integer(),
  playedAt: col.timestamp(),
});
```

A table with `{ tenant: true }` works too: leave out the `tenantId` line. A run counts the rows of
every tenant, each under its own tenant. A read gives the rows of the `tenantId` that you pass.

`rollupOf(table, def)` declares a rollup over it. Keep the declaration beside the table:

```ts
// packages/db/src/stats/plays.mts
import { count, rollupOf, sum } from '@launchwrighthq/stats';
import { gte } from 'drizzle-orm';
import { plays } from '../schema/plays.mts';

export const playStats = rollupOf(plays, {
  key: 'plays',
  at: plays.playedAt,
  dims: { show: plays.show, country: plays.country },
  measures: {
    plays: count(),
    seconds: sum(plays.seconds),
    full: count({ where: gte(plays.seconds, 1800) }),
  },
  people: { listeners: { who: plays.userId, dims: ['show'] } },
});
```

`at` is a `timestamp with time zone` column. Its UTC hour is the bucket of a row, whatever the time
zone of the session. `where` keeps only some rows. `tenant` names the tenant column when the table
has no `tenantId` column.

A declared rollup reads one table. A column of another table in any field throws
`stats.rollup.foreign`, because the trigger of one table does not see a change to another. For a
join, write a [custom source](#a-custom-source-for-a-join). A table with no primary key throws
`stats.rollup.key`.

### Measures and Dims {#measures-and-dims}

| Part | Rule |
|---|---|
| `count({ where? })` | Adds 1 per row. |
| `sum(column, { where? })` | Adds an integer column. A column of another type throws `stats.rollup.sum`: store money in cents. |
| `dims` | Up to 4. A column, or SQL over the columns of the table. A null value counts under `''`. |
| `people` | Named person facts. `who` is the person column, and `dims` names up to 2 dims of the rollup. |

A rollup stores no minimum, maximum or average. For a ratio, read two sums and divide them.

The rollup has no version number. Its version is a hash of the SQL that the module writes, so a
new measure or a changed `where` counts the whole history again on the next run.

### Registering the Rollup {#registering-the-rollup}

Add each rollup with `addStatSource` in the `register` of a provider. The engine registers every
added source when it is built. Add it in `register`, not in `boot`: `lw stats` only registers
the providers, so a rollup that a `boot` adds gets no trigger migration. Keep that provider's
`requires` to `stats` and the modules of its tables.

```ts
import { provider } from '@launchwrighthq/kernel';
import { addStatSource } from '@launchwrighthq/stats';
import { playStats } from '@podcasts/db/stats/plays';

export const podcastStats = provider({
  name: 'podcast-stats',
  requires: ['stats'],
  register(app) {
    addStatSource(app, playStats);
  },
});
```

A second rollup with the same key throws `stats.source.duplicate`.

## The Trigger Migration {#the-trigger-migration}

Each declared rollup needs three triggers on its table, one each for insert, update and delete.
`lw stats triggers` registers the providers of `stats`, of each installed module that requires
`stats` and of the project, reads the rollups they add and writes the triggers as one
migration:

```bash
lw stats triggers
# wrote packages/db/migrations/0012_stats_triggers.sql
lw db migrate
```

A trigger marks only an hour that is older than the trailing window of the rollup. An insert into
the current hour costs one comparison and writes nothing. An update of a column that the rollup
does not read, such as a title, writes nothing either. A statement that changes many old rows
writes one mark per distinct hour. The triggers see every writer: a TS service, a Python job, a
raw SQL statement and a manual fix.

Run `lw stats triggers` again after each change to a declaration. With no change, it prints
`no trigger change`. A run refuses a rollup whose trigger is missing or old with
`stats.trigger.missing` or `stats.trigger.stale`, and the other sources still run. Add the check
to the gate of the project, so a forgotten migration fails before it lands:

```bash
lw stats triggers --check
# stats.triggers.pending: plays. Run lw stats triggers, then lw db migrate.
```

## Reading a Rollup {#reading-a-rollup}

`read(source, query)` answers one or more measures in one statement. `source` is the rollup or its
key. The types come from the declaration, so a wrong measure or dim name does not compile. A
window rounds to whole hours.

### A Tile With a Compare {#a-tile-with-a-compare}

A dashboard tile shows this week and the change against the last week. `compare: 'previous'`
reads the window of the same length before `from` in the same statement:

```ts
import { STATS } from '@launchwrighthq/stats';

const week = await app.get(STATS).read(playStats, {
  tenantId,
  measures: ['plays', 'seconds'],
  from: new Date('2026-12-07T00:00:00Z'),
  to: new Date('2026-12-14T00:00:00Z'),
  compare: 'previous',
});
// { asOf, current: [{ plays: 1840, seconds: 2210400 }], previous: [{ plays: 1610, seconds: 1903200 }] }
```

`compare` also takes `{ from, to }` for another window, such as the same week of last year.
`groupBy` splits the rows by dim, and `where` keeps the rows with given dim values:

```ts
await app.get(STATS).read(playStats, { tenantId, measures: ['plays'], from, to, groupBy: ['show'], where: { country: 'DE' } });
// { asOf, current: [{ show: 'tech-talk', plays: 412 }, { show: 'night-walk', plays: 96 }] }
```

`asOf` is the moment up to which the answer is exact. A read counts the stored totals of the
covered hours and the raw rows of the hours that no run covered yet, so it gives the right answer
before the first run too. It is only slower.

### A Series {#a-series}

`grain: 'hour'` or `grain: 'day'` gives one row per UTC hour or day of the window, with `at`:

```ts
const days = await app.get(STATS).read(playStats, { tenantId, measures: ['plays'], from, to, grain: 'day' });
// { asOf, current: [{ at: 2026-12-07T00:00:00Z, plays: 251 }, { at: 2026-12-08T00:00:00Z, plays: 274 }, ...] }
```

A day series reads one stored day row per group for each whole covered day. A year of days reads
365 rows per group.

### Distinct People {#distinct-people}

Daily listeners cannot come from a sum: a listener who plays two episodes counts once.
`people(source, query)` counts the distinct subjects of each fact. `from` and `to` are UTC
midnights, else the call throws `stats.people.range`:

```ts
const listeners = await app.get(STATS).people(playStats, {
  tenantId,
  facts: ['listeners'],
  from: new Date('2026-12-07T00:00:00Z'),
  to: new Date('2026-12-14T00:00:00Z'),
  groupBy: ['show'],
});
// { asOf, current: [{ show: 'tech-talk', listeners: 380 }, { show: 'night-walk', listeners: 71 }] }
```

The count is exact. When `auth` erases a user, the module erases the person rows of the user. When
two accounts merge, it moves the rows of the folded account onto the kept one.

## A Custom Source for a Join {#a-custom-source-for-a-join}

A cohort, a join or a fact that another table dates needs SQL by hand. `defineSource` takes the
projected rows of a window, built with `statRow`. The `podcasts` project counts the plays of
subscribed listeners by the plan of the subscription:

```ts
import { defineSource, statRow } from '@launchwrighthq/stats';
import { and, eq, gte, lt, min } from 'drizzle-orm';

export const subscriberPlays = defineSource({
  key: 'subscriber-plays',
  version: 1,
  dims: ['plan'],
  measures: ['plays'],
  rows: (db, w) =>
    db
      .select(statRow({ tenantId: plays.tenantId, at: plays.playedAt, measure: 'plays', dims: [subscriptions.plan] }))
      .from(plays)
      .innerJoin(subscriptions, eq(subscriptions.userId, plays.userId))
      .where(and(gte(plays.playedAt, w.from), lt(plays.playedAt, w.to))),
  first: async (db) => (await db.select({ at: min(plays.playedAt) }).from(plays))[0]?.at ?? null,
});

addStatSource(app, subscriberPlays); // in the register of a provider
```

A custom source answers through the same `read` and runs in the same job. Raise `version` when
`rows` changes meaning: the next run counts the whole history again. A `fingerprint()` that gives
a new string, such as a new exchange rate, does the same. A custom source always runs on the
`postgres` driver, because its SQL is Postgres SQL.

### Marking Late Writes {#marking-late-writes}

A custom source gets no trigger. Each run counts again the trailing 48 hours (`trailingHours`). A
write to an older hour needs a mark in the transaction of the write:

```ts
await app.get(STATS).markDirty('subscriber-plays', [play.playedAt], { tx });
```

For a writer too hot to mark, give `touched(db, since, until)`: SQL that answers the `hour` of
each fact that writes in `[since, until)` moved. The run asks it for the hours since the last run.

## Runs and the Status {#runs-and-the-status}

With the `queue` module, the job `stats.run` runs every source every 5 minutes, and the job
`stats.snapshots` refreshes the snapshots every minute. One replica runs each job. Change the
crons, or turn a job off with `null`:

```ts
stats: { cron: '*/10 * * * *', snapshotsCron: null },
```

A run counts again the trailing hours, the marked hours and one backfill step of `backfillDays`
(7) before the covered span, until it reaches the first row. A run over unchanged data writes no
row. One failed source does not stop the others: `runAll` then throws `stats.run.failed` with each
key.

`lw stats status` prints the last run, the rows, the time, the coverage and the trigger state of
each source. `lw stats run [key]` runs one source, or every source, in the terminal:

```bash
lw stats status
# key    kind      driver    last run                  rows  ms  complete  covered from              trigger  warnings
# plays  declared  postgres  2026-12-14T09:35:00.412Z  18    42  yes       2026-01-03T07:00:00.000Z  ok       0
```

A dim with more than `stats.maxDimValues` (1000) distinct values in one hour adds a warning. A
person id in a dim makes the totals as large as the raw table: move it to `people`.

> [!WARNING]
> A sweep that deletes old raw rows also deletes their history from a later recount. Set
> `retainedDays` on the rollup to the days that the sweep keeps. The totals before that cut then
> stay through a new version, and the backfill stops at the cut.

## Snapshots {#snapshots}

Some answers have no total, such as the top shows of the week. `SNAPSHOTS` stores them in
`stats_snapshots`, and the job `stats.snapshots` computes the due ones:

```ts
import { SNAPSHOTS } from '@launchwrighthq/stats';

const snapshots = app.get(SNAPSHOTS);
snapshots.register({
  key: 'top-shows',
  ranges: ['day', 'week'],
  everyMs: 3_600_000,
  compute: async (range) => topShows(range),
});
const { value, computedAt } = await snapshots.get('top-shows', 'day');
```

`get` gives the stored value, or one computed now. `read` gives null when the value is older than
three cadences. `topShows` is a function of the `podcasts` project.

## Choosing a Driver {#choosing-a-driver}

The storage driver decides where the totals of a declared rollup live. The triggers, the marks and
the run stay on Postgres for every driver.

| Driver | Use |
|---|---|
| `postgres` | The default. The totals live in the tables of the module. |
| `fake` | Unit tests. The rows live in memory. A deployed environment refuses it with `kernel.driver.local`. |

```ts
stats: { driver: 'postgres' },
```

A declared rollup may name its own driver with `driver`. A ClickHouse driver, self-hosted or
managed, is planned and not built yet. It fits the same contract, so a move to it changes no
declaration and no read. A driver of your own implements `StatsDriver`, runs the contract suite and
registers with `app.get(STATS_DRIVERS).extend(name, factory)`.

## Testing {#testing}

A test boots the provider on PGlite, creates the tables and installs the trigger SQL of the rollup:

```ts
import { DB, dbProvider, STATEMENT_BREAKPOINT } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { createApp } from '@launchwrighthq/kernel';
import { STATS, statsProvider, statsTables } from '@launchwrighthq/stats';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { plays } from '../../src/schema/plays.mts';
import { playStats } from '../../src/stats/plays.mts';

it('counts the plays of each show', async () => {
  const app = createApp({ providers: [dbProvider, statsProvider], config: { db: { driver: 'pglite' } } });
  await app.boot();
  const db = app.get(DB);
  await createTables(db, [...statsTables, plays]);
  for (const statement of playStats.triggerSql(db).install.split(STATEMENT_BREAKPOINT)) await db.execute(sql.raw(statement));
  const stats = app.get(STATS);
  stats.register(playStats);

  const at = new Date(Date.now() - 3 * 3_600_000);
  await db.insert(plays).values([
    { tenantId: TENANT, userId: 'u1', show: 'tech-talk', seconds: 1800, playedAt: at },
    { tenantId: TENANT, userId: 'u2', show: 'tech-talk', seconds: 600, playedAt: at },
  ]);
  await stats.run('plays');

  const day = { tenantId: TENANT, measures: ['plays', 'seconds'] as const, from: new Date(Date.now() - 86_400_000), to: new Date() };
  expect((await stats.read(playStats, day)).current).toEqual([{ plays: 2, seconds: 2400 }]);
  await app.shutdown();
});
```

`TENANT` is a tenant id of the test. `statsContract` of `@launchwrighthq/stats/testing` is the
contract suite of a storage driver. `fake` and `postgres` run it, and a driver of your own runs it
too:

```ts
import { runContract } from '@launchwrighthq/kernel/testing';
import { statsContract } from '@launchwrighthq/stats/testing';

runContract(statsContract, () => new MyStatsDriver());
```

## Reference {#reference}

- [Module stats](../reference/modules/stats.md): the config keys, the exports and the tables.
- [Migrations](migrations.md): `lw db diff`, `lw db create` and `lw db migrate`.
- [Analytics](../payments-growth/analytics.md): `eventRollup`, a declared rollup over the tracked
  events.
- [Soft Delete and Erasure](soft-delete-erasure.md#user-data-hooks): the hooks that erase the
  person rows.
