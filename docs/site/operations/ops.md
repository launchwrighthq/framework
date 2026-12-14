---
title: Ops
sources:
  - modules/ops/README.md
  - modules/ops/env.toml
  - modules/ops/ts/src/config.mts
  - modules/ops/ts/src/index.mts
  - modules/ops/ts/src/commands/ops.command.mts
  - modules/ops/ts/src/services/monitor.mts
  - modules/ops/ts/src/services/relay.mts
  - modules/ops/ts/src/services/alert-store.mts
  - modules/ops/ts/src/services/report.mts
  - modules/ops/ts/src/services/render.mts
  - modules/ops/ts/src/services/http.mts
  - modules/ops/ts/src/services/reading.mts
  - modules/ops/ts/src/drivers/status/contract.mts
  - modules/ops/ts/src/drivers/status/fake.mts
  - modules/ops/ts/src/drivers/status/dataimpulse.mts
  - modules/ops/ts/src/drivers/status/iproyal.mts
  - modules/ops/ts/src/drivers/cost/contract.mts
  - modules/ops/ts/src/drivers/cost/static.mts
  - modules/ops/ts/src/drivers/alerts/contract.mts
  - modules/ops/ts/src/drivers/alerts/fake.mts
  - modules/ops/ts/src/status/config.mts
  - modules/ops/ts/src/status/index.mts
  - modules/ops/ts/src/provider.mts
  - modules/ops/ts/src/status/services/telegram.mts
  - modules/ops/ts/src/status/services/sink.mts
  - modules/ops/ts/src/testing/index.mts
synced:
  commit: "741358380"
  hash: sha256:54ae1384a1bb0cdddf3354e5b45eda5cd3ea8c7528f2947cb944119c9edb948f
---

# Ops

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Probing Suppliers](#probing-suppliers)
  - [Choosing the Probes](#choosing-the-probes)
  - [Giving Credentials](#giving-credentials)
  - [Reading a Probe](#reading-a-probe)
  - [Watching Several Accounts](#watching-several-accounts)
  - [Writing a Project Probe](#writing-a-project-probe)
- [Reporting Cost](#reporting-cost)
  - [Cost Sources](#cost-sources)
  - [The Basis of a Number](#the-basis-of-a-number)
- [Raising Alerts](#raising-alerts)
- [Posting the Status to Telegram](#posting-the-status-to-telegram)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `ops` module watches the suppliers of a project. A status probe reads the balance and the
health of one supplier account. The cost report gives the cost of a month, and each number states
its basis. The alert relay sends an alert at most once per key per window. The status app posts
the supplier board and the alerts of the project to Telegram. This page watches the suppliers of
the `podcasts` project: Hetzner for servers, Cloudflare for DNS, Bunny for media and Mailgun for
mail.

## Adding the Module {#adding-the-module}

Add the module to the `podcasts` project:

```bash
lw add ops
```

`lw add` merges the env keys of the module into `env.toml`. Each supplier has its own key, for
example `HETZNER_API_TOKEN`, `CLOUDFLARE_API_TOKEN`, `BUNNY_API_KEY` and `MAILGUN_API_KEY`, and `STATUS_BOT_TOKEN`
belongs to the status app. Keep the keys of the four suppliers and the bot token, and remove the
rest. [Environment](../getting-started/environment.md#removing-unused-keys) shows the steps.

## Probing Suppliers {#probing-suppliers}

### Choosing the Probes {#choosing-the-probes}

`ops.status.drivers` names one probe per supplier. The name is the driver name. The driver takes
its keys from the same table:

```ts
modules: {
  // ...
  ops: {
    status: {
      drivers: {
        hetzner: { token: process.env['HETZNER_API_TOKEN'] ?? '' },
        cloudflare: { token: process.env['CLOUDFLARE_API_TOKEN'] ?? '', accountId: 'a1b2c3' },
        bunny: { apiKey: process.env['BUNNY_API_KEY'] ?? '' },
        mailgun: { apiKey: process.env['MAILGUN_API_KEY'] ?? '', region: 'eu' },
      },
    },
  },
},
```

A missing key fails `app.boot()` with a `BootError` that names it, for example
`ops.status.drivers.mailgun.apiKey`. The module has probes for `runpod`, `vast`, `hetzner`,
`digitalocean`, `contabo`, `aws`, `cloudflare`, `bunny`, `mailgun`, `webshare`, `dataimpulse`,
`iproyal`, `datadog`, `deepseek`, `elevenlabs`, `gemini`, `hetzner-s3`, `openai`, `openrouter`,
`redis-cloud`, `anthropic`, `backblaze`, `capsolver`, `2captcha`, `anticaptcha`, `smspool`,
`grizzlysms`, `neon`, `resend`, `fal`, `higgsfield`, `textverified`, `voidmob` and `fake`.
The [module reference](../reference/modules/ops.md) lists the keys of each probe.

### Giving Credentials {#giving-credentials}

`lw ops` evaluates the config with the values of the env file of `--env` under the shell
environment, as `lw deploy` does. `lw ops status` reads `.env.local`, and
`lw --env production ops status` reads `.env.local-production` (`dev.envFiles`). A key that the
shell sets wins over the file. A missing file gives no values.

So a config that lists a probe only when its key is set lists it when the env file sets the key.
A supplier key in `.env.local` then makes `lw ops status` call that supplier. Every other command,
for example `lw verify` and `lw test`, reads the shell environment only.
[Deployment](../getting-started/deployment.md#giving-credentials) shows the rule for each command.

### Reading a Probe {#reading-a-probe}

Each probe returns `{ ok, balance?, quota?, detail? }`. `ok` is false when the supplier answered
and the account needs a person: a low balance, a locked server or an unpaid subscription. A probe
that cannot read the account throws a `LaunchwrightError` with one of the codes `ops.status.auth`,
`ops.status.billing`, `ops.status.unavailable`, `ops.status.http` or `ops.status.read`. No message
holds the URL, a header or the body, so a key never reaches a log.

`lw ops status` probes every supplier of the config:

```bash
lw ops status
lw ops status --json
```

The command exits 0 when every probe is ok, 1 when one is not ok and 2 for a usage error. In
code, the monitor has two methods:

```ts
import { OPS_MONITOR } from '@launchwrighthq/ops';

const results = await app.get(OPS_MONITOR).read();
const checked = await app.get(OPS_MONITOR).check();
```

`read()` runs every probe and raises no alert. `check()` reads the same way, then raises an alert
for each result that needs a person. Each result holds `supplier`, `ok`, `balance`, `quota`,
`detail`, `error` and `alerted`.

`check()` raises the alert with the key `ops.status.<name>`. A probe that fails with
`ops.status.auth` or `ops.status.billing`, or a balance below `criticalBelow`, raises a `critical`
alert. A balance below `warnBelow`, a reading that is not ok, or any other failure raises a
`warning`. A supplier that reads ok again clears its key, so its next fault alerts at once.
[Floors and Intervals](status-app.md#floors-and-intervals) shows the two floors. The probes run
`ops.status.concurrency` at a time (default 4). Each probe has the deadline `ops.status.timeoutMs`
(default 20000). A probe that runs longer gives `ops.status.timeout`.

### Watching Several Accounts {#watching-several-accounts}

`podcasts` runs the DNS of a second brand on its own Cloudflare account. `ops.status.accounts` adds
one probe per account. Each entry names `driver` and `label`, and every other key is the driver
config:

```ts
ops: {
  status: {
    accounts: [
      { driver: 'cloudflare', label: 'network', token: process.env['CLOUDFLARE_NETWORK_TOKEN'] ?? '', accountId: 'd4e5f6' },
    ],
  },
},
```

The probe name is `cloudflare/network`, and its alert key is `ops.status.cloudflare/network`. The
label uses lower case letters, digits, `-` and `_`. An account that appears twice, or an unknown
driver, fails the boot.

### Writing a Project Probe {#writing-a-project-probe}

A supplier that the module has no probe for gets a probe of the project. The package root exports
the helpers that the built-in probes use:

| Export | Does |
|---|---|
| `requestJson`, `requestText` | Send one request and map each failure to an `ops.status.*` code. No message holds the URL, a header or the body. |
| `readBody` | Parses a body with a zod schema. A mismatch throws `ops.status.read` with the path and no value. |
| `globalFetch` | The default fetch. It does not follow a redirect, so a key never reaches another host. |
| `balanceReading` | Makes a reading from a `Money` balance and a floor in major units. |
| `money` | Makes a `Money` from a major amount and an ISO 4217 code. |

A provider of the project adds the probe with `extend()`, and the config names it under
`ops.status.drivers`:

```ts
import { balanceReading, type FetchLike, globalFetch, money, OPS_STATUS, readBody, requestJson, STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from '@launchwrighthq/ops';
import { BaseDriver, z } from '@launchwrighthq/kernel';

class AcmeStatusProbe extends BaseDriver implements StatusProbe {
  constructor(private readonly cfg: { apiKey: string }, private readonly fetchFn: FetchLike = globalFetch) {
    super('acme', STATUS_SPEC_VERSION, ['auth', 'balance']);
  }

  async probe(): Promise<StatusReading> {
    const req = { url: 'https://api.acme.example/v1/balance', headers: { authorization: `Bearer ${this.cfg.apiKey}` } };
    const { body } = await requestJson(this.fetchFn, 'status', 'acme', req);
    const read = readBody(z.object({ balance: z.number() }), body, 'status', 'acme', 'balance');
    return balanceReading(money(read.balance, 'USD'), 10);
  }
}

// In register() of a project provider that requires 'ops':
app.get(OPS_STATUS).extend('acme', (cfg) => new AcmeStatusProbe(cfg as { apiKey: string }));
```

`lw ops status` then probes `acme` with the others. A test passes a `FetchLike` that replays a
recorded answer. [Adding a Driver](../architecture/drivers-contracts.md#adding-a-driver) shows why
`extend()` runs in `register()`. In the status app, one file with `defineStatusProbe` does the same
work, and `lw make:status-probe` writes it. See
[Writing a Probe or a Source](status-app.md#writing-a-probe-or-a-source).

## Reporting Cost {#reporting-cost}

`lw ops cost` prints the cost of a month, from the sources under `ops.cost.drivers`:

```bash
lw ops cost
lw ops cost --month 2026-10 --json
```

The month defaults to this month. The running month ends today. The report starts with the line
`Cost of 2026-10, UTC days 2026-10-01 to 2026-10-31`, then one row per cost line with its supplier,
item, basis and amount, then the totals. Totals add each currency on its own, and the report never
converts. In code:

```ts
import { OPS_REPORT, renderCostText } from '@launchwrighthq/ops';

const report = await app.get(OPS_REPORT).report('2026-10');
console.log(renderCostText(report).join('\n'));
```

A source that fails with `ops.cost.auth`, `ops.cost.billing`, `ops.cost.unavailable`,
`ops.cost.http`, `ops.cost.read` or `ops.cost.price` goes to `unpriced`. The report prints it under
"not priced, so in no total". Any other error fails the report.

### Cost Sources {#cost-sources}

`podcasts` reads Hetzner from its API and adds the fixed prices of two suppliers that have no
billing API:

```ts
ops: {
  cost: {
    drivers: {
      hetzner: { token: process.env['HETZNER_API_TOKEN'] ?? '' },
      static: {
        items: [
          { supplier: 'sentry', item: 'team plan', monthly: 26 },
          { supplier: 'mailgun', item: 'foundation plan', monthly: 35 },
        ],
      },
    },
  },
},
```

| Source | Reads | Basis |
|---|---|---|
| `aws` | Cost Explorer, unblended cost by service | `billed` |
| `digitalocean` | The invoice of the month, or the running preview, item by item | `billed` |
| `hetzner` | Each server at the net price of its type and location, per started hour, capped at the monthly price | `plan` |
| `contabo` | Each instance at the price of its product id from `prices` | `plan` |
| `runpod` | The pod and serverless endpoint billing of REST v2, one line per id | `billed` |
| `vast` | The charges, one line per label and kind | `billed` |
| `static` | The fixed monthly prices of `items`. An item may name `from`, `to` and `currency`. | `plan` |
| `gpu` | The rented hosts of the `gpu` module, one line per provider, shape and currency | `metered` |
| `fake` | Lines from config | any |

The `aws` probe and the `aws` cost source check their config at boot and load the AWS SDK on their
first read. Import the driver classes from `@launchwrighthq/ops/aws` when you build one by hand.

The `gpu` source reads `gpu_hosts` through the `db` module, so a project that uses it needs both.

### The Basis of a Number {#the-basis-of-a-number}

Every cost line carries a `basis`. A line without one does not type-check, and `report()` throws
`ops.cost.basis` at run time. The basis tells a reader how far to trust the number:

| Basis | Meaning |
|---|---|
| `billed` | The supplier's own charge for the month. |
| `metered` | Measured usage at the published rate of the supplier. |
| `spread` | A charge for a longer period, divided evenly over its days. |
| `plan` | A fixed monthly price over the days the item stood in the month. |

The text report prints the meaning of each basis under the table. The Hetzner lines of `podcasts`
are `plan`: a server that Hetzner deleted in the month is absent, because the API lists no deleted
server.

## Raising Alerts {#raising-alerts}

The alert relay delivers an alert to a sink. It delivers one key at most once per window, so a
supplier that stays low sends one alert, not one per run:

```ts
import { OPS_ALERTS } from '@launchwrighthq/ops';

await app.get(OPS_ALERTS).raise({ key: 'queue.backlog', severity: 'warning', message: '1200 jobs waiting' });
```

The severity is `info`, `warning` or `critical`. A raise inside the window is held back and counted,
unless its severity is higher than the last delivery of that key. The next delivery carries the
count in `suppressed`. `clear(key)` forgets a key. A failed delivery throws `ops.alerts.deliver`
and restores the old state, so the next raise tries again.

The config key `ops.alerts.default` picks the sink, and `ops.alerts.windowMs` sets the window
(default 3600000, one hour):

```ts
ops: {
  alerts: { default: 'log', windowMs: 1_800_000 },
},
```

| Sink | Delivers |
|---|---|
| `log` | One `ops alert` line through the kernel logger. `info` logs as `info`, `warning` as `warn` and `critical` as `error`. |
| `status` | Puts the queue job `ops.status.event` on the queue for the status app. `opsStatusSinkProvider` adds it. See [Alerts from Other Apps](status-app.md#alerts-from-other-apps). |
| `fake` | Keeps each alert in memory, for tests. |

`clear(key)` tells a sink that the condition is over when the key had a delivered alert. The
`status` sink then sends a `resolved` event. A project adds a sink of its own with
`app.get(OPS_ALERT_SINKS).extend(name, factory)`.

With the `db` module, the relay keeps its state in the table `ops_alert_log`, one row per alert
key. Each raise locks the row of its key in one transaction, so a restart or a second replica does
not deliver the alert again. Without `db`, the relay uses `MemoryAlertStore`, which a restart
forgets. Each replica then keeps its own state, so one alert goes out once per replica. A deployed
environment without `db` fails the boot with `kernel.driver.local`. Add the `db` module. When the app runs as
one replica, add `ops.alert-store.memory` to `kernel.allowLocalDrivers` instead.

## Posting the Status to Telegram {#posting-the-status-to-telegram}

The status app of `@launchwrighthq/ops/status` runs the probes on a schedule and posts one board
message to a Telegram chat. It runs in an app of its own with its own bot, and it also posts
uptime, Alertmanager, mail and app alerts. Add it with `lw add app status --template status`.
[Status App](status-app.md) shows the setup, the commands and the routing.

A project that loads `opsStatusProvider` in its `api` app keeps working. It needs the `db`,
`queue` and `secrets` modules and `@launchwrighthq/telegram`, and it takes the config section
`opsStatus`:

```ts
import { opsStatusProvider } from '@launchwrighthq/ops/status';

const app = createApp({
  providers: [dbProvider, queueProvider, secretsProvider, opsProvider, opsStatusProvider],
  config: {
    // db, queue, secrets and ops as usual
    opsStatus: {
      chatId: '-1001234567890',
      botToken: { secret: 'STATUS_BOT_TOKEN' },
      thresholds: { bunny: 50 },
    },
  },
});
```

`botToken.secret` is a key in the secret store. The token never sits in the config, and the app
reads it at each send. Every error message and log field replaces the token with `[redacted]`.
`lw doctor` names an app other than the status app that loads `opsStatusProvider`.

The queue job `ops.status_app` runs on `opsStatus.cron` (default `*/5 * * * *`, every 5 minutes in
UTC). Each run probes the accounts whose `intervalMs` passed and edits the board: the title, one
line per supplier (`OK`, `INFO`, `LOW`, `WARN`, `FAIL` or `WAIT`) with the age of its reading, and
the time. The first run sends the board and stores its id in the table `ops_status_message`. When
Telegram reports that the message is gone, the run posts a new one.

A change of level of a probe goes through the event router as one event with the key
`probe.<supplier>.balance` or `probe.<supplier>.read`. `opsStatus.thresholds` gives the
`warnBelow` of a supplier that sets none. The router holds back a repeat of the same key and
severity inside `opsStatus.alertWindowMs`.

| Key | Default | Meaning |
|---|---|---|
| `chatId` | required | The home chat: a numeric id or `@channelname`. |
| `botToken.secret` | required | The key of the bot token in the secret store. |
| `botToken.driver` | the default driver | The secrets driver that holds the token. |
| `cron` | `*/5 * * * *` | When the job runs. |
| `title` | `Supplier status` | The first line of the message. |
| `suppliers` | every probe | The probe names in the message. |
| `thresholds` | `{}` | A balance floor per supplier, in major units, used as `warnBelow`. |
| `alertWindowMs` | `3600000` | No repeat of an event of the same key and severity in this window. |
| `maxRetryWaitMs` | `30000` | The longest wait for a 429 answer inside one send. |

[Module ops](../reference/modules/ops.md) lists the other keys of the status app. Boot fails with
a `BootError` for a missing `chatId` or `botToken`, a supplier in `suppliers` or `thresholds`
without a probe, an unknown secrets driver or a bad cron. `lw db schema` reads the tables
`ops_status_message`, `ops_status_event`, `ops_status_chat`, `ops_status_mute`,
`ops_status_target` and `ops_alert_log`.

## Testing {#testing}

The `fake` probe and the `fake` alert sink need no supplier and no network. This test of the
`podcasts` monitor makes the probe read low and checks the alert:

```ts
import { createApp, type App } from '@launchwrighthq/kernel';
import { type FakeAlertSink, type FakeStatusProbe, OPS_ALERT_SINKS, OPS_MONITOR, OPS_STATUS, opsProvider } from '@launchwrighthq/ops';
import { afterEach, describe, expect, it } from 'vitest';

describe('supplier monitor', () => {
  let app: App | undefined;

  afterEach(async () => {
    await app?.shutdown();
  });

  it('raises one warning for a low balance', async () => {
    app = createApp({
      providers: [opsProvider],
      config: { ops: { status: { drivers: { fake: {} } }, alerts: { default: 'fake' } } },
    });
    await app.boot();
    (app.get(OPS_STATUS).driver('fake') as FakeStatusProbe).scenario = 'low';

    const [result] = await app.get(OPS_MONITOR).check();

    const sink = app.get(OPS_ALERT_SINKS).driver('fake') as FakeAlertSink;
    expect(result).toMatchObject({ supplier: 'fake', ok: false, alerted: true });
    expect(sink.delivered.map((a) => [a.key, a.severity])).toEqual([['ops.status.fake', 'warning']]);
  });
});
```

`@launchwrighthq/ops/testing` gives the contract suites `statusContract`, `costContract`,
`alertsContract` and `inboxContract`. Every driver passes its suite against the recorded answers of
`fixtures/replay/`, so no test calls a supplier. The status app tests run against a fake Bot API on
PGlite.

`DbStatusStore.save` takes an optional `{ tx }` and then writes in the transaction of the caller.
See [Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module ops](../reference/modules/ops.md): the config keys, the env keys and the commands `lw ops status` and `lw ops cost`.
- [Driver kind status](../reference/drivers/ops-status.md), [cost](../reference/drivers/ops-cost.md) and [alerts](../reference/drivers/ops-alerts.md): the contracts of the three driver kinds.
- [Status App](status-app.md): the separate app that posts the board, uptime, mail and Alertmanager alerts to Telegram.
- [Monitoring](monitoring.md): the observability stack that sends its alerts to Telegram.
- [Deployment](../getting-started/deployment.md): the servers that the Hetzner probe and cost source read.
