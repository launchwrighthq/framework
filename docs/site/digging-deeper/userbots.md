---
title: Userbots
sources:
  - modules/userbots/README.md
  - modules/userbots/module.toml
  - modules/userbots/ts/src/config.mts
  - modules/userbots/ts/src/events.mts
  - modules/userbots/ts/src/index.mts
  - modules/userbots/ts/src/permissions.mts
  - modules/userbots/ts/src/provider.mts
  - modules/userbots/ts/src/schema.mts
  - modules/userbots/ts/src/tokens.mts
  - modules/userbots/ts/src/services/accounts.mts
  - modules/userbots/ts/src/services/call.mts
  - modules/userbots/ts/src/services/day.mts
  - modules/userbots/ts/src/services/errors.mts
  - modules/userbots/ts/src/services/exits.mts
  - modules/userbots/ts/src/services/link.mts
  - modules/userbots/ts/src/services/meter.mts
  - modules/userbots/ts/src/services/pool.mts
  - modules/userbots/ts/src/services/sign-in.mts
  - modules/userbots/ts/src/console/http/accounts.mts
  - modules/userbots/ts/src/console/http/sign-in.mts
  - modules/userbots/ts/src/console/services/gate.mts
  - modules/userbots/ts/src/testing/index.mts
  - modules/telegram/ts/src/mtproto/services/apps.mts
  - contracts/events/userbots.json
synced:
  commit: 45cf97413
  hash: sha256:a9622841fd310706f98d251a92716fd108fd981d13732a9de44d5523d5f58f16
---

# Userbots

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
  - [Telegram Apps](#telegram-apps)
- [Signing an Account In](#signing-an-account-in)
- [Looking a Username Up](#looking-a-username-up)
- [Reading Public Data](#reading-public-data)
  - [The Request List](#the-request-list)
- [Daily Limits](#daily-limits)
- [Account States](#account-states)
  - [A Lost Account](#a-lost-account)
- [Proxy Exits](#proxy-exits)
- [The Console Endpoints](#the-console-endpoints)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A userbot is a Telegram account that your project owns and a program drives. A bot of the
[Telegram](telegram.md) module cannot look up any username, and it cannot read a public chat that it
is not in. A user account can. The `userbots` module keeps a pool of such accounts: it signs them in
by phone, seals their sessions, counts their calls and gives one account to one call at a time. This
page lets the `podcasts` project read the public Telegram channel of a show. The module is
TypeScript only.

> [!WARNING]
> Each account must belong to your project. The terms of Telegram apply to each account, and Telegram
> can block an account that calls too much. The module only reads: it sends no message to people.

## Adding the Module {#adding-the-module}

```bash
lw add userbots
pnpm add @launchwrighthq/gramjs
lw db diff userbots
lw db migrate
```

`lw add` also adds the modules that `userbots` requires: `kernel`, `db`, `secrets`, `queue`, `rbac` and
`telegram`. The package `@launchwrighthq/gramjs` is the MTProto client, which only an app with user
accounts needs. The migration creates the tables `userbots_accounts`, `userbots_logins` and
`userbots_peers`.

The config of the `podcasts` project reads the Telegram apps from the env:

```ts
import { telegramApps } from '@launchwrighthq/userbots';

modules: {
  // ...
  secrets: { sealed: { key: process.env['FIELD_KEY'] } },
  userbots: { apps: telegramApps(process.env) },
},
```

A session is stored sealed only. An app with a Telegram app and no `secrets.sealed` fails the boot with
`userbots.boot.sealed`. [Secrets](../security/secrets.md#sealing-database-values) explains the key.

### Telegram Apps {#telegram-apps}

Each account signs in under a Telegram app. Register the app of your project on
<https://my.telegram.org>, then set its two env keys:

```text
TELEGRAM_APP0_ID=
TELEGRAM_APP0_HASH=
```

Set `TELEGRAM_APP1_ID` and `TELEGRAM_APP1_HASH` for a second app, and so on. A half pair stops the boot,
and the error names the missing key. With no pair, the app boots and no account can sign in.

A new account gets a random pair and keeps its name, because a session works under its own app only.
An account whose pair is gone does not connect, and its last error is `app_missing`.

## Signing an Account In {#signing-an-account-in}

`UserbotSignIn` signs an account in with three steps. Telegram sends a code to the account, and an
account with a password asks for it too:

```ts
import { USERBOT_SIGN_IN } from '@launchwrighthq/userbots';

const signIn = app.get(USERBOT_SIGN_IN);

const sent = await signIn.start({ label: 'Show reader', phone: '+447700900001' });
let step = await signIn.code(sent.loginId, code);
if (step.next === 'password') step = await signIn.password(step.loginId, password);
// step is { next: 'done', loginId, accountId }
```

The person who owns the account types the code and the password. The
[console endpoints](#the-console-endpoints) give the same steps to an operator.

- The database holds the open sign-in for 10 minutes, so each step can run on another replica.
- A wrong code or password keeps the sign-in open. An expired code ends it.
- `start({ accountId })` signs a known account in again. The account keeps its label, its limits and its
  rest, and its old session is signed out of Telegram.
- The module seals the session, the phone number and the code hash. It stores no code and no password.

A failed step throws a `UserbotsError`:

| Code | Meaning |
|---|---|
| `userbots.sign_in.code_invalid`, `userbots.sign_in.password_invalid` | Telegram does not take the text. Give it again. |
| `userbots.sign_in.code_expired`, `userbots.sign_in.expired` | Start again. |
| `userbots.sign_in.flood_wait` | Telegram asks for a wait. `seconds` holds it. |
| `userbots.sign_in.sign_up_required` | Telegram has no account for the phone number. |
| `userbots.label.taken` | Another account has the label. |

## Looking a Username Up {#looking-a-username-up}

`lookup` tells what a username is. The `podcasts` project checks the channel that a show gives:

```ts
import { USERBOTS } from '@launchwrighthq/userbots';

const userbots = app.get(USERBOTS);
const found = await userbots.lookup('daily_build_news');
// { exists: true, kind: 'channel', id: '1234567890', title: 'Daily Build News', username: 'daily_build_news' }
```

`kind` is `user`, `bot`, `group` or `channel`. A free or an invalid username gives `{ exists: false }`. A
name that an account resolved before spends a call and no lookup.

## Reading Public Data {#reading-public-data}

`run` gives your function one connected account. This code reads the newest posts of the channel:

```ts
if (found.exists) {
  const posts = await userbots.run({ kind: 'call', target: found.id }, (link) => link.history(found.id, { limit: 50 }));
}
```

`target` is the id of the peer that the function reads. The run takes an account that knows the peer. When
that account cannot take the call, another one looks the username up first. An id that no account
resolved throws `userbots.peer.unknown`.

| Member of `link` | What it does |
|---|---|
| `history(id, { limit, before })` | The newest messages of a peer, newest first. `limit` is 50 by default. |
| `invoke(method, params)` | Sends one request of the request list, such as `messages.Search`. |
| `input(id, form)` | The input object of a known peer for `params`: `'peer'` (default) or `'entity'`. |
| `account` | The `id` and the `label` of the account. |

An error of the account moves the call to another account, 3 accounts at most. So the function can run
again, and it must only read. The account rests or leaves the pool also when the function catches the
error. An error about the target, such as a private channel, goes up as
`TelegramCallError` and changes no account.

> [!NOTE]
> `run`, `lookup` and the sign-in steps take no `{ tx }`. A rollback would forget a call that Telegram
> counted, or a session that Telegram opened.

### The Request List {#the-request-list}

A request class outside the list throws `telegram.mtproto.method` before it is sent. The default list
is `READ_METHODS`: `users.GetUsers`, `users.GetFullUser`, `contacts.ResolveUsername`,
`channels.GetFullChannel`, `messages.GetHistory`, `messages.Search`, `stories.GetPeerStories` and
`upload.GetFile`. Add a class by name when your read needs it:

```ts
userbots: { apps: telegramApps(process.env), allow: ['messages.GetReplies'] },
```

## Daily Limits {#daily-limits}

Each account has a daily limit for lookups, a daily limit for other calls, and a gap between two calls.
The day is the UTC day.

| Key | Default | What it does |
|---|---|---|
| `userbots.lookupsPerDay` | `150` | Username lookups of one account per day. |
| `userbots.callsPerDay` | `400` | Other calls of one account per day. |
| `userbots.gapSeconds` | `20` | The gap between two calls. A random factor from 1 to 2 stretches it. |
| `userbots.firstDayShare` | `0.25` | The part of both limits in the first 24 hours of an account. |
| `userbots.leaseSeconds` | `600` | How long one call can hold its account after its last gap. Then it throws `userbots.lease.over`. |

`UserbotAccounts.setLimits(id, { lookupsPerDay })` gives one account its own limits, and `null` goes back
to the config. One `run` counts one call, also when its function sends several requests. The counter
rises before the connection opens, so a crash gives no free call.

A call can wait for the gap of its account, so call the pool from a job and not from a request that a
person waits for. `room()` gives the lookups and the calls that are left today.

One call holds its account under a lease in the database. Two replicas never use one account at the
same time. With no free account, the call throws `userbots.no_capacity`:

```ts
import { UserbotsError } from '@launchwrighthq/userbots';

try {
  await userbots.lookup('daily_build_news');
} catch (err) {
  if (!(err instanceof UserbotsError) || err.code !== 'userbots.no_capacity') throw err;
  await retryAt(err.readyAt); // null when no active account can connect
}
```

## Account States {#account-states}

| State | Set by | Left by |
|---|---|---|
| `active` | A sign-in, or enable | |
| `resting` | A flood wait of Telegram | The end of the wait. `userbots.restMinutes` (60) when Telegram names none. |
| `signed_out` | Telegram ended the session | A new sign-in |
| `banned` | Telegram deactivated the account | A new sign-in |
| `disabled` | An operator | Enable |

An active account can also fail to connect. It then keeps its state, costs no call and shows why in its
last error: `app_missing` (the pair of its Telegram app is gone), `no_exit` (no proxy exit) or
`session_unreadable` (another key sealed its session). The call goes to the next account.

### A Lost Account {#a-lost-account}

A move to `signed_out` or `banned` emits the event `accountLost` once. Send it to the people who own the
accounts:

```ts
import { outbox } from '@launchwrighthq/queue';
import { accountLost } from '@launchwrighthq/userbots';

outbox.on(accountLost, async (event) => {
  await alertStaff(`${event.payload.label} is ${event.payload.state}: ${event.payload.reason}`);
}, { name: 'podcasts.userbot-lost' });
```

## Proxy Exits {#proxy-exits}

By default, each account connects direct. With `userbots.proxy` on, each account keeps one exit of the
[proxy](../ai/proxies.md) task `telegram`, in the country of its phone number. The exit must be a SOCKS5
exit.

```ts
proxy: { profiles: { residential: { driver: 'iproyal' } }, tasks: { telegram: 'residential' } },
userbots: { apps: telegramApps(process.env), proxy: 'required' },
```

| Value | An account with no exit |
|---|---|
| `off` | Connects direct. The module takes no exit. |
| `optional` | Connects direct. |
| `required` | Does not connect. Its last error is `no_exit`. |

A connection with no answer of Telegram reports the exit as bad, so the next one gets another exit. The
boot fails with `userbots.boot.proxy` when the value is on and the app has no `proxy` module.

## The Console Endpoints {#the-console-endpoints}

The submodule `console` gives an operator the accounts and the sign-in. It needs the modules `console`
and `api`:

```ts
import { consoleRoutes } from '@launchwrighthq/console';
import { userbotsConsole } from '@launchwrighthq/userbots/console';

consoleRoutes(app, { extensions: [userbotsConsole] });
```

| Route | What it does |
|---|---|
| `GET /v1/console/userbots` | The accounts, the figures and the env keys that are missing. |
| `POST /v1/console/userbots/sign-in`, then `/:id/code` and `/:id/password` | The three steps. One operator starts at most 5 sign-ins in 10 minutes. |
| `PATCH /v1/console/userbots/:id` | Sets the limits of an account. |
| `POST /v1/console/userbots/:id/test` | Connects and reads the own account. It counts as one call. |
| `POST /v1/console/userbots/:id/enable`, `/disable` | Takes an account into the pool or out of it. |
| `DELETE /v1/console/userbots/:id` | Signs the account out of Telegram, then deletes the row. |

The page `/userbots` of the console shows the accounts with their figures, and its dialog runs the three
steps of a sign-in.

The list needs the permission `userbots.read`, and each other route needs `userbots.write`. The accounts
belong to the company and not to a tenant. So the permission must come from a global role or from a role
of the default tenant, and the owner of another tenant gets 403 `userbots.company`. Each write
makes an audit row. No answer holds a session or a full phone number: `phoneHint` shows a part of it.

When Telegram does not confirm the sign-out, the delete answers 502 `userbots.sign_out.unconfirmed` and
keeps the row. `?force=true` deletes the row alone, and the session stays alive in Telegram.

## Testing {#testing}

`@launchwrighthq/userbots/testing` gives `FakeUserbotTelegram`, a Telegram in memory. No test opens a
connection. Bind its `transport` before the first call, sign an account in with the code `12345`, and
set `gapSeconds: 0` so that no call waits:

```ts
import { USERBOT_SIGN_IN, USERBOTS, USERBOTS_TRANSPORT } from '@launchwrighthq/userbots';
import { FakeUserbotTelegram } from '@launchwrighthq/userbots/testing';

const telegram = new FakeUserbotTelegram(
  [{ phone: '+447700900001', id: '7000001', username: 'show_reader' }],
  [{ id: '1234567890', kind: 'channel', username: 'daily_build_news', title: 'Daily Build News', messages: ['Episode 42'] }],
);
app.instance(USERBOTS_TRANSPORT, telegram.transport);

const signIn = app.get(USERBOT_SIGN_IN);
const { loginId } = await signIn.start({ label: 'Show reader', phone: '+447700900001' });
await signIn.code(loginId, '12345');

expect(await app.get(USERBOTS).lookup('daily_build_news')).toMatchObject({ exists: true, kind: 'channel' });
```

`telegram.fail(method, name, { seconds, times })` makes the next requests fail with an error name of
Telegram, and `null` gives no answer. `telegram.calls` lists each request, and `telegram.overlaps` counts
the times that one account had two open connections.

```ts
telegram.fail('contacts.ResolveUsername', 'FLOOD_WAIT', { seconds: 900 });
await expect(app.get(USERBOTS).lookup('another_show')).rejects.toMatchObject({ code: 'userbots.no_capacity' });
```

## Reference {#reference}

- [Module userbots](../reference/modules/userbots.md): every config key, table and export.
- [Telegram](telegram.md#user-accounts): the client that this module uses, and the owner accounts of bots.
- [Proxies](../ai/proxies.md): the exits of the task `telegram`.
- [Secrets](../security/secrets.md): the sealed box that holds the sessions.
- [Events](events.md#the-event-register): the payload register of `accountLost`.
