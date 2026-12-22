---
title: Logging and Metrics
sources:
  - modules/observe/README.md
  - modules/observe/env.toml
  - modules/observe/ts/src/config.mts
  - modules/observe/ts/src/provider.mts
  - modules/observe/ts/src/services/managers.mts
  - modules/observe/ts/src/services/budget.mts
  - modules/observe/ts/src/services/redact.mts
  - modules/observe/ts/src/services/vitals.mts
  - modules/observe/ts/src/tokens.mts
  - modules/db/ts/src/services/vitals.mts
  - modules/observe/ts/src/drivers/log/contract.mts
  - modules/observe/ts/src/drivers/log/fake.mts
  - modules/observe/ts/src/drivers/metrics/contract.mts
  - modules/observe/ts/src/drivers/metrics/fake.mts
  - modules/observe/ts/src/drivers/errors/fake.mts
  - modules/observe/py/src/launchwright/observe/services/flush.py
  - modules/observe/py/src/launchwright/observe/services/capture.py
  - modules/observe/ts/src/commands/logs.command.mts
  - modules/observe/ts/src/commands/errors.command.mts
  - modules/http/ts/src/services/metrics.mts
  - modules/http/py/src/launchwright/http/services/metrics.py
  - modules/http/ts/src/provider.mts
synced:
  commit: 45cf97413
  hash: sha256:a739c588fa9f7449f836fda387c6527630aef723cded43b879e98d8cb31b3659
---

# Logging and Metrics

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
  - [Choosing Drivers](#choosing-drivers)
- [Writing Logs](#writing-logs)
  - [Log Levels](#log-levels)
  - [Redaction](#redaction)
  - [The Log Budget](#the-log-budget)
  - [Python Logging](#python-logging)
- [Recording Metrics](#recording-metrics)
  - [Request Metrics](#request-metrics)
  - [The Vitals Line](#the-vitals-line)
- [Tracking Errors](#tracking-errors)
  - [Errors in the Browser](#errors-in-the-browser)
- [Reading Logs and Errors](#reading-logs-and-errors)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `observe` module sends the logs, the metrics and the errors of your app to the sinks that you
choose in config. Each kind has its own manager, its own token and its own drivers: `LOGS`,
`METRICS` and `ERRORS`. Your code writes to a driver and never knows the sink. Every driver redacts
secret keys before it sends a record. This page wires the `podcasts` API to a log store, a metrics
store and an error tracker, and then writes to all three.

## Adding the Module {#adding-the-module}

Add `observe` to the modules of the project. Config section `observe` has one block for each kind.
A block has `default`, the name of the driver, and `drivers`, the settings of each driver. The
`podcasts` project in production sends logs to VictoriaLogs, metrics through OTLP and errors to
GlitchTip:

```ts
// launchwright.config.ts
modules: {
  observe: {
    logs: { default: 'victorialogs', drivers: { victorialogs: { url: process.env['LOGS_URL'] ?? '' } } },
    metrics: { default: 'otlp', drivers: { otlp: { endpoint: process.env['OTLP_ENDPOINT'] ?? '' } } },
    errors: {
      default: 'sentry',
      drivers: {
        sentry: {
          dsn: process.env['ERROR_DSN'] ?? '',
          apiToken: process.env['ERROR_API_TOKEN'] ?? '',
          organization: 'podcasts',
          project: 'api',
        },
      },
    },
  },
},
```

Without config, logs go to `stdout`, and metrics and errors go to `none`, which checks each call
and sends nothing. A missing or bad key fails boot with a `BootError` that names the key and the
env file, for example `observe.logs.drivers.victorialogs.url`. The key `url` is the only key of
VictoriaLogs that is required. A `victorialogs` or `victoriametrics` entry with `optional: true`
and no `url` (absent or empty) is left out, so one config serves an environment with a store and
one without: `{ url: process.env['LOGS_URL'] || undefined, optional: true }`. When `default` names
that entry, `stdout` serves for logs and `none` for metrics, and boot writes one `info` line
`observe.driver.unconfigured` with the field `driver`. For the error tracker, `dsn` is enough to send events. The commands
`lw errors list`, `show` and `smoke` read the tracker API, so they also need `apiToken`,
`organization` and `project`. Without them, they stop with `the error tracker sentry cannot read
issues; use sentry with apiToken, organization and project`.

### Choosing Drivers {#choosing-drivers}

| Kind | Token | Drivers |
|---|---|---|
| Logs | `LOGS` | `stdout`, `victorialogs`, `datadog`, `fake` |
| Metrics | `METRICS` | `otlp`, `victoriametrics`, `datadog`, `emf`, `log`, `none`, `fake` |
| Errors | `ERRORS` | `sentry`, `none`, `fake` |

`sentry` serves GlitchTip too, because both take the same protocol. `emf` writes CloudWatch
embedded metric lines to stdout, and the `log` metrics driver writes each series as a log line.
A driver with the `batch` capability (`victorialogs`, `datadog`) buffers lines and sends them
when the batch is full, when `flushMs` passes or when `flush()` runs. `shutdown()` flushes every
driver that the app used.

A slow or stalled endpoint never blocks a request and never grows memory without a limit:

| Runtime | Bound |
|---|---|
| TS | Each send of an HTTP driver fails after `timeoutMs` of the driver (default 10,000). At most `observe.maxPendingBatches` batches wait (default 10). A new batch over the cap drops the oldest one and adds 1 to the counter `observe_batches_dropped_total`, tagged with the driver. |
| Python | `write()` puts the line in a queue of `maxLines` lines (default 10,000) and returns. One daemon thread per driver sends the batches. A full queue drops the oldest line and counts it in `dropped_lines`. `flush()` waits `flushDeadlineSeconds` of the driver (default 5 s) at most and then raises `observe.log.flush`. |

```ts
// launchwright.config.ts: a cap of 20 batches and a send timeout of 5 s
modules: {
  observe: {
    maxPendingBatches: 20,
    logs: { default: 'victorialogs', drivers: { victorialogs: { url: process.env['LOGS_URL'] ?? '', timeoutMs: 5_000 } } },
  },
},
```

> [!WARNING]
> Boot builds every driver that a section lists, not only the default one. List a driver only where
> its settings exist. See [Configuration](../getting-started/configuration.md#driver-settings).

## Writing Logs {#writing-logs}

`app.get(LOGS).logger()` gives a kernel `Logger` on the default driver. It has `debug`, `info`,
`warn`, `error` and `child`. A message is a short fixed text, and the facts go in the fields. A
child logger adds fields to each line:

```ts
import { LOGS } from '@launchwrighthq/observe';

const log = app.get(LOGS).logger();
log.info('episode published', { episodeId: 'e1', podcastId: 'p1' });
log.child({ requestId: 'r1' }).warn('feed is slow', { ms: 900 });
```

The `stdout` driver writes one JSON line for each record: `level`, `time`, `msg`, `version`,
`release`, then the fields. `version` and `release` come from the config section `stamp`, and a
field of the same name does not replace them. Every log driver sends them. The kernel logger uses
the same format and binds `release`, so the lines of the kernel and of your code look alike:

```text
{"level":"info","time":"2026-11-14T07:05:14.465Z","msg":"episode published","version":"1.4.0","release":"1842-a1b2c3d","episodeId":"e1","podcastId":"p1"}
```

### Log Levels {#log-levels}

Config `observe.logs.level` (default `info`) is the lowest level that the logger writes. The
logger drops `debug` lines at the default level. Set `logs.level` to `debug` to see
them:

```ts
observe: { logs: { level: 'debug' } },
```

### Redaction {#redaction}

`redact(value)` returns a deep copy where the value of each secret key is `[redacted]`. A key is
secret when the words of one term of `REDACT_TERMS` are words of the key in a row. So `apiToken`,
`client_secret`, `X-Auth-Token` and `Authorization` are secret. `inputTokens` is not. The logger
redacts the fields of each line, and the metrics drivers redact the tags. The word rule is
`keyMatcher` of `@launchwrighthq/kernel/redact`, a subpath that a browser bundle can import. The
terms of the default rule are the value of the token `OBSERVE_REDACT_WORDS`, which
`observeProvider` binds to `REDACT_TERMS`. A project provider binds its own list to change them, as
[Policy Tokens](../architecture/kernel-container.md#policy-tokens) shows. The kernel logger uses
the same rule with its own terms, and there the last word of a term may take an `s`, so it hides
`inputTokens` (see [The Core Tokens](../architecture/kernel-container.md#the-core-tokens)):

```ts
log.info('episode published', { episodeId: 'e1', apiToken: 'secret-value' });
```

```text
{"level":"info","time":"2026-11-14T07:05:14.465Z","msg":"episode published","episodeId":"e1","apiToken":"[redacted]"}
```

Every log driver also redacts the message text, in TS and in Python. `redactText(text)` (Python
`redact_text`) applies the same word rule to each `key=value` or `key: value` pair of the text. The
key may stand in quotes, and a quoted value keeps its quotes:

```ts
log.warn('feed fetch failed: password=hunter2 {"apiKey": "k1"}');
```

```text
{"level":"warn","time":"2026-11-14T07:05:14.466Z","msg":"feed fetch failed: password=[redacted] {\"apiKey\": \"[redacted]\"}"}
```

Without `terms`, `redact` and `redactText` take `REDACT_TERMS` plus config `secrets.redact.words`,
and leave out the keys of `secrets.redact.allow`. The secrets provider gives these lists to the
kernel at register, and the observe drivers read them there. So one config entry covers the kernel
logger, the observe drivers and the audit log, as [Project Lists](../security/secrets.md#project-lists)
shows. The browser entry imports no kernel code, so in the page the lists are empty.

`secretKeyTest(terms, allow)` (Python `secret_key_test(terms, allow)`) gives the rule for other
terms. A term matches when its words are words of the key in a row, so `card security code` matches
`cardSecurityCode`. A key of `allow` (whole key, any case) never matches.

A secret can also sit inside a string, for example a Postgres URL with a password in an error
message. The error drivers run `scrubString` on every string of an event. It hides a URL password,
a bearer value and a Telegram bot token.

A server event keeps the query of a URL and hides only the value of a secret parameter, such as
`token`, `code` or `signature`. `/login?token=abc&page=2` becomes `/login?token=[scrubbed]&page=2`.
`secrets.redact.words` adds a parameter, and `secrets.redact.allow` keeps one visible.

> [!NOTE]
> Redaction is a safety net. Do not log a secret on purpose. The log line of an unexpected HTTP
> error holds the message of the error, so keep secrets out of error messages.

### The Log Budget {#the-log-budget}

A loop that fails 10,000 times writes 10,000 lines. Config `observe.logs.budget` limits the lines
for each key in a time window. The default key is the message. A window starts at the first line of
its key. At the end of the window, or at a flush, the wrapper writes one `warn` line that counts
what it dropped:

```ts
observe: { logs: { budget: { perKey: 1, windowMs: 60_000 } } },
```

With this budget, a second `feed is slow` line inside the minute is dropped, and shutdown writes:

```text
{"level":"warn","time":"2026-11-14T07:05:14.467Z","msg":"feed is slow suppressed 1 lines","budgetKey":"feed is slow","suppressed":1}
```

A forwarder that cuts a long line breaks its JSON. Set `logs.drivers.stdout.maxLineBytes`
(at least 256) to keep each line whole. A longer line loses the stack frames first, then the
widest fields, then the end of the message, and gets `truncated: true`.

The summary line redacts its `budgetKey` field with `redactText`. The windows read time from the
kernel `CLOCK` of the app, so a fake clock in a test moves them. Python has
`log_budget(driver, per_key, window_ms, key=None, clock=None)`, and the bridge of `setup` applies
`observe.logs.budget`. Python has no timer, so the summary line of a window goes out at the next
line of its key after the window, or at `flush()`.

### Python Logging {#python-logging}

A Python process sends the records of the standard `logging` module to a log driver through one
bridge. `observe.setup(app, logs=None, *, level=None, exclusive=False, capture=None)` adds the bridge to the root
logger. `app` is `<app>` or `<app>.<process>`:

```python
import logging

from launchwright import observe

observe.setup("ai.worker", logs)
logging.getLogger("podcasts.transcribe").warning("transcript is short", extra={"episode_id": episode_id})
```

Each line has the fields `app`, `process` and `logger`, then the `extra=` fields of the record.
`DEBUG` maps to `debug`, `INFO` to `info`, `WARNING` to `warn`, and `ERROR` and `CRITICAL` to
`error`. A record with `exc_info` gets the field `error` with the traceback. Without `logs`, the
bridge writes to the `stdout` driver. A second `setup` replaces the first bridge, so a record is
written once.

The root logger level is `level`, else `observe.logs.level`. Python also reads
`observe.logs.levels`, the level of each named logger:

```ts
observe: { logs: { level: 'info', levels: { httpx: 'warn', 'podcasts.transcribe': 'debug' } } },
```

`setup` hands the kernel logger `launchwright` to the bridge. The logger loses its JSON handler,
propagates again and takes the root level, so a framework line reaches the log driver once.
Another root handler, such as the one of `logging.basicConfig`, also gets each record. By default,
`setup` writes one `warn` line for each other root handler. `setup(..., exclusive=True)` removes
every other root handler instead.

`setup(..., capture=...)` also sends exception records to the error tracker. The container gives
the handler as `ErrorCapture`:

```python
from launchwright.observe import ErrorCapture, LogManager, setup

setup("ai.worker", container.get(LogManager), capture=container.get(ErrorCapture))
```

| Part | Behavior |
|---|---|
| Records | Level `ERROR` and up, with `exc_info`. A record of a logger under `launchwright.observe` is skipped, so a failed send cannot loop. |
| Hand-off | `emit` never blocks and never calls the tracker. It puts the record on a queue of 1000 on the loop of the container. A full queue drops the record and counts it. |
| Event | `level` is `fatal` for `CRITICAL`, else `error`. `tags` holds `logger`, `app` and `process`. `extra` holds the `extra=` fields of the record. The tracker redacts them. |
| Failure | A failed send writes `observe.errors.capture_failed` with the error code. |
| Stop | The close of the container takes the handler off the root logger and waits `observe.errors.drainSeconds` (default 5 seconds) at most for the queue. One `observe.errors.dropped` line gives the count of records that were not sent. |

## Recording Metrics {#recording-metrics}

`app.get(METRICS).driver()` gives the default metrics driver. It has `counter(name, value?, tags?)`,
`gauge(name, value, tags?)` and `histogram(name, value, tags?)`. The drivers aggregate between two
flushes: a counter sends the sum, a gauge the last value, and a histogram the count, the sum, the
minimum and the maximum. `intervalMs` in the driver config sets a timed flush. The `podcasts` API
counts published episodes and times the build of a feed:

```ts
import { METRICS } from '@launchwrighthq/observe';

const metrics = app.get(METRICS).driver();
metrics.counter('episodes.published', 1, { podcast: 'p1' });
metrics.histogram('feed.build.ms', 42, { podcast: 'p1' });
```

Keep the number of series small. A tag value that grows without bound, such as an episode id or a
user id, makes a new series for each value and fills the store. Use a tag for a few fixed values,
and put an id in a log line.

A Python process flushes on the same `intervalMs` (default 60000 for each real driver, 0 for
`fake`). The container provides `ObserveFlush`, which starts one timer per built metrics driver on
the loop of the container. A `SyncContainer` starts it at start, so a sync worker needs no thread
of its own. An async app starts it with `await container.get(ObserveFlush)`.

- A driver that no code built is not built and not flushed.
- A failed flush writes `observe.metrics.flush_failed` on the logger `launchwright.observe`, with
  the driver name and the error code. The timer goes on.
- The close of the container stops the timers, then flushes every built metrics driver, log
  driver and error tracker once. A failed log flush writes `observe.logs.flush_failed`.
- Each process flushes its own buffers, so each replica sends its own series.

The Python container provides the kernel `Target` of the process. The `victorialogs` driver takes
the app of the target as its default `service`. The `victoriametrics` driver adds the label
`instance` with `<app>.<process>@<host>`, so two processes of one app on one host write two
series. A `service` or a `labels.instance` of the config wins, and a container without an app adds
no label.

A TS app does the same with the app that `createApp` runs: the default `service` is the app name,
and the default `instance` is `<app>@<host>`. A TS process does not know its process name, so give
two TS processes of one app on one host their own `labels.instance`.

### Request Metrics {#request-metrics}

With the `observe` module installed, the `http` provider counts each response as the counter
`http.requests` with the tags `route`, `method` and `status_class` (`2xx`, `3xx`, `4xx`, `5xx`).
No code of yours is needed. A request to `GET /episodes/e1` and a request to an unknown path give
these two series after a flush:

```text
http.requests  route=/episodes/:id  method=GET  status_class=2xx  value=1
http.requests  route=unmatched      method=GET  status_class=4xx  value=1
```

The block lists the facts of two series, not the full records. `route` is the path pattern, so an
id in the URL never becomes a tag value. A locale redirect has the route `/`, and a request that
matches no route has `unmatched`. In the VictoriaMetrics series, this counter is
`http_requests_total`, which the rule `HighHttpErrorRate` of the `monitoring` module reads. See
[Monitoring](../operations/monitoring.md). A project that binds `HTTP_METRICS` itself keeps its
binding. A recorder that throws is logged as `http.metrics.failed` and never changes the response.

A Python app from `create_app` counts the same series. At the first request, `create_app` looks
for the `observe` package and the `MetricsManager` of the container, and counts on its default
driver. The route of `GET /episodes/{episode_id}` is `/episodes/:episode_id`, as in TS. An
exception with no answer counts `5xx`. A sync FastAPI app installs the counter itself:

```python
from launchwright.http import install_metrics

install_metrics(app, lambda: metrics.driver())  # metrics: the MetricsManager of observe
```

### The Vitals Line {#the-vitals-line}

`observe.vitals.intervalMs` (default `0`, no line) writes one bounded `vitals` line for each process
in each interval. It needs no metrics driver. The line tells one bad process from all of them: it
shows `requests`, `err4xx`, `err5xx`, the 95th percentile of the latency (`p95`), the SQL time, the
pool wait, the event loop lag and the heap. It runs in every process on purpose, with no leader lock.

```ts
observe: { vitals: { intervalMs: 60_000 } },
```

With the line on, the provider binds the token `VITALS_SINK` of `@launchwrighthq/observe` to the
line. The `http` provider then binds its token `HTTP_VITALS` to that sink, so each answered request
counts. When the app has the `db` module, the `observe` boot calls `watchDbVitals` of
`@launchwrighthq/db`, so the line gets the SQL time, the pool wait and the pool gauges. `db` and
`http` do not need `observe`, and `observe` does not need `db`.

## Tracking Errors {#tracking-errors}

`app.get(ERRORS).driver().capture(error, context)` sends an error event and answers the event id.
The context takes `tags` and `extra`. Every event is redacted and scrubbed first:

```ts
import { ERRORS } from '@launchwrighthq/observe';

try {
  await rebuildFeed(podcastId);
} catch (error) {
  await app.get(ERRORS).driver().capture(error, { tags: { area: 'feeds' }, extra: { podcastId } });
  throw error;
}
```

The `sentry` driver posts a Sentry envelope to the project in the DSN. Each event carries the
release id of the config section `stamp`, so a source map upload of the same release matches it.
The driver has no `release` option: a config with it fails the boot. The `http` module does not
send an unexpected request error to the tracker on its own: it writes the log line
`http.request.failed`. Capture the errors that you want in the tracker.

### Errors in the Browser {#errors-in-the-browser}

`@launchwrighthq/observe/browser` reports errors from a page to Sentry or GlitchTip. It imports no
Node module and needs no Sentry SDK. It posts an envelope with `fetch`:

```ts
import { initErrorReporting } from '@launchwrighthq/observe/browser';

const errors = initErrorReporting({ dsn: import.meta.env.VITE_ERROR_DSN, environment: 'production' });
errors.captureError(error, { tags: { area: 'player' } });
```

Each event carries the release of the bundle, `import.meta.env.LW_RELEASE`, which the `build`
preset defines. A bundle with no stamp sends release `dev`. The reporter has no `release` option.
An event loses the query and the fragment of every URL before it leaves the page. The reporter never
throws into the page. An empty DSN gives a reporter that does nothing.

## Reading Logs and Errors {#reading-logs-and-errors}

The commands boot the app, so they use the driver config of the environment:

```bash
lw --env production logs 'feed is slow' --since 2h --limit 50
lw --env production errors list
lw --env production errors show ISSUE_ID
lw --env production errors smoke
```

`lw logs [QUERY] [--since 15m] [--until ISO] [--limit 100] [--driver NAME] [--json]` reads the
stored lines, newest first, through a log driver with the capability `query`. QUERY is LogsQL for
`victorialogs` and the search syntax for `datadog`. `lw errors list` shows the open issues of the
tracker. `lw errors smoke` sends one `warning` event and reads the tracker until it stored the
event, so it proves the whole path. It exits 1 when the event never arrives. `lw errors dsn` prints
the client keys without the secret part. Add `--reveal` for the public DSN.

## Testing {#testing}

Set the `fake` driver of each kind in the test config. `FakeLogDriver` keeps `lines`,
`FakeMetricsDriver` keeps `series` after a flush, and `FakeErrorTracker` keeps `events`.
`FakeLogDriver` and `FakeErrorTracker` count their `flush()` calls in `flushes`, in TS and in
Python. The fake drivers redact like the real ones:

```ts
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { ERRORS, type FakeErrorTracker, type FakeLogDriver, type FakeMetricsDriver, LOGS, METRICS, observeProvider } from '@launchwrighthq/observe';
import { afterEach, describe, expect, it } from 'vitest';

describe('podcasts observability', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('redacts a secret field and counts requests by route', async () => {
    app = createApp({
      providers: [httpProvider, fixedSizingProvider, observeProvider],
      config: { observe: { logs: { default: 'fake' }, metrics: { default: 'fake' }, errors: { default: 'fake' } } },
    });
    await app.boot();
    app.get(LOGS).logger().info('episode published', { episodeId: 'e1', apiToken: 'secret-value' });
    const metrics = app.get(METRICS).driver() as FakeMetricsDriver;
    metrics.counter('episodes.published', 1, { podcast: 'p1' });
    await app.get(ERRORS).driver().capture(new Error('feed build failed'), { tags: { area: 'feeds' } });
    const hono = buildHonoApp(app, [routes((r) => r.get('/episodes/:id', () => ({ ok: true })))]);
    await hono.request('/episodes/e1');
    await metrics.flush();

    const lines = (app.get(LOGS).driver('fake') as FakeLogDriver).lines;
    expect(lines[0]?.fields).toEqual({ episodeId: 'e1', apiToken: '[redacted]' });
    expect(metrics.series).toContainEqual(
      expect.objectContaining({ name: 'http.requests', tags: { route: '/episodes/:id', method: 'GET', status_class: '2xx' }, value: 1 }),
    );
    expect((app.get(ERRORS).driver() as FakeErrorTracker).events[0]?.tags).toEqual({ area: 'feeds' });
  });
});
```

A new driver runs the contract suite of its kind: `logContract`, `metricsContract` or
`errorsContract`. See [Contract Suites](../testing/contract-suites.md).

## Reference {#reference}

- [Module observe](../reference/modules/observe.md): the exports, the config keys of each driver and
  the commands.
- [Module http](../reference/modules/http.md): `HTTP_METRICS` and the request counter.
- [CLI commands](../reference/cli.md): `lw logs` and `lw errors`.
- [Monitoring](../operations/monitoring.md) and [Errors](errors.md): the related guides.
