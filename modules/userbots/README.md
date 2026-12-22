# userbots

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/userbots` keeps a pool of Telegram accounts of a company that read public data. An
operator signs an account in by phone in the console. A project then looks a username up or runs its
own read on a free account. The module counts each call, keeps a gap between two calls and gives one
account to one call at a time, on any number of servers. The module is TS only.

An account only reads: a request class outside the list is refused before it is sent. The terms of
Telegram apply to each account, and Telegram can block an account that calls too much.

## What it gives

| Import | Content |
|---|---|
| `@launchwrighthq/userbots` | `userbotsProvider`, `Userbots` (token `USERBOTS`), `UserbotAccounts` (token `USERBOT_ACCOUNTS`), `UserbotSignIn` (token `USERBOT_SIGN_IN`), the tokens `USERBOTS_TRANSPORT` and `USERBOTS_EXITS`, `UserbotsError`, `accountFault`, the event `accountLost` (`contracts/events/userbots.json`), job `userbots.sweep`, `telegramApps`, `userbotsPermissions` |
| `@launchwrighthq/userbots/schema` | `accounts`, `logins`, `peers`, `userbotsTables` |
| `@launchwrighthq/userbots/console` | `userbotsConsole`: the endpoints under `/v1/console/userbots` |
| `@launchwrighthq/userbots/testing` | `FakeUserbotTelegram`: a Telegram in memory with accounts, public peers and scripted failures |

The provider needs `db`, `secrets` with config `secrets.sealed`, `queue` and `rbac`. `proxy` is
optional. The client comes from `@launchwrighthq/telegram/mtproto`, which needs the npm package
`@launchwrighthq/gramjs`. Each account must belong to the project.

## Telegram apps

Each account signs in under a Telegram app from <https://my.telegram.org>. Set one pair or more:

```text
TELEGRAM_APP0_ID=
TELEGRAM_APP0_HASH=
```

```ts
import { telegramApps } from '@launchwrighthq/userbots';

userbots: { apps: telegramApps(process.env) },
```

A half pair stops the boot and names the missing key. A new account gets a random pair and keeps its
name, because its session works under no other app. An account whose pair is gone does not connect,
and its error is `app_missing`. With no pair, the app boots and no account can sign in.

## Read public data

```ts
const userbots = app.get(USERBOTS);

const found = await userbots.lookup('acme_news');
// { exists: true, kind: 'channel', id: '1234567890', title: 'Acme News', username: 'acme_news' }

if (found.exists) {
  const newest = await userbots.run({ kind: 'call', target: found.id }, (link) => link.history(found.id, { limit: 50 }));
}
```

- `lookup(username)` gives `{ exists: false }` for a free or an invalid username. A name that an
  account resolved before spends a call and no lookup.
- `run({ kind, target? }, fn)` gives `fn` one connected account. `target` is the id of a peer that
  `fn` reads: the run takes an account that knows it, or looks its username up first. `fn` can run
  again on another account, so it must only read.
- `link.invoke(method, params)` sends one request. `link.input(id, 'peer' | 'entity')` gives the
  input object of a known peer. `link.history(id, { limit, before })` gives its newest messages.
- `room()` gives the lookups and the calls left today.

The default request list is `READ_METHODS`. Config `userbots.allow` adds a class by name.

One `run` counts one call, also when `fn` sends several requests. A second username lookup inside
`fn` counts one lookup more and waits for the gap.

`run`, `lookup`, `test`, `remove` and the sign-in steps take no transaction of the caller. A rollback
would forget a call that Telegram counted, or a session that Telegram opened.

## Config keys

| Key | Default | Meaning |
|---|---|---|
| `apps.<name>` | `{}` | One Telegram app `app<N>`: its `apiId` and `apiHash`, from `telegramApps(process.env)`. |
| `lookupsPerDay` | `150` | Username lookups of one account per UTC day. |
| `callsPerDay` | `400` | Other calls of one account per UTC day. |
| `gapSeconds` | `20` | The gap between two calls of one account, 600 at most. A random factor from 1 to 2 stretches it. |
| `firstDayShare` | `0.25` | The part of both limits in the first 24 hours of an account. |
| `leaseSeconds` | `600` | How long one call can hold its account after its last gap. At the end, the connection closes and the call throws `userbots.lease.over`. |
| `restMinutes` | `60` | The rest after a flood error that names no wait. |
| `proxy` | `off` | `off`, `optional` or `required`. |
| `allow` | `[]` | More request classes for `run`. |

## Limits

The columns `lookups_per_day`, `calls_per_day` and `gap_seconds` of an account win over the config. The
counter rises before the connection opens, so a crash gives no free call.

A call takes an account that knows the target, then the one whose gap ends first, then the one with
the most lookups left. One conditional `UPDATE` takes its lease, and a lost race takes the next
account.

## States

| State | Set by | Left by |
|---|---|---|
| `active` | A sign-in, or enable | |
| `resting` | A flood wait. The column `rest_until` holds it. | The end of the wait |
| `signed_out` | `AUTH_KEY_UNREGISTERED`, `SESSION_REVOKED`, `AUTH_KEY_DUPLICATED` | A new sign-in |
| `banned` | `USER_DEACTIVATED`, `USER_DEACTIVATED_BAN` | A new sign-in |
| `disabled` | An operator | Enable |

A flood wait, a dead session, a ban and no answer of Telegram move the call to another account, 3
accounts at most. The account changes its state also when `fn` catches or wraps the error, and after a
flood wait or a dead session the link sends no more requests. Any other error, such as a private
channel, goes up as `TelegramCallError` and changes no state.

An account that cannot connect at all costs no call and does not count as one of the 3. Its last error
is `app_missing`, `no_exit` or `session_unreadable` (the key of `secrets.sealed` does not open it).

With no account left, the call throws `userbots.no_capacity` with `readyAt`, the time of the next
account that can take it. `readyAt` is null when no active account can connect.

A move to `signed_out` or `banned` writes the event `userbots.account_lost` once, in the transaction
of the change. Send it to the alert channel of the project:

```ts
app.get(EVENTS).on(accountLost, async ({ label, state, reason }) => alertStaff(`${label} is ${state}: ${reason}`));
```

## Sign-in

`UserbotSignIn` has three steps: `start({ label, phone })` or `start({ accountId })`, `code` and
`password`. The database holds the open sign-in for 10 minutes, so each step can run on another
server. One step at a time runs.

- A wrong code or password keeps the sign-in open. An expired code ends it.
- The same Telegram account again refreshes its row and keeps its label, its limits and its rest.
- The old session of that account is signed out of Telegram. When Telegram does not confirm it, the
  sign-in still ends well, and the log line `userbots.sign_in.not_signed_out` names the account.
- The session, the phone number and the code hash are sealed with the `SEALED_BOX` of `secrets`,
  bound to the id of the row. The code and the password are used once and stored nowhere.
- Job `userbots.sweep` removes the expired sign-ins each hour.

## Proxy

With `proxy` on, each account holds one exit of the proxy task `telegram`, in the country of its phone
number. The exit must be a SOCKS5 exit. A connection with no answer of Telegram reports the exit with
the scope `SESSION`. With `required`, an account with no exit does not connect.

```ts
proxy: { profiles: { residential: { driver: 'iproyal' } }, tasks: { telegram: 'residential' } },
userbots: { apps: telegramApps(process.env), proxy: 'required' },
```

## Console

Pass `userbotsConsole` to `consoleRoutes(app, { extensions: [userbotsConsole] })`. Each write makes an
audit row. No answer holds a session or a full phone number. The page `/userbots` of
`@launchwrighthq/console` shows the accounts and the sign-in dialog.

The accounts belong to the company and not to a tenant. So each permission must come from a global role
or from a role of the default tenant. The owner of another tenant gets 403 `userbots.company`.

| Endpoint | Route | Permission |
|---|---|---|
| `console.userbots.list` | `GET /v1/console/userbots` | `userbots.read` |
| `console.userbots.sign-in.start` | `POST /v1/console/userbots/sign-in` | `userbots.write`, 5 per 10 minutes |
| `console.userbots.sign-in.code` | `POST /v1/console/userbots/sign-in/:id/code` | `userbots.write` |
| `console.userbots.sign-in.password` | `POST /v1/console/userbots/sign-in/:id/password` | `userbots.write` |
| `console.userbots.limits` | `PATCH /v1/console/userbots/:id` | `userbots.write` |
| `console.userbots.test` | `POST /v1/console/userbots/:id/test` | `userbots.write` |
| `console.userbots.enable` | `POST /v1/console/userbots/:id/enable` | `userbots.write` |
| `console.userbots.disable` | `POST /v1/console/userbots/:id/disable` | `userbots.write` |
| `console.userbots.remove` | `DELETE /v1/console/userbots/:id` | `userbots.write` |

Test connects, reads the own account and counts as one call. Remove signs the account out of Telegram
and deletes the row. When Telegram does not confirm, it answers 502 `userbots.sign_out.unconfirmed`
and keeps the row. `?force=true` deletes the row alone, and the session stays alive in Telegram.

An error answer carries `readyAt`, `seconds` and `telegram` beside its code.

## Tests

```ts
const telegram = new FakeUserbotTelegram(
  [{ phone: '+447700900001', id: '7000001', username: 'reader' }],
  [{ id: '1234567890', kind: 'channel', username: 'acme_news', title: 'Acme News', messages: ['Hello'] }],
);
app.instance(USERBOTS_TRANSPORT, telegram.transport);
telegram.fail('contacts.ResolveUsername', 'FLOOD_WAIT', { seconds: 900 });
```

`pnpm lw-test userbots` runs the suite. `ts/tests/integration/` runs two service instances on one
Postgres: the lease, the three sign-in steps and the sweep.

## Links

- Reference: [userbots](../../docs/site/reference/modules/userbots.md).
- Guide: [Userbots](../../docs/site/digging-deeper/userbots.md).
