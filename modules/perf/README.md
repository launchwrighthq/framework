# perf

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `perf` module measures the page speed of a production build. `lw perf run` runs Lighthouse
13.7.0 several times on each page, prints the median run, checks the budgets and gives a fix hint
for each failed audit. `lw perf compare` separates a real change from noise. The `lw-perf` skill
runs the fix loop on top of the two commands.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/perf` | `import { perfProvider, runPerf, compareSummaries } from '@launchwrighthq/perf'` |

The module requires `kernel` only. `lighthouse` 13.7.0 and `chrome-launcher` 1.2.3 are its
dependencies. Lighthouse loads at the first run, so an import of the package starts no browser.

## What it gives

| Part | What it is |
|---|---|
| `lw perf run`, `lw perf compare` | `perfCommand`. It needs no booted app. It reads the `perf` config section. |
| `perfProvider` | Registers nothing. It validates the `perf` section at boot. |
| `runPerf(root, cfg, request, deps)` | One measurement: reaches or serves the app, runs Lighthouse, writes the run folder. Returns `{ summary, dir, exitCode }`. |
| `compareSummaries(a, b)`, `readSummary(root, ref)` | The comparison of two runs. |
| `lighthouseRunner(chromePath)` | The real Lighthouse runner: one fresh headless Chromium per run, simulated throttling. |
| `findChromium(source)` | The Chromium binary: `CHROME_PATH`, else the newest Chromium of the Playwright install. |
| `startServer(serve, cwd, deps)` | Starts `perf.serve` and waits until its `ready` address answers 200. |
| `AUDIT_HINTS`, `hintOf(audit)`, `HINT_IDS` | The fix catalogue: one hint id for each audit id of Lighthouse 13.7.0. |
| `runMetrics`, `findings`, `lcpFacts`, `measuredPage`, `checkBudget` | The parts of a summary, for a tool that reads Lighthouse reports itself. |
| Skill `lw-perf` | The fix loop. `lw harness sync` installs it in a project that enables the module. |

## Configuration

```ts
perf: {
  serve: { command: 'pnpm start', ready: 'http://127.0.0.1:4173/', timeoutMs: 60000 },
  pages: ['/', '/pricing'],
  runs: 3,
  form: 'mobile',
  budgets: {
    default: { score: 90, lcpMs: 2500, tbtMs: 200, cls: 0.1 },
    '/pricing': { lcpMs: 3000, bytesKb: 600 },
  },
}
```

| Key | Default | Meaning |
|---|---|---|
| `url` | none | The origin to measure, such as `https://staging.example.com`. A path other than `/`, a query or a fragment fails. |
| `serve.command` | none | A shell command that serves the production build. |
| `serve.ready` | none | The address that answers 200 when the server is ready. Its origin is the measured origin. |
| `serve.timeoutMs` | `60000` | How long the run waits for `ready`. |
| `pages` | `['/']` | The page paths. |
| `runs` | `3` | Runs per page, 1 to 20. |
| `form` | `mobile` | `mobile` (the Lighthouse default: a mid-range phone on slow 4G) or `desktop`. |
| `budgets` | `{}` | `default` and page paths, each with `score`, `lcpMs`, `tbtMs`, `cls`, `fcpMs` and `bytesKb`. A page entry overrides the keys of `default` that it sets. |

Every object is strict, so a typo fails boot and fails the command with `perf.config.invalid`.

## `lw perf run`

```bash
lw perf run [app] [--url <origin>] [--pages /,/pricing] [--form mobile|desktop] [--runs 3] [--all] [--out <dir>] [--json]
```

- The server: `--url`, else `perf.url`, else `perf.serve`. `--url` takes an `http` or `https`
  origin with no path, query or fragment, else it is a usage error. The run starts `serve.command`
  in a shell, waits until `serve.ready` answers 200, and stops the process group at the end. A
  `serve.ready` address that answers before the start fails with `perf.serve.busy`, because another
  server holds the port. A server that is not ready in time fails with `perf.serve.timeout`. A
  process that exits first, also while the probe answers 200, fails with `perf.serve.exit` and its
  last output. A SIGINT or SIGTERM of `lw` sends SIGTERM to the process group of the server.
- The pages: `--pages`, else `perf.pages`, else `/`.
- Each page gets `--runs` runs (default 3). Lighthouse uses simulated throttling, the mobile form
  by default, and the performance category only. `--all` adds every other category to run 1.
- The median run is the run with the median performance score. With an even count, it is the
  lower of the two middle scores.
- `app` names the app in `summary.json`. It changes nothing else.
- Output in `--out`, default `.lw/perf/<run id>/` with the run id `YYYYMMDD-HHMMSS` in UTC. The
  folder holds `<n>-<page>.run-<i>.json` for each run, `<n>-<page>.median.html` for each page and
  `summary.json`. The run writes `.lw/perf/.gitignore` with `*`.

`summary.json` records the Lighthouse version, the Chromium version, the host name, the start date,
the form and the run count. Per page it holds the median run and its metrics, the spread (min and
max) of each metric, the metrics of each run, the LCP element and its phases, the findings and the
category scores of run 1. `budgets` lists each broken budget.

The printed table has one row per page. Each cell is the median with the min and max of the runs:

| Column | Source in the median report |
|---|---|
| Score | The performance score, 0 to 100. |
| LCP, FCP, SI, TBT | `largest-contentful-paint`, `first-contentful-paint`, `speed-index`, `total-blocking-time`, in milliseconds. |
| CLS | `cumulative-layout-shift`, unitless. |
| TTFB | `server-response-time`: the document request, in milliseconds. |
| Bytes | `total-byte-weight`, in KiB (1024 bytes). |
| Third party | The main-thread time of the entities of `third-parties-insight`, in milliseconds. |

Below the table, each page shows the LCP element of `lcp-breakdown-insight`, its four phases (time
to first byte, load delay, load time, render delay), and each failed audit. A failed audit is a
scored audit of the performance category below 0.9, outside the metric and hidden groups. It shows
its estimated saving in milliseconds (the largest of LCP, FCP, TBT and INP), in KiB, or in CLS, and
its hint id. The largest saving comes first.

### Budgets and exit codes

Each broken budget prints one line: `budget <page> <metric> <median> > <limit>`. A `score` budget
breaks below its limit and prints `<`, such as `budget / score 71 < 90`.

| Exit | When |
|---|---|
| 0 | Every page loaded and every budget holds. With no budgets, a full run exits 0. |
| 1 | A median breaks a budget. A project can put `lw perf run` in `ci.gate`. |
| 2 | A page did not load (a Lighthouse runtime error, no performance score, or a thrown error), a usage error, or a run that cannot start: no Chromium, no address, a server that is not ready. |

### Chromium

The run takes `CHROME_PATH` when it is set and not empty. A path that is not a file fails. Without
it, the run takes the newest `chromium-<revision>` folder of the Playwright browsers folder:
`PLAYWRIGHT_BROWSERS_PATH`, else `~/.cache/ms-playwright` (Linux), `~/Library/Caches/ms-playwright`
(macOS) or `%USERPROFILE%\AppData\Local\ms-playwright` (Windows). No Chromium fails with
`perf.chromium.missing` and the install command `npx playwright install chromium`. A root user
gets `--no-sandbox`.

## `lw perf compare`

```bash
lw perf compare <run a> <run b> [--json]
```

A run is a run folder, its `summary.json`, or a run id under `.lw/perf/`. For each page that both
runs measured and each metric of the table, the command prints a, b, the change `b - a`, the spread
and a verdict. The spread is the larger of the two spreads (max minus min). A change of 0, or a
change smaller than the spread, is `noise`. Any other change is `better` or `worse`: a higher score
is better, and a lower value of each other metric is better. When both runs measured the page once,
no spread exists: the verdict is `no-spread` in `--json`, and the table prints `no spread (1 run)`.
Pass `--runs 3` or more for a verdict. A page of one run only prints `only in <run>`. A
`summary.json` that fails its shape fails with `perf.compare.read` and the path of the bad field. The exit code is 0, and the skill reads the words.

## The fix catalogue

`services/hints.mts` maps each of the 161 audit ids of Lighthouse 13.7.0 to one hint id. The skill
has one section per hint id.

| Hint id | Audits |
|---|---|
| `third-party` | `third-parties-insight` |
| `lcp-image` | `lcp-breakdown-insight`, `lcp-discovery-insight` |
| `render-blocking` | `render-blocking-insight`, `unused-css-rules`, `unminified-css` |
| `javascript` | `unused-javascript`, `unminified-javascript`, `duplicated-javascript-insight`, `legacy-javascript-insight`, `total-byte-weight` |
| `images` | `image-delivery-insight` |
| `fonts` | `font-display-insight` |
| `layout-shift` | `cls-culprits-insight`, `layout-shifts`, `unsized-images`, `non-composited-animations` |
| `document` | `document-latency-insight`, `server-response-time`, `redirects`, `modern-http-insight`, `viewport-insight` |
| `cache` | `cache-insight`, `bf-cache` |
| `network-chain` | `network-dependency-tree-insight` |
| `main-thread` | `mainthread-work-breakdown`, `bootup-time`, `long-tasks`, `dom-size-insight`, `forced-reflow-insight`, `inp-breakdown-insight` |
| `metric` | The scored metrics, `interactive` and `max-potential-fid`. Never a finding. |
| `info` | The audits that only report data, such as `network-requests`. Never a finding. |
| `report-only` | Every audit of the accessibility, best practices, SEO and agentic browsing categories. |

A failed audit that the catalogue does not know gets hint `info` and `uncatalogued: true` in
`summary.json`, and the run prints one warning line with the audit and both Lighthouse versions. The
run goes on. The hint coverage test reads the recorded report `fixtures/lighthouse/static-page.json` and fails on an
audit id without a hint, so a Lighthouse upgrade must extend the catalogue first.

## Testing

The unit tests replace the Lighthouse runner with a fake that returns copies of the recorded
Lighthouse 13.7.0 report, so no test starts a browser. The server of `perf.serve` is replaced with
a fake process and a fake probe on a fake clock. To record the report again, run Lighthouse 13.7.0
once with every category on a small static page, and save the JSON report over the fixture.

## Errors

| Code | When |
|---|---|
| `perf.chromium.missing` | No Chromium in `CHROME_PATH` or in the Playwright browsers folder. |
| `perf.target.missing` | No `--url`, no `perf.url` and no `perf.serve`. |
| `perf.serve.busy` | `serve.ready` answered before the serve command started. |
| `perf.serve.timeout` | `serve.ready` did not answer 200 within `serve.timeoutMs`. |
| `perf.serve.exit` | The serve command ended before it was ready. |
| `perf.config.invalid` | The `perf` section fails its schema. |
| `perf.compare.read` | A compare argument names no `summary.json`, or the file fails its shape. |
| `perf.report.invalid` | A report without a performance score reached the metrics reader. |
