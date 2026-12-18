---
title: Modals
sources:
  - modules/modals/README.md
  - modules/modals/module.toml
  - modules/modals/ts/src/config.mts
  - modules/modals/ts/src/tokens.mts
  - modules/modals/ts/src/provider.mts
  - modules/modals/ts/src/routes.mts
  - modules/modals/ts/src/core/services/arbiter.mts
  - modules/modals/ts/src/core/services/ranks.mts
  - modules/modals/ts/src/core/services/recorder.mts
  - modules/modals/ts/src/core/services/wire.mts
  - modules/modals/ts/src/solid/services/arbiter.mts
  - modules/modals/ts/src/react/services/arbiter.mts
  - modules/modals/ts/src/services/events.mts
  - modules/modals/ts/src/http/events.mts
  - modules/modals/ts/src/testing/index.mts
synced:
  commit: 989a78477
  hash: sha256:ca1891160ccd82c5c941390a553d2c638e1dc58061680b35ec058685eb4b1f70
---

# Modals

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
- [The Arbiter](#the-arbiter)
  - [Ranks](#ranks)
  - [Wiring the Shell](#wiring-the-shell)
- [Registering a Candidate](#registering-a-candidate)
  - [Preparing a Candidate](#preparing-a-candidate)
  - [Closing a Modal](#closing-a-modal)
- [Moments and the Gate](#moments-and-the-gate)
- [Instant Asks and Blocking Modals](#instant-asks-and-blocking-modals)
- [Recording Shows](#recording-shows)
  - [The Record Route](#the-record-route)
  - [Reading the Records](#reading-the-records)
- [The Console Pages](#the-console-pages)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A modal that the reader did not ask for, such as a welcome, an offer or a tip, interrupts them.
When three features each open their own, the reader sees a pile of them. The `modals` module holds
one slot for these modals. At a quiet moment the arbiter raises the ready candidate with the
highest rank, or nothing. It keeps no losing candidate, so a modal about a past moment never opens
late. The server records each show, so you can count how often a modal opens and how it closes.
This page adds a welcome modal and a pro plan offer to the `podcasts` web app.

## Adding the Module {#adding-the-module}

```bash
lw add modals
```

`lw add` also adds the modules that `modals` requires: `kernel`, `db`, `http`, `rbac`, `auth` and
`ratelimit`. The `core` and `solid` submodules are on by default, and `react` and `console` are
options. `analytics` and `queue` are optional peers. Then create the table `modals_events`:

```bash
lw db schema
lw db diff modals
lw db migrate
```

Mount the record route in your HTTP app with `modalsRoutes(app)`. The module adds the permission
`modals.read` and, with the `queue` module, the job `modals.prune`.

## Configuration {#configuration}

The config section is `modals`. List the modal ids of the product in `ids`. With the list set,
the route refuses another id and the console shows each id, also one that was never shown:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    modals: {
      ids: ['welcome', 'pro-offer'],
      events: { rate: '30/min' },
      keepDays: 90,
    },
  },
});
```

| Key | Default | Meaning |
|---|---|---|
| `ids` | `[]` | The modal ids of the product. |
| `events.policy` | `modals.events` | The `ratelimit` policy of the record route. |
| `events.rate` | `30/min` | The events per subject. Boot defines the policy from it unless `ratelimit.policies` has one. |
| `keepDays` | `180` | The age in days after which the job `modals.prune` deletes a row. |
| `routes` | none | `prefix`, `disable` and `replace` move, turn off or replace the route by id. |

## The Arbiter {#the-arbiter}

The arbiter runs in the browser, and it imports no UI library. Make one arbiter for each page
load, in the module `@launchwrighthq/modals/core`:

```ts
import { createArbiter, defineModalRanks } from '@launchwrighthq/modals/core';

export const RANKS = defineModalRanks({ 'pro-offer': 70, welcome: 25 } as const);

export const arbiter = createArbiter({
  surface: () => 'web',
  whenReady: () => screenReady(),
});
```

`surface` is `web`, `telegram`, `pwa` or `native`. `whenReady` resolves when the screen has its
first data. Without it, the arbiter does not wait. The other options set the timings of the gate:
`settleMs`, `readyCapMs`, `prepareDeadlineMs`, `instantPrepareMs`, `cooldownMs`, `perDocument`,
`storageKey`, `storage`, `overlays`, `mayOpenOn`, `recorder`, `track`, `onError`, `newShowId` and
`clock`.

### Ranks {#ranks}

`defineModalRanks({...} as const)` checks a rank table and gives it back frozen, with its literal
type. A higher rank wins a moment. The client registers each candidate with its rank, and the
console reads the same table, so the two cannot differ. An id that is not a modal id, or a rank that
is not a number, throws `modals.rank.invalid`. `rankRows(ranks)` gives the rows, highest first.

### Wiring the Shell {#wiring-the-shell}

The shell of the app calls the wire once, inside its owner. It tells the arbiter about each path
change, and about the work that the reader started and that the slot must not interrupt:

::: code-group

```ts [Solid]
import { ArbiterProvider, wireArbiter } from '@launchwrighthq/modals/solid';

wireArbiter(barePath, { busy: [() => sheetOpen()], holds: [() => paymentInFlight()] });
// <ArbiterProvider arbiter={arbiter}>...</ArbiterProvider>
```

```tsx [React]
import { ArbiterProvider, useWireArbiter } from '@launchwrighthq/modals/react';

useWireArbiter(barePath, { busy: [() => sheetOpen()], holds: [() => paymentInFlight()] });
// <ArbiterProvider arbiter={arbiter}>...</ArbiterProvider>
```

:::

`barePath` has no router base and no locale segment, so a query change or a language switch is no
arrival. A `busy` source that is true keeps every moment waiting, for example a sheet that the
reader opened by a tap. A `holds` source keeps every ask waiting, for example a payment in flight.

## Registering a Candidate {#registering-a-candidate}

Each feature registers its own candidate. The arbiter calls `raise` when the candidate wins, and
`dismiss` when something takes its screen:

::: code-group

```ts [Solid]
import { useCandidate } from '@launchwrighthq/modals/solid';
import { RANKS } from './modals.mts';

useCandidate({
  id: 'welcome',
  rank: RANKS.welcome,
  moments: ['arrival'],
  eligible: (path) => path === '/' && !seenWelcome(),
  prepare: async () => (await loadWelcome()) !== null,
  raise: () => setOpen(true),
  dismiss: () => setOpen(false),
});
```

```tsx [React]
import { useCandidate } from '@launchwrighthq/modals/react';
import { RANKS } from './modals.mts';

useCandidate({
  id: 'welcome',
  rank: RANKS.welcome,
  moments: ['arrival'],
  eligible: (path) => path === '/' && !seenWelcome(),
  prepare: async () => (await loadWelcome()) !== null,
  raise: () => setOpen(true),
  dismiss: () => setOpen(false),
});
```

:::

`useCandidate` registers the candidate when the component mounts and withdraws it when the
component goes. A second candidate with one id replaces the first. Every field of a candidate:

| Field | Meaning |
|---|---|
| `id`, `rank` | The modal id and its rank from the table. |
| `moments` | The moments that ask this candidate. The core fires `arrival`. |
| `eligible(path)` | Synchronous and cheap: a cap, the route, the session. |
| `prepare(asked)` | A read or a decode. `false`, a rejection or the deadline passes to the next candidate. |
| `raise()` | Draws the modal. Its close must call `release(id, outcome)`. |
| `dismiss()` | Closes the modal without the reader: a route change or an ask took the slot. |
| `exempt` | Skips the budget checks and never counts in them. |
| `instant`, `blocking` | See [Instant Asks and Blocking Modals](#instant-asks-and-blocking-modals). |
| `overHost()` | The candidate may rise over exactly one open overlay while this gives true. |
| `record` | `false`: the arbiter records no show of this candidate. |
| `track()` | The facts of the show: `abtest`, `variant`, `proof`, `subjectRef`. |
| `face()` | What a test that can fall back really drew, read at the release. |

### Preparing a Candidate {#preparing-a-candidate}

The eligible candidates run `prepare(false)` in rank order. All prepares of one moment share
`prepareDeadlineMs` (3000 ms). The first candidate that answers `true` rises. A route change during a
prepare drops the moment.

### Closing a Modal {#closing-a-modal}

The close of the modal calls `arbiter.release(id, outcome)`. The outcome is `primary`, `secondary`,
`close`, `left` or `replaced`:

```ts
import { arbiter } from './modals.mts';

function onPrimaryClick(): void {
  setOpen(false);
  arbiter.release('welcome', 'primary');
}
```

A close that is not exempt starts the cooldown. The module stores the time of that close under the
key `lw.modals.lastClosedAt` in `localStorage`, with a memory copy when the browser refuses. A
reload keeps the cooldown.

## Moments and the Gate {#moments-and-the-gate}

A moment is a name, such as `arrival`. The core fires `arrival` when a path stays for `settleMs`
(1500 ms) and `whenReady()` resolves, or `readyCapMs` (10,000 ms) passes. `arriveAt(path)` starts
it on each path change, and `arriveAgain()` repeats it on the settled path. A product can name more
moments and fire them with `fireMoment(moment, path)`.

A moment raises a modal only when every check holds:

1. The slot is empty.
2. No overlay of the `ui` overlay stack is open, or only one that the `overHost()` of the candidate
   accepts.
3. No `busy` or `holds` source is true, and no ask waits.
4. Fewer than `perDocument` (2) modals rose in this page load.
5. `cooldownMs` (10 minutes) passed since the last close.

A failed check ends the moment. Nothing waits for a check to pass, so a modal never opens late.
`exempt: true` skips checks 4 and 5. `mayOpenOn(candidate, path)` keeps a candidate off a path, for
example a checkout route.

> [!NOTE]
> The arbiter holds one modal at most. `holder()` gives its id, and `subscribe(listener)` calls the
> listener after each change. A route change closes a holder that is not blocking with the outcome
> `left`.

## Instant Asks and Blocking Modals {#instant-asks-and-blocking-modals}

Some modals open because the reader followed a link, not because a moment came. A candidate with
`instant: true` can ask for the slot now with `requestInstant(id)`:

```ts
arbiter.register({
  id: 'pro-offer',
  rank: RANKS['pro-offer'],
  moments: [],
  instant: true,
  eligible: () => true,
  raise: () => openOffer(),
  dismiss: () => closeOffer(),
});

arbiter.requestInstant('pro-offer');
```

An ask takes an empty slot, or an ordinary holder, which closes as `replaced`. It waits under a
blocking holder, and under a holder that an ask of higher or equal rank raised. A `holds` source
keeps every ask waiting, and a `busy` source keeps every ask that is not `blocking`. The ask of an
id that is not registered yet waits for the registration. `{ quiet: true }` never replaces a holder
and waits for the open overlays to close. `cancelInstant(id)` withdraws a waiting ask, and
`resumeAsks()` serves one after a source turns false.

A candidate with `blocking: true` stays open over a route change, and no ask replaces it. Only its
own `release` frees the slot. Use it for a modal that the reader must answer, such as a terms
update.

## Recording Shows {#recording-shows}

Each raise of a candidate with `record` not set to false sends a `shown` event. Its close sends a
`closed` event with the outcome. Both carry one `showId`. The default recorder, `fetchRecorder()`,
posts to `POST /v1/modals/events` with the fetch of the `client` module, and the close uses
`keepalive` so that it survives a page unload. A native app or a Mini App passes
`fetchRecorder({ fetch: bearerFetch(...) })`. A failed post goes to `onError` and never stops a
modal.

### The Record Route {#the-record-route}

The route has the id `modals.events`:

| Field | Rule |
|---|---|
| `event` | `shown` or `closed`. |
| `showId` | A UUID. |
| `modal` | A modal id. One of `modals.ids` when that list is set. |
| `surface` | `web`, `telegram`, `pwa` or `native`. |
| `abtest`, `variant`, `proof`, `subjectRef` | Optional. The module keeps `variant` only when `MODALS_PROOF_CHECK` accepts `proof`. |
| `outcome` | On `closed`: `primary`, `secondary`, `close`, `left` or `replaced`. |
| `face` | On `closed`: what the test really drew. |

The subject is the user of a live session, else the visitor of the `__Host-lw_visitor` cookie. A
caller with neither gets `{ recorded: false }` and no row. The route takes one unit of the
`ratelimit` policy `modals.events` for each event. Over the limit it answers 429
`modals.rate.limited` with `Retry-After`. Either event can arrive first. Each writes what it knows,
and a second event of one show writes nothing. A bad body gives 400 `modals.event.invalid`, and a
modal outside `ids` gives 400 `modals.event.modal`.

With `analytics` installed, each written event also goes to it as `modal.shown` or `modal.closed`.
When a visitor signs in, the module moves their rows to the user, and a merge of two users moves
the rows of the folded user.

### Reading the Records {#reading-the-records}

The service `MODAL_EVENTS` reads the table `modals_events`:

```ts
import { MODAL_EVENTS } from '@launchwrighthq/modals';

const events = app.get(MODAL_EVENTS);
const rows = await events.ofUser(tenantId, userId);
```

It also has `recordShown`, `recordClosed`, `totals` and `prune`. The table has one row per show,
with `modal`, `abtest`, `variant`, `outcome`, `surface`, `shown_at` and `closed_at`. Exactly one
of `user_id` and `visitor_id` is set.

## The Console Pages {#the-console-pages}

`modalsConsole` gives two endpoints with the leaf `modals.read`, in the tenant of the operator.
`GET /v1/console/modals?from&to` gives per modal the count of shows and of each outcome, with the
ids of `modals.ids` first. `GET /v1/console/users/:id/modals` gives the last 20 shows of a user.
Mount the endpoints with `consoleRoutes(app, { extensions: [modalsConsole] })`. Pass the pages to `ConsoleApp`:

```tsx
<ConsoleApp pages={[...genericPages(), ...modalsPages]} userTabs={[...modalsUserTabs]} />
```

`modalsPages` holds the page `/modals` ("All modals", a tab of the Content entry of the sidebar,
with a range select) and `/users/:id/modals`.
`modalsUserTabs` adds the tab `modals` to the user page.

## Testing {#testing}

`@launchwrighthq/modals/testing` has `arbiterHarness(clock, config)`: an arbiter with memory
storage, fake overlays and a fake recorder. `testCandidate(id, rank)` makes a candidate that is
always eligible and counts its `raised` and `dismissed` calls. The arbiter takes a clock, so a test
passes `fakeClock()` from `@launchwrighthq/testing` and moves it:

```ts
import { fakeClock } from '@launchwrighthq/testing';
import { ARBITER_DEFAULTS } from '@launchwrighthq/modals/core';
import { arbiterHarness, testCandidate } from '@launchwrighthq/modals/testing';
import { describe, expect, it } from 'vitest';

describe('podcasts modals', () => {
  it('shows only the pro offer when both candidates are ready', async () => {
    const clock = fakeClock();
    const h = arbiterHarness(clock);
    const welcome = testCandidate('welcome', 25);
    const offer = testCandidate('pro-offer', 70);
    h.arbiter.register(welcome);
    h.arbiter.register(offer);

    h.arbiter.arriveAt('/');
    await clock.advance(ARBITER_DEFAULTS.settleMs);

    expect(h.arbiter.holder()).toBe('pro-offer');
    expect([offer.raised, welcome.raised]).toEqual([1, 0]);

    h.arbiter.release('pro-offer', 'primary');
    expect(h.recorder.events.map((e) => [e.event, e.modal, e.outcome])).toEqual([
      ['shown', 'pro-offer', undefined],
      ['closed', 'pro-offer', 'primary'],
    ]);
  });
});
```

The harness also gives `overlays.open()` to open an overlay by hand, and `fakeRecorder()`,
`fakeOverlays()` and `memoryStorage()` to build your own setup. The record route has a test on
PGlite in the module, with the rows per user and visitor, the two orders of the events and the
rate limit.

`ModalEvents.recordShown`, `recordClosed` and `prune` take an optional `{ tx }` and then run in the
transaction of the caller. See [Joining a
Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module modals](../reference/modules/modals.md): every config key, export and table.
- [Notifications](notifications.md): messages that you send outside the page.
- [Broadcasts](broadcasts.md): messages that an operator sends to many users.
