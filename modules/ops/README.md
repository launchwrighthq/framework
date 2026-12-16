# ops

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `ops` module watches the suppliers of a project. A status probe reads the balance and the
health of each supplier account. The cost report gives the cost of a month, and each number
states its basis. The alert relay sends an alert at most once per key per window. The status app
is a separate app of the project with its own Telegram bot. It turns probe readings, uptime
checks, Alertmanager alerts, alert mail and the alerts of other apps into one event stream, and
routes each event to the chats that take it.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/ops` | `import { OPS_MONITOR, OPS_REPORT, OPS_ALERTS } from '@launchwrighthq/ops'` |
| TS status app | `@launchwrighthq/ops/status` | `import { opsStatusProvider, opsStatusBotProvider, statusRoutes } from '@launchwrighthq/ops/status'` |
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
| `gemini` | `GET /v1beta/models?pageSize=1`, key in the header `x-goog-api-key`; with `projectId`, `clientEmail` and `privateKey`: a service-account token, `projects/<id>/billingInfo` and the billing account | auth | billing is off on the project, the project has no billing account, or the billing account is closed |
| `hetzner-s3` | a SigV4-signed `ListBuckets` on `endpoint` | auth | never: S3 gives no balance |
| `openai` | `GET /v1/models`; with `adminKey`: `GET /v1/organization/costs` from the first of the month | auth, quota (USD) with `maxMonthlySpend` | the spend reaches `maxMonthlySpend` |
| `openrouter` | `GET /api/v1/key`, `GET /api/v1/credits` (credits less usage), else the key's `limit_remaining` | auth, balance | below `minBalance` (10) |
| `redis-cloud` | `GET /v1/subscriptions`, `/v1/fixed/subscriptions`, `/v1/payment-methods` | auth | a subscription is not `active` or `pending`, or a card expires within `cardExpiryWarningDays` (30) |
| `anthropic` | `GET /v1/models?limit=1` with `apiKey`; with `adminKey`: `GET /v1/organizations/cost_report` from the first of the month. Header `x-api-key`. | auth, quota (USD) with `maxMonthlySpend` | the spend reaches `maxMonthlySpend` |
| `backblaze` | `GET /b2api/v4/b2_authorize_account` on `api.backblazeb2.com`, basic auth `keyId:applicationKey` | auth | B2 answers 403 with a `*_cap_exceeded` code. Another 403 or a 401 is `ops.status.auth`. |
| `capsolver` | `POST https://api.capsolver.com/getBalance` with `clientKey` | auth, balance (USD) | below `minBalance` (5) |
| `2captcha` | `POST https://api.2captcha.com/getBalance` with `clientKey` | auth, balance (USD) | below `minBalance` (5) |
| `anticaptcha` | `POST https://api.anti-captcha.com/getBalance` with `clientKey` | auth, balance (USD) | below `minBalance` (5) |
| `smspool` | `POST /request/balance` on `api.smspool.net`, bearer key | auth, balance (USD) | below `minBalance` (5) |
| `grizzlysms` | `GET /stubs/handler_api.php?action=getBalance` on `api.grizzlysms.com`, answer `ACCESS_BALANCE:<n>`. The API takes the key only as the query parameter `api_key`. | auth, balance in `currency` (`USD`) | below `minBalance` (5). `BAD_KEY` is `ops.status.auth`. |
| `neon` | `GET /projects` on `console.neon.tech/api/v2` (with `orgId` when set), then `GET /projects/<id>` for each project, bearer key | auth, quota (compute or active hours) | a project uses `maxUsedPercent` (85) of its quota. A project with no quota is a key check only. |
| `resend` | `GET /domains` on `api.resend.com`, bearer key | auth | a domain is not `verified` |
| `fal` | `GET /v1/account/billing?expand=credits` on `api.fal.ai`, header `Authorization: Key <key>` | auth, balance in `credits.currency` | below `minBalance` (10) |
| `higgsfield` | `POST /estimate/<estimatePath>` on `api.higgsfield.ai`, header `Authorization: Key <keyId>:<keySecret>`. Higgsfield documents no balance read. | auth | Higgsfield answers 403, its answer for a balance too low for a generation |
| `textverified` | `POST /api/pub/v2/auth` with `X-API-USERNAME` and `X-API-KEY`, then `GET /api/pub/v2/account/me` with the token | auth, balance (USD) | below `minBalance` (10) |
| `voidmob` | `GET /api/v1/me` on `dashboard.voidmob.com`, bearer key, `data.balance.amount_cents` | auth, balance (USD) | below `minBalance` (10) |
| `fake` | memory | auth, balance | `scenario` is `low` |

The fixtures of the 13 probes from `anthropic` to `voidmob` come from the documented examples of
each supplier, not from a recorded answer of a real account. The `source` field of each fixture
names the documentation. The captcha suppliers share one `getBalance` protocol:
`ERROR_KEY_DOES_NOT_EXIST`, `ERROR_KEY_DENIED_ACCESS`, `ERROR_IP_NOT_ALLOWED` and
`ERROR_IP_BLOCKED` are `ops.status.auth`, and another code is `ops.status.http`. The `gemini` probe
sends its key in the `x-goog-api-key` header. Two probes put a key in a URL, because the
documented API of the supplier has no other way: `grizzlysms` (the `api_key` query parameter of
its SMS-Activate protocol) and `runpod` (the `api_key` query parameter of the GraphQL API, the
only API that reads the balance). No error, log line or detail of a probe holds the key.

A second request that fails after the credential passed keeps the reading: a 403 or 404 means the
key lacks a permission, and the detail says so. `gemini`, `openai`, `openrouter`, `redis-cloud`
and `anthropic` (with both keys) read that way.

`StatusMonitor.read()` runs every probe and raises no alert. At most `ops.status.concurrency`
(4) probes run at the same time. Each probe has the deadline `ops.status.timeoutMs` (20000). A
probe that runs longer gives the error `ops.status.timeout`, also when it hangs outside a request.
`StatusMonitor.check()` reads every probe the same way and raises an alert with key
`ops.status.<name>` at the severity of the next table. A supplier that reads ok again clears its
key, so its next fault alerts at once.

| Reading | Severity |
|---|---|
| a balance below `criticalBelow` | `critical` |
| `ops.status.auth` or `ops.status.billing` (a rejected key or a 402) | `critical` |
| a balance below `warnBelow` | `warning` |
| a reading that is not ok, such as a locked server or a domain that is not verified | `warning` |
| another failure (`timeout`, `unavailable`, `http`, `read`) | `info` for 2 runs in a row, then `warning`. `check()` is one run, so it gives `warning`. |

### Floors and intervals

Each entry of `ops.status.drivers` and `ops.status.accounts` takes three keys that the status app
reads. The status probe manager strips them before the driver config check.

| Key | Default | Meaning |
|---|---|---|
| `warnBelow` | `minBalance` of the entry | A balance below it, in major units, is `warning`. |
| `criticalBelow` | none | A balance below it is `critical`. Boot fails when it is above `warnBelow` (or `minBalance`). |
| `intervalMs` | `900000` (15 minutes) | How often the status app probes the account. At least `300000`. |

`minBalance` stays the older name of `warnBelow`, and the driver reads it too. When an entry sets
`warnBelow` itself, the floors replace the verdict of the driver for a reading with a balance. So
the `runpod` runway check does not fire on such an entry. With `minBalance` only, a reading that
the driver calls not ok is still `warning`.

### Project probes and sources

A status app loads the files `src/status/<name>.probe.mts` and `src/status/<name>.source.mts` at
boot (`loadStatusAdapters`, `opsStatusAdaptersProvider`). Each file has one default export.

- `defineStatusProbe({ name, capabilities, config, probe })`: `capabilities` holds `auth`, and
  `balance` or `quota` when a reading carries them. `config` is a zod schema. `probe(cfg, ctx)`
  gets `ctx.fetch` and `ctx.now`. `ops.status.drivers.<name>` holds the config; without an entry
  the probe runs on `{}`.
- `defineStatusSource({ name, schedule, run })`: `schedule` is a cron in UTC. The queue scheduler
  runs it as job `ops.status.source.<name>` under its leader lock. `run(ctx)` gets `container`,
  `log` and `now`, and returns events. An event without `source` gets the source name.
- `defineStatusRule(rule)` gives a rule in the shape of an entry of `opsStatus.rules`. A bad rule
  throws `ops.status.adapter`.

A name uses lower case letters, digits and `-`, and the file name matches it. A file without the
right default export fails boot with `ops.status.adapter`. `lw make:status-probe <name> [--app
<name>]` writes `src/status/<name>.probe.mts`, the unit test
`tests/unit/status/<name>.probe.test.mts` that runs `statusContract` on it, and the starter
fixture `fixtures/<name>/answers.json`. Replace each starter answer with a recorded one.

A probe helper comes from the package root: `requestJson`, `requestText`, `readBody`,
`globalFetch`, `balanceReading` and `money`. `@launchwrighthq/ops/testing` gives `replay`,
`readFixture`, `HttpFixture` and `Exchange` for the test. An app that runs no status app adds a
probe in code with `StatusManager.extend()`.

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
| `status` | the queue job `ops.status.event`, which the status app takes (see The status sink) |
| `fake` | memory, for tests |

`clear(key)` calls `resolve(key, at)` of the sink when the key had a delivered alert. The
`status` sink sends a `resolved` event then. A project adds a sink of its own with
`app.get(OPS_ALERT_SINKS).extend(name, factory)`.

## Status app

The `status` submodule (`@launchwrighthq/ops/status`) is the status app. It needs the `db`,
`queue`, `secrets`, `http`, `edge` and `telegram` modules. It runs in an app of its own, so a crash
of another app does not stop the alerts about it.

`lw add app status --template status` writes `apps/status/` from the template `templates/status/`
of the catalogue:

- The config entry `apps.status` with runtime `node` and the modules `db`, `queue`, `secrets`,
  `http`, `telegram`, `observe` and `ops`. The project must list each one. The kernel adds `cache`,
  `i18n` and `rbac`, which `telegram` requires.
- The section `opsStatus: statusAppConfig(process.env)`, when the config has none.
- `apps/status/env.toml` with `STATUS_HOME_CHAT_ID`, `STATUS_OWNERS` and `STATUS_APP_URL`, listed
  first in `env.files`. The values stay in the env files of the project root.
- A deploy target `status`, a copy of the first target of `deploy/targets.toml`, and an npm
  workspace entry. Run `lw apps contract` next.

`src/main.mts` loads the providers of its modules, then `opsStatusProvider`,
`opsStatusSinkProvider`, `opsStatusBotProvider` and `opsStatusAdaptersProvider` with the files of
`src/status/`. `startStatusApp(port)` of `src/main.mts` boots the app, starts its queue worker
(`QUEUE.worker()`) and serves `GET /health` and the module routes, where the provider adds
`statusRoutes`. The worker runs every schedule of the status app and takes the job
`ops.status.event`. A drain of the app stops the worker. `statusAppConfig(env)` of the package
root reads `STATUS_HOME_CHAT_ID` (`chatId`), `STATUS_OWNERS` (`owners`, user ids, comma separated)
and `STATUS_APP_URL` (`appUrl`). It sets `botToken` to the secret `STATUS_BOT_TOKEN` and
`edge.secret` to the secret `STATUS_EDGE_SECRET`.

A project that loads `opsStatusProvider` in another app, such as `api`, keeps its board. `lw
doctor` names each such app and the command `lw add app status --template status`.

### Events

Every source gives one `StatusEvent`:

| Field | Meaning |
|---|---|
| `source` | `probe`, `uptime`, `alertmanager`, `mail`, `app`, or the name of a project source |
| `key` | Stable per fault, at most 300 characters |
| `severity` | `info`, `warning` or `critical` |
| `state` | `firing` or `resolved` |
| `title`, `body` | Plain text. The router escapes it. |
| `labels` | String pairs |
| `link` | An `http` or `https` URL, such as an Alertmanager `generatorURL` |
| `mail` | `from`, `subject` and `messageId`, for a mail event only |

| Source | Key | Severity |
|---|---|---|
| probe | `probe.<name>.balance` and `probe.<name>.read`, label `probe` | The level of the reading (see Status probes). Only a change of level gives an event. A first run reports faults only. |
| uptime | `uptime.<target>` | `critical` when the target goes down, `resolved` when it is up |
| uptime | `uptime.<target>.edge` | `info`: only the Worker check failed |
| uptime | `uptime.edge.silent` | `critical`: no Worker batch in `opsStatus.uptime.silentMs` |
| alertmanager | `alertmanager.<alertname>{<label>=<value>,...}`, the labels in name order. A key over 300 characters keeps the name and a hash of 16 characters. | the `severity` label when it is `critical` or `warning`, else `info` |
| alertmanager | `alertmanager.watchdog.silent` | `critical`: no `Watchdog` in `opsStatus.alertmanager.watchdogMs` |
| mail | `mail.<sender domain>.<subject slug>` | `warning` when no rule matches |
| app | the key of `OPS_ALERTS.raise()` | the severity of the raise |

The slug of a mail subject drops `Re:` and `Fwd:` and turns `[FIRING:3]` into `firing`.

### The router

`StatusRouter` (token `OPS_STATUS_ROUTER`) stores each event as a row of `ops_status_event` and
applies these steps in order:

1. **Rules.** The first entry of `opsStatus.rules` that matches sets `severity`, adds labels
   (`addLabels`) or drops the event (`drop: true`). A rule matches on `source`, a `key` glob (`*`
   is any text, `?` one character), `labels` (a string is the exact value, a RegExp a pattern), and
   for mail `from` and `subject` (a RegExp, or a string that is its source). A mail that no rule
   matches is `warning`.
2. **Mutes.** An event whose key matches an active mute goes to no chat. The row records it.
3. **Dedupe.** A firing event with the key and severity of a delivery inside
   `opsStatus.alertWindowMs` is held back. A higher severity passes at once. The record sits in
   `ops_alert_log` under `ops.status.event.<key>`, and its row lock makes a second replica wait.
4. **Chats.** Each chat in the `on` state gets the event when the severity reaches the level of the
   chat and the source is in its sources. Quiet hours hold back `info` and `warning`, and the router
   does not send them later. `critical` passes.

A `resolved` event closes the open firing rows of its key and clears the dedupe record, so the next
fault alerts at once. It replies to the newest firing message in each chat that is still on, with
the recovery title and how long the fault lasted. The firing message keeps its text: the head
line strikes the severity through and adds `RESOLVED`, and a last line says when it resolved. A
fold message gets the reply only.

A resolve can arrive while the firing message is still in its send, before its message id is
stored. The resolve then closes the row and records it in `routing.inFlight`. The sender of the
firing message stores its message id under the row lock, sees the close, and sends the reply and
the edit itself. So one replica sends them, once. When that firing send reaches no chat, the row
stays closed and the event is not sent again.

A message is HTML with each value escaped and no link preview. Each message has the same layout:
three sections one empty line apart (`sections()` of `layout.mts`), the head, the body and the
footer. The severity emoji of the head is the only emoji.

| Part | Text |
|---|---|
| Head | The severity emoji (`🔴` critical, `🟠` warning, `🔵` info, `✅` resolved), the severity in bold capitals, then the source hashtag. |
| Title | The event title in bold, under the head. A mail adds its `From` line. |
| Body | The facts, one line per line. A mail body goes in an expandable quote. |
| Labels | In the footer: one `key: value` line per label in name order, at most 8, then `and N more labels`. Without `alertname`, `alertgroup`, `severity`, `target` and `probe`, and `from` and `to` of a mail. |
| Link | In the footer: a name, the host and path of an uptime target, `Open in vmalert`, `Open the log query` or `Open the alert rule` for Alertmanager, `Open link` for the others. |
| Mute key | In the footer: `Mute key:` and the event key in `<code>`, so a tap copies it for `/mute`. |

The hashtag of a source is `#billing` (probes), `#uptime`, `#alerts` (Alertmanager), `#mail`,
`#app`, or `#<name>` of a project source, with each character outside `a-z`, `0-9` and `_` as
`_`. An uptime alert reads:

```html
🔴 <b>CRITICAL</b>  #uptime
<b>api-prod is down</b>

Worker: status 502, expected 200
Status app: status 502, expected 200

env: production
service: api
<a href="https://api.example.com/health">api.example.com/health</a>
Mute key: <code>uptime.api-prod</code>
```

When it resolves, the reply reads `✅ <b>RESOLVED</b>  #uptime`, `<b>api-prod is up</b>` and
`Down for 6 min, 14:41 to 14:47 UTC.`, one empty line under the title. The alert becomes:

```html
✅ <b>RESOLVED</b>  #uptime
<b>api-prod is down</b>

...

Mute key: <code>uptime.api-prod</code>

<i>Was critical, resolved 14:47 UTC after 6 min.</i>
```

A text over 4096 characters loses fact lines at a line end, with the line `... N more lines`, and
keeps the labels, the link and the mute key. When one run gives more than 10 events for one chat,
the first 10 go alone and the rest go in one fold message: the emoji of its worst event and
`<b>N more events</b>`, then one section per severity with a bold heading and one line per event
with its hashtag and its title. A 429 waits `retry_after`, as on the
board.

An event that reaches none of its chats is undone: the row goes, and the dedupe record and the
firing rows come back. The router then throws `ops.status.deliver`, so a queue retry sends it
again. A failure in some chats only logs `ops.status.deliver`. A mail `Message-ID` is unique, so
a second post of one mail sends nothing.

### The board

The job `ops.status_app` runs on `opsStatus.cron`. Each run probes the accounts whose `intervalMs`
passed, edits the board message in the home chat, and routes one event per change of level. One
run at a time holds the claim `claim.run` (at most 600 s) in the home chat row of
`ops_status_message`, so two replicas never probe twice. The board opens with the emoji of its
worst mark and the bold title, then one plain line of counts. Then it has one section per mark,
failing first, then low, warning, info, ok and waiting: a bold heading and one `name: reading`
line per probe. The reading is the detail of a fault, the balance, the floor it is under and the
quota. The last line gives the update time and the age of the readings, in italics. With no probe, the board says how to add
one.

When the app has uptime targets, the `<b>Uptime</b>` section before the update time counts them
from `ops_status_target`: `3 up, 0 down`. A `Down:` line names the down targets (at most 10), and
counts a target with no state yet as `waiting`. A target whose last Worker batch is older than
24 hours (`TARGET_SEEN_MS`) is left out, so a target that left the Worker list drops off.

```html
🔴 <b>Supplier status</b>
1 failing, 1 low, 2 ok

<b>Failing</b>
gemini: billing off on the project

<b>Low balance</b>
vast: 18.20 USD, floor 25 USD

<b>OK</b>
runpod: 412.80 USD
cloudflare: token active

<i>Updated 14:30 UTC, readings 2 to 14 min old</i>
```

| Mark | Head emoji | Count word | Meaning |
|---|---|---|---|
| `FAIL` | `🔴` | failing | a `critical` level |
| `LOW` | `🟠` | low | a balance below `warnBelow` |
| `WARN` | `🟠` | warning | another `warning` |
| `INFO` | `🔵` | info | a failed read, less than 3 runs in a row |
| `OK` | `🟢` | ok | the last reading is ok |
| `WAIT` | `⚪` | waiting | no reading yet |

The first run posts the board and stores its message id. Each later run edits it. When Telegram
answers "message to edit not found", the run posts a new message. A 429 waits `retry_after`
seconds, at most 3 times. A wait over `opsStatus.maxRetryWaitMs` fails the run with
`ops.status.telegram.rate`. The bot token comes from the secrets store at each send. It is in the
URL path of the Bot API, so every error, cause and log field holds `[redacted]` in its place.

### The status sink

`opsStatusSinkProvider` adds the alert sink `status`. An app that loads it and sets
`ops.alerts.default` to `status` turns each `OPS_ALERTS.raise()` into the queue job
`ops.status.event`, and each `clear(key)` into a `resolved` event. The title is the first line of
the message and the body the rest. The labels are `app` (the running app), `raisedAt`, and
`suppressed` when the relay held raises back.

Any process that imports `@launchwrighthq/ops/status` registers the job, but only the status app
binds the router. Route the kind to the status app with queue lanes, for example a lane `status`
with the pattern `ops.status.*` that only the workers of the status app take. In another app the
job fails. When the status app sets `ops.alerts.default` to `status` itself, its own relay raises
come back as `app` events too.

### Chats and commands

`opsStatusBotProvider` attaches the bot `status` with the token of `opsStatus.botToken` to the
telegram bot registry of the process (`BotRegistry.attach`), and adds the feature `ops-status`.
With `opsStatus.transport` `polling` (the default), it polls under the telegram leader lock
`telegram.polling:<bot id>` in a process that runs workers. With more than one replica, set
`webhook`, serve the telegram webhook route in the status app, and run `lw tg webhook set status`.
Boot does not set the webhook, and the bot has no "/" command menu.

`opsStatus.chatId` is the home chat. Its row in `ops_status_chat` is `on` at level `info` with
every source. An owner's change to it stays. The bot records each group or channel that it joins
through `my_chat_member`: a new chat gets a row in the `off` state at level `warning`, and one
greeting: `👋 <b>Status bot is here. Alerts are off.</b>`, then "An owner turns them on with
/alerts on". A bot that leaves or is removed sets the row `removed`.

| Command | Who | Does |
|---|---|---|
| `/alerts on`, `/alerts off` | owner | The chat gets events at its level, or nothing. |
| `/alerts level <info\|warning\|critical>` | owner | The lowest severity that the chat gets. |
| `/alerts sources <list\|all>` | owner | The sources of the chat, for example `uptime,probe`. |
| `/alerts quiet <HH-HH\|off>` | owner | Quiet hours in `opsStatus.timezone`. A range may pass midnight, for example `22-07`. |
| `/mute <key-pattern> <duration>` | owner | No event whose key matches the glob, in any chat, for `30m`, `2h` or up to `7d`. |
| `/unmute <key-pattern>` | owner | Ends that mute. |
| `/mutes` | any member | The active mutes with their end and the owner who set each. |
| `/status` | any member | Posts the board from the last readings in this chat. |
| `/sweep` | owner | Probes every account now. A second `/sweep` during a run answers that one runs. |
| `/errors [window]` | owner | The 10 most frequent error lines per service (default `15m`, at most `24h`). |
| `/help` | any member | The commands that the sender may run. |

An owner is a Telegram user id of `opsStatus.owners`. The check is the telegram access rule. A
command from anyone else gets one reply, "⛔ Only an owner can run this command.", and changes no
row. With no `owners`, nobody runs an owner command. A command answers in the chat where it ran.

Every reply is HTML with each value escaped, with one emoji in its head and an empty line under
the head. `/alerts` answers with a bold head line, `🔔 Alerts
on for this chat` or `🔕 Alerts off for this chat`, or `🌙 Quiet hours ...` after a quiet-hours
change. Then come the lines `Level`, `Sources` and `Quiet hours`. A
mute answers `🔕 Muted` and an unmute `🔔 Unmuted`, with the pattern in `<code>`. `/help` lists
the commands under the headings `Alerts`, `Mutes` and `Status`. `/errors` opens with a bold head
line and gives each service name in bold.

`/errors` reads at most 5000 lines through the default log driver of `observe`, with the query
`opsStatus.errorsQuery` (default `level:error`; `status:error` for Datadog). Without `observe`, or
with a log driver that cannot read lines back, it answers with the reason.

### Uptime and the status Worker

The status Worker is one Cloudflare Worker. It runs a cron every minute and the Email Routing
handler. `lw ops status edge build` bundles it and `lw ops status edge deploy` deploys it through
the compute driver of the `edge` module. The Worker code is in this package, so a project writes
none.

| Worker setting | Source |
|---|---|
| name | `<package name of the project root>-status`, or `--name` |
| `STATUS_APP_URL` (var) | `--app-url`, else `opsStatus.appUrl` |
| `STATUS_TARGETS` (var) | `opsStatus.uptime.targets`, then the `health` URL of each `verify` step of `deploy/environments.toml` as `<app>-<env>` (a second URL gets `-2`). A config target of the same name or URL wins. |
| `STATUS_EDGE_SECRET`, `STATUS_BOT_TOKEN`, `STATUS_HOME_CHAT_ID` (secrets) | the env file of `--env`. The chat id falls back to `opsStatus.chatId`. |
| `STATUS_KV` (KV binding) | the namespace `<name>-kv`, which the deploy makes when it is missing |
| cron | `* * * * *` |

A deploy without a secret value exits 1 and names the keys. `--dry-run` and `build` print the
bundle and its size, the triggers, the KV binding, the vars, each target, and each secret as `set`
or `MISSING`, never a value. With a cron trigger they also print that the account needs a
`workers.dev` subdomain. Cloudflare refuses a cron trigger on an account without one (403, code
10063). So the deploy reads `GET /accounts/{id}/workers/subdomain` before it uploads anything, and
on a 404 it exits 1 with the fix: create the subdomain in the Cloudflare dashboard, or with
`PUT /accounts/{id}/workers/subdomain`. The `deploy` module reads `deploy/environments.toml`, so an
environment with `extends` also gives the `health` URLs of the steps it inherits.

With `opsStatus.mail.address` set, the deploy writes the Email Routing rule that sends the address
to the Worker. It finds the zone of the address domain, then creates the rule, or updates the rule
with a literal matcher on that address. `--dry-run` prints the rule. When Email Routing is off for
the zone, the deploy exits 1. The Cloudflare token needs Zone Read and Email Routing Rules Edit.

Each minute the Worker fetches every target with a 10 s timeout, then posts one batch to `POST
/ops/status/uptime`. It signs each post with the `Lw-Signature` v2 scheme of `webhooks` through
WebCrypto, keyed with `STATUS_EDGE_SECRET`, and a fresh `Lw-Delivery` id.

The status app keeps one row per target in `ops_status_target`. For a failed Worker result it
fetches the target once itself, with a 10 s timeout, the expected status (`expect`, default 200)
and the body text (`body`). A minute fails when the Worker and the app both fail. The target turns
`down` after `confirmations` (default 2) failed minutes in a row, and `up` after 2 minutes that
do not fail. A Worker failure that the app does not confirm is the `info` event
`uptime.<target>.edge`. A batch that is not newer than the row of its target changes nothing. A
target that the Worker reports and the config lacks expects 200.

The watch goes both ways:

- The schedule `ops.status.edge_silence` checks every minute. No batch for `uptime.silentMs`
  (5 minutes) raises `uptime.edge.silent`, and the next batch resolves it. The first check starts
  the clock. The receipt sits in `ops_alert_log` under `ops.status.beat.edge`.
- The Worker checks `GET <app URL>/health` every minute. On the third failed minute in a row it
  sends one HTML message straight to the home chat with the bot token, and one recovery message
  when the app answers again. The head lines are `🔴 <b>CRITICAL</b>  #statusapp` and
  `✅ <b>RESOLVED</b>  #statusapp`, and the last line is `<i>Sent by the edge Worker.</i>`. Workers KV holds one record per outage, written
  when it starts, when the alert goes out and when it ends: 3 writes per outage, none while the app
  answers.

### Alert mail

Email Routing sends the mail of the alert address to the Worker. The Worker parses it with
`postal-mime`. HTML-only mail becomes text with each link kept. The subject keeps 300 characters
and the text 1500. It posts `{ from, to, subject, text, date, messageId }` to `POST
/ops/status/mail`, signed as above.

When the app does not answer with a 2xx, the Worker sends the mail to the home chat in HTML: the
head line `🟠 <b>WARNING</b>  #mail`, the subject in bold, the `From` line, the text in an
expandable quote, and a last line that says the edge Worker sent it. When that fails too, it calls `setReject`. That is a permanent SMTP error: the
sender gets a bounce and does not try again.

A domain that cannot route mail to the Worker uses a pull instead. `opsStatus.mail.inbox` names a
driver of kind `inbox` and its config. The schedule `ops.status.mail_pull` runs every minute: it
reads at most 15 unread mails since `opsStatus.mail.since`, oldest first, routes each one, then
marks it read. A mail that fails to route stays unread with the mails after it. The push and the
pull store a `Message-ID` once, so a mail that arrives both ways sends one message.

| Inbox driver | Config |
|---|---|
| `jmap` | `token` (a JMAP API token with mail read and write access, sent as bearer), `sessionUrl` (default `https://api.fastmail.com/jmap/session`), `mailboxId` (default every mailbox) |
| `fake` | memory, for tests |

An inbox driver rejects with `ops.inbox.auth`, `ops.inbox.unavailable`, `ops.inbox.http`,
`ops.inbox.refused` (a mail not marked read) or `ops.inbox.read`. Boot checks the inbox config.

### Alertmanager

The route `POST /ops/status/alertmanager` takes the Alertmanager `webhook` receiver with the bearer
token of `opsStatus.alertmanager.token`, compared in constant time. Each alert of a notification
becomes one event with the key, the severity and the state of the event table. The title is
`annotations.summary`, else the alert name. The body is `annotations.description`, and the link
is `generatorURL`. A firing `Watchdog` alert is a receipt only. The schedule `ops.status.watchdog`
checks every minute: no `Watchdog` for `watchdogMs` (10 minutes) raises
`alertmanager.watchdog.silent`, and the next one resolves it. `lw monitoring render` adds the
receiver `status` (see the monitoring README).

### Routes

The provider adds `statusRoutes` to the module routes (`HTTP_MODULE_ROUTES`) when `opsStatus.edge`
or `opsStatus.alertmanager` is set, so the routes follow the config. `buildHonoApp` mounts them, and
`src/main.mts` passes no table of its own.

| Route | Caller | Auth |
|---|---|---|
| `POST /ops/status/uptime` | the Worker, every minute | `Lw-Signature`, key `opsStatus.edge.secret` |
| `POST /ops/status/mail` | the Worker, per mail | the same |
| `POST /ops/status/alertmanager` | Alertmanager | bearer token `opsStatus.alertmanager.token` |

A route whose sender is not set answers 404. A bad signature or token answers 401, and a body that
is not the expected JSON answers 400. When no chat got the event, the answer is 503. A repeated
`Lw-Delivery` id answers `{ duplicate: true }`. The signature check loads `lwSignature` of the
optional peer `@launchwrighthq/webhooks`. Without it, a Worker post fails with
`ops.status.webhooks`.

### Discovery

With `opsStatus.discover` (default `true`), the status app adds one probe account for each
supplier driver that the project config already sets. The account reads the value of the source
config, so a key keeps one name and one value.

| Source config | Probe | Env keys |
|---|---|---|
| `gpu.fleet.drivers` of `runpod`, `runpod-serverless`, `vast` | `runpod`, `vast` | `RUNPOD_API_KEY`, `VAST_API_KEY` |
| `llm.profiles` of `anthropic`, `gemini`, `openai`, and `openai-compatible` on DeepSeek or OpenRouter | `anthropic`, `gemini`, `openai`, `deepseek`, `openrouter` | the `keyRef` of the profile, read from the secrets store at each probe |
| `edge.providers.cloudflare` | `cloudflare` | `CLOUDFLARE_API_TOKEN` |
| `mail.drivers` of `mailgun`, `resend` | `mailgun`, `resend` | `MAILGUN_API_KEY`, `RESEND_API_KEY` |
| `proxy.profiles` of `webshare`, `dataimpulse` | the same name | `PROXY_<NAME>_API_KEY`, `PROXY_<NAME>_LOGIN`, `PROXY_<NAME>_PASSWORD` |
| `storage.drivers` of `s3` on `*.backblazeb2.com` or `*.your-objectstorage.com` | `backblaze`, `hetzner-s3` | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |
| `deploy.server.drivers` and `deploy.target.drivers` of `hetzner`, `digitalocean`, `contabo`, `aws` | the same name | `HETZNER_API_TOKEN`, `DIGITALOCEAN_TOKEN`, the four `CONTABO_*` keys, `AWS_*` |

The account name is `<probe>/<label>`. The label is the module, or `<module>-<entry>` when the
entry name differs from the driver name, for example `runpod/gpu` or `runpod/gpu-main`. An entry
of `ops.status.accounts` with the same name wins. `opsStatus.skip` lists the names not to probe.
Two sources of one probe that read the same env keys give one account. `iproyal` is not
discovered, because a proxy profile holds no reseller API key. A Cloudflare token of `deploy` is
not discovered.

`lw ops status --discover` prints one line per account: its name, its source, the env keys it
reads, and `probe`, `skipped by opsStatus.skip`, `replaced by ops.status.accounts` or the keys with
no value. It never prints a value. Each env key that a discovered probe reads lists `status` in its
`apps`, so `lw env slice status` holds it.

### Config keys

| Key (section `opsStatus`) | Default | Meaning |
|---|---|---|
| `chatId` | required | the home chat: a numeric id or `@channelname` |
| `botToken.secret`, `botToken.driver` | required, the default driver | the key of the bot token in the secrets store, and its driver |
| `cron` | `*/5 * * * *` | when the board runs, in UTC |
| `title` | `Supplier status` | the first line of the board |
| `suppliers` | every probe | the probe names on the board |
| `thresholds` | `{}` | the older floor per probe, used as `warnBelow` when the probe sets none |
| `alertWindowMs` | `3600000` | the dedupe window of the router |
| `maxRetryWaitMs` | `30000` | the longest 429 wait inside one send |
| `owners` | none | the Telegram user ids of the owners; when set, at least one |
| `timezone` | `UTC` | the IANA zone of quiet hours and of the times in replies |
| `rules` | `[]` | the routing rules, in order |
| `discover`, `skip` | `true`, `[]` | discovery, and the account names not to probe |
| `uptime.targets` | `[]` | `{ name, url, expect (200), body, confirmations (2) }`; two targets with one name fail boot |
| `uptime.silentMs` | `300000` | no Worker batch for this long raises `uptime.edge.silent` |
| `mail.address` | none | the alert address. The status app does not read it. |
| `mail.since` | none | the first mail time of a pull, an ISO date or date-time |
| `mail.inbox` | none | `{ driver, ...config }` of the inbox pull |
| `alertmanager.token`, `alertmanager.watchdogMs` | none, `600000` | the bearer token of the webhook (a secret reference), and the Watchdog limit |
| `edge.secret` | none | the key of the Worker signature (a secret reference) |
| `appUrl` | none | the public base URL of the status app |
| `transport` | `polling` | `polling` or `webhook` |
| `errorsQuery` | `level:error` | the query of `/errors` |
| `retentionDays` | `30` | a daily job (`ops.status.retention`, `23 3 * * *` UTC) deletes older `ops_status_event` rows |

Boot fails with `BootError` for a missing `chatId` or `botToken`, an empty `owners`, a bad rule
pattern, an unknown time zone, a target with no URL, a supplier in `suppliers` or `thresholds`
with no probe, an unknown secrets driver, a bad cron or a bad inbox config. The status bot fails
boot when the secrets store has no bot token.

| Env key | Apps | Meaning |
|---|---|---|
| `STATUS_BOT_TOKEN` | `api`, `status` | the token of the status bot |
| `STATUS_EDGE_SECRET` | `status` | the key of the Worker signature; the deploy sets it as a Worker secret |
| `STATUS_ALERTMANAGER_TOKEN` | `status` | the bearer token of the Alertmanager webhook |
| `STATUS_JMAP_TOKEN` | `status` | the JMAP token of the alert mailbox |
| `STATUS_HOME_CHAT_ID`, `STATUS_OWNERS`, `STATUS_APP_URL` | `status`, from `apps/status/env.toml` | the home chat, the owners and the public URL |

### Tables

`lw db schema` reads the tables from `@launchwrighthq/ops/schema`.

| Table | Row |
|---|---|
| `ops_status_message` | the board message per chat, the probe states and the run claim |
| `ops_alert_log` | the relay state per key, the router dedupe (`ops.status.event.*`) and the receipts (`ops.status.beat.*`) |
| `ops_status_event` | one event, its routing and its message id per chat |
| `ops_status_chat` | one chat: state, level, sources, quiet hours, and `home` |
| `ops_status_mute` | one mute: pattern, end, the owner who set it |
| `ops_status_target` | one uptime target: state, the counts in a row, the last change, batch and own check |

```ts
// launchwright.config.ts
opsStatus: {
  ...statusAppConfig(process.env),
  alertmanager: { token: { secret: 'STATUS_ALERTMANAGER_TOKEN' } },
  uptime: { targets: [{ name: 'site', url: 'https://podcasts.example.com/', body: 'Podcasts' }] },
  rules: [
    { source: 'mail', subject: '\\[FIRING:\\d+\\].*critical', severity: 'critical' },
    { source: 'mail', from: '@noreply\\.github\\.com$', drop: true },
    { source: 'probe', key: 'probe.openai/*', severity: 'info' },
  ],
},
```

## Commands

| Command | Does | Exit |
|---|---|---|
| `lw ops status [--json]` | probes every supplier under `ops.status.drivers` and every account of `ops.status.accounts` | 0 all ok, 1 one not ok, 2 usage |
| `lw ops status --discover` | prints the probe accounts that discovery finds in the project config, with the env keys they read and no value | 0 |
| `lw ops status edge build [--out FILE] [--app-url URL] [--name NAME] [--minify]` | bundles the status Worker (default `dist/edge/<name>.mjs`) and prints its plan | 0, 2 usage |
| `lw ops status edge deploy [--dry-run] [--app-url URL] [--name NAME] [--provider NAME] [--workers-dev] [--minify]` | deploys the status Worker with its secrets, cron, KV binding and targets | 0, 1 for a missing secret value, 2 usage |
| `lw ops cost [--month YYYY-MM] [--json]` | the cost of a month, default this month | 0, 2 for a bad month |

`opsCommand.run(args, { app, out, err })` takes the booted app of the project. `lw make:status-probe
<name> [--app <name>]` of the CLI writes a project probe of the status app (default app `status`).

## Config keys

Section `ops`. Each driver takes its keys under `<kind>.drivers.<name>`. A missing key fails
`app.boot()` with `BootError` that names it, for example `ops.status.drivers.runpod.apiKey`.

| Key | Default | Meaning |
|---|---|---|
| `status.default` | `fake` | The status driver that `driver()` gives without a name. |
| `status.drivers` | `{}` | one probe per supplier name; each entry also takes `warnBelow`, `criticalBelow` and `intervalMs` |
| `status.accounts` | `[]` | one probe per supplier account, `{ driver, label, warnBelow?, criticalBelow?, intervalMs?, ...driver keys }` |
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
`minBalance`; `redis-cloud` `accountKey`, `secretKey`, `cardExpiryWarningDays`; `anthropic`
`apiKey` or `adminKey` (one is required), `maxMonthlySpend` (needs `adminKey`), `url`; `backblaze`
`keyId`, `applicationKey`, `url`; `capsolver`, `2captcha`, `anticaptcha` and `smspool` `apiKey`,
`minBalance`, `url`; `grizzlysms` `apiKey`, `minBalance`, `currency`, `url`; `neon` `apiKey`,
`orgId`, `maxUsedPercent`, `url`; `resend` `apiKey`, `url`; `fal` `apiKey`, `minBalance`, `url`;
`higgsfield` `keyId`, `keySecret`, `estimatePath` (default `higgsfield-ai/soul/v2/standard`),
`url`; `textverified` `username`, `apiKey`, `minBalance`, `url`; `voidmob` `apiKey`,
`minBalance`, `url`; `static` `items`; `gpu` `providers` (optional).

The env keys of the new probes: `ANTHROPIC_ADMIN_KEY`, `CAPSOLVER_API_KEY`, `TWOCAPTCHA_API_KEY`,
`ANTICAPTCHA_API_KEY`, `SMSPOOL_API_KEY`, `GRIZZLYSMS_API_KEY`, `NEON_API_KEY`, `FAL_KEY`,
`HIGGSFIELD_API_KEY_ID`, `HIGGSFIELD_API_KEY_SECRET`, `TEXTVERIFIED_API_USERNAME`,
`TEXTVERIFIED_API_KEY` and `VOIDMOB_API_KEY`, each with `apps = ["api", "status"]`. `backblaze`
has no key of its own: discovery reads `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` of a storage
driver on B2, and an entry of `ops.status.accounts` sets `keyId` and `applicationKey` otherwise.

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
The `alertsContract` suite runs on the `status` sink too. The `inboxContract` suite runs on the
`fake` and `jmap` inbox drivers, with the cases of `fixtures/contract/inbox.cases.json` and the
`jmap` answers of `fixtures/replay/inbox/jmap.json`, built from the RFC 8620 and 8621 examples.
The Alertmanager tests read the recorded bodies of `fixtures/alertmanager/`. The router
integration test runs two routers on one real Postgres (`[testing] services = ["postgres"]`) and
checks that each event goes out once. Run them with `pnpm lw-test ops`.

## Links

- Reference: [ops](../../docs/site/reference/modules/ops.md).
- Guide: [Ops](../../docs/site/operations/ops.md) and [Status App](../../docs/site/operations/status-app.md).
