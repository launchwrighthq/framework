# observe

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `observe` module sends logs, metrics and errors to a sink that the project selects in config.
Each kind has its own manager, token and drivers. Every driver redacts secret keys before it sends
a record. A log budget limits the lines per key in a time window.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/observe` | `import { LOGS, METRICS, ERRORS } from '@launchwrighthq/observe'` |
| Python | `launchwright-observe` | `from launchwright.observe import LogManager, MetricsManager, ErrorManager` |

## Drivers

| Kind | Token | TS drivers | Python drivers | Contract |
|---|---|---|---|---|
| Logs | `LOGS` (`LogManager`) | `stdout`, `victorialogs`, `datadog`, `fake` | `stdout`, `victorialogs`, `datadog`, `fake` | `logContract` |
| Metrics | `METRICS` (`MetricsManager`) | `otlp`, `victoriametrics`, `datadog`, `emf`, `log`, `none`, `fake` | `otlp`, `victoriametrics`, `datadog`, `emf`, `log`, `none`, `fake` | `metricsContract` |
| Errors | `ERRORS` (`ErrorManager`) | `sentry`, `none`, `fake` | `sentry`, `none`, `fake` | `errorsContract` |

- `stdout`: one JSON line per record: `level`, `time`, `msg`, `version`, `release`, then the
  fields. The kernel logger uses the same format.
- `victorialogs`: `POST <url>/insert/jsonline`. Each line holds `_msg`, `_time`, `level`, `service`
  and the fields. The stream fields are `streamFields`. Without `service` in the config, a process
  of an app sends the app name, else `app`. TS and Python use the same rule.
- `datadog`: `POST https://http-intake.logs.<site>/api/v2/logs` with the `DD-API-KEY` header.
- `otlp`: OTLP/HTTP in the JSON encoding, `POST <endpoint>/v1/metrics`. A counter is a monotonic
  delta sum, a gauge is a gauge, a histogram is an explicit-bucket delta histogram.
- `victoriametrics`: the Prometheus text format, `POST <url>/api/v1/import/prometheus`, with a
  millisecond timestamp on each sample. A counter is a running total since the process started, so
  `rate()` and `increase()` work. A gauge is the last value. A histogram is a summary:
  `quantile="0"` is the minimum and `quantile="1"` the maximum of the interval, `_sum` and `_count`
  are running totals. A name keeps letters, digits, `_`, `:` and `.`; VictoriaMetrics accepts a dot.
  Give each process its own `instance` label, so two processes do not write one series. A process
  of an app gets that label by default: `<app>@<host>` in TS, `<app>.<process>@<host>` in Python.
- `datadog` (metrics): the metrics API v2, `POST https://api.<site>/api/v2/series` with the
  `DD-API-KEY` header. A counter is a `count`, a gauge a `gauge`. A histogram is four series:
  `<name>.count` and `<name>.sum` as `count`, `<name>.min` and `<name>.max` as `gauge`.
- `emf`: CloudWatch embedded metric format, one JSON line per series to stdout. The tag names are
  the dimensions. A histogram line holds at most 100 values.
- `log` (metrics): one `info` line `metric` per series, through a log driver.
- `sentry`: a Sentry envelope, `POST <host>/api/<project id>/envelope/`. GlitchTip takes the same
  protocol, so this driver serves both. The `sentry_client` of the auth header and `sdk.version`
  name the package version.
- `none`: checks each call and sends nothing. `fake`: keeps the records in memory, for tests.

## Version and release

Every log driver sends `version` and `release` of the kernel config section `stamp` as fields of
each line. A record field of that name does not replace them. The `sentry`
driver sends `release` of the stamp with each event, and the `fake` error tracker records it in
each event and in `tracker.release`. No config key sets the release: the `sentry` option `release`
fails at boot with the key `observe.errors.drivers.sentry.release`.

The managers pass the stamp of the app to each driver. A driver built outside an app takes the
option `stamp` (Python: the keyword `stamp`), else it uses `devStamp()`: version `0.0.0`, release
`dev`.

A driver with the `batch` capability (`victorialogs`, `datadog`) buffers lines. It sends them when
the batch is full, when `flushMs` passes, or on `flush()`. The metrics drivers aggregate between
two flushes: a counter sends the sum, a gauge the last value, a histogram the count, sum, min and
max. `intervalMs` sets a timed flush. The provider's `shutdown()` flushes every driver that was used.

A failed send rejects with `LaunchwrightError`: `observe.log.send`, `observe.metrics.send` or
`observe.errors.send`. The message holds the host and the status, never a request header.

## Trace fields

`driverLogger` and the Python `LogBridge` add `requestId` and `traceId` of the kernel trace to
each line written inside a request, a job run or an outbox delivery. A field of the call with
the same name wins. Guide: `docs/site/basics/tracing.md`.

## Redaction

`redact(value)` returns a deep copy. The value of each secret key becomes `[redacted]`. A key is
secret when one of its words is `password`, `secret`, `token` or `authorization`. So `apiToken`,
`client_secret`, `X-Auth-Token` and `Authorization` are secret, and `inputTokens` is not. The
kernel logger uses the same word rule. Log fields, metric tags, and the `tags`, `extra`, `user` and
`request` of an error event are redacted.

`redactText(text)` (Python `redact_text`) applies the same rule to free text. In each
`key=value` or `key: value` pair with a secret key, the value becomes `[redacted]`. The key may
stand in quotes, and a quoted value keeps its quotes. So `password=hunter2` becomes
`password=[redacted]`, and `{"apiKey": "k1"}` becomes `{"apiKey": "[redacted]"}`. Every log
driver redacts the message text of a record with it, in TS and in Python. The log budget redacts
the `budgetKey` field of its summary line with it too.

`secretKeyTest(terms, allow)` (Python `secret_key_test(terms, allow)`) gives the rule for other
terms. A term matches its words in a row, so `card security code` matches `cardSecurityCode`. A
key of `allow` (whole key, any case) never matches. Without `terms`, `redact` and `redactText`
take the terms bound to the token `OBSERVE_REDACT_WORDS` (default `REDACT_TERMS`) plus config
`secrets.redact.words`, and leave out the keys of `secrets.redact.allow`. `observeProvider` passes
the bound terms to `useRedactTerms` at boot. The secrets provider gives these lists to the kernel at register, and the
observe drivers read them there (`redactLists`). The browser entry imports no kernel code, so in
the page the lists are empty.

## Value scrubber

A secret can also sit inside a string value: a Postgres URL with a password in an error message, a
bot token in a Bot API URL. `scrubString(text)` replaces three shapes with `[redacted]`:

| Shape | Example | Result |
|---|---|---|
| URL password | `postgres://app:pw@db/app` | `postgres://app:[redacted]@db/app` |
| Bearer value | `Bearer eyJhbGciOi...` | `Bearer [redacted]` |
| Telegram bot token | `.../bot123456:AAH.../getMe` | `.../bot[redacted]/getMe` |

It also cuts the `\nparams: ...` tail that a Drizzle query error appends (the bound row values).
The user info of a URL ends at the last `@` of its word, so a password that holds `@`, `/`, `?`
or `#` goes in full. A string longer than `MAX_CHARS` (16 384 characters) is cut first, and its
last partial word becomes `[truncated]`. Each rule runs per word in linear time, and a scheme
counts at most 32 characters, so no input makes the scrubber slow.
`scrubValue(value, { dropKeys })` scrubs every string of a plain value. With `dropKeys`, it also
drops the keys `detail`, `where`, `params` and `parameters` (`DROPPED_KEYS`): a Postgres error
quotes row values there. `buildEvent` runs `redact`, then `scrubValue` with `dropKeys`, so every
error tracker gets the scrubbed event: the exception values, the tags, `extra` and `request`.

A server event keeps the query and the fragment of each URL. Only the value of a secret parameter
becomes `[scrubbed]`: `/login?token=abc&page=2` becomes `/login?token=[scrubbed]&page=2`. A parameter
is secret when its name matches the key rule of `redact`, or when it is a whole name of
`SECRET_PARAMS` of the kernel, such as `code`, `sig` or `key`. `secrets.redact.words` adds words, and
`secrets.redact.allow` keeps a name visible. A percent-encoded URL inside a value follows the same
rule. TypeScript and Python pass `fixtures/url-params.cases.json`.
`cutUrl(url)` removes the query and the fragment. `observe/browser` uses the same functions.

## Browser error reporting

`@launchwrighthq/observe/browser` reports errors from a page to Sentry or GlitchTip. It imports no
Node module and no kernel code, and it needs no Sentry SDK: it posts a Sentry envelope with
`fetch`. The public key goes in the query, so the send needs no CORS preflight.

```ts
import { initErrorReporting } from '@launchwrighthq/observe/browser';

const errors = initErrorReporting({ dsn: import.meta.env.VITE_ERROR_DSN, environment, deferStart: true });
errors.setScope({ surface: 'web' });
errors.leaveBreadcrumb({ category: 'nav', message: 'opened /checkout' });
errors.captureError(error, { tags: { area: 'checkout' }, extra: { step: 2 } });
afterFirstPaint(() => errors.start());
```

- Before `start()`, at most `queueMax` events (default 10) wait. Later ones are dropped and
  counted in `dropped`. Without `deferStart`, `initErrorReporting` starts in
  `requestIdleCallback`.
- `initErrorReporting` arms `window`: an `Error` on `error` or `unhandledrejection` is filed. A
  plain rejected value is not: browser extensions reject with plain objects.
- Each event carries the newest `maxBreadcrumbs` (default 30) of the moment it was captured.
- `expected(error)` turns an expected failure (a lost connection, an aborted fetch) into a
  breadcrumb, and no event is sent. `beforeSend(event, error)` can change or drop an event.
- Every event passes `scrubBrowserEvent`, the server pipeline first: `redact` on the secret keys,
  then `scrubValue` with `dropKeys` and `cutUrls`. So every URL in every string loses its query
  and fragment (`cutUrlsIn`): an absolute URL and a path that starts with `/`, in exception
  values, frame filenames, tags, `extra` and breadcrumbs. The page URL goes through `cutUrl`. The
  request keeps only the `User-Agent` header.
- The reporter never throws into the page. A failure inside it, a failed send included, goes to
  `onInternalError`, else to `lastError`. An empty DSN gives a reporter that does nothing.

## Log budget

`logBudget(driver, { perKey, windowMs, key? })` wraps a log driver. It passes at most `perKey`
lines per key in each window of `windowMs`. A window starts at the first line of its key. When the
window ends, the wrapper writes one `warn` line `"<key> suppressed <n> lines"`. The default key is
the message. `flush()` writes the counts so far. Config `observe.logs.budget` applies the budget
to `LogManager.logger()`.

Python has `log_budget(driver, per_key, window_ms, key=None, clock=None)`. Python has no timer:
the summary line of a window goes out at the next line of its key after the window, or at
`flush()`. The bridge of `setup` applies `observe.logs.budget`.

## Line byte budget

A log forwarder that caps a message (DigitalOcean App Platform cuts at 2,048 bytes) breaks the
JSON of a longer line, and the widest lines are the error lines. With
`logs.drivers.stdout.maxLineBytes`, the `stdout` driver passes each line through
`budgetLine(line, maxBytes, stackFrames)`. A longer line becomes the largest valid line that
fits, in three passes: cap the stack of `err` and `error` to `stackFrames` frames, elide the
largest other fields (`"<elided 3002B>"`), then cut `msg` (`…[cut 812B]`). The line keeps
`level` and `time`, and gets `truncated: true` and `origBytes`, so a query can count the cut
lines.

## Vitals line

`VITALS` (`Vitals`) writes one bounded line per process per interval, with the message
`vitals`. It runs in every process on purpose and takes no leader lock: one line per process
tells one bad process from all of them. It needs no metrics driver.

| Field | What it holds |
|---|---|
| `instanceId`, `uptimeS` | 8 hex characters per process, and the seconds since the start. |
| `requests`, `err4xx`, `err5xx`, `aborted` | Counts since the last line, from `noteRequest(statusClass, latencyMs)`. |
| `p95`, `over` | The bucket bound (`VITALS_BUCKETS`, 5 ms to 10 s) of the 95th percentile. Past the top bucket, `p95` is the top bucket as a floor, and `over` counts the requests past it. `null` with no request. |
| `sql` | `{ count, totalMs, maxMs }` per role (`primary`, `replica`) and family (`select`, `insert`, `update`, `delete`, `other`), from `noteSql`. |
| `checkoutWaitMs`, `pool` | The pool wait per role (`noteCheckoutWait`) and the gauges of each `registerPool(role, reader)`. |
| `eventLoopLagMs`, `gcMs`, `heapMb` | Event loop lag (mean, max), garbage collections (count, major, total and longest pause) and the used heap. |

`line()` returns the line and starts a new window. Config `observe.vitals.intervalMs` (default
`0`: no line) starts the line on `LOGS.logger()` at boot. Shutdown stops it.

With the line on, the provider binds the token `VITALS_SINK` (`VitalsSink`: `noteRequest` with
`VitalsStatus`, and the `DbVitalsSink` members of `db`) to `VITALS`. The `http` module then records
each answered request (status class and latency). When the app has `db`, boot calls
`watchDbVitals` of `db` on `DB`, so the line gets the time of each SQL statement, the wait for a
pool connection and the gauges of the `pg` pool. `db` is an optional peer of `observe`, and
`observe` is an optional peer of `http`, so each works without the other.

## Commands

Both commands boot the app of the project, so they use the driver config of the environment
(`lw --env production logs ...`).

| Command | What it does |
|---|---|
| `lw logs [QUERY] [--since 15m] [--until ISO] [--limit 100] [--driver NAME] [--json]` | Reads the stored lines through a log driver with the capability `query`, the newest first: `<time> <level> <msg> <fields>`. QUERY is LogsQL for `victorialogs` and the search syntax for `datadog`. `--since` takes `30s`, `15m`, `2h`, `1d` or an ISO time. |
| `lw errors list [--query TEXT] [--limit 20]` | The issues of the tracker (default `is:unresolved`): id, events, last seen, level, title. |
| `lw errors show ID` | One issue and its newest event: the exception chain and the tags. Exit 1 when there is no such issue. |
| `lw errors smoke [--attempts 10] [--wait 3000]` | Sends one `warning` event `lw errors smoke <time>` with the tag `smoke=true`, then reads the tracker until it stored the event. Exit 1 when it never does. |
| `lw errors dsn [--reveal]` | The client keys of the project: id, state, name, and the DSN host and project with a sha256 fingerprint. `--reveal` prints each public DSN. |

The log driver capability `query` adds `query({ text, since, until?, limit })`:

- `victorialogs`: `GET <url>/select/logsql/query`.
- `datadog`: `POST https://api.<site>/api/v2/logs/events/search`. It needs `appKey`.
- `fake`: the kept lines whose message holds the text.

The error tracker capability `issues` adds `listIssues`, `getIssue`, `hasEvent` and
`projectKeys`. The `sentry` driver reads the web API of Sentry or GlitchTip
(`/api/0/projects/<organization>/<project>/issues/`, `/api/0/issues/<id>/`,
`.../events/<event id>/`, `.../keys/`) with the bearer token `apiToken`. A read without
`apiToken`, `organization` or `project` throws `observe.errors.api` with the key. `keys` returns
the public DSN only. The `fake` tracker groups its events by error type and message.

## Config keys

Section `observe`. Each kind has `default` (the driver name) and `drivers` (config per driver).

| Key | Default | What it does |
|---|---|---|
| `logs.default` | `stdout` | The default log driver. |
| `logs.drivers.<name>` | `{}` | The config of each log driver (see the driver keys below). |
| `logs.level` | `info` | The lowest level that `LogManager.logger()` writes. In Python, the root logger level that `setup` sets. |
| `logs.levels.<logger>` | `{}` | Python only: the level of each stdlib logger name, which `setup` sets. |
| `logs.budget.perKey`, `.windowMs` | none | The log budget of `LogManager.logger()` and of the Python bridge: lines per key, and the window in ms. |
| `metrics.default` | `none` | The default metrics driver. |
| `metrics.drivers.<name>` | `{}` | The config of each metrics driver (see the driver keys below). |
| `errors.default` | `none` | The default error tracker. |
| `errors.drivers.<name>` | `{}` | The config of each error tracker (see the driver keys below). |
| `errors.drainSeconds` | `5` | Python: the longest wait at stop for the records that `ErrorCapture` holds. |
| `maxPendingBatches` | `10` | TS: the batches that wait per HTTP driver. A new batch over the cap drops the oldest and adds 1 to `observe_batches_dropped_total`. |
| `vitals.intervalMs` | `0` | The interval of the vitals line. `0` writes no line. |

Driver keys. Each is a key of `<kind>.drivers.<driver>`:

| Kind | Driver | Keys |
|---|---|---|
| `logs` | `stdout` | `maxLineBytes` (none: no limit, at least 256), `stackFrames` (`10`) |
| `logs` | `victorialogs` | `url` (required, unless `optional`), `optional`, `service`, `streamFields`, `authorization`, `accountId`, `projectId`, `batchSize`, `flushMs`, `timeoutMs` (`10000`), `maxLines` (Python, `10000`), `flushDeadlineSeconds` (Python, `5`) |
| `logs` | `datadog` | `apiKey` (required), `site` (`datadoghq.com`), `service`, `source`, `tags`, `hostname`, `batchSize` (at most 1000), `flushMs`, `timeoutMs` (`10000`), `maxLines` (Python, `10000`), `flushDeadlineSeconds` (Python, `5`), `appKey` (for `lw logs`) |
| `metrics` | `otlp` | `endpoint` (required), `serviceName`, `headers`, `buckets`, `intervalMs`, `timeoutMs` (`10000`) |
| `metrics` | `victoriametrics` | `url` (required, unless `optional`), `optional`, `labels`, `authorization`, `intervalMs`, `timeoutMs` (`10000`) |
| `metrics` | `datadog` | `apiKey` (required), `site` (`datadoghq.com`), `tags`, `hostname`, `intervalMs`, `timeoutMs` (`10000`) |
| `metrics` | `emf` | `namespace` (`app`), `intervalMs` |
| `metrics` | `log` | `driver` (a log driver name), `intervalMs` |
| `errors` | `sentry` | `dsn` (required), `environment`, `serverName`, and for `lw errors`: `apiToken`, `organization`, `project`, `apiUrl` (default: the DSN host), `timeoutMs` (`10000`) |

`site` of each Datadog driver is an allowlist: `datadoghq.com`, `us3.datadoghq.com`,
`us5.datadoghq.com`, `datadoghq.eu`, `ap1.datadoghq.com`, `ap2.datadoghq.com`, `ddog-gov.com`. Any
other value fails boot, so the API key cannot go to another host.

`boot()` builds every configured driver. A missing or bad key fails boot with a `BootError` that
names the key, for example `observe.logs.drivers.datadog.apiKey`, and the env file.

One config serves an environment with a Victoria store and one without. A `victorialogs` or a
`victoriametrics` entry with `optional: true` and no `url` (absent or empty) is left out, also
when the entry names the driver with its `driver` key. When `default` names that entry, the
module default serves: `stdout` for logs, `none` for metrics. `unconfigured` of the manager holds
the names. At boot, the provider calls `reportUnconfigured()` (`report_unconfigured()` in
Python), which writes one `info` line `observe.driver.unconfigured` with the field `driver` per
name on the default log driver. A second call writes nothing. Without `optional`, a missing
`url` fails boot.

```ts
logs: { default: 'victorialogs', drivers: { victorialogs: { url: process.env.VICTORIALOGS_URL || undefined, optional: true } } },
```

In Python, an `EnvRef` to an optional env key with an empty value gives no `url`, so the same
entry reads `{"url": EnvRef("VICTORIALOGS_URL"), "optional": True}`.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { ERRORS, LOGS, METRICS, observeProvider } from '@launchwrighthq/observe';

const app = createApp({
  providers: [observeProvider],
  config: {
    observe: {
      logs: { default: 'victorialogs', drivers: { victorialogs: { url: 'http://victorialogs:9428' } }, budget: { perKey: 20, windowMs: 60_000 } },
      metrics: { default: 'otlp', drivers: { otlp: { endpoint: 'http://otel-collector:4318' } } },
      errors: { default: 'sentry', drivers: { sentry: { dsn: 'https://<key>@glitchtip.example.com/1' } } },
    },
  },
});
await app.boot();

const log = app.get(LOGS).logger();
log.info('user signed in', { userId: 'u1', password: 'never sent' }); // password is [redacted]
app.get(METRICS).driver().histogram('http.latency.ms', 42, { route: '/login' });
await app.get(ERRORS).driver().capture(new Error('save failed'), { tags: { area: 'billing' } });
await app.shutdown(); // flushes every driver
```

```python
from launchwright.kernel import make_container
from launchwright.observe import ErrorManager, LogManager, LogRecord, ObserveProvider

container = make_container([ObserveProvider()], {"observe": {"errors": {"default": "sentry", "drivers": {"sentry": {"dsn": dsn}}}}})
(await container.get(LogManager)).driver().write(LogRecord("info", "job done", fields={"jobId": "j1"}))
await (await container.get(ErrorManager)).driver().capture(error, {"tags": {"area": "billing"}})
```

## Python

The Python drivers take the same config keys as TS, with the TS names (`apiKey`, `streamFields`).

- `LogDriver.write()` is not async. `victorialogs` and `datadog` put the line in a queue of
  `maxLines` lines and return at once. One daemon thread per driver sends a batch when it is full,
  `flushMs` after the first waiting line, or on `flush()`. A full queue drops the oldest line and
  counts it in `dropped_lines`. `flush()` waits `flushDeadlineSeconds` (default 5 s) at most, then
  raises `observe.log.flush`. A
  failed send that no `flush()` waits for goes to stderr as one JSON line.
- The container provides the kernel `Target` of the process. The `victorialogs` driver takes its
  app as the default `service`, in place of `app`. The `victoriametrics` driver adds the label
  `instance` with `<app>.<process>@<host>`, so two processes of one app on one host write two
  series. A `service` or a `labels.instance` of the config wins. A container without an app
  keeps `service: app` and adds no label. `LogManager(config, stamp, settings=, target=)` and
  `MetricsManager(config, logs, target=)` take the `Target`, and so do `VictoriaLogsDriver` and
  `VictoriaMetricsDriver`, whose `labels` holds the labels of every series.
- `MetricsDriver.flush()` is async. `ObserveFlush` of the container calls it at `intervalMs`
  (see "Flush timer and error capture"). Outside a container, call `flush()` yourself.
- `otlp` and `emf` write the same JSON text as TS. A whole number has no `.0`, and a time
  rounds as `Math.round` does.
- The `log` metrics driver writes through a driver of `LogManager`. It runs the log writes and
  the log flush in a worker thread, so a blocking log driver does not stop the event loop.
  `MetricsManager(config, logs)` takes the `LogManager`. Without it, the `log` driver writes to
  `stdout`.
- `LogManager(config, stamp, settings=)` and `ErrorManager(config, stamp)` take the `Stamp`. The
  provider injects the `Stamp` of the container. `settings` is the `LogSettings` of the section:
  `setup` reads its `level`, `levels` and `budget`.
- The value scrubber has the TS rules: `scrub_string`, `scrub_value(value, drop_keys=,
  cut_urls=)`, `cut_url`, `cut_urls_in` and `DROPPED_KEYS`. `build_event` runs `redact`, then
  `scrub_value` with `drop_keys` and `secret_param`, so the `sentry`, `fake` and `none` trackers get
  the scrubbed event with the same secret URL parameters hidden. `scrub_string` also cuts the `[parameters: ...]` line of a SQLAlchemy error.

### Stdlib logging bridge

`setup(app, logs=None, *, level=None, exclusive=False, capture=None)` adds one `LogBridge` handler to the stdlib
root logger.
Each record of a product logger then goes to the default driver of `logs`. `app` is `<app>` or
`<app>.<process>`. A bare app name uses the process named after the app.

```python
from launchwright import observe

observe.setup("reports.worker", container_logs, level="info")
logging.getLogger("acme.reports").warning("report sent", extra={"report_id": report.id})
```

- Each line has the fields `app`, `process` and `logger`, then the `extra=` fields of the record.
  The bridge fields win over a record field of the same name.
- The levels map as `DEBUG` to `debug`, `INFO` to `info`, `WARNING` to `warn`, and `ERROR` and
  `CRITICAL` to `error`.
- A record with `exc_info` gets the field `error` with the traceback.
- Without `logs`, the bridge writes to the `stdout` driver.
- A second `setup` replaces the earlier bridge, so a record is written once. The root logger level
  becomes `level`, else `observe.logs.level` (default `info`).
- `observe.logs.levels` sets the level of each named logger, for example
  `{"httpx": "warn", "acme.reports": "debug"}`. `observe.logs.budget` wraps the driver of the bridge
  with `log_budget`.
- A driver error goes to `logging.Handler.handleError`, which prints it on stderr. The logging call
  does not raise.
- `setup` calls `hand_over()` of the kernel logger. The `launchwright` logger loses its JSON
  handler, propagates again and takes the root level. So a framework line reaches the log driver
  once. A later `json_logger` call, such as the one of the kernel provider, keeps this state.
- Another root handler, such as the one that `logging.basicConfig` adds, also gets each record.
  By default, `setup` writes one `warn` line from the `launchwright.observe` logger for each
  other root handler, with the field `handler`. `setup(..., exclusive=True)` removes every other
  root handler instead.

### Flush timer and error capture

The provider gives two more APP-scope types:

- `ObserveFlush` (eager). It starts one task per built metrics driver with `interval_ms` above 0
  on the loop of the container, as the TS timer does. In a `SyncContainer` that is the loop of
  its `SyncRunner`. An async app starts it with `await container.get(ObserveFlush)`. A failed
  flush writes `observe.metrics.flush_failed`. A log driver gets no task: `victorialogs` and
  `datadog` send from their own thread. At close, the timer tasks stop, then each built metrics
  driver, log driver and error tracker flushes once. A log flush runs in a worker thread, and a
  failed one writes `observe.logs.flush_failed`. `LogManager.built()`, `MetricsManager.built()`
  and `ErrorManager.built()` give the built drivers by name, and `on_built` of the metrics manager
  calls a listener with each new driver.
- `ErrorCapture`, on request only. `setup(..., capture=container.get(ErrorCapture))` adds it to
  the root logger. A record of level ERROR and up with `exc_info` goes to the default error
  tracker, with `level` (`fatal` for CRITICAL, else `error`), the tags `logger`, `app` and
  `process`, and the `extra=` fields. `emit` hands the record to the container loop and never
  blocks. The queue holds 1000 records, and a full queue drops one. A logger under
  `launchwright.observe` is skipped. At close the handler leaves the root logger, the queue drains
  for 5 seconds at most, and `observe.errors.dropped` gives the count that was not sent.

The `fake` metrics driver takes `intervalMs` (default 0) and `failures`. The `fake` error tracker
counts `flushes` and takes `failures` and `hold`. The `fake` log driver counts `flushes`.

`FakeLogDriver(flush_failures=n)` and `FakeErrorTracker(flush_failures=n)` raise on the first
`n` flush calls, with `observe.log.send` and `observe.errors.send`. Each failed call takes one
off the public `flush_failures` and still counts in `flushes`. In TS the config key and the field
are `flushFailures`: `new FakeLogDriver({ flushFailures: n })` and
`new FakeErrorTracker({ flushFailures: n })`.

## Tests

`ts/tests/contract/` runs each contract suite against every TS driver. The case names of each
kind are in `fixtures/contract/<kind>.cases.json`. The HTTP drivers replay the recorded responses
in `fixtures/replay/`, so no test opens a socket or needs a credential. `py/tests/contract/` runs
the same cases against the Python drivers, and the HTTP drivers replay the same fixture files.
In a fixture, `<version>` stands for the package version. A suite takes the stamp that its
factory gives the drivers (`logContract(sent, { stamp })`, `log_contract(sent, stamp)`).

## Links

- Reference: [observe](../../docs/site/reference/modules/observe.md).
- Guide: [Logging and Metrics](../../docs/site/basics/logging-metrics.md).
