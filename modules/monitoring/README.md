# monitoring

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `monitoring` module deploys the observability stack. It renders a
compose file and the config of each tool from one config section. A deploy target puts the files
on a box and starts them. The stack receives what the `observe` drivers send.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/monitoring` | `import { MONITORING, renderStack, monitoringProvider } from '@launchwrighthq/monitoring'` |

## What it gives

| Part | What it is |
|---|---|
| `renderStack(config)` | A pure function. It returns `{ project, files, secrets, services }`. `files` maps a path to its content. |
| `MONITORING` | `MonitoringService`: `render()`, `write(root)`, `up(target?)`, `status()`. |
| `MONITORING_TARGETS` | `TargetManager`, the deploy targets of driver kind `monitoring.targets`. |
| `lw monitoring render\|up\|status` | `monitoringCommand`, a command spec with the shape of `opsCommand`. |
| `METRIC_CATALOGUE`, `metricCatalogue(driver)`, `storedName`, `selector` | The series names the default rules read per app metrics driver, and the name conversion. |
| `targetContract` | The contract suite of a target, from `@launchwrighthq/monitoring/testing`. |

## The stack

| Service | Default image | Port | Health route | On by default |
|---|---|---|---|---|
| `victoriametrics` | `victoriametrics/victoria-metrics:v1.154.0` | 8428 | `/health` | yes |
| `vmalert` | `victoriametrics/vmalert:v1.154.0` | 8880 | `/health` | yes |
| `vmalert-logs` | the same image | 8881 | `/health` | with `victorialogs` |
| `alertmanager` | `prom/alertmanager:v0.34.1` | 9093 | `/-/healthy` | yes |
| `victorialogs` | `victoriametrics/victoria-logs:v1.53.0` | 9428 | `/health` | yes |
| `glitchtip` | `glitchtip/glitchtip:6.2.6` | 8000 | `/_health/` | no |
| `glitchtip-postgres`, `glitchtip-valkey` | `postgres:17-alpine`, `valkey/valkey:8.1-alpine` | none | none | with `glitchtip` in `bundled` mode |
| `grafana` | `grafana/grafana:12.0.0` | 3000 | `/api/health` | no |
| `blackbox` | `prom/blackbox-exporter:v0.26.0` | 9115 | `/-/healthy` | yes |
| `caddy` | `caddy:2.11.6` | 80, 443 | none | with `proxy.mode: bundled` |

Each service has a pinned image, `restart: unless-stopped`, a `mem_limit`, log rotation and a
Docker health check, except `victorialogs`. Its image holds the binary only: no shell, no `wget`
and no health check flag. So its check is off (`healthcheck: { disable: true }`), `vmalert-logs`
waits for `service_started`, and the `victorialogs` scrape job fires `TargetDown` when the store
stops answering. Each port is published on `bind` (default `127.0.0.1`). The bundled Caddy is the
only service that opens 80 and 443. A config with `latest` or with no tag fails at boot.

One vmalert reads one datasource. So `vmalert` reads VictoriaMetrics, and `vmalert-logs` runs the
LogsQL rules against VictoriaLogs. Both send to Alertmanager. Without Alertmanager they run with
`-notifier.blackhole`.

## Files

`lw monitoring render` writes these files to `deploy/monitoring/` (config key `outDir`):

| Path | What it holds |
|---|---|
| `compose.yml` | The services, volumes, health checks, limits and compose secrets. |
| `victoriametrics/scrape.yml` | One scrape job per service with `/metrics`, the blackbox probes, and `victoriametrics.scrape`. |
| `vmalert/rules/*.yml` | The metric rules: `targets`, `disk`, `app`, `queue`, `certs`. |
| `vmalert/rules/logs/errors.yml` | The LogsQL rules, in groups of `type: vlogs`. |
| `alertmanager/alertmanager.yml` | Routes, grouping, inhibit rules and receivers, with the `status` receiver of the status app when the project runs one. |
| `caddy/Caddyfile` | One site per hostname, with basic auth. `caddy/monitoring.caddy` in `external` mode. |
| `blackbox/blackbox.yml` | The `https_2xx` probe module, and the `http_2xx` module for a `tls internal` site. |
| `grafana/provisioning/datasources/victoriametrics.yml` | The VictoriaMetrics datasource. |
| `.lw-files` | The list of files the last write put there. The next write removes a file that went away. |

## Secrets

A password, token or URL with a credential is a `secretRef`: `{ "secret": "<key in the secrets store>" }`.
No rendered file holds a value. Each key becomes one env variable `MON_<KEY>`, for example
`MONITORING_TELEGRAM_TOKEN` becomes `MON_MONITORING_TELEGRAM_TOKEN`.

- GlitchTip, Postgres and Caddy read the variable through compose interpolation
  `${MON_X:?...}`. Compose stops with the variable and the secrets key named when it is unset.
- Alertmanager and Grafana read a compose secret file at `/run/secrets/mon_<key>`:
  `bot_token_file`, `auth_password_file`, `url_file`, the `credentials_file` of the `status`
  receiver, `GF_SECURITY_ADMIN_PASSWORD__FILE`.
- A proxy user's secret holds the bcrypt hash of the password, not the password. Make it with
  `caddy hash-password`.
- The bundled Postgres password goes into `DATABASE_URL`, so it must use URL-safe characters only.

`lw monitoring up` reads each key from the `SECRETS` store and gives the values to the target as
`env`. The target writes them to `.env` next to `compose.yml`, at mode 0600, with each value in
single quotes. A value with a single quote or a line break fails with `monitoring.target.env`.

## Alert rules and the metrics they read

The rules read only the series in `metricCatalogue(metrics.driver)`. A test fails when a rule
reads another name. The stored name of an app series depends on the `observe` driver of the apps.

| Series (`victoriametrics`) | Series (`otlp`) | Source | Rules |
|---|---|---|---|
| `up` | the same | the scrape of VictoriaMetrics | `TargetDown` |
| `probe_success`, `probe_ssl_earliest_cert_expiry` | the same | `blackbox` | `EndpointDown`, `CertExpiresSoon` |
| `vm_data_size_bytes`, `vm_free_disk_space_bytes` | the same | VictoriaMetrics | `MetricsDiskBudget`, `DiskFillingUp`, `DiskAlmostFull` |
| `vl_data_size_bytes` | the same | VictoriaLogs | `LogsDiskBudget` |
| `http.requests` | `http_requests_total` | `observe` counter `http.requests`, tags `route`, `method`, `status_class` | `HighHttpErrorRate` |
| `queue.depth` | `queue_depth` | `observe` gauge `queue.depth`, tag `queue` | `QueueBacklog` |
| `queue.oldest.age.seconds` | `queue_oldest_age_seconds` | `observe` gauge `queue.oldest.age.seconds`, tag `queue` | `QueueStalled` |
| `queue.dead` | `queue_dead` | `observe` gauge `queue.dead`, tag `queue` | `QueueDeadLetters` |

A dotted name is not a PromQL identifier, so a rule selects it as `{__name__="queue.depth"}`.

The LogsQL rules read the fields that the `victorialogs` log driver writes: `HighErrorLogRate`
counts `level:error` lines per `service` in 5 minutes. `ServiceWentQuiet` fires for a service
with lines in the last 24 hours and none in the last 30 minutes. `Watchdog` always fires. It goes
to the `blackhole` receiver, or to the status app when the project runs one (see The status
receiver).

## The status receiver

`lw monitoring render` adds the Alertmanager receiver `status` when the config section `opsStatus`
of the project has `appUrl` and `alertmanager.token.secret`. That is the status app of the `ops`
module. The monitoring module reads the raw section, so it needs no import of `ops`.

- The receiver is a `webhook` to `<appUrl>/ops/status/alertmanager` with `send_resolved: true` and
  `max_alerts: 0`. Its bearer token is the compose secret file
  `/run/secrets/mon_<key>`, for example `mon_status_alertmanager_token` for the key
  `STATUS_ALERTMANAGER_TOKEN`. `lw monitoring up` reads the value from the secrets store by its key,
  like the other keys. The `driver` of `opsStatus.alertmanager.token` is not read.
- The routes under the root: `Watchdog` goes to `status` alone, with `group_wait` `0s`,
  `group_interval` `1m` and `repeat_interval` `5m`. Then every alert goes to `status` with
  `continue`. Then one route holds the configured routes under the default receiver, so they route
  as they do without the status app.
- A configured receiver named `status` fails with `monitoring.config.invalid`.

The status app alerts when no `Watchdog` arrives for 10 minutes (`opsStatus.alertmanager.watchdogMs`),
so the repeat of 5 minutes leaves room for one lost send. Without `appUrl` or the token, the render
has no `status` receiver, and `Watchdog` goes to `blackhole`.

`metrics.driver` names the `observe` METRICS driver of the apps. The two drivers differ in how a
counter arrives, so the rules differ. Tests send each catalogue series through the real driver
and check the names, the labels and the counter function.

| `metrics.driver` | App config | Counter | App label |
|---|---|---|---|
| `victoriametrics` (default) | `observe.metrics.drivers.victoriametrics`: `url` `https://<metrics hostname>`, `labels` `{ job: '<app>', instance: '<process>' }`, `authorization` of a `write` user | A running total per process. A rule reads it with `increase`, which handles a restart. | `job` |
| `otlp` | `observe.metrics.drivers.otlp`: `endpoint` `https://<metrics hostname>/opentelemetry`, `headers.authorization` of a `write` user | DELTA samples, stored as they are. A rule reads it with `sum_over_time`, never with `rate` or `increase`. | `service_name` |

With `otlp`, VictoriaMetrics runs with `-opentelemetry.usePrometheusNaming`, so `http.requests`
is stored as `http_requests_total`. Give each process of the `victoriametrics` driver its own
`instance` label, so two processes do not write one series. Logs go to `https://<logs hostname>`
through the `victorialogs` log driver with the same user.

GlitchTip takes errors from the `observe` error driver `sentry`. GlitchTip sends its own issue
alerts by email; the stack rules see errors through the logs and the 5xx counter.

## Proxy

`proxy.mode` is `bundled` (a Caddy service), `external` (a snippet the deploy target's Caddy
imports, with `bind:port` upstreams) or `none` (no proxy; a hostname then fails at boot).

- Each component with a `hostname` gets a site. `/health` needs no password and shows no data.
- A `write` user reaches the ingest routes: `/api/v1/write`, `/api/v1/import/*`,
  `/opentelemetry/*` and `/insert/*`. A `read` user reaches everything else. `all` reaches both.
- The admin and delete routes answer 404.
- GlitchTip and Grafana have their own login, so their sites have no basic auth.
- GlitchTip with `glitchtip.url` gets no site, so it runs with `proxy.mode: none` too. A LAN url
  carries the events as plain HTTP. A tailnet url carries them inside WireGuard.
- GlitchTip with `glitchtip.tls: 'internal'` gets a site with `tls internal` on its private
  hostname. Caddy signs the certificate with its own CA, so the browser sends a secure cookie
  after the operator installs the root certificate. Copy it from the box with
  `docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt .` in the stack folder.

## Node agent

With `nodeAgent.enabled`, `lw monitoring render` also writes a compose fragment for each app
node to `<outDir>/node-agent/`. `lw monitoring up` does not put it on the stack box: the deploy
of each node runs it.

| Service | Default image | What it does |
|---|---|---|
| `node-exporter` | `prom/node-exporter:v1.9.1` | Reads the host (`/` mounted read-only at `/host`, `pid: host`). |
| `vmagent` | `victoriametrics/vmagent:v1.154.0` | Scrapes `node-exporter:9100` and the `nodeAgent.scrape` jobs, and writes to VictoriaMetrics with the labels `node` and `nodeAgent.labels`. |
| `fluent-bit` | `fluent/fluent-bit:4.0.3` | Tails the json-file logs of every container and posts them to the JSON lines intake of VictoriaLogs, with the fields `node`, `container` and `nodeAgent.labels`. Off with `nodeAgent.fluentBit.enabled: false`. |

| File | What it holds |
|---|---|
| `node-agent/compose.yml` | The three services, project `<project>-node`. |
| `node-agent/vmagent/scrape.yml` | The scrape jobs of the node. |
| `node-agent/fluent-bit/fluent-bit.conf` | The tail input, the record filter and the HTTP output. |

The `.env` next to `node-agent/compose.yml` sets `NODE_NAME` (compose stops without it) and the
`MON_<KEY>` of `nodeAgent.password`. vmagent reads the password from a compose secret file, and
Fluent Bit from the env, so no file holds it. `lw monitoring render` lists the variables. The
`node` label is the member label that the `deploy` CPU load signal reads.

## Deploy targets

Driver kind `monitoring.targets`, contract `StackTarget.apply(bundle)`, spec version `1`. The
capability `start` means `apply` also runs `docker compose up -d`.

| Driver | Config keys | What it does |
|---|---|---|
| `local` | `dir` (absolute, required), `start` (`true`), `compose` (`["docker", "compose"]`), `commandTimeoutMs` (`900000`) | Writes the files and `.env` to `dir` and runs compose there. It refuses a `dir` inside a git work tree. |
| `compose-ssh` | `host` (required), `port` (`22`), `user` (`deploy`), `dir` (`/opt/monitoring`), `start` (`true`), `compose`, and the SSH keys of the `deploy` module: `privateKey` (required), `passphrase`, `hostKeys`, `acceptUnknownHostKeys`, `readyTimeoutMs`, `connectAttempts`, `connectRetryMs` | Runs the stack on a remote box. Needs `@launchwrighthq/deploy`. |
| `fake` | `start` (`true`) | Keeps the files and env in memory. |

`compose-ssh` talks to the box through the `deploy` module's `SshClient`. The `deploy` package is
an optional peer: when it is installed, boot gives the target an `Ssh2Client` with the SSH keys of
the driver config. Without it, a config that names `compose-ssh` fails boot. The target uploads
each file through stdin at mode 0644, writes `bundle.env` to `<dir>/.env` at mode 0600, removes
the files that the last apply listed in `.lw-files` and this one does not, and runs
`docker compose --project-name <project> up -d --remove-orphans` in `dir`. No command line holds a
file content or a secret value. Its location is `<host>:<dir>`.

## Config keys

Section `monitoring`. Every key has a default except the ones a component needs when it is on.

| Key | Default | What it does |
|---|---|---|
| `project` | `monitoring` | The compose project name. |
| `outDir` | `deploy/monitoring` | Where `render` writes, relative to the project root. |
| `bind` | `127.0.0.1` | The address each port is published on. Use a loopback or tailnet address. |
| `disk.total` | none | The disk of the box. Boot fails when the store budgets do not fit in it. |
| `<component>.enabled`, `.image`, `.memory`, `.cpus` | see the stack table | On or off, the pinned image, the compose limits. |
| `<component>.hostname` | none | The site the proxy serves. |
| `victoriametrics.retention`, `.diskBudget` | `90d`, `20GiB` | `-retentionPeriod`, and the budget of `MetricsDiskBudget`. |
| `victoriametrics.scrapeInterval`, `.scrape` | `30s`, `[]` | The scrape interval and extra jobs: `job`, `targets`, `scheme`, `metricsPath`. |
| `victorialogs.retention`, `.diskBudget` | `30d`, `30GiB` | `-retentionPeriod` and `-retention.maxDiskSpaceUsageBytes`. |
| `vmalert.evaluationInterval` | `1m` | How often the metric rules run. |
| `vmalert.rules.errorLogsPer5m` | `50` | Error log lines per service in 5 minutes that fire `HighErrorLogRate`. |
| `vmalert.rules.httpErrorRatio` | `0.05` | The share of 5xx answers in 10 minutes that fires `HighHttpErrorRate`. |
| `vmalert.rules.queueDepth` | `1000` | Ready jobs in one queue for 10 minutes that fire `QueueBacklog`. |
| `vmalert.rules.queueOldestSeconds` | `900` | Seconds that the oldest ready job waits before `QueueStalled` fires. |
| `vmalert.rules.certDays` | `14` | Days before a certificate ends that fire `CertExpiresSoon`. |
| `vmalert.rules.diskRatio` | `0.8` | The share of a disk budget that fires `MetricsDiskBudget` and `LogsDiskBudget`. |
| `alertmanager.retention` | `120h` | `--data.retention`. |
| `alertmanager.receivers` | `[]` | `name` plus `telegram` (`botToken`, `chatId`, `messageThreadId`), `email` (`to`, `from`, `smarthost`, `username`, `password`, `requireTls`) or `webhook` (`url`, `maxAlerts`). |
| `alertmanager.defaultReceiver` | the first receiver | The receiver of an alert that no route matches. |
| `alertmanager.routes` | `[]` | `matchers`, `receiver`, `continue`, `repeatInterval`. |
| `alertmanager.groupBy`, `.groupWait`, `.groupInterval`, `.repeatInterval` | `[alertname, service, job]`, `30s`, `5m`, `4h` | Grouping. |
| `glitchtip.hostname` or `glitchtip.url`, `.secretKey`, `.postgres` | none | Required when GlitchTip is on. `postgres` is `{ mode: bundled, password }` or `{ mode: external, url }`. |
| `glitchtip.url` | none | The origin of GlitchTip on a private network, in place of `hostname`. `GLITCHTIP_DOMAIN` is the url, and no proxy serves it. An `http://` url names a host in `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `127.0.0.0/8` or `fc00::/7`, or a `*.ts.net` name. An `https://` url takes any host. |
| `glitchtip.tls` | none | `internal`: the bundled Caddy serves `glitchtip.hostname` with `tls internal`, a certificate of its own CA, for a private name with no public ACME issuer. It needs `hostname` and `proxy.mode: bundled`. `lw monitoring render` prints the root certificate path, `/data/caddy/pki/authorities/local/root.crt` in the `caddy` container (`CADDY_ROOT_CERT`, `rootCertificate(cfg)`, `RenderedStack.rootCertificate`). Install that file in each browser, and in each process that sends events. Blackbox does not trust that CA, so the job `blackbox-http` probes `http://glitchtip:8000/_health/` inside the compose network in place of the site. |
| `glitchtip.redis` | `{ mode: none }` | `none` sets `VALKEY_URL` empty (Postgres does the cache and queue), `bundled` or `{ mode: external, url }`. |
| `glitchtip.emailUrl`, `.fromEmail` | none | `EMAIL_URL` and `DEFAULT_FROM_EMAIL`. |
| `glitchtip.retentionDays`, `.eventRetentionDays`, `.openRegistration` | `30`, `7`, `false` | GlitchTip retention and sign-up. |
| `grafana.adminPassword` | none | Required when Grafana is on. |
| `blackbox.urls`, `.interval` | `[]`, `5m` | HTTPS URLs to probe besides the stack's own hostnames. |
| `proxy.mode`, `.email`, `.users` | `bundled`, none, `[]` | The proxy, the ACME email, and the users: `name`, `passwordHash`, `access` (`read`, `write`, `all`). |
| `status.host`, `.timeoutMs` | `bind`, `5000` | The host `status` calls for a service without a hostname, and the timeout. |
| `metrics.driver` | `victoriametrics` | The `observe` METRICS driver of the apps: `victoriametrics` or `otlp`. The rules read its names and counters. |
| `targets.default`, `targets.drivers.<name>` | none, `{}` | The deploy target of `up` and its config. |
| `nodeAgent.enabled` | `false` | Render the node agent fragment. |
| `nodeAgent.nodeExporter`, `.vmagent`, `.fluentBit` | see the node agent table | `image` and `memory` of each service; `fluentBit.enabled` (`true`). |
| `nodeAgent.remoteWrite.url` | `https://<victoriametrics.hostname>/api/v1/write` | Required when VictoriaMetrics has no hostname. |
| `nodeAgent.logs.url` | `https://<victorialogs.hostname>/insert/jsonline` | Required for Fluent Bit when VictoriaLogs has no hostname. |
| `nodeAgent.user`, `.password` | none | A `write` user of the proxy and its password (a `secretRef`). They go together. |
| `nodeAgent.labels`, `.scrapeInterval`, `.scrape` | `{}`, `30s`, `[]` | Labels on every series and log line, the scrape interval, and extra scrape jobs on the node. |

A missing or bad key fails boot with `BootError` that names the key, for example
`monitoring.glitchtip.secretKey` or `monitoring.targets.drivers.local.dir`, and the env file.

## Commands

```bash
lw monitoring render               # write deploy/monitoring/, list the secrets by name
lw monitoring up --target local    # render, read the secrets, hand both to the target
lw monitoring status --json        # call each health route; exit 1 when one is down
```

`status` calls `https://<hostname>/health` for a service with a hostname, `<url>/_health/` for
GlitchTip with `glitchtip.url`, else `http://<status.host>:<port><route>`. It uses `safeFetch` with `allowPrivate` for these hosts only,
and it follows no redirect.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { secretsProvider } from '@launchwrighthq/secrets';
import { MONITORING, monitoringProvider } from '@launchwrighthq/monitoring';

const app = createApp({
  providers: [secretsProvider, monitoringProvider],
  config: {
    secrets: { default: 'file', drivers: { file: { path: '/etc/acme/secrets.env' } } },
    monitoring: {
      victoriametrics: { hostname: 'metrics.example.com', retention: '90d', diskBudget: '20GiB' },
      victorialogs: { hostname: 'logs.example.com', diskBudget: '30GiB' },
      alertmanager: {
        receivers: [{ name: 'ops', telegram: { botToken: { secret: 'MONITORING_TELEGRAM_TOKEN' }, chatId: -1001234567890 } }],
      },
      glitchtip: {
        enabled: true,
        hostname: 'errors.example.com',
        secretKey: { secret: 'GLITCHTIP_SECRET_KEY' },
        postgres: { mode: 'bundled', password: { secret: 'GLITCHTIP_DB_PASSWORD' } },
      },
      proxy: { email: 'ops@example.com', users: [{ name: 'ops', passwordHash: { secret: 'MONITORING_OPS_HASH' }, access: 'all' }] },
      targets: { default: 'local', drivers: { local: { dir: '/opt/monitoring' } } },
    },
  },
});
await app.boot();
await app.get(MONITORING).up();
console.log(await app.get(MONITORING).status());
```

## Tests

Run them with `pnpm lw-test monitoring`.

- `ts/tests/contract/targets.test.mts` runs `targetContract` against `fake`, `local` and
  `compose-ssh` (over the `deploy` module's `FakeSshClient`), each with and without `start`. The
  case names are in `fixtures/contract/targets.cases.json`.
- `ts/tests/unit/services/render.test.mts` parses every rendered YAML file and checks ports,
  limits, health checks, routes and that no file holds a secret value.
- `ts/tests/unit/services/rules.test.mts` checks that each rule reads a catalogued series. It
  sends each `observe` series through the real `victoriametrics` and `otlp` drivers and compares
  the names.
- `ts/tests/integration/services/tools.test.mts` runs `promtool check rules`, `promtool check
  config` and `docker compose config`, and `amtool check-config`, `vmalert -dryRun`,
  `victoria-metrics -dryRun`, `victoria-logs`, GlitchTip `manage.py check` and `caddy validate` in
  containers with no network. `module.toml [testing] binaries` lists `docker`, `promtool` and
  `sleep`; a machine without them fails these tests, and none skips.

## Links

- Reference: [monitoring](../../docs/site/reference/modules/monitoring.md).
- Guide: [Monitoring](../../docs/site/operations/monitoring.md).
