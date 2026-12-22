---
title: Models and Repositories
sources:
  - modules/db/README.md
  - modules/db/ts/src/tokens.mts
  - modules/db/ts/src/provider.mts
  - modules/db/ts/src/services/tenant.mts
  - modules/db/ts/src/services/tenant-context.mts
  - modules/db/ts/src/services/table.mts
  - modules/db/ts/src/services/page.mts
  - modules/db/ts/src/testing/index.mts
  - modules/db/ts/src/testing/test-db.mts
  - modules/auth/ts/src/services/users.mts
  - modules/auth/ts/src/provider.mts
  - modules/auth/ts/src/tokens.mts
  - playground/apps/api/src/modules/notes/index.mts
  - playground/apps/api/src/modules/notes/services/notes.mts
  - playground/apps/api/src/providers/app.provider.mts
synced:
  commit: 1eb258545
  hash: sha256:ac11f4d9e647eed57a663e9200adaf1ae20a2175535974c35004b54f4383e003
---

# Models and Repositories

- [Introduction](#introduction)
- [Reading Rows](#reading-rows)
  - [The Scoped Query](#the-scoped-query)
  - [Row Types](#row-types)
  - [Paging Rows](#paging-rows)
- [Writing a Repository](#writing-a-repository)
  - [Binding a Repository](#binding-a-repository)
  - [Using a Repository in a Route](#using-a-repository-in-a-route)
- [Extending a Module Repository](#extending-a-module-repository)
  - [Reading an Extension Column](#reading-an-extension-column)
  - [Rebinding the Token](#rebinding-the-token)
- [Testing](#testing)
  - [Testing Tenant Isolation](#testing-tenant-isolation)
  - [Real Postgres and Committed Writes](#real-postgres-and-committed-writes)
- [Reference](#reference)

## Introduction {#introduction}

Drizzle has no active-record models. A table is a plain object, and a row is a plain object that
`$inferSelect` types. The model layer of a Launchwright project is a repository: a class that holds
the queries of one table or one group of tables. The container binds the class under a token.

The database client adds the tenant to each query on a table with `tenant: true`, so a repository of
such a table holds no tenant code. For the framework tables, `scopedQuery` adds the filter. This page writes an `EpisodeRepository` for the `podcasts` project, binds it and uses it in
a route. It then extends the `UserRepository` of the `auth` module with a method that reads an
extension column.

## Reading Rows {#reading-rows}

### The Scoped Query {#the-scoped-query}

Read a table with `tenant: true`, such as `episodes`, with plain Drizzle queries. The client adds
the tenant, as [Queries on a Tenant Table](tables-tenancy.md#queries-on-a-tenant-table) shows.

The framework tables declare `tenant_id` without the option, so the client does not filter them.
`scopedQuery(db, table, scope?)` gives the queries of such a table. Each query filters on the tenant
of the scope. A missing scope throws `db.tenant.missing` when you call `scopedQuery`, before any query
runs:

```ts
import { eq } from 'drizzle-orm';
import { users } from '@launchwrighthq/auth';
import { scopedQuery, TENANT_SCOPE } from '@launchwrighthq/db';

const query = scopedQuery(db, users, ctx.get(TENANT_SCOPE));

const ann = await query.first(eq(users.email, 'ann@example.com'));
```

The result has these methods:

| Method | What it does |
|---|---|
| `select(...conditions)` | The rows of the tenant that match every condition. |
| `first(...conditions)` | The first matching row, or `undefined`. |
| `count(...conditions)` | The number of matching rows. |
| `insert(rows)` | Inserts one row or an array of rows with `tenantId` set from the scope. |
| `update(values, ...conditions)` | Updates the rows of the tenant. A change of `tenantId` throws `db.tenant.mismatch`. |
| `delete(...conditions)` | Deletes the matching rows of the tenant. |
| `where(...conditions)` | The tenant filter AND each condition, for a query that you build yourself. |

`insert`, `update` and `delete` give the changed rows. A row or a change for another tenant throws
`db.tenant.mismatch`. For a table without `tenant_id`, `scopedQuery` does not use the scope. On a
table with `tenant: true`, the scope must be the ambient tenant, else the query throws
`db.tenant.mismatch`. With no ambient tenant, the query runs in the tenant of the scope.

Use `where` for a query that `ScopedQuery` does not cover, such as a join:

```ts
const matching = await db
  .select()
  .from(users)
  .where(query.where(eq(users.email, 'ann@example.com')));
```

### Row Types {#row-types}

A row is typed by Drizzle. Use `$inferSelect` and `$inferInsert` for the types of a table:

```ts
export type Episode = typeof episodes.$inferSelect;
export type NewEpisode = typeof episodes.$inferInsert;
```

### Paging Rows {#paging-rows}

A list reads one page at a time. `page` counts from 1, and `pageSize` runs from 1 to 200 (default
25). `paged(query, page, limits?)` adds the limit and the offset of that page to a Drizzle select:

```ts
import { desc } from 'drizzle-orm';
import { type PageQuery, paged } from '@launchwrighthq/db';

function latest(page: Partial<PageQuery>) {
  return paged(db.select().from(episodes).orderBy(desc(episodes.createdAt)), page);
}
```

A page below 1 or a page size outside the limit throws `db.page.invalid`. `limits` sets `max` and
`size` (the default page size) for one list. `pageWindow(page, limits?)` gives the `limit` and the
`offset` without a query. A list endpoint spreads `pageInput(limits?).shape` into its input
schema. The framework lists take the same `page` and `pageSize`, for example
`UserRepository.page(tenantId, { q, page, pageSize })` of `auth`. Its `q` goes through
`searchWhere` of `@launchwrighthq/db`, and `where` and `matches` add the conditions of the
named list filters. A module below `auth` adds the users that its own data finds, such as a
Telegram handle, with `app.get(USER_SEARCH).addSearch(hook)` of `@launchwrighthq/db`.

A list that also gives the count of every match returns `Paged<T>`: `{ rows, total }`. A keyset
list that pages after the last row passes a cursor. `encodeCursor(parts)` gives the cursor text of
the key parts of that row, and `decodeCursor(text)` gives the parts back. A text that is not a
cursor throws `db.page.cursor`.

```ts
import { decodeCursor, encodeCursor, type Paged } from '@launchwrighthq/db';

const next = encodeCursor([last.createdAt.toISOString(), last.id]);
const [createdAt, id] = decodeCursor(next);
```

A purge deletes in chunks, so no statement holds its locks for the whole table.
`deleteInChunks(db, table, key, where, { chunk })` deletes at most `chunk` rows per statement until
a statement deletes fewer. The default is `db.deleteChunk` of the config (1,000), which each `Db`
carries. `runInChunks(step, { chunk })` runs the same loop with a
step of your own, such as a raw SQL delete that returns its row count.

## Writing a Repository {#writing-a-repository}

A repository takes the `Db` in its constructor. The `episodes` table has `tenant: true`, so each
method reads and writes the rows of the ambient tenant, and no method takes a `tenantId`. The
repository is a private file of the domain module
`episodes`:

```ts
// apps/api/src/modules/episodes/services/episodes.mts
import { desc, eq, isNotNull } from 'drizzle-orm';
import type { Db } from '@launchwrighthq/db';
import { token } from '@launchwrighthq/kernel';
import { episodes, type NewEpisode } from '@podcasts/db/schema/episodes';

export class EpisodeRepository {
  constructor(protected readonly db: Db) {}

  async find(id: string) {
    const [row] = await this.db.select().from(episodes).where(eq(episodes.id, id));
    return row;
  }

  published() {
    return this.db
      .select()
      .from(episodes)
      .where(isNotNull(episodes.publishedAt))
      .orderBy(desc(episodes.publishedAt));
  }

  async create(input: NewEpisode) {
    const [row] = await this.db.insert(episodes).values(input).returning();
    return row;
  }

  publish(id: string) {
    return this.db.update(episodes).set({ publishedAt: new Date() }).where(eq(episodes.id, id)).returning();
  }
}

export const EPISODES = token<EpisodeRepository>('podcasts.episodes');
```

`protected` fields let a project extend the class later without a framework edit. The entry file
of the module exports the class and the token, so other code never imports the private file:

```ts
// apps/api/src/modules/episodes/index.mts
export { EPISODES, EpisodeRepository } from './services/episodes.mts';
```

### Binding a Repository {#binding-a-repository}

A provider of the project binds the class. The repository holds no tenant, so one instance serves
every request and job, and the binding is a `singleton`. The
[Providers](../architecture/providers.md) page explains the provider shape:

```ts
// apps/api/src/providers/podcasts.provider.mts
import { DB } from '@launchwrighthq/db';
import { provider } from '@launchwrighthq/kernel';
import { EPISODES, EpisodeRepository } from '../modules/episodes/index.mts';

export default provider({
  name: 'podcasts',
  requires: ['kernel', 'db'],
  register(app) {
    app.singleton(EPISODES, (c) => new EpisodeRepository(c.get(DB)));
  },
});
```

[Tenancy](../security/tenancy.md) explains how a request gets its tenant. The queue worker sets the
tenant of each job. With `defaultTenant: true`, the queries run in the default tenant.

A repository that reads a framework table with `scopedQuery` takes the scope too. Bind it with
`app.scoped(TOKEN, (c) => new UserReport(c.get(DB), c.get(TENANT_SCOPE)))`, so each request or job
gets the scope of its own tenant.

### Using a Repository in a Route {#using-a-repository-in-a-route}

A route reads the repository from the request context and calls a method. The route holds no
SQL, as [Routing](../basics/routing.md) explains. The playground notes route follows the same
pattern with the functions of its `notes` module: `notesOf(db)` and `writeNote(db, title)`:

```ts
const repository = ctx.get(EPISODES);
const pilot = await repository.create({ title: 'Pilot' });
```

## Extending a Module Repository {#extending-a-module-repository}

A framework module binds its repository under a token, for example `USERS` of `auth`, and builds the
class in its own provider. A project extends the class and rebinds the token. Framework code that
reads `USERS` then gets your class. [Kernel and Container](../architecture/kernel-container.md)
explains bindings.

### Reading an Extension Column {#reading-an-extension-column}

`appUsers` from [Tables and Tenancy](tables-tenancy.md#extending-a-framework-table) has the
column `favoriteShow`. The module class does not know it. A subclass adds a method that reads it
through `appUsers`. Methods of `UserRepository` take the tenant id as an argument, so the new method
does the same:

```ts
// apps/api/src/modules/users/services/podcast-users.mts
import { eq } from 'drizzle-orm';
import { scopedQuery, tenantScope } from '@launchwrighthq/db';
import { UserRepository } from '@launchwrighthq/auth';
import { appUsers } from '@podcasts/db/extend/auth';

export class PodcastUsers extends UserRepository {
  async favoriteShow(tenantId: string, id: string): Promise<string | null | undefined> {
    const row = await scopedQuery(this.db, appUsers, tenantScope(tenantId)).first(eq(appUsers.id, id));
    return row?.favoriteShow;
  }
}
```

### Rebinding the Token {#rebinding-the-token}

The `app` provider of the project rebinds `USERS`. `UserRepository` takes the `Db`, a clock and the
flag `onePerProvider`. The flag is `true` by default, and the module sets it from
`auth.identities.onePerProvider`:

```ts
// apps/api/src/providers/app.provider.mts
import { USERS } from '@launchwrighthq/auth';
import { DB } from '@launchwrighthq/db';
import { CLOCK, provider } from '@launchwrighthq/kernel';
import { PodcastUsers } from '../modules/users/index.mts';

export default provider({
  name: 'app',
  requires: ['kernel', 'db', 'auth'],
  register(app) {
    app.singleton(USERS, (c) => new PodcastUsers(c.get(DB), c.get(CLOCK)));
  },
});
```

> [!NOTE]
> If your project sets `auth.identities.onePerProvider` to `false`, pass `false` as the third
> argument of the constructor. The module provider reads the key. Your factory does not.

## Testing {#testing}

`@launchwrighthq/db/testing` gives test databases. `createTestDb(tables)` opens an in-memory PGlite
database and creates the tables that you pass. Close the database after each test. `asTenant` gives
the test its tenant. A test in the tier mirror of the module may import its private files:

```ts
// apps/api/tests/unit/modules/episodes/services/episodes.test.mts
import { afterEach, describe, expect, it } from 'vitest';
import { asTenant, type Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { episodes } from '@podcasts/db/schema/episodes';
import { EpisodeRepository } from '../../../../../src/modules/episodes/services/episodes.mts';

const A = '0190f0f0-0000-7000-8000-00000000000a';

let db: Db | undefined;
afterEach(async () => {
  await db?.close();
  db = undefined;
});

describe('EpisodeRepository', () => {
  it('creates an episode that find reads back', async () => {
    db = await createTestDb([episodes]);
    const repository = new EpisodeRepository(db);
    await asTenant(A, async () => {
      const created = await repository.create({ title: 'Pilot' });
      expect(await repository.find(created!.id)).toMatchObject({ title: 'Pilot' });
    });
  });
});
```

For tests that run the real migrations, use `testDb({ migrations })` from the same module. It loads
a snapshot per test file and rolls back each test. [Test Tiers](../testing/test-tiers.md) explains
which tier a database test belongs to.

### Testing Tenant Isolation {#testing-tenant-isolation}

A repository test writes rows for two tenants and reads from one:

```ts
it('reads only the episodes of its own tenant', async () => {
  const B = '0190f0f0-0000-7000-8000-00000000000b';
  db = await createTestDb([episodes]);
  const repository = new EpisodeRepository(db);
  const publishedAt = new Date();
  await asTenant(A, () => repository.create({ title: 'Pilot', publishedAt }));
  await asTenant(B, () => repository.create({ title: 'Other', publishedAt }));
  const rows = await asTenant(A, async () => repository.published());
  expect(rows.map((row) => row.title)).toEqual(['Pilot']);
});
```

`tenantIsolation` checks every tenant table and GET route of a project in one call. See
[Proving Isolation](../security/tenancy.md#proving-isolation).

### Real Postgres and Committed Writes {#real-postgres-and-committed-writes}

PGlite cannot do every job. A test that needs two connections at once, concurrent transactions such
as `SKIP LOCKED` and advisory locks, `LISTEN` and `NOTIFY`, or an extension that PGlite lacks,
runs on the test Postgres. `lw test` starts it and sets `LW_TEST_DATABASE_URL`. Without that
variable, the test fails with `testing.services`. Add `driver: 'pg'` to `testDb`:

```ts
const database = await testDb({ migrations: 'packages/db/migrations', driver: 'pg' });
```

The test still runs in a transaction that rolls back. `committedDb({ migrations })` is for code
that opens its own connection and so cannot see an uncommitted row. It gives `db`, whose writes
commit, and `url`, the URL of the worker database. Each test worker has its own database, and
`lw test` gives each run of a checkout its own lane, so two runs at once never share a database.
Before each test, it truncates the tables that
hold rows and resets the sequences that tests used. `truncateFilled(db)` does the same on demand:

```ts
import { committedDb } from '@launchwrighthq/db/testing';

const committed = await committedDb({ migrations: 'packages/db/migrations' });
```

Use `committed.url` as the database URL of the code under test. `createTables(db, tables)` creates
the tables of a list in an open `Db`, for a test that builds its own schema.

## Reference {#reference}

- [Module db](../reference/modules/db.md): the exports of `scopedQuery`, `tenantScope` and the testing helpers.
- [Tables and Tenancy](tables-tenancy.md): the tables and the tenant column.
- [Python Access](python-access.md): the same tenant filter in Python.
- [Module auth](../reference/modules/auth.md): the `USERS` token and `UserRepository`.
- [Authentication](../security/authentication.md): the users of a project.
