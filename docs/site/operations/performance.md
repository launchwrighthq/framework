---
title: Page Speed
sources:
  - modules/perf/README.md
  - modules/perf/module.toml
  - modules/perf/ts/src/config.mts
  - modules/perf/ts/src/index.mts
  - modules/perf/ts/src/provider.mts
  - modules/perf/ts/src/commands/perf.command.mts
  - modules/perf/ts/src/services/hints.mts
  - modules/perf/ts/src/services/run.mts
  - modules/perf/ts/src/services/budgets.mts
  - modules/perf/ts/src/services/compare.mts
  - modules/perf/ts/src/services/chromium.mts
  - modules/perf/ts/src/services/serve.mts
  - modules/perf/harness/skills/lw-perf/SKILL.md
synced:
  commit: 9f0160f6a
  hash: sha256:93381029cf425e85326c13919d75d502c0bde74ec5b29ae8edac3d7d6d45017b
---

# Page Speed

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Measuring a Build](#measuring-a-build)
  - [The Server](#the-server)
  - [Reading the Output](#reading-the-output)
  - [Chromium](#chromium)
- [Budgets](#budgets)
- [Comparing Two Runs](#comparing-two-runs)
- [Fix Hints](#fix-hints)
- [The Fix Loop](#the-fix-loop)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `perf` module measures the page speed of a production build. `lw perf run` runs Lighthouse
13.7.0 several times on each page and reports the median run. It checks the budgets of the
project and gives a fix hint for each failed audit. `lw perf compare` tells a real change from
noise. The `lw-perf` skill runs the fix loop of an agent on top of the two commands. This page
measures the home page and the pricing page of the `podcasts` project.

## Adding the Module {#adding-the-module}

Add the module to the project:

```bash
lw add perf
```

The module requires `kernel` only. `lighthouse` 13.7.0 and `chrome-launcher` 1.2.3 are its
dependencies. Lighthouse loads at the first run, so an import of the package starts no browser.
`perfProvider` registers nothing. It validates the `perf` section at boot, and a typo fails with
`perf.config.invalid`. `lw harness sync` installs the `lw-perf` skill in the project.

## Measuring a Build {#measuring-a-build}

Build the app for production, then run the command. Never measure `lw dev`: a dev server
measures Vite, not the app.

```bash
lw build
lw perf run
lw perf run --pages /,/pricing --runs 5 --form desktop
```

The full form is:

```bash
lw perf run [app] [--url <origin>] [--pages /,/pricing] [--form mobile|desktop] [--runs 3] [--all] [--out <dir>] [--json]
```

Each page gets `--runs` runs, 3 by default. Lighthouse uses simulated throttling, the mobile form
by default, and the performance category only. `--all` adds every other category to run 1. The
median run is the run with the median performance score. With an even count, it is the lower of
the two middle scores. `app` only names the app in `summary.json`.

### The Server {#the-server}

The run measures `--url`, else `perf.url`, else the server of `perf.serve`. `--url` takes an
`http` or `https` origin with no path, query or fragment, else it is a usage error. The `podcasts`
project starts its production server for each run:

```ts
perf: {
  serve: { command: 'PORT=4173 node --import tsx apps/api/src/main.mts', ready: 'http://127.0.0.1:4173/status', timeoutMs: 60000 },
  pages: ['/', '/pricing'],
  runs: 3,
  form: 'mobile',
},
```

The run starts `serve.command` in a shell and waits until `serve.ready` answers 200. The origin of
`ready` is the measured origin. A `serve.ready` address that answers before the start fails with
`perf.serve.busy`, because another server holds the port and the run would measure it. A server
that is not ready within `serve.timeoutMs` (60000) fails with `perf.serve.timeout`. A process that
exits first fails with `perf.serve.exit` and its last output, also when `ready` answers 200 after
the exit. No address at all fails with `perf.target.missing`.

At the end, the run stops the process group of the server. A SIGINT or SIGTERM of `lw`, such as
Ctrl-C, sends SIGTERM to that process group before the command exits.

| Key | Default | Meaning |
|---|---|---|
| `url` | none | The origin to measure, such as `https://staging.example.com`. A path other than `/`, a query or a fragment fails. |
| `serve` | none | `{ command, ready, timeoutMs }` of the production server. |
| `pages` | `['/']` | The page paths. |
| `runs` | `3` | Runs per page, 1 to 20. |
| `form` | `mobile` | `mobile` (a mid-range phone on slow 4G) or `desktop`. |
| `budgets` | `{}` | The limits of each page. See [Budgets](#budgets). |

### Reading the Output {#reading-the-output}

The run writes to `--out`, default `.lw/perf/<run id>/`, with the run id `YYYYMMDD-HHMMSS` in UTC.
The folder holds the JSON report of each run, the HTML report of each median run and
`summary.json`. The run writes `.lw/perf/.gitignore` with `*`, so git ignores every run.
`summary.json` records the Lighthouse version, the Chromium version, the host name, the date, the
form and the run count, so a later reader knows what each number compares to.

The printed table has one row per page. Each cell is the median, with the min and max of the runs:

| Column | Meaning |
|---|---|
| Score | The performance score, 0 to 100. |
| LCP, FCP, SI, TBT | Milliseconds. |
| CLS | The layout shift, unitless. |
| TTFB | The document request, in milliseconds. |
| Bytes | The total transfer, in KiB. |
| Third party | The main-thread time of third-party scripts, in milliseconds. |

Below the table, each page shows its LCP element and the four LCP phases: time to first byte, load
delay, load time and render delay. Then it lists each failed audit with its estimated saving in
milliseconds, KiB or CLS, and its hint id. The largest saving comes first.

### Chromium {#chromium}

The run takes `CHROME_PATH` when it is set and not empty. Without it, the run takes the newest
Chromium of the Playwright browsers folder. No Chromium fails with `perf.chromium.missing` and the
install command:

```bash
npx playwright install chromium
```

## Budgets {#budgets}

`perf.budgets` holds `default` and page paths. Each entry sets `score`, `lcpMs`, `tbtMs`, `cls`,
`fcpMs` or `bytesKb`. A page entry overrides the keys of `default` that it sets:

```ts
perf: {
  budgets: {
    default: { score: 90, lcpMs: 2500, tbtMs: 200, cls: 0.1 },
    '/pricing': { lcpMs: 3000, bytesKb: 600 },
  },
},
```

Each broken budget prints one line, such as `budget /pricing lcpMs 3412 > 3000`. A `score` budget
breaks below its limit and prints `budget / score 71 < 90`.

| Exit | When |
|---|---|
| 0 | Every page loaded and every budget holds. With no budgets, a full run exits 0. |
| 1 | A median breaks a budget. |
| 2 | A page did not load, a usage error, or a run that cannot start. |

So `lw perf run` can go into `ci.gate`, and a speed loss fails the gate like a type error.

## Comparing Two Runs {#comparing-two-runs}

Lighthouse numbers move with the load of the host. `lw perf compare` reads two runs and says
which changes are real:

```bash
lw perf compare 20261207-101500 20261207-103000
```

A run is a run folder, its `summary.json` or a run id under `.lw/perf/`. For each page and metric,
the command prints a, b, the change, the spread and a verdict. The spread is the larger of the two
spreads (max minus min). A change smaller than the spread is `noise`. Any other change is `better`
or `worse`. When both runs measured the page once, no spread exists. The verdict is then
`no-spread` in `--json`, and the table prints `no spread (1 run)`. Pass `--runs 3` or more for a
verdict. The exit code is 0. A missing run, or a `summary.json` with a missing or wrong field,
fails with `perf.compare.read`, and the message names the field.

> [!NOTE]
> A noisy page needs more runs, such as `--runs 5`. A looser rule hides real losses.

## Fix Hints {#fix-hints}

`services/hints.mts` maps each of the 161 audit ids of Lighthouse 13.7.0 to one hint id. The
`lw-perf` skill has one section per hint id with the first fix.

| Hint id | First fix |
|---|---|
| `third-party` | GA4 `loader: worker` and `start: idle` or `signal`, see [Analytics](../payments-growth/analytics.md#google-analytics-4). |
| `lcp-image` | `fetchpriority="high"` and no `loading="lazy"` on the LCP image, a preload, a server render. |
| `render-blocking` | Fewer stylesheets, critical CSS inline, scripts as modules. |
| `javascript` | A dynamic import per route, `build.budget.forbiddenChunks`, the `browserFloor` target. |
| `images` | Responsive variants, AVIF or WebP, `width` and `height` on each image. |
| `fonts` | `font-display: swap`, a preload of the first font, a subset. |
| `layout-shift` | Fixed sizes for media and late slots. |
| `document` | SSR on for the page, compression, a cache rule at the edge. |
| `cache` | `immutable` for hashed assets. |
| `network-chain` | A preconnect to the API origin, fewer chained requests. |
| `main-thread` | Less work at boot, a smaller DOM, no forced reflow. |
| `metric`, `info` | Never a finding. |
| `report-only` | The other categories. The skill fixes nothing there. |

A failed audit with no hint gets hint `info` and `uncatalogued: true` in the summary, and the run
prints a warning with the audit id and the two Lighthouse versions. The run goes on. A test reads
a recorded 13.7.0 report and fails on an audit id without a hint, so a Lighthouse upgrade must
extend the map first.

## The Fix Loop {#the-fix-loop}

The `lw-perf` skill runs this loop:

1. Build for production and run `lw perf run` as the baseline.
2. Take the page that breaks a budget by the most, or the lowest score. Take its finding with the
   largest saving.
3. Read the hint section, find the cause in project code and apply the smallest change.
4. Build again, run `lw perf run` on the same pages and run `lw perf compare`.
5. Keep the change when its target metric is `better` and no metric is `worse`. Else revert the
   changed files with `git restore <file>`.
6. Write one line per attempt to `.lw/perf/journal.md`.
7. Stop when every budget holds, after three reverted attempts in a row, or after ten attempts.

The skill never patches a `@launchwrighthq/*` package. It writes a gap note to the journal
instead. Against a deployed address (`--url`), it measures and reports only.

## Testing {#testing}

The parts of the run take injected dependencies, so a test needs no browser.
`runPerf(root, cfg, request, deps)` takes `deps.runner()`, which gives a `LighthouseRunner`, and
`deps.serve`, `deps.clock` and `deps.host`. A fake runner returns copies of a recorded report:

```ts
import { perfConfig, runPerf } from '@launchwrighthq/perf';

const cfg = perfConfig.parse({ url: 'https://podcasts.test', pages: ['/'], budgets: { default: { score: 90 } } });
const result = await runPerf(root, cfg, { runs: 3 }, { runner: async () => fakeRunner, serve, clock: fakeClock(), host: 'test-host' });
expect(result.exitCode).toBe(0);
```

`fakeRunner` and `serve` are fakes of the `podcasts` tests. `fakeClock` comes from
`@launchwrighthq/kernel/testing`. `startServer(serve, cwd, deps)` takes a fake process, a fake
probe and a fake clock in the same way.

## Reference {#reference}

- [Module perf](../reference/modules/perf.md): the config keys and the commands.
- [Builds](../clients-ui/builds.md): the production build that the run measures.
- [Analytics](../payments-growth/analytics.md): field data from real visitors with `vitals`.
