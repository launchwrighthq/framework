---
title: Status App
sources:
  - modules/ops/README.md
  - modules/ops/env.toml
  - modules/ops/ts/src/config.mts
  - modules/ops/ts/src/status/config.mts
  - modules/ops/ts/src/status/provider.mts
  - modules/ops/ts/src/status/routes.mts
  - modules/ops/ts/src/status/schema.mts
  - modules/ops/ts/src/status/services/router.mts
  - modules/ops/ts/src/status/services/rules.mts
  - modules/ops/ts/src/status/services/chats.mts
  - modules/ops/ts/src/status/services/deliver.mts
  - modules/ops/ts/src/status/services/bot.mts
  - modules/ops/ts/src/status/services/states.mts
  - modules/ops/ts/src/status/services/sink.mts
  - modules/ops/ts/src/status/services/uptime.mts
  - modules/ops/ts/src/status/services/uptime-state.mts
  - modules/ops/ts/src/status/services/silence.mts
  - modules/ops/ts/src/status/services/edge-worker.mts
  - modules/ops/ts/src/status/services/edge-watch.mts
  - modules/ops/ts/src/status/services/edge-mail.mts
  - modules/ops/ts/src/status/services/mail-pull.mts
  - modules/ops/ts/src/status/services/alertmanager.mts
  - modules/ops/ts/src/status/services/discover.mts
  - modules/ops/ts/src/status/services/adapters.mts
  - modules/ops/ts/src/status/services/app-env.mts
  - modules/ops/ts/src/commands/status-edge.mts
  - modules/ops/ts/src/commands/status-discover.mts
  - modules/ops/ts/src/drivers/inbox/contract.mts
  - modules/ops/ts/src/drivers/inbox/jmap.mts
  - modules/monitoring/ts/src/services/status-receiver.mts
  - templates/status/src/main.mts
  - templates/status/env.toml
  - cli/src/services/app-template.mts
  - cli/src/services/status-probe-files.mts
synced:
  commit: 25b9ca1dc
  hash: sha256:2a82851e29efe327cb4cc62a53d30cea0e075bc4562e5ffdf9252139d4fad51b
---

# Status App

- [Introduction](#introduction)
- [Adding the Status App](#adding-the-status-app)
  - [The Env Keys](#the-env-keys)
- [Events and Routing](#events-and-routing)
  - [Rules](#rules)
  - [Mutes, Dedupe and Quiet Hours](#mutes-dedupe-and-quiet-hours)
  - [The Messages](#the-messages)
- [Chats and Commands](#chats-and-commands)
- [Supplier Probes](#supplier-probes)
  - [Floors and Intervals](#floors-and-intervals)
  - [Finding the Accounts](#finding-the-accounts)
  - [Writing a Probe or a Source](#writing-a-probe-or-a-source)
- [Watching Uptime](#watching-uptime)
  - [Deploying the Worker](#deploying-the-worker)
- [Relaying Alert Mail](#relaying-alert-mail)
- [Taking Alertmanager Alerts](#taking-alertmanager-alerts)
- [Alerts from Other Apps](#alerts-from-other-apps)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The status app is a separate app of the project with its own process, Telegram bot and deploy
target. It turns supplier probes, uptime checks, Alertmanager alerts, alert mail and the alerts of
other apps into one kind of event. One router applies rules, mutes, dedupe and the filters of each
chat, then posts to Telegram. A Cloudflare Worker checks the health URLs every minute from outside
the servers, and the status app and the Worker watch each other. This page adds the status app to
the `podcasts` project.

## Adding the Status App {#adding-the-status-app}

The status app runs the `status` submodule of `ops`. The project needs the modules `db`, `queue`,
`secrets`, `http`, `telegram`, `observe` and `ops`. Add the app from its template:

```bash
lw add app status --template status
lw apps contract
```

The command writes `apps/status/` with `src/main.mts`, the entry `apps.status` in
`launchwright.config.ts`, a deploy target `status` and an npm workspace entry. It adds the section
`opsStatus: statusAppConfig(process.env)` when the config has none. The app runs in its own
container, so a crash of the `podcasts` API does not stop the alerts about it.

`src/main.mts` boots the app, starts its queue worker and serves `GET /health` and the inbound
routes of the Worker and Alertmanager. The provider adds those routes from the `opsStatus` config.
The worker runs the board, the Worker and Watchdog checks, retention and the mail pull, and it takes
the alerts of the other apps (the job `ops.status.event`). The app also runs the status bot and
loads the probe and source files of `apps/status/src/status/` at boot.

A project that loads `opsStatusProvider` in another app, such as `api`, keeps its board. `lw
doctor` names that app and the command above.

### The Env Keys {#the-env-keys}

The template writes `apps/status/env.toml` and lists it first in `env.files`. It declares the keys
that only the status app reads. The values stay in `.env.local`, `.env.staging` and
`.env.production` at the project root, and no env file sits under `apps/`.

| Key | Declared in | Meaning |
|---|---|---|
| `STATUS_HOME_CHAT_ID` | `apps/status/env.toml` | The home chat: a numeric chat id or `@channelname`. |
| `STATUS_OWNERS` | `apps/status/env.toml` | The Telegram user ids of the owners, comma separated. |
| `STATUS_APP_URL` | `apps/status/env.toml` | The public base URL of the status app. |
| `STATUS_BOT_TOKEN` | `env.toml` of `ops` | The token of the status bot, read from the secret store. |
| `STATUS_EDGE_SECRET` | `env.toml` of `ops` | The key of the signature of each Worker post. |
| `STATUS_ALERTMANAGER_TOKEN` | `env.toml` of `ops` | The bearer token of the Alertmanager webhook. |
| `STATUS_JMAP_TOKEN` | `env.toml` of `ops` | The token of the JMAP alert mailbox. |

`statusAppConfig` reads the first three keys. It refers to `STATUS_BOT_TOKEN` and
`STATUS_EDGE_SECRET` by name in the secret store, so no secret value sits in the config. Set the
values with `lw env set`. `lw env slice status` lists every key that the status app gets, the
supplier keys of its probes included. See [Env Slices per App](../getting-started/environment.md#env-slices).

## Events and Routing {#events-and-routing}

Every source gives a `StatusEvent`: `source`, `key`, `severity` (`info`, `warning` or `critical`),
`state` (`firing` or `resolved`), `title`, `body`, `labels` and `link`. The key is stable per
fault:

| Source | Key |
|---|---|
| `probe` | `probe.runpod/gpu.balance`, `probe.runpod/gpu.read` |
| `uptime` | `uptime.api-production`, `uptime.api-production.edge`, `uptime.edge.silent` |
| `alertmanager` | `alertmanager.HighErrorLogRate{service=api}`, `alertmanager.watchdog.silent` |
| `mail` | `mail.<sender domain>.<subject slug>` |
| `app` | The key of `OPS_ALERTS.raise()` in another app. |

The router stores each event as a row of `ops_status_event` with its routing and the Telegram
message id per chat. A `resolved` event replies to the firing message of its key with how long the
fault lasted. The firing message keeps its text under a resolved head. When the resolve
arrives while the firing message is still in its send, the sender of the firing message sends the
reply and the edit once Telegram gives the message id. So the alert never stays `CRITICAL` after a
fast recovery, also with two replicas.

### Rules {#rules}

`opsStatus.rules` is a list. The first rule that matches an event wins. A rule matches on
`source`, a `key` glob (`*` is any text), `labels`, and for mail `from` and `subject`. It sets
`severity`, adds labels with `addLabels`, or drops the event with `drop: true`:

```ts
opsStatus: {
  ...statusAppConfig(process.env),
  rules: [
    { source: 'mail', subject: '\\[FIRING:\\d+\\].*critical', severity: 'critical' },
    { source: 'mail', from: '@noreply\\.github\\.com$', drop: true },
    { source: 'probe', key: 'probe.openai/*', severity: 'info' },
  ],
},
```

A string in `from` or `subject` is the source of a regular expression, and a bad one fails the
boot. A mail that no rule matches is `warning`. `defineStatusRule(rule)` gives a rule from code.

### Mutes, Dedupe and Quiet Hours {#mutes-dedupe-and-quiet-hours}

After the rules, the router applies these steps in order:

1. A muted key goes to no chat. An owner sets a mute with `/mute`.
2. A repeat of a key at the same severity inside `opsStatus.alertWindowMs` (default one hour) is
   held back. A higher severity passes at once. A `resolved` event clears the key, so the next
   fault alerts at once.
3. Each chat in the `on` state gets the event when its severity reaches the level of the chat and
   its source is in the sources of the chat. Inside the quiet hours of a chat, `info` and `warning`
   are not sent, and not sent later. `critical` passes.

The dedupe record of a key is a locked row of `ops_alert_log`, so two replicas send each event
once.

### The Messages {#the-messages}

Every message has one layout, in HTML with each value escaped. It has three sections, one empty
line apart: the head, the body and the footer. The severity emoji of the head is the only emoji.

| Part | Text |
|---|---|
| Head | The severity emoji (`🔴` critical, `🟠` warning, `🔵` info, `✅` resolved), the severity in bold capitals and the source hashtag. |
| Title | The event title in bold, under the head. A mail adds its `From` line. |
| Body | The facts. A mail body goes in an expandable quote. |
| Labels | In the footer: one `key: value` line per label, at most 8, without the labels that the head or the title shows. |
| Link | In the footer: a name, never a bare URL. |
| Mute key | In the footer: `Mute key:` and the event key in `<code>`. A tap copies it for `/mute`. |

The hashtags are `#billing` (probes), `#uptime`, `#alerts` (Alertmanager), `#mail`, `#app`, and
`#<name>` of a project source. A tap on a hashtag filters the chat. An uptime alert reads:

```html
🔴 <b>CRITICAL</b>  #uptime
<b>api-production is down</b>

Worker: status 502, expected 200
Status app: status 502, expected 200

env: production
service: api
<a href="https://api.example.com/health">api.example.com/health</a>
Mute key: <code>uptime.api-production</code>
```

When the target is up again, the router replies with `✅ <b>RESOLVED</b>  #uptime`, the title
`api-production is up` and the line `Down for 6 min, 14:41 to 14:47 UTC.`. The alert keeps its
text. Its head becomes `✅ <b>RESOLVED</b>  #uptime`, and a last section says
`Was critical, resolved 14:47 UTC after 6 min.` in italics.

A message over 4096 characters loses fact lines, with the line `... N more lines`, and keeps the
mute key. When one run gives more than 10 events for one chat, the first 10 go out alone. The
rest go in one message that opens with the emoji of its worst event and `N more events`. Then
it has one section per severity: a bold heading, and one line per event with the hashtag and the
title. An event that reaches no chat is undone and throws
`ops.status.deliver`, so a queue retry sends it again.

## Chats and Commands {#chats-and-commands}

`opsStatus.chatId` is the home chat. It holds the board and gets every event at `info` and above.
Add the bot to a group, and the group starts in the `off` state at level `warning`. The bot posts
one greeting: "👋 Status bot is here. Alerts are off." in bold, then "An owner turns them on with
/alerts on".

| Command | Who | Does |
|---|---|---|
| `/alerts on`, `/alerts off` | owner | The chat gets events at its level, or nothing. |
| `/alerts level <info\|warning\|critical>` | owner | The lowest severity that the chat gets. |
| `/alerts sources <list\|all>` | owner | The sources of the chat, for example `uptime,probe`. |
| `/alerts quiet <HH-HH\|off>` | owner | Quiet hours in `opsStatus.timezone`, for example `22-07`. |
| `/mute <key-pattern> <duration>` | owner | Holds back the matching events in every chat, for at most `7d`. |
| `/unmute <key-pattern>` | owner | Ends that mute. |
| `/mutes` | any member | The active mutes with their end. |
| `/status` | any member | Posts the board in this chat. |
| `/sweep` | owner | Probes every supplier now. |
| `/errors [window]` | owner | The 10 most frequent error lines per service from the logs (default `15m`, at most `24h`). |
| `/help` | any member | The commands that you may run. |

An owner is a Telegram user id of `opsStatus.owners`, which `STATUS_OWNERS` sets. A command from
anyone else gets the reply "⛔ Only an owner can run this command." and changes nothing. With no
owners, nobody runs an owner command. A command answers in the chat where it ran.

A reply has one emoji in its head, and an empty line under the head. `/alerts on` answers
`🔔 Alerts on for this chat` with the level, the sources and the quiet hours. `/alerts off` and a mute answer with `🔕`, and a
quiet-hours change with `🌙`. `/help` groups the commands under `Alerts`, `Mutes` and `Status`.

`/mute probe.vast/* 1h` holds back every event of the `vast` probes for one hour. `/errors` reads
the logs through the log driver of `observe` with the query `opsStatus.errorsQuery` (default
`level:error`).

The bot polls for updates under a leader lock (`opsStatus.transport` `polling`). With more than one
replica, set `transport: 'webhook'`, serve the telegram webhook route in the status app, and run
`lw tg webhook set status`.

## Supplier Probes {#supplier-probes}

The board is one message in the home chat, edited on each run of `opsStatus.cron` (default every
5 minutes). It opens with the emoji of its worst state and the bold title, then a plain line of
counts such as `1 failing, 1 low, 3 ok`. Then it has one section per state, failing first, then
low balance, warning, info, ok, and not read yet: a bold heading, then one `name: reading` line
per probe. The last line gives the update time and the age of the readings, in italics:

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

<b>Uptime</b>
3 up, 0 down

<i>Updated 14:30 UTC, readings 2 to 14 min old</i>
```

The `Uptime` section shows when the app has uptime targets. It counts the targets of the Worker
batches of the last 24 hours, and names the down targets on a `Down:` line.

Each change of level of a probe gives one event.

| Reading | Severity |
|---|---|
| A balance below `criticalBelow`, a rejected key (`ops.status.auth`) or a 402 (`ops.status.billing`) | `critical` |
| A balance below `warnBelow`, or a reading that needs a person, such as a locked server | `warning` |
| A timeout or another failed read | `info` for 2 runs, then `warning` |

The [Ops](ops.md#choosing-the-probes) page lists the probes. The status app adds probes for
`anthropic`, `backblaze`, `capsolver`, `2captcha`, `anticaptcha`, `smspool`, `grizzlysms`, `neon`,
`resend`, `fal`, `higgsfield`, `textverified` and `voidmob`.

### Floors and Intervals {#floors-and-intervals}

Each probe entry takes two floors in major units and an interval:

```ts
ops: {
  status: {
    drivers: {
      bunny: { apiKey: process.env['BUNNY_API_KEY'] ?? '', warnBelow: 50, criticalBelow: 10, intervalMs: 1_800_000 },
    },
  },
},
```

`intervalMs` defaults to 15 minutes and is at least 5 minutes. `minBalance` is the older name of
`warnBelow`. `/sweep` probes every account at once, past its interval.

### Finding the Accounts {#finding-the-accounts}

The status app builds a probe account for each supplier driver that the project config already
sets, such as a `runpod` driver of `gpu` or a DeepSeek profile of `llm`. The account reads the key
that the module already has, so no key gets a second copy. List the accounts:

```bash
lw ops status --discover
```

```
runpod/gpu  gpu.fleet.drivers.runpod  RUNPOD_API_KEY  probe
deepseek/llm  llm.profiles.deepseek  LLM_DEEPSEEK_API_KEY (secrets store)  probe
```

Each line names the account, its source, the env keys it reads and its state. No line holds a
value. An entry of `ops.status.accounts` with the same name wins, and `opsStatus.skip` lists the
accounts not to probe. `opsStatus.discover: false` turns discovery off.

### Writing a Probe or a Source {#writing-a-probe-or-a-source}

`lw make:status-probe` writes a probe of the project, its unit test and a starter fixture:

```bash
lw make:status-probe acme
```

The probe is `apps/status/src/status/acme.probe.mts`:

```ts
import { z } from '@launchwrighthq/kernel';
import { balanceReading, money, readBody, requestJson } from '@launchwrighthq/ops';
import { defineStatusProbe } from '@launchwrighthq/ops/status';

export default defineStatusProbe({
  name: 'acme',
  capabilities: ['auth', 'balance'],
  config: z.strictObject({ apiKey: z.string().min(1), minBalance: z.number().default(10) }),
  async probe(cfg, ctx) {
    const { body } = await requestJson(ctx.fetch, 'status', 'acme', { url: 'https://api.acme.example/v1/account', headers: { authorization: `Bearer ${cfg.apiKey}` } });
    const { balance } = readBody(z.object({ balance: z.number() }), body, 'status', 'acme', 'account');
    return balanceReading(money(balance, 'USD'), cfg.minBalance);
  },
});
```

`ops.status.drivers.acme` holds its config. Replace the starter answers of
`apps/status/fixtures/acme/answers.json` with recorded answers of the supplier.

A source is a file `<name>.source.mts` with `defineStatusSource({ name, schedule, run })`. The
queue scheduler runs it on its cron under a leader lock, and `run` returns events:

```ts
import { defineStatusSource, type SourceEvent } from '@launchwrighthq/ops/status';

export default defineStatusSource({
  name: 'feeds',
  schedule: '*/10 * * * *',
  async run({ now }) {
    const late = await lateFeeds(now);
    return late.map((feed): SourceEvent => ({ key: `feeds.${feed.id}`, severity: 'warning', state: 'firing', title: `${feed.title} has no episode for 7 days` }));
  },
});
```

`lateFeeds` stands for a query of the project.

## Watching Uptime {#watching-uptime}

A target is a name, a URL, an expected status (default 200) and an optional body text. The Worker
checks the `health` URL of each `verify` step of `deploy/environments.toml` as `<app>-<env>`, and
each entry of `opsStatus.uptime.targets`:

```ts
opsStatus: {
  ...statusAppConfig(process.env),
  uptime: { targets: [{ name: 'site', url: 'https://podcasts.example.com/', body: 'Podcasts' }] },
},
```

Every minute the Worker fetches each target with a 10 s timeout and posts one signed batch to the
status app. On a failed result, the status app fetches the target once itself. A target turns
`down` after 2 minutes in a row where the Worker and the app both fail (`confirmations`), and `up`
after 2 minutes that pass. A failure that only the Worker sees is the `info` event
`uptime.<name>.edge`.

The watch goes both ways. No batch for 5 minutes (`opsStatus.uptime.silentMs`) raises the
`critical` event `uptime.edge.silent`. The Worker checks `GET /health` of the status app, and after
3 failed minutes in a row it posts one message straight to the home chat. It posts one recovery
message when the app answers again. Both messages use the layout of the status app, with the head
lines `🔴 CRITICAL #statusapp` and `✅ RESOLVED #statusapp`. Their last line says that the edge
Worker sent them.

### Deploying the Worker {#deploying-the-worker}

The project needs the `edge` module with a Cloudflare account. Check the plan, then deploy:

```bash
lw --env production ops status edge deploy --dry-run
lw --env production ops status edge deploy
```

The Worker is `<project>-status`, for example `podcasts-status`. The deploy sets the secrets
`STATUS_EDGE_SECRET`, `STATUS_BOT_TOKEN` and `STATUS_HOME_CHAT_ID` from the env file, the URL of the
status app (`--app-url`, else `opsStatus.appUrl`), the targets, the cron `* * * * *` and a Workers
KV namespace. The dry run prints each secret as `set` or `MISSING`, never a value. A missing value
fails the deploy with exit 1. `lw ops status edge build` writes the bundle only.

The cron trigger needs a `workers.dev` subdomain on the Cloudflare account. A new account has none,
and Cloudflare then refuses the trigger with 403, code 10063. The deploy checks the subdomain
before it uploads anything, and without one it exits 1 with the fix. Create the subdomain once in
the Cloudflare dashboard (Workers & Pages), or with `PUT /accounts/{id}/workers/subdomain`. The dry
run prints a line that names this need.

## Relaying Alert Mail {#relaying-alert-mail}

Set the alert address, such as `alerts@alerts.podcasts.example.com`, in `opsStatus.mail.address`.
`lw ops status edge deploy` then writes the Cloudflare Email Routing rule that sends it to the
Worker. Email Routing must be on for the zone, and the Cloudflare token needs Zone Read and Email
Routing Rules Edit. The Worker turns each mail into text, keeps each link, and posts it to the
status app. The mail rules then set its severity.

When the status app does not answer, the Worker posts the mail straight to the home chat with the
head line `🟠 WARNING #mail`, the subject in bold, the sender and the text in an expandable quote. When Telegram fails too, the Worker rejects the mail, and the sender gets a bounce.

A mailbox that cannot route to the Worker uses a pull. Set the `jmap` inbox driver, for a Fastmail
mailbox for example:

```ts
opsStatus: {
  ...statusAppConfig(process.env),
  mail: { since: '2026-12-01', inbox: { driver: 'jmap', token: process.env['STATUS_JMAP_TOKEN'] ?? '' } },
},
```

Every minute the status app reads at most 15 unread mails since `mail.since`, oldest first, posts
each, then marks it read. A mail that arrives by push and by pull goes out once.

## Taking Alertmanager Alerts {#taking-alertmanager-alerts}

Give the status app its URL and the bearer token of the webhook:

```ts
opsStatus: {
  ...statusAppConfig(process.env),
  alertmanager: { token: { secret: 'STATUS_ALERTMANAGER_TOKEN' } },
},
```

With `appUrl` and `alertmanager.token` set, `lw monitoring render` adds the receiver `status` and
sends every alert to it, resolved ones too. See [The Status App Receiver](monitoring.md#the-status-app-receiver).
Each alert becomes an event with the key `alertmanager.<alertname>{<labels>}` and the severity of
its `severity` label. A resolved alert edits its firing message. The `Watchdog` alert always fires.
No `Watchdog` for 10 minutes raises `alertmanager.watchdog.silent`: the monitoring stack, or its
path to the status app, is down.

## Alerts from Other Apps {#alerts-from-other-apps}

The `podcasts` API raises an alert with `OPS_ALERTS.raise()`. To send it to the status app, load
`opsStatusSinkProvider` in the API and set the sink:

```ts
ops: {
  alerts: { default: 'status' },
},
```

Each raise becomes the queue job `ops.status.event`, and `clear(key)` becomes a `resolved` event.
Only the status app runs that job, so give the kind a lane that only the workers of the status app
take, for example a lane `status` with the pattern `ops.status.*`. See
[Lanes](../digging-deeper/queues.md#lanes).

## Testing {#testing}

Synthetic tests need no Telegram, no Cloudflare and no supplier. The playground runs the status
app of `apps/status` against a fake Bot API on one database with the API app. `statusContract` of
`@launchwrighthq/ops/testing` checks a probe against recorded answers, and the test that
`lw make:status-probe` writes runs it:

```ts
import { runContract } from '@launchwrighthq/kernel/testing';
import { ProjectStatusProbe } from '@launchwrighthq/ops/status';
import { readFixture, replay, statusContract } from '@launchwrighthq/ops/testing';
import acmeProbe from '../../../src/status/acme.probe.mts';

const fixture = readFixture(new URL('../../../fixtures/acme/answers.json', import.meta.url));
const answers = replay(fixture);
const healthy = fixture.expected?.['healthy'] as { balance: { minor: number; currency: string } };

runContract(
  statusContract({ arrange: (_probe, scenario) => answers.use(scenario), healthy }),
  () => new ProjectStatusProbe(acmeProbe, fixture.config, { fetch: answers.fetch }),
);
```

`inboxContract` checks an inbox driver, and the `fake` inbox driver gives mail without a mailbox.

## Reference {#reference}

- [Module ops](../reference/modules/ops.md): the config keys, the env keys and the commands.
- [Driver kind status](../reference/drivers/ops-status.md) and [alerts](../reference/drivers/ops-alerts.md): the probe and sink contracts.
- [Ops](ops.md): the probes, the cost report and the alert relay.
- [Monitoring](monitoring.md): the stack that sends its alerts to the status app.
- [Edge](edge.md): the Cloudflare account and the Worker handlers.
