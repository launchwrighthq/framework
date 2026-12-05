# abtests

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/abtests` runs A/B tests in a Launchwright project. A project declares each test
in code. The split is a `config` key, so an operator changes it without a deploy. The server picks
the group and signs it. The module records exposures and actions of users and visitors, and gives
results with Wilson and Newcombe intervals.
The module is TS only. It replaces the experiments of `analytics` v0.1.

| Part | Exports |
|---|---|
| Tests | `defineAbtest`, `defineAbtests` (`AbtestCatalog`), token `ABTEST_CATALOG`, `splitSchema`, `evenWeights` |
| Service | token `ABTESTS` (`AbtestService`): `launch`, `groupOf`, `groupFor`, `recordExposure`, `recordAction`, `results`, `writeSplit`, `proven`, `prune` |
| Routes | `abtestsRoutes`: `GET /v1/abtests/launch` (id `launch`), `POST /v1/abtests/events` (id `events`) |
| Table | `abtestsEvents` (`abtests.events`), `abtestsTables`; also `@launchwrighthq/abtests/schema` |
| Results | `wilson`, `newcombe`, `Z_95` |
| Accounts | `abtestsFoldHook`, `foldEvents`, `adoptVisitorEvents` |
| Job | `abtests.prune` |
| Console | `@launchwrighthq/abtests/console`: `abtestsConsole`; `@launchwrighthq/abtests/console/react`: `ABTESTS_PAGES` |
| Client | `@launchwrighthq/abtests/client`: `createAbtests`; `/client/solid` and `/client/react`: `AbtestsProvider`, `useABTest`, `ABTest` |
| Testing | `@launchwrighthq/abtests/testing`: `makeAbtestEvent`, `insertAbtestEvents` |
| Provider | `abtestsProvider`, config schema `abtestsConfig`, leaves `abtests.read`, `abtests.write` |

The provider needs `db`, `rbac`, `config` and `auth`. Mount `abtestsRoutes` with `buildHonoApp`.

## Tests in code

```ts
import { CONFIG_REGISTRY, mergeConfigRegistries } from '@launchwrighthq/config';
import { ABTEST_CATALOG, defineAbtest, defineAbtests } from '@launchwrighthq/abtests';

export const hero = defineAbtest('home.hero', {
  groups: ['plain', 'bold'],  // the first is the control, served while the test is off
  actions: ['click', 'close'],
  goals: [
    { name: 'clicked', action: 'click' },
    { name: 'paid_7d', windowMs: 7 * 86_400_000, reached: (s) => sql`exists (select 1 from payments p where p.user_id = ${s.userId} and p.paid_at between ${s.firstAt} and ${s.until})` },
  ],
  summary: 'The face of the home hero',
});
const tests = defineAbtests(hero);

// In the app provider:
app.instance(ABTEST_CATALOG, tests);
app.instance(CONFIG_REGISTRY, mergeConfigRegistries(productConfig, tests.registry));
```

- A test name is lower case words joined by `.`. Each test has 2 groups or more. A goal is an
  action goal (the people who did the action under the test) or a query goal: an SQL predicate
  that reads `GoalScope` (`tenantId`, `userId`, `visitorId`, `firstAt`, `until`).
- The split of a test is the config key `abtests.<name>` = `{ enabled, weights }`: one integer
  weight per group, from 0 to 100, that add up to 100. Default: off, even weights. The key has
  scope `tenant`: a tenant row overrides the global row for the subjects of that tenant.
- Boot fails with `abtests.config` when `CONFIG_REGISTRY` lacks the key of a test, and names it.

## Assignment and proof

- The subject is the session user, else the visitor of the `auth` visitor cookie.
- Off: every subject gets the control. On: `pickWeighted` of `config` over `<test>:<subject id>`
  (the first 4 bytes of SHA-256 against the weights). Nothing is stored at pick time.
- `groupOf(test, subject)` gives the group of the launch answer for one subject, with the split of
  the subject's tenant. A sender outside the app, such as `broadcasts`, reads it.
- A subject with an exposure keeps the group of the first one. So a split change does not move
  an exposed person, and the group of a visitor carries over to the user at sign-in.
- The launch answer `{ groups, proofs }` carries the group of each test that is on and a proof
  for every test: `<expiry seconds>.<mac>`, an HMAC-SHA256 over `test|subject|group|expiry` with
  a key derived from `abtests.secret`, valid `abtests.proofTtlMs`. The check uses `safeEqual`.

When the `modals` package is installed, boot binds its token `MODALS_PROOF_CHECK` (the type
`ProofCheck` of `modals`) to `proven`: `abtest` is the test, `variant` the group. The check is
true for a valid proof. `modals` then keeps the A/B group of a modal record only with a valid
proof. `modals` is an optional peer.

## Routes

| Route | Auth | Does |
|---|---|---|
| `GET /v1/abtests/launch` | session or visitor | `{ groups, proofs }`. A request with no session and no visitor cookie gets a new visitor cookie. `Cache-Control: no-store`. |
| `POST /v1/abtests/events` | session or visitor, 30 a minute, 4 KB | One exposure or action. Always `{ ok: true }`, also without a subject or an exposure (nothing is saved then). |

The event body is `{ kind: 'exposed', exposureId, test, surface, group?, proof?, subjectRef? }` or
`{ kind: 'action', exposureId, test, surface, action }`.

| Refusal | Status | When |
|---|---|---|
| `abtests.proof.invalid` | 403 | An exposure names a group with a proof that does not sign it for this subject, or has expired. No row. |
| `abtests.test.unknown` | 400 | The test is not in the catalog. |
| `abtests.action.unknown` | 400 | The test has no such action. |
| `abtests.surface.unknown` | 400 | The surface is not in `abtests.surfaces`. |
| `abtests.input.invalid` | 400 | The body fails its schema. |

An exposure without a group gets the server's group. A second post of one exposure id saves
nothing. An action takes the group of its exposure row of the same subject and test; a second
press of one action under one exposure saves nothing.

## Table

`abtests.events` (default `abtests_events`): `id`, `tenant_id`, `exposure_id`, `kind` (`exposed`
or `action`), `action`, `user_id`, `visitor_id`, `test`, `group_name`, `subject_ref`, `surface`,
`at`. A partial unique index on `exposure_id` for exposures and on `(exposure_id, action)` for
actions. Exactly one of `user_id` and `visitor_id` is set; the service keeps this, because the
merged schema carries no check constraint.

## Results

`results(test, { tenantId, from?, to? })` counts people, not shows:

- A person counts in the group of their first exposure in the range. A later exposure in another
  group counts nowhere.
- Per group: people, exposures in that group, and people per action.
- Per goal and group: people who reached it, the rate, the 95 % Wilson interval, and for each
  group after the first the difference to the first group with the hybrid score interval of
  Newcombe (1998, method 10). `stillOpen` counts the people whose goal window had not closed.

`wilson` and `newcombe` come from `@launchwrighthq/kernel`, and the root export of `abtests` gives
them too. The golden values are in `modules/kernel/fixtures/golden/intervals/intervals.json`.

## Accounts

The provider registers `abtestsFoldHook` (order 60) in `ACCOUNT_FOLD_HOOKS` of `db`.

- A merge keeps the earlier exposure per test: when the two users saw two groups of one test, the
  rows of the user whose first exposure is later go. Then every row of the folded user moves to
  the kept user. A second run changes nothing.
- A sign-in moves the exposures and actions of the visitor to the user.

## Console

`abtestsConsole` gives `GET /v1/console/abtests` (every test, off tests too, with its split and the
people exposed), `GET /v1/console/abtests/:name` (results, query `from`, `to`) and
`PUT /v1/console/abtests/:name` (`{ enabled, weights, reason, scope? }`, `abtests.write`). The write
goes through `config.set` with the operator as the actor and the reason, so `config_audit` keeps
it with its scope.

- `scope: 'global'` (the default) writes the row that every tenant reads. It needs `abtests.write`
  through a global role, or a system actor. A leaf from a role of one tenant gives 403
  `abtests.write.global`.
- `scope: 'tenant'` writes the row of the tenant of the actor. Only that tenant reads it.
Pass it to `consoleRoutes(app, { extensions: [abtestsConsole] })`.

`ABTESTS_PAGES` of `@launchwrighthq/abtests/console/react` holds the page `/abtests` (platform
console, `abtests.read`): the list, the split editor and the results. Add it to the pages of
`ConsoleApp`.

## Client

```tsx
import { createAbtests } from '@launchwrighthq/abtests/client';
import { ABTest, AbtestsProvider, useABTest } from '@launchwrighthq/abtests/client/solid';

const abtests = createAbtests({
  surface: 'web',
  controls: { 'home.hero': 'plain' },
  post: (body) => api.post('/v1/abtests/events', body, { keepalive: true }),
  load: () => api.get('/v1/abtests/launch'),
});
void abtests.refresh();

<AbtestsProvider client={abtests} subject={session()?.userId ?? null}>
  <ABTest name="home.hero" variants={{ plain: () => <Plain />, bold: () => <Bold /> }} />
</AbtestsProvider>;
const hero = useABTest('home.hero');
hero.act('click');
```

- The client never picks a group. `group(test)` is the held group, else the launch group, else
  the control. `shown(test)` is the group to paint: before a launch it is the group that this
  browser remembers (`localStorage` key `lw.abtests.groups`), or null. It is never exposed.
- `<ABTest>` paints `shown(test)`: before the launch answer, the remembered group or nothing. It
  never paints the control as a guess.
- `<ABTest>` exposes once on mount, or on each rising edge of `active`. While its exposure is
  current it holds the group, so a launch refresh does not swap the screen.
- An exposure carries the group and proof of the launch answer. An `expose` before `setLaunch`
  waits, and `setLaunch` posts it. An `act` under it waits for that post.
- `act(action)` posts under the latest exposure of the test, after that post settled. Without an
  exposure it posts nothing.
- A failed post goes to `onError` (default `console.warn`) and never rejects into the app.
- The proofs sign one subject. On a change of subject (sign-in, sign-out, an account switch),
  `refresh()` drops the launch answer and loads it again with the `load` option. Exposures wait for
  the new answer. Only the answer of the latest `refresh()` counts. A failed load goes to `onError`
  with the body null.
- `<AbtestsProvider subject={userId ?? null}>` calls `refresh()` when `subject` changes. At sign-in
  the server gives the user the group of the visitor's first exposure, so the screen keeps its group.
- `forget()` at sign-out clears the paint store.
- `/client/react` gives the same names on `useSyncExternalStore`.

## Config keys

Section `abtests`:

| Key | Default | Meaning |
|---|---|---|
| `secret` | none, required | The key of the group proofs. At least 32 characters. Keep it in the secret store. |
| `proofTtlMs` | `604800000` | How long a proof holds (7 days). |
| `surfaces` | `['web']` | The surfaces that an event may name. |
| `keepDays` | `180` | Rows older than this go in job `abtests.prune`. |
| `pruneCron` | `41 3 * * *` | With the `queue` module, the cron of job `abtests.prune`. Null: not scheduled. |

## User data

`abtests_events` keys rows by `user_id` or `visitor_id`. A row holds ids, the test, the group,
the subject reference and the surface, and no personal column. Erasure keeps the rows for the
results, and the export of the user lists them.

## Tests

```bash
pnpm lw-test modules/abtests     # PGlite with auth, config and the routes; jsdom for the hooks
pnpm --filter @launchwrighthq/abtests typecheck
```

## Links

- Reference: [abtests](../../docs/site/reference/modules/abtests.md).
- Guide: [A/B Tests](../../docs/site/payments-growth/ab-tests.md).
