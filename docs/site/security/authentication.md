---
title: Authentication
sources:
  - modules/auth/README.md
  - modules/auth/env.toml
  - modules/auth/ts/src/config.mts
  - modules/auth/ts/src/routes.mts
  - modules/auth/ts/src/provider.mts
  - modules/auth/ts/src/services/auth.mts
  - modules/auth/ts/src/services/user-created-hooks.mts
  - modules/auth/ts/src/services/methods.mts
  - modules/auth/ts/src/services/second-factor.mts
  - modules/auth/ts/src/services/guard.mts
  - modules/auth/ts/src/services/rate.mts
  - modules/auth/ts/src/drivers/method/fake.mts
  - modules/auth/ts/src/drivers/second-factor/contract.mts
  - modules/auth/ts/src/drivers/second-factor/fake.mts
  - modules/auth/ts/src/testing/index.mts
  - modules/auth/ts/src/ui/services/client.mts
  - modules/auth/ts/src/ui/services/screens.mts
  - modules/auth/ts/src/http/handlers.mts
  - modules/auth/ts/src/http/handoff.mts
  - modules/auth/ts/src/http/devices.mts
  - modules/auth/ts/src/http/identities.mts
  - modules/auth/ts/src/http/security.mts
  - modules/auth/ts/src/http/accounts.mts
  - modules/auth/ts/src/services/sessions.mts
  - modules/auth/ts/src/services/audiences.mts
  - modules/auth/ts/src/services/link-tokens.mts
  - modules/auth/ts/src/services/devices.mts
  - modules/auth/ts/src/services/visitors.mts
  - modules/auth/ts/src/services/sign-up-visitor.mts
  - modules/auth/ts/src/console/index.mts
  - modules/auth/py/src/launchwright/auth/__init__.py
  - modules/auth/py/src/launchwright/auth/services/sessions.py
  - modules/auth/py/src/launchwright/auth/services/api_keys.py
  - modules/auth/ts/src/services/mail-rule.mts
  - modules/auth/ts/src/services/console-kinds.mts
  - modules/auth/ts/src/services/console-links.mts
  - modules/auth/ts/src/services/console-sessions.mts
  - modules/auth/ts/src/http/console-kinds.mts
synced:
  commit: dbca66e79
  hash: sha256:b66a205970b111315eb9d9e57c817d0d6e42e7879c135fa8e6a03e6b2c392404
---

# Authentication

- [Introduction](#introduction)
- [Configure Sign-In Methods](#configure-methods)
  - [The Secret and the Origin](#the-secret)
  - [Turning Methods On](#turning-methods-on)
  - [Method Settings](#method-settings)
  - [Adding a Method](#adding-a-method)
  - [Auth Without Mail](#auth-without-mail)
- [Sign In](#sign-in)
  - [Magic Link](#magic-link)
  - [Email Code](#email-code)
  - [Password](#password)
  - [Sign-In by User Name](#sign-in-by-user-name)
  - [Google, Apple and Telegram](#google-and-telegram)
  - [Device Guests](#device-guests)
  - [Facts of a Sign-In](#sign-in-facts)
  - [Mini App of Another Bot](#mini-app-of-another-bot)
  - [Sign-In Errors](#sign-in-errors)
- [Users and Identities](#users-and-identities)
  - [Hooks on a New User](#user-created-hooks)
- [Sessions](#sessions)
  - [Cookie and Bearer Sessions](#cookie-and-bearer-sessions)
  - [Session Lifetimes](#session-lifetimes)
  - [Session Audiences](#session-audiences)
  - [Ending Sessions](#ending-sessions)
- [Protecting Routes](#protecting-routes)
  - [Limits of an Auth Route](#route-limits)
- [Second Factor](#second-factor)
  - [Turning on TOTP](#turning-on-totp)
  - [Signing In with TOTP](#signing-in-with-totp)
  - [Step-Up for Sensitive Actions](#step-up)
  - [Requiring TOTP for a Role](#requiring-totp)
  - [Another Second Factor](#another-second-factor)
- [Passwords and Invites](#passwords-and-invites)
- [Impersonation](#impersonation)
- [Console Kinds and Console Links](#console-kinds)
  - [Registering a Console Kind](#registering-a-console-kind)
  - [Minting and Spending a Link](#console-links)
  - [Log In As](#log-in-as)
  - [Ending Access](#ending-access)
- [Devices, Visitors and Linked Accounts](#devices-visitors-linked-accounts)
- [Handing Off to Another Device](#handoff)
  - [Link Tokens](#link-tokens)
  - [Handoff Targets](#handoff-targets)
  - [Continuation](#handoff-continuation)
  - [Audience of a Handoff](#handoff-audience)
- [The UI Screens](#the-ui-screens)
  - [Using a Screen](#using-a-screen)
  - [Screen List](#screen-list)
- [Console Pages](#console-pages)
- [Python Access](#python-access)
  - [Changing Users from Python](#python-writer)
- [Testing with the Fake Method](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `auth` module signs people in and keeps their sessions. A sign-in method checks one kind of
proof, such as a link from an email, and gives an identity. The auth service finds or creates the
user of that identity. When the user has a second factor on, it asks for it. Then it opens a
session. The module has the role `ts`: the TypeScript package `@launchwrighthq/auth` holds every
feature. The Python package `launchwright-auth` is a verify surface. It checks a session token and
an API key over the same tables, and writes nothing.

This page follows the `podcasts` project from [Installation](../getting-started/installation.md).
Its listeners sign in with a magic link or with Google. Its editors must also use an
authenticator app. `lw add auth` adds the module, the modules that it needs (`db`, `http`, `rbac`,
`audit`, `secrets` and `cache`) and the sign-in pages. The magic link needs `mail` too, so the
project also runs `lw add mail` (see [Auth Without Mail](#auth-without-mail)). In a project that
lists no `mail`, `lw add auth` prints `auth: the mail features need lw add mail`.

```bash
lw add auth
lw add mail
```

## Configure Sign-In Methods {#configure-methods}

The config section is `auth`. A missing or bad key stops `app.boot()` with a `BootError` that names
the key, such as `auth.secret`.

### The Secret and the Origin {#the-secret}

`auth.secret` is required and has 32 characters or more. It signs the trusted-browser cookie, the
second-factor cookie and the OIDC cookie. It also keys the HMAC of email codes. Read it from the
env key `AUTH_SECRET`. `auth.baseUrl` is the origin of the links in emails and of the OIDC
`redirect_uri`. Without it, the module uses the origin of the request.

| Env key | Used by | Secret |
|---|---|---|
| `AUTH_SECRET` | `auth.secret` | yes |
| `GOOGLE_CLIENT_ID` | `auth.methods.drivers.google.clientId` | no |
| `GOOGLE_CLIENT_SECRET` | `auth.methods.drivers.google.clientSecret` | yes |
| `TELEGRAM_BOT_TOKEN` | `auth.methods.drivers.telegram-initdata.botToken` | yes |

### Turning Methods On {#turning-methods-on}

A method is on when it is `methods.default` or has an entry in `methods.drivers`. A request for a
method that is off gets 404 `auth.method.off`. The `podcasts` project turns on the magic link and
Google, and requires TOTP for the `editor` role:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    auth: {
      secret: process.env['AUTH_SECRET'],
      baseUrl: 'https://podcasts.example.com',
      methods: {
        default: 'magic-link',
        drivers: {
          'magic-link': {},
          google: {
            clientId: process.env['GOOGLE_CLIENT_ID'],
            clientSecret: process.env['GOOGLE_CLIENT_SECRET'],
          },
        },
      },
      totp: { requiredFor: ['editor'] },
    },
  },
});
```

The other methods are `email-otp`, `password`, `telegram-initdata`, `telegram-oidc`, `apple`
and `device`.
The `fake` method is for tests.

### Method Settings {#method-settings}

Each entry in `methods.drivers` holds the settings of its method. Every key has a default except
the ones marked required.

| Method | Settings |
|---|---|
| `magic-link` | `ttlMs` (15 minutes), `perEmail` (`5/15m`), `perIp` (`20/15m`) |
| `email-otp` | `ttlMs` (10 minutes), `attempts` (5), `perEmail`, `perIp`, `link` (`false`) |
| `password` | `N` (16384), `r` (8), `p` (1), `keyLength` (64), `minLength` (10), `perEmail`, `perIp`, `nameDomain` (none) |
| `telegram-initdata` | `botToken` or `bot` (one is required), `maxAgeSeconds` (86400), `futureSkewSeconds` (60), `perIp`, `signatureKey` (`production`) |
| `telegram-oidc` | `clientId` (required), `clientSecret` for the code flow, `tokenAuth` (`basic`, or `post`). `authorizeUrl`, `tokenUrl`, `jwksUrl` and `issuers` default to Telegram's values. `audiences` and `redirect` as for `google`. |
| `google` | `clientId` (required), `clientSecret` (required unless `redirect` is `false`), `audiences` (none), `redirect` (`true`). The Google URLs have defaults. |
| `apple` | `clientId` (required), `audiences` (none). The issuer and the key URL of Apple have defaults. |
| `device` | `newPerIp` (`20/1h`) |
| `fake` | `provider` |

The `perEmail` rate counts an email once per tenant, so attempts on the site of one tenant do not
block the same person in another one. The `perIp` rate counts an address over all tenants.

Without the `ratelimit` module, a rate such as `5/15m` counts in the `cache` module. A cache outage
lets the attempt pass and logs a warning. With the `ratelimit` module, a named policy replaces the
rate of a bucket. The policy name is `auth.<method>.<dimension>` or `auth.sign-in.<dimension>`, for
example `auth.password.email`. A bucket without a named policy counts in the default store of
`ratelimit`, as the built-in policy `auth:<bucket>:<rate>`. Over the limit, the answer is 429
`auth.rate.limited` with `Retry-After`.

`auth.limits.failClosed` (default `false`) sets what a store outage does. With `true`, a sign-in
attempt gets 503 `auth.rate.unavailable` while the rate store (the `ratelimit` store, else the
cache) is down. A named policy of `auth` denies on an outage unless it sets `onStoreError`.

The `telegram-initdata` entry can name a bot of config `telegram.bots` instead of a token. The
method manager then reads the token of that bot, so the token stays in one place:

```ts
auth: { methods: { drivers: { 'telegram-initdata': { bot: 'brand' } } } },
```

An entry with both `bot` and `botToken`, or a `bot` that `telegram.bots` does not hold, fails with
`auth.telegram.bot`.

### Adding a Method {#adding-a-method}

A project adds a method in a provider. It implements `AuthMethod`, registers a factory on
`AUTH_METHODS`, and lists the name in `methods.drivers`:

```ts
app.get(AUTH_METHODS).extend('passkey', (cfg) => new PasskeyMethod(cfg));
```

The driver contract and the capabilities are on the
[method driver page](../reference/drivers/auth-method.md).

### Auth Without Mail {#auth-without-mail}

Auth needs the `mail` module only for its mail features. An app with password sign-in and no mail
feature starts without `mail`:

```ts
auth: {
  secret: process.env['AUTH_SECRET'],
  methods: { default: 'password', drivers: { password: {} } },
  passwordReset: false,
  invites: false,
},
```

In a project without `mail`, `lw new` and `lw add auth` write the first auth options with every
mail feature off: `{ methods: { default: 'password' }, passwordReset: false, invites: false }`.
`mail` is an optional peer of `@launchwrighthq/auth`, so a project without it installs and
type-checks the auth package.

With `mail`, boot adds the auth mail templates to `MAIL`. Without it, boot fails with
`auth.mail.missing` and names the first mail feature that is on:

| Mail feature | Key in the error |
|---|---|
| `magic-link` or `email-otp` as `methods.default` | `auth.methods.default` |
| `magic-link` or `email-otp` in `methods.drivers` | `auth.methods.drivers.<name>` |
| `passwordReset` not `false` while the `password` method is on | `auth.passwordReset` |
| `invites` not `false` | `auth.invites` |

`passwordReset: false` makes both reset routes answer 404 `auth.password-reset.off`.
`invites: false` makes the invite call and the console invite answer 404 `auth.invite.off`.
`cache` stays required: the sign-in rate limit and the once keys need a store that every replica
shares.

## Sign In {#sign-in}

`authRoutes(app)` gives the route table with the prefix `/auth`. Mount it next to the project
routes:

```ts
import { authRoutes } from '@launchwrighthq/auth';
import { buildHonoApp, entries } from '@launchwrighthq/http';

entries.node(buildHonoApp(app, [projectRoutes, authRoutes(app)]), 3000);
```

The screens of [The UI Screens](#the-ui-screens) call these routes. A client can call them
through `createAuthClient`.

### Magic Link {#magic-link}

`POST /auth/magic-link` with `{ email }` always answers 202, so the answer never tells whether
the account exists. The email holds a link to `GET /auth/magic-link/:token`.

A mail scanner opens every link in a message, so a GET never spends a link. The GET answers a
small page with one form, and the page is the same for a valid and an invalid token. The form
sends `POST /auth/magic-link/:token` with `token` and `csrf`. The POST spends the link, sets the
session cookie and answers 303 to `redirects.afterSignIn`. A client page can replace the confirm
page: `GET /auth/link-csrf` gives `{ csrf }`, and a POST with `Accept: application/json` answers
with the outcome and `next` instead of the 303.

A link works once and lives 15 minutes. A used link gives 410 `auth.link.used`. A late one gives
410 `auth.link.expired`. A wrong `csrf` value gives 403 `auth.csrf.invalid` and leaves the link
unused.

### Email Code {#email-code}

`POST /auth/otp` with `{ email }` mails a 6-digit code. `POST /auth/otp/verify` with
`{ email, code }` signs in. The fifth wrong code closes the code with 429 `auth.code.locked`.
A new code closes the old one. Set `methods.default` to `email-otp` to make it the default.

With `link: true` on the method, the email holds the code and a sign-in link:

```ts
auth: {
  methods: { default: 'email-otp', drivers: { 'email-otp': { link: true } } },
  mail: { emailCodeLinkTemplate: 'auth.email-code-link' },
},
```

This option needs `auth.baseUrl`, and boot fails without it. `magic-link` without `auth.baseUrl` takes
the origin of the request, so set it when your edge passes any `Host` header.

The person uses one of them, and the other then stops. Two requests at once sign in once. The link
opens the confirm page of [Magic Link](#magic-link). Five wrong codes close the code and leave the
link valid. The template gets `code`, `url` and `minutes`. Linking an email to a signed-in user mails
a code only.

### Password {#password}

`POST /auth/password` with `{ email, password }` signs in. The method hashes with scrypt and
compares in constant time. An unknown email costs the same time as a known one. The module also
reads the old layout `scrypt$<hex salt>$<hex hash>` and stores a new hash after a good sign-in.
A seed sets the first password as the system actor:

```ts
await app.get(AUTH).setPassword({ userId: 'seed', tenantId, via: 'system' }, userId, 'a long password');
```

### Sign-In by User Name {#sign-in-by-user-name}

Operators often sign in with a name such as `admin`. Set `nameDomain` on the password method, and
give each operator the address `<name>@<nameDomain>`:

```ts
methods: { default: 'password', drivers: { password: { nameDomain: 'operators.invalid' } } },
```

| Value of `email` | Address that the method checks |
|---|---|
| A value with `@` | The value, as without `nameDomain`. |
| A value without `@` that matches `^[a-z0-9][a-z0-9._-]{0,63}$` after trim and lower case | `<value>@<nameDomain>` |
| Any other value | 400 `auth.input.invalid` |

The rate key, the identity subject, the `sign-in.failed` event and the password reset use the full
address. `GET /auth/options` adds `password: { names: true }`, and the console sign-in field then
takes text. Without `nameDomain` nothing changes.

### Google, Apple and Telegram {#google-and-telegram}

The OIDC methods use `GET /auth/oidc/:method/start`, which redirects to the provider, and
`GET /auth/oidc/:method/callback`, which opens the session and redirects with 303. The `google`
method uses the code flow with PKCE, a state value and a nonce. A popup flow posts the token to
`POST /auth/oidc/:method/id-token` with `{ idToken }`. The signed state cookie lives
`auth.oidcCookieSeconds` (600). The CSRF cookie of the magic-link confirm page lives
`auth.linkCsrfSeconds` (3600).

A native app posts its ID token to the same route. Its token names the client id of the app, so list
that id in `audiences`. The redirect flow takes `clientId` only. An app with no web sign-in sets
`redirect: false`, and `google` then needs no `clientSecret`:

```ts
auth: {
  methods: {
    drivers: {
      google: { clientId: 'web-client-id', audiences: ['ios-client-id'], redirect: false },
      apple: { clientId: 'com.example.podcasts', audiences: ['com.example.podcasts.web'] },
    },
  },
},
```

A posted token passes once. When the client also posts `nonce`, it must equal the `nonce` claim of the
token, else the answer is 401 `auth.credentials.invalid`.

The `apple` method takes a posted token only. The app makes a raw nonce, gives Apple the SHA-256 of
it in hex, and posts `{ idToken, nonce }` with the raw nonce. A token that holds a nonce fails
without the matching raw nonce. The email can be a relay address of Apple, and the token holds no
name. `GET /auth/options` lists such a method in `idTokenOnly`, and the sign-in screens show no
button for it. Call `signInWithIdToken('apple', idToken, nonce)` of the client.

The `telegram-oidc` method sends `clientSecret` with HTTP Basic auth by default, as the token endpoint
of Telegram requires. A bad credential always gives one 401. The reason goes to the log as a warning
`auth.oidc.credentials_denied` when the method has a logger, and never to the caller.

A Telegram Mini App posts `{ initData }` to `POST /auth/telegram/initdata`. The method checks the
HMAC-SHA256 signature of the data with the bot token. A native app or a Mini App sends
`x-lw-transport: bearer`. [Cookie and Bearer Sessions](#cookie-and-bearer-sessions) explain the
answer.

### Device Guests {#device-guests}

The `device` method gives a native app an account before the person signs up. The app makes 32 random
bytes once, writes them as base64url, and keeps them in the key store of the system. It posts
`{ secret }` to `POST /auth/device` with `x-lw-transport: bearer`. The first post makes a guest, and a
later one signs in the same user.

```ts
auth: {
  methods: { default: 'magic-link', drivers: { device: { newPerIp: '20/1h' } } },
  identities: { many: ['device'] },
},
```

The database holds only the SHA-256 of the secret. `newPerIp` limits new guests per client address,
and an IPv6 address counts by its /64. A known install does not count.

`identities.many` lets one person hold several installs. Without it, a merge of two users that each
hold a `device` identity is refused.

After a merge, each install signs in to the kept account. "Forget device" and a sign-out end sessions
and keep the identity. For a lost phone, unlink `device`. The user's own unlink removes every install,
and an operator removes one identity in the console.

### Facts of a Sign-In {#sign-in-facts}

A method can learn more than the identity. The sign-in answers it as `facts`, and no table stores it.
`telegram-initdata` gives `botId` and `isPremium`, and `startParam` and `username` when the launch has
them. `apple` gives `isPrivateEmail` and `realUserStatus` when the token has them.

The JSON answers of a sign-in hold `facts`, also after a second factor. After a redirect sign-in,
`GET /auth/session` answers them for 5 minutes, for the session that they came with. A method of a
project returns `facts` from `verify`: flat strings, numbers and booleans, at most 2048 bytes as JSON.
The person who signs in can read them, so put no secret there.

### Mini App of Another Bot {#mini-app-of-another-bot}

A Mini App can open from a bot other than the brand bot, such as a leased bot of `telegram`. That
bot signs `initData` with a token that the app does not hold. The app then posts
`{ initData, bot }` with the id of that bot, which the launch address carries as `?bot=<id>`.

| `bot` | Check |
|---|---|
| Absent, or the id of the brand bot | HMAC-SHA256 under `botToken`, as above. |
| Another bot that a resolver of `INIT_DATA_BOTS` allows for the tenant | Telegram's Ed25519 `signature` field over `<bot id>:WebAppData`, a line feed and the sorted fields without `hash` and `signature`, with the key of `signatureKey`. |
| Another bot that no resolver allows | 401 `auth.credentials.invalid`. |

`signatureKey` is `production` (default), `test` for the test environment of Telegram, or a key as
64 hex digits. `auth_date` has the same window in both forms, and both find one user. With
`telegram.managed.enabled`, auth registers the resolver `telegram.managed` at boot: the bot of an
active lease of the tenant. A project adds its own resolver:

```ts
app.get(INIT_DATA_BOTS).register({ name: 'kiosk', allows: async (_tenantId, botId) => botId === 7_770_001 });
```

A resolver reads shared state on each call, so every replica gives the same answer. In a test,
`initDataKeyPair()` and `signInitDataForBot()` of `@launchwrighthq/auth/testing` sign a launch.

### Sign-In Errors {#sign-in-errors}

A refusal is an `HttpError` with an `auth.*` code. A wrong credential always gives 401
`auth.credentials.invalid`. The reason goes only into the error cause, so a client learns nothing
about the account.

| Status and code | Meaning |
|---|---|
| 401 `auth.credentials.invalid` | A wrong or unknown credential. |
| 404 `auth.method.off` | The method is not on. |
| 403 `auth.signup.closed` | `auth.signUp` is `false` and the person has no account. |
| 409 `auth.email.taken` | `auth.mergeVerifiedEmail` is `false` and a user has the email. |
| 429 `auth.rate.limited` | Over a rate. `Retry-After` gives the seconds. |

## Users and Identities {#users-and-identities}

An identity is a provider and a subject, such as `google` and the Google `sub`. A user holds one
or more identities. At each sign-in, `resolve` of `UserRepository` runs these steps:

1. The identity row exists: its user signs in.
2. The email is verified, `auth.mergeVerifiedEmail` is on, and a user has that email: that user
   gets the new identity. This is the account merge.
3. Otherwise a new user.

Only a verified email goes into the user row. Emails are stored in lower case and are unique per
tenant. A user with the status `blocked` cannot sign in. By default a user holds one identity of
each provider (`auth.identities.onePerProvider`). A second one gives 409 `auth.identity.provider`.
`auth.identities.many` lists the providers of which a user may hold several, such as `device`.
An identity never moves from one user to another: `link` of an identity that another user holds gives
409 `auth.identity.taken`. After a merge, the user that stays holds the password identity of the
other one. A new user with that address cannot reset a password: the confirm route gives the same 409
and keeps the link, until an operator unlinks `password` from the user that holds it. When two first sign-ins of one identity run at once, both get the same user.
`POST /auth/identities/:provider/unlink` never removes the last identity (409
`auth.identity.last`).

`lw auth user export|erase|restore <user id>` exports or erases the data of one user across every
module, and the status of an erased user is `erased`. See
[Soft Delete and Erasure](../database/soft-delete-erasure.md#erasing-a-user).

### Hooks on a New User {#user-created-hooks}

A module that must write a fact of a new user in the same transaction as the user row registers a
hook on `USER_CREATED_HOOKS`. A sign-in that creates a user runs each hook, lower `order` first.
The hook gets `tx`, the tenant, the user id, the visitor of the sign-up, the provider of the first
identity and the place. A failed hook rolls the new user back.

A sign-up can end in another browser than it started in. An email code, a magic link and "Continue in
Telegram" keep the visitor that asked for them. The visitor of the sign-up is the first one with a
referral, in this order: the Telegram handoff, the browser that signs up, the browser that asked. The
[Referrals](../payments-growth/referrals.md) module writes its claim this way:

```ts
import { USER_CREATED_HOOKS } from '@launchwrighthq/auth';

app.get(USER_CREATED_HOOKS).register({
  module: 'podcasts',
  order: 50,
  created: async (ctx) => {
    await ctx.tx.insert(welcomeCredits).values({ tenantId: ctx.tenantId, userId: ctx.userId, credits: 10 });
  },
});
```

Register the hook in `boot()`. A second hook of one module throws `auth.user_created.duplicate`.

## Sessions {#sessions}

### Cookie and Bearer Sessions {#cookie-and-bearer-sessions}

The cookie is `__Host-lw_session`: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/` and no
`Domain`. The token is 32 random bytes in base64url. The table holds only its SHA-256.

A native app or a Mini App sends `x-lw-transport: bearer` at sign-in. The answer then holds
`sessionToken` and sets no cookie. The client sends `Authorization: Session <token>`. A bearer
session never counts from the cookie, and a cookie session never counts from the header. A malformed
`Session` token gives no session, also when the request has a live cookie. A header of another scheme,
such as `Bearer`, leaves the cookie session as it is. The actor of a session holds the `surface` of its
sign-in, such as `miniapp` or `ios`.

### Session Lifetimes {#session-lifetimes}

| Key | Default | Meaning |
|---|---|---|
| `sessions.idleMs` | 7 days | A session ends when it is not used for this long. |
| `sessions.absoluteMs` | 30 days | A session ends this long after sign-in. |
| `sessions.shortMs` | 24 hours | The absolute life of a session made with `x-lw-remember: 0`. |
| `sessions.touchMs` | 60 seconds | `last_seen_at` changes at most once per this time. |
| `sessions.cookie` | `__Host-lw_session` | The cookie name. |

The request that moves `last_seen_at` of a user to a new UTC day emits the event
`auth.user_active`, once per user and day. A conditional update decides it, so one replica emits
it. An impersonated request emits nothing. The `audience` module counts active days from it.

Each session stores the place of the sign-in. The place holds the address, a device label such as
`Chrome on macOS`, the user agent, and the country, city, region, time zone and Tor flag. The edge values come from the
headers that `auth.edge` names, and they count only when the request came through an address of
`http.trustedProxies`.

### Session Audiences {#session-audiences}

One app can hold two kinds of session, each with its own cookie and lifetimes. The `podcasts`
listeners keep the default session, and the editors get a short one:

```ts
auth: {
  sessions: {
    idleMs: 7 * 86_400_000,
    audiences: {
      editor: { cookie: '__Host-lw_editor', idleMs: 900_000, absoluteMs: 28_800_000, totpRequired: true },
    },
  },
}
```

The top-level keys of `sessions` are the audience `default`. An audience needs `cookie`. Its
`idleMs`, `absoluteMs`, `touchMs` and `shortMs` take the top-level value when you leave them out,
and `totpRequired` is `false`. A name is lower-case letters, digits and `-`. Boot fails with
`auth.config` for an audience named `default` and for two audiences with one cookie name.

A route group picks its audience with the `sessionAudience` middleware. A group without it uses
`default`. The sign-in routes take the audience from `authRoutes`, so mount the table one time
for each audience, each with its own prefix:

```ts
import { authRoutes, sessionAudience } from '@launchwrighthq/auth';
import { buildHonoApp, routes } from '@launchwrighthq/http';

const studio = routes((r) =>
  r.group({ prefix: '/studio', auth: 'session', middleware: [sessionAudience('editor')] }, (g) => {
    g.get('/drafts', ({ ctx }) => ({ editor: ctx.actor?.userId }));
  }),
);

buildHonoApp(app, [projectRoutes, studio, authRoutes(app), authRoutes(app, { audience: 'editor', prefix: '/studio/auth' })]);
```

An audience name that the config does not hold throws `auth.audience.unknown` when the routes
are built. These rules apply:

- A group reads only the cookie of its audience, and accepts only a session row of that
  audience. A session of another audience answers 401, and so does its bearer token.
- A sign-in through `/studio/auth` opens a session of the audience `editor`. The magic link and
  the OIDC callback use that prefix.
- A session ends at the idle and the absolute lifetime of its own audience.
- `POST /studio/auth/sign-out` ends the `editor` session and clears its cookie. The session and
  the cookie of the audience `default` stay.
- A user can hold one session of each audience in one browser. A new sign-in on a device ends
  only the old session of the same audience as `replaced`.
- With several accounts in one browser, each audience keeps its own accounts cookie:
  `__Host-lw_accounts_<audience>`.

The migration adds column `audience` to `auth_sessions` with the default `default`. It rewrites
no row, so each open session stays live in the audience `default`. Run `lw db diff` and
`lw db migrate` after the upgrade.

### Ending Sessions {#ending-sessions}

`SessionService` has `end` for one session and `endAll` for every session of a user. Each call
writes `revoked_at`, an `auth_events` row, the event `auth.session_ended` and an audit row in one
transaction. A user ends their own sessions. An actor with the leaf `auth.revoke` ends any
session. Any other attempt gets 404, so session ids do not leak.

```ts
import { SESSIONS } from '@launchwrighthq/auth';

await app.get(SESSIONS).endAll(tenantId, userId, 'ended-all', actor);
```

The reasons are `signed-out`, `revoked`, `signed-out-elsewhere`, `ended-all`, `replaced`,
`password-changed`, `password-reset`, `operator`, `device-forgotten` and
`impersonation-stopped`. A new sign-in on the same device ends the old session of that user as
`replaced`. The routes `POST /auth/sign-out`, `POST /auth/sessions/:id/revoke`,
`POST /auth/sessions/revoke-others` and `POST /auth/sessions/end-all` call these methods.

When `accounts.header` picks the acting account, sign-out, revoke of the own session, forget of the
own device and end-all end the sessions of that account and leave the session cookie alone.

## Protecting Routes {#protecting-routes}

`authProvider` adds two guards to `HTTP_GUARDS`: `sessionGuard` and `permissionGuard`. A route or a
route group with `auth: 'session'` needs a live session. Without one, the answer is 401
`auth.unauthenticated`. The guard sets `ctx.actor` to `{ id, userId, tenantId, via: 'session',
impersonatorId?, sessionId, kind, banner }`. A session of another tenant than the request scope
does not count.

```ts
import { routes } from '@launchwrighthq/http';

export const table = routes((r) =>
  r.group({ prefix: '/library', auth: 'session' }, (g) => {
    g.get('/', ({ ctx }) => ({ listener: ctx.actor?.userId }));
  }),
);
```

For a list such as `['session', 'api-key']`, the session guard only sets the actor. The guard of
the other method must refuse a request without an actor. A `permission` on a route runs
`requirePermission` of `rbac`. [Authorization](authorization.md) explains it.

### Limits of an Auth Route {#route-limits}

`auth.routes.options` sets the limits of one route of the module by its id:

```ts
auth: {
  routes: {
    options: {
      'session.current': { admission: 'critical' },
      'otp.request': { rateLimit: '30/min', bodyLimit: '4kb' },
    },
  },
},
```

| Key | Meaning |
|---|---|
| `admission` | The admission class, such as `critical` or `bulk`. |
| `rateLimit` | A rate such as `30/min`, or the name of a `ratelimit` policy. |
| `bodyLimit` | The largest request body, in bytes or as `4kb`. |
| `timeout` | The longest time for a response, in milliseconds. |

No other key passes boot, so an option never changes the auth, the permission or the CSRF check of a
route. An unknown id throws `http.route.unknown` when the app builds its routes. The options hold for
each mount of `authRoutes`. The `perEmail` and `perIp` rates of the methods count beside the rate of
the route.

The class `critical` has no cap, and admission runs before the session check. Give a public route in
that class a `rateLimit`.

## Second Factor {#second-factor}

### Turning on TOTP {#turning-on-totp}

`POST /auth/totp/enroll` gives a base32 secret and an `otpauth://` URI. The module seals the secret
with the sealed box of the `secrets` module. A process with auth and no sealing key boots, and its
first TOTP call throws `secrets.sealed.key`, as
[A Process Without a Sealing Key](secrets.md#process-without-a-sealing-key) shows. The first good code at `POST /auth/totp/verify` turns
TOTP on and gives 10 recovery codes once. The table keeps the SHA-256 of each recovery code.
`POST /auth/totp/recovery-codes` with `{ code }` makes 10 new codes. TOTP is RFC 6238: SHA-1, 6
digits, 30 seconds and one step of drift each way. A code never works twice.

### Signing In with TOTP {#signing-in-with-totp}

With the second factor on, a sign-in sets the signed cookie `__Host-lw_2fa` (5 minutes) and no
session. The client then posts `code` or `recoveryCode` to `POST /auth/totp/verify`. A user gets
5 attempts in 5 minutes. With `trust: true`, the answer sets `__Host-lw_trusted` (30 days, bound
to the device), and that browser skips the code for that user.

| Key | Default | Meaning |
|---|---|---|
| `totp.issuer` | `Launchwright` | The name that the authenticator app shows. |
| `totp.trustMs` | 30 days | The life of a trusted browser. |
| `totp.challengeMs` | 5 minutes | How long the second-factor step stays open. |

### Step-Up for Sensitive Actions {#step-up}

`password.change`, `totp.disable` and `identities.unlink` call `requireStepUp`. A user with the
factor on sends the code in the header `x-second-factor`. Without it, the answer is 403
`auth.step-up.required` with the header `x-lw-step-up` that names the driver. A client shows a
dialog for it. A wrong code gives 403 `auth.step-up.invalid`. A passed step-up holds for
`secondFactor.stepUpMs` (5 minutes). The value `0` asks each time.

A project route calls `requireStepUp` itself, and three more options are off by default:

| Option | Effect |
|---|---|
| `proof(ctx)` | Reads more of the proof from the request, such as `{ password }` from another header. The driver gets it with the code. Null answers `auth.step-up.required`. |
| `fields` | More fields of the `auth.step-up.required` body, such as `{ password: true }`. |
| `limit` | A rate such as `5/1h` of the step-up attempts per user that carry a code. Past it, the answer is 429 `auth.rate.limited` with `Retry-After`, and the event `locked` is written. The bucket is `step-up.user`. |

```ts
await requireStepUp(ctx, actor, { factors: auth.factors, cache: () => ctx.get(CACHE) }, {
  holdMs: 0,
  proof: (c) => {
    const password = c.req.headers.get('x-second-factor-password');
    return password === null ? null : { password };
  },
  fields: { password: true },
  limit: '5/1h',
});
```

### Requiring TOTP for a Role {#requiring-totp}

`totp.requiredFor` lists role slugs. A holder of such a role who has no second factor can sign in.
Then every route but `totp.enroll`, `totp.verify`, `session.current` and `sign-out` answers 403
`auth.totp.required`. The `podcasts` editors enroll first and then work.

An audience with `totpRequired: true` applies the same rule to every session of that audience,
with no role list. `totp.requiredFor` still applies in every audience. See
[Session Audiences](#session-audiences).

### Another Second Factor {#another-second-factor}

The check goes through the `SecondFactorDriver` of `secondFactor.default`. The built-in `totp`
driver reads the module tables. A project that keeps the factor in its own store adds a driver
and runs `secondFactorContract` on it:

```ts
import { AUTH_SECOND_FACTORS } from '@launchwrighthq/auth';

app.get(AUTH_SECOND_FACTORS).extend('directory', (cfg) => new DirectoryFactor(cfg));
```

A driver has `enabled(userId)` and `verify(userId, { code } | { recoveryCode })`. `verify` uses the
proof up. Then set `secondFactor.default` to `directory`. See the
[second-factor driver page](../reference/drivers/auth-second-factor.md).

Some stores check the code only together with the password, in one call. Then the sign-in method
checks both and gives `secondFactor: 'checked'` in its identity, so the sign-in opens no
challenge. A step-up reads the password with the `proof` option, and the driver gets it as
`password`.

## Passwords and Invites {#passwords-and-invites}

`POST /auth/password/reset` with `{ email }` always answers 202. For an active account it mints a
`password-reset` token (1 hour) and mails the link. `POST /auth/password/reset/confirm` with
`{ token, password }` sets the password and ends every session as `password-reset`. A spent or
unknown token gives 410 `auth.reset.invalid`. `passwordReset.perEmail` limits requests per address
(`3/15m`). `POST /auth/password/change` asks for the step-up, sets the password and ends the other
sessions as `password-changed`.

An invite is a link token with an email and an optional role. An operator with the leaf
`auth.invite` makes it in the console. The mail carries the link. `POST /auth/invites/accept` with
`{ token }` needs a session of the invited email (else 409 `auth.invite.email`) and assigns the
role. The inviter must hold every leaf of the role, at the invite and at the accept (403
`auth.invite.not-held`). So an invite never grants more than the inviter holds. Set the pages of
the two links with `invites.url` and `passwordReset.url`, each with `{token}`. Set
`passwordReset: false` or `invites: false` to turn a feature off (see
[Auth Without Mail](#auth-without-mail)).

## Impersonation {#impersonation}

An operator with the leaf `auth.impersonate` acts as another user through
`POST /auth/impersonate` with `{ userId }`. The service refuses these cases:

- An actor that is already in an impersonation: 403 `auth.impersonate.nested`.
- A target who holds a leaf that the actor does not hold: 403 `auth.impersonate.escalation`. The
  check runs per scope: global, the tenant of the actor, and each tenant where the target has a role.

The session has the kind `impersonation`, the real user in `impersonator_id` and `banner: true`.
It ends after 30 minutes idle or 8 hours (`impersonation.idleMs`, `impersonation.absoluteMs`).
During it, `ctx.actor.impersonatorId` is the real user, so every [audit row](audit-log.md) stores
both users. The service writes `auth.impersonate.start` and `auth.impersonate.stop`. The route
keeps the real session token in `__Host-lw_origin`. `POST /auth/impersonate/stop` ends the
impersonation and puts the real session back. Show the `ImpersonationBanner` screen in the layout.
An impersonation stays in the [audience](#session-audiences) of the session that starts it. In
another audience than `default`, the origin cookie is `__Host-lw_origin_<audience>`.

An impersonation swaps the session cookie. A request that `accounts.header` pinned to another account
gets 409 `auth.account.pinned`.

## Console Kinds and Console Links {#console-kinds}

A console kind is a second door of the app, such as a console for the hosts of the `podcasts`
project. It names a session audience with its cookie, a host, the link kinds that its enter route
spends, a principal resolver and its rate buckets. People of a console kind sign in only through a
one-time console link. `authProvider` registers the kind `operator` on the audience `default`, so the
operator console works as before. The [partners](../payments-growth/partners.md) module registers
the kind `partner` this way.

### Registering a Console Kind {#registering-a-console-kind}

Register the kind in the `register()` of a provider:

```ts
import { CONSOLE_KINDS } from '@launchwrighthq/auth';

app.get(CONSOLE_KINDS).register({
  name: 'host',
  session: { cookie: '__Host-lw_host', idleMs: 7 * 86_400_000 },
  host: 'hosts.podcasts.example',
  links: {
    host_login: { lifeMs: 300_000 },
    host_login_as: { lifeMs: 60_000, loginAs: { idleMs: 3_600_000 } },
  },
  resolve: async ({ userId, principalId }) => ((await showOf(userId, principalId)) ? { id: principalId } : null),
  rates: { enter: '20/15m', mint: '5/15m' },
});
```

- The audience defaults to the name. Config `auth.sessions.audiences.<audience>` wins over
  `session`. A second kind of one name or one audience throws `auth.console.kind`.
- The enter route refuses another host. A host without a port matches every port.
- `resolve` runs at the enter step and on each request of a session of the audience. Null refuses:
  the enter answers 410 `auth.link.expired`, and a request answers 401 `auth.unauthenticated`. The
  principal goes into `ctx.actor.principal`.

Mount the routes of the kind with `consoleKindRoutes(app, 'host')`. The prefix is
`/auth/console/<kind>`: `POST /enter` with `{ token }`, `GET /session` and `POST /sign-out`.

### Minting and Spending a Link {#console-links}

`CONSOLE_LINKS` mints a link in the transaction of the caller:

```ts
const { url } = await app.get(CONSOLE_LINKS).mint({ tenantId, kind: 'host_login', userId, principalId: show.id }, { tx });
// url: https://hosts.podcasts.example/enter#t=<token>
```

- A token is 16 random bytes in base64url. The table `auth_console_links` holds its SHA-256, the
  link kind, the console kind, the user, the principal, the intent, `expires_at` and `spent_at`.
- The token is in the URL fragment, so it never reaches a server log.
- `spend` is one `UPDATE` on the hash, the console kind, unspent and unexpired. Two parallel
  spends never both win.
- Every refused enter answers 410 `auth.link.expired` with no detail. The enter spends the link
  before the resolver runs, so a refused link stays spent.

### Log In As {#log-in-as}

An operator mints a link kind with `loginAs` and names itself in `mintedBy`. The enter opens a
`login-as` session of the owner with the operator in `impersonator_id` and `banner: true`. The
session ends after the `idleMs` of the link kind. The enter writes `auth.login-as.start` as the
operator. The resolver gets `actorId` and `loginAs: true` on each request, so it can check that the
operator still holds the leaf. The session lists of the owner leave a `login-as` session out.

### Ending Access {#ending-access}

Call `endAccess` when a member leaves or a principal turns off:

```ts
await app.get(CONSOLE_SESSIONS).endAccess({ tenantId, consoleKind: 'host', userId }, actor, { tx });
```

It ends every live session of the filter as `access-removed`, spends the live links and writes
`auth.console.access-end`. A filter without `userId` and `principalId` throws
`auth.console.filter`.

## Devices, Visitors and Linked Accounts {#devices-visitors-linked-accounts}

One person keeps one account on every device. The module has these parts:

- A client reports its device with `POST /auth/devices/seen`. `GET /auth/devices` lists the devices
  with their sessions. `POST /auth/devices/:id/forget` ends the sessions of a device. With no
  `appVersion` in the body, the device takes the version of a valid `x-lw-client` header, so
  `ios/1.4.0/1842-a1b2c3d` gives `1.4.0`. A malformed header is ignored. An `appVersion` holds at
  most `devices.appVersionMax` characters (40 by default). A longer body value gets 400, and a
  longer header version is ignored.
- A visitor is a person who has not signed in. The cookie `__Host-lw_visitor` (365 days) holds its
  id. A sign-in with the cookie attaches the visitor to the user. A visitor row with no user is
  deleted after `visitors.retentionDays` (30).
- `POST /auth/visitor` writes the first touch of the visitor: `surface`, `channel`, `utm`,
  `referrer`, `clickId`, `landing` and `initData`. The server takes the user agent from the request
  header. It takes the landing path from a same-origin `Referer`, else from `landing`, and drops the
  query. The start parameter comes only from an `initData` that the `telegram-initdata` method
  checks. A changed `initData` gets 401, and with that method off the route gives 404
  `auth.method.off`. The first touch fills once, while it is empty and the visitor has no user.
- `POST /auth/link/:method/start` and `POST /auth/link/confirm` link another provider to the
  signed-in user. With `identities.onePerProvider`, a start for a provider that the user holds gives
  409 `auth.identity.provider`, and no code or token goes out. `confirmLink` of `createAuthClient`
  takes a link token, or `{ method, input }` with the proof of a method. A link of two existing users merges them. The merge runs the fold hooks that
  modules register on `AUTH_FOLD_HOOKS`. The `rbac` hook of `auth` gives the kept user the roles
  of both users.
- `GET /auth/activity` gives the user their own security events, such as `sign-in` and
  `totp.on`. Rows go after `events.retentionDays` (90).
- With `accounts.maxPerDevice` above 1, one browser holds several accounts and
  `POST /auth/accounts/:userId/use` switches between them. The accounts cookie costs one session
  query. `SessionService.verifyMany` reads the first 10 tokens of the cookie and ignores the rest.
- With the `queue` module, the daily job `auth.purge` deletes old rows in chunks of 1,000: the
  events and visitors above, and the sessions, trusted browsers, link tokens, magic links and email
  codes one day after their expiry or their end. The scheduler leader dispatches it, so one replica
  runs it.
- With `accounts.header` set, such as `x-app-account`, one request acts as the signed-in account
  whose user id the header names. The active account of the browser stays. A user id with no live
  session on this browser answers 401 `auth.unauthenticated`. A request with an `Authorization`
  header ignores the header. `createAuthClient({ account: { header, userId } })` pins a tab. With
  `accounts.headerValue: 'email'`, the header names the email of the user instead of the id.

A module that cannot depend on `auth` registers its hook when the app has the token.
`ACCOUNT_FOLD_HOOKS`, `AccountFoldHook` and `FoldHookRegistry` come from `@launchwrighthq/db`, and
the test helpers `foldTwice` and `recordingFoldHook` from `@launchwrighthq/db/testing`:

```ts
if (app.has(ACCOUNT_FOLD_HOOKS)) app.get(ACCOUNT_FOLD_HOOKS).register(hook);
```

## Handing Off to Another Device {#handoff}

A signed-in person moves to the web, a PWA, a Telegram Mini App or a native app with a handoff. The
handoff gives a URL that holds a one-time link token.

### Link Tokens {#link-tokens}

`LinkTokenService` (token `LINK_TOKENS`) mints and spends the tokens. The table keeps only the hash
of each token. A spend is one `UPDATE` on the hash, the kind, "unspent" and "unexpired". A peek gives
one answer for an unknown, an expired and a spent token: 404 `auth.link-token.invalid`. A sign-out
spends the `pwa-claim` and `web-login` tokens of the user.

| Kind | Default life (`linkTokens.ttl.<kind>`) |
|---|---|
| `connect`, `web-login`, `visitor-sign-in`, `app-link` | 10 minutes |
| `pwa-claim`, `invite` | 7 days |
| `password-reset` | 1 hour |

### Handoff Targets {#handoff-targets}

`POST /auth/handoff` with `{ target }` gives `{ url, expiresAt }`. The target is `web`, `pwa`,
`telegram` or `app`. A signed-in user can use every target. A visitor can use `telegram` and `pwa`.

| Target | Token | URL setting |
|---|---|---|
| `web` | `web-login` | `handoff.web`, default `<origin>/?lw_login={token}` |
| `pwa` | `pwa-claim` | `handoff.pwa`, default `<origin>/?lw_claim={token}` |
| `telegram` | `connect` (`visitor-sign-in` for a visitor) | `handoff.telegram`, for example `https://t.me/podcasts_bot/app?startapp=link_{token}` |
| `app` | `app-link` | `handoff.app`, for example `podcasts://link?token={token}` |

A URL setting is a string, or a function of the request that gives it, for example for the brand of
the host. A function that gives nothing leaves the default of the target. `POST /auth/link/:method/start`
uses the same settings.

```ts
handoff: { telegram: (ctx) => `https://t.me/${botOf(ctx.url.hostname)}/app?startapp=link_{token}` },
```

A target with no URL gives 400 `auth.handoff.target`. `POST /auth/handoff/claim` with `{ token }`
spends a `web-login` or `pwa-claim` token and opens a session on the device that calls it. A spent,
expired or unknown token gives 410 `auth.handoff.invalid`. After a visitor confirms in Telegram, the
visitor browser polls `GET /auth/handoff/wait`. The first poll gets the session. Every other poll gets
`{ waiting: true }`.

```ts
auth: {
  handoff: { telegram: 'https://t.me/podcasts_bot/app?startapp=link_{token}', app: 'podcasts://link?token={token}' },
},
```

### Continuation {#handoff-continuation}

`POST /auth/handoff` takes a `continuation`: a JSON object of at most 1024 bytes, such as
`{ "episode": "e12" }`. `POST /auth/link/telegram/start` and `/app/start` take it too. The claim, the
confirm and the poll answer it, and the fold hooks of a merge get it. A visitor cannot send one to the
target `pwa`.

The server does not read the data. The person who opens the link can be another one than its starter.
Check it before use, never redirect to it unchecked, and put no secret in it.

### Audience of a Handoff {#handoff-audience}

A handoff never moves a session to another [audience](#session-audiences):

- A link token keeps the audience of the session that mints it, in column `auth_link_tokens.audience`.
- A claim on the mount of another audience gives 410 `auth.handoff.invalid` and leaves the token
  unspent. A token with no audience, such as one minted before the upgrade, is claimable on the
  audience `default` only.
- A Telegram confirm keeps the audience of the Mini App session, in column
  `auth_visitors.pending_audience`. Only a poll on the mount of that audience gets the session.
- `authRoutes(app, { audience: 'editor', prefix: '/studio/auth', handoff: false })` leaves
  `handoff.start`, `handoff.claim` and `handoff.wait` out of one mount.

The migration adds the nullable columns and deletes no token. Run `lw db diff` and
`lw db migrate` after the upgrade.

## The UI Screens {#the-ui-screens}

The `ui` submodule gives the sign-in screens for Solid and React. They use the `ui` kit and the
`--lw-*` tokens. They import nothing from the kernel or the server.

### Using a Screen {#using-a-screen}

`lw add auth` writes the stub `apps/client/src/auth/client.mts` and the pages under
`apps/client/src/pages/auth/`. React pages go in when `apps/client/package.json` depends on `react`,
else Solid pages. A file that the project changed stays. Add each route to the page table:

| Stub | Route to add |
|---|---|
| `sign-in.page.tsx` | `g.page('/sign-in', 'auth/sign-in')` |
| `two-factor.page.tsx` | `g.page('/two-factor', 'auth/two-factor')`, with `auth.redirects.secondFactor: '/two-factor'` |
| `magic-link.page.tsx` | `g.page('/auth/magic-link/:token', 'auth/magic-link')`, with `auth.routes.disable: ['magic-link.consume']` |
| `security.page.tsx` | `g.page('/security', 'auth/security')` in a group with `auth: 'session'` |

A page takes a `client` and the `t` function of the page:

```tsx
import { createClientFetch } from '@launchwrighthq/client';
import type { PageProps } from '@launchwrighthq/client/solid';
import { createAuthClient, SignIn } from '@launchwrighthq/auth/ui/solid';
import '@launchwrighthq/auth/ui/auth.css';

const client = createAuthClient({ fetch: createClientFetch() });
export default (props: PageProps) => <SignIn client={client} t={props.t} />;
```

Pass `createClientFetch()` as `fetch`, so each call sends the CSRF header of `http`. The strings
are in the namespace `auth`, so a page exports `namespaces = ['auth']`. After a sign-in, a screen
calls `onSignedIn(result)`. Without it, the browser goes to `next` of the answer, else to
`redirects.afterSignIn` or `redirects.secondFactor`. Import from `@launchwrighthq/auth/ui/react`
for React.

### Screen List {#screen-list}

| Screen | What it does |
|---|---|
| `SignIn` | The email field sends a link or a code. It shows the password form and the Google and Telegram links when those methods are on. |
| `CodeEntry` | Six inputs for the email code, with paste, resend countdown and lock handling. |
| `MagicLinkConfirm` | The button that posts the link token and the CSRF value. |
| `TotpSetup` | The QR code, the secret, a code to confirm, then the recovery codes. |
| `TotpChallenge` | The code after the first factor, "trust this browser", and a recovery code instead. |
| `RecoveryCodes` | Shows the codes once. New codes need a TOTP code. |
| `Sessions` | The live sessions with device, place and last activity. Revoke one or all others. |
| `ImpersonationBanner` | A banner while an operator acts as a user, with Stop. |
| `Devices` | The devices with their sessions. Rename, forget a device, or sign out everywhere. |
| `ConnectedAccounts` | The linked providers. Remove one or connect another. |
| `LinkConfirm` | What a link token joins, with the masked target account. |
| `AccountSwitcher` | The signed-in accounts of this browser. |
| `SecurityActivity` | The security events of the user in their time zone. |
| `PasswordReset`, `PasswordResetConfirm` | Ask for a reset link, then set a new password. |
| `InviteAccept` | The masked invited email and Accept. |

A page that renders on the server can load the data of a screen in its `load`, so the first paint
holds it. `Sessions` takes `sessions`, and `TotpSetup` takes `enrollment` and `enabled` (true when
the enroll call answered `auth.totp.enrolled`). A screen with that data loads nothing on mount.
Without it, the screen loads on mount as before. In a Mini App, `load` gets `mini: true` and returns
none, and the page puts the screens in `SessionGate`:

```tsx
export const load = loader(async (args) => {
  if (args.mini) return { sessions: undefined };
  return { sessions: await loadAuthClient(args).sessions() };
});

export default (props: PageProps<typeof load>) => <Sessions client={client} t={props.t} sessions={props.data.sessions} />;
```

`loadAuthClient` is a helper of the project, as in the playground. On the server it calls
`createAuthClient` over the in-process `api` of `load`, and sends the CSRF header on a write. In the
browser it gives the client of the page. The QR code of `TotpSetup` carries `data-lw-volatile`,
because each enrollment draws a new secret.

Errors show in a `role="alert"` region, and each field has a label. A 429 shows the seconds of
`Retry-After`. Each screen takes only the part of `AuthClient` that it calls, so a test passes a fake.

## Console Pages {#console-pages}

`@launchwrighthq/auth/console` gives `authConsole`. Pass it to the console routes:

```ts
consoleRoutes(app, { extensions: [authConsole] });
```

| Route id | Path | Leaf |
|---|---|---|
| `console.auth.users.list`, `console.auth.users.get` | `GET /v1/console/users`, `GET /v1/console/users/:id` | `users.read` |
| `console.auth.sessions.list`, `console.auth.sessions.revoke` | `GET /v1/console/sessions`, `POST /v1/console/sessions/:id/revoke` | `console.enter` |
| `console.auth.impersonate.start` | `POST /v1/console/impersonate` | `auth.impersonate` |
| `console.auth.users.sign-out` | `POST /v1/console/users/:id/sign-out` | `auth.revoke` |
| `console.auth.users.merge` | `POST /v1/console/users/merge` | `auth.merge` |
| `console.auth.invites.create` | `POST /v1/console/invites` | `auth.invite` |

Each row of the session list holds `audience`, the [session audience](#session-audiences) of the session.

`GET /v1/console/users` takes `q`. It matches the user id and a Telegram user id exactly, and the
email and the display name in part, with or without a leading `@`. Another module adds a filter of
the users list through `USER_LIST_FILTERS`. A filter is `{ name, values?, where(value, { tenantId
}), search?(term) }`. Its name becomes a query key of the endpoint, and `search` adds matches to
`q`. The `audience` module registers `reach` and `telegram` this way:

```ts
app.get(USER_LIST_FILTERS).register({
  name: 'plan',
  values: ['free', 'pro'],
  where: (value) => sql`${users.id} in (select user_id from app_plans where plan = ${value})`,
});
```

A name that is taken throws `auth.user-filter.duplicate`. A value outside `values` gives 400
`auth.user-filter.value`. The console sidebar footer reads the name and the email of the operator
through the `operator` hook of `authConsole`.

A merge with `dryRun` gives the plan and writes nothing. A merge, a resume and an unlink write an
audit row with the `reason` of the operator.

## Python Access {#python-access}

The `launchwright-auth` package exports two functions, `verify_session` and `verify_api_key`. Each
takes an `AsyncSession` of the `db` module and reads the tables of TS. Neither writes
`last_seen_at` or `last_used_at`:

```python
from launchwright.auth import verify_api_key, verify_session
from launchwright.db import create_engine, session

engine = create_engine(url)
async with session(engine) as s:
    actor = await verify_session(s, cookie_token)
    holder = await verify_session(s, header_token, transport="bearer")
    caller = await verify_api_key(s, bearer_key)
```

| Function | Gives |
|---|---|
| `verify_session(session, token, *, transport="cookie", audience="default", config=None, tables=None, idle_ms=None, impersonation_idle_ms=None, now=None)` | The `Actor` of `launchwright.kernel` (`user_id`, `tenant_id`, `via='session'`, `impersonator_id`), or `None`. It follows the rules of the TypeScript `verify`. |
| `verify_api_key(session, key, *, table="api_keys", now=None, key_format=None)` | An `Actor` with `via='api-key'`, `scopes` and `key_id`, or `None` for a malformed, unknown, revoked or expired key. It follows the rules of `ApiKeyService.verify` of the `api` module. |

- The caller reads the token from the header `Authorization: Session <token>` or from the
  cookie, and passes `transport`. A `bearer` session counts only with `transport="bearer"`.
- `audience` names the [session audience](#session-audiences). A session of another audience
  gives `None`.
- `config` is the `auth` section of the shared config, for example `settings["auth"]`. It gives
  the `idleMs` and `totpRequired` of the audience and `impersonation.idleMs`. An audience other
  than `default` needs it, else the call raises `auth.sessions.config`. An audience that the
  section does not hold raises `auth.audience.unknown`.
- In an audience with `totpRequired`, a user session of a user without a confirmed TOTP secret
  raises `auth.totp.required`, where the TS session guard answers 403. An impersonation is not
  checked. Python reads the `totp` table of the built-in second factor only, and does not read
  `totp.requiredFor`.
- `tables` is the `db.tables.auth` map of the config, from table key to physical name. Without
  it, the names are `auth_<key>`. An unknown key raises `auth.tables.unknown`.
- `idle_ms` and `impersonation_idle_ms` override the config. Without both, the defaults are those
  of TS: 7 days and 30 minutes. A value of 0 or less raises `auth.sessions.idle`.
- `table` is `db.tables.api.keys` of the config. `verify_api_key` finds the row by the stored
  lookup part and compares the SHA-256 hex of the key with `safe_equal`.
- `key_format` is `ApiKeyFormat.from_config(keys)`, where `keys` is the `api.keys` section of the
  config. It reads `prefix`, `lookupLength`, `separator`, `secretLength`, `alphabet` and `pattern`
  as the TS `KeyFormat` does. Without it, a key has the default `lw_` format.

### Changing Users from Python {#python-writer}

TS owns every write of `auth`. A Python process that must create a user, set a password, block a
user or end sessions sends a job or an event to the TS app. A TS handler then calls `AuthService`.
[Project Structure](../getting-started/project-structure.md#patterns-between-languages) gives the
patterns between languages.

## Testing with the Fake Method {#testing}

The `fake` method needs no network and no credential. `issue()` makes a one-time token for an
identity, and `signIn` turns it into a session. This test boots the `podcasts` providers on
PGlite, signs in a new listener and checks the session:

```ts
import { randomBytes } from 'node:crypto';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { AUTH, AUTH_METHODS, authProvider, authTables, SESSIONS } from '@launchwrighthq/auth';
import { FakeMethod } from '@launchwrighthq/auth/testing';
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, DEFAULT_TENANT_ID, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { mailProvider, mailTables } from '@launchwrighthq/mail';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let app: App;

beforeEach(async () => {
  app = createApp({
    providers: [dbProvider, rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, authProvider],
    config: {
      db: { driver: 'pglite', defaultTenant: true },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'Podcasts <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'fake', drivers: { fake: {} } } },
    },
  });
  await app.boot();
  await createTables(app.get(DB), [...authTables, ...mailTables, roles, rolePermissions, userRoles, auditLog]);
});

afterEach(async () => {
  await app.shutdown();
});

describe('sign-in with the fake method', () => {
  it('opens a session for a new listener', async () => {
    const fake = app.get(AUTH_METHODS).driver('fake') as FakeMethod;
    const token = fake.issue({ subject: 'listener-1', email: 'ada@example.com', emailVerified: true });
    const outcome = await app.get(AUTH).signIn(
      'fake',
      { token },
      { tenantId: DEFAULT_TENANT_ID, locale: 'en', origin: 'https://podcasts.example.com', linkUrl: 'https://podcasts.example.com/auth/magic-link/{token}', callbackUrl: 'https://podcasts.example.com/auth/oidc/fake/callback', place: {} },
    );
    expect(outcome.kind).toBe('session');
    if (outcome.kind !== 'session') return;
    expect(outcome.how).toBe('created');
    expect((await app.get(SESSIONS).verify(outcome.token))?.userId).toBe(outcome.user.id);
  });
});
```

`FakeSecondFactor` of `@launchwrighthq/auth/testing` is the second-factor driver for tests. Set
`secondFactor: { default: 'fake' }` and call `enable(userId, code)` to turn the factor on. The
module's own tests use `methodContract` and `secondFactorContract` for every method and factor
driver. Run your tests with `pnpm lw-test`.

The write methods of the auth services, such as `UserRepository.create`, `SessionService.end`,
`TotpService.confirm` and `VisitorService.attach`, take an optional `{ tx }` and then run in the
transaction of the caller, audit rows included. The methods that took a positional `tx` before keep
it. See [Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module auth](../reference/modules/auth.md): every config key, table, route export and env key.
- [Driver kind method](../reference/drivers/auth-method.md) and
  [Driver kind second-factor](../reference/drivers/auth-second-factor.md).
- [Authorization](authorization.md): roles and permission leaves.
- [Audit Log](audit-log.md): the rows that sign-in and impersonation write.
- [Secrets](secrets.md): the sealed box that protects the TOTP secret.
- [Abuse Protection](abuse-protection.md): captcha and sign-up risk in front of a sign-in route.
