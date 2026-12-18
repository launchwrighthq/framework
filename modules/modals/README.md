# modals

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/modals` holds the modal arbiter of a Launchwright project: one slot for the
modals that the reader did not ask for. At a quiet moment the arbiter raises the ready candidate
with the highest rank, or nothing. It keeps no losing candidate, so a modal about a past moment
never opens late. The server records each show. v0.2 spec section 2.5 describes the module. The
module is TS only.

## What it gives

| Import | Runs in | Content |
|---|---|---|
| `@launchwrighthq/modals` | server | `modalsProvider`, `modalsRoutes(app)`, table `modalsEvents` (`modals_events`), `ModalEvents` (token `MODAL_EVENTS`), token `MODALS_PROOF_CHECK`, `modalsFoldHook`, the leaf `modals.read`, `defineModalRanks`, the wire types |
| `@launchwrighthq/modals/core` | browser | `createArbiter`, `defineModalRanks`, `rankRows`, `fetchRecorder`, `browserStorage`, `ARBITER_DEFAULTS`, the wire types. No UI library. |
| `@launchwrighthq/modals/solid` | browser | `ArbiterProvider`, `useArbiter`, `useCandidate`, `useSlotHolder` (a signal), `wireArbiter` |
| `@launchwrighthq/modals/react` | browser | `ArbiterProvider`, `useArbiter`, `useCandidate`, `useSlotHolder` (through `useSyncExternalStore`), `useWireArbiter` |
| `@launchwrighthq/modals/console` | server | `modalsConsole`: `GET /v1/console/modals` and `GET /v1/console/users/:id/modals` |
| `@launchwrighthq/modals/console/react` | browser | `modalsPages` (the pages `/modals` and `/users/:id/modals`), `modalsUserTabs` (the tab of the user page), `UserModals` |
| `@launchwrighthq/modals/schema` | server | `modalsEvents`, `modalsTables` |
| `@launchwrighthq/modals/testing` | tests | `arbiterHarness(clock, config)`, `testCandidate`, `fakeRecorder`, `fakeOverlays`, `memoryStorage` |

The provider needs `db`, `rbac`, `auth` and `ratelimit`. `analytics` and `queue` are optional.

## Arbiter

Make one arbiter per page load. The shell wires it once, and each feature registers its candidate.

```ts
import { createArbiter, defineModalRanks } from '@launchwrighthq/modals/core';
import { ArbiterProvider, useCandidate, wireArbiter } from '@launchwrighthq/modals/solid';

export const RANKS = defineModalRanks({ offerClaim: 70, welcome: 25, tips: 10 } as const);
export const arbiter = createArbiter({ surface: () => platform.name, whenReady: () => screenReady() });

// The shell, once, inside its owner:
wireArbiter(barePath, { busy: [() => checkoutOpen()], holds: [() => invoiceOpen()] });

// A feature:
useCandidate({
  id: 'welcome',
  rank: RANKS.welcome,
  moments: ['arrival'],
  eligible: (path) => path === '/' && !seenWelcome(),
  prepare: async () => (await loadWelcome()) !== null,
  raise: () => setOpen(true),
  dismiss: () => setOpen(false),
});
// Its close: arbiter.release('welcome', 'primary').
```

| Part | Rule |
|---|---|
| Slot | One holder at most. `holder()` and `subscribe(listener)` read it. |
| Moments | A product names moments as strings. The core fires `arrival`: the bare path stays `settleMs` (1,500 ms), then `whenReady()` resolves or `readyCapMs` (10,000 ms) passes. `arriveAt(path)` starts it on each path change; `arriveAgain()` repeats it on the settled path. A candidate that registers after the arrival joins it. `fireMoment(moment, path)` fires any moment. |
| Gate | A moment raises a modal only when: 1, the slot is empty; 2, no overlay of the `ui` overlay stack is open (`openOverlayCount`), or only one that the candidate's `overHost()` accepts; 3, no `busy` or `holds` source is true and no ask waits; 4, fewer than `perDocument` (2) modals rose in this page load; 5, `cooldownMs` (10 minutes) passed since the last close. A failed check ends the moment. Nothing waits for a check to pass. `mayOpenOn(candidate, path)` drops a candidate on a path, for example a checkout route. |
| Prepare | The eligible candidates run `prepare(false)` in rank order. All prepares of one moment share `prepareDeadlineMs` (3,000 ms). False, a rejection or the deadline passes to the next candidate. A route change during a prepare drops the moment. |
| Ranks | Higher wins. `defineModalRanks({...} as const)` gives the literal table that the client and the console share. |
| Exempt | `exempt: true` skips checks 4 and 5 and never counts in them. |
| Asks | `requestInstant(id)` asks for the slot now, for example from a link. The candidate needs `instant: true`. An ask takes an empty slot or an ordinary holder, which closes as `replaced`. It waits under a blocking holder and under a holder raised by an ask of higher or equal rank. A `holds` source keeps every ask waiting, a `busy` source every ask that is not `blocking`. `resumeAsks()` serves a waiting ask; the shell adapters call it when the sources turn false. An ask for an id that is not registered yet waits for the registration. `prepare(true)` of an ask has `instantPrepareMs` (10,000 ms). `{ quiet: true }` never replaces a holder and waits for the open overlays to close. |
| Blocking | `blocking: true`: a route change does not close the holder, and no ask replaces it. Only its own `release` frees the slot. |
| Route change | `arriveAt` closes a holder that is not blocking with `dismiss()` and the outcome `left`. |
| Cooldown stamp | The time of the last close that is not exempt goes to `storage` under `storageKey` (`lw.modals.lastClosedAt`), so a reload keeps it. The default storage is `localStorage`, with a memory copy when it refuses. |

`createArbiter` options: `settleMs`, `readyCapMs`, `prepareDeadlineMs`, `instantPrepareMs`,
`cooldownMs`, `perDocument`, `storageKey`, `storage`, `overlays`, `whenReady`, `mayOpenOn`,
`surface`, `recorder`, `track`, `onError`, `newShowId` and `clock`.

## Records

Each raise of a candidate with `record` not false sends a `shown` event, and its close a `closed`
event, both with one `showId`. `track()` of the candidate gives `abtest`, `variant`, `proof` and
`subjectRef`. The default recorder `fetchRecorder()` posts to `POST /v1/modals/events` with
`createClientFetch` of `client`, and the close rides `keepalive`. A native app or a Mini App passes
`fetchRecorder({ fetch: bearerFetch(...) })`. A failed post goes to `onError` and never stops a
modal. The option `track(name, props)` gives the same events to a client pixel.

`POST /v1/modals/events` (route id `modals.events`):

| Field | Rule |
|---|---|
| `event` | `shown` or `closed` |
| `showId` | a UUID |
| `modal` | a modal id; one of `modals.ids` when that list is set |
| `surface` | `web`, `telegram`, `pwa` or `native` (the `PlatformName` of `client`) |
| `abtest`, `variant`, `proof`, `subjectRef` | optional; `variant` is kept only when `MODALS_PROOF_CHECK` accepts `proof` |
| `outcome` | on `closed`: `primary`, `secondary`, `close`, `left` or `replaced` |
| `face` | on `closed`: what a test that can fall back really drew |

- The subject is the user of a live session (cookie or `Authorization: Session`), else the visitor
  of the `__Host-lw_visitor` cookie that `auth` knows. A caller with neither gets
  `{ recorded: false }` and no row.
- The route takes one unit of the `ratelimit` policy `modals.events.policy` per event, keyed by
  the hashed subject (`user:<id>`, `visitor:<id>`, else `ip:<address>`). Over the limit it answers
  429 `modals.rate.limited` with `Retry-After`.
- Either event may land first. Each writes what it knows and fills the row of the other. A second
  `shown` or `closed` of one show writes nothing, and a show id of another subject changes nothing.
  The answer is `{ recorded }`.
- A bad body gives 400 `modals.event.invalid`, a modal outside `modals.ids` 400 `modals.event.modal`.
- With `analytics` installed, each written event also goes to `analytics` as `modal.shown`
  (`modal`, `surface`, `variant`; dims `modal`) or `modal.closed` (`modal`, `surface`, `outcome`
  with `none` for no outcome, `variant`, `face`; dims `modal`, `outcome`).
- `abtests` binds `MODALS_PROOF_CHECK`. Without it, `variant` stays null.

### Table `modals_events`

`id`, `tenant_id`, `show_id` (unique), `user_id` (`auth_users`, cascade) or `visitor_id`
(`auth_visitors`, cascade), `modal`, `abtest`, `variant`, `subject_ref`, `face`, `outcome`,
`surface`, `shown_seen`, `shown_at`, `closed_at`. Exactly one of `user_id` and `visitor_id` is set.
Indexes: `(tenant_id, modal, shown_at)`, `(tenant_id, abtest, shown_at)`, `(user_id, shown_at)`,
`(visitor_id)`, `(shown_at)`. A project runs `lw db diff modals` and `lw db migrate`. Job
`modals.prune` deletes rows shown more than `modals.keepDays` days ago, daily at 03:41, when the
app has the queue.

### Accounts

The provider adds `modalsFoldHook` (order 70) to `AUTH_FOLD_HOOKS` of `auth` (v0.2 spec 2.3). A
merge moves the rows of the folded user to the kept user, and a second run moves nothing. A
sign-in with a visitor cookie moves the rows of the visitor to the user (`adoptVisitor`).

## Console

`modalsConsole` gives two endpoints with the leaf `modals.read`, in the tenant of the operator:

| Endpoint | Answer |
|---|---|
| `GET /v1/console/modals?from&to` | `{ rows }`: per modal, `shown` and the counts of `primary`, `secondary`, `close`, `left`, `replaced` and `none`. The ids of `modals.ids` come first, with zero rows too. `from` absent: all time; `to` absent: now. `from` not before `to`: 400 `modals.span.invalid`. |
| `GET /v1/console/users/:id/modals` | `{ rows }`: the last 20 shows of the user, newest first, with group, outcome and surface. |

`modalsPages` holds the page `/modals` ("All modals", a tab of the top entry Content, a range select
with the last 7 days first) and `/users/:id/modals` (the modals of one user on a page of its own).
Pass the pages to `ConsoleApp`: `pages={[...genericPages(), ...modalsPages]}`.

`modalsUserTabs` holds the tab `modals` (`modals.read`, order 50) of the console user page
`/users/:id`. It mounts `UserModals({ userId })`. Pass it to `ConsoleApp`:
`userTabs={[...modalsUserTabs]}`. The tab shows only while the server lists `modals` in `me.modules`.

## Config keys

Section `modals`:

| Key | Default | Meaning |
|---|---|---|
| `ids` | `[]` | The modal ids of the product. When set, the route refuses another id and the console lists each id. |
| `events.policy` | `modals.events` | The `ratelimit` policy of the route. Boot defines it from `events.rate` (fixed window, keyed by `subject`, hashed) unless `ratelimit.policies` has it. |
| `events.rate` | `30/min` | The events per subject. |
| `keepDays` | `180` | The age in days after which job `modals.prune` deletes a row. |
| `routes.prefix`, `routes.disable`, `routes.replace` | none | Move, turn off or replace the route by id (spec 2.26.5). |

## Product code

Candidates, the rank table entries, other moments (such as a checkout moment), the busy and hold
sources, their caps and storage keys, and any server reaction to a close stay in the product.

## User data

`modals_events` keys rows by `user_id` or `visitor_id` and holds the modal, the variant, the
outcome and the times, and no personal column. The export of the user lists the rows.

## Tests

```bash
pnpm --filter @launchwrighthq/modals typecheck
pnpm lw-test modals
```

- The Modals check of v0.2 spec 3.3 is `ts/tests/unit/core/services/arbiter.test.mts`: two
  candidates at one moment show only the higher rank, and a third raise in one page load is
  refused. The same file checks each gate rule, the shared prepare time, the asks and the records.
- `ts/tests/unit/http/events.test.mts` runs the route on PGlite: rows per user and visitor, either
  order of the two events, the rate limit per subject, the proof check and the `analytics` events.
- `ts/tests/unit/services/fold-hook.test.mts` runs the fold hook with `foldTwice` and
  `recordingFoldHook` of `@launchwrighthq/auth/testing`, a merge through `ACCOUNT_MERGER`, and the
  modal part of "Visitor to user" through `VISITORS.attach`.
- `ts/tests/unit/console/` checks the console endpoints and, in jsdom, the two pages.
- `ts/tests/unit/solid/` and `ts/tests/unit/react/` check the adapters in jsdom.

## Links

- Reference: [modals](../../docs/site/reference/modules/modals.md).
- Guide: [Modals](../../docs/site/digging-deeper/modals.md).
