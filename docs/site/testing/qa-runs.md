---
title: QA Runs
sources:
  - modules/qa/README.md
  - modules/qa/module.toml
  - modules/qa/ts/src/config.mts
  - modules/qa/ts/src/index.mts
  - modules/qa/ts/src/provider.mts
  - modules/qa/ts/src/commands/qa.command.mts
  - modules/qa/ts/src/ssr/services/command.mts
  - modules/qa/ts/src/ssr/services/probe.mts
  - modules/qa/ts/src/ssr/services/verdict.mts
synced:
  commit: 45cf97413
  hash: sha256:25de41358f383f33886e9526eb9c3691ebffc28b9bdb5d482e8f049eafaef45b
---

# QA Runs

- [Introduction](#introduction)
- [Setting Up](#setting-up)
- [Planning a Pass](#planning-a-pass)
  - [Legs](#legs)
  - [Rows](#rows)
  - [Checking the Plan](#checking-the-plan)
- [Running a Pass](#running-a-pass)
  - [Evidence](#evidence)
  - [Failed Rows](#failed-rows)
- [The Report](#the-report)
  - [Checking and Updating](#checking-and-updating)
  - [Status](#status)
  - [Rendering and Publishing](#rendering-and-publishing)
- [Making the Client Testable](#making-the-client-testable)
- [Checking Server Rendering](#checking-server-rendering)
- [Worlds, States and Devices](#worlds-states-and-devices)
- [Passes, Code Reviews and Spec Audits](#review-path)
- [Reference](#reference)

## Introduction {#introduction}

A QA run opens each state of a change in a real client. A pass records proof and does not gate a
build. It records screenshots, videos and traces of each state on each leg, and writes a report that
`lw qa report check` verifies. Use a pass when a change is visible to
a user. This page runs a pass over the episode page of the `podcasts` project.

## Setting Up {#setting-up}

The QA engine is the public library `launchwrighthq/qa`. The `qa` module is its adapter: it binds
the library to the kernel config, `db` and `tunnel`, mounts the `/__qa` routes and runs `lw qa`. The
module requires `kernel`, `testing`, `db` and `tunnel`. Add it to the config with the origin of the
client that the pass opens:

```ts
modules: {
  // ...
  qa: {
    baseUrls: { web: 'http://127.0.0.1:5173' },
    clientRoots: ['apps/client/src'],
    routeTables: ['apps/api/src/routes.mts'],
  },
},
```

`baseUrls` holds the origin of `web`, `miniapp` or `bot`. `lw qa session run --base <surface>=<url>`
overrides one for a run. The path keys `app`, `clientRoots`, `buildDirs`, `routeTables`,
`typeRoots`, `states.delivery` and `states.mounts` take `{app:<name>}` for the folder of an app of
the `apps` section. Their defaults use
it, for example `{app:api}/src/routes.mts`. `reportDir` defaults to `docs/qa`. Reports and evidence stay out of git.
`lw harness sync` installs the skills `lw-qa-pass`, `lw-qa-worktree`, `lw-qa-device`, `lw-qa-intake`
and `lw-qa-world`. They guide a pass step by step.

The library also carries the device targets with `lw qa device` ([QA Devices](qa-devices.md)) and
the issue intake with `lw qa intake` ([QA Intake](qa-intake.md)). Both run with module `qa` alone.
The `/__states` host and the fake Telegram server with the `/__tg` chat page are library code too.
`@launchwrighthq/client/qa` re-exports `qaStatesPage`, and `@launchwrighthq/telegram/testing`
re-exports `FakeBotApi` and `serveFakeTelegram`, so a project keeps its imports.
Another module can still extend `lw qa`: `lw qa` loads the export `qaExtension` of each module whose
config section is named `qa-<x>`. A section whose package does not load fails with `qa.extension`.

A project adds its own extensions with `qa.extensions`. An entry is a path under the project root,
such as `./qa/extensions/hello.mts`, or a package name of any scope. `lw qa` loads each entry after
the built-in extensions, in list order. A `.mts` file needs no build, because `lw` loads project
TypeScript itself.

```ts
// qa/extensions/hello.mts
import type { QaExtension } from '@launchwrighthq/qa-adapter';
import { registerDeviceKind } from '@launchwrighthq/qa-adapter/device';

registerDeviceKind('hello-phone', { access: 'adb', target: 'android-adb' });

export const qaExtension: QaExtension = {
  name: 'hello',
  subcommands: {
    hello: async () => ({ name: 'hello', summary: 'Say hello.', run: async (_args, opts) => (opts.out('hello'), 0) }),
  },
};
```

Import the library through the module paths `@launchwrighthq/qa-adapter` and
`@launchwrighthq/qa-adapter/device`.
They reach the one installed copy that `lw qa` runs, so a device kind that the extension registers
shows in `lw qa device list`. Do not add the library to the project as a second dependency.

An extension can also declare `deviceKinds`, and `checks` and `reportChecks` rules that
`lw qa check` and `lw qa report check` run. Two extensions that give one name, such as one
subcommand or one device kind, fail with `qa.extension.clash`, and the message names both.
`qa.paths.shell` holds a CSS selector of the app shell, which the path crawl never treats as an
overlay. The library README, section "Project extensions", lists every field.

## Planning a Pass {#planning-a-pass}

Plan before any browser opens. `lw qa changes` groups the commits of a range by workspace area and
lists the signals of a visible change:

```bash
lw qa changes --last
lw qa session resolve docs/specs/episode-page.md
```

The second command prints what a spec promised and what was built, as JSON. A row seed also comes
from an issue record of [QA Intake](qa-intake.md): `lw qa session resolve --issue <id>`. The plan is
one file, `<reportDir>/<slug>.shots.json`.

### Legs {#legs}

A leg says where a row runs. A row lists legs by name:

| Leg | Surface | Target | Device or viewport |
|---|---|---|---|
| `desktop` | web | `playwright` | 1440x900 |
| `mobile-web` | web | `playwright` | Pixel 7 |
| `miniapp` | miniapp | `playwright` | Pixel 7, fake Telegram launch |
| `telegram-fake` | bot | `playwright` | 1280x800, the `/__tg` chat page |
| `telegram-android` | miniapp in real Telegram | `android-adb` | the device that the leg names |
| `safari-ios` | web | `ios-webkit` | the device that the leg names |

A leg whose target is not configured is `n/a` with the reason "no target". It is never dropped. The
targets `android-adb` and `ios-webkit` are the device targets of the library. [QA Devices](qa-devices.md#running-a-leg-on-a-device)
shows how a device leg names its device. A project adds a leg or removes a default one under
`qa.legs`: `legs: { 'safari-ios': false }`.

### Rows {#rows}

A row is one state of one screen. The id is `<screen>.<state-slug>`. This plan has one row for the
episode page of `podcasts`:

```json
{
  "title": "Episode page",
  "generated": "2026-11-20T09:00:00Z",
  "shots": [
    {
      "id": "episode.playing",
      "screen": "episode",
      "state": "playing",
      "source": ["commit:0000000"],
      "legs": ["desktop", "mobile-web"],
      "route": "/episodes/ep-1",
      "fixture": { "arm": [] },
      "act": [{ "kind": "click", "target": "role=button[name=\"Play\"]" }],
      "settle": { "selector": "role=heading[name=\"Episode 1\"]" },
      "expect": "The player shows the elapsed time after the click."
    }
  ]
}
```

| Field | Rule |
|---|---|
| `source` | At least one of `spec:<path>#<id>`, `commit:<sha>` or `issue:<intake-id>`. |
| `route` | Relative to the surface base: `/episodes/ep-1`, never the full URL. |
| `fixture` | `arm` lists the states to arm on the QA database. It is empty when nothing is armed. `persona` and `facts` name entries of the world registry. |
| `act` | Steps of the kinds `click`, `type`, `press`, `scroll`, `wait` and `back`. A `wait` needs `ms` and a `why`. |
| `settle` | Exactly one of `selector`, `artwork`, `video` or `busy`. |
| `expect` | A claim, or `{ text, pageErrors }` for a row that expects a page error. |

### Checking the Plan {#checking-the-plan}

`lw qa session check` validates a plan and prints every problem:

```bash
lw qa session check docs/qa/episode-page.shots.json
```

The check refuses a row with no `source`, a `settle` with none or two rules, a `wait` with no `why`,
and a `fixture.account` key. A bare sleep hides a race, so the plan names what each wait is for.

## Running a Pass {#running-a-pass}

`lw qa session run` runs every row on every leg, records the evidence, and writes the ledger and
`results.jsonl`. `--legs` and `--only` narrow a run:

```bash
lw qa session run docs/qa/episode-page.shots.json
lw qa session run docs/qa/episode-page.shots.json --legs desktop --only episode.playing
```

Start the client before the run. Hand-driven capture is not allowed: only the runner writes evidence.
This keeps every file traceable to a commit.

Before the first row, the run prints its run contract: the credentials, devices, outward actions and
data steps of the plan, each with an item id. The run exits 2 when a credential is empty or an item
has no grant. Rerun with `--allow <item-id>` for each item, or `--allow-all`. The grants stay in
`.lw/qa/consent`, so a rerun of the same plan asks nothing. `lw qa consent show`, `reset` and
`grant <item-id>` read and change the records.

### Evidence {#evidence}

| Evidence | When | File |
|---|---|---|
| Screenshot after settle | Every row, every leg. | `<leg>-<id>.png` |
| Screenshot after each act step | Every row with `act`. | `<leg>-<id>.<n>.png` |
| Video | Every row with `act`, every device row and every row with `video: true`. | `<leg>-<id>.webm` or `.mp4` |
| Trace | Every browser row. | `<leg>-<id>.trace.zip` |
| Console and network log | Every browser row. | `<leg>-<id>.log.jsonl` |

The files go to `<reportDir>/assets/<slug>/`. The ledger `evidence.lock.json` in that folder holds the
`path`, `sha256`, `bytes`, `capturedAt`, `commit`, `dirty`, `leg`, `target`, `row` and `attempt` of
each file.

`results.jsonl` in that folder holds one `RowResult` per line, for each row and leg. A row that
passed on the first attempt looks like this (`ms` is the run time of the row):

```json
{"row":"episode.playing","leg":"desktop","status":"passed","failures":[],"attempts":1,"ms":2410}
```

### Failed Rows {#failed-rows}

The runner fails a row with one of these reasons:

| Reason | Meaning |
|---|---|
| `blank` | A screenshot is blank (`evidence.blankStdDev`). |
| `not-booted` | The client did not boot. |
| `route-drift` | The page left the planned route. |
| `blank-video` | A video is black for too long (`evidence.blackRatio`). |
| `over-budget` | A video is longer than `evidence.videoCapS` seconds. |
| `page-error` | The page raised an error that the row did not expect. |
| `expect` | The claim of the row is not met. |
| `crashed` | The runner failed. |

A device row has up to `evidence.attempts` attempts. A row that needs a capability that its target
lacks is `n/a` with the capability name.

## The Report {#the-report}

The report is `<reportDir>/YYYY-MM-DD-<slug>.md`. Its header lines are `Date`, `Status`, `Range` or
`Spec` or `Issues`, `Legs` and `Coverage`. It has six sections:

| Section | Holds |
|---|---|
| 1. What this run covered | The rows and legs of the plan. |
| 2. What the code claims | The claims that the commits or the spec make. |
| 3. What was seen | The evidence. Generated between the markers `<!-- qa:evidence:start -->` and `<!-- qa:evidence:end -->`. |
| 4. Findings | Each finding as `CONFIRMED`, `SUSPECTED`, `REPRODUCED` or `NOT REPRODUCED`. |
| 5. Not covered | A line with a reason for each row or leg that did not run. |
| 6. How to retest | The commands to run the pass again. |

### Checking and Updating {#checking-and-updating}

```bash
lw qa report update docs/qa/2026-11-20-episode-page.md
lw qa report check docs/qa/2026-11-20-episode-page.md
```

`update` writes the generated parts from the ledger. `check` exits 1 on missing, blank, unembedded or
edited evidence, on an embed outside `assets/<slug>/`, on a missing header line or section, and on a
wrong `Status`. Never edit section 3 by hand: the hash of each file must match the ledger.

### Status {#status}

A new report, before any row runs, opens with this header (the skeleton of `reportSkeleton`):

```text
# QA: Episode page

Date: 2026-11-20
Status: planned
Spec: docs/specs/episode-page.md
Legs: none ran
Coverage: 0 row legs
```

`Status` is computed, and `check` refuses any other value:

| Status | When |
|---|---|
| `planned` | Sections 1 and 2 exist and no row ran. |
| `passed` | Every planned row and leg ran with full evidence and met `expect`. |
| `failed` | One row or more failed. |
| `partial` | No row failed, and one row or leg did not run. |

A ledger entry with the provenance `forged` comes from an inferred seed or a direct row write. It
is no live evidence, so a row leg that only a forged entry reaches counts as not run.

### Rendering and Publishing {#rendering-and-publishing}

`lw qa report render` writes `<reportDir>/dist/<slug>.html`. A report that ran opens with a QA
score gauge from 0 to 100. Its confidence comes from the live coverage (the planned row legs with a
`live` or `mounted` entry) and the evidence (the row legs that passed with a file). Each `CONFIRMED`
finding of section 4 carries a severity tag (`[critical]`, `[high]`, `[medium]` or `[low]`) and
lowers the score. `lw qa report check` fails a `CONFIRMED` finding with no tag. A `SUSPECTED`
finding is read from the code and not reproduced, so it lowers nothing. The page shows each
dimension with its score, its weight and whether it counted. Config `qa.score.weights` sets the
weight of each dimension, and `qa.score.gaugeColor` sets the ring colour (default `#7c3aed`, a
solid purple).

`lw qa publish <slug>` copies the report, the ledger and the evidence to the disk named by
`qa.publish.storage`. Publishing is an outward action: it prints its own run contract and takes
`--allow <item-id>` or `--allow-all`. `lw qa gc --keep <n>` deletes the evidence of all but the `n`
newest reports:

```bash
lw qa report render docs/qa/2026-11-20-episode-page.md
lw qa publish episode-page
lw qa gc --keep 5
```

An issue pass keeps reporter media local. The published text replaces each link with
`reporter media of issue <id> stays local`, and a published text that still names `.lw/qa/intake/`
fails with `qa.publish.intake`.

## Making the Client Testable {#making-the-client-testable}

`lw qa check` is the testability gate. It exits 1 on a finding and prints each as
`<rule> <file>:<line> <message>`. `lw verify` runs it after the steps of `ci.gate` when the `qa`
module is installed:

| Rule | Fails |
|---|---|
| `C1` | A state union that is neither an input nor an output, and an `@qa-states ignore` tag without a reason. |
| `C3` | Client code that reads a QA flag, such as `?qa=`, `isQa` or `window.__qa`. |
| `C4` | A state union that no route of `qa.routeTables` delivers. |
| `S1` | Raw SQL in a `.world.mts`, and a `.feature.mts` with a client route and no `.world.mts` beside it. |
| `S3` | A production build in `qa.buildDirs` that holds the marker `lw-qa-dev-only`. |
| `wait` | `waitForTimeout` in a world file, a plan or a code file under a `qa/` folder. |

The client must behave the same in a pass and in production, so QA code never reaches a build.

## Checking Server Rendering {#checking-server-rendering}

`lw qa ssr [app]` checks that each server-rendered page looks the same before and after
hydration. It needs the server bundle of `lw build <app>`, else it exits 2. It boots the QA app of
`qa.app` on the QA world, serves it on `127.0.0.1` and stops it at the end. `--url <origin>` visits
a running server instead:

```bash
lw build client
lw qa ssr client
```

The run visits each page route of the app. A route with parameters takes the URLs of the
`examples` export of its page ([Pages and Loaders](../basics/pages-loaders.md#the-page-file)). A
route with parameters and no examples is `skipped`. A page that renders in the browser only
(`ssr: false` on the page, the group or the app) is `client-rendered`. For each URL, at 390 px and
1440 px (`--widths`), Chromium takes screenshot A with scripts off. It takes screenshot B with
scripts on, once the network is quiet for 500 ms. A URL passes when:

- 0.1 % of the pixels differ at most. The boxes of `[data-lw-volatile]` and
  `[data-lw-client-only]` elements are masked.
- Hydration removed 0 nodes from `#app`. A removal inside a `[data-lw-client-only]` box is its
  mount and does not count.
- The console holds no error.
- No `[data-lw-client-only]` box changed its size.

Mark a video, an animation or a live clock with `data-lw-volatile`. The report notes a page whose
client sets no `lw:hydrated` performance mark. The command exits 1 when a URL fails.

A page behind sign-in needs a reader. With `--persona <id>`, or with config `qa.sessionRoute`, the
run signs a QA persona in through `POST /__qa/session`. The persona is `--persona`, else the first
of the world files. Each browser context then starts with the session cookie. The `qa` module
mounts that route only with `qa.routes` on. Without it the run goes on signed out and prints one
line that says so. Never set `qa.routes` in production: the boot refuses it there with
`qa.routes.production`. The route waits `qa.sessionCheckTimeoutMs` (10000 by default) for the
session route, then answers 502 `qa.session.check`.

`--mini` checks the Mini App under its mount. The run launches each URL as a QA persona, signed
with the QA token of the first bot of `telegram.bots`. Screenshot A blocks the scripts of the app
origin only, so the Telegram theme script and the SDK still run. The run holds the `initData`
exchange (`qa.miniappSessionRoute`) until B is taken. It then releases the exchange, and a box
outside `[data-lw-session-gate]` that moves fails the URL.

The report goes to `--out`, default `.lw/qa/ssr/<run id>/`. It holds `report.json`, `report.txt`
and the two screenshots of each URL and width. The command needs `@playwright/test` and `sharp`.

## Worlds, States and Devices {#worlds-states-and-devices}

A `world` holds the personas and facts that a row arms. `lw qa world reset` seeds the QA database, and
`lw qa fixture arm <fact>` arms a fact. The database name defaults to `<dev.project>_qa`, and the stack
refuses any other name and any host that is not loopback. The `states` submodule scans the client for
state unions with `lw qa states scan` and plans one row per state with `lw qa sweep plan`. Rigs and
real devices come from the device targets of the library, driven with `lw qa device <verb>`
([QA Devices](qa-devices.md)).

`lw qa states run` photographs each member of each state union. `lw qa paths crawl` finds the taps
that reach each route. Both read the route tables of `qa.routeTables`. An optional segment `/:x?`
matches an address with the segment and without it, and a run opens the route without it. A route
table row may wrap its path in a function, such as `localized(ROUTES.latest)`. The scan reads the body
of the wrapper when the client sources hold it. `qa.routeWrappers` gives the prefix of a wrapper
from a package, for example `{ localized: '/:lang?' }`.

`qa.states.delivery` and `qa.states.mounts` name tracked JSON files with the delivery descriptors
and the mount hints of each union. A key outside the schema or a union that the scan does not find
stops the run with `qa.states.descriptors`. `fixture.persona` of a descriptor or of mount hints signs
a persona in before the capture. When the browser, the context or the page closes, that capture
fails as `crashed` and the run goes on in a new session.

The crawl lists only the controls that a person can press. A control under another element, outside
an open modal dialog or inside an `inert` subtree is left out. A launch sheet over the root hides
the links under it, so the crawl clears overlays first:

```ts
qa: {
  paths: {
    dismiss: ['[data-overlay-close]', { role: 'button', name: 'Close' }, { key: 'Escape' }],
    overlayWaitMs: 3000,
    fixture: { persona: 'reader' },
  },
},
```

After each settle, the crawl waits up to `overlayWaitMs` (default 0) for an overlay, then presses
each `dismiss` entry in order. Each dismiss goes to `dismissals` in `targets.<leg>.json`. A crawl
step has 30 s at most, and a step that fails or runs out is marked and skipped. After a crash, the
crawl opens a new session and goes on. The route it worked on gets `crashed`, and the run exits 1.

## Passes, Code Reviews and Spec Audits {#review-path}

A pass is one of three checks of a change. Each one answers its own question, so none replaces
another:

| Question | Check | Proof |
|---|---|---|
| Is the changed code correct? | `/code-review`, which reads `REVIEW.md` of your project | A file and a line. |
| Does the running app do it? | A QA pass, with the `lw-qa-pass` skill | A screenshot, a video or a trace in the ledger. |
| Is each requirement built? | The `lw-spec-audit` skill | A row with evidence for each requirement. |

The checks share their words. `CONFIRMED` means reproduced, and `SUSPECTED` means read from the code.
The severities `critical` and `high` of a finding equal the level Important of a code review, and
`medium` and `low` equal Nit. A code review marks a claim about a visible page as `SUSPECTED` until a
row of a pass shows it.

The config key `harness.verifySkill` names the skill that runs the app check. With the `qa` module
enabled, `lw harness sync` sets it to `lw-qa-pass`. See
[The App Check and the Gate Files](../getting-started/lw-cli.md#app-check-and-gate-files).

> [!NOTE]
> The framework repository checks its own changes in its playground. `pnpm lw-qa` runs rows there on
> a devbox host and copies the evidence back. `playground/README.md` describes it.

## Reference {#reference}

- [Module qa](../reference/modules/qa.md): every config key, command and export.
- [The QA library](https://github.com/launchwrighthq/qa): the engine, its `lw-qa` command and its skills.
- [QA Devices](qa-devices.md): device legs, rigs and `lw qa device`.
- [QA Intake](qa-intake.md): bug reports read into issue records.
- [Test Tiers](test-tiers.md): the `e2e` tier, a test in the gate that a pass does not replace.
- [Getting Started](getting-started.md): `lw test` and the test targets.
- [Tunnels](../digging-deeper/tunnels.md): the module that the `qa` module requires.
- [Deployment](../getting-started/deployment.md): the environments that a QA route must never reach.
