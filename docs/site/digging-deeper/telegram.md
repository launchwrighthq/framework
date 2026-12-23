---
title: Telegram
sources:
  - modules/telegram/README.md
  - modules/telegram/module.toml
  - modules/telegram/env.toml
  - modules/telegram/ts/src/config.mts
  - modules/telegram/ts/src/tokens.mts
  - modules/telegram/ts/src/provider.mts
  - modules/telegram/ts/src/routes.mts
  - modules/telegram/ts/src/http/webhook.mts
  - modules/telegram/ts/src/engine/services/feature.mts
  - modules/telegram/ts/src/engine/services/context.mts
  - modules/telegram/ts/src/engine/services/wizard.mts
  - modules/telegram/ts/src/engine/services/screen.mts
  - modules/telegram/ts/src/engine/services/navigator.mts
  - modules/telegram/ts/src/engine/services/sender.mts
  - modules/telegram/ts/src/engine/services/runtime.mts
  - modules/telegram/ts/src/engine/services/offer.mts
  - modules/telegram/ts/src/engine/services/confirm.mts
  - modules/telegram/ts/src/engine/services/pagination.mts
  - modules/telegram/ts/src/engine/services/loader.mts
  - modules/telegram/ts/src/drivers/state/contract.mts
  - modules/telegram/ts/src/drivers/rate-gate/db.mts
  - modules/telegram/ts/src/engine/services/bot-api.mts
  - modules/telegram/ts/src/services/links.mts
  - modules/telegram/ts/src/services/user-search.mts
  - modules/telegram/ts/src/services/version.mts
  - modules/telegram/ts/src/services/whoami.mts
  - modules/telegram/ts/src/services/ping.mts
  - modules/telegram/ts/src/services/cancel.mts
  - modules/telegram/ts/src/services/media.mts
  - modules/telegram/ts/src/services/locale.mts
  - modules/telegram/ts/src/services/setlang.mts
  - modules/telegram/ts/src/services/deeplink.mts
  - modules/telegram/ts/src/services/alert.mts
  - modules/telegram/ts/src/services/maintenance.mts
  - modules/telegram/ts/src/services/admission.mts
  - modules/telegram/ts/src/services/log-scrub.mts
  - modules/telegram/ts/src/menu/services/menu-sync.mts
  - modules/telegram/ts/src/menu/services/release-sync.mts
  - modules/telegram/ts/src/commands/tg.command.mts
  - modules/telegram/ts/src/commands/tg-account.mts
  - modules/telegram/ts/src/commands/tg-setup.mts
  - modules/telegram/ts/src/miniapp/services/startapp.mts
  - modules/telegram/ts/src/bots/services/checklist.mts
  - modules/telegram/ts/src/bots/services/setup/*.mts
  - modules/telegram/ts/src/bots/services/manager.mts
  - modules/telegram/ts/src/bots/services/leases.mts
  - modules/telegram/ts/src/bots/services/activation.mts
  - modules/telegram/ts/src/bots/services/managed-hooks.mts
  - modules/telegram/ts/src/bots/services/leased-bot.mts
  - modules/telegram/ts/src/bots/services/managed-sync.mts
  - modules/telegram/ts/src/mtproto/services/*.mts
  - modules/telegram/ts/src/testing/index.mts
  - modules/telegram/ts/src/testing/fake-link.mts
  - modules/telegram/stubs/apps/api/src/telegram/start.feature.mts
synced:
  commit: dde8dea94
  hash: sha256:c83acf9149f890101abe17a0194baed0ff4004c3dd2b01dabd367a0fbfa4b6dc
---

# Telegram

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
  - [Bots and Tokens](#bots-and-tokens)
  - [Webhook or Polling](#webhook-or-polling)
- [Defining a Feature](#defining-a-feature)
  - [Commands and Buttons](#commands-and-buttons)
  - [Messages, Updates and Middlewares](#messages-updates-and-middlewares)
  - [Access Rules](#access-rules)
  - [Sessions](#sessions)
- [Wizards](#wizards)
- [The UI Router](#ui-router)
- [State and Offers](#state-and-offers)
- [UI Helpers](#ui-helpers)
  - [Confirm](#confirm)
  - [Pagination](#pagination)
  - [Loaders](#loaders)
- [Sending Messages](#sending-messages)
- [Media and Files](#media-and-files)
- [The Command Menu](#the-command-menu)
- [Ready-made Commands](#ready-made-commands)
- [Users, Chats and Links](#users-chats-and-links)
- [Mini Apps](#mini-apps)
- [Managed Bots and Leases](#managed-bots)
  - [Activation](#managed-activation)
  - [Owner Hooks](#managed-owner-hooks)
  - [The Leased Bot](#managed-leased-bot)
- [BotFather Setup](#botfather-setup)
  - [Owner Accounts](#owner-accounts)
  - [Running a Setup](#running-a-setup)
  - [The Setup Receipt](#the-setup-receipt)
- [User Accounts](#user-accounts)
- [Operations](#operations)
- [Telegram Commands](#telegram-commands)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `telegram` module runs Telegram bots in your project. It gives you a bot engine with its own
Bot API client, a webhook route for each bot, polling with a leader lock, features, one access
policy, keyboards, wizards and sessions. This page builds a bot for the `podcasts` project. The bot
answers `/start` and `/latest`, runs a short wizard that picks a topic, and sends under the limits
of Telegram. Campaigns to many readers are the `broadcasts` module, which sends through the
`telegram` channel of [notifications](notifications.md). The module is TypeScript only.

## Adding the Module {#adding-the-module}

```bash
lw add telegram
```

`lw add` also adds the modules that `telegram` requires: `kernel`, `db`, `http`, `queue`, `cache`,
`i18n`, `rbac` and `secrets`. It writes `modules.telegram` in `launchwright.config.ts` and merges
the env keys `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` into `env.toml`. It also writes two
files that your project owns: `apps/api/src/telegram/start.feature.mts` and
`locales/en/bot.json`.

The submodules `engine`, `menu`, `bots` and `miniapp` are on by default. The submodule `console`
needs the modules `console` and `api`. The submodule `stars` needs `payments`. The submodule
`mtproto` needs the npm package `@launchwrighthq/gramjs`. [User Accounts](#user-accounts) explains it.

## Configuration {#configuration}

The config section is `telegram`. The `podcasts` bot has one webhook bot, and the sender keeps its
default limits:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    // ...
    telegram: {
      webhook: { secret: process.env['TELEGRAM_WEBHOOK_SECRET'], baseUrl: 'https://api.podcasts.example' },
      bots: { podcasts: { token: process.env['TELEGRAM_BOT_TOKEN'] } },
      users: { track: true },
    },
  },
});
```

A missing key fails `app.boot()` with a `BootError` that names the key and the env file, for
example `telegram.webhook.secret` or `telegram.bots.podcasts.token`.

### Bots and Tokens {#bots-and-tokens}

`bots.<name>` declares one bot. The name is lower case and starts with a letter. The `token` has
the form `<bot id>:<secret>`. A bot that keeps its token in a vault other than `config` gives `id`
instead.

| Key | Default | What it does |
|---|---|---|
| `bots.<name>.token` | none | The token. Required with the `config` vault, and the fallback of a config bot with another vault. |
| `bots.<name>.id` | from the token | The bot id. Required when the token is not in config. |
| `bots.<name>.transport` | `webhook` | `webhook` or `polling`. |
| `bots.<name>.manager` | `false` | The bot adopts managed bots from its `managed_bot` updates. |
| `vault.default` | `config` | The token vault: `config`, `secrets` or `sealed`. |

The `secrets` vault reads the token from the `secrets` module, and `sealed` keeps it encrypted in
the table `telegram_bots`. The `sealed` vault needs `secrets.sealed` and a sealing key in the
process. Without them, boot fails with `telegram.config` that names `telegram.vault.default`, and
the cause carries `secrets.sealed.key`. `BotRegistry` (from `@launchwrighthq/telegram/bots`) also holds bots that
you add at run time with `add({ token, name })`.

A config bot with a `token` also works beside the `sealed` or `secrets` vault. The registry asks the
vault first, and uses the config token when the vault has none.

### Webhook or Polling {#webhook-or-polling}

`TELEGRAM` is the runtime of the module. It receives webhook updates, runs the router, sets
webhooks and starts pollers. Import it with `import { TELEGRAM } from '@launchwrighthq/telegram'`.

A webhook bot receives each update at `POST /tg/bots/:botId` (route id `telegram.webhook`). Mount
the route in the API app:

```ts
import { buildHonoApp, entries } from '@launchwrighthq/http';
import { telegramRoutes } from '@launchwrighthq/telegram';

entries.node(buildHonoApp(app, [telegramRoutes]), 3000);
```

The route checks the secret header, then the bot, then the JSON body. It dedupes the update id
through `queue_inbound` and answers 200 at once. The update runs after the answer. A second
delivery of one update id answers `{ ok: true, duplicate: true }` and does not run.

At most `telegram.webhook.maxInFlight` updates run at once in one process (default 32). Over the
cap, the route answers 503 with `Retry-After: 1` and `{ ok: false, error: 'busy' }`, before the
dedupe, so Telegram sends the update again later. A burst of updates then never holds more database
connections than the cap allows. `app.get(TELEGRAM).inFlight` gives the slots in use.

Run `lw tg webhook set` once per environment so that Telegram knows the URL. A bot with transport
`polling` needs no public URL. Call `app.get(TELEGRAM).startPolling()` in the process that polls.
Each poller works only while it holds the leader lock `telegram.polling:<botId>`, so a second
replica waits as a standby. Telegram refuses two pollers of one token, so use the webhook with
more than one replica.

## Defining a Feature {#defining-a-feature}

A feature is one unit of bot behavior. `defineFeature` checks the manifest and returns it. You add
it to the registry of the app:

```ts
import { defineFeature, TELEGRAM_FEATURES } from '@launchwrighthq/telegram';

export const episodes = defineFeature({
  name: 'episodes',
  commands: {
    async start(ctx) {
      await ctx.reply('Welcome to Podcasts.', {
        keyboard: [[{ text: 'Latest episode', action: 'episodes:latest' }]],
      });
    },
    async latest(ctx) {
      await ctx.reply('Latest: The Daily Build #42');
    },
  },
  actions: {
    async 'episodes:latest'(ctx) {
      await ctx.answer();
      await ctx.reply('Latest: The Daily Build #42');
    },
  },
  menu: [
    { command: 'start', description: 'bot.menu.start', priority: 10 },
    { command: 'latest', description: 'bot.menu.latest', priority: 20 },
  ],
});

app.get(TELEGRAM_FEATURES).add(episodes);
```

A menu entry must name a command of the same feature, or `defineFeature` throws. Two features that
claim one command, action or wizard on one bot fail. The field `bots` limits a feature to some
bots, by the config name (`podcasts`), by `db:<id>` or `managed:<id>`, or by `db:*` and `managed:*`.

### Commands and Buttons {#commands-and-buttons}

A command name has 1 to 32 characters of `a-z`, `0-9` and `_`. A button route is
`<namespace>:<action>`, and the key of `actions` is that route. The context `ctx` gives
`reply`, `edit`, `answer`, `t`, `keyboard`, `help` and `session`. `ctx.t(key)` reads an i18n key in
the locale of the user. `ctx.edit` changes the message of a button tap, and an edit to the same text
is not an error.

Callback data of 64 bytes or less goes in the button. Longer data goes into the session store under
a short hash. The codec never cuts data. A tap on an expired hash answers "This button is no longer
active."

A button takes a `style`: `danger` (red), `success` (green) or `primary` (blue).
`button.switchChosenChat` lets the user pick a chat for an inline query. `inlineKeyboard(spec)` builds
a keyboard of links without a context, for example in a job.

The router runs in this order: the middlewares of every feature, the handlers of `updates`, a
command, a button tap, a running wizard, and then the `messages` handlers by `priority`.

### Messages, Updates and Middlewares {#messages-updates-and-middlewares}

A feature has three more hooks. `messages` handles text that is no command. `updates` handles one
update kind, such as `my_chat_member`. `middlewares` wrap every update. Each `messages` entry has a
`priority`, and the entries of all features run in ascending order. A handler calls `next()` when
the message is not for it:

```ts
const guard = defineFeature({
  name: 'guard',
  messages: [
    {
      priority: 100,
      async run(ctx, next) {
        if (!ctx.message?.text?.startsWith('http')) return next();
        await ctx.reply('Send the title of an episode, not a link.');
      },
    },
  ],
  updates: {
    my_chat_member: async (ctx) => {
      await ctx.session('topic').clear();
    },
  },
  middlewares: [
    async (ctx, next) => {
      ctx.state['startedAt'] = Date.now();
      await next();
    },
  ],
});
```

A `messages` handler gets a message with text or a caption. Set `withoutText: true` to get a photo, a
contact or a service message too. A running wizard does not take such a message. A middleware runs
before a wizard, so a step that must see every message first belongs there.

A middleware that does not call `next()` stops the update. `ctx.state` carries values from a
middleware to the handlers that run after it.

### Access Rules {#access-rules}

One policy decides the gate of a handler, the menu and `/help`. A rule is a role, a list of roles,
or `{ roles, permission, chats, test }`. Set a rule on a feature, a command, an action or a message
handler. A command that a user may not run behaves as an unknown command. A tap on a refused action
shows an alert.

Each refusal writes the log line `telegram.access.refused` with the bot, the user and the name of the
entry. Set `access.refusals: 'silent'` to show the user nothing. A refused tap then gets an empty
answer, so its spinner stops.

Config bots get their roles from `telegram.access`:

```ts
telegram: {
  // ...
  access: { roles: { admin: [5001] }, defaultRoles: ['user'] },
},
```

`access.roles.<name>` lists Telegram user ids. Set `access.provider: 'db'` to keep roles in the
table `telegram_roles`. Then the private commands `/grant`, `/revoke` and `/roles` work for the role
in `access.adminRole`, and `/grant` gives only the roles in `access.grantable`. A grant that adds a
row emits `botRoleGranted`, and a revoke that deletes a row emits `botRoleRevoked`.
[Events](events.md#the-event-register) lists the payloads.

### Sessions {#sessions}

`ctx.session(kind)` returns a handle with `get`, `set` and `clear`. The value belongs to one bot,
one chat and one user. A session lives `sessions.ttlMs` (24 hours by default).

```ts
await ctx.session('topic').set('engineering');
const topic = await ctx.session('topic').get<string>();
```

Without `sessions.default`, the driver is `db` when the `db` provider is bound, else `memory`. The
`db` driver keeps the sessions in the table `telegram_sessions`, so run `lw db migrate` first. The
`memory` driver forgets sessions when the process stops, and each replica has its own. A deployed
environment refuses `memory` with `kernel.driver.local`. Use `sessions: { default: 'cache' }` or
`'db'` there. Both drivers have the capability `shared`.

## Wizards {#wizards}

A wizard is a dialog of several steps. `reduce` and `render` are pure functions of the state. The
engine stores the state in the session, signs each button and shows the view. This wizard asks
the topic of a `podcasts` subscription:

```ts
import { defineWizard } from '@launchwrighthq/telegram';

interface Subscribe {
  topic?: string;
}

export const subscribe = defineWizard<Subscribe>({
  id: 'subscribe',
  start: () => ({}),
  reduce(state, event) {
    if (event.type === 'action' && event.action === 'topic') return { done: { topic: event.args[0] as string } };
    return { state };
  },
  render: () => ({
    text: 'Which topic?',
    buttons: [[{ text: 'Engineering', action: 'topic', args: ['engineering'] }, { text: 'Design', action: 'topic', args: ['design'] }]],
  }),
  finish: (state) => `You follow ${state.topic}.`,
});
```

List the wizard in `wizards: [subscribe]` of a feature. Start it from a handler with
`ctx.startWizard('subscribe')`. The actions `back` and `cancel` are built in. A wizard button holds
a signature that the engine checks with `safeEqual`. A tap works only on the message that shows
the wizard now, and only with an action that this message offers. Any other tap gets the expired
text. A wizard session lives `ttlMs` of the wizard, else `wizards.ttlMs` (30 minutes by default).

Three optional hooks take the context:

| Hook | When it runs |
|---|---|
| `resolve(state, event, ctx)` | Before `reduce`, for a lookup of the typed answer. `reduce` reads the result as `event.resolved`. |
| `finish(state, actor, ctx)` | Once, with the finished state. A returned text replaces the last view. |
| `after(state, ctx)` | After the last message is out, for an answer of its own. |

When a second text moves the wizard during a lookup, the first text runs again on the new state. When
a command ended the wizard, the text goes to your message handlers. A view takes
`parseMode: 'HTML'`, as do `confirm` and `mountPager`. Escape the values that you put in the text.

`runWizard(subscribe, undefined, events)` runs a wizard with no I/O, which makes it easy to test.

## The UI Router {#ui-router}

The router builds a bot from screens, the way a web router builds a site from routes. A route has a
path with params, a `load` for data, a `view` for the screen, and an `access` guard. The navigator
keeps a back stack per user in the session, renders one screen in one message, and adds Back and
Home. `defineRouter` returns a feature, so access, i18n and the menu work as before. This router
lists the `podcasts` subscriptions and opens one:

```ts
import { defineRouter, link, redirect, route } from '@launchwrighthq/telegram';

export const panel = defineRouter({
  name: 'panel',
  home: 'home',
  routes: [
    route('home', {
      view: () => ({ text: 'Your podcasts.', rows: [[link('Subscriptions', 'subs')]] }),
    }),
    route('subs', {
      load: (ctx) => listSubscriptions(ctx),
      view: (_ctx, { data }) => ({ text: `You follow ${data.length} topics.`, rows: data.map((s) => [link(s.title, `subs/${s.id}`)]) }),
    }),
    route('subs/:id', {
      load: async (ctx, { params }) => (await findSubscription(ctx, params.id)) ?? redirect('subs'),
      view: (_ctx, { params }) => ({ text: `Subscription ${params.id}` }),
    }),
  ],
  commands: { start: 'home', subs: 'subs' },
});
```

A button from `link(label, path)` moves to that route. The navigator adds a Back button that pops
to the screen below, and a Home button that returns to `home`, once the user is past the home
screen. A view sets `fresh: true` to send a new message instead of editing the current one.

`/start` renders the home route, and `/help` lists the visible commands. A `/start <payload>` deep
link maps to a path, so `t.me/bot?start=subs_42` opens `subs/42`. An unknown payload opens home.

A route with `access` that the actor fails answers the denied alert and renders no body. A `load`
that returns `redirect(path)` renders that path instead. An unknown path renders the `*` fallback
route. A route with `prompt: true` sends the next text message to its `onText`.

For a one-screen menu, `command` and `buttons` build a router in one line:

```ts
import { buttons, command } from '@launchwrighthq/telegram';

export const menu = command('/menu', buttons(['Rotate', 'Disable', 'Delete']));
```

Each label becomes a link to a child route of its slug, such as `rotate`.

> [!NOTE]
> Use the router for navigation and a [wizard](#wizards) for input. A wizard that
> `ctx.startWizard` opens from a screen returns to the screen when it finishes.

## State and Offers {#state-and-offers}

The state store keeps a keyed value behind a button, with an optional lifetime and use count. It is
the driver kind `telegram.state`, with the drivers `memory`, `db`, `redis` and `fake`. Without
`state.default`, the driver is `db` when the `db` provider is bound, else `memory`. The `memory`
driver forgets on restart and each replica keeps its own, so a deployed environment refuses it with
`kernel.driver.local`. Use `db` (table `telegram_state`) or `redis` there. Both have the capability
`shared` and `durable`.

```ts
telegram: {
  // ...
  state: { default: 'db' },
},
```

An offer is a button whose action and data live in the store, not in the button. `ctx.offer`
writes the action and the data and returns an id. `offerButton(text, id)` builds the button. A tap
resolves the data server-side, spends one use, and runs the action with the data in `ctx.offerData`.
This `podcasts` bot offers a one-time pro plan trial that expires in an hour:

```ts
import { defineFeature, offerButton } from '@launchwrighthq/telegram';

export const trial = defineFeature({
  name: 'trial',
  commands: {
    async trial(ctx) {
      const id = await ctx.offer({ action: 'trial:claim', data: { plan: 'pro' }, ttlMs: 60 * 60_000, uses: 1 });
      await ctx.reply('Claim a pro trial?', { keyboard: [[offerButton('Claim', id)]] });
    },
  },
  actions: {
    async 'trial:claim'(ctx) {
      await ctx.answer();
      const { plan } = ctx.offerData as { plan: string };
      await ctx.reply(`Claimed the ${plan} trial.`);
    },
  },
});
```

The button holds only the id, so a long payload never meets the 64-byte callback limit, and a user
cannot forge the data. A tap after the lifetime, or a second tap past `uses`, answers the expired
notice and runs no handler. Omit `ttlMs` for an offer that never expires, and `uses` defaults to 1.

## UI Helpers {#ui-helpers}

Three helpers build common screens on the state store. Import each from `@launchwrighthq/telegram`.

### Confirm {#confirm}

`confirm(ctx, { text, onYes, data })` sends a yes and no dialog and stores the data under a token.
It runs `onYes` only on a yes tap, and the handler reads the data with `takeConfirm`. A no tap, an
expired token or a second tap runs no handler. `confirmFeature()` ships the same as a drop-in
feature. A dialog lives `ttlMs`, else `confirm.ttlMs` (10 minutes by default).

```ts
import { confirm, takeConfirm } from '@launchwrighthq/telegram';

await confirm(ctx, { text: 'Delete this subscription?', onYes: 'subs:delete', data: { id: 42 } });
// in the 'subs:delete' action:
const { data } = await takeConfirm<{ id: number }>(ctx);
```

### Pagination {#pagination}

`mountPager(def)` builds a pager that edits the message in place on a page tap, so no state lives in
the button. `paginate(items, page, perPage)` is the pure slice behind it.

### Loaders {#loaders}

`loader(ctx, { work })` sends a working message, animates it on a cadence, and settles it to the
result of `work`. It backs off to a `retry_after` when a frame edit hits one. A `key` dedupes an
in-flight loader, so a second call with a live key starts no second message. The cadence is
`cadenceMs`, else `loader.cadenceMs` (1500 ms by default). A `retry_after` over
`transport.floodCapSec` ends the backoff.

```ts
import { loader } from '@launchwrighthq/telegram';

const episode = await loader(ctx, { key: 'render', work: () => renderEpisode(ctx), settle: (e) => e.title });
```

## Sending Messages {#sending-messages}

`ctx.reply` sends through `TELEGRAM_SENDER`. Use the token in code that has no context, for
example in a job:

```ts
import { TELEGRAM_SENDER } from '@launchwrighthq/telegram';

const sender = app.get(TELEGRAM_SENDER);
```

The sender waits for a free slot for the chat (one message per second, and 20 per minute in a
group) and for the bot (29 per second). A 429 answer pauses the chat for `retry_after` and sends the
same call again, so a message is not lost. The limits are the keys `limits.perBotPerSec`,
`limits.perChatPerSec` and `limits.perGroupPerMin`.

A `retry_after` over `transport.floodCapSec` (60 seconds by default) is a flood wait too long to
honor. The sender rethrows it and logs `telegram.transport.flood_capped`, so a broken job does not
wait minutes per message. A reply still goes out while such a pause of a campaign runs, because Telegram
may take a message in another chat. Every error string redacts the bot token.

A 5xx answer and a connection that never opened are tried again 3 times (`limits.maxServerRetries`).
Any other network failure, such as a reset, is `maybe_sent`. Telegram may have taken the call, so
the sender does not send a `send*`, `copy*` or `forward*` call again.

`deliver()` returns `{ status: 'ok' | 'retry' | 'permanent' }` and never throws a Bot API error.
An `ok` result holds the sent `message`. In a job, pass `onPause: 'retry'` so that the worker does not
sleep on a paused bot. The answer is then `{ status: 'retry', reason: 'rate_limited', afterMs }`, and
the job runs again after `afterMs`. The `telegram` channel of `notify` uses `deliver()`. A chat that answers 403 `blocked` goes into the set
`TELEGRAM_BLOCKED`, and the set emits `chatBlocked`. When the user starts the bot again, the chat
leaves the set and the set emits `chatUnblocked`.

`@launchwrighthq/telegram/bot-api` gives the Bot API client alone: `BotApi`, `TelegramApiError` and
the Bot API types. It imports only the kernel, so a module such as `notify` sends a message without
the bot engine.

A call with a file (`inputFile(bytes, name, type)`) is multipart, and a call without a file is
JSON. The client writes the multipart body as bytes. A text field such as `caption` keeps its
UTF-8 bytes, so an LF stays an LF. A `"`, a CR or an LF of a file name is percent-encoded.

> [!NOTE]
> The `memory` rate gate counts the slots of one process, so two replicas together can pass the
> limit of 29 messages per second. A deployed environment refuses it with `kernel.driver.local`.
> Without `rateGate.default`, the gate is `db` when the `db` provider is bound: it counts fixed
> windows in the table `telegram_state`, shared by every replica on one database. `cache` counts
> fixed windows on a shared Redis.

## Media and Files {#media-and-files}

`sendMedia` sends a `photo`, `document`, `video`, `animation`, `audio` or `voice`, and caches the
`file_id` that Telegram returns. The cache key is `fileid:<botId>:<hash>` in the state store, where
the hash is the SHA-256 of the bytes. The next send of the same bytes for the same bot reuses the
`file_id` and uploads nothing. A send by a `file_id` that Telegram no longer accepts drops the entry
and uploads the bytes again.

```ts
import { sendMedia } from '@launchwrighthq/telegram';

const message = await sendMedia(sender, api, state, chatId, 'photo', { bytes, contentType: 'image/png' }, { caption: 'This week' });
```

The call takes the sender (`TELEGRAM_SENDER`), the Bot API client of the bot, the state store
(`TELEGRAM_STATE`), the chat id, the kind, the asset and the Bot API fields such as `caption` or
`reply_markup`. A changed asset has a new hash, so it uploads once and caches again.

## The Command Menu {#the-command-menu}

Each `menu` entry of a feature goes into the "/" menu of the bot. A router built with
`defineRouter` needs no hand-written entry: the sync builds the menu from the router's `commands`.
`description` is an i18n key, so the menu has one text for each language of the `i18n` module. A
menu over 100 commands throws `telegram.menu.over_cap`, which names the bot and the scope.

```bash
lw tg menu sync
```

The command sets the menu of each bot and the profile of `bots.<name>.profile` (name,
description, short description and menu button). A text is plain or `{ key, values }`, an `i18n` key
with its placeholder values. A text over the limit of Telegram is cut, and the log line
`telegram.profile.cut` names it. The command prints one line per scope in the form
`<bot> <scope> <language> set|deleted|unchanged`. A hash per scope and language skips an unchanged
menu. `--force` sets all of them again. A hash lives `menu.hashTtlMs` (365 days by default). A lost
hash costs one more Bot API call.

The sync sets the scopes `default`, `all_group_chats` and `all_chat_administrators` per language,
and a private chat scope for a user whose menu differs from the default. `menu.groupAdminRoles`
lists the bot roles a group administrator holds, so the administrator scope shows the commands they
may run. The access rules of a feature filter each scope, so a privileged user gets a menu of its
own. `assertMenuParity` fails a visible command that reaches no scope.

After a deploy, the menu syncs by itself. At boot, a process that runs jobs syncs the menu of every
bot once per release id of the config section `stamp`. It takes the leader lock
`telegram.menu.release`, so one replica runs the sync, and it writes the key
`menu:release:<release id>` in the session store for `menu.releaseTtlMs` (365 days by default),
so a replica that boots later skips it. Release
`dev`, a local run, syncs nothing at boot. More than one replica needs a shared session driver
(`cache` or `db`), and a deployed environment refuses `memory`.

The built-in feature `telegram-version` gives `/version` to the admin role (`access.adminRole`).
The answer names the version, the release id, the build time and the environment:

```text
1.4.0 (1842-a1b2c3d)
Built: 2026-11-20T10:31:07.000Z
Environment: production
```

For any other user, `/version` is an unknown command. A project feature with a command `version`
replaces the built-in one, also when it joins the registry after boot.

## Ready-made Commands {#ready-made-commands}

Four commands ship as drop-in features. Add the ones you want to the registry:

```ts
import { cancelFeature, pingFeature, setlangFeature, whoamiFeature, TELEGRAM_FEATURES } from '@launchwrighthq/telegram';

app.get(TELEGRAM_FEATURES).add(
  whoamiFeature(),
  pingFeature(),
  cancelFeature(),
  setlangFeature({ languages: [{ label: 'English', code: 'en' }, { label: 'Espanol', code: 'es' }] }),
);
```

`/ping` replies `pong` and the round-trip time. `/whoami` replies the caller's identity: the user
id, the username, the roles and the locale. `/cancel` clears the running wizard and the router back
stack. `/setlang` shows a language picker and writes the chosen locale for the user.

The engine reads that preference for each update. After a `/setlang`, `ctx.t`, the built-in texts and
the command menu of the user follow the chosen language. The code `pt` uses `pt-BR` when the `i18n`
module has no `pt`. The engine ignores a language that the module does not have, and logs
`telegram.setlang.unsupported`. `resolveLocale` and `userLocale(ctx, translator)` read the same preference in
your own code.

When your app keeps the language of a user, bind a resolver in `TELEGRAM_LOCALE`. The engine asks it
first, and `chosen` is the language that the user picked in the bot:

```ts
import { TELEGRAM_LOCALE } from '@launchwrighthq/telegram';

app.instance(TELEGRAM_LOCALE, async ({ bot, userId, chosen }) => chosen ?? (await languageOfReader(bot.id, userId)));
```

Call `ctx.syncMenu()` in your `/start` handler to give the user a command menu in that language. An
unchanged menu makes no Bot API call. The menu sync of a deploy does not visit each user, so a user
gets a changed menu with the next `ctx.syncMenu()`.

## Users, Chats and Links {#users-chats-and-links}

Three switches keep data about the people that talk to your bots. All three are off by default.

| Key | What it keeps |
|---|---|
| `users.track` | One row per bot and user of a private chat in `telegram_users`: the chat id, the locale, write access, a block mark, the first `/start` payload, the Premium state and the last seen time. |
| `chats.track` | The groups and channels of each bot in `telegram_chats`, from `my_chat_member`. |
| `links.start` | A one-time link. `/start <token>` in a private chat links the Telegram user to an app user. |

With `users.track`, the `notify` module reads the linked rows as `telegram` addresses. A user of the
app gets the notification in the chat of the bot. The job `telegram.reach_probe` checks the users
whose write access is unknown when `reach.enabled` is `true`.

With the `auth` module, the search box of the console users page also finds the Telegram handle of a
linked row. The provider adds the hook `telegramUserSearch` to `USER_SEARCH` of `db` at boot. The
search matches the username in part, with no case, in the tenant of the list. A leading `@` is
dropped, so `@ann` and `ann` both find the user `ann`.

Mint a link in the API:

```ts
import { TELEGRAM_LINKS } from '@launchwrighthq/telegram';

const link = await app.get(TELEGRAM_LINKS).mint(userId, botId);
// link.url is https://t.me/<bot>?start=<token>, and link.expiresAt is the end of links.ttlMs
```

The module stores only the SHA-256 of the token. A new `mint` ends the older token of the user. An
expired token, or a Telegram user that another app user holds, gets a refusal.

## Mini Apps {#mini-apps}

The submodule `@launchwrighthq/telegram/miniapp` checks the `initData` that a Mini App sends. It
has no other import, so the `auth` module can use it alone.

```ts
import { verifyInitData } from '@launchwrighthq/telegram/miniapp';

const data = verifyInitData(raw, botToken, { maxAgeSec: 3600 });
```

`verifyInitData` checks the HMAC form. `verifyInitDataSignature(raw, botId)` checks the Ed25519
form with the public key of Telegram. Both call the one check of `@launchwrighthq/kernel/crypto`,
which the `auth` module calls too. Each failure has a code: `telegram.initdata.malformed`,
`signature`, `expired`, `future` or `no_user`. `encodeStartApp` and `decodeStartApp` keep a
`startapp` value in 512 characters and throw instead of cutting it.

`startappLink({ bot, app, payload })` builds a launch link `https://t.me/<bot>/<app>?startapp=<payload>`,
and `startappButton(text, opts)` makes a URL button to it. A `startapp` link opens the Mini App in
every chat type, and Telegram Desktop fires it. `referralPayload({ source, code })` builds a
`source_code` payload, and `parseReferral` reads one back.

A `/start <token>` in the chat reaches no Mini App. For the referral links of your own bot, add
`referralStartFeature` of the `referrals` module. It answers with a button that opens the Mini App
with the same payload. [The Start of Your Bot](../payments-growth/referrals.md#bot-start) shows it.

The Mini App itself is a build of the web client. With `miniApp` on its app entry, the serving
node app renders each Mini App document under the mount, default `/tg/`. Set the Mini App URL of
the bot to `<origin>/tg/`. [Client Apps](../clients-ui/client-apps.md#the-telegram-mini-app)
explains the build and the sign-in.

## Managed Bots and Leases {#managed-bots}

A manager bot creates bots for others. The podcasts app gives each partner a bot of its own: the
operator creates the bot in Telegram, and Telegram sends a `managed_bot` update to the manager bot.
The managed bot manager keeps a pool of these bots, and a lease ties one of them to an owner.

Mark a bot of the config as the manager and turn the manager on. The vault must be able to write,
because the manager keeps the token of each new bot (`sealed` or `secrets`). A leased bot gets its
updates by webhook and opens the Mini App of `managed.miniAppUrl`.

```ts
telegram: {
  bots: { podcasts: { token: env.TELEGRAM_BOT_TOKEN }, manager: { token: env.TELEGRAM_MANAGER_TOKEN, manager: true } },
  vault: { default: 'sealed' },
  webhook: { baseUrl: 'https://api.podcasts.example', secret: env.TELEGRAM_WEBHOOK_SECRET },
  managed: { enabled: true, miniAppUrl: 'https://podcasts.example/tg/' },
},
```

Boot refuses `managed.enabled` without `miniAppUrl`, without the webhook keys, or without `db`. The
pool and the leases live in `telegram_bots` and `telegram_leases`.

A new bot from an allowed creator joins the tenant: the manager seals its token in the vault. The
bot fills the `creating` lease of its creator with the same suggested username, else the only
`creating` lease of the creator, else it stays in the pool. A creator outside the allowed set gets
no row.

```ts
import { TELEGRAM_MANAGED } from '@launchwrighthq/telegram';

const manager = app.get(TELEGRAM_MANAGED);
const lease = await manager.open({ tenantId, ownerKind: 'partner', ownerId: bot.id, name: 'Morning Cast', suggestedUsername: 'morning_cast_bot' }, { tx });
await manager.leases.markCreating(lease.id, operatorTelegramId);
const link = await manager.creationLink(lease); // https://t.me/newbot/<manager>/morning_cast_bot?name=Morning%20Cast
```

`assign(leaseId, botId)` gives a pooled bot to a waiting lease instead. `end(leaseId)` frees the
bot: its menu button goes back to the default, and it answers every message with the moved card.
`suspendOwnedBy(tenantId, telegramId)` suspends the leases of every bot that an account owns, when
that account leaves the allowed set.

### Activation {#managed-activation}

`activate(leaseId)` runs the steps `token`, `webhook`, `profile`, `commands`, `menu`, `link` and
`activate` in order. Each result goes to `telegram_leases.steps` with a compare-and-set on
`version`, so two replicas never write one step twice. A failure stops the run and keeps the
message, with tokens scrubbed. The next run starts at the first step that is not done.

The `link` step calls the `link` hook of the owner once per lease. The `activate` step locks the bot
row, checks the owner of the bot again, and runs the `activated` hook in the same transaction. A
throw there keeps the lease `attached`.

`refreshProfile(leaseId)` of `ManagedBotManager` sets the profile of an active lease again from the
`profile` hook, for example after the owner renamed the bot. It gives false for a lease that is not
active.

The profile step and `refreshProfile` set the whole profile. A profile without a description or a
short description sets an empty one, so the text of an earlier face or an earlier owner of a
pooled bot does not stay in Telegram.

An owner profile can also give a `photo`: `{ type: 'static' | 'animated', bytes, contentType }`.
The step uploads it as the profile photo through the token of the leased bot, with
`setMyProfilePhoto` of the Bot API client. `photo: null` calls `removeMyProfilePhoto`, and a profile
without `photo` leaves the photo as it is. Telegram takes a profile photo only as a new upload, so
the owner gives the bytes each time. The `photo` can also be a function that reads the bytes when
the step runs.

Telegram takes a static profile photo only as a JPEG. The step skips a static photo that is not a
JPEG. A photo that is skipped, whose read throws, or that Telegram refuses fails no step: the bot
goes live without it. The lease steps keep the error, scrubbed of tokens, in `steps.photo.message`.
The next profile write tries the photo again, and a photo that Telegram takes sets `steps.photo` to
null.

The Mini App of a leased bot signs in without the token of that bot. With `managed.enabled`, the
provider binds `MINIAPP_BOTS` of `@launchwrighthq/telegram/miniapp`, and
`ManagedBotManager.serves(tenantId, botId)` answers it: true while the bot holds an active lease of
that tenant. The `auth` module registers it as the resolver `telegram.managed`, then checks the
Ed25519 signature of Telegram ([Authentication](../security/authentication.md#mini-app-of-another-bot)).

### Owner Hooks {#managed-owner-hooks}

A module that leases bots registers its owner kind in `register()` or `boot()`. The product sets
who may own a bot and the welcome card.

```ts
import { TELEGRAM_MANAGED_HOOKS } from '@launchwrighthq/telegram';

const hooks = app.get(TELEGRAM_MANAGED_HOOKS);
hooks.configure({ allowedOwner: async ({ tenantId, userId }) => operators.hasTelegram(tenantId, userId) });
hooks.registerOwner({
  kind: 'partner',
  link: (lease, { tx }) => links.defaultLinkOf(lease.ownerId, tx),
  activated: (lease, { tx }) => bots.markActive(lease, tx),
  started: (lease, start) => readers.record(lease.ownerId, start),
});
```

| Hook | Where | What it does |
|---|---|---|
| `allowedOwner({ tenantId, userId })` | `configure` | True when the Telegram account may own a managed bot. Default: every account. |
| `match({ tenantId, creatorId, username })` | `configure` | The lease that a new bot fills. |
| `card(input)` | `configure` | The welcome card and the moved card. |
| `link(lease, { tx })` | `registerOwner` | Makes the link of the lease and gives its id, once per lease. |
| `activated(lease, { tx })` | `registerOwner` | Runs in the transaction that makes the lease active. |
| `suspended(leases, reason)` | `registerOwner` | The leases that an owner change suspended. |
| `started(lease, start)`, `membership(lease, change)` | `registerOwner` | A reader started, blocked or unblocked the bot. |
| `profile(lease)` | `registerOwner` | The profile of the `profile` step and of `refreshProfile`. Default: the lease name. |
| `synced(lease, { username, firstName })` | `registerOwner` | The names that the `getMe` sync read for the bot of an active lease, after their write. |

The `partners` module registers the owner kind `partner` through `partnerBotsTelegram(app)`, as
[Partners](../payments-growth/partners.md#custom-bots) shows.

### The Leased Bot {#managed-leased-bot}

The feature `telegram-leased-bots` runs on every managed bot. In the bot of an active lease,
`/start <payload>` calls the `started` hook and sends the welcome card with a button into the Mini
App. The button carries `bot=<id>` and the payload as `startapp`. A command of
`registerCommand({ command, description, route, text, button })` answers a line and a button into
its Mini App route. Keep the features of your own bot on that bot with `bots: ['podcasts']`.

`deliver(leaseId, method, params)` sends one Bot API call through the bot of an active lease, with
the rate gate and the 429 wait of the sender. A broadcast row with a `sender` goes out this way.
A lease that is not active gives `lease_inactive`. Job `telegram.managed_sync` reads `getMe` of each
managed bot every 6 hours under a leader lock, and keeps the username and the name. Then it calls
the `synced` hook of the owner of the active lease.

## BotFather Setup {#botfather-setup}

Some settings of a bot live in BotFather, and no Bot API method sets them: inline mode, groups, the Main
Mini App, the pictures and more. `lw tg checklist` tells what is still to do. `lw tg setup` does it over
an owner account.

### Owner Accounts {#owner-accounts}

An owner account is the Telegram account that owns the bots of your project. It must belong to your
project, and the terms of Telegram apply to it. Register an app on <https://my.telegram.org> and set
its pair, then sign the account in on your terminal:

```text
TELEGRAM_APP0_ID=
TELEGRAM_APP0_HASH=
```

```bash
pnpm add @launchwrighthq/gramjs
lw tg account add owner
```

The command asks for the phone number, the code and the password. It writes three keys to `.env.ci` and
prints no value: `TELEGRAM_ACCOUNT_OWNER_SESSION`, `TELEGRAM_ACCOUNT_OWNER_APP` and
`TELEGRAM_ACCOUNT_OWNER_USER_ID`. The keys have the scope `operator`, so no app gets them. A label has 2 to
16 lower case letters and digits.

> [!WARNING]
> The session gives full access to the account. `lw tg account rm owner` signs it out of Telegram, then
> removes the three keys.

### Running a Setup {#running-a-setup}

Write the wanted values in `bots.<name>.setup`. A step with no value is skipped. File paths start at the
project root:

```ts
bots: {
  podcasts: {
    token: process.env['TELEGRAM_BOT_TOKEN'],
    username: 'podcasts_bot',
    checklist: { mainMiniApp: true, groups: false, privacyLink: true, splashScreen: true },
    setup: {
      name: 'Podcasts',
      groups: false,
      mainApp: 'https://podcasts.example/tg/',
      privacyUrl: 'https://podcasts.example/privacy',
      splash: { icon: 'assets/telegram/icon.svg', colour: '#101418' },
    },
  },
},
```

The first run is a dry run. It opens no connection and prints each step with its value and what is known.
`--apply` sets the open steps in order:

```bash
lw --env staging tg setup podcasts
lw --env staging tg setup podcasts --apply
```

| Step | Config key of `setup` | What it sets |
|---|---|---|
| `create` | `name` | The bot, when the account does not own it. An account owns 20 bots at most. |
| `token` | `tokenKey` | The env key of the token, `TELEGRAM_BOT_TOKEN` by default. |
| `inline`, `groups`, `group-privacy` | `inline`, `groups`, `groupPrivacy` | The switches. `inline` is the placeholder text, or `false`. |
| `main-app`, `privacy-link` | `mainApp`, `privacyUrl` | The Main Mini App and the privacy policy. |
| `description-picture`, `previews`, `splash` | `descriptionPicture`, `previews`, `splash` | The files. An mp4 file needs `ffprobe` on your machine. |
| `app` | `app` | The named Mini App: `shortName`, `title`, `description`, `photo` and `url`. |

An environment other than `local` and `test` asks for the username of the bot before the first write. A
reply that a step does not expect stops the run. The run prints that reply without a token, and the
command that continues:

```text
Continue with: lw --env staging tg setup podcasts --account owner --apply --from splash
```

The run waits 2 to 6 seconds between two messages. It waits for a flood wait of 60 seconds or less, and a
longer one stops it. `lw tg setup` runs without an app, so it also works before the bot has a token.

### The Setup Receipt {#the-setup-receipt}

Telegram does not read every setting back. So each applied step goes into a receipt,
`infra/telegram/<env>/<bot>.json`: the values, the sha256 of each file and the time. It holds no secret.
Commit it. `telegram.receiptsDir` sets another folder of the project.

`lw tg checklist` and the console bot page read the receipt. A row that it proves is `done`, and a row
whose config changed after the receipt is `todo`:

```text
podcasts (@podcasts_bot)
  [done] Main Mini App: on (receipt of 2026-12-22)
  [done] Allow groups: off (BotFather: Bot Settings > Allow Groups?)
  [done] Splash screen: on (receipt of 2026-12-22)
  [done] Privacy policy: on (receipt of 2026-12-22)
```

A row with no proof is `manual`: check it in BotFather. A deployed console shows the proof of a receipt only
when the image holds the receipts folder.

## User Accounts {#user-accounts}

The submodule `@launchwrighthq/telegram/mtproto` connects a user account of your project. Use the
[Userbots](userbots.md) module for a pool of accounts that read public data: it adds the storage, the
limits and one account per call. Use the submodule alone for one connection of your own:

```ts
import { allowOnly, connectLink, readSelf, telegramApps } from '@launchwrighthq/telegram/mtproto';

const { app0 } = telegramApps(process.env);
if (app0 === undefined) throw new Error('Set TELEGRAM_APP0_ID and TELEGRAM_APP0_HASH.');

const link = allowOnly(await connectLink(app0, session), ['users.GetUsers']);
try {
  const me = await readSelf(link); // { id, username, firstName }
} finally {
  await link.close();
}
```

`link.invoke(method, params)` sends one request, and a class outside the list of `allowOnly` throws
`telegram.mtproto.method` before it is sent. A peer in `params` is an input object with its access hash. A
connect ends after 15 seconds and a request after 10. A failed request throws `TelegramCallError` with
`telegram`, the error name of Telegram, and `seconds`, the wait of a flood error. The link never sleeps
through a flood wait.

`loginSteps(app)` signs an account in by phone with `start`, `code` and `password`, and ends a session with
`signOut`. A session gives full access to its account, so store it sealed.

`connectUserClient(opts)` gives a wrapper with `history`, `messages`, `downloadMedia` and `sendMessage`. Its
options `floodSleepThreshold`, `autoReconnect` and `logger` pass to GramJS.

The client is GramJS, which loads on first use. Add the npm package `@launchwrighthq/gramjs`, which is
GramJS on API layer 229. A project with the npm package `telegram` keeps working, but Telegram can refuse a
phone sign-in from its older layer. The sign-in then logs `telegram.mtproto.old_layer`. With neither
package, a call fails with `telegram.mtproto.missing`.

## Operations {#operations}

Four helpers keep a bot safe to run with more than one replica.

The admin alert sink DMs every admin when a job breaks, and never rethrows. A repeat of the same
name is muted for a window, so one broken job does not flood the admins, and `recover` sends one
notice when the condition clears. The mute lives in the state store, so two replicas agree and one
DM goes out.

```ts
import { TELEGRAM_ALERTS } from '@launchwrighthq/telegram';

const alerts = app.get(TELEGRAM_ALERTS)({ admins, dm, render, defaultLocale: 'en' });
await alerts.alert('render', 'bot.alert.render_failed');
```

The factory of `TELEGRAM_ALERTS` sets the window from the config key `alerts.windowMs`, 5 minutes by
default. It also passes the state store of `telegram`, the clock and the log, unless the call gives
its own `store`, `clock` or `log`. `new AdminAlertSink({ ..., store, windowMs })` makes a sink with
no config.

The maintenance switch drops non-admin traffic when on. `maintenanceMiddleware` reads the flag from
the state store, so a switch on one replica holds on all of them; `maintenanceFeature` adds the
middleware and a command to turn it on and off. The admission limiter runs at most one expensive
handler per user at a time: `new AdmissionLimiter(...)` rejects a second heavy handler for the same
user with `telegram.admission.busy`. `scrubLogger(inner, { token })` wraps a logger so every line
redacts the bot token.

## Telegram Commands {#telegram-commands}

| Command | What it does |
|---|---|
| `lw tg menu sync [bot ...] [--force]` | Sets the menu and the profile of each bot. |
| `lw tg webhook set [bot ...] [--drop]` | Sets the webhook of each webhook bot. `--drop` drops pending updates. |
| `lw tg webhook info [bot ...]` | Prints `<bot> url=<url> pending=<count>` and the last error, if any. |
| `lw tg checklist [bot ...]` | Prints the BotFather rows of `bots.<name>.checklist`. Exits 1 when a row is still to do. |
| `lw tg account add <label> [--app app<N>]` | Signs an owner account in and writes its three keys to `.env.ci`. |
| `lw tg account list` | Prints each owner account, its app and its missing keys. |
| `lw tg account check <label>` | Connects, and proves that the session works. |
| `lw tg account rm <label>` | Signs the account out of Telegram and removes its keys. Without the `_APP` key it only removes the keys and says so. |
| `lw tg setup <bot> [--account <label>]` | Prints what a setup would set. It opens no connection. |
| `lw tg setup <bot> --apply` | Sets the open steps. `--step <step>` runs one step, and `--from <step>` starts at a step. |

No command prints a token, a session, a phone number or a webhook secret. A bot name that is not in the registry fails with the
code `telegram.command.bot`.

## Testing {#testing}

`@launchwrighthq/telegram/testing` gives `FakeBotApi`, a fake Bot API at the `fetch` level, and
`makeUpdate`, which builds updates. No test calls Telegram. Bind `fake.fetch` as `TELEGRAM_FETCH`
and the app sends every call to the fake:

```ts
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, dbProvider } from '@launchwrighthq/db';
import { buildHonoApp, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, provider } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { TELEGRAM, TELEGRAM_FEATURES, TELEGRAM_FETCH, telegramProvider, telegramRoutes, webhookSecret } from '@launchwrighthq/telegram';
import { createTelegramTables, FAKE_API_URL, FakeBotApi, makeUpdate } from '@launchwrighthq/telegram/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { episodes } from '../src/telegram/episodes.feature.mts';

const SECRET = 'm'.repeat(40);
const TOKEN = '111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const open: App[] = [];

afterEach(async () => {
  for (const app of open.splice(0)) await app.shutdown();
});

describe('the podcasts bot', () => {
  it('answers /latest with the newest episode', async () => {
    const fake = new FakeBotApi();
    const app = createApp({
      providers: [
        dbProvider, cacheProvider, httpProvider, fixedSizingProvider, queueProvider, i18nProvider, telegramProvider,
        provider({ name: 'test-telegram-fetch', register: (a) => a.instance(TELEGRAM_FETCH, fake.fetch) }),
      ],
      config: {
        db: { driver: 'pglite' },
        queue: { default: 'fake' },
        i18n: { locales: ['en'] },
        telegram: { apiUrl: FAKE_API_URL, webhook: { secret: SECRET }, bots: { podcasts: { token: TOKEN } }, dedupe: 'db' },
      },
    });
    open.push(app);
    await app.boot();
    await createTelegramTables(app.get(DB));
    app.get(TELEGRAM_FEATURES).add(episodes);

    const response = await buildHonoApp(app, [telegramRoutes]).request('/tg/bots/111111', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret(SECRET, 111111) },
      body: JSON.stringify(makeUpdate.command('latest')),
    });
    await app.get(TELEGRAM).drain();

    expect(response.status).toBe(200);
    expect(fake.callsOf('sendMessage')).toEqual([{ chat_id: expect.any(Number), text: 'Latest: The Daily Build #42' }]);
  });
});
```

`fake.on(method, answer)` scripts an answer, and `fake.fail(method, failure, { times })` scripts a
failure such as a 429 with `retry_after`. `fake.calls` lists every recorded call. The `FakeBotApi`
also serves `serveFakeTelegram`, a loopback server with a chat page, for `lw qa telegram`. It
refuses to start when `env` is `production`. The suites `sessionContract`, `rateGateContract`,
`vaultContract` and `stateContract` run on every driver of the four driver kinds.

`FakeBotApi`, `serveFakeTelegram`, `makeUpdate` and `TEST_USER` are part of the public QA library
`launchwrighthq/qa`, which also drives the `telegram-fake` leg of a QA pass. The `./testing` export
re-exports them from the library's `./telegram-fake` export with the same names. An error of the
fake server keeps its `telegram.fake.*` code. It is an error class of the library, so match it by
`code`, not with `instanceof LaunchwrightError`.

A test of a user account opens no connection either. `fakeLinks(fakeSignIn())` gives `loginSteps` a
scripted sign-in with the code `12345`, and `fakeTelegramLink(script)` answers single requests:

```ts
import { loginSteps } from '@launchwrighthq/telegram/mtproto';
import { fakeLinks, fakeSignIn } from '@launchwrighthq/telegram/testing';

const steps = loginSteps({ apiId: 10001, apiHash: 'test-hash' }, fakeLinks(fakeSignIn()));
const { session, codeHash } = await steps.start('+447700900001');
expect(await steps.code({ session, phone: '+447700900001', codeHash, code: '12345' })).toMatchObject({ done: true });
```

A managed bot test sends `makeUpdate.managedBot(operator, { id, username })` to the manager bot
with `app.get(TELEGRAM).process(manager, update)`. The fake answers `getManagedBotToken` with a
token of that bot id, and the `fake` vault keeps it. Then `/start` updates to the new bot reach the
leased bot feature.

The writes of `ChatStore`, `BotUserStore`, `DbRoleProvider` and `TelegramLinks` take an optional `{
tx }` and then run in the transaction of the caller. See [Joining a
Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module telegram](../reference/modules/telegram.md): every config key, table, env key and command.
- [Driver kind session](../reference/drivers/telegram-session.md): the session store contract.
- [Driver kind rate-gate](../reference/drivers/telegram-rate-gate.md): the shared send slots.
- [Driver kind state](../reference/drivers/telegram-state.md): the keyed state store behind a button.
- [Userbots](userbots.md): a pool of user accounts that read public data.
- [Notifications](notifications.md): the `telegram` channel that sends through `TELEGRAM_SENDER`.
- [Broadcasts](broadcasts.md): campaigns to many chats at the rate of the bot.
- [Localization](localization.md): the i18n keys of menu entries and replies.
