# ops

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `ops` module watches the suppliers of a project. A status probe reads the balance and the
health of each supplier account. The cost report gives the cost of a month, and each number
states its basis. The alert relay sends an alert at most once per key per window. The status app
posts the status to a Telegram chat and edits that message on each run.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/ops` | `import { OPS_MONITOR, OPS_REPORT, OPS_ALERTS } from '@launchwrighthq/ops'` |
| TS status app | `@launchwrighthq/ops/status` | `import { opsStatusProvider, OPS_STATUS_APP } from '@launchwrighthq/ops/status'` |
| TS, the AWS driver classes | `@launchwrighthq/ops/aws` | `import { AwsStatusProbe, AwsCostSource } from '@launchwrighthq/ops/aws'` |

A Python app reports to `ops` through an event or a job result. The `runpod` and `vast` probes
read the GPU supplier accounts.

## Status probes

`StatusProbe.probe()` returns `{ ok, balance?, quota?, detail? }`. `balance` is `Money`:
integer minor units and an ISO 4217 code. `quota` is `{ used, limit, unit }`. `ok` is false when
the supplier answered and the account needs a person. A probe that cannot read the account
throws `LaunchwrightError`: `ops.status.auth`, `ops.status.billing`, `ops.status.unavailable`,
`ops.status.http` or `ops.status.read`. No message holds the URL, a header or the body, so a key
cannot leak into a log.

| Driver | Reads | Capabilities | Not ok when |
|---|---|---|---|
| `runpod` | GraphQL `myself { clientBalance currentSpendPerHr }` | auth, balance | below `minBalance` (25) or under `minRunwayHours` (48) at the current burn rate |
| `vast` | `GET /api/v0/users/current/`, `credit` | auth, balance | below `minBalance` (25) |
| `hetzner` | `GET /v1/servers`, every page | auth | a server is `locked` |
| `digitalocean` | `GET /v2/account`, `GET /v2/customers/my/balance` | auth, balance | the account is not `active`, or the credit is below `minBalance` (25) |
| `contabo` | token login, `GET /v1/compute/instances` | auth | an instance is `pending_payment`, `error`, `verification_required` or `product_not_available` |
| `aws` | Cost Explorer `GetCostAndUsage`, month to date | auth, quota with `monthlyBudget` | the spend reaches `monthlyBudget` |
| `cloudflare` | `GET /user/tokens/verify`, `GET /accounts/<id>/subscriptions` | auth | the token is not `active`, or a subscription is `AwaitingPayment`, `Cancelled`, `Failed` or `Expired` |
| `bunny` | `GET /billing`, `Balance` | auth, balance | below `minBalance` (20) |
| `mailgun` | `GET /v3/domains` (`region` `us` or `eu`) | auth | a domain is `disabled` |
| `webshare` | `GET /api/v2/profile/`, `GET /api/v2/subscription/` | auth, quota | bandwidth use reaches `maxUsedPercent` (85) |
| `dataimpulse` | `GET /api/stats` on `gw.dataimpulse.com:777` (basic auth), traffic in GB of 2^30 bytes | auth, quota | the traffic left is below `minTraffic` GB (1) |
| `iproyal` | `GET /v1/reseller/balance` on `apid.iproyal.com` (header `X-Access-Token`), the balance in USD | auth, balance | below `minBalance` (0) |
| `datadog` | `GET /api/v1/validate` on `site` (default `datadoghq.com`) | auth | never: `valid: false` is `ops.status.auth` |
| `deepseek` | `GET /user/balance`, the `currency` balance or the first one | auth, balance | below `minBalance` (10), or `is_available` is false |
| `elevenlabs` | `GET /v1/user/subscription` | auth, quota (characters) | the subscription is `past_due`, `incomplete` or `free_disabled`, or the use reaches `maxUsedPercent` (85) |
| `gemini` | `GET /v1beta/models?key=`; with `projectId`, `clientEmail` and `privateKey`: a service-account token, `projects/<id>/billingInfo` and the billing account | auth | billing is off on the project, the project has no billing account, or the billing account is closed |
| `hetzner-s3` | a SigV4-signed `ListBuckets` on `endpoint` | auth | never: S3 gives no balance |
| `openai` | `GET /v1/models`; with `adminKey`: `GET /v1/organization/costs` from the first of the month | auth, quota (USD) with `maxMonthlySpend` | the spend reaches `maxMonthlySpend` |
| `openrouter` | `GET /api/v1/key`, `GET /api/v1/credits` (credits less usage), else the key's `limit_remaining` | auth, balance | below `minBalance` (10) |
| `redis-cloud` | `GET /v1/subscriptions`, `/v1/fixed/subscriptions`, `/v1/payment-methods` | auth | a subscription is not `active` or `pending`, or a card expires within `cardExpiryWarningDays` (30) |
| `fake` | memory | auth, balance | `scenario` is `low` |

A second request that fails after the credential passed keeps the reading: a 403 or 404 means the
key lacks a permission, and the detail says so. `gemini`, `openai`, `openrouter` and `redis-cloud`
read that way.

A project probe that `StatusManager.extend()` adds uses the helpers of the built-in probes from
the package root: `requestJson`, `requestText`, `readBody`, `globalFetch`, `balanceReading` and
`money`.

`StatusMonitor.read()` runs every probe and raises no alert. At most `ops.status.concurrency`
(4) probes run at the same time. Each probe has the deadline `ops.status.timeoutMs` (20000). A
probe that runs longer gives the error `ops.status.timeout`, also when it hangs outside a request.
`StatusMonitor.check()` reads every probe the same way. A probe that reads not ok, or that fails
with `ops.status.auth` or `ops.status.billing`, raises a `critical` alert with key
`ops.status.<name>`. Any other failure, `ops.status.timeout` included, raises a `warning`. A
supplier that reads ok again clears its key, so its next fault alerts at once.

### Accounts per supplier

`ops.status.accounts` adds one probe per supplier account. Each entry names `driver` and `label`,
and every other key is the driver config of that account. The probe name is `<driver>/<label>`,
for example `cloudflare/tenant-a`, and the alert key is `ops.status.<driver>/<label>`. The label is
lower case `a-z`, `0-9`, `-` and `_`. An account names a built-in driver. An account named twice
or an unknown driver fails boot. `opsStatus.suppliers` and `opsStatus.thresholds` take account names.

```ts
ops: {
  status: {
    accounts: [
      { driver: 'cloudflare', label: 'tenant-a', token: secrets.CF_TOKEN_A, accountId: 'a1' },
      { driver: 'cloudflare', label: 'tenant-b', token: secrets.CF_TOKEN_B, accountId: 'b2' },
    ],
  },
},
```

## Cost report

`CostSource.lines(period)` returns lines `{ supplier, item, amount, period, basis }`. `basis` is
required. A line without it does not type-check, and `report()` throws `ops.cost.basis` at run
time with the source, the supplier and the item.

| Basis | Meaning |
|---|---|
| `billed` | the supplier's own charge for the month |
| `metered` | measured usage at the supplier's published rate |
| `spread` | a charge for a longer period, divided evenly over its days |
| `plan` | a fixed monthly price over the days the item stood in the month |

| Source | Reads | Basis |
|---|---|---|
| `aws` | Cost Explorer, unblended cost by service | billed |
| `digitalocean` | the invoice of the month, or the running preview, item by item | billed |
| `hetzner` | each server at its type's net price for its location, per started hour, capped at the monthly price | plan |
| `contabo` | each instance at the price of its product id from `prices`; `namePrefix` picks the project's instances | plan |
| `runpod` | `GET /v2/billing/pods` and `/v2/billing/serverless` (`api.runpod.io`), one line per id | billed |
| `vast` | `GET /api/v0/charges/?format=tree`, one line per label and kind; `labelPrefix` picks the project's rentals | billed |
| `static` | fixed monthly prices from config, for suppliers without a billing API | plan |
| `gpu` | the hosts of the `gpu` module in `gpu_hosts`, one line per provider, shape and currency | metered |
| `fake` | lines from config | any |

`CostReporter.report(month)` asks every source under `ops.cost.drivers` for the month. The running
month ends today. A source that fails with `ops.cost.auth`, `billing`, `unavailable`, `http`,
`read` or `price` goes to `unpriced`, and the report prints it under "not priced, so in no total".
Any other error fails the report. Totals add each currency on its own; the report never
converts. `renderCostText` and `renderCostJson` print the report. Every printed line carries its
basis.

The `gpu` source gives the `CostLine` of the Python `CostMeter.monthly_summary`: a host costs its
rented hourly price for each second of its span (`created_at` to `released_at`, or now) inside the
month, rounded half up per host. It reads `gpu_hosts` on `DB` through the Drizzle schema of
`@launchwrighthq/gpu/schema`. `gpu` is an optional peer, and the source needs the `db` module. It is
a TS source because the report and `lw ops cost` are TS only. A provider that a billed source also
reports (`runpod`, `vast`) counts twice, so limit `providers` to the others, for example
`["local-docker"]`, or report such a provider from one source only.

Known gaps: Hetzner lists no deleted server, so a server deleted in the month is absent. RunPod
network volumes are not in the `runpod` source.

## Alert relay

`app.get(OPS_ALERTS).raise({ key, severity, message })` delivers through the `AlertSink` driver
`ops.alerts.default`. It delivers a key at most once per `windowMs`. A raise inside the window is
held back and counted, unless its severity (`info` < `warning` < `critical`) is higher than the
last delivery of that key. The next delivery carries the count in `suppressed`. `clear(key)`
forgets a key. A failed delivery throws `ops.alerts.deliver` and puts the old state back.

The repeat state lives in an `AlertStore`. With the `db` module, the provider uses `DbAlertStore`:
table `ops_alert_log` (key `ops.alert_log`), one row per alert key with the severity and time of
the last delivery and the count held back. Each raise locks the row of its key in one
transaction, so a restart or a second replica does not deliver the alert again. Without `db`,
the relay uses `MemoryAlertStore`, which a restart forgets. A deployed environment without `db`
fails boot with `kernel.driver.local`. The `kernel.allowLocalDrivers` entry
`ops.alert-store.memory` accepts it on purpose.

| Sink | Delivers |
|---|---|
| `log` (default) | one line `ops alert` through the kernel logger: `info`, `warn` or `error` by severity |
| `fake` | memory, for tests |

The `notify` module adds its channels as sinks with `app.get(OPS_ALERT_SINKS).extend(name, factory)`.

## Status app

The `status` submodule (`@launchwrighthq/ops/status`) posts the supplier status to a Telegram chat.
It needs the `db`, `queue` and `secrets` modules. It calls the Bot API through `BotApi` of
`@launchwrighthq/telegram/bot-api`, an optional peer that the project adds, over `safeFetch` from
`http`.

- `opsStatusProvider` schedules the queue job `ops.status_app` on `opsStatus.cron` (default
  `*/5 * * * *`, every 5 minutes, UTC).
- Each run reads every probe (`StatusMonitor.read()`) and builds one message in `parse_mode` HTML:
  the title, one line per supplier (`OK`, `LOW` or `FAIL`, the detail when not ok, the balance, the
  threshold, the quota with its unit), an overall line and the time. Every value is escaped.
- The first run sends the message with `sendMessage` and stores its id in table
  `ops_status_message` (key `ops.status_message`), one row per chat. Each later run edits that
  message with `editMessageText`. When Telegram answers "message to edit not found", the run
  posts a new message and stores the new id. "Message is not modified" counts as current.
- A state change sends a separate alert message: a probe goes from ok to fail or back, or a
  balance crosses its threshold in `opsStatus.thresholds`. The run also raises the alert through
  the `ops` alert relay with key `ops.status.change.<supplier>.<probe|balance>.<fail|low|ok>`, so
  every other sink gets it. A second alert for the same supplier and state inside
  `opsStatus.alertWindowMs` is held back. An alert that Telegram refuses keeps the old state, so
  the next run tries again, and the run fails with `ops.status.alert`.
- A 429 waits `retry_after` seconds and sends again, at most 3 times. A wait longer than
  `opsStatus.maxRetryWaitMs` fails the run with `ops.status.telegram.rate`, and the queue retries
  the job later.
- The bot token comes from the secrets store at each run. It is in the URL path of the Bot API, so
  every error message, cause and log field replaces it with `[redacted]`.

| Key (section `opsStatus`) | Default | Meaning |
|---|---|---|
| `chatId` | required | the chat: a numeric id or `@channelname` |
| `botToken.secret` | required | the key of the bot token in the secrets store |
| `botToken.driver` | the default | the secrets driver that holds the token |
| `cron` | `*/5 * * * *` | when the job runs |
| `title` | `Supplier status` | the first line of the message |
| `suppliers` | every probe | the probe names in the message |
| `thresholds` | `{}` | a balance floor per supplier, in major units |
| `alertWindowMs` | `3600000` | no repeat alert for the same state in this window |
| `maxRetryWaitMs` | `30000` | the longest 429 wait inside one run |

Boot fails with `BootError` for a missing `chatId` or `botToken`, a supplier in `suppliers` or
`thresholds` that has no probe, an unknown secrets driver, or a bad cron.

```ts
import { opsStatusProvider } from '@launchwrighthq/ops/status';

const app = createApp({
  providers: [dbProvider, queueProvider, secretsProvider, opsProvider, opsStatusProvider],
  config: {
    // db, queue, secrets and ops as usual
    opsStatus: { chatId: '-1001234567890', botToken: { secret: 'STATUS_BOT_TOKEN' }, thresholds: { runpod: 50 } },
  },
});
```

`lw db schema` reads the tables `ops_status_message` and `ops_alert_log` from `@launchwrighthq/ops/schema`.

## Commands

| Command | Does | Exit |
|---|---|---|
| `lw ops status [--json]` | probes every supplier under `ops.status.drivers` and every account of `ops.status.accounts` | 0 all ok, 1 one not ok, 2 usage |
| `lw ops cost [--month YYYY-MM] [--json]` | the cost of a month, default this month | 0, 2 for a bad month |

`opsCommand.run(args, { app, out, err })` takes the booted app of the project.

## Config keys

Section `ops`. Each driver takes its keys under `<kind>.drivers.<name>`. A missing key fails
`app.boot()` with `BootError` that names it, for example `ops.status.drivers.runpod.apiKey`.

| Key | Default | Meaning |
|---|---|---|
| `status.default` | `fake` | The status driver that `driver()` gives without a name. |
| `status.drivers` | `{}` | one probe per supplier name |
| `status.accounts` | `[]` | one probe per supplier account, `{ driver, label, ...driver keys }` |
| `status.timeoutMs` | `20000` | the deadline of one probe |
| `status.concurrency` | `4` | the probes that run at the same time |
| `cost.default` | `fake` | The cost driver that `driver()` gives without a name. |
| `cost.drivers` | `{}` | one cost source per supplier name |
| `alerts.default` | `log` | the alert sink |
| `alerts.drivers.<name>` | `{}` | The config of each alert sink driver. |
| `alerts.windowMs` | `3600000` | the dedupe window per alert key |

Driver keys: `runpod` `apiKey`; `vast` `apiKey`; `hetzner` `token`; `digitalocean` `token`;
`contabo` `clientId`, `clientSecret`, `username`, `password` (cost: also `prices`); `aws`
`accessKeyId` and `secretAccessKey` (or the SDK credential chain), `region`, `monthlyBudget`;
`cloudflare` `token`, `accountId`; `bunny` `apiKey`, `currency`; `mailgun` `apiKey`, `region`;
`webshare` `apiKey`; `dataimpulse` `login`, `password`, `minTraffic`, `url`;
`iproyal` `apiKey`, `minBalance`, `url`;
`datadog` `apiKey`, `site`; `deepseek` `apiKey`, `minBalance`, `currency`;
`elevenlabs` `apiKey`, `maxUsedPercent`; `gemini` `apiKey`, and `projectId`, `clientEmail`,
`privateKey` together; `hetzner-s3` `accessKeyId`, `secretAccessKey`, `endpoint`, `region`;
`openai` `apiKey`, `adminKey`, `maxMonthlySpend` (needs `adminKey`); `openrouter` `apiKey`,
`minBalance`; `redis-cloud` `accountKey`, `secretKey`, `cardExpiryWarningDays`; `static` `items`; `gpu` `providers` (optional).

## Harness skills

`harness/skills/lw-infra-cost` and `harness/skills/lw-fleet-billing` hold the procedure. Product
facts sit in one adapter per supplier in the project, `infra-cost/suppliers/<supplier>.md` and
`fleet-billing/suppliers/<supplier>.md`.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { OPS_ALERTS, OPS_MONITOR, OPS_REPORT, opsProvider, renderCostText } from '@launchwrighthq/ops';

const app = createApp({
  providers: [opsProvider],
  config: {
    ops: {
      status: { drivers: { runpod: { apiKey: secrets.RUNPOD_API_KEY, minRunwayHours: 24 } } },
      cost: {
        drivers: {
          runpod: { apiKey: secrets.RUNPOD_API_KEY },
          static: { items: [{ supplier: 'sentry', item: 'team plan', monthly: 26 }] },
        },
      },
    },
  },
});
await app.boot();

for (const r of await app.get(OPS_MONITOR).check()) console.log(r.supplier, r.ok, r.detail);
console.log(renderCostText(await app.get(OPS_REPORT).report('2026-10')).join('\n'));
await app.get(OPS_ALERTS).raise({ key: 'queue.backlog', severity: 'warning', message: '1200 jobs waiting' });
```

## Tests

Every driver runs its kind's contract suite (`statusContract`, `costContract`, `alertsContract`
from `@launchwrighthq/ops/testing`) against
fixtures in `fixtures/replay/`. The case names are in `fixtures/contract/<kind>.cases.json`. A cost source without a credential or an answer to misread
passes `failures` without `refused` or `broken`; those cases then end without a check. A status
probe with no answer that needs a person (`datadog`, `hetzner-s3`) passes `needsPerson: false`,
and the `low` parts end without a check. A fixture of a probe that signs a request or reads a
month holds `now`. The `gemini` test makes its service-account RSA key at run time. A fixture holds the requests and the answers of each scenario.
The tests replace `fetch`, and AWS through a stub Cost Explorer
client. No test calls a supplier or needs a credential. The status app tests run against a fake
Bot API that replays the recorded answers in `fixtures/replay/status/telegram.json`, on PGlite.
Run them with `pnpm lw-test ops`.

## Links

- Reference: [ops](../../docs/site/reference/modules/ops.md).
- Guide: [Ops](../../docs/site/operations/ops.md).
