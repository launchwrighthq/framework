---
name: lw-perf
description: Use when the task is to make a page of the project faster, to measure page speed, to find why a Lighthouse score or LCP is bad, to hold or set the speed budgets of the pages, or to check whether a change made a page faster or slower. Runs `lw perf run` on a production build, applies the smallest fix for the largest finding, measures again with `lw perf compare`, and keeps a fix only when the numbers move outside noise. Fixes the performance category only. Not field data from real users, which is the `vitals` option of the analytics module.
---

# The page speed fix loop

```bash
lw build                                  # the production build; never measure lw dev
lw perf run                               # perf.pages on perf.url or perf.serve, 3 mobile runs each
lw perf run --pages /,/pricing --runs 5   # other pages, more runs
lw perf run --form desktop                # the desktop profile of Lighthouse
lw perf run --all                         # also the other categories, in run 1 of each page
lw perf run --url https://staging.example.com   # a deployed address: measure and report only
lw perf compare <run a> <run b>           # noise, better or worse for each page and metric
lw perf run --json                        # summary.json on stdout
```

`lw perf run` exits 0 when every budget holds, 1 when a median breaks a budget of
`perf.budgets`, and 2 when a page does not load or the run cannot start. Each run writes
`.lw/perf/<run id>/`: each Lighthouse JSON report, the HTML report of each median run and
`summary.json`. The folder `.lw/perf/` is ignored by git.

A run reads the `perf` config section: `url`, `serve` (`command`, `ready`, `timeoutMs`), `pages`,
`runs`, `form` and `budgets`. Chromium comes from `CHROME_PATH`, else from the Playwright install.
`perf.chromium.missing` names the install command.

## The loop

1. Build the app for production and run `lw perf run` as the baseline. Never measure `lw dev`:
   it measures Vite, not the app. Note the run id.
2. Take the page that breaks a budget by the most. With no broken budget, take the page with the
   lowest score. Take its finding with the largest estimated saving: milliseconds first, then KiB.
3. Read the section of the finding's hint id below. Find the cause in the project code. Apply
   the smallest change that removes the cause. Change one cause per attempt.
4. Build again. Run `lw perf run` on the same pages with the same form and runs. Run
   `lw perf compare <baseline> <new run>`.
5. Keep the change when its target metric is `better` and no metric is `worse`. Else revert each
   file that you changed with `git restore <file>`. Never `git stash`. The kept run is the new
   baseline.
6. Write one line per attempt to `.lw/perf/journal.md`: the finding and its page, the files, the
   median of the target metric before and after with the date, and `kept` or `reverted`.
7. Stop when every budget holds, after three reverted attempts in a row, or after ten attempts.
8. Run the project gate. End with a table of each page before and after: score, LCP, TBT, CLS
   and bytes, with the date and the host from `summary.json`.

Rules:

- A cause inside a `@launchwrighthq/*` package is never patched from the project. Write a gap
  note to the journal: the module, the audit and the measured saving. Continue with the next finding.
- Against a deployed address (`--url`), measure and report only. A fix there cannot be measured
  until a deploy.
- `lw perf compare` says `noise` when a change is smaller than the larger spread of the two runs.
  A noisy page needs more runs (`--runs 5`), never a looser rule.
- Commit only when the user asks.

## Read a run

Below the table, each page shows its median run, the LCP element and its four phases (time to
first byte, load delay, load time, render delay), and each failed audit with its estimated
saving and hint id. The phase that takes the most time names the family of the fix:

| Largest LCP phase | Look at |
|---|---|
| Time to first byte | `document` |
| Load delay | `lcp-image`, `network-chain`, `render-blocking` |
| Load time | `images`, `fonts` |
| Render delay | `render-blocking`, `javascript`, `main-thread` |

## Hints

### `third-party`

Third-party scripts take main-thread time. For the Google tag, set `analytics.ga4.loader` of the
surface to `worker`, and `analytics.ga4.start` to `idle` or `signal`. Load every other tag after
that start. Remove a tag that no team reads.

### `lcp-image`

The LCP image is found late or loads late. Give it `fetchpriority="high"` and remove
`loading="lazy"` from it. Add a preload of it in the page head. Render it on the server, so it is
in the first HTML and not added by client code.

### `render-blocking`

A stylesheet or a script blocks the first paint. Keep at most two stylesheets (the page budget of
the `build` module). Inline the critical CSS of the first screen. Load scripts as modules or with
`defer`. Remove unused CSS rules from the stylesheets that load first.

### `javascript`

Unused, duplicated or legacy JavaScript, or too many bytes. Split each route with a dynamic
import. Keep heavy libraries out of the first chunk with `build.budget.forbiddenChunks`. Raise the
`browserFloor` target, so the build ships no legacy transforms. For `total-byte-weight`, read
`resource-summary` in the JSON report: a large image goes to `images`.

### `images`

Images are larger than their display size or use an old format. Serve responsive variants in
AVIF or WebP through the `storage` and `renderer` modules. Give each image its `width` and
`height`.

### `fonts`

Text waits for a web font. Set `font-display: swap`. Preload only the one font of the first
screen. Use a subset of the font with the characters of the locales.

### `layout-shift`

Content moves after it paints. Give media, ads and late slots a fixed size or an `aspect-ratio`.
Never inject a banner above content that is already on the screen. Animate `transform` and
`opacity` only.

### `document`

The document arrives late, or the page head lacks a mobile viewport. Turn SSR on for the page, so
the first HTML holds the content. Turn on compression. Add a cache rule at the edge (the `edge`
module). Remove redirects before the page. Serve HTTP/2 or later. Add
`<meta name="viewport" content="width=device-width, initial-scale=1">`.

### `cache`

Static assets have a short cache lifetime. Serve hashed assets with
`Cache-Control: public, max-age=31536000, immutable`. For `bf-cache`, remove `unload` handlers and
`Cache-Control: no-store` on the document.

### `network-chain`

Requests wait on other requests before the first render. Add a `preconnect` to the API origin.
Move a request that a script starts into the server render or a preload. Cut the chain length.

### `main-thread`

Long tasks, script evaluation, a large DOM or forced reflows block the main thread. Defer work
that the first screen does not need. Split long tasks. Render long lists in parts. Read layout
values before writes, never in turns.

### `metric`

A scored metric (LCP, FCP, SI, TBT, CLS). It is never a finding. Its value moves when a finding of
another family is fixed. Read the findings of the same page.

### `info`

An audit that only reports data, such as the network requests or the main-thread tasks. Read it
for the cause of a finding. It is never a finding.

### `report-only`

An audit outside the performance category. `lw perf run --all` prints its category score. This
skill does not fix it. Report it to the user.

## Product facts

The skill holds the procedure only. Facts about one project, such as which pages matter and the
budgets agreed with the product owner, sit in the project config and in the harness adapter
`perf/pages.md`. No adapter means no facts are known. Say that, and do not invent them.
