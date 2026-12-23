---
title: Lab
sources:
  - modules/lab/README.md
  - modules/lab/module.toml
  - modules/lab/ts/src/config.mts
  - modules/lab/ts/src/index.mts
  - modules/lab/ts/src/provider.mts
  - modules/lab/ts/src/tokens.mts
  - modules/lab/ts/src/commands/lab.command.mts
  - modules/lab/ts/src/services/meta.mts
  - modules/lab/ts/src/services/answer.mts
  - modules/lab/ts/src/services/run.mts
  - modules/lab/ts/src/services/experiments.mts
  - modules/lab/ts/src/services/starters.mts
  - modules/lab/ts/src/services/starter-files.mts
  - modules/lab/ts/src/services/status.mts
  - modules/lab/ts/src/services/check.mts
  - modules/lab/ts/src/services/answers.mts
  - modules/lab/ts/src/services/answer-results.mts
  - modules/lab/ts/src/services/blind.mts
  - modules/lab/ts/src/services/runs.mts
  - modules/lab/ts/src/services/data-input.mts
  - modules/lab/ts/src/services/cost.mts
  - modules/lab/ts/src/services/server.mts
  - modules/lab/ts/src/services/files.mts
  - modules/lab/ts/src/http/route.mts
  - modules/lab/ts/src/app/index.mts
  - modules/lab/ts/src/app/services/sdk.mts
  - modules/lab/ts/src/app/services/extend/types.mts
  - modules/lab/ts/src/ui/services/devices.mts
  - modules/lab/ts/src/ui/services/shots.mts
  - modules/lab/ts/src/ui/services/kit-mount.mts
  - modules/lab/ts/src/services/kit-protocol.mts
  - modules/lab/ts/src/services/story-catalogue.mts
  - modules/lab/ts/src/commands/lab-kit.mts
  - modules/lab/ts/src/ui/services/kit-cell.mts
  - modules/ui/ts/src/stories/index.mts
  - modules/ui/ts/src/stories/services/controls.mts
  - modules/lab/py/src/launchwright/lab/commands/run_command.py
  - modules/lab/py/src/launchwright/lab/services/cost.py
  - modules/kernel/ts/src/services/intervals.mts
synced:
  commit: 989a78477
  hash: sha256:93e490d5f1452db7ab13ebd9de78658b5fd82a7f08feca373caaa63e5bed1090
---

# Lab

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
- [The lab Folder](#the-lab-folder)
  - [Creating an Experiment](#creating-an-experiment)
  - [The meta.json File](#the-meta-json-file)
  - [Variants](#variants)
- [The Four Types](#the-four-types)
  - [UI Experiments](#ui-experiments)
  - [Data Experiments](#data-experiments)
  - [Model Experiments](#model-experiments)
  - [Review Experiments](#review-experiments)
- [The Lab App](#the-lab-app)
  - [The Regions](#the-regions)
  - [The Shared Parts](#the-shared-parts)
- [The Lab UI](#the-lab-ui)
  - [Switchers](#switchers)
  - [Grid and Focus Modes](#grid-and-focus-modes)
  - [Devices and Platforms](#devices-and-platforms)
  - [Shots](#shots)
- [Answers](#answers)
  - [Kinds of Answer](#kinds-of-answer)
  - [The Transport](#the-transport)
  - [Blind Questions and Results](#blind-questions-and-results)
- [Runs](#runs)
  - [Cost Gates](#cost-gates)
  - [Sharing Runs](#sharing-runs)
- [Closing an Experiment](#closing-an-experiment)
- [Custom Pages and Extensions](#custom-pages-and-extensions)
  - [Custom Pages](#custom-pages)
  - [Extensions](#extensions)
- [The Kit Section](#the-kit-section)
  - [Writing a Story](#writing-a-story)
  - [Controls and Presets](#controls-and-presets)
  - [Apps That Render Stories](#apps-that-render-stories)
  - [Static Kit Frames](#static-kit-frames)
- [The Gate Check](#the-gate-check)
- [The Lab and A/B Tests](#the-lab-and-ab-tests)
- [Reference](#reference)

## Introduction {#introduction}

The `lab` module keeps the offline experiments of a project in `lab/`, one folder per experiment.
An experiment answers one question before you build something. It holds two or more variants and
the data to compare them. People look at the variants in the Lab app, answer a question, and the
owner picks one variant. This page follows the `podcasts` project through four experiments: a
pricing page, a feed ranking rule, a model for show notes and a blind vote on intro voices.

## Adding the Module {#adding-the-module}

```bash
lw add lab
```

The module requires `kernel` and `dev`. The submodules `app` (the Lab app) and `ui` (the live mount
of the product's components) are on by default. They are the subpaths `@launchwrighthq/lab/app` and
`@launchwrighthq/lab/ui` of the package. `ui` needs `client`, `ui`, `build` and `testing`.
The submodule `model` needs `llm`, because a model experiment calls it. When the project has `ci`,
`lw add` appends the gate step `lab` to `modules.ci.gate`.

The module has a TS side, `@launchwrighthq/lab`, and a Python run surface, `launchwright-lab`. TS
owns the Lab app, the server, the checks, the `ui` type and TS data runs. Python owns model runs and
Python data runs, through the console script `lw-lab`. The lab has no database table. It writes
files in `lab/` only.

## Configuration {#configuration}

The config section is `lab`. The `podcasts` project adds a small phone and a judge profile:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    // ...
    lab: {
      devices: { 'small-phone': { width: 360, height: 640, scale: 2 } },
      judgeProfile: 'judge',
    },
  },
});
```

| Key | Default | What it does |
|---|---|---|
| `devices` | `{}` | Devices by name, `{ width, height, scale }`. A device of the same name as a default replaces it. |
| `serve` | `['lab/', 'apps/*/src/', 'brand/', 'docs/specs/', 'node_modules/@fontsource*/']` | The repository paths that the Lab server serves under `/lab/files/`. A `*` matches one path segment. |
| `maxFileBytes` | `5000000` | The largest tracked file in `lab/`. |
| `judgeProfile` | none | The `llm` profile of the `judge` scorer. |
| `client` | `apps/client/vite.config.ts` | The Vite config of the client, for the live frames of a `ui` experiment. |
| `port` | `4801` | The preferred port of `lw lab open`. |
| `bodyMaxBytes` | `1000000` | The largest request body that the Lab server takes. A larger body gets 413 `lab.request.size`. |
| `apps` | `['apps/console/vite.config.ts']` | More Vite configs whose kit renders stories in the Kit section, after `client`. A missing file is left out. |
| `kit.css` | `[]` | Project CSS files that every Kit frame loads after the theme CSS. |

The Python settings `LabSettings` hold the same keys.

## The lab Folder {#the-lab-folder}

Every experiment is one folder `lab/<slug>/`. The `podcasts` project has these:

```text
lab/
  pricing-page/           ui
  pricing-page-2/         ui, follows pricing-page
  feed-ranking/           data
  show-notes-model/       model
  intro-voice/            review
```

- The slug is lowercase words of letters and digits joined by `-`, at most 48 characters
  (`SLUG_RE`).
- A slug holds no date, and `meta.json` has no date field. The Lab app orders experiments by their
  last git change. A folder with no commit counts as changed now.
- The slug is unique in `lab/`. A second round of one question is a new experiment, with `follows`
  set to the earlier slug.
- An experiment stays after it closes. Its folder never moves and is never deleted.
- Nothing outside `lab/` imports a file inside it. An experiment may import the product's code.

Keep the run ledger and the outputs out of git. `lab/.gitignore` holds:

```text
*/runs/*/records.jsonl
*/runs/*/out/
*/runs/*/stop
```

### Creating an Experiment {#creating-an-experiment}

`lw lab new` writes the folder, `meta.json` and the starter files of the type:

```bash
lw lab new pricing-page --type ui --spec docs/specs/pricing-design.md
```

| Type | Starter files |
|---|---|
| `ui` | `variants/current.tsx`, `variants/a.tsx` |
| `data` | `input/`, `variants/current.mts` |
| `model` | `cases.jsonl`, `variants.json`, `rubric.md`, with the scorer `judge` |
| `review` | `items/`, with a blind `pair` question |

`--spec` names the spec that uses the experiment. The file must exist in a spec folder of
`.agents/harness.toml`, else in `docs/specs/`. `--follows` names the earlier round. The command
refuses a bad slug with `lab.slug.invalid` and a taken slug with `lab.slug.taken`. The second
message proposes the next free slug, such as `pricing-page-2`.

### The meta.json File {#the-meta-json-file}

Every experiment has one `meta.json`. The zod schema `labMeta` checks it, and an unknown field
fails. This is the pricing experiment after its pick:

```json
{
  "title": "Pricing page",
  "type": "ui",
  "status": "picked",
  "question": "Which pricing page do we build for the pro plan?",
  "variants": [
    { "id": "current", "name": "Current" },
    { "id": "a", "name": "Price first", "caption": "Yearly price above the fold\nBorrows the plan table" },
    { "id": "b", "name": "Features first" }
  ],
  "ask": { "kind": "choice", "question": "Which variant would you ship?" },
  "spec": "docs/specs/pricing-design.md",
  "picked": ["a"],
  "note": "layout of a, button of b"
}
```

| Field | Required | Meaning |
|---|---|---|
| `title` | yes | One line for the list. |
| `type` | yes | `ui`, `data`, `model` or `review` (`EXPERIMENT_TYPES`). |
| `status` | yes | `open`, `picked`, `shipped` or `dropped` (`STATUSES`). |
| `question` | yes | The one question that the experiment answers. |
| `variants` | yes, except `ui` | `{ id, name, caption? }`. A `ui` experiment may leave it out, and the app reads `variants/`. |
| `ask` | yes for `review` | What people answer: `{ kind, question, labels?, blind? }`. |
| `spec` | no | The spec that uses the experiment. The file must exist. |
| `follows` | no | The slug of the earlier round. It must exist. |
| `picked` | with `picked` and `shipped` | A list of variant ids. |
| `note` | no | One line about the pick. |
| `ref` | with `shipped` | The commit or version where the pick landed. |
| `reason` | with `dropped` | Why the experiment stopped. |
| `abtest` | no | The live A/B test that follows the pick. |
| `ui` | no | The first view of a `ui` experiment: `devices`, `platforms`, `states`. |
| `scorer` | yes for `model` | `exact`, `judge` or `script`. |
| `charts` | no | The charts of a `data` experiment: `{ kind: 'bar' \| 'line', x, y }`. |
| `custom` | no | `{ page, reason }`: a custom page. |
| `extend` | no | `{ reason, tab? }`: the experiment has `extend.tsx`. |

`contracts/lab/meta.schema.json` is the JSON schema of the same shape. The Python package checks it
with the pydantic model `LabMeta`. Both runtimes pass the golden cases in
`modules/lab/fixtures/golden/`.

### Variants {#variants}

"Variant" is the one word for a design, a rule, a model or a voice. Every type compares variants in
the order of `variants`.

- The id `current` is the shipped state. In `ui` it mounts the shipped component. In `data` and
  `model` it is the present rule or model profile. The view then shows today next to the proposals.
- A caption has two lines at most: the idea, and what it borrows.
- A pick names one variant id or more. A mixed pick lists each id and says the mix in `note`.

## The Four Types {#the-four-types}

| Type | Question | The experiment holds | It asks people |
|---|---|---|---|
| `ui` | Which screen design do we build? | One `.tsx` file per variant and fake data. | Optional. |
| `data` | Which rule or query gives the better result? | One input and one `transform` file per variant. | Optional. |
| `model` | Which model, prompt or setting do we use? | Test cases and a list of variants. | Optional, per case. |
| `review` | What do people think of these items? | Items, one per variant, and the question. | Always. |

### UI Experiments {#ui-experiments}

```text
lab/pricing-page/
  meta.json
  variants/
    current.tsx        export default: the shipped component, imported from the app
    a.tsx              export default: variant a, built from the product's components
    b.tsx
  fixtures.mts         optional: fake API answers and props for each state
  shots/               written by lw lab shot
  answers/             written by the answer kit
```

A variant file default-exports one component of the project's UI kit, Solid or React. It may export
`states`, a map of state name to props:

```tsx
import { Pricing } from '../../../apps/client/src/screens/pricing.tsx';

export const states = {
  monthly: { billing: 'month' },
  yearly: { billing: 'year' },
};

export default function PriceFirst(props: { billing: 'month' | 'year' }) {
  return <Pricing layout="price-first" billing={props.billing} />;
}
```

`fixtures.mts` may export `handlers` (the answers of the `client` fake transport), `states` (props
per state, which the `states` of a variant file override) and `setup(ctx)`. A variant that calls the
API gets the fake answers and never reaches a server. The frames build with the project's own client
config (`lab.client`), so the theme, the tokens, the fonts and the translations are the product's.

### Data Experiments {#data-experiments}

```text
lab/feed-ranking/
  meta.json
  input/               the input files, 5 MB each at most
  input.json           or: storage keys with their sha256, for a large input
  variants/
    current.mts
    recency.mts
    listen-time.mts
  runs/<run id>/
```

Each variant exports `transform(input)`. It returns `rows`, a list of objects, and `metrics`, a map
of name to number:

```ts
export function transform(input: { shows: Array<{ id: string; listens: number }> }) {
  const rows = [...input.shows].sort((a, b) => b.listens - a.listens);
  return { rows, metrics: { top10Listens: rows.slice(0, 10).reduce((s, r) => s + r.listens, 0) } };
}
```

The input is every file of `input/`: a `.json` file parsed, a `.jsonl` file as a list, and other
files as text. A Python variant is `variants/<id>.py` with `def transform(input)`. One experiment
uses one language, and a mix of `.mts` and `.py` fails. The view shows the metric table, the charts
of `meta.json` `charts`, and the first rows of each variant side by side.

`input.json` names a large input by storage key:
`{ "<name>": { "key": "<storage key>", "sha256": "<hex>" } }`. `lw lab run` reads each key through
the default driver of the `storage` module and checks the sha256. For a Python data run, the TS side
copies the bytes of each key into a temporary folder and gives `lw-lab` the map `inputFiles` in its
settings. `lw-lab` reads the files and checks the sha256 again. The folder goes when the run ends. A run whose `input.json` names a key
in a project without the `storage` module refuses with `lab.input.reader`.

### Model Experiments {#model-experiments}

```text
lab/show-notes-model/
  meta.json            scorer, ask (optional)
  cases.jsonl          one case per line: {id, input, expected?}
  variants.json        [{id, profile?, model?, prompt?, params?, price?, shape?}]
  task.py              optional: def run(variant, case) -> output
  rubric.md            the rubric of the judge scorer
  score.py             optional: def score(case, output) -> {score, passed, why}
  runs/<run id>/
```

A variant names an `llm` profile or a model, a prompt and its settings. Without `task.py`, the task
is one chat call with the case input. `price` overrides the `llm` price table for one variant, as
`{ in_per_1m, out_per_1m }` in USD. `shape` names a GPU shape. `task.py` may return a `TaskOutput`
with its tokens and USD:

```python
from launchwright.lab import TaskOutput


def run(variant: dict, case: dict) -> TaskOutput:
    notes = summarize(case["input"], model=variant["model"])
    return TaskOutput(output=notes.text, tokens_in=notes.tokens_in, tokens_out=notes.tokens_out)
```

| Scorer | Score |
|---|---|
| `exact` | The output equals `expected`. |
| `judge` | The profile `lab.judgeProfile` scores the output with `rubric.md`. |
| `script` | `score.py` gives `{ score, passed, why }`. |

The view shows one row per variant with the score, the pass rate, the failure rate, latency p50 and
p95, tokens, USD per call and total USD. A case opens the outputs of every variant side by side, each
with its score and the reason of the judge. With `ask`, the answer panel asks people about the open
case, and their answers count next to the scorer.

### Review Experiments {#review-experiments}

```text
lab/intro-voice/
  meta.json            ask: {kind: pair, blind: true}
  items/<item>/<variant>.<ext>   audio, video, image or text
  answers/<person>/<item>.json
  key.json             the order each person saw
```

The view is the answer kit at full size. It shows one item at a time with its variants, the answer
controls under them, and the progress. After the last answer, or after `lw lab unblind`, the
results show below.

## The Lab App {#the-lab-app}

`lw lab open` serves the Lab app and prints its URL:

```bash
lw lab open pricing-page
```

With a slug, the URL opens that experiment. The framework writes the app once, in React, in
`@launchwrighthq/lab`. The command serves it from
the package through its own Vite server, so the project adds no build config. An experiment adds no
HTML, CSS or app code. The app reads the files of the experiment and shows the view of its type.

The server listens on `127.0.0.1` under `/lab/`. Its port comes from the port registry of `dev`,
with `lab.port` as the first choice. It refuses a request whose `Host` header is not its own
address. It accepts a write (an answer, a pick or a drop) only as a POST with the session token of
the run. It never serves a path segment that starts with a dot, or a path outside `lab.serve`.

### The Regions {#the-regions}

| Region | Where | What it holds |
|---|---|---|
| Sidebar | Left, always | Every experiment, grouped by type, with a status dot and the USD it spent. A filter for open or all. |
| Header | Top | The title, the type, the status, the question, the spec link, and the Pick and Drop buttons. |
| View | Middle | The view of the type. |
| Answer panel | Right, only with `ask` | The question, the answer controls and the answers so far. |

The home screen lists every experiment in the view region. Open experiments come first, then the
newest git change. A later round sits above the earlier one. A folder with a bad `meta.json` shows as
a red row that names the fault. A `custom` or `extended` badge marks an experiment with a custom page
or an extension.
`lw lab list [--type <type>] [--status <status>] [--json]` prints the same list in the terminal.

### The Shared Parts {#the-shared-parts}

Five parts make every view. A type view only arranges them.

| Part | What it does | Used by |
|---|---|---|
| Shell | The sidebar, the header, the Pick and Drop buttons, and the regions. | Every type. |
| Lab UI | Live components in device frames, the switchers, grid and focus modes, shots. | `ui`. |
| Compare views | A metric table with one column per variant, row tables side by side, a bar or line chart, outputs side by side with a score. | `data`, `model`, and the results of `review`. |
| Answer kit and transport | The answer controls, the name of the person, one answer schema, one route, one file layout, the blind rule and the results. | `review` always, the other types with `ask`. |
| Run engine | Run folders, resume, stop, cost gates, the TS runner and the Python runner. | `data` and `model`. |

## The Lab UI {#the-lab-ui}

The Lab UI is the view of a `ui` experiment. It mounts the live components of each variant in device
frames. Each frame is an iframe at the real viewport of its device, scaled to fit. Under the frame
are the device name, the size, and an "open alone" link that opens the frame in its own tab.

### Switchers {#switchers}

The toolbar above the view is the same in every `ui` experiment.

| Switcher | Choices | Effect |
|---|---|---|
| Variants | The variants, on or off. | Which variants show. |
| Device | `phone`, `tablet`, `desktop`, `lab.devices` and the QA legs. | Which device frames show. |
| Platform | `web`, `telegram`, `pwa`. | What the `Platform` seam reports in each frame. |
| Theme | `light`, `dark`. | The product theme in each frame. |
| Locale | The locales of the project. | The translation in each frame. |
| State | The states of the variant files. | The props of each frame. |
| Mode | Grid, Focus. | The layout of the frames. |

A change reloads the frames. The URL keeps every choice, so a link opens the same view. `meta.json`
`ui` sets the first view: `devices` (default `phone` and `desktop`), `platforms` (default `web`) and
`states` (default every state).

### Grid and Focus Modes {#grid-and-focus-modes}

Grid mode shows each variant in a row and each device in a column. It takes several devices. Focus
mode shows one variant on one device at full size. In focus mode, the keys 1 to 9 and the arrow keys
change the variant.

### Devices and Platforms {#devices-and-platforms}

| Device | Viewport | Scale |
|---|---|---|
| `phone` | 390 x 844 | 3 |
| `tablet` | 820 x 1180 | 2 |
| `desktop` | 1440 x 900 | 1 |

`lab.devices` adds or replaces devices. With `qa` installed, each QA leg that has a viewport joins
the list under the leg name, so one device name means one size across QA and the lab. A QA leg with
the name of a lab device fails with `lab.devices.duplicate`.

| Platform | What the frame gets |
|---|---|
| `web` | `webPlatform`. |
| `telegram` | `createTelegramPlatform` over the dev fake Telegram host and its theme. The frame draws the Mini App header bar. |
| `pwa` | `pwaPlatform` in display mode `standalone`. |

### Shots {#shots}

```bash
lw lab shot pricing-page
```

The command opens each frame in headless Chromium and writes
`shots/<variant>-<state>-<device>-<platform>.webp`. It deletes the shots of frames that no longer
exist. A closed experiment shows its shots in place of the live frames, because its variants are not
built again.

## Answers {#answers}

The answer kit collects what people think. One answer schema, one route and one file layout serve
every type.

### Kinds of Answer {#kinds-of-answer}

`meta.json` `ask` names one kind (`ANSWER_KINDS`):

| Kind | The person answers | Example |
|---|---|---|
| `choice` | One variant id. | "Which variant would you ship?" |
| `pair` | `a`, `b` or `tie` between two variants. | "Which voice is better?" |
| `label` | One label of `labels` (default `good`, `redo`). | "Is this good enough alone?" |
| `rating` | A whole number from 1 to 5. | "How clear are these notes?" |

Every kind takes an optional note. An answer is about one item:

| Type | Item |
|---|---|
| `ui`, `data` | `main`: the experiment as a whole. |
| `model` | One case id. |
| `review` | One item folder. |

### The Transport {#the-transport}

1. The person types a name once. The browser keeps it.
2. The answer control posts `{ item, kind, value, note?, person }` to
   `/lab/api/experiments/<slug>/answers`, with the session token in the `x-lab-token` header.
3. The server checks the body with `answerInput`. It adds the time and the sha256 of each file that
   the person judged, and stores the `answerRecord`.
4. The server writes `answers/<person>/<item>.json`. A second answer replaces the first, so an answer
   never counts twice.
5. `GET /lab/api/experiments/<slug>/answers` gives the answers of the person, the items in
   `reopened`, and the results.

When a file that an answer judged changes, its sha256 differs and the answer opens again. It counts
nowhere until the person answers again. The item comes back in `reopened`, and the answer panel and
the review view show the notice "Your answer was opened again: a file changed." The review view
counts the item as not answered. The answer files are tracked in git, because they are the record of
the decision.

### Blind Questions and Results {#blind-questions-and-results}

`blind: true` hides the variant names. `pair` shows A and B, and the other kinds show the variants in
a shuffled order. A seed of the slug, the person and the item fixes the order, and `key.json` keeps
the order that each person saw. Each person sees only their own answers until their last answer.
`lw lab unblind <slug>` shows the results to everybody before that.

In a blind `review`, the browser never learns which variant a side shows. The media of a side loads
by its letter, so no URL names the variant. A `choice` answer posts the side letter, such as `A`.
The server finds the variant on that side in the order of the person, and stores the variant id.
The answers of the person come back with the side letter again. A letter with no side refuses with
`lab.answer.side`.

| Kind | Result per variant |
|---|---|
| `choice` | The count of each variant. |
| `pair` | The win rate, with a tie as half, and its 95 % Wilson interval. For each pair, the Newcombe difference. |
| `label` | The share of each label, with its 95 % Wilson interval. |
| `rating` | The mean and the count. |

`wilson` and `newcombe` come from `@launchwrighthq/kernel`. [A/B Tests](../payments-growth/ab-tests.md)
uses the same functions.

## Runs {#runs}

`lw lab run` runs a `data` or a `model` experiment. A run is a folder:

```text
runs/20260101-1200-00000000/
  run.json          tracked: commit, variants, input hashes, flags, result per variant
  records.jsonl     git-ignored: one line per finished unit; the resume ledger
  out/              git-ignored: outputs, such as audio, images or long text
  stop              a marker; the run stops at the next unit
```

The run id is the start time and the short commit. `lw lab run <slug>` resumes the newest unfinished
run when its commit, variants and inputs match. Otherwise it starts a new run. `lw lab stop <slug>`
writes the `stop` marker.

```bash
lw lab run feed-ranking
lw lab run show-notes-model --allow-network --max-usd 2 --concurrency 1,8
lw lab stop show-notes-model
```

`lw lab run` runs a TS data variant in process. It sends a Python data variant and every model run to
`uv run lw-lab run <slug>`. Both sides write `run.json` by the schema `runRecord`. The `lw-lab` exit
code is 0 for a finished run or a dry run, 1 for a regression, 2 for a refusal or bad input, and 3 for
a stopped run.

`--concurrency 1,8,32` runs each variant at each level. `--baseline <run id>` exits 1 when a case
that passed in the baseline fails now, and names each case.

### Cost Gates {#cost-gates}

A run can spend money, so it checks these rules before the first call:

| Case | Rule |
|---|---|
| A variant calls a provider outside the machine | `--allow-network` is required. |
| A variant has a `shape` | `--rent` is required. |
| Either case | `--max-usd <n>` is required. The run stops when its total reaches `n`. |
| A paid variant has no price | The run stops before the first call and names the variant. |
| `--dry-run` | Prints the units and the estimated USD per variant, and calls nothing. |

A call through the `fake` or `llama-cpp` driver, or through an `openai-compatible` server on this
machine, is local and costs 0. A missing price is unknown, never 0. Run a paid experiment with
`--dry-run` first:

```bash
lw lab run show-notes-model --dry-run --allow-network --max-usd 2
```

### Sharing Runs {#sharing-runs}

The outputs of a run stay out of git, so another developer does not get them with a pull. A mirror
set of the [Project Assets](assets.md) module shares them through a store:

```ts
assets: {
  stores: { exp: { driver: 's3', endpoint: 'https://<account>.eu.r2.cloudflarestorage.com', bucket: 'podcasts-exp', region: 'auto' } },
  sets: { 'lab-runs': { paths: ['lab/*/runs'], store: 'exp', mode: 'mirror' } },
},
```

Replace the placeholder `<account>` with the account id of the store. Each `run.json` stays in
git: a set skips every file that git tracks. So the mirror set of `lab/*/runs` moves only the
git-ignored files of each run, such as `records.jsonl` and `out/`, and a pull never replaces a
tracked `run.json`.

```bash
lw assets push lab-runs --apply     # upload the new runs
lw assets pull lab-runs --apply     # download the runs of the other developers
```

A push refuses a file that another developer changed in the store since your last sync. The
symlink `runs/latest` travels as the object `runs/latest.symlink`, and a pull makes it again. The
store keys `ASSETS_EXP_ACCESS_KEY_ID` and `ASSETS_EXP_SECRET_ACCESS_KEY` live in `.env.local`.

## Closing an Experiment {#closing-an-experiment}

| From | Action | To | Writes |
|---|---|---|---|
| `open` | `lw lab pick <slug> <variant...>`, or Pick in the header | `picked` | `picked`, `note`. The shots first. |
| `picked` | `lw lab ship <slug> --ref <sha or version>` | `shipped` | `ref`. The experiment must have `spec`. |
| `open` or `picked` | `lw lab drop <slug> --reason <text>`, or Drop in the header | `dropped` | `reason`. |
| `picked` | Pick again | `picked` | The new pick replaces the old one. |

```bash
lw lab pick pricing-page a b --note "layout of a, button of b"
lw lab ship pricing-page --ref 1.4.0
lw lab drop intro-voice --reason "the narrator left the show"
```

`lw lab pick` takes the shots first and stops when a shot fails (`lab.pick.shots`). `--no-shots`
skips them. `--ref` names a commit, or a version such as `1.4.0` whose tag `v1.4.0` exists. `shipped` and
`dropped` are final. A new attempt is a new experiment with `follows`. Only the owner picks. The Pick
dialog shows the answers next to each variant.

## Custom Pages and Extensions {#custom-pages-and-extensions}

The type views cover most experiments. Two escapes exist for the rest, and the lab keeps each one
visible.

| Escape | Allowed when | The check | The list |
|---|---|---|---|
| Custom page | An adopted hand-made page, or no type view fits. | A notice with the reason. | A `custom` badge. |
| Extension | One experiment needs one control that the parts lack. | A notice with the reason. | An `extended` badge. |

Avoid both. When two experiments need the same extension, move it into a shared part of the module.

### Custom Pages {#custom-pages}

A custom page is for backwards compatibility, such as a hand-made page from before the lab:

```text
lab/share-buttons/
  meta.json            custom: {page: "index.html", reason: "hand-made before the lab"}
  index.html
  page.css, page.js
```

- The shell keeps the sidebar, the header and the answer panel. The view region shows the page in an
  iframe. For a `ui` experiment, the page shows in the device frames of the Lab UI.
- The page loads product files by repository path under `/lab/files/`, such as
  `/lab/files/apps/client/src/styles/tokens.css`. The server serves only `lab.serve`. It adds
  `html,body{height:auto;overflow-y:auto}` last in the head, so a page that loads the app tokens
  still scrolls.
- The page answers through the SDK:

```ts
// <script type="module" src="/lab/sdk.js"></script>
await window.lab.answer({ item: 'main', kind: 'choice', value: 'a', note: 'clearer price' });
const results = await window.lab.results();
const experiment = await window.lab.experiment();
```

The SDK uses the same route and schema as the answer kit. It reads the token from the `lab-token`
meta tag and the person from the name that the app keeps.

### Extensions {#extensions}

An extension adds a control to one experiment without a full page. `extend.tsx` exports React
components for up to three slots, and `meta.json` `extend` gives the reason:

```tsx
import type { LabExtensionProps } from '@launchwrighthq/lab/app';

export function toolbar({ lab }: LabExtensionProps) {
  return <span>Yearly price: {lab.switches['variant'] === 'a' ? '$48' : '$60'}</span>;
}
```

| Slot | Where it mounts | Example |
|---|---|---|
| `toolbar` | After the switchers of the type view. | A slider for a price that the frames read. |
| `tab` | A tab next to the type view, named by `extend.tab`. | A table of shot sizes. |
| `below` | Under the type view. | A note with a measured number. |

Each component gets one prop, `lab`: the experiment, the switcher values, the newest run, and the
`answer` and `results` calls of the SDK. It gets no other app state. The Vite server of the app loads
`extend.tsx`, so the extension shares the React of the app. A load or render failure shows in the
slot with the error, and the rest of the view works. An extension cannot replace the shell, the type
view or the answer panel. A need that big is a custom page.

## The Kit Section {#the-kit-section}

The Kit section of the Lab app shows every component of the UI kit and of the project. Open it from
the Kit link at the top of the sidebar, or go to `/lab/kit/`. It fills the window, with its own
top bar: the component search (Ctrl+K or `/`), a light or dark look that the browser keeps, and a
link back to the experiments.

The overview shows each group as a grid of live tiles, one per component, in the theme of the
project. A click on a tile opens the component. The nav on the left lists the groups of the kit
first (Controls, Inputs, Overlays, Content, Navigation, Feedback, Client), then the groups of the
console parts (Charts, Dashboard, Grid) in a React kit, then the groups of the project.

A component page has four tabs:

1. Preview: the component in the middle of a stage, the switchers of the kit, the device, the
   platform, the theme and the locale, the code of the current props under the stage, and the
   inspector on the right. The inspector holds the presets, one field per prop, and the log of the
   callback props. The `Canvas` device fills the stage with no scale.
2. Variants: every preset of the component side by side, one tile each.
3. Code: the import line and the JSX of the current props, with a Copy button.
4. Props: name, type, default and one line for each prop.

A props edit goes to the frame as a message, so the frame does not reload and keeps its focus. The
URL holds the component, the preset, the changed props and the switchers. A copied link opens the
same page, for example `/lab/kit/react/button?preset=danger&theme=dark`.

### Writing a Story {#writing-a-story}

A story is a `*.story.tsx` file for one kit. It names the component, its group, the controls of its
props and its presets. The `podcasts` project shows its episode card beside the kit components:

```tsx
// lab/kit/solid/episode-card.story.tsx
/** @jsxImportSource solid-js */
import { boolean, defineStory, select, text } from '@launchwrighthq/ui/stories';
import { EpisodeCard } from '../../../apps/client/src/components/episode-card.tsx';

export default defineStory({
  id: 'episode-card',
  group: 'Episodes',
  component: EpisodeCard,
  about: 'One episode in the list of a show.',
  controls: {
    title: text('The first interview'),
    state: select(['new', 'played', 'downloading'], 'new', { about: 'What the listener did with it.' }),
    compact: boolean(false),
  },
  presets: { played: { state: 'played' }, long: { title: 'A title long enough to wrap onto a second line' } },
});
```

- A project story sits in `lab/kit/solid/` or `lab/kit/react/`, by the kit of its JSX. A file may
  export one story as `default`, or a list as `stories`.
- `from` names the module of the import line of the code view. The framework stories set it.
- `layout` says how the stage holds the component: `centered` (the default) keeps its own size, for a
  button or a badge; `fill` gives it the full width, for a card, a form field or a section head.
- `render` takes a component that wraps the story component, for a component that needs state, a
  trigger or children. The wrapper gets the props of the panel.
- The framework stories of the kit load from `@launchwrighthq/ui/solid/stories` and
  `@launchwrighthq/ui/react/stories`. When the app or the project lists `@launchwrighthq/console`, the
  React kit also loads `@launchwrighthq/console/react/stories`: one story per visual part of the
  console, such as the charts, the grid and the dashboard board. Those stories answer their reads
  from sample data and call no server. No runtime export imports a story, so a product bundle never
  holds one.
- The folder `lab/kit/` is not an experiment. `lw lab new kit` fails with `lab.slug.reserved`.

A story id that repeats in its kit, an empty group, and a default or a preset value outside its
control are faults. The Kit overview lists each fault with its story id. `lw lab check` fails on
each fault too. For each kit with a file in `lab/kit/<kit>/`, it loads the framework stories and the
project stories of that kit through the app of the kit, so a project id that repeats a framework id
fails. The failure line names `lab/kit/<kit>`, the story id and the fix. A project story of a kit
that no app renders fails with a line that names `lab.apps`.

### Controls and Presets {#controls-and-presets}

| Control | Panel field | Value |
|---|---|---|
| `text(def, { multiline })` | A text field, or a text area | A string |
| `number(def, { min, max, step })` | A number field | A number |
| `boolean(def)` | A switch | `true` or `false` |
| `select(options, def)` | A select | One option |
| `multi(options, def)` | A list of check boxes | A list of options |
| `color(def)` | A color field | A CSS color |
| `date(def)` | A text field | An ISO date or time |
| `json(def)` | A code field. The value changes only when the text parses. | Any JSON value |
| `action(name)` | No field. Each call shows in the action log. | A function |

Each control takes `about`, the line of the props table, and `type`, the type that the table
prints. `sample: true` marks a control that sets up the sample and is no prop of the component, such
as the answer of a fake endpoint. The panel shows it. The code view and the component pages leave it
out. A preset is a named set of props. Picking one gives the control defaults with the preset
over them. Reset goes back to the defaults.

### Apps That Render Stories {#apps-that-render-stories}

A story renders in an app of its kit. The Lab starts one frame server per app on the first visit
of the Kit section: `lab.client` first, then each file of `lab.apps` that exists. The kit of an app
is Solid when its Vite config holds `vite-plugin-solid`, else React. A project with a Solid client
and a React console sees both kits, and a component with a story in each kit gets a kit switcher.

A project with apps of one kit only does not see the stories of the other kit. The nav then shows
the line "No app of this project builds with Solid" (or React) and names `lab.apps`. A link to a
story of that kit, such as `/lab/kit/solid/button`, shows the same line in place of the story.

The Kit frame loads the theme CSS of config section `ui`, then each file of `lab.kit.css`. A
project that styles its components with its own CSS names that file there.

### Static Kit Frames {#static-kit-frames}

`lw lab kit build` writes the Kit frames of one kit as static files, for a static host such as a
docs site. It builds the frame page over the Vite config of the app that renders the kit:

```bash
lw lab kit build --kit react --base /docs/kit/react/ --out dist/kit/react
```

- `--kit` is `react` or `solid`, and is required.
- `--base` is the URL path that serves the output folder. The default is `/`. A full URL, a query
  and a `..` segment fail.
- `--out` is the output folder, relative to the project. The default is `dist/kit/<kit>`. The
  build empties it first.

The build writes the page `<out>/~kit/index.html` and its assets, with every URL under the base. The
query of the page picks what it shows:

| Query | Shows |
|---|---|
| `?story=button` | One story at the defaults of its controls. |
| `?story=button&preset=danger` | One story at a preset. The page shows an error for a preset that the story does not have. |
| `?gallery=group:Controls` | Each story of a group, one tile each. |
| `?gallery=story:button` | Each preset of one story, one tile each. |

Each form also takes `theme=light` or `theme=dark`, for example
`/docs/kit/react/~kit/index.html?story=button&preset=danger&theme=dark`. The page posts its
content height to the parent window as `{ source: 'lw-kit', type: 'height', px }` when it opens
and after each resize, in the single form and in the gallery form, so a parent page sizes its
iframe to the example.

A docs generator reads the stories of a kit in Node with `loadStoryCatalogue`. It loads the
framework stories and the project stories of the kit through the Vite SSR loader, with the plugins
of the app that renders the kit. The loader compiles `lucide-solid` too, because the package ships
JSX source and its plain DOM build throws in Node:

```ts
import { loadStoryCatalogue } from '@launchwrighthq/lab';

const stories = await loadStoryCatalogue({ root: process.cwd(), kit: 'solid' });
for (const story of stories) console.log(story.group, story.id, Object.keys(story.presets));
```

Each entry holds the story entry of the Lab app (id, title, group, controls, presets) and
`defaults`, the props of its controls before any edit. `apps` overrides the Vite configs to search,
which default to `lab.client` and `lab.apps`. The function throws `lab.kit.app` when no app renders
the kit, `lab.kit.story` when a file exports a story that `defineStory` did not make, and
`lab.kit.catalogue` when a story file does not load.

## The Gate Check {#the-gate-check}

`lw lab check` runs as the gate step `lab`. It fails when:

1. A folder in `lab/` has no `meta.json`, or the file breaks the schema.
2. A slug breaks the rule, or `follows`, `spec` or `abtest` names nothing.
3. A status lacks its fields: `picked` without `picked`, `shipped` without `ref`, `dropped` without
   `reason`.
4. A pick or an answer names a variant that the experiment does not have.
5. An answer file breaks the answer schema.
6. A tracked file under `lab/` is larger than `lab.maxFileBytes`.
7. An experiment holds an `.html` file and has no `custom`, or holds `extend.tsx` and has no
   `extend`.
8. The type check of an open `ui` or TS `data` experiment fails. A closed experiment is not
   type-checked.
9. A file outside `lab/` imports a file inside it.
10. A project story in `lab/kit/` repeats a story id, names an empty group or has a default outside
    its options, or its kit has no app in `lab.apps`.

Each failure line names the folder and the fix. After the failures, the check prints one notice line
per custom page and per extension, with its reason. A notice does not fail.

## The Lab and A/B Tests {#the-lab-and-ab-tests}

The lab is offline. [A/B Tests](../payments-growth/ab-tests.md) split real users. They answer
different questions:

| Tool | Answers | Who sees the variants |
|---|---|---|
| `lab` | Which variant to build, or which model to use. | The owner, invited people, a judge model, fake data. |
| `abtests` | Does the built variant change what real users do. | Real users, split by config. |

The optional `abtest` field of `meta.json` names the live test that follows a pick. With `abtests`
installed, the check fails when no test has that name. The lab never writes to `abtests` tables, and
a lab variant is never an `abtests` group.

## Reference {#reference}

- [Module lab](../reference/modules/lab.md): every config key, export and command.
- [A/B Tests](../payments-growth/ab-tests.md): live tests on real users, and the Wilson and Newcombe
  intervals.
- [LLM Calls](../ai/llm-calls.md): the profiles and the price table of a model experiment.
- [Project Assets](assets.md): the mirror set that shares run outputs.
- [QA Devices](../testing/qa-devices.md): the QA legs that join the device list.
- [Client Apps](../clients-ui/client-apps.md): the client build that the live frames use.
