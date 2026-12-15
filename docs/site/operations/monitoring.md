---
title: Monitoring
sources:
  - modules/monitoring/README.md
  - modules/monitoring/env.toml
  - modules/monitoring/ts/src/config.mts
  - modules/monitoring/ts/src/index.mts
  - modules/monitoring/ts/src/tokens.mts
  - modules/monitoring/ts/src/commands/monitoring.command.mts
  - modules/monitoring/ts/src/services/monitoring.mts
  - modules/monitoring/ts/src/services/render.mts
  - modules/monitoring/ts/src/services/metrics.mts
  - modules/monitoring/ts/src/services/rules.mts
  - modules/monitoring/ts/src/services/alertmanager.mts
  - modules/monitoring/ts/src/services/status-receiver.mts
  - modules/monitoring/ts/src/services/status.mts
  - modules/monitoring/ts/src/services/private-url.mts
  - modules/monitoring/ts/src/drivers/target/contract.mts
  - modules/monitoring/ts/src/drivers/target/local.mts
  - modules/monitoring/ts/src/drivers/target/compose-ssh.mts
  - modules/monitoring/ts/src/drivers/target/fake.mts
  - modules/monitoring/ts/src/drivers/app-metrics/contract.mts
  - modules/monitoring/ts/src/services/app-metrics.mts
  - modules/monitoring/ts/src/testing/index.mts
synced:
  commit: 2c7b3ab00
  hash: sha256:35dd1fd3b6459dd0a0ce71d6c562e86c1b7e0fbdce57ed8bd0a819a5cdb465b4
---

# Monitoring

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Describing the Stack](#describing-the-stack)
  - [The Services](#the-services)
  - [Secrets](#secrets)
- [Rendering the Files](#rendering-the-files)
- [Deploying the Stack](#deploying-the-stack)
  - [Deploy Targets](#deploy-targets)
  - [Checking the Health](#checking-the-health)
- [Sending Metrics and Logs to the Stack](#sending-metrics-and-logs)
- [Alert Rules](#alert-rules)
- [Routing Alerts](#routing-alerts)
  - [The Status App Receiver](#the-status-app-receiver)
- [Protecting the Stack with the Proxy](#protecting-the-stack)
- [Watching the App Nodes](#watching-the-app-nodes)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `monitoring` module deploys the observability stack of a project: VictoriaMetrics for metrics,
vmalert for alert rules, Alertmanager for routing, VictoriaLogs for logs and, if you want it,
GlitchTip for errors. You describe the stack in one config section. The module renders a Compose
file and the config of each tool, and a deploy target puts the files on a box and starts them. The
stack receives what the `observe` drivers of your apps send. This page sets up the stack of the
`podcasts` project on one box, with alerts to a Telegram chat.

## Adding the Module {#adding-the-module}

Add the module to the `podcasts` project:

```bash
lw add monitoring
```

`lw add` merges the env keys of the module into `env.toml`: `MONITORING_TELEGRAM_TOKEN`,
`GLITCHTIP_SECRET_KEY`, `GLITCHTIP_DB_PASSWORD`, `GRAFANA_ADMIN_PASSWORD` and
`MONITORING_OPS_HASH`. `podcasts` runs no GlitchTip and no Grafana, so keep
`MONITORING_TELEGRAM_TOKEN` and `MONITORING_OPS_HASH`, and remove the other three.
[Environment](../getting-started/environment.md#removing-unused-keys) shows the steps.

## Describing the Stack {#describing-the-stack}

The config section `monitoring` holds the stack. Every key has a default, except the keys that a
component needs when it is on. `podcasts` serves metrics and logs on two hostnames, sends alerts
to one Telegram chat and protects the sites with one user:

```ts
modules: {
  // ...
  monitoring: {
    victoriametrics: { hostname: 'metrics.podcasts.example.com', retention: '90d', diskBudget: '20GiB' },
    victorialogs: { hostname: 'logs.podcasts.example.com', diskBudget: '30GiB' },
    alertmanager: {
      receivers: [{ name: 'ops', telegram: { botToken: { secret: 'MONITORING_TELEGRAM_TOKEN' }, chatId: -1001234567890 } }],
    },
    proxy: {
      email: 'ops@podcasts.example.com',
      users: [{ name: 'ops', passwordHash: { secret: 'MONITORING_OPS_HASH' }, access: 'all' }],
    },
    targets: {
      default: 'compose-ssh',
      drivers: { 'compose-ssh': { host: 'ops.podcasts.example.com', privateKey: process.env['DEPLOY_SSH_KEY'] ?? '' } },
    },
  },
},
```

A missing or bad key fails the boot with a `BootError` that names the key, for example
`monitoring.glitchtip.secretKey`. A disk budget that does not fit the `disk.total` of the box fails
the boot too. An image with the tag `latest`, or with no tag, fails the boot: every image is pinned.

### The Services {#the-services}

Each service has a pinned image, `restart: unless-stopped`, a memory limit, log rotation and a
Docker health check, except `victorialogs`. The VictoriaLogs image has no shell, no `wget` and no
health check flag, so Docker runs no check there. `vmalert-logs` starts when VictoriaLogs has
started, and the `TargetDown` rule reports a VictoriaLogs that stops answering. The ports are published on `bind` (default `127.0.0.1`). Use a loopback or tailnet
address.

| Service | Port | Health route | On by default |
|---|---|---|---|
| `victoriametrics` | 8428 | `/health` | yes |
| `vmalert` | 8880 | `/health` | yes |
| `vmalert-logs` | 8881 | `/health` | with `victorialogs` |
| `alertmanager` | 9093 | `/-/healthy` | yes |
| `victorialogs` | 9428 | `/health` | yes |
| `glitchtip` | 8000 | `/_health/` | no |
| `glitchtip-postgres`, `glitchtip-valkey` | none | none | with `glitchtip` in `bundled` mode |
| `grafana` | 3000 | `/api/health` | no |
| `blackbox` | 9115 | `/-/healthy` | yes |
| `caddy` | 80, 443 | none | with `proxy.mode: bundled` |

One vmalert reads one datasource. So `vmalert` reads VictoriaMetrics, and `vmalert-logs` runs the
LogsQL rules against VictoriaLogs. Both send to Alertmanager. Without Alertmanager, they run with
`-notifier.blackhole`. `<component>.enabled`, `.image`, `.memory` and `.cpus` change a service. The
[module reference](../reference/modules/monitoring.md) lists every key.

GlitchTip builds its links and DSNs from one address. An enabled GlitchTip needs exactly one of two
keys:

| Key | GlitchTip address | Proxy |
|---|---|---|
| `glitchtip.hostname` | `https://<hostname>` | needs `proxy.mode` `bundled` or `external` |
| `glitchtip.url` | the origin, for example `http://100.101.102.103:8000` | none: `proxy.mode: 'none'` is allowed |

An `http://` url must name a private host: an IPv4 address in `10.0.0.0/8`, `172.16.0.0/12`,
`192.168.0.0/16`, `100.64.0.0/10` or `127.0.0.0/8`, an IPv6 address in `fc00::/7`, or a name that ends
in `.ts.net`. Any other host fails with `monitoring.config` at `glitchtip.url`. An `https://` url takes
any host, and the TLS is then your own. GlitchTip keeps port 8000 on `bind`, so `bind` must be the
address of the url. `lw monitoring status` calls `<url>/_health/`.

```ts
glitchtip: {
  enabled: true,
  url: 'http://100.101.102.103:8000',
  secretKey: { secret: 'GLITCHTIP_SECRET_KEY' },
  postgres: { mode: 'bundled', password: { secret: 'GLITCHTIP_DB_PASSWORD' } },
},
bind: '100.101.102.103',
proxy: { mode: 'none' },
```

A tailnet address carries the error events inside WireGuard. A LAN address carries them as plain
HTTP, so any host on that LAN can read them. Prefer the tailnet address.

A private `hostname` has no public ACME issuer. `glitchtip.tls: 'internal'` makes the bundled Caddy
serve `glitchtip.hostname` with `tls internal`, a certificate of its own CA. It needs `hostname`
and `proxy.mode: 'bundled'`. `lw monitoring render` prints the path of the root certificate,
`/data/caddy/pki/authorities/local/root.crt` in the `caddy` container. Copy it from the box with
`docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt .` in the stack folder. Install
that file in each browser, and in each process that sends events. The browser then sends the
secure cookie of GlitchTip. Blackbox does not trust that CA, so the scrape job `blackbox-http`
probes `http://glitchtip:8000/_health/` inside the compose network in place of the site.

### Secrets {#secrets}

A password, a token or a URL with a credential is a `secretRef`:
`{ secret: '<key in the secret store>' }`. No rendered file holds a value. Each key becomes one env
variable `MON_<KEY>`: `MONITORING_TELEGRAM_TOKEN` becomes `MON_MONITORING_TELEGRAM_TOKEN`.

Compose reads GlitchTip, Postgres and Caddy secrets from that variable and stops with a message
when it is unset. Alertmanager and Grafana read a compose secret file at `/run/secrets/mon_<key>`.
The secret of a proxy user holds the bcrypt hash of the password, never the password. Make it with
`caddy hash-password`. The password of the bundled Postgres goes into `DATABASE_URL`, so it uses
URL-safe characters only.

## Rendering the Files {#rendering-the-files}

`lw monitoring render` writes the files to the folder of the config key `outDir` (default
`deploy/monitoring`) and lists the secrets by name:

```bash
lw monitoring render
```

For the stack of `podcasts`, the command prints this in a project at
`/home/dev/podcasts`:

```text
wrote 11 files to /home/dev/podcasts/deploy/monitoring
  alertmanager/alertmanager.yml
  blackbox/blackbox.yml
  caddy/Caddyfile
  compose.yml
  victoriametrics/scrape.yml
  vmalert/rules/app.yml
  vmalert/rules/certs.yml
  vmalert/rules/disk.yml
  vmalert/rules/logs/errors.yml
  vmalert/rules/queue.yml
  vmalert/rules/targets.yml
the .env file on the box must set (lw monitoring up writes it from the secrets store):
  MON_MONITORING_OPS_HASH        <- MONITORING_OPS_HASH        proxy user ops: bcrypt password hash
  MON_MONITORING_TELEGRAM_TOKEN  <- MONITORING_TELEGRAM_TOKEN  alertmanager receiver ops: telegram bot token
```

The files that the stack adds are `compose.yml`, the scrape config of VictoriaMetrics, the rules
of vmalert, the config of Alertmanager, the `Caddyfile` of the proxy and the probe module of
blackbox. A Grafana datasource file appears when Grafana is on. `.lw-files` lists the files of the
last write, so the next write removes a file that went away. `--json` prints the folder, the files
and the secrets as JSON.

`renderStack(config)` is the same render as a pure function. It returns
`{ project, files, secrets, services, nodeAgent }`, reads no secret value and throws
`monitoring.config.invalid` for a bad config.

## Deploying the Stack {#deploying-the-stack}

`lw monitoring up` renders the stack, reads each secret from the store of the `secrets` module and
hands both to the deploy target. The target writes the files, writes the secrets to `.env` next to
`compose.yml` at mode 0600 and runs Compose:

```bash
lw monitoring up --target compose-ssh
```

The command prints the target, its location, the names of the secrets that it gave and the next
step. A missing secret fails before the target gets anything. A secret value with a single quote or
a line break fails with `monitoring.target.env`, and the message names the variable, never the
value.

### Deploy Targets {#deploy-targets}

A target is a driver of the kind `monitoring.targets`. `up` takes `--target`, else
`monitoring.targets.default`:

| Driver | What it does |
|---|---|
| `local` | Writes the files and `.env` to `dir` (absolute, required) and runs Compose there. It refuses a `dir` inside a git work tree. A command that runs longer than `commandTimeoutMs` (default 900000, 15 minutes) gets SIGTERM and fails with `monitoring.target.timeout`. |
| `compose-ssh` | Runs the stack on a remote box over SSH, in `dir` (default `/opt/monitoring`). It needs the `deploy` module. |
| `fake` | Keeps the files and the env in memory, for tests. |

The `compose-ssh` target takes the SSH keys of the `deploy` module: `host` (required), `privateKey`
(required), `port`, `user`, `passphrase`, `hostKeys`, `acceptUnknownHostKeys` and
`readyTimeoutMs`. The `sshCredentials` schema of `deploy` is the one check of the SSH keys: the
provider parses the driver config with it when it builds the target at boot. The module
`deploy` is an optional peer. Without it, a config that names `compose-ssh` fails the boot. The
target uploads each file, removes the files that the last apply listed in `.lw-files` and runs
`docker compose --project-name <project> up -d --remove-orphans`. No command line holds a file
content or a secret value. [Deployment](../getting-started/deployment.md#targets) describes the SSH
keys and host key checks that deploy targets share.

### Checking the Health {#checking-the-health}

`lw monitoring status` calls the health route of each service that has one:

```bash
lw monitoring status
lw monitoring status --json
```

It calls `https://<hostname>/health` for a service with a hostname, and `<url>/_health/` for
GlitchTip with `glitchtip.url`. Else it calls `http://<status.host>:<port><route>`. It prints one row per service with its state, time, detail
and URL, and exits 1 when a service is down. `status.timeoutMs` (default 5000) sets the timeout.

## Sending Metrics and Logs to the Stack {#sending-metrics-and-logs}

The stack receives what the `observe` drivers of your apps send. `metrics.driver` names the
`observe` metrics driver of the apps. The two drivers send a counter in a different way, so the rules
differ:

| `metrics.driver` | App config | Counter |
|---|---|---|
| `victoriametrics` (default) | `observe.metrics.drivers.victoriametrics`: `url`, `labels` and `authorization` of a `write` user | A running total per process. A rule reads it with `increase`. |
| `otlp` | `observe.metrics.drivers.otlp`: `endpoint` and `headers.authorization` of a `write` user | DELTA samples. A rule reads them with `sum_over_time`. |

Each value of `metrics.driver` is a driver of the kind `monitoring.app-metrics`. A driver gives
the series name that VictoriaMetrics stores for an `observe` metric (`storedName`), the label that
names the app (`serviceLabel`), and the function that reads a counter (`counterFunction`). Your
apps can send through another pipeline, such as a Prometheus agent. Write a driver that implements
`AppMetricsDriver`, add it to `MONITORING_METRICS` with `extend()` in a provider after
`monitoringProvider`, and name it in `metrics.driver`. The default rules then read its names.
`appMetricsContract()` of `@launchwrighthq/monitoring/testing` is the contract suite of the kind:

```ts
provider({ name: 'agent-metrics', register: (app) => void app.get(MONITORING_METRICS).extend('agent', () => new AgentMetrics()) });
```

A render without a container, such as `renderStack(config)`, knows the built-in drivers only. Pass
`{ appMetrics: driver }` as its second argument for another one.

Give each process of the `victoriametrics` driver its own `instance` label, so that two processes do
not write one series. Logs go to the logs hostname through the `victorialogs` log driver with the
same user. GlitchTip takes errors from the `observe` error driver `sentry`.

## Alert Rules {#alert-rules}

vmalert ships with default rules. They read only the series in `metricCatalogue(metrics.driver)`,
and a test fails when a rule reads another name:

| Rule file | Rules |
|---|---|
| `targets.yml` | `TargetDown` |
| `certs.yml` | `EndpointDown`, `CertExpiresSoon` |
| `disk.yml` | `MetricsDiskBudget`, `DiskFillingUp`, `DiskAlmostFull`, `LogsDiskBudget` |
| `app.yml` | `HighHttpErrorRate` |
| `queue.yml` | `QueueBacklog`, `QueueStalled`, `QueueDeadLetters` |
| `logs/errors.yml` | `HighErrorLogRate`, `ServiceWentQuiet`, `Watchdog` |

The app rules read the counters and gauges that the apps send through `observe`: `http.requests`
and the `queue.depth`, `queue.oldest.age.seconds` and `queue.dead` gauges that the `queue` module
reports. `Watchdog` always fires. It goes to the `blackhole` receiver, or to the status app when
the project runs one. The status app alerts when `Watchdog` stops, so a broken alert path shows.

The thresholds are config keys of `vmalert.rules`:

```ts
monitoring: {
  vmalert: { evaluationInterval: '1m', rules: { queueDepth: 500, httpErrorRatio: 0.02, certDays: 21 } },
},
```

| Key | Default | Fires |
|---|---|---|
| `errorLogsPer5m` | `50` | `HighErrorLogRate`, at this many error lines per service in 5 minutes. |
| `httpErrorRatio` | `0.05` | `HighHttpErrorRate`, at this share of 5xx answers in 10 minutes. |
| `queueDepth` | `1000` | `QueueBacklog`, at this many ready jobs in one queue for 10 minutes. |
| `queueOldestSeconds` | `900` | `QueueStalled`, after the oldest ready job waits this long. |
| `certDays` | `14` | `CertExpiresSoon`, this many days before a certificate ends. |
| `diskRatio` | `0.8` | `MetricsDiskBudget` and `LogsDiskBudget`, at this share of the disk budget. |

`blackbox.urls` adds HTTPS URLs to probe besides the hostnames of the stack. `podcasts` probes its
public site:

```ts
monitoring: {
  blackbox: { urls: ['https://podcasts.example.com/status'], interval: '5m' },
},
```

## Routing Alerts {#routing-alerts}

`alertmanager.receivers` lists where alerts go. A receiver has a `name` and one of `telegram`
(`botToken`, `chatId`, `messageThreadId`), `email` (`to`, `from`, `smarthost`, `username`,
`password`, `requireTls`) or `webhook` (`url`, `maxAlerts`). `alertmanager.defaultReceiver` takes
an alert that no route matches, and it defaults to the first receiver. `alertmanager.routes` sends
an alert to another receiver by its matchers:

```ts
alertmanager: {
  receivers: [
    { name: 'ops', telegram: { botToken: { secret: 'MONITORING_TELEGRAM_TOKEN' }, chatId: -1001234567890 } },
    { name: 'oncall', email: { to: ['oncall@podcasts.example.com'], from: 'alerts@podcasts.example.com', smarthost: 'smtp.example.com:587' } },
  ],
  routes: [{ matchers: ['severity="critical"'], receiver: 'oncall', continue: true }],
},
```

Alertmanager groups alerts by `alertname`, `service` and `job` (`groupBy`), waits 30 seconds
(`groupWait`), sends a group update every 5 minutes (`groupInterval`) and repeats an open alert
every 4 hours (`repeatInterval`). `routes[].repeatInterval` overrides the repeat for one route.

> [!NOTE]
> GlitchTip sends its own issue alerts by email. The rules of the stack see errors through the logs
> and the 5xx counter.

### The Status App Receiver {#the-status-app-receiver}

When the project runs the [status app](status-app.md) with `opsStatus.appUrl` and
`opsStatus.alertmanager.token`, `lw monitoring render` adds the receiver `status`:

```ts
opsStatus: {
  ...statusAppConfig(process.env),
  alertmanager: { token: { secret: 'STATUS_ALERTMANAGER_TOKEN' } },
},
```

The receiver is a `webhook` to `<appUrl>/ops/status/alertmanager` with `send_resolved: true`. Its
bearer token is the compose secret file `/run/secrets/mon_status_alertmanager_token`, and
`lw monitoring up` reads the value of `STATUS_ALERTMANAGER_TOKEN` from the secret store. The render
puts three routes under the root:

1. `Watchdog` goes to `status` alone, again every 5 minutes.
2. Every alert goes to `status`, and the route continues.
3. One route holds `alertmanager.routes` under the default receiver, so the receivers of `podcasts`
   get the same alerts as before.

A receiver of `alertmanager.receivers` named `status` fails with `monitoring.config.invalid`.
Without `appUrl` or the token, the render adds no `status` receiver.

## Protecting the Stack with the Proxy {#protecting-the-stack}

`proxy.mode` is `bundled` (a Caddy service), `external` (a snippet that the Caddy of the deploy
target imports) or `none` (no proxy, and a hostname then fails the boot). Each component with a
`hostname` gets a site:

- `/health` needs no password and shows no data.
- A user with `access: 'write'` reaches the ingest routes: `/api/v1/write`, `/api/v1/import/*`,
  `/opentelemetry/*` and `/insert/*`.
- A user with `access: 'read'` reaches everything else. `all` reaches both.
- The admin and delete routes answer 404.
- GlitchTip and Grafana have their own login, so their sites have no basic auth.
- A GlitchTip with `glitchtip.url` gets no site, and the rule that a proxy needs a user does not
  count it.

The bundled Caddy is the only service that opens ports 80 and 443. `proxy.email` is the ACME email
for the certificates.

## Watching the App Nodes {#watching-the-app-nodes}

The stack watches itself. To watch the servers that run your apps, turn on the node agent:

```ts
monitoring: {
  nodeAgent: { enabled: true, user: 'agent', password: { secret: 'MONITORING_AGENT_PASSWORD' } },
},
```

Add `MONITORING_AGENT_PASSWORD` to the secret store by hand: it is not in the `env.toml` of the module.
`lw monitoring render` then writes a Compose fragment to `<outDir>/node-agent/`. `lw monitoring up`
does not put it on the stack box. The deploy of each app node runs it. It has three services:

| Service | What it does |
|---|---|
| `node-exporter` | Reads the host: CPU, memory, disk and network. |
| `vmagent` | Scrapes `node-exporter` and the jobs of `nodeAgent.scrape`, and writes to VictoriaMetrics with the labels `node` and `nodeAgent.labels`. |
| `fluent-bit` | Tails the container logs and posts them to VictoriaLogs with the fields `node`, `container` and `nodeAgent.labels`. Set `nodeAgent.fluentBit.enabled: false` to turn it off. |

The `.env` next to `node-agent/compose.yml` sets `NODE_NAME`, and Compose stops without it, plus the
password of `nodeAgent.user`. `nodeAgent.user` must be a `write` user in `proxy.users`, and `nodeAgent.user` and
`nodeAgent.password` go together. The agent sends to `victoriametrics.hostname` and
`victorialogs.hostname`, so set both (or set `nodeAgent.remoteWrite.url` and `nodeAgent.logs.url`). The `node` label is the member label that the CPU load signal of
the `deploy` module reads.

## Testing {#testing}

`renderStack` is pure, so a test needs no box and no container. This test renders the stack of
`podcasts` and checks the files and the secrets:

```ts
import { renderStack } from '@launchwrighthq/monitoring';
import { describe, expect, it } from 'vitest';

describe('podcasts monitoring stack', () => {
  const stack = renderStack({
    victoriametrics: { hostname: 'metrics.podcasts.example.com' },
    alertmanager: {
      receivers: [{ name: 'ops', telegram: { botToken: { secret: 'MONITORING_TELEGRAM_TOKEN' }, chatId: -1001234567890 } }],
    },
    proxy: { email: 'ops@podcasts.example.com', users: [{ name: 'ops', passwordHash: { secret: 'MONITORING_OPS_HASH' }, access: 'all' }] },
  });

  it('renders the compose file and the metric rules', () => {
    expect(Object.keys(stack.files)).toEqual(expect.arrayContaining(['compose.yml', 'victoriametrics/scrape.yml', 'vmalert/rules/queue.yml']));
  });

  it('names each secret and holds no value', () => {
    expect(stack.secrets.map((s) => s.env).sort()).toEqual(['MON_MONITORING_OPS_HASH', 'MON_MONITORING_TELEGRAM_TOKEN']);
  });
});
```

`@launchwrighthq/monitoring/testing` gives `targetContract`, the contract suite of a deploy target.
Every target passes it, each with and without `start`: `fake`, `local` and `compose-ssh` over the
`FakeSshClient` of the `deploy` module. A separate integration test runs `promtool`, `amtool`,
`vmalert -dryRun` and `caddy validate` on the rendered files in containers with no network.

## Reference {#reference}

- [Module monitoring](../reference/modules/monitoring.md): every config key, the env keys and the commands.
- [Driver kind target](../reference/drivers/monitoring-target.md): the contract of a stack target.
- [Deployment](../getting-started/deployment.md): the `deploy` module and the SSH keys that `compose-ssh` shares.
- [Ops](ops.md): the supplier probes, the cost report and the alert relay.
- [Status App](status-app.md): the app that takes the alerts of the stack through the `status` receiver.
