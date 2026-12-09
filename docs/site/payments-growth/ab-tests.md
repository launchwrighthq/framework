---
title: A/B Tests
sources:
  - modules/abtests/README.md
  - modules/abtests/env.toml
  - modules/abtests/module.toml
  - modules/abtests/ts/src/config.mts
  - modules/abtests/ts/src/provider.mts
  - modules/abtests/ts/src/tokens.mts
  - modules/abtests/ts/src/permissions.mts
  - modules/abtests/ts/src/routes.mts
  - modules/abtests/ts/src/schema.mts
  - modules/abtests/ts/src/http/abtests.mts
  - modules/abtests/ts/src/services/abtests.mts
  - modules/abtests/ts/src/services/catalog.mts
  - modules/kernel/ts/src/services/intervals.mts
  - modules/abtests/ts/src/services/fold.mts
  - modules/abtests/ts/src/jobs/prune.job.mts
  - modules/abtests/ts/src/console/index.mts
  - modules/abtests/ts/src/console/http/abtests.mts
  - modules/abtests/ts/src/console/services/pages.mts
  - modules/abtests/ts/src/client/index.mts
  - modules/abtests/ts/src/client/services/store.mts
  - modules/abtests/ts/src/client/services/solid.tsx
  - modules/abtests/ts/src/client/services/react.tsx
  - modules/abtests/ts/src/testing/index.mts
synced:
  commit: 3918d7d8d
  hash: sha256:8e3196a85b178adabb7f7959e470792871c08f5af3fcfdc21c8e5122e4bcd2cb
---

# A/B Tests

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Declaring a Test](#declaring-a-test)
  - [Groups and Actions](#groups-and-actions)
  - [Goals](#goals)
  - [Registering the Catalog](#registering-the-catalog)
- [Splitting Traffic](#splitting-traffic)
- [How a Group Is Picked](#how-a-group-is-picked)
  - [Proofs](#proofs)
  - [Picking Outside the App](#picking-outside-the-app)
- [Mounting the Routes](#mounting-the-routes)
- [Using Tests in the Client](#using-tests-in-the-client)
- [Reading Results](#reading-results)
- [Console Pages](#console-pages)
- [Accounts and Cleanup](#accounts-and-cleanup)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `abtests` module runs A/B tests. You declare each test in code. The split between the groups is
a config value, so an operator starts, stops or changes a test without a deploy. The server picks
the group of a person and signs it, so the client cannot choose. The module saves exposures and
actions of users and visitors, and reports results with Wilson and Newcombe intervals. This page
tests the hero of the `podcasts` home page: a plain button against a bold button, with click and
subscribe as the actions.

## Adding the Module {#adding-the-module}

Add the module to the project:

```bash
lw add abtests
```

`lw add` also adds `db`, `http`, `rbac`, `config` and `auth`, which `abtests` requires. For each added
module it writes an entry in `modules` of `launchwright.config.ts`, adds the packages to `package.json`,
merges the env keys into `env.toml` and `.env.example`, and runs the package install. The module
needs one secret, `ABTESTS_SECRET`: 32 characters or more, required, kept in the secret store. Set
it in the config section:

```ts
modules: {
  // ...
  abtests: { secret: process.env['ABTESTS_SECRET'] ?? '' },
},
```

The secret signs the group proofs. A secret that is too short fails the boot. The module adds the
table `abtests_events`, so run `lw db diff` for the migration, as
[Migrations](../database/migrations.md) shows. Other keys of the section are `proofTtlMs` (7 days),
`surfaces` (`['web']`), `keepDays` (180) and `pruneCron`.

## Declaring a Test {#declaring-a-test}

`defineAbtest(name, spec)` declares one test. A name is lower case words of letters, digits and `_`,
joined by `.`. `summary` is one line for the console:

```ts
import { defineAbtest } from '@launchwrighthq/abtests';

export const hero = defineAbtest('home.hero', {
  groups: ['plain', 'bold'],
  actions: ['click', 'subscribe'],
  goals: [{ name: 'clicked', action: 'click' }],
  summary: 'The hero of the home page',
});
```

A bad definition throws `abtests.test.invalid` with the reason: a bad name, fewer than two groups, a
group or action that appears twice, or a goal that names an action the test does not list.

### Groups and Actions {#groups-and-actions}

A test has two groups or more. The first group is the control: the group that every person gets
while the test is off. A group and an action are lower case letters, digits, `_` and `-`, at most 32
characters. An action is something a person does under the test, such as pressing a button.

### Goals {#goals}

A goal turns the data into a rate. An action goal counts the people who did the action under the
test, as `clicked` does above. A query goal counts the people for whom a product table holds a fact
in a time window after their first exposure. It is an SQL predicate that reads the `GoalScope`
(`tenantId`, `userId`, `visitorId`, `firstAt`, `until`). The `podcasts` project asks who paid within
7 days:

```ts
import { sql } from 'drizzle-orm';

goals: [
  { name: 'clicked', action: 'click' },
  {
    name: 'paid_7d',
    windowMs: 7 * 86_400_000,
    reached: (s) => sql`exists (
      select 1 from payments_orders o
      where o.tenant_id = ${s.tenantId} and o.subject_type = 'user'
        and o.subject_id = ${s.userId}::text and o.paid_at between ${s.firstAt} and ${s.until}
    )`,
  },
],
```

A visitor has no `userId`, so a visitor never reaches `paid_7d` until a sign-in moves the exposures
to the user. [Payments](payments.md) describes the `payments_orders` table.

### Registering the Catalog {#registering-the-catalog}

`defineAbtests(...tests)` builds the catalog of the project. Bind it as `ABTEST_CATALOG`. Merge
the registry of the catalog into the config registry of the project, so each split is a config key:

```ts
import { ABTEST_CATALOG, defineAbtests } from '@launchwrighthq/abtests';
import { CONFIG_REGISTRY, mergeConfigRegistries } from '@launchwrighthq/config';
import { provider } from '@launchwrighthq/kernel';
import { hero } from './abtests.mts';
import { productConfig } from './config-registry.mts';

const tests = defineAbtests(hero);

export const podcastsProvider = provider({
  name: 'podcasts',
  requires: ['db'],
  register(app) {
    app.instance(ABTEST_CATALOG, tests);
    app.instance(CONFIG_REGISTRY, mergeConfigRegistries(productConfig, tests.registry));
  },
});
```

If `CONFIG_REGISTRY` lacks the key of a test, the boot fails with `abtests.config` and names the key.
`productConfig` is the registry that the project already has. See
[Providers](../architecture/providers.md) for where to register.

## Splitting Traffic {#splitting-traffic}

The split of a test is the config key `abtests.<name>`, here `abtests.home.hero`. Its value is
`{ enabled, weights }`. `weights` has one integer from 0 to 100 for each group, and they add up to
100. The default is off, with even weights. `evenWeights(groups)` gives that default, and
`splitSchema(groups)` is the zod schema that checks a value.

The key has the scope `tenant`: a row of a tenant overrides the global row for the people of that
tenant. `writeSplit` writes the row through the `config` module, so the change has an audit row with
the actor and the reason:

```ts
await app.get(ABTESTS).writeSplit(
  'home.hero',
  { enabled: true, weights: { plain: 50, bold: 50 } },
  'admin:ann',
  'start the hero test',
);
```

Pass a tenant id as the last argument to write the row of one tenant. A weight set that does not
name exactly the groups, or does not add up to 100, throws `abtests.split.invalid`.

## How a Group Is Picked {#how-a-group-is-picked}

The subject of a test is the signed-in user, else the visitor of the `auth` visitor cookie. While a
test is off, every subject gets the control. While it is on, `groupFor(test, subjectId, tenantId)`
picks a group with `pickWeighted` of `config` over the text `<test>:<subject id>`. The pick reads
no row and writes no row. The same id always gets the same group for the same weights.

A person who has an exposure keeps the group of the first exposure. So a change of the split does not
move a person who saw the test, and the group of a visitor carries over to the user at sign-in.

### Proofs {#proofs}

The launch answer is `{ groups, proofs }`. `groups` holds the group of each test that is on.
`proofs` holds a proof for every test. A proof is `<expiry seconds>.<mac>`, an HMAC-SHA256 over the
test, the subject, the group and the expiry, with a key derived from `abtests.secret`. It is valid for
`proofTtlMs`. The check uses `safeEqual`.

A client that names a group in an exposure must send the proof of that group. A wrong or expired
proof gives 403 `abtests.proof.invalid` and no row. `proven(test, subjectId, group, proof)` runs the
same check in your code.

### Picking Outside the App {#picking-outside-the-app}

A sender outside the app, such as a mail campaign, needs the group of one person. `groupOf(test,
subject)` gives the group that the launch answer gives that subject, with the split of the tenant of
the subject:

```ts
const group = await app.get(ABTESTS).groupOf('home.hero', { tenantId, userId });
```

When the `modals` package is present, boot also binds its token `MODALS_PROOF_CHECK` to `proven`, so a
modal keeps the A/B group of its record only with a valid proof.

## Mounting the Routes {#mounting-the-routes}

`abtestsRoutes` holds two routes under `/v1/abtests`. Mount it with the other tables, as
[Routing](../basics/routing.md#mounting-the-route-tables) shows:

```ts
import { abtestsRoutes } from '@launchwrighthq/abtests';
import { buildHonoApp } from '@launchwrighthq/http';

const hono = buildHonoApp(app, [table, abtestsRoutes]);
```

| Route | Id | Does |
|---|---|---|
| `GET /v1/abtests/launch` | `launch` | Gives `{ groups, proofs }` for the session user or the visitor. A request with neither gets a new visitor cookie. The answer has `Cache-Control: no-store`. |
| `POST /v1/abtests/events` | `events` | Saves one exposure or one action. It allows 30 requests a minute and 4 KB. The answer is always `{ ok: true }`. |

The event body is `{ kind: 'exposed', exposureId, test, surface, group?, proof?, subjectRef? }` or
`{ kind: 'action', exposureId, test, surface, action }`. An exposure without a group gets the group
of the server. A second post of one exposure id saves nothing. An action takes the group of the
exposure row of the same subject and test, never from the client. A second press of one action under
one exposure saves nothing. The route refuses with these codes:

| Code | Status | When |
|---|---|---|
| `abtests.proof.invalid` | 403 | An exposure names a group with a bad or expired proof. |
| `abtests.test.unknown` | 400 | The test is not in the catalog. |
| `abtests.action.unknown` | 400 | The test lists no such action. |
| `abtests.surface.unknown` | 400 | The surface is not in `surfaces`. |
| `abtests.input.invalid` | 400 | The body fails its schema. |

## Using Tests in the Client {#using-tests-in-the-client}

`createAbtests` of `@launchwrighthq/abtests/client` is the client core. It never picks a group. It
reads the launch answer, posts exposures and actions, and keeps the last groups for painting only.
`controls` names the control group of each test:

```ts
import { createAbtests } from '@launchwrighthq/abtests/client';

export const abtests = createAbtests({
  surface: 'web',
  controls: { 'home.hero': 'plain' },
  post: (body) => api.post('/v1/abtests/events', body, { keepalive: true }),
  load: () => api.get('/v1/abtests/launch'),
});
void abtests.refresh();
```

The Solid adapter is `@launchwrighthq/abtests/client/solid`. The React adapter,
`@launchwrighthq/abtests/client/react`, has the same names. `<ABTest>` paints the variant of the
group, and `useABTest` gives the group and the `act` call:

```tsx
import { ABTest, AbtestsProvider, useABTest } from '@launchwrighthq/abtests/client/solid';

function Home(props: { userId: string | null }) {
  return (
    <AbtestsProvider client={abtests} subject={props.userId}>
      <ABTest name="home.hero" variants={{ plain: () => <Plain />, bold: () => <Bold /> }} />
    </AbtestsProvider>
  );
}

function HeroButton() {
  const hero = useABTest('home.hero');
  return <button onClick={() => hero.act('click')}>Start</button>;
}
```

`<ABTest>` paints the group that it knows: the group of the launch answer, or the group that this
browser remembers in `localStorage` under `lw.abtests.groups`. Before the launch answer it paints
the remembered group or nothing, and it never paints the control as a guess. It exposes the test once
when it mounts, or on each rising edge of its `active` prop. While its exposure is current it holds
the group, so a refresh does not swap the screen.

`act(action)` posts under the latest exposure of the test. Without an exposure it posts nothing. A
failed post goes to `onError`, which warns by default, and never rejects into the app. The proofs sign
one subject, so call `refresh()` at sign-in, sign-out and an account switch.
`<AbtestsProvider subject={...}>` calls it when `subject` changes. At sign-out call `forget()` to
clear the remembered groups.

## Reading Results {#reading-results}

`results(test, options)` counts people, not shows. A person counts in the group of their first
exposure in the range. A later exposure in another group counts nowhere:

```ts
const results = await app.get(ABTESTS).results('home.hero', { tenantId, from, to });
```

`from` and `to` are optional. The answer has `groups` and `goals`:

| Field | Holds |
|---|---|
| `groups[].exposed` | People whose first exposure in the range was in this group. |
| `groups[].impressions` | Their exposures in this group. |
| `groups[].actions` | People per action. |
| `goals[].groups[].reached`, `rate` | People who reached the goal, and the share of the exposed. |
| `goals[].groups[].interval` | The 95 % Wilson interval of the rate, with `low` and `high`. |
| `goals[].groups[].difference` | For each group after the first: the rate minus the control, with the Newcombe interval. Null for the control. |
| `goals[].stillOpen` | People whose goal window had not closed at the end of the range. |

The interval of the difference uses the hybrid score method of Newcombe (1998, method 10). When the
interval holds 0, the data do not show a difference yet. `wilson(reached, exposed)` and
`newcombe(a, b)` are exported for your own reports. They come from `@launchwrighthq/kernel`, and
[Lab](../digging-deeper/lab.md) uses them for the results of a question.

## Console Pages {#console-pages}

`abtestsConsole` of `@launchwrighthq/abtests/console` adds three endpoints to the console:

| Route id | Method and path | Permission |
|---|---|---|
| `console.abtests.list` | `GET /v1/console/abtests` | `abtests.read` |
| `console.abtests.results` | `GET /v1/console/abtests/:name` | `abtests.read` |
| `console.abtests.split` | `PUT /v1/console/abtests/:name` | `abtests.write` |

The list shows every test, also a test that is off, with its split and the people exposed. The
results endpoint takes the query `from` and `to`. The split body is `{ enabled, weights, reason,
scope? }`. The write goes through `writeSplit`, so the audit log keeps the reason. With `scope:
'tenant'` it writes the row of the tenant of the actor. The default scope `global` writes the row
that every tenant reads, and it needs `abtests.write` through a global role. A leaf from the role of
one tenant gets 403 `abtests.write.global`.

```ts
import { abtestsConsole } from '@launchwrighthq/abtests/console';

const consoleTable = consoleRoutes(app, { extensions: [abtestsConsole] });
```

`ABTESTS_PAGES` of `@launchwrighthq/abtests/console/react` is the page `/abtests`: the list, the
split editor and the results. Add it to the pages of `ConsoleApp`. See
[Console Pages](../basics/console-pages.md).

## Accounts and Cleanup {#accounts-and-cleanup}

Boot registers the fold hook of `abtests`. When a merge brings together two users who saw two groups
of one test, it keeps the earlier exposure: the rows of the user with the later first exposure go.
Then every row of the folded user moves to the kept user. A sign-in moves the exposures and
actions of the visitor to the user.

The job `abtests.prune` deletes the rows older than `keepDays`. With the `queue` module, the
provider schedules it on `pruneCron` (`41 3 * * *`). A null `pruneCron` turns the schedule off.
`prune(keepDays)` runs the same delete.

## Testing {#testing}

A test of the definition needs no app. This test checks the `home.hero` test of `podcasts`: it makes
a config key, refuses a bad split and a bad definition, and reads a Wilson interval:

```ts
import { defineAbtest, defineAbtests, splitSchema, wilson } from '@launchwrighthq/abtests';
import { describe, expect, it } from 'vitest';

const hero = defineAbtest('home.hero', {
  groups: ['plain', 'bold'],
  actions: ['click', 'subscribe'],
  goals: [{ name: 'clicked', action: 'click' }],
  summary: 'The hero of the home page',
});

describe('home.hero definition', () => {
  it('adds a config key for the split', () => {
    const catalog = defineAbtests(hero);
    expect(catalog.registry.has('abtests.home.hero')).toBe(true);
  });

  it('refuses weights that do not add up to 100', () => {
    const schema = splitSchema(['plain', 'bold']);
    expect(schema.safeParse({ enabled: true, weights: { plain: 60, bold: 60 } }).success).toBe(false);
    expect(schema.safeParse({ enabled: true, weights: { plain: 70, bold: 30 } }).success).toBe(true);
  });

  it('gives a Wilson interval around the rate', () => {
    const { low, high } = wilson(30, 100);
    expect(low).toBeLessThan(0.3);
    expect(high).toBeGreaterThan(0.3);
  });

  it('refuses a definition with one group', () => {
    expect(() => defineAbtest('home.x', { groups: ['a'] as never, summary: 's' })).toThrow(/two groups/);
  });
});
```

The results test needs a booted app. The app has the providers that `abtests` requires: `db`,
`rbac`, `config` and `auth`. `auth` needs `mail`, `cache`, `secrets` and `audit`. The project
provider binds the catalog and creates the tables. `insertAbtestEvents` of
`@launchwrighthq/abtests/testing` writes exposure rows, so the test reads results without HTTP:

```ts
import { randomBytes, randomUUID } from 'node:crypto';
import { ABTEST_CATALOG, ABTESTS, abtestsProvider, abtestsTables, defineAbtest, defineAbtests } from '@launchwrighthq/abtests';
import { insertAbtestEvents } from '@launchwrighthq/abtests/testing';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { authProvider, authTables } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { CONFIG_REGISTRY, configProvider, configTables } from '@launchwrighthq/config';
import { DB, DEFAULT_TENANT_ID, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, createApp, provider } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';

const SECRET = 'podcasts-test-secret-0123456789abcdef-xyz';
const catalog = defineAbtests(
  defineAbtest('home.hero', {
    groups: ['plain', 'bold'],
    actions: ['click', 'subscribe'],
    goals: [{ name: 'clicked', action: 'click' }],
    summary: 'The hero of the home page',
  }),
);

const project = provider({
  name: 'project',
  requires: ['db'],
  register(app) {
    app.instance(ABTEST_CATALOG, catalog);
    app.instance(CONFIG_REGISTRY, catalog.registry);
  },
  async boot(app) {
    await createTables(app.get(DB), [...authTables, roles, rolePermissions, userRoles, auditLog, ...configTables, ...abtestsTables]);
  },
});

describe('home.hero results', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('counts people in the group of their first exposure', async () => {
    app = createApp({
      providers: [dbProvider, project, rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, authProvider, configProvider, abtestsProvider],
      config: {
        db: { driver: 'pglite', defaultTenant: true },
        secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
        mail: { default: 'fake', from: 'Podcasts <noreply@example.com>' },
        cache: { default: 'memory' },
        config: { listen: false, refreshMs: 0 },
        auth: { secret: SECRET, methods: { default: 'fake', drivers: { fake: {} } } },
        abtests: { secret: SECRET },
      },
    });
    await app.boot();

    const exposed = (groupName: string) => ({ tenantId: DEFAULT_TENANT_ID, test: 'home.hero', groupName, userId: randomUUID() });
    await insertAbtestEvents(app.get(DB), [
      ...Array.from({ length: 4 }, () => exposed('plain')),
      ...Array.from({ length: 4 }, () => exposed('bold')),
    ]);

    const results = await app.get(ABTESTS).results('home.hero', { tenantId: DEFAULT_TENANT_ID });

    expect(results.groups.map((g) => [g.group, g.exposed])).toEqual([['plain', 4], ['bold', 4]]);
  });
});
```

The test closes the app in `afterEach`. Fix the clock with `fakeClock` of
`@launchwrighthq/testing` when a test depends on proof expiry or on a goal window.

`AbtestService.recordExposure`, `recordAction` and `prune` take an optional `{ tx }` and then run in
the transaction of the caller. See [Joining a
Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module abtests](../reference/modules/abtests.md): the config keys, the env key and the table.
- [Analytics](analytics.md): events and rollups for the numbers that tests do not cover.
- [Authorization](../security/authorization.md): the leaves `abtests.read` and `abtests.write`.
- [Dynamic Config](../digging-deeper/dynamic-config.md): how a split is a config row.
