# notify

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/notify` sends notifications. Each notification type has one definition with a
payload schema and one renderer per channel. A user can change the mode of each type and channel,
set a quiet window, and get hourly or daily digests. Delivery runs through the queue, in the
caller's transaction. Spec section 2.11.5 describes it. The module is TS only.

## What it gives

| Part | Exports |
|---|---|
| Catalog | `defineNotification`, `NotificationDefinition`, `RenderContext`, `NotificationCatalog`, `DIGEST_TYPE` |
| Service | token `NOTIFY`, `NotifyService` with `register`, `notify`, `route`, `deliver`, `sweep`, `setDigestRenderer`, `opened`, `convert`, `rates`, `prune`, `readReceipts`, `unsubscribe`, `unsubscribeUrl`, and `preferences`, `quiet`, `subscriptions`, `inbox` (with `page`, `get`), `deliveries` (`list`), `mutes`, `channels`. `new NotifyService(config, notifyDeps(container, channels))`: the deps object names what the service reads from the app. |
| Routes | `notifyRoutes(app)`, `notifyRouteTable`: `/v1/notifications/*` and `/v1/unsubscribe/:token` |
| Accounts | token `NOTIFY_ACCOUNTS` (`NotifyAccounts`: `timezoneOf`, `devices`, `visitorOf`), `notifyFoldHook`, type `auth.new-device` (`NEW_DEVICE_TYPE`, `newDeviceNotification`) |
| Planning | `windowStart`, `capSlot`, `unsubscribeToken`, `readUnsubscribeToken` |
| Channels | `Channel`, `ChannelResult`, `Rendered`, `ChannelMessage`, `ChannelManager`; drivers `TelegramChannel`, `EmailChannel`, `WebPushChannel`, `ExpoChannel`, `SmsChannel`, `SlackChannel`, `DiscordChannel`, `InAppChannel`, `LogChannel`, `FakeChannel` |
| Recipients | token `RECIPIENTS`, `RecipientResolver`, `RecipientProfile`, `combineResolvers`, `noAddresses` |
| Jobs | `notify.route` (`routeJob`), `notify.deliver` (`deliverJob`), `notify.digest_hourly`, `notify.digest_daily`, `notify.retention` (`retentionJob`), `notify.push_receipts` (`receiptsJob`) |
| Events | `addressGone` (`notify.address_gone`), written to the outbox in the transaction of the send. `preferenceChanged`, `quietWindowChanged`, `muteSaved`, `muteRemoved`, `subscriptionSaved` and `subscriptionRemoved`, emitted through the kernel event bus after the change. A remove or a reset emits only when a row went. `contracts/events/notify.json` lists them. No payload holds a delivery address. |
| Tables | `notify_preferences`, `notify_quiet_windows`, `notify_subscriptions`, `notify_deliveries`, `notify_digest_items`, `notify_inbox`, `notify_mutes`; also `@launchwrighthq/notify/schema` |
| Permissions | `notify.read`, `notify.send` |
| Provider | `notifyProvider`, config schema `notifyConfig` |
| Screens | `@launchwrighthq/notify/ui`, `/ui/solid`, `/ui/react` (see Screens) |
| Testing | `@launchwrighthq/notify/testing`: `channelContract`, `FakeChannel`, `FakeRecipientResolver`, `createNotifyTables` |

The provider requires `db`, `queue` and `rbac`. The `email` channel also needs `mail`. `ctx.t` in a
renderer needs `i18n`.

## Definitions

```ts
defineNotification({
  type: 'billing.invoice_paid',               // <module>.<name>, dotted snake case
  schema: z.object({ invoiceId: z.string(), amount: z.number() }),
  channels: { telegram: render, email: render, 'in-app': render },
  defaults: { telegram: 'instant', email: 'daily' },   // a channel without an entry is instant
  digestible: true,                           // false: hourly and daily send at once
  dedupSubject: (p) => p.invoiceId,           // optional: the id the notification is about
  permission: 'billing.read',                 // optional: each recipient must hold it
  urgent: false,                              // optional: true sends inside a quiet window
  quiet: 'delay',                             // optional: 'drop' writes no row inside a quiet window
  namespaces: ['billing'],                    // optional: i18n namespaces for ctx.t
  source: 'instant',                          // optional: 'auto' obeys the send window and the cap
  cap: true,                                  // optional: false lets an 'auto' type skip the cap
  sendWindow: true,                           // optional: false lets an 'auto' type skip the window
  unsubscribe: false,                         // optional: default true for 'auto'
  conversion: { event: 'purchase', withinHours: 24, subject: (p) => p.invoiceId }, // optional: what the message asks for
});
```

A type name is `<module>.<name>`, each part in snake case or kebab case.

A renderer is `(payload, ctx) => Rendered | null`. Null sends nothing: the row ends in state `skipped`,
gives back its send budget and does not count in the cap. Use it for a message that is no longer true
at the send time. A digest leaves such an item out. `ctx` has `locale`, `userId`, `tenantId`, `channel` and
`t(key, values)`, `track(url)` (the link with the open mark) and `unsubscribeUrl` (when the type has
one). `Rendered` has `text` (always), and `title`, `html`, `action { label, url }`,
`template { id, vars }` (a mail template), `media { kind, url | fileId }`, `data` and
`providerOptions`. Each driver uses the fields it can show. `media` is a `photo`, a `video` or an
`animation` for a channel with capability `media` (`telegram`). Every other channel refuses it with
the permanent reason `notify.channel.media`. The message is rendered at send time, so a copy fix reaches rows that wait. The
payload is stored as JSON, so the schema must accept its JSON form (`z.coerce.date()` for a date).

## How a notification goes out

1. `notify(type, payload, recipients, { tx, tenantId, channels? })` checks the type, the payload and
   the recipients. `channels` sends this notification on these channels of the type only, and the
   preferences still apply. An empty list or an unknown channel throws `notify.channels.invalid`. It dispatches one `notify.route` job in `tx`. With the `postgres` queue driver the
   job row is in `tx`. With another driver, the queue writes a `queue.dispatch` outbox row in `tx`.
   A rollback of `tx` sends nothing.
2. `notify.route` asks `RECIPIENTS` for each user's locale, time zone and addresses. It drops the
   users without the `permission`. For each user and channel it finds the mode: the row of
   `notify_preferences` in the tenant of the job, else the definition default. `off` sends nothing.
   A row of another tenant never applies.
3. The dedupe key is `<type>:<dedupSubject>:<user>:<channel>`. A second key inside
   `dedupeWindowMs` (24 hours) is dropped. An advisory lock of class `notify.dedupe` (7321020)
   holds the key until the commit.
4. `hourly` and `daily` of a digestible type write a `notify_digest_items` row. Every other mode
   writes one `notify_deliveries` row per address, and one `notify.deliver` job in the same
   transaction. Each read of steps 2 to 4 covers every recipient of the request at once, so the
   notify statements of a route do not grow with the recipients. Routing, the campaign pages and
   the digest sweep write their delivery rows through one path (`DeliveryWriter.writeDelivery`).
5. `notify.deliver` claims the row for `leaseMs`, checks the send budget, renders, and sends. The
   channel result decides the next step.

## Automatic types: send window and cap

A type with `source: 'auto'` is a message that no user action sent, such as a reminder. Routing
plans its send time in the reader's time zone:

1. The send window. A time outside `sendWindow.startHour` to `sendWindow.endHour` (09:00 to 23:00)
   moves to the next start, DST safe.
2. The cap across automatic types, per user: at most `cap.maxPerDay` (2) in any 24 hours, and
   `cap.minGapHours` (4) apart. It counts the sent and planned rows of every capped type, so a
   third message of one day waits for the next day. `cap: false` skips the cap: the type neither
   counts nor waits. An advisory lock of class `notify.cap` (7321021) on the user holds the slot
   until the commit.
3. The quiet window of the user, as for every type.

The time zone is the time zone of the `notify()` call, then `NOTIFY_ACCOUNTS.timezoneOf` (`auth`
binds it: the user setting, the newest client report, the newest edge value, then
`auth.timezone.default`), then the resolver profile, the quiet window zone, `defaultTimezone`. A
delivery row keeps `source_kind` (`auto`, `instant` or `broadcast`) and `capped`. A held row counts
in `RouteResult.held`. Without `source: 'auto'` nothing changes.

## Mutes

`mutes.add(userId, type, { subject?, until? })` stops a type for a user, or one subject of it (the
`dedupSubject` of the payload), until `until` or for good. Routing skips a muted recipient and
counts it in `RouteResult.muted`. A mute has no tenant, like a quiet window.

## Open tracking and conversions

Each delivery row gets an open mark (`open_mark`, `n` and 24 hex characters). `ctx.track(url)`
adds `lw_n=<mark>` to a link (config `openTracking.param`). The client sends the mark to `POST
/v1/notifications/opened`, and `opened(mark)` sets `opened_at` once. Reading an inbox item through
`POST /v1/notifications/inbox/read` also sets `opened_at` of its in-app delivery.

A button link (`action.url`) and a tracked link must be an `http:` or `https:` URL or a path of the
same origin such as `/a` (`isSafeLink`). A render with another link, such as `javascript:` or
`//host`, fails the row with `notify.render.invalid`, and `track` throws `notify.link.unsafe`.

A type with `conversion: { event, withinHours }` writes the event name in `deliveries.conversion`.
`convert(userId, event)` sets `converted_at` on the newest sent delivery of such a type within
`withinHours` (default 24). With `conversion.subject`, the row keeps the subject of the payload, and
`convert(userId, event, at, { subject })` marks only a row of that subject. `rates({ tenantId, from, to })` gives sent, opened, convertible and
converted counts per type with `openRate` and `conversionRate`. The console route
`GET /v1/console/notifications/rates` shows them.

## Campaign rows

`notify.campaigns` is the delivery path of the `broadcasts` module (v0.2 spec 2.7). Campaign rows
live in `notify_deliveries` with `source` `broadcast:<campaign id>`, `source_kind` `broadcast` and
`campaign_id`. They are outside the cap and the send window, and the open beacon and `convert`
treat them as any other row.

| Method | Effect |
|---|---|
| `enqueue(page, inTx?)` | Writes the rows of one page of recipients and their `notify.deliver` jobs in one transaction. It reads the addresses, the preferences and the mutes of the type. `inTx(tx, result)` runs in the same transaction, so the caller commits its cursor with the rows. A second run writes no row twice (the unique index on source, user, channel and address). |
| `hold(campaignId)` | Gives each pending row the next job number and the time `HELD_UNTIL` (9999-01-01), so no job sends it. A send in flight ends as it would. |
| `release(campaignId, { staleBefore? })` | Puts the held rows back in the queue from now. With `staleBefore`, the pending rows due before it instead (a job that a queue lost). Chunks of 1,000 rows: one transaction, one update and one `dispatchMany` per chunk. |
| `drop(campaignId, reason)` | Ends the pending rows as `failed` with `reason`. |
| `hasPending(campaignId)` | True while a row of the campaign is pending. |

A channel driver with `limits: { perSecond }` gets the rows of a page spaced by `1000 / perSecond`
ms, and `endsAt` of the result is the send time of the last row. `telegram` has `perSecond` 29 (its
config key `perSecond`). A campaign row reaches the channel with `bulk: true`. The `telegram`
channel then asks `TELEGRAM_SENDER` to pause the whole bot on a 429 (`pause: 'bot'`), so each worker
of the bot waits. The 29 messages per second and the shared pause live in the `telegram` sender
(`Sender`, its rate gate driver).

A row whose `data.sender` is set goes through `deliverAs` of the bridge: `TELEGRAM_MANAGED.deliver`
of `telegram` sends it through the bot of that lease, with a 429 pausing that bot. Without
`TELEGRAM_MANAGED`, the row fails with `telegram no_sender`.

## Telegram addresses and pauses

The address `bot:<bot id>:<chat id>` (`telegramBotAddress(botId, chatId)`) names a bot of
`TELEGRAM_BOTS`. A resolver gives it for a user of a tenant bot or a second bot. The registry gives
the token. The bot must be active and belong to the tenant of the notification (without a tenant, to
`DEFAULT_TENANT_ID`), else the row fails with `telegram unknown_bot`. A bot without a token gives
`telegram no_bot_token`, and an app without the registry `telegram no_sender`. A plain chat id goes
through `botToken`. `data.sender` wins over the bot of the address.

The channel sends with `onPause: 'retry'` of `TELEGRAM_SENDER`. A paused chat or bot gives the row
back to the queue for the rest of the pause, so no worker sleeps through it.

## Unsubscribe

With `unsubscribe.secret` (32 characters or more) and `unsubscribe.baseUrl`, a type with
`unsubscribe` (default for `auto`) gets `ctx.unsubscribeUrl`:
`<baseUrl>/v1/unsubscribe/<token>`. The token holds the user, the tenant and the type, signed
with HMAC-SHA256. No row is stored, and the signature compare runs in constant time. The `email`
channel sends the link as `List-Unsubscribe` with `List-Unsubscribe-Post` (one click).

Boot fails with `notify.unsubscribe.config` when a type has the `email` channel and `unsubscribe`
(an `auto` type, or the `broadcasts` campaign type), and `unsubscribe.secret` or
`unsubscribe.baseUrl` is not set. The error names the missing key and the type. Without the link,
`mail` treats the message as transactional and sends it past an `unsubscribe` suppression.

`GET /v1/unsubscribe/:token` shows the type (HTML with a button for a browser, else
`{ type, done: false }`), so a mail scanner that opens the link stops nothing. `POST` turns off
every channel of the type for the user in the tenant (`unsubscribe(userId, tenantId, type)`). A
bad token gives 404 `notify.unsubscribe.invalid`. The route group has no CSRF check: the signed
token is the check.

## End-user routes

`notifyRoutes(app)` mounts these routes. Config `routes.disable` turns off routes by id. Every
route but the beacon and the visitor subscription needs a session (`auth: 'session'`); the user
reads and changes only their own rows, with no permission leaf.

| Route id | Method | Path | Body or answer |
|---|---|---|---|
| `notifications.inbox.list` | `GET` | `/v1/notifications/inbox?unread=&before=&limit=` | `{ items, unread }`, newest first |
| `notifications.inbox.unread` | `GET` | `/v1/notifications/inbox/unread-count` | `{ unread }` |
| `notifications.stream` | `GET` | `/v1/notifications/inbox/stream` | SSE: `unread` (`{ unread }`) at once and on change, `item` per new item |
| `notifications.inbox.read` | `POST` | `/v1/notifications/inbox/read` | `{ ids? }`, no ids reads all; `{ read, unread }` |
| `notifications.inbox.delete` | `DELETE` | `/v1/notifications/inbox/:id` | 204, or 404 `notify.inbox.not-found` |
| `notifications.preferences.get` | `GET` | `/v1/notifications/preferences` | `{ cells, switches }` of the session tenant |
| `notifications.preferences.put` | `PUT` | `/v1/notifications/preferences` | `{ type, channel, mode }`, `mode` may be `default`; the cell. A `type` or a `channel` of `*` sets a switch (see Preferences) and answers `{ type, channel, mode }`, `mode` null after `default` |
| `notifications.quiet.get` | `GET` | `/v1/notifications/quiet` | `{ quiet }`, null without one |
| `notifications.quiet.put` | `PUT` | `/v1/notifications/quiet` | `{ timezone, start, end }` |
| `notifications.quiet.delete` | `DELETE` | `/v1/notifications/quiet` | 204 |
| `notifications.push.add` | `POST` | `/v1/notifications/push-subscriptions` | `PushSubscription.toJSON()` (what `client` `subscribePush` posts) or `{ channel, token, installSecret? }`; `deviceId` or header `x-lw-device-id`; 201. The owner refreshes the keys; the row of the request's own visitor moves to the user. A row of another owner moves to the caller only with proof of the browser: the same push keys (`p256dh`, `auth`), the same install secret (see Push subscriptions), or the session device of the caller equal to the row's device. Without proof, or in another tenant, 409 `notify.subscription.taken` and nothing changes. The tenant of a row never changes. |
| `notifications.push.visitor` | `POST` | `/v1/notifications/push-subscriptions/visitor` | the same for a visitor before sign-in (`NOTIFY_ACCOUNTS.visitorOf`), else 401 `notify.visitor.unknown` |
| `notifications.push.visitor.remove` | `DELETE` | `/v1/notifications/push-subscriptions/visitor` | `{ endpoint }` or `{ channel, token }` of the visitor of the request; 204, 404, or 401 `notify.visitor.unknown` |
| `notifications.push.remove` | `DELETE` | `/v1/notifications/push-subscriptions` | `{ endpoint }` or `{ channel, token }` of the user; 204 or 404 |
| `notifications.push.delete` | `DELETE` | `/v1/notifications/push-subscriptions/:id` | the subscription of the user with this id; 204, or 404 `notify.subscription.not-found` |
| `notifications.devices.list` | `GET` | `/v1/notifications/devices?current=` | the `auth` devices with their subscriptions, and `unassigned`. A subscription view is `{ id, channel, deviceId, label, current, createdAt, lastSentAt }`: `label` is the name of its `auth` device (else `<browser> on <os>`, else null), and `current` is true when its endpoint or token equals `current`, the address of the calling browser. The answer of `notifications.push.add` has the same view, with `current: true`. |
| `notifications.mutes.list` | `GET` | `/v1/notifications/mutes` | `{ mutes }` |
| `notifications.mutes.add` | `POST` | `/v1/notifications/mutes` | `{ type, subject?, until? }`; 201 |
| `notifications.mutes.delete` | `DELETE` | `/v1/notifications/mutes/:id` | 204 or 404 |
| `notifications.opened` | `POST` | `/v1/notifications/opened` | `{ mark }`; always 204; no session, no CSRF check |
| `unsubscribe.show` | `GET` | `/v1/unsubscribe/:token` | see Unsubscribe |
| `unsubscribe.confirm` | `POST` | `/v1/unsubscribe/:token` | see Unsubscribe |

A refused value gives 400 with the code of the service, such as `notify.preference.channel`,
`notify.quiet.invalid` or `notify.type.unknown`. A bad body gives 400 `notify.input.invalid`.

## Screens: `notify/ui`

`@launchwrighthq/notify/ui` holds the browser client and the rules without a UI library.
`@launchwrighthq/notify/ui/solid` and `@launchwrighthq/notify/ui/react` hold the parts on the `ui`
kit. Each part takes `words` (`NotifyWords`, default `NOTIFY_WORDS_EN`) for another language.
Each screen keeps its state in a class of `@launchwrighthq/notify/ui` without a UI library
(`NotificationPanelState`, `PreferencesMatrixState`, `PushPromptState`, `WriteAccessState`, on the
base `ScreenState` with `state` and `subscribe`). The Solid and React parts only bind it, so a
third kit can bind the same classes.

| Export | What it does |
|---|---|
| `createNotifyClient({ baseUrl, fetch, eventSource, csrf })` | The end-user routes: `inbox`, `unreadCount`, `read`, `remove`, `preferences`, `setPreference`, `mutes`, `mute(type, { subject?, until? })`, `unmute(id)`, `opened`, `stream`. A refusal throws `NotifyUiError` with `status` and `code`. A write sends the CSRF cookie value as `x-csrf-token`. |
| `NotificationBell` | A button with the unread count. The badge says `99+` above 99 (`badgeText`). |
| `createUnreadCount(client)` (Solid), `useUnreadCount(client)` (React) | The live unread count through the SSE stream. |
| `NotificationPanel` | The inbox: newest first, mark one or all read, delete, an empty state and a retry. Each item has a mute button for its type. A type with a live mute of the whole type (`typeMutes`) shows an unmute button instead. |
| `PreferencesMatrix` | One row per type and one select per channel with the modes. |
| `PushPrompt` | The soft ask before the browser prompt: after `promptAfterSessions` launches (1), again `promptRetryDays` (30) after "not now", never after `denied` (`shouldAskPush`). `subscribe` is the app's call of `client` `subscribePush` with path `/v1/notifications/push-subscriptions`. |
| `TelegramWriteAccessAsk` | In a Mini App: `Telegram.WebApp.requestWriteAccess`. The bot then gets `write_access_allowed`, which the `telegram` module records. |
| `reportOpened(client, location.href)` | At launch: sends the `lw_n` mark of the URL to the beacon and gives the URL without it, for `history.replaceState`. |

## Accounts across devices

When `auth` is installed, `auth` binds `NOTIFY_ACCOUNTS` and `ACCOUNT_FOLD_HOOKS` of `db`.
Notify does not import `auth`, because `auth` loads notify as an optional peer. At boot notify:

- registers `notifyFoldHook` (order 60). `fold` moves the push subscriptions, the inbox, the
  pending deliveries and the waiting digest items of the folded user to the kept user; a row that
  the kept user holds for the same request goes. The kept user's preferences, quiet window and
  mutes win; a row of the folded user moves only where the kept user has none. `adoptVisitor`
  moves the visitor's push subscriptions to the user. `forgetDevice` deletes the push
  subscriptions of the device.
- with `alerts.newDevice.enabled` (default true), registers type `auth.new-device` on
  `alerts.newDevice.channels` (default `['in-app']`) and listens for the outbox event
  `auth.device_new` by name (listener `notify.new-device`). The alert is urgent and dedupes on the
  device id. A user whose only device is the new one (a new user's first device) gets nothing.
- listens for the outbox event `auth.session_ended` by name (listener `notify.session-ended`). A
  session that ends on a device (sign-out, revoke, end all, operator, forgotten device) deletes the
  user's push rows of that device, so the next user of the browser gets none of them. A `replaced`
  session keeps them: the user is still signed in there.

## Push subscriptions

`notify_subscriptions` has two unique indexes. `(channel, address)` keeps one owner per address,
and `notify_subscriptions_owner` on `(channel, address, user_id)` keeps one row per owner. A save
holds the advisory lock `notify.subscription` (7321022) of the channel and the address, so two
replicas never write two rows for one owner. A send stamps `last_sent_at` of the row of its user
only.

With `subscriptions.owners: 'many'`, the save of a second user inserts a second row. The index on
`(channel, address)` refuses it while it stands, and the save throws `notify.subscription.index`.
The next release drops that index from the schema, one release after the code stopped writing
through it. A project that sets `many` before then drops it in its own migration:

```sql
DROP INDEX IF EXISTS "notify_subscriptions_channel_address_index";
```

An Expo push token has no keys that prove the install. The app makes a random secret at its first
start (`installSecret` of `client`) and sends it as `installSecret` (32 to 256 characters) with the
token. `notify_subscriptions.install_hash` keeps its SHA-256. A save of another user moves the token
only when the secret matches, compared in constant time, and only in the same tenant. A row without a
hash never moves by a secret: its owner adds one with the next save.

When a row moves from one user to another, the pending deliveries of the first user to that address
end as `failed` with `notify.subscription.moved`, and their waiting digest items go. So a held message
never shows on the device of the next user.

When two users fold into one, or a visitor signs in, a row of the folded user or the visitor for an
address that the kept user holds goes, and the kept user's row stays.

## Push receipts

A push ticket says that Expo took the message. The receipt says later whether the push service of the
phone took it. With `receipts.enabled`, job `notify.push_receipts` reads the receipts of the sent rows
of each channel with capability `receipts` (`expo`), from `receipts.minAgeMs` after the send until
24 hours after it. A bad receipt sets `last_error` of the row, which stays `sent`.
`DeviceNotRegistered` also deletes the subscription and writes `notify.address_gone`, unless the device
saved the token again after the send (`notify_subscriptions.saved_at`). `notify_deliveries.receipt_at` marks a settled row, so
two replicas settle it once. `NotifyService.readReceipts()` runs one pass.

## Retention

Job `notify.retention` (`retention.cron`, daily) deletes sent, failed and skipped deliveries older than
`retention.deliveryDays` (90), their digest items, and read inbox rows older than
`retention.inboxReadDays` (90). A pending row and an unread item stay. `retention.enabled: false`
removes the schedule.

## Quiet windows

`quiet.set(userId, { timezone, start, end })` stores a window in local time (`HH:MM`). A start
after the end spans midnight. A delivery inside the window gets `available_at` = the window end, and
its job runs at that time. The notification is delayed, never dropped, unless its definition sets
`quiet: 'drop'`: then routing writes no row for a send inside the window, and `RouteResult`
counts it in `quietDropped`. Use it for a message that is stale by the window end. `urgent` types
and the channels in `quiet.exempt` (`in-app`, `log`) send at once. A digest group inside the window waits
for a later sweep.

A quiet window has no tenant. It is the user's sleep time, and it applies in each tenant of the
user. Only the user sets it, in the app. The console has no endpoint for quiet windows.

## Preferences

A preference row is per tenant, user, type and channel. The unique key of `notify_preferences` is
`(tenant_id, user_id, type, channel)`. Each method takes the tenant:
`set(userId, tenantId, type, channel, mode)`, `reset(userId, tenantId, type, channel)`,
`matrix(userId, tenantId)` and `modes(db, userIds, tenantId, type)`. A null tenant (a system
notification) uses the rows of `DEFAULT_TENANT_ID`, the tenant of a single-tenant project.

`*` (`PREFERENCE_ALL`) is a switch. `set(user, tenant, '*', 'telegram', 'off')` turns a channel off for
every type, and `set(user, tenant, type, '*', 'off')` turns a type off on every channel. Both at once
is refused. A switch deletes the single choices that it covers, except those that are `off`: such a
choice can be an unsubscribe from a mail, so no switch turns it on again. A single choice made later
wins over the switch. Of two switches, `off` wins, then the switch of the type. A switch also covers an `urgent`
type. `switches(user, tenant)` lists them, and `modes` and `matrix` apply them.

## Channel results

`send(recipient, message)` gives one of:

| Result | Next step |
|---|---|
| `{ ok: true, id? }` | The row is `sent`. `provider_id` holds the id. |
| `{ retry: ms, reason }` | `attempts` + 1. The row waits `ms` (Telegram `retry_after`, `Retry-After`), or the backoff when `ms` is null. After `maxAttempts` the row is `failed`. |
| `{ retry: ms, reason, paused: true }` | The provider holds the sends (a Telegram 429). The row waits `ms` and `attempts` stays. |
| `{ permanent: reason }` | The row is `failed`. |
| `{ permanent: reason, gone: true }` | The row is `failed`. A subscription address (webpush, expo) is deleted. Event `notify.address_gone` goes to the outbox. |

A reason holds a status and a provider code. It never holds the address, the text or a secret.

The send budget is `budget.limit` sends per user and channel in `budget.windowMs`
(20 per minute, the per-chat limit of Telegram). Over the budget, the row waits until the oldest
send leaves the window. The count runs under an advisory lock of class `notify.cap` on the user
and channel. It counts the sent rows and the rows that a send claimed: a claim sets `sent_at` on
the pending row before the channel call, and a retry or a failure clears it. So two workers never
pass the budget.

## Digests

`notify.digest_hourly` sends each hourly group (user, tenant, channel, address) in the hour after
its first item. `notify.digest_daily` runs each hour and sends each daily group at `dailyHour` local
time after its first item. The time zone is the recipient time zone, else the quiet window zone,
else `defaultTimezone`. One digest is one delivery of type `notify.digest` with at most `maxItems`
items. `setDigestRenderer(fn)` replaces the default message (`<n> new notifications`, one line per
item).

## Drivers

The channel name is the driver name. A project adds a channel with
`app.get(NOTIFY).channels.extend(name, factory)` in its provider's `register()`.

| Driver | Config keys | Address | Notes |
|---|---|---|---|
| `telegram` | `botToken`, `endpoint`, `silent`, `linkPreview`, `timeoutMs`, `perSecond` (29) | chat id, `@channel` or `bot:<bot id>:<chat id>` | Bot API `sendMessage`, and `sendPhoto`, `sendVideo` or `sendAnimation` for `media` with the text as the caption. A text over 1,024 characters goes as a text with a preview of the media URL; with a file id it fails with `caption_too_long`. A media URL that Telegram refuses goes out in the same way, as a text with the preview. `html` goes with `parse_mode: HTML`. `action` is one URL button. 403 and a lost chat are gone. When the `telegram` module is installed, the call goes through its `TELEGRAM_SENDER.deliver()` (rate gate, 429 wait, blocked-chat hook; token `NOTIFY_TELEGRAM_SENDER`); else through the Bot API client of `@launchwrighthq/telegram/bot-api`, an optional peer. Without that package a send fails with `notify.channel.peer`. |
| `email` | `transport`, `from`, `theme`, `subjectMax` (default 120) | email address | Through `MAIL`. `template` renders a mail template in the recipient locale. The delivery id is the idempotency key when the transport has it. |
| `webpush` | `vapid.subject`, `vapid.publicKey`, `vapid.privateKey`, `ttlSeconds`, `urgency`, `timeoutMs` | subscription JSON | `web-push` encrypts (`aes128gcm`) and signs. 404 and 410 are gone. `providerOptions.webpush` adds payload fields, except `topic` (1 to 32 base64url characters): it is the `Topic` header, and the push service keeps only the newest message of one topic for an offline device. A bad topic throws `notify.webpush.topic`. |
| `expo` | `accessToken`, `endpoint`, `receiptsEndpoint`, `sound`, `channelId`, `ttlSeconds`, `priority`, `timeoutMs` | Expo push token | Push tickets, and receipts with `receipts.enabled` (see Push receipts). `DeviceNotRegistered` is gone. |
| `sms` | `accountSid`, `authToken`, `from` or `messagingServiceSid`, `endpoint`, `timeoutMs` | E.164 number | Twilio Messages API. Codes 21211, 21610, 21612 and 21614 are gone. |
| `slack` | `webhookUrl`, `timeoutMs` | webhook URL or `default` | Incoming webhook. The driver escapes `&`, `<` and `>`. |
| `discord` | `webhookUrl`, `username`, `timeoutMs` | webhook URL or `default` | `allowed_mentions` is empty. `retry_after` is read. |
| `in-app` | none | the user id | One `notify_inbox` row per delivery, id = delivery id. |
| `log` | `body` | any | One `notify.sent` log line. The text only with `body: true`. |
| `fake` | `capabilities`, `perSecond` | any | Keeps sends in `sent`. `respond(...results)` sets the next results. |

Every HTTP driver calls `safeFetch` of the `http` module, which refuses private addresses, and does
not follow redirects, so a token in a URL never reaches another host. Tests pass a `fetch` that
answers from `fixtures/<provider>/responses.json`.

## Config keys

Section `notify`:

| Key | Default | Meaning |
|---|---|---|
| `drivers.<channel>` | `{}` | The config of each channel. Boot builds each configured channel and each channel that a definition names. |
| `default` | `log` | The channel of `channels.driver()` without a name. |
| `defaultLocale` | `en` | The locale of a recipient without one. |
| `defaultTimezone` | `UTC` | The time zone of a recipient without one. |
| `dedupeWindowMs` | 86400000 | The dedupe window. 0 turns dedupe off. |
| `budget.limit`, `budget.windowMs` | 20, 60000 | The send budget per user and channel. |
| `budget.channels.<channel>` | none | `{ limit, windowMs }` for one channel. |
| `maxAttempts` | 8 | Failed sends before a row is `failed`. |
| `leaseMs` | 300000 | The claim of a send. |
| `campaigns.releaseChunk` | 1000 | The rows of one release transaction of a held campaign. |
| `backoff.baseMs`, `backoff.maxMs` | 5000, 3600000 | The retry delay when the channel names none. |
| `subscriptions.owners` | `one` | `one`: a push address has one owner, and a save of another owner moves the row only with proof of the browser, else 409 `notify.subscription.taken`. `many`: each user has a row of its own for one address, as when one browser holds several accounts. `many` needs the unique index on `(channel, address)` gone (see Push subscriptions). |
| `quiet.exempt` | `['in-app', 'log']` | Channels that send inside a quiet window. |
| `digest.enabled` | true | Register the two sweeper schedules. |
| `digest.hourlyCron`, `digest.dailyCron` | `1 * * * *`, `2 * * * *` | The sweeper crons (UTC). |
| `digest.dailyHour` | 9 | The local hour of a daily digest. |
| `digest.maxItems` | 50 | The most items in one digest. |
| `cap.maxPerDay`, `cap.minGapHours` | 2, 4 | The cap across automatic types, per user. |
| `sendWindow.startHour`, `sendWindow.endHour` | 9, 23 | The send window of automatic types, local time. |
| `openTracking.param` | `lw_n` | The query parameter of the open mark. |
| `unsubscribe.secret`, `unsubscribe.baseUrl`, `unsubscribe.path` | none, none, `/v1/unsubscribe` | The unsubscribe link. Without the secret no type has one. |
| `receipts.enabled`, `receipts.cron`, `receipts.minAgeMs` | false, `*/15 * * * *`, 900000 | The schedule of `notify.push_receipts`, and the age of a row before its receipt is read. |
| `retention.enabled`, `retention.cron` | true, `23 3 * * *` | The schedule of `notify.retention`. |
| `retention.deliveryDays`, `retention.inboxReadDays` | 90, 90 | The age after which rows go. |
| `stream.pollMs`, `stream.maxMs` | 5000, 300000 | The read interval and the life of one SSE stream. |
| `alerts.newDevice.enabled`, `alerts.newDevice.channels` | true, `['in-app']` | The new-device alert. |
| `routes.disable` | `[]` | End-user route ids to turn off. |

Boot fails with `BootError` that names the key: a missing driver key
(`notify.drivers.telegram.botToken`), a channel that no driver provides (`notify.channel.unknown`),
the email channel without `mail` (`notify.channel.mail`), or a definition permission that no module
registers (`notify.permission.unknown`).

## Recipients

`notify()` takes user ids, or profiles with inline addresses:
`[{ userId: 'ops', addresses: { slack: ['default'] } }]`. The default `RECIPIENTS` knows no
addresses. Webpush and expo addresses come from `subscriptions.subscribe(userId, channel, device)`.
The in-app address is the user id. `auth` joins its resolver (email, Telegram identity) at boot.
When the `telegram` module is installed, notify joins the resolver of telegram at boot: the chat ids
of the linked rows of `telegram_users` in the tenant of the notification. Join your own with
`combineResolvers(a, b)`.

## Example

```ts
import { z } from '@launchwrighthq/kernel';
import { defineNotification, NOTIFY } from '@launchwrighthq/notify';

export const invoicePaid = defineNotification({
  type: 'billing.invoice_paid',
  schema: z.object({ invoiceId: z.string(), amount: z.number() }),
  channels: {
    telegram: (p, ctx) => ({ text: ctx.t('billing.paid.text', { amount: p.amount }) }),
    'in-app': (p) => ({ title: 'Invoice paid', text: p.invoiceId, action: { label: 'Open', url: `/invoices/${p.invoiceId}` } }),
  },
  defaults: { telegram: 'instant' },
  digestible: true,
  dedupSubject: (p) => p.invoiceId,
  namespaces: ['billing'],
});

// In the provider of the billing module: register(app) { app.get(NOTIFY).register(invoicePaid); }

// The notification commits with the invoice row.
await db.transaction(async (tx) => {
  await invoices.markPaid(tx, invoiceId);
  await app.get(NOTIFY).notify(invoicePaid, { invoiceId, amount }, [userId], { tx, tenantId });
});

// Settings screen.
await app.get(NOTIFY).preferences.set(userId, tenantId, 'billing.invoice_paid', 'telegram', 'daily');
await app.get(NOTIFY).quiet.set(userId, { timezone: 'Europe/Berlin', start: '22:00', end: '07:00' });
```

## Console

`@launchwrighthq/notify/console` exports the extension `notifyConsole` and the wire schemas
(`definitionSchema`, `preferencesSchema`, `preferenceCellSchema`, `inboxItemSchema`,
`deliverySchema`, `typeRatesSchema`, `figuresSchema`) with their `...View` types. The paths are
under `/v1/console`.

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.notify.definitions.list` | `GET` | `/notifications/definitions` | `notify.read` |
| `console.notify.preferences.get` | `GET` | `/notifications/preferences?userId=` | `notify.read` |
| `console.notify.preferences.put` | `PUT` | `/notifications/preferences` | `notify.send` |
| `console.notify.inbox.list` | `GET` | `/notifications/inbox?userId=&unread=&page=&pageSize=` | `notify.read` |
| `console.notify.inbox.read` | `POST` | `/notifications/inbox/:id/read` | `notify.send` |
| `console.notify.deliveries.list` | `GET` | `/notifications/deliveries?state=&type=&channel=&userId=&page=&pageSize=` | `notify.read` |
| `console.notify.rates.list` | `GET` | `/notifications/rates?from=&to=` | `notify.read` |
| `console.notify.figures` | `GET` | `/notifications/figures` | `notify.read` |

- The definitions are the catalog: each type with its channels, the default mode of each channel,
  `digestible`, `urgent`, `permission` and `dedupe`.
- The figures are the sent, opened, converted and failed counts over every type of the deliveries
  created in the last 30 days (`current`) and in the 30 days before (`prior`). The stat strip of
  the console Notifications page shows each with its change against `prior`.
- The console reads the preferences of a user with `notify.read`, and changes them with
  `notify.send`. The operator's own preferences follow the same rule. A user changes their own
  preferences in the app, through `preferences.set`, with no leaf.
- The console reads and changes only the preferences of the actor's tenant. The user must hold a
  role assigned in that tenant. A global role of the user does not count as membership.
- A user with global roles only is reached only by an actor that holds the leaf (`notify.read` or
  `notify.send`) through a global assignment. Every other user gives 404 `notify.user.not-found`.
- The `PUT` checks the user before it reads the old cell for the audit row. A refused `PUT` reads
  no preference and writes no audit row.
- `PUT` takes `{ userId, type, channel, mode }`. `mode` is `off`, `instant`, `hourly`, `daily` or
  `default`. `default` deletes the row, so the definition default applies again. A channel that the
  type does not have gives 400 `notify.preference.channel`.
- Marking an inbox item read takes `{ userId }` and needs `notify.send`, because it changes the
  state of another user. An item of another tenant gives 404 `notify.inbox.not-found`.
- The inbox and the deliveries are of the actor's tenant, newest first, as `{ rows, total }`
  (page size 25, at most 200). A delivery row has no address and no payload.
- The `PUT` and the mark-read write one audit row each (`notify.preference.set`,
  `notify.inbox.read`).

The service reads behind the lists are `inbox.page(userId, { tenantId, unread, page, pageSize })`,
`inbox.get(userId, id, tenantId)` and `deliveries.list({ tenantId, state, type, channel, userId, page, pageSize })`.

```ts
consoleRoutes(app, { extensions: [notifyConsole] });
```

## User data

The `notify` user data hook (`notifyUserDataHook`, order 60) runs in the erasure of a user. It
matches the user id alone, because a notification without a tenant has a NULL `tenant_id`. It
deletes the push subscriptions, the pending deliveries, the digest items, the inbox and the quiet
window of the user, and wipes `address` and `payload` of the other deliveries. The preferences and
the mutes stay: they hold no personal column. Its export gives the rows without a tenant. The
personal columns are `address`, `keys` and `user_agent` of `notify_subscriptions`, and `address`
and `payload` of `notify_deliveries`. Boot registers the hook when the app binds `USER_DATA`.

## Tests

- `ts/tests/contract/channel.test.mts` runs the channel suite on every driver. The HTTP drivers answer
  from recorded fixtures. No test calls a live service or needs a credential.
- `ts/tests/unit/services/notify.test.mts` runs the whole path on PGlite with the `postgres` queue driver:
  routing, preferences, permissions, dedupe, quiet windows, retries, gone addresses, the budget,
  digests, and the Notify check of v0.2 spec 3.3: a capped type waits for the next day, a message
  outside the send window waits for 09:00 local time. `ts/tests/unit/routes.test.mts` checks that
  the unsubscribe link stops the type, and each end-user route.
- `ts/tests/unit/ui/services/{solid,react}/notifications.dom.test.tsx` run one set of specs
  (`tests/support/ui-specs.mts`) on the Solid and the React parts in jsdom.
- `ts/tests/unit/services/fold-hook.test.mts` runs the fold hook with `foldTwice` and
  `recordingFoldHook` of `@launchwrighthq/db/testing`. `ts/tests/unit/provider.test.mts` checks
  the new-device alert with a stand-in for `auth`.

## Links

- Reference: [notify](../../docs/site/reference/modules/notify.md).
- Guide: [Notifications](../../docs/site/digging-deeper/notifications.md).
