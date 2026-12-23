---
title: Notifications
sources:
  - modules/notify/README.md
  - modules/notify/module.toml
  - modules/notify/env.toml
  - modules/notify/ts/src/config.mts
  - modules/notify/ts/src/tokens.mts
  - modules/notify/ts/src/provider.mts
  - modules/notify/ts/src/events.mts
  - modules/notify/ts/src/services/notify.mts
  - modules/notify/ts/src/services/notify-deps.mts
  - modules/notify/ts/src/services/routing.mts
  - modules/notify/ts/src/services/sending.mts
  - modules/notify/ts/src/services/delivery-writer.mts
  - modules/notify/ts/src/services/digest.mts
  - modules/notify/ts/src/services/tracking.mts
  - modules/notify/ts/src/services/catalog.mts
  - modules/notify/ts/src/services/channels.mts
  - modules/notify/ts/src/services/preferences.mts
  - modules/notify/ts/src/services/inbox.mts
  - modules/notify/ts/src/services/mutes.mts
  - modules/notify/ts/src/services/subscriptions.mts
  - modules/notify/ts/src/drivers/channel/contract.mts
  - modules/notify/ts/src/drivers/channel/fake.mts
  - modules/notify/ts/src/drivers/channel/telegram.mts
  - modules/notify/ts/src/testing/index.mts
synced:
  commit: 2f1370342
  hash: sha256:2a9e2d4b7b78f0e4693864b62ca607bd5cf48e7ffda89c147fd80e08e7c91c94
---

# Notifications

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
  - [Channels](#channels)
- [Defining a Notification](#defining-a-notification)
  - [Renderers](#renderers)
  - [Definition Options](#definition-options)
- [Sending a Notification](#sending-a-notification)
  - [Recipients](#recipients)
  - [How a Notification Goes Out](#how-a-notification-goes-out)
- [Preferences and Quiet Windows](#preferences-and-quiet-windows)
  - [Switches](#switches)
  - [Mutes](#mutes)
  - [Digests](#digests)
- [Automatic Notifications](#automatic-notifications)
- [Unsubscribe Links](#unsubscribe-links)
- [The In-App Inbox and Push](#the-in-app-inbox-and-push)
- [Failed Deliveries](#failed-deliveries)
- [Adding a Channel](#adding-a-channel)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A notification tells a user that something happened, on the channel that the user prefers:
Telegram, email, web push, mobile push, SMS, Slack, Discord or an inbox in your app. The `notify`
module gives each notification type one definition and one renderer per channel. A user can set
the mode of each type and channel, a quiet window and hourly or daily digests. Delivery runs
through the queue, in the transaction of your state change. This page sends a "new episode"
notification to the followers of a show in the `podcasts` project.

## Adding the Module {#adding-the-module}

```bash
lw add notify
```

`lw add` adds the modules that `notify` requires: `kernel`, `db`, `http`, `i18n`, `mail`, `queue`
and `rbac`. It merges the env keys of the module into `env.toml`: `TELEGRAM_BOT_TOKEN`,
`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `EXPO_ACCESS_TOKEN`, `TWILIO_ACCOUNT_SID`,
`TWILIO_AUTH_TOKEN`, `SLACK_WEBHOOK_URL`, `DISCORD_WEBHOOK_URL` and `NOTIFY_UNSUBSCRIBE_SECRET`.
Remove the keys of a channel that you do not use. Run `lw db schema`, `lw db diff notify` and
`lw db migrate` to create the tables.

The module also adds the permissions `notify.read` and `notify.send`, and the jobs `notify.route`,
`notify.deliver`, `notify.digest_hourly`, `notify.digest_daily`, `notify.retention` and
`notify.push_receipts`. Run a
worker, as [Queues](queues.md#running-the-worker) shows, or no notification leaves the database.

## Configuration {#configuration}

The config section is `notify`. `drivers.<channel>` holds the config of each channel. The channel
name is the driver name. The `podcasts` project sends to Telegram and to the inbox of the app:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    db: {},
    queue: {},
    notify: {
      drivers: { telegram: { botToken: process.env['TELEGRAM_BOT_TOKEN'] }, 'in-app': {} },
      defaultLocale: 'en',
      defaultTimezone: 'Europe/Berlin',
      unsubscribe: { secret: process.env['NOTIFY_UNSUBSCRIBE_SECRET'], baseUrl: 'https://podcasts.example' },
    },
  },
});
```

Boot builds each configured channel and each channel that a definition names. It fails with
`BootError` that names the key in these cases:

- A channel key is missing, for example `notify.drivers.telegram.botToken`.
- No driver provides a channel (`notify.channel.unknown`).
- The `email` channel is used and the `mail` module is absent (`notify.channel.mail`).
- A definition names a permission that no module registers (`notify.permission.unknown`).

### Channels {#channels}

| Channel | Address | Notes |
|---|---|---|
| `telegram` | chat id, `@channel` or `bot:<bot id>:<chat id>` | Bot API `sendMessage`, `sendPhoto`, `sendVideo` and `sendAnimation` through `@launchwrighthq/telegram`. 29 messages per second per bot (`perSecond`). A blocked chat is gone. |
| `email` | email address | Through `MAIL`. A mail template renders in the locale of the recipient. The subject is cut to `subjectMax` characters of the channel config (default 120). |
| `webpush` | subscription JSON | VAPID keys. A 404 or 410 means the subscription is gone. `providerOptions.webpush.topic` sets the `Topic` header, so an offline device gets only the newest message of the topic. |
| `expo` | Expo push token | Push tickets, and receipts with `notify.receipts.enabled`. `DeviceNotRegistered` is gone. |
| `sms` | E.164 number | Twilio Messages API. |
| `slack` | webhook URL or `default` | Incoming webhook. |
| `discord` | webhook URL or `default` | `allowed_mentions` is empty. |
| `in-app` | the user id | One row per delivery in `notify_inbox`. |
| `log` | any | One `notify.sent` log line. The default channel. |
| `fake` | any | Tests. Keeps each send in `sent`. |

The `telegram` channel needs the package `@launchwrighthq/telegram`. Without it, each send fails
with `notify.channel.peer`. A message whose `data.sender` names a lease of the managed bot manager
goes out through the bot of that lease, and a 429 pauses that bot. A campaign of `broadcasts` sets
it, as [Sending Through One Bot](broadcasts.md#sending-through-one-bot) shows. Without the
`telegram` module, such a message fails with `telegram no_sender`.

An app with several bots gives the address `telegramBotAddress(botId, chatId)` in its resolver. The
message then goes out through that bot of `TELEGRAM_BOTS`. The bot must be active and belong to the
tenant of the notification, else the row fails with `telegram unknown_bot`.

Every HTTP channel refuses
private addresses and does not follow redirects, so a token in a URL never reaches another host.
See the [driver page](../reference/drivers/notify-channel.md) for the config keys of each channel.

## Defining a Notification {#defining-a-notification}

`defineNotification` gives a type its payload schema, its renderers and its default modes. A type
name is `<module>.<name>`:

```ts
import { z } from '@launchwrighthq/kernel';
import { defineNotification } from '@launchwrighthq/notify';

export const newEpisode = defineNotification({
  type: 'podcasts.new_episode',
  schema: z.object({ showId: z.string(), episodeId: z.string(), title: z.string() }),
  channels: {
    telegram: (p) => ({
      text: `New episode: ${p.title}`,
      action: { label: 'Listen', url: `https://podcasts.example/episodes/${p.episodeId}` },
    }),
    'in-app': (p) => ({
      title: 'New episode',
      text: p.title,
      action: { label: 'Listen', url: `/episodes/${p.episodeId}` },
    }),
  },
  defaults: { telegram: 'instant' },
  digestible: true,
  dedupSubject: (p) => p.episodeId,
});
```

Register the definition in the `register()` of a provider of your project:

```ts
register(app) {
  app.get(NOTIFY).register(newEpisode);
},
```

`register` throws `notify.definition.invalid` for a bad definition and `notify.type.exists` for a
second definition of one type.

### Renderers {#renderers}

A renderer is `(payload, ctx) => Rendered | null`. Null sends nothing, for a message that is no longer
true at the send time: the row ends in the state `skipped`, and a digest leaves the item out. The module renders at send time, so a copy fix
reaches the rows that still wait. `ctx` has `locale`, `userId`, `tenantId`, `channel`,
`t(key, values)` for translated text, `track(url)` for a link with the open mark, and
`unsubscribeUrl` when the type has one. `Rendered` has these fields:

| Field | Meaning |
|---|---|
| `text` | Required. The plain text. |
| `title` | A heading, for channels that show one. |
| `html` | A rich body, for channels that take it. |
| `action` | `{ label, url }`: one button. The URL is `http:` or `https:`, or a path such as `/a`. Any other link fails the row with `notify.render.invalid`. |
| `template` | `{ id, vars }`: a mail template, for the `email` channel. |
| `media` | `{ kind, url }` or `{ kind, fileId }`: a `photo`, a `video` or an `animation`. The `telegram` channel sends it with the text as the caption, and as a link preview when Telegram refuses the URL. Another channel fails the row with `notify.channel.media`. |
| `data`, `providerOptions` | Extra data, and options for one driver. |

The payload is stored as JSON. The schema must accept the JSON form of the payload, so use
`z.coerce.date()` for a date.

### Definition Options {#definition-options}

| Option | Meaning |
|---|---|
| `defaults` | The mode of each channel: `off`, `instant`, `hourly` or `daily`. A channel without an entry is `instant`. |
| `digestible` | `false` makes `hourly` and `daily` send at once. |
| `dedupSubject` | The id that the notification is about, for the dedupe key. |
| `permission` | A leaf that each recipient must hold. Users without it are dropped. |
| `urgent` | `true` sends inside a quiet window. |
| `quiet` | `'delay'` (the default) waits for the end of a quiet window. `'drop'` sends nothing inside the window. |
| `namespaces` | The i18n namespaces that `ctx.t` loads. |
| `source` | `'auto'` marks a message that no user action sent. See [Automatic Notifications](#automatic-notifications). |
| `conversion` | `{ event, withinHours, subject? }`: the action that the message asks for. `subject(payload)` names what it is about. |

## Sending a Notification {#sending-a-notification}

`notify(type, payload, recipients, options)` requests a notification. It checks the type
(`notify.type.unknown`), the payload (`notify.payload.invalid`) and the recipients
(`notify.recipient.invalid`). It dispatches one `notify.route` job in `options.tx`, so the
notification exists only when your transaction commits. It returns the request id, or `null` for
no recipients. `options.channels` limits this notification to some channels of the type. The
preferences of each user still apply:

```ts
import { NOTIFY } from '@launchwrighthq/notify';

await db.transaction(async (tx) => {
  await episodes.publish(tx, episodeId);
  await app.get(NOTIFY).notify(newEpisode, { showId, episodeId, title }, followerIds, { tx, tenantId });
});
```

### Recipients {#recipients}

`recipients` is a list of user ids, or profiles with inline addresses:
`[{ userId: 'ops', addresses: { slack: ['default'] } }]`. The token `RECIPIENTS` gives the
resolver that finds the locale, the time zone and the addresses of each user. The default
resolver knows no addresses. The `auth` module adds the email and Telegram addresses of a user at
boot. Push addresses come from `subscriptions.subscribe(userId, channel, device)`. Join your own
resolver with `combineResolvers(a, b)`.

### How a Notification Goes Out {#how-a-notification-goes-out}

1. `notify()` dispatches the `notify.route` job in your transaction.
2. `notify.route` asks `RECIPIENTS` for each user, drops the users without the `permission`, and
   finds the mode of each user and channel: the row of `notify_preferences` in the tenant of the
   job, else the default of the definition. The mode `off` sends nothing.
3. The dedupe key is `<type>:<dedupSubject>:<user>:<channel>`. A second key inside
   `dedupeWindowMs` (24 hours) is dropped.
4. `hourly` and `daily` of a digestible type write a row to `notify_digest_items`. Every other mode
   writes one `notify_deliveries` row per address, and one `notify.deliver` job in the same
   transaction.
5. `notify.deliver` claims the row, checks the send budget, renders and sends. The result of the
   channel decides the next step. See [Failed Deliveries](#failed-deliveries).

Each read of steps 2 to 4 covers every recipient of the job at once. The permissions come from
`RbacService.permissionsOfMany`, and the time zones from `NOTIFY_ACCOUNTS.timezonesOf`. So the count
of statements of one route does not grow with the recipients.

## Preferences and Quiet Windows {#preferences-and-quiet-windows}

A user changes the mode of each type and channel. A preference row belongs to one tenant, one
user, one type and one channel. A `null` tenant (a system notification) uses the rows of the
default tenant:

```ts
const notify = app.get(NOTIFY);

await notify.preferences.set(userId, tenantId, 'podcasts.new_episode', 'telegram', 'daily');
await notify.preferences.reset(userId, tenantId, 'podcasts.new_episode', 'telegram');
const cells = await notify.preferences.matrix(userId, tenantId);
```

A quiet window is the sleep time of the user, in local time. A start after the end spans midnight.
A delivery inside the window waits until the window ends. The notification is delayed, never
dropped, unless its definition sets `quiet: 'drop'`. An `urgent` type and the channels in `quiet.exempt` (`in-app` and `log`) send at once:

```ts
await notify.quiet.set(userId, { timezone: 'Europe/Berlin', start: '22:00', end: '07:00' });
```

A quiet window has no tenant. It applies in each tenant of the user.

Each `set` emits `preferenceChanged`, and a `reset` that deletes a row emits it with mode `null`.
`quiet.set` and a `quiet.clear` that deletes a row emit `quietWindowChanged`. A device emits
`subscriptionSaved` when it is added or refreshed, and `subscriptionRemoved` when it goes. No
payload holds the device address. [Events](events.md#the-event-register) lists the payloads.

### Switches {#switches}

The value `*` stands for every type or every channel. A user turns a whole channel off, or one type
off everywhere:

```ts
await notify.preferences.set(userId, tenantId, '*', 'telegram', 'off');
await notify.preferences.set(userId, tenantId, 'podcasts.new_episode', '*', 'off');
```

A switch deletes the single choices that it covers, except those that are `off`. So an unsubscribe
from a mail stays when the user turns the channel on again. A single choice that the user makes later
wins over the switch. Of two switches, `off` wins, then the switch of the type. A switch also covers an
`urgent` type, so tell the user what a channel switch stops. `PUT /v1/notifications/preferences` takes
`*`, and `GET` gives the `switches` next to the `cells`.

### Mutes {#mutes}

`mutes.add(userId, type, { subject, until })` stops a type for a user, or one subject of it (the
`dedupSubject` of the payload), until a date or for good. Routing skips a muted recipient:

```ts
await notify.mutes.add(userId, 'podcasts.new_episode', { subject: 'ep-42', until: new Date('2026-12-01') });
```

Each `add` emits `muteSaved`, and a `remove` that deletes a row emits `muteRemoved`.

### Digests {#digests}

A digestible type with the mode `hourly` or `daily` joins a group of the user, tenant, channel
and address. `notify.digest_hourly` sends each hourly group in the hour after its first item.
`notify.digest_daily` runs each hour and sends each daily group at `digest.dailyHour` (9) in the
local time of the recipient. One digest is one delivery with at most `digest.maxItems` (50) items.
`setDigestRenderer(fn)` replaces the default message, which has a count title and one line per
item. A digest inside a quiet window waits for a later sweep.

## Automatic Notifications {#automatic-notifications}

A type with `source: 'auto'` is a message that no user action sent, such as a reminder. Routing
plans its time in the time zone of the reader:

1. The send window: a time outside `sendWindow.startHour` to `sendWindow.endHour` (09:00 to 23:00)
   moves to the next start.
2. The cap across automatic types, per user: at most `cap.maxPerDay` (2) in any 24 hours, and
   `cap.minGapHours` (4) apart. A third message of one day waits for the next day.
3. The quiet window of the user.

`cap: false` and `sendWindow: false` on the definition let one type skip the cap or the window.
The time zone comes from the `notify()` call, then `NOTIFY_ACCOUNTS.timezonesOf`, then the profile
of the resolver, then the quiet window, then `defaultTimezone`. A project that binds
`NOTIFY_ACCOUNTS` itself implements `timezonesOf(tenantId, userIds)`, which returns a map of user id
to time zone.

## Unsubscribe Links {#unsubscribe-links}

With `unsubscribe.secret` (32 characters or more) and `unsubscribe.baseUrl`, a type with
`unsubscribe` set (the default for `auto`) gets `ctx.unsubscribeUrl`:
`<baseUrl>/v1/unsubscribe/<token>`. The token holds the user, the tenant and the type, signed with
HMAC-SHA256. No row is stored. The `email` channel sends the link as `List-Unsubscribe` with
one-click support. A `GET` of the link shows the type and stops nothing, so a mail scanner that
opens it does no harm. A `POST` turns off every channel of the type for the user.

> [!WARNING]
> Boot fails with `notify.unsubscribe.config` when a type has the `email` channel and
> `unsubscribe`, and `unsubscribe.secret` or `unsubscribe.baseUrl` is not set. Without the link,
> the `mail` module treats the message as transactional and sends it past an unsubscribe.

## The In-App Inbox and Push {#the-in-app-inbox-and-push}

The `in-app` channel writes the inbox of a user. Read it with the service, or through the routes
that `notifyRoutes(app)` mounts under `/v1/notifications`:

```ts
const items = await notify.inbox.list(userId, { unread: true });
const unread = await notify.inbox.unreadCount(userId);
await notify.inbox.markRead(userId);
```

A browser that holds several accounts keeps one push subscription per user with config
`subscriptions.owners: 'many'`. `GET /v1/notifications/devices?current=<endpoint>` marks the
subscription of the calling browser with `current`, and each subscription has the `label` of its
device. `DELETE /v1/notifications/push-subscriptions/:id` removes one subscription of the user.
`DELETE /v1/notifications/push-subscriptions/visitor` removes one of a visitor before sign-in.

An Expo token carries no proof of the device. Send `installSecret` with it, a random value that the app
keeps, as [Install and Push Prompts](../clients-ui/client-apps.md#install-and-push-prompts) shows. The
token then moves to the next user of the same install. Without the secret, or with another one, the
save gives 409 `notify.subscription.taken`. When a device moves to another user, the messages that
still wait for the first user on that device are dropped.

Set `notify.receipts.enabled` to read the Expo receipts. The job `notify.push_receipts` runs every 15
minutes, writes the error of a refused message to its delivery row, and deletes the subscription of a
removed app. A token that the app saved again after the send stays.

The routes cover the inbox, a live stream of unread counts, preferences, quiet windows, mutes, push
subscriptions, the push prompt report and the open tracking route. The client reports the answer
of the browser to the push prompt with `POST /v1/notifications/push-prompt` (a session) or
`POST /v1/notifications/push-prompt/visitor` (a visitor). The table `notify.push_prompts` keeps the
latest outcome per device: `asked`, `granted` or `denied`. A user reads and changes only their own rows. Each poll
of the stream (`stream.pollMs`) reads only the items after the last one it sent, and counts the
unread items only when a new item arrives. A read on another tab shows in the count at the next
new item or the next stream. Config
`routes.disable` turns off routes by id. `@launchwrighthq/notify/ui` holds a browser client, and
`/ui/solid` and `/ui/react` hold a bell, a panel and a preferences matrix on the UI kit.

Each delivery row has an open mark. `ctx.track(url)` adds it to a link as `lw_n`. The client sends
the mark to `POST /v1/notifications/opened`. `convert(userId, event)` marks the newest sent
delivery of a type with a `conversion` as converted. With `conversion.subject`,
`convert(userId, event, at, { subject })` marks only a delivery about that subject. And `rates({ tenantId, from, to })` gives the
open and conversion rates of each type. `figures({ tenantId, from, to })` gives the sent, opened,
converted and failed counts over every type. The console route `GET /notifications/figures` gives
them for the last 30 days and the 30 days before, and the Notifications page shows the change.

## Failed Deliveries {#failed-deliveries}

A channel returns one of five results from `send`:

| Result | Next step |
|---|---|
| `{ ok: true, id? }` | The row is `sent`. `provider_id` holds the id. |
| `{ retry: ms, reason }` | The row waits `ms`, or the backoff when `ms` is `null`. After `maxAttempts` (8) the row is `failed`. |
| `{ retry: ms, reason, paused: true }` | The provider holds the sends, such as a Telegram 429. The row waits `ms`, and no attempt counts. |
| `{ permanent: reason }` | The row is `failed`. |
| `{ permanent: reason, gone: true }` | The row is `failed`. A push address is deleted, and the event `notify.address_gone` goes to the outbox. |

A reason holds a status and a provider code. It never holds the address, the text or a secret.
A reason of the `telegram` channel is `no answer` or `HTTP <status> <class>`, for example
`HTTP 200 unknown`.

The send budget is `budget.limit` sends per user and channel in `budget.windowMs` (20 per minute).
Over the budget, the row waits until the oldest send leaves the window. The count runs under an
advisory lock on the user and channel. It counts the sent rows and the claimed rows: a claim sets
`sent_at` on the pending row before the channel call, so a pending row with `sent_at` is in flight.
Two workers never pass the budget. Listen for `addressGone`
as [Events](events.md) shows, to clean up your own address data.

## Adding a Channel {#adding-a-channel}

A channel is a driver that implements `Channel`. Register it in the `register()` of a provider.
The channel name is the driver name:

```ts
app.get(NOTIFY).channels.extend('whatsapp', (cfg) => new WhatsAppChannel(cfg));
```

Run the contract suite on it with `channelContract` from `@launchwrighthq/notify/testing`.

## Testing {#testing}

A test runs the whole path on PGlite: the notification, the route job, the delivery job and the
channel. The `fake` channel under the name `telegram` keeps each send in `sent`.
`FakeRecipientResolver` gives the addresses. `worker.runOnce()` runs the due jobs:

```ts
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { createApp, provider } from '@launchwrighthq/kernel';
import { QUEUE, queueProvider } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { NOTIFY, notifyProvider, RECIPIENTS } from '@launchwrighthq/notify';
import { createNotifyTables, FakeChannel, FakeRecipientResolver } from '@launchwrighthq/notify/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { newEpisode } from '../src/notifications.mts';

const telegram = new FakeChannel({}, 'telegram');
const resolver = new FakeRecipientResolver([{ userId: 'u1', locale: 'en', addresses: { telegram: ['1001'] } }]);

const podcasts = provider({
  name: 'podcasts',
  requires: ['notify'],
  register(app) {
    app.get(NOTIFY).channels.extend('telegram', () => telegram);
    app.get(NOTIFY).register(newEpisode);
    app.singleton(RECIPIENTS, () => resolver);
  },
});

const app = createApp({
  providers: [dbProvider, queueProvider, rbacProvider, notifyProvider, podcasts],
  config: {
    db: { driver: 'pglite' },
    queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
    notify: { digest: { enabled: false } },
  },
});

afterEach(async () => {
  telegram.clear();
  await app.shutdown();
});

describe('new episode notification', () => {
  it('sends to the follower after the transaction commits', async () => {
    await app.boot();
    const db = app.get(DB);
    await createQueueTables(db);
    await createTables(db, [roles, rolePermissions, userRoles]);
    await createNotifyTables(db);
    const worker = app.get(QUEUE).worker({ scheduler: false });

    await db.transaction(async (tx) => {
      await app.get(NOTIFY).notify(newEpisode, { showId: 's1', episodeId: 'ep-42', title: 'Episode 42' }, ['u1'], { tx });
    });
    expect(telegram.sent).toHaveLength(0);

    for (let i = 0; i < 20 && (await worker.runOnce()) > 0; i++);

    expect(telegram.last().message.text).toBe('New episode: Episode 42');
    expect(telegram.last().recipient).toMatchObject({ userId: 'u1', address: '1001' });
  });
});
```

Nothing is sent before the worker runs, so the first `expect` holds. A rollback of the
transaction leaves no job and sends nothing. `FakeChannel.respond(...results)` sets the next
results, so a test can check the retry and the `gone` paths.

The writes of `Inbox`, `Mutes`, `Subscriptions` and `DeliveryTracking` take an optional `{ tx }` and
then run in the transaction of the caller. See [Joining a
Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module notify](../reference/modules/notify.md): every config key, export and route.
- [Driver kind channel](../reference/drivers/notify-channel.md): the channel contract.
- [Queues](queues.md): the jobs and the worker behind delivery.
- [Mail](mail.md): the transport behind the `email` channel.
- [Broadcasts](broadcasts.md): one message to a whole audience on these channels.
