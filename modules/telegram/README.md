# telegram

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/telegram` runs Telegram bots in a Launchwright project. It gives a bot engine with
its own Bot API client, a webhook per bot, polling under a leader lease, feature manifests, one
access policy, keyboards, a callback codec, wizards and sessions. Submodules add the command menu
sync, the bot registry, the Mini App `initData` check, Telegram Stars and an MTProto user client.
Campaigns to many readers are the `broadcasts` module: it sends through the `telegram` channel of
`notify`, which goes through `TELEGRAM_SENDER` of this module. The module is TS only.

| Entry point | What it gives |
|---|---|
| `@launchwrighthq/telegram` | The engine, `telegramProvider`, the tokens, the routes, the tables, `tgCommand` |
| `./engine` | The engine alone |
| `./bot-api` | `BotApi`, its options, `TelegramApiError` and the Bot API types. It imports only the kernel. |
| `./menu` | `MenuSync`, `ProfileSync`, `ReleaseMenuSync` |
| `./bots` | `BotRegistry`, the token vault drivers, the BotFather checklist, the managed bot manager (`ManagedBotManager`, `LeaseStore`, `Activation`, `ManagedBotSync`) |
| `./miniapp` | `verifyInitData`, `verifyInitDataSignature`, the `startapp` codec, the token `MINIAPP_BOTS`. No import beyond the kernel. |
| `./stars` | `telegramStarsProvider`, `starsFeature`, `sendStarsCheckout` (needs `payments`) |
| `./mtproto` | User accounts over GramJS: `connectLink`, `allowOnly`, `loginSteps`, `telegramApps`, `connectUserClient` (needs the npm package `@launchwrighthq/gramjs`) |
| `./console` | `telegramConsole`, the wire schemas of the console answers (needs `console` and `api`) |
| `./testing` | `FakeBotApi`, `serveFakeTelegram`, `makeUpdate`, `signInitDataForTest`, `fakeTelegramLink`, `fakeLinks`, `fakeSignIn`, the contract suites |

`telegramProvider` requires `kernel`, `db`, `http`, `queue`, `cache` and `i18n`. It registers its
permission leaves when `rbac` is present.

When the app has `auth`, `boot()` registers `telegramFoldHook` (`order` 40) in the `db` token
`ACCOUNT_FOLD_HOOKS`. It never refuses a merge. `rank` gives
`accounts.identityWeight` to a user with a Telegram identity: a `telegram_users` row that names
the user. `fold` sets `telegram_users.user_id` from the folded user to the kept user.

Events: `chatBlocked`, `chatUnblocked`, `botRoleGranted` and `botRoleRevoked`
(`contracts/events/telegram.json`). `DbBlockedSet` and `DbRoleProvider` emit each one through the
kernel event bus after the change, and only when a row changed.

## Engine

- **Bot API client.** `BotApi.call(method, params)` reaches any method. Typed methods cover the ones
  that the module uses. A file parameter (`inputFile(bytes, name, type)`) makes the call multipart.
  The client writes the multipart body as bytes: a text field keeps its UTF-8 bytes, so an LF stays
  an LF. A `"`, a CR or an LF of a file name is percent-encoded. Each call has a random boundary. A
  content type with a line break throws `telegram.api.multipart`. A call without a file is JSON.
  `FakeBotApi` of `./testing` reads that body.
- **Profile photo.** `setMyProfilePhoto({ type: 'static', photo })` or
  `setMyProfilePhoto({ type: 'animated', animation, mainFrameTimestamp })` uploads an `inputFile` as
  the profile photo of the bot of the client. The file goes as the part `profile_photo`, and the
  `InputProfilePhoto` names it `attach://profile_photo`: Telegram takes only a new upload.
  `removeMyProfilePhoto()` removes the photo.
- **Errors.** Every failed call is a `TelegramApiError` with one classification: `retry` (`rate_limited`
  with `afterMs`, `server`, `not_connected`, `maybe_sent`) or `permanent` (`blocked`, `forbidden`, `not_found`, `migrated`,
  `not_modified`, `bad_request`, `unauthorized`, `conflict`, `too_large`, `unknown`). No error holds
  the token.
- **Webhook.** `POST /tg/bots/:botId` (route id `telegram.webhook`). The secret of a bot is hex
  HMAC-SHA256 of the bot id with `telegram.webhook.secret`, compared with `safeEqual`. The order:
  the secret (401), the bot (404), the JSON body (400), the update id dedupe through
  `queue.dedupeInbound` (source `telegram.<botId>`), then 200 at once. The update runs after the
  answer. A second delivery of one update id answers `{ ok: true, duplicate: true }` and does not
  run. A failed handler is logged as `telegram.update.failed` with the bot and the update id.
- **Polling.** `app.get(TELEGRAM).startPolling()` starts a poller for each bot with transport
  `polling`. Every `polling.rescanMs` it reads the bot list again (`refreshPollers`): a bot added
  since gets a poller, and a bot that was deactivated or moved to a webhook loses its poller. A poller polls only while it holds the leader lock `telegram.polling:<botId>`. On taking
  it, the poller deletes the webhook. Updates go through the same dedupe.
- **Features.** `defineFeature({ name, bots, access, commands, actions, messages, updates,
  middlewares, help, menu, wizards })`. Add each with `app.get(TELEGRAM_FEATURES).add(feature)`. A
  menu entry must name a command of the same feature. Two features that claim one command, action
  or wizard on one bot fail. `bots` selects bots by a stable key: the config name (`brand`) for a
  config bot, `db:<id>` or `managed:<id>` for a database bot, and `db:*` or `managed:*` for every bot
  of the kind. A database bot never gets a feature by its name.
- **Access.** One policy (`TELEGRAM_ACCESS`) decides the gate, the menu and /help. A rule is a role,
  a list of roles, or `{ roles, permission, chats, test }`. Roles come from `TELEGRAM_ROLES`, by
  default from config `telegram.access`. The roles of `access.roles` hold on config bots only; a
  `db` or `managed` bot gives its users `access.defaultRoles`. A command that a user may not run
  behaves as an unknown command. A tap on an action that a user may not use gets an alert. Each
  refused command, tap, wizard step and router screen writes the log line `telegram.access.refused`
  with `botId`, `userId`, `chatId`, `entry` and `name`. With `access.refusals: 'silent'` the user sees
  no denied text. A refused tap then gets an empty answer, so its spinner stops.
  `ctx.refuse({ entry, name })` does the same from a handler.
- **Commands for a bot.** `/cmd@name` runs only when `name` is the bot's username. The username
  comes from config or the row, else from one `getMe` per bot, cached. While it is unknown, a
  command with `@name` counts as one for another bot.
- **Language of a reader.** `ctx.t` and the engine texts use the first supported locale of: the
  resolver that the project binds in `TELEGRAM_LOCALE`, the language picked with `/setlang`
  (`setlangFeature`), the session value `LOCALE_SESSION`, and the Telegram `language_code`. The
  resolver gets `{ bot, userId, languageCode, chosen }`, where `chosen` is the picked language. It can
  return undefined. A resolver that throws writes the log line `telegram.locale.resolver_failed`, and the
  next source gives the language. A code without a locale of its own uses the first locale of its
  language: `pt` gives `pt-BR`. A `/setlang` code with no locale at all writes
  `telegram.setlang.unsupported`. With `users.track`, the same locale goes to `telegram_users`.
- **Menu of one reader.** `ctx.syncMenu()` sets the command menu of the private chat of the reader in
  that language, for example in a `/start` handler. `/setlang` calls it after a pick. A menu that
  Telegram refuses then writes the log line `telegram.setlang.menu_failed`, and the pick stays.
- **Router order.** Middlewares of every feature, then `updates[kind]` handlers, then a command, a
  button tap, a running wizard, and the `messages` handlers by priority. A message with no text and
  no caption (a photo, a contact, a service message) reaches only the `messages` handlers with
  `withoutText: true`, and it does not step a wizard. A middleware runs before a wizard.
- **Subscription updates.** `updates.subscription` gets the Bot API update `subscription`: the user
  canceled the payment subscription (`canceled`), turned it on again (`active`), or its payment
  failed (`failed`). `ctx.from` is the subscriber. The update has no chat, so `ctx.reply` throws. A
  webhook bot gets the kind after the next `lw tg webhook set`.
- **Keyboards.** Each button spec takes `style` (`danger`, `success` or `primary`), and
  `button.styled(spec, style)` adds one.
  `button.switchChosenChat(text, query, { users, bots, groups, channels })` lets the user pick a chat
  for an inline query. `inlineKeyboard(spec)` without an encoder builds a keyboard of link buttons
  outside an update. An action button then throws `telegram.keyboard.invalid`.
- **Parse mode.** `WizardView`, `PagerDef` and `ConfirmOptions` take `parseMode` (`HTML`,
  `MarkdownV2` or `Markdown`). Your code escapes the values in the text.
- **Callback codec.** A button route is `<ns>:<action>` with arguments. Data of 64 bytes or less goes
  inline. Longer data goes into the session store under a hash ref (`#` and 22 characters). The
  codec never truncates. An expired ref answers the tap with "This button is no longer active."
- **Wizard.** `defineWizard({ id, start, resolve, reduce, render, finish, after, access })`: `reduce` and `render`
  are pure. `runWizard(def, input, events)` tests a wizard with no I/O. `back` and `cancel` are
  built in. Every step (a tap or text) passes the rule of the feature and the wizard's `access`;
  a refused step clears the wizard and gets the denied reply. A wizard button carries
  `wz:<id>:<signature>:<action>:<args>`, signed with HMAC-SHA256 under a key derived from the bot
  token and checked with `safeEqual`. A tap runs only on the message that shows the wizard now, and
  only with an action that the message offers (`back` only when the view shows it). Any other tap
  gets the expired text. Three optional hooks take the context. `resolve(state, event, ctx)` looks
  up a typed answer before `reduce`, which reads it as `event.resolved`. When the wizard changed
  during the lookup, a text runs again on the wizard as it is now, or goes to the message handlers
  when the wizard ended. A tap gets the expired text. `finish(state, actor, ctx)` runs once at the end,
  and `after(state, ctx)` runs after the last message is out.
- **Sender.** `TELEGRAM_SENDER` waits for a slot per chat (1 msg/s, a group 20 msg/min) and per bot
  (29 msg/s), then sends. A 429 pauses the chat (or the bot, with `pause: 'bot'`) for `retry_after` and
  sends the same call again, as often as Telegram asks, so a message is never dropped. A 5xx or a
  failure before the connection opened (`not_connected`: every error code of the cause chain is
  one of `ECONNREFUSED`, `ETIMEDOUT`, `EHOSTUNREACH`, `ENETUNREACH`, `EAI_AGAIN`, `ENOTFOUND`,
  `UND_ERR_CONNECT_TIMEOUT`) is retried 3 times with backoff. Any other network failure (a reset, a
  timeout abort) is `maybe_sent`: Telegram may have taken the call, so a `send*`, `copy*` or
  `forward*` call is not sent again, and `deliver()` gives `permanent` with reason `maybe_sent`. `deliver()` gives `{ status: 'ok' | 'retry' |
  'permanent' }` and never throws a Bot API error, for a `notify` channel driver. An `ok` result has
  the sent `message`, when the method answers one.
- **No wait on a pause.** With `onPause: 'retry'` in `SendOptions`, a send does not sleep on a paused
  chat or bot. `deliver()` gives `{ status: 'retry', reason: 'rate_limited', afterMs }` at once, for a
  pause and for a new 429. It writes each pause to the rate gate, also one over
  `transport.floodCapSec`. The default `wait` sleeps. For a pause over the cap it asks Telegram at
  once, so a long pause of a campaign does not stop the replies in other chats. Normal slot waits stay in both.
- **Rate policies.** With the `ratelimit` module, named policies give the slots. The
  sender reads `RATE_POLICIES` of `http` at each send, so `telegram` does not depend on
  `ratelimit`. Policy `telegram.send` gives the bot slot with subject `{ bot }`. Policy
  `telegram.send.chat` gives the chat slot of a private chat and a group with subject
  `{ bot, chat }`, so key it `by: ['bot', 'chat']`. A slot without a policy of its name comes from
  the rate gate and `limits`. A paid send keeps `paidPerSec`. The rate gate keeps each 429 pause
  (`paused(key)`), so a policy never cuts a `retry_after`.
- **Cards.** `sendCard(sender, api, renderer, chatId, { template, props })` sends a `renderer` card
  as a photo and saves its `file_id` per bot.

## Driver kinds

| Kind | Drivers | Config |
|---|---|---|
| `session` (`telegram.sessions`) | `memory`, `cache` (capability `shared`), `db` (`shared`, `durable`), `fake` | `default`, `drivers`, `ttlMs` |
| `rate-gate` (`telegram.rateGate`, contract version 2: `take`, `pause`, `paused`) | `memory` (even spacing), `cache` (fixed windows over `incr`, `shared`), `db` (fixed windows in `telegram_state`, `shared`), `fake` | `default`, `drivers` |
| `vault` (`telegram.vault`) | `config` (read only), `secrets` (`write`), `sealed` (`write`, AES-GCM in `telegram_bots.token_sealed`), `fake` | `default`, `drivers` |
| `state` (`telegram.state`) | `memory` (lazy expiry, FIFO cap), `db` (`shared`, `durable`, `telegram_state`), `redis` (`shared`, `durable`), `fake` | `default`, `drivers` |

`cache` drivers take `store` (a cache driver name) and `prefix`. `secrets` takes `store` and `key`
(default `TELEGRAM_BOT_TOKEN_{name}`).

## Config keys

Section `telegram`:

| Key | Default | Meaning |
|---|---|---|
| `bots.<name>` | none | One bot, by name. The keys below configure it. |
| `sessions.default`, `sessions.drivers.<name>` | `db` when `db` is bound, else `memory`; `{}` | The session driver (`memory`, `cache` or `db`) and the config of each driver. |
| `sessions.ttlMs` | 24 hours | The life of a session. |
| `rateGate.default`, `rateGate.drivers.<name>` | `db` when `db` is bound, else `memory`; `{}` | The rate gate driver (`memory`, `cache` or `db`) and the config of each driver. |
| `vault.default`, `vault.drivers.<name>` | `config`, `{}` | The token vault driver (`config`, `secrets` or `sealed`) and the config of each driver. |
| `state.default`, `state.drivers.<name>` | `db` when `db` is bound, else `memory`; `{}` | The state store driver (`memory`, `db` or `redis`) and the config of each driver. It holds the keyed state behind a button and the offers. |
| `bots.<name>.token` | none | The token. Required with the `config` vault. With another vault, the bot uses it when the vault has no token of the bot. |
| `bots.<name>.id` | from the token | The bot id. Required when the token is not in config. |
| `bots.<name>.transport` | `webhook` | `webhook` or `polling`. |
| `bots.<name>.manager` | `false` | The bot adopts managed bots from its `managed_bot` updates. |
| `bots.<name>.checklist` | `{}` | BotFather row key to on or off, for `lw tg checklist`. |
| `bots.<name>.setup.account` | the only owner account | The label of the owner account. `--account` wins. |
| `bots.<name>.setup.tokenKey` | `TELEGRAM_BOT_TOKEN` | The env key that the step `token` writes. |
| `bots.<name>.setup.name` | none | The display name of a new bot. Step `create`. |
| `bots.<name>.setup.inline` | none | The placeholder of inline mode, or `false` to turn it off. |
| `bots.<name>.setup.groups` | none | On or off: the bot can join groups. |
| `bots.<name>.setup.groupPrivacy` | none | On or off: the bot gets only the group messages that are for it. |
| `bots.<name>.setup.mainApp` | none | The `https` URL of the Main Mini App. |
| `bots.<name>.setup.privacyUrl` | none | The `https` URL of the privacy policy. |
| `bots.<name>.setup.descriptionPicture` | none | An image of 640x360, or an mp4 without sound of 320x180, 640x360 or 960x540. |
| `bots.<name>.setup.previews` | none | The media previews of the Main Mini App, in order: images and mp4 files. |
| `bots.<name>.setup.splash` | none | `icon` (an SVG file) and `colour` (`#RRGGBB`) of the splash screen. |
| `bots.<name>.setup.app` | none | The named Mini App: `shortName`, `title`, `description`, `photo` (640x360) and `url`. |
| `receiptsDir` | `infra/telegram` | The folder of the setup receipts, relative to the project root. An absolute path or a `..` stops the boot. |
| `bots.<name>.profile` | `{}` | `name`, `description`, `shortDescription` (a text or `{ key, values }`), `menuButton`. |
| `webhook.secret` | none | The master secret, 32 characters or more. Required when a bot uses a webhook. |
| `webhook.baseUrl`, `webhook.path` | none, `/tg/bots` | The public origin and the route prefix. |
| `webhook.maxConnections`, `webhook.bodyLimit` | none, `1mb` | `setWebhook` and the route limit. |
| `webhook.maxInFlight` | `32` | The updates that run at once per process. Over it, the route answers 503 with `Retry-After: 1`. |
| `polling.timeoutSec`, `.limit`, `.standbyMs`, `.idleMs` | 30, 100, 5000, 500 | The long poll. |
| `polling.rescanMs` | 30000 | How often the pollers read the bot list again. 0 reads it once. |
| `apiUrl`, `timeoutMs` | `https://api.telegram.org`, 10000 | The Bot API. |
| `limits.perBotPerSec`, `.perChatPerSec`, `.perGroupPerMin`, `.paidPerSec`, `.maxServerRetries` | 29, 1, 20, 1000, 3 | The sender. |
| `callbacks.refTtlMs` | 30 days | The life of a callback ref. |
| `access.defaultRoles`, `access.roles`, `access.permissions` | `['user']`, `{}`, `{}` | The config roles. |
| `access.provider` | `config` | `db` binds `DbRoleProvider` and adds `/grant`, `/revoke` and `/roles`. |
| `access.adminRole`, `access.grantable` | `superadmin`, `[]` | The role that may run the role commands, and the roles that `/grant` may give. |
| `access.refusals` | `reply` | What a refused tap, wizard step or screen shows: the denied text (`reply`) or nothing (`silent`). |
| `dbBots.profile` | `{}` | The profile of each `db` and `managed` bot (the shape of `bots.<name>.profile`). |
| `managed.enabled` | `false` | The managed bot manager: the pool, the leases, activation and the leased bot feature. Needs `db`, `webhook.secret` and `webhook.baseUrl`. |
| `managed.miniAppUrl` | none | The Mini App that a leased bot opens. Required with `managed.enabled`. |
| `managed.menuText` | `Open` | The text of the menu button of a leased bot (a text or `{ key, values }`). |
| `managed.sync.enabled`, `managed.sync.cron` | `true`, `0 */6 * * *` | Job `telegram.managed_sync`: `getMe` of each managed bot. |
| `chats.track` | `false` | `my_chat_member` writes the groups and channels of each bot to `telegram_chats`. |
| `links.start`, `links.ttlMs` | `false`, 30 min | `/start <token>` spends a one-time link; the life of a token. |
| `reach.enabled`, `reach.cron`, `reach.batch` | `false`, `* * * * *`, 100 | The reach probe job and the most users per bot in one pass. |
| `dedupe` | `db` | `db` (`queue_inbound`) or `memory`. |
| `miniapp.maxAgeSec`, `miniapp.futureSkewSec` | 86400, 60 | The `initData` age limits. |
| `users.track` | `false` | The runtime writes the user of each private chat to `telegram_users`. |
| `accounts.identityWeight` | `10` | The keeper weight of a user with a Telegram identity when two users merge. `0` gives none. |
| `transport.floodCapSec` | `60` | The cap in seconds on a honored flood-wait retry. Past the cap the send rethrows and logs `telegram.transport.flood_capped`. |
| `maintenance` | `false` | The default of the maintenance switch when the state store holds no flag. |
| `menu.hashTtlMs`, `menu.releaseTtlMs` | 365 days, 365 days | The life of a stored menu or profile sync hash, and of the record of a release menu sync. |
| `confirm.ttlMs` | 10 min | The life of a `confirm` dialog without its own `ttlMs`. |
| `wizards.ttlMs` | 30 min | The life of a wizard session when the wizard has no `ttlMs`. |
| `loader.cadenceMs` | 1500 | The ms between the animation edits of a `loader` without its own `cadenceMs`. A loader backs off at most `transport.floodCapSec`. |
| `alerts.windowMs` | 5 min | The mute window of a repeated alert of a sink that `TELEGRAM_ALERTS` makes. |

## Bots added at run time

`BotRegistry.add` and `adopt` run the duties of the new bot (`TELEGRAM_BOT_SYNC`, `BotSync`): the
webhook (when `webhook.baseUrl` and `webhook.secret` are set and the bot uses a webhook), the
command menu, and the profile of `dbBots.profile`. A failed duty throws `telegram.bots.sync`; the
row and the token stay, and `lw tg webhook set` or `lw tg menu sync` can finish the work.

## Managed bots and leases

With `managed.enabled`, a manager bot (`bots.<name>.manager`) keeps a pool of managed bots, and a
lease ties one of them to an owner of another module by `owner_kind` and `owner_id`. The
`partners` module is one owner kind. `TELEGRAM_MANAGED` is the `ManagedBotManager`, and
`TELEGRAM_MANAGED_HOOKS` is the `ManagedBotRegistry` of the hooks.

- **Adoption.** A `managed_bot` update of a new bot from an allowed creator stores the bot and seals
  its token in the vault. The bot fills the `creating` lease of the creator whose suggested
  username is the bot's, else the creator's only `creating` lease, else it stays in the pool. A
  creator outside the allowed set gets no row. A later update of a held bot records its owner,
  names and token. A new owner outside the allowed set suspends the leases of the bot.
- **Activation.** `activate(leaseId)` runs the steps `token`, `webhook`, `profile`, `commands`,
  `menu`, `link` and `activate` in order. Each result goes to `telegram_leases.steps` with a
  compare-and-set on `version`. A failure stops the run with its message, and the next run starts
  at the first step not done. The `activate` step locks the bot row, checks the owner again, and
  runs the `activated` hook of the owner in the same transaction.
- **Operator actions.** `open`, `leases.markCreating`, `leases.cancelCreation`, `creationLink`
  (`https://t.me/newbot/<manager>/<username>?name=<name>`), `assign` (a pooled bot, then
  activation), `end` (the bot is free again) and `suspendOwnedBy` (an account left the allowed
  set).
- **Leased bot.** The feature `telegram-leased-bots` runs on every managed bot. In the bot of an
  active lease, `/start <payload>` calls the `started` hook of the owner and sends the welcome
  card. A registered command answers a line and a button into its Mini App route. Any other
  message sends the card again. `my_chat_member` calls the `membership` hook. A free bot answers
  every message with the moved card.
- **Send path.** `deliver(leaseId, method, params)` sends through the bot of an active lease with
  the sender of the module, for a broadcast. A lease that is not active gives `lease_inactive`.
- **Sync.** Job `telegram.managed_sync` reads `getMe` of each managed bot under leader lock
  `telegram.managed_sync` and writes `username`, `first_name` and `synced_at`, then calls the
  `synced` hook of the owner of the active lease of the bot.
- **Profile again.** `refreshProfile(leaseId)` sets the profile of the bot of an active lease from
  the owner `profile` hook, for example after the owner changed the name. False for a lease that
  is not active. The profile step and `refreshProfile` set an empty description and short
  description when the profile has none, so an earlier text does not stay in Telegram. A `photo`
  of the owner profile (`{ type: 'static' | 'animated', bytes, contentType }`) uploads through the
  token of the leased bot with `setMyProfilePhoto`. `photo: null` removes the photo, and a profile
  without `photo` leaves it. `photo` can also be a function that reads the photo when the step
  runs. A static photo must be a JPEG (Bot API `InputProfilePhotoStatic`). A photo that is not a
  JPEG, whose read throws, or that Telegram refuses fails no step: the lease steps keep the
  scrubbed error in `steps.photo.message`, and a later photo that Telegram takes sets
  `steps.photo` to null.
- **Mini App sign-in.** With `managed.enabled`, the provider binds `MINIAPP_BOTS` of `./miniapp` to
  `serves(tenantId, botId)`: true while the bot holds an active lease of that tenant. `auth`
  registers it as its resolver `telegram.managed` and checks the Ed25519 form of `initData`.

| Hook | Where | What it does |
|---|---|---|
| `allowedOwner({ tenantId, userId })` | `configure` | True when the Telegram account may own a managed bot. Default: every account. |
| `match({ tenantId, creatorId, username })` | `configure` | The lease a new bot fills. Default: `LeaseStore.match`. |
| `card(input)` | `configure` | The welcome card (`kind: 'welcome'`) and the moved card (`kind: 'moved'`). |
| `link(lease, { tx })` | `registerOwner` | The link step: makes the link of the lease and gives its id, once per lease. |
| `activated(lease, { tx })` | `registerOwner` | Runs in the transaction that makes the lease active. |
| `suspended(leases, reason)` | `registerOwner` | The leases that an owner change suspended. |
| `started(lease, start)` and `membership(lease, change)` | `registerOwner` | A reader started, blocked or unblocked the bot of an active lease. |
| `profile(lease)` | `registerOwner` | The profile of the profile step and of `refreshProfile`. Default: `dbBots.profile` with the lease name. |
| `synced(lease, { username, firstName })` | `registerOwner` | The names that the `getMe` sync read for the bot of an active lease, after their write. |

`registerCommand({ command, description, route, text, button })` adds a command of every leased
bot. Register the hooks and the commands in `register()` or `boot()`: after the leased bot feature
is built, `registerCommand` throws `telegram.managed.sealed`.

## Roles in the database

With `access.provider: 'db'`, `TELEGRAM_ROLES` is a `DbRoleProvider`. It reads `telegram_roles` on
every update, with no cache, so a revoke holds on the next update. The roles of `access.roles` stay
as a seed that no command revokes. The feature `telegram-roles` gives the private commands
`/grant <user id | @username> <role>`, `/revoke <user id | @username> <role>` and `/roles` to
`access.adminRole`. A username names a user of the bot users table. `/grant` gives only the roles of
`access.grantable`, and each change syncs the menu of the bot. Code calls `grant`, `revoke` and
`list` of the provider directly.

## Version command

The built-in feature `telegram-version` gives `/version` to `access.adminRole`, with both role
providers. The answer has three lines: `<version> (<release>)` from config
section `stamp`, `Built: <builtAt>`, and `Environment: <name>`, the environment name of the app.
For a user without the role, `/version` is an unknown command. The menu of the admin role lists
`/version` with the i18n key `telegram.menu.version` (English fallback "Version and release"). A
project feature that has a command `version` replaces the built-in one, also when the feature joins
the registry after boot. A feature that joins after boot takes effect on the next update.

## Menu sync after a deploy

At boot, a process that runs jobs (`app.runs('jobs')`) syncs the menu of every bot once per release
id of section `stamp`. It waits until every module has booted, so the project features are in the
menu. It takes the leader lock `telegram.menu.release`; a replica that finds the lock taken skips
the sync. It runs `MenuSync.sync` for each bot, then writes the key `menu:release:<release id>` in
the session store. A replica that boots later finds the key and skips. The hash check of
`MenuSync` still skips each unchanged scope.

- Release `dev` (a local run) syncs nothing at boot. Run `lw tg menu sync` instead.
- When a bot fails, the key stays absent and the error log line `telegram.menu.release_failed`
  names the bots. The next boot of the release tries again.
- More than one replica needs a shared session driver (`cache` or `db`). A deployed environment
  refuses `memory` with `kernel.driver.local`.
- `TELEGRAM_RELEASE_MENU.settled()` gives the outcome of the boot: `synced`, `skipped` with reason
  `dev`, `done` or `busy`, or `failed`. Shutdown waits for it.

## Chats, reach and links

- `telegram_chats` holds the groups and channels of each bot from `my_chat_member` (with
  `chats.track`). `TELEGRAM_CHATS.bind(botId, chatId, { type, id })` binds a chat to a tenant, an
  org or a user; `boundTo(tenantId, subject)` gives the bound chats where the bot still is.
- With `users.track`, the bot users table also keeps three facts of a private chat. `startPayload` is
  the payload of the first `/start` link. A token of `TelegramLinks` is never written there: `mint`
  starts each token with `lnk_`.
  `isPremium` is the Premium state at the last update. `lastSeenAt` is the time of the last update,
  in steps of one minute.
- With `users.track`, the bot users table keeps `username`, `writeAccessAt` and
  `writeAccessSource` (`message`, `write_access_allowed`, `miniapp`, `member`, `probe`) and
  `blockedAt`. A private message, a `write_access_allowed` message and a `my_chat_member` `member`
  set write access; `kicked` sets `blockedAt`. `TELEGRAM_USERS.allowWrite(botId, tgUserId,
  'miniapp', at)` records the `allows_write_to_pm` of a Mini App.
- Job `telegram.reach_probe` (leader lock, with `reach.enabled`) sends `sendChatAction` through the
  sender to the users whose write access is unknown: an answer records `probe`, a 403 records a
  block.
- `TELEGRAM_LINKS.mint(userId, botId)` gives `{ token, url, expiresAt }` with
  `url` `https://t.me/<bot>?start=<token>`. Only the SHA-256 of the token is stored, and a new mint
  ends the older token of the user. With `links.start`, `/start <token>` in a private chat links the
  Telegram user to the app user (`telegram_users.user_id`). An expired token, or a Telegram user
  that another app user holds, gets a refusal; the second keeps the token.

A missing key fails `app.boot()` with `BootError` that names it and the env file, for example
`telegram.webhook.secret` or `telegram.bots.brand.token`.

## Submodules

- **menu.** A menu holds at most 100 commands, as Telegram allows: the sync keeps the first 100 by
  priority and logs `telegram.menu.capped` with the dropped ones. `MenuSync.sync(bot)` sets the "/" menu of the default scope in the default language and
  in each other language of `i18n`, then a chat scope for each privileged user whose menu differs.
  A hash per scope and language skips an unchanged menu. A chat scope that is no longer needed is
  deleted. `MenuSync.syncChat(bot, actor)` sets the menu of one reader in the locale of the actor. The
  sync of a bot keeps a chosen language for privileged users only, so another reader gets a changed
  menu with the next `syncChat`. `ProfileSync.sync(bot, profile)` sets the name, the descriptions, the profile photo and
  the menu button the same way. A text is plain or
  `{ key, values }`, and `values` is an object or a function of the locale. A text over the limit of
  Telegram is cut, with the log line `telegram.profile.cut`. The hash of the photo covers its type and its bytes. A photo that
  fails gives the result `action: 'failed'` with its `error`, stores no hash, and the other fields
  still sync.
- **bots.** `BotRegistry` holds config bots, `db` bots (`add({ token, name })`) and `managed` bots. A
  manager bot adopts a bot from its `managed_bot` update: `getManagedBotToken`, a `telegram_bots`
  row, and the token in the vault. Without `managed.enabled`, a new bot gets the transport of its
  manager bot, and `adopt` takes `transport`. `SealedTokenVault.replace(bot, from, to)` swaps a token
  only while the row holds `from`, and refuses a token of another bot. A client is cached until
  Telegram answers 401. A poller then reads the token again too.
  `BOTFATHER_ROWS` is the checklist as data. `getMe` reads five of its rows. The setup receipt proves
  the others, the privacy policy and the named Mini App included.
- **Attached bots.** `BotRegistry.attach(bot, token)` adds a bot that only the calling process
  knows, with its own token source: `token` is `() => Promise<string>`. Use it for a bot whose
  token lives in the config of another module, such as the status bot of `ops`. The bot behaves as
  a config bot: a feature selects it by its name, and the registry reads `token` again after a
  401, not the vault. A name or an id that another bot holds fails with `telegram.bots.duplicate`.
  Call it before the pollers start.
- **Campaign pacing.** The `broadcasts` module sends each campaign row through the `telegram`
  channel of `notify`, and the channel calls `TELEGRAM_SENDER.deliver` with `pause: 'bot'`. So the
  29 msg/s of the bot slot and one 429 pause of the whole bot hold for every worker that shares the
  rate gate driver (`cache` for more than one replica). The blocked set (`TELEGRAM_BLOCKED`,
  `telegram_blocked`) learns each chat that answers 403 `blocked`.
- **miniapp.** `verifyInitData(raw, botToken, { maxAgeSec, futureSkewSec })` checks the HMAC form
  (`HMAC_SHA256("WebAppData", token)` as the key). `verifyInitDataSignature(raw, botId)` checks the
  Ed25519 form with Telegram's public key. Both call the check of `@launchwrighthq/kernel/crypto`,
  the same check as `auth`, and read the fields here. Errors are `telegram.initdata.malformed`, `signature`,
  `expired`, `future` and `no_user`. `encodeStartApp` and `decodeStartApp` keep a `startapp` value
  in 512 characters of `A-Z a-z 0-9 _ -`, and throw instead of truncating.
- **stars.** The `payments` module owns Stars: its `telegram-stars` driver makes invoices (30-day
  subscriptions included), maps updates and refunds. `telegramStarsProvider` adds a feature that
  passes the `pre_checkout_query` and payment updates of the engine's own webhook to
  `PaymentService.apply`. The engine already checked the bot's secret, so there is no second
  webhook check. The bot that got a pre-checkout query answers it. `sendStarsCheckout` sells as
  the bot of the update (the `seller` of the payment), and the provider gives the driver the
  tokens of the registry, so a refund or a cancel goes out as the bot that sold. Do not point a bot that the
  engine runs at `/payments/webhooks/telegram-stars`.
- **mtproto.** The connection and the sign-in of a user account over GramJS. See
  [User accounts](#user-accounts).

## User accounts

`./mtproto` connects a Telegram account that your project owns. The terms of Telegram apply to each
account. The `userbots` module keeps a pool of such accounts with limits. `lw tg setup` uses one to
drive BotFather.

GramJS is an optional peer that loads on first use. The loader takes `@launchwrighthq/gramjs` first,
which is GramJS 2.26.22 on API layer 229, then the npm package `telegram` on its older layer. With
neither, the call fails with `telegram.mtproto.missing`. Telegram can refuse a phone sign-in from the
older layer, so a sign-in over `telegram` logs the warning `telegram.mtproto.old_layer` once.

| Export | What it does |
|---|---|
| `telegramApps(env)` | The app pairs `TELEGRAM_APP<N>_ID` and `TELEGRAM_APP<N>_HASH` by name `app<N>`. A half pair throws the `BootError` `telegram.apps.half` with the missing key. |
| `pickApp(apps)` | The name of a random app, or undefined with none. |
| `connectLink(app, session, opts)` | One connection as a `TelegramLink`: `invoke`, `save` and `close`. |
| `allowOnly(link, methods)` | The link with a list of request classes. Another class throws `telegram.mtproto.method` before it is sent. |
| `readSelf(link)` | The account of the session, with one `users.GetUsers`. |
| `loginSteps(app, opts)` | The sign-in by phone: `start`, `code`, `password` and `signOut`. |
| `connectUserClient(opts)` | The `UserClient`, a wrapper with `history`, `messages`, `downloadMedia` and `sendMessage`. |

- **Link.** `invoke(method, params)` sends one request, such as `users.GetUsers`. A peer in `params` is
  an input object with its access hash, because the link sends no hidden lookup. Answers are plain
  data: a `long` is a `bigint`, and `bytes` is a `Uint8Array`.
- **Deadlines.** A connect ends after 15 s, a request after 10 s and a close after 5 s. A flood wait
  throws and never sleeps. A link does not connect again by itself.
- **Errors.** A failed request is a `TelegramCallError` with `telegram`, the error name of Telegram, and
  `seconds`, the wait of a flood error. `telegram` is null when Telegram gave no answer. `dc` is the data
  centre that a `FILE_MIGRATE` names. A server that forgot the key of the session gives
  `AUTH_KEY_UNREGISTERED`.
- **Sign-in.** Each step opens its own connection from the session of the step before, so two steps can
  run on two servers. A sign-in sends six request classes only (`LOGIN_METHODS`). A failure is a
  `LoginError` with code `code_invalid`, `code_expired`, `password_invalid`, `flood_wait`,
  `sign_up_required` or `telegram_error`. A code that Telegram sends by email is not supported.
- **UserClient.** `floodSleepThreshold`, `autoReconnect` and `logger` pass to GramJS. Without them,
  GramJS sleeps through a flood wait of 60 s or less, connects again and prints to the console.

A session string gives full access to its account. Store it sealed, and never log it.

### Move GramJS to another layer

`vendor/gramjs/<version>/` holds the tarball of `@launchwrighthq/gramjs` with its `SHA256SUMS`. One
script builds it from the npm release `telegram@2.26.22` and the schema of a TDLib commit:

```bash
bash tools/vendor/gramjs-layer.sh 42e6a5259551178d1dab54a22ad96d14bd906e20 229
```

1. Find the TDLib commit whose `td/telegram/Version.h` has the wanted `MTPROTO_LAYER`.
2. Run the script with the full commit id and the layer. It refuses a commit on another layer. It
   replaces the schema, `LAYER`, the generated types and the manifest, and deletes the old version
   folder. `PATCHES.md` in the package lists each change.
3. Point the `file:` references of `modules/telegram/ts/package.json` and
   `modules/qa/ts/package.json` at the new tarball, and move their peer ranges.
4. Write the new layer in `ts/tests/unit/mtproto/services/gramjs.test.mts`. Run `pnpm install`, then
   `pnpm lw-test telegram qa`.

The same arguments give the same tarball, byte for byte.

## Set a bot up in BotFather

No Bot API method sets the BotFather rows. `lw tg setup <bot>` sets them over an owner account, the
Telegram account that owns the bots of the project. The skill `lw-telegram-setup` runs the same steps.

1. Set an app pair from <https://my.telegram.org>: `TELEGRAM_APP0_ID` and `TELEGRAM_APP0_HASH`.
2. Run `lw tg account add <label>`. It asks for the phone, the code and the password on the terminal.
   It writes `TELEGRAM_ACCOUNT_<LABEL>_SESSION`, `_APP` and `_USER_ID` to `.env.ci` and prints no value.
   The three keys have the scope `operator`, so no app gets them.
3. Set `bots.<name>.username` and the values of `bots.<name>.setup`.
4. Run `lw --env <env> tg setup <bot>`. The dry run prints each step and opens no connection.
5. Run it again with `--apply`. An environment other than `local` and `test` asks for the username of
   the bot before the first write.

| Step | Sets | Read back by |
|---|---|---|
| `create` | The bot, when the account does not own it. It stops at 20 bots. | `getMe` |
| `token` | The env key of `setup.tokenKey`, in the env file of the environment | `getMe` |
| `inline`, `groups`, `group-privacy` | The switches. The receipt holds the inline placeholder. | `getMe` |
| `main-app` | The URL of the Main Mini App | `getMe` for on or off, the receipt for the URL |
| `privacy-link`, `description-picture`, `previews`, `splash`, `app` | The privacy policy, the files and the named Mini App | The receipt |

- **States.** A line shows `skipped` (no value in config), `done`, `open`, `set`, `blocked` or `failed`.
  The command exits 1 with a `blocked` or `failed` line.
- **Stops.** A reply that a step does not expect stops the run, and so does "too many attempts". The run prints the reply without a token,
  and the command that continues.
- **Waits.** 2 to 6 s pass between two messages. A flood wait of 60 s or less is waited for, and a
  longer one stops the run.
- **Receipt.** `<receiptsDir>/<env>/<bot>.json` holds the values, the sha256 of each file and the time of
  each step, and no secret. Commit it. A config value or a file that changes after the receipt opens the
  step again.
- **Proof.** `lw tg checklist` and the console bot page read the receipt of a config bot. A deployed app
  shows this proof only when its image holds the receipts folder.
- **Limits.** `previews` and `splash` need a Main Mini App. A new `app.shortName` is a new app, so the step
  is `blocked` until you remove it from the receipt. The phrases of BotFather sit in
  `ts/src/bots/services/setup/wording.mts`, and a changed text stops the step.

`lw tg setup` and `lw tg account` run without an app, so they work before the bot has a token.

## Commands

| Command | What it does |
|---|---|
| `lw tg menu sync [bot ...] [--force]` | Syncs the menu and the profile of each bot. One line per scope: `<bot> <scope> <language> set|deleted|unchanged`. |
| `lw tg webhook set [bot ...] [--drop]` | Sets the webhook of each webhook bot: URL, derived secret, update kinds of its features. |
| `lw tg webhook info [bot ...]` | Prints the URL, the pending count and the last error. |
| `lw tg checklist [bot ...]` | Prints the BotFather rows of config. Exit 1 when a row is to do: `getMe` shows another value, or config changed after the receipt. |
| `lw tg account add <label> [--app app<N>]` | Signs an owner account in on the terminal and writes its three keys to `.env.ci`. Without `--app`, it takes a random pair. |
| `lw tg account list` | Prints each label with its app, and the keys that are missing. |
| `lw tg account check <label>` | Connects, and proves that the session is the account of the `_USER_ID` key. |
| `lw tg account rm <label>` | Signs the account out of Telegram, then removes its keys. Without the `_APP` key it cannot sign out: it removes the keys and says that the session can still be alive. |
| `lw tg setup <bot> [--account <label>]` | The dry run of a setup. |
| `lw tg setup <bot> --apply [--step <step>]` | Sets the open steps in order. `--from <step>` starts at a step. |

`lw tg` boots every provider that the project exports. A project provider that requires an opt-in
provider, such as `telegram.stars`, needs that provider in a `*.provider.mts` file in the providers
folder of the node app. Without it, `lw tg` stops and names both providers.

No command prints a token, a session, a phone number, a password or a webhook secret.

## Tables

`telegram_bots`, `telegram_sessions`, `telegram_blocked`, `telegram_users`, `telegram_roles`,
`telegram_chats`, `telegram_links` and `telegram_leases` (table keys `telegram.bots`,
`telegram.sessions`, `telegram.blocked`, `telegram.users`, `telegram.roles`, `telegram.chats`,
`telegram.links`, `telegram.leases`). The update dedupe writes `queue_inbound`.

`telegram_users` is the bot users table: one row per bot and Telegram user of a private chat, with
the tenant of the bot, the chat id and the locale. The runtime writes it when `users.track` is
true. `TELEGRAM_USERS.link(botId, tgUserId, userId)` sets the app user id of a row (null unlinks).
When the `notify` module is installed, notify joins `telegramRecipients` into `RECIPIENTS`: a
linked app user gets the chat ids of its rows in the tenant of the notification as `telegram`
addresses. Telegram does not import notify; notify loads telegram as an optional peer.

## Example

```ts
import { buildHonoApp, entries } from '@launchwrighthq/http';
import { defineFeature, TELEGRAM_FEATURES, telegramRoutes } from '@launchwrighthq/telegram';

// launchwright.config.ts (part)
// telegram: { webhook: { secret: env.TELEGRAM_WEBHOOK_SECRET, baseUrl: 'https://api.example.com' },
//             bots: { brand: { token: env.TELEGRAM_BOT_TOKEN_BRAND } } }

const shop = defineFeature({
  name: 'shop',
  commands: {
    async start(ctx) {
      await ctx.reply(ctx.t('shop.welcome'), { keyboard: [[{ text: ctx.t('shop.open'), action: 'shop:open', args: ['main'] }]] });
    },
  },
  actions: {
    async 'shop:open'(ctx) {
      await ctx.edit(ctx.t('shop.section', { name: ctx.callback?.args[0] }));
    },
  },
  menu: [{ command: 'start', description: 'shop.menu.start', priority: 10 }],
});

app.get(TELEGRAM_FEATURES).add(shop);
entries.node(buildHonoApp(app, [telegramRoutes]), 3000);
```

## Console

`@launchwrighthq/telegram/console` gives the extension `telegramConsole`. It needs the `console`
and `api` modules. Each read is filtered to the tenant of the actor. A config bot without
`tenantId` belongs to the default tenant. No answer and no audit row holds a bot token.

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.telegram.bots.list` | GET | `/v1/console/bots` | `telegram.bots.read` |
| `console.telegram.bots.get` | GET | `/v1/console/bots/:id` | `telegram.bots.read` |
| `console.telegram.bots.add` | POST | `/v1/console/bots` | `telegram.bots.write` |
| `console.telegram.bots.disable` | POST | `/v1/console/bots/:id/disable` | `telegram.bots.write` |
| `console.telegram.bots.menu-sync` | POST | `/v1/console/bots/:id/menu-sync` | `telegram.bots.write` |
| `console.telegram.bots.webhook` | POST | `/v1/console/bots/:id/webhook` | `telegram.bots.write` |

- `GET /bots` makes no Telegram call. `GET /bots/:id` reads `getMe` and `getWebhookInfo` and gives
  the BotFather checklist and the webhook state. A row that the setup receipt proves is `done`. When Telegram refuses, `remoteError` tells why. A broken receipt puts its message there too, beside the state of Telegram.
- `POST /bots` adds a bot by token (`token`, `name`, `transport`). It needs a token vault with
  `write`. A bot of config or of another tenant answers 409 `telegram.bots.taken`.
- `POST /bots/:id/disable` turns a database bot off. A config bot answers 409 `telegram.bots.static`.
- Lists take `page` and `pageSize` (default 25, at most 200) and give `{ rows, total }`, newest first.
- A refusal keeps the module code: 400 `telegram.api.unauthorized` (a bad token), 502 for another
  Bot API failure.
- Each write writes one audit row, for example action `telegram.bots.disable` with the state
  before and after.

The provider registers the leaves.

```ts
consoleRoutes(app, { extensions: [telegramConsole] });
```

## User data

The `telegram` user data hook (`telegramUserDataHook`, order 50) runs in the erasure of a user.
It deletes the `telegram_users` rows of the user, the blocked entry of each private chat, the deep
link tokens, and each role whose Telegram user no other row of the tenant names. A group chat
bound to the user loses its binding: other members share it. Its export gives the roles and the
bound chats. `username` of `telegram_users` is personal. The session values expire
(`telegram.sessions.ttlMs`, 24 hours by default). Boot registers the hook when the app binds
`USER_DATA`.

## Tests

```bash
pnpm --filter @launchwrighthq/telegram test
pnpm --filter @launchwrighthq/telegram typecheck
```

No test calls Telegram. `fakeLinks(fakeSignIn())` of `./testing` gives `loginSteps` a scripted sign-in
with the code `12345`, and `fakeTelegramLink(script)` answers single requests. Every Bot API call goes to `FakeBotApi`, a fake at the `fetch` level that
records calls and plays scripted answers (429 with `retry_after`, 403, 5xx, network failures).
`profilePhotoOf(botId)` of the `./testing` class gives the type and the file of the last
`setMyProfilePhoto` of a bot, or undefined after `removeMyProfilePhoto`. The
database tests use PGlite. The contract suites run on every driver of the three kinds. The GramJS
tests load the vendored package and open no connection. `tests/integration/provider.test.mts`
boots replicas on the test Postgres against `serveFakeTelegram`: `/version` and the menu sync of
one release across two replicas.

## Fake Telegram server

`FakeBotApi`, `serveFakeTelegram`, the `/__tg` chat page, `makeUpdate` and `TEST_USER` live in the
public QA library `launchwrighthq/qa`. The package depends on it as
`@launchwrighthq/qa-engine`, the same pin as module `qa`, and `./testing` re-exports them from the
library's `./telegram-fake` export with the same names. The fake server throws an error class of the
library with the same `telegram.fake.*` codes, so match an error by `code`.

`serveFakeTelegram` serves the `FakeBotApi` state over HTTP on loopback, for
`lw qa telegram`. Set `telegram.apiUrl` to its `url`. It refuses to start when `env` is
`production` (`telegram.fake.production`) and refuses a host that is not loopback
(`telegram.fake.host`).

```ts
import { serveFakeTelegram } from '@launchwrighthq/telegram/testing';

const fake = await serveFakeTelegram({
  env: 'development',
  bots: [{ username: 'shop_bot', token }],
  personas: [{ id: 'owner', telegramId: 5001, firstName: 'Grace' }],
  webhook: { url: 'http://127.0.0.1:3000/tg/bots/{botId}', secret: webhookMasterSecret },
});
// fake.url, fake.api (the shared FakeBotApi), await fake.close()
```

| Path | What it serves |
|---|---|
| `/bot<token>/<method>` | Each method that `FakeBotApi` answers. JSON, form and multipart bodies, and query strings. An unknown token gets 401. `getUpdates` with `timeout` waits for an update (long poll). |
| `/file/bot<token>/<path>` | A file that a bot uploaded. `getFile` gives its `file_path`. |
| `/__tg` | The chat page: the bots, one chat per persona, text, photos, inline and reply keyboards, the menu button, invoices. |
| `/__tg/api/state` | The chat page state: `?bot=<username>&persona=<id>`. |
| `/__tg/api/send`, `callback`, `webapp`, `pay` | The persona actions, `POST` with `{ bot, persona, ... }`. |

Each persona action makes an update. A bot that called `setWebhook` gets it at its URL with its
`secret_token`. Else, with the `webhook` option, the update goes to `url` (`{botId}` becomes the bot
id) with the header that the engine derives from the master `secret`. Else `getUpdates` returns it.

A `web_app` button opens the Mini App URL with `#tgWebAppData=<initData>`, signed with the bot token
for the persona. An invoice (`sendInvoice`, or a button with a `createInvoiceLink` URL) shows a pay
button. It sends `pre_checkout_query`; after `answerPreCheckoutQuery` with `ok`, the bot gets a
`successful_payment` message.

The page marks its parts for Playwright: `data-qa-chat="<bot>:<persona>"`, `data-qa-message`,
`data-qa-from` (`bot`, `user` or `service`), `data-qa-text`, `data-qa-photo`,
`data-qa-inline-button`, `data-qa-kind`, `data-qa-reply-button`, `data-qa-menu-button`,
`data-qa-invoice`, `data-qa-pay`, `data-qa-paid`, `data-qa-notice`, `data-qa-error`, and
`data-qa-input`. The input has the name `Message`, and the send button has the name `Send`.

## Links

- Reference: [telegram](../../docs/site/reference/modules/telegram.md).
- Guide: [Telegram](../../docs/site/digging-deeper/telegram.md).
