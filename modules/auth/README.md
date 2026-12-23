# auth

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)). Python has the verify surface `verify_session`, `verify_api_key`.

`@launchwrighthq/auth` signs people in and keeps their sessions. A sign-in method checks one
kind of proof and gives an identity. The auth service finds or creates the user of that
identity, asks for the second factor when the user has TOTP on, and opens a session. The module
also gives impersonation with a banner flag and an audit row for each step. The Python side
(`launchwright-auth`) checks session tokens over the same tables, and API keys over the
`api_keys` table of the `api` module. The `ui` submodule gives the sign-in screens for Solid and
React. One person keeps one account on every device: visitors before sign-in, linked
identities, devices, sessions with place and time zone, and an account ledger with merge hooks of
other modules.

## What it gives

| Part | Exports |
|---|---|
| Service | token `AUTH`, `AuthService`: `start`, `signIn`, `openSession`, `completeSecondFactor`, `impersonate`, `stopImpersonation`, `setPassword`, `requestPasswordReset`, `confirmPasswordReset`, `invite`, `acceptInvite`, `confirmTotp`, `disableTotp`, `secondFactorMissing` |
| Methods | token `AUTH_METHODS`, `AuthMethodManager`; `MagicLinkMethod`, `EmailOtpMethod`, `PasswordMethod`, `TelegramInitDataMethod`, `TelegramOidcMethod`, `GoogleMethod`, `AppleMethod`, `FakeMethod`; contract `AuthMethod` |
| Sessions | token `SESSIONS`, `SessionService`: `create`, `verify`, `list`, `end`, `endAll`, `endWhere`, `revoke`, `revokeAll`, `actorOf` |
| Users | token `USERS`, `UserRepository`: `find`, `canonical`, `findByEmail`, `create`, `setStatus`, `setTimezone`, `link`, `unlink`, `resolve` |
| Mini App bots | token `INIT_DATA_BOTS`, `InitDataBotRegistry`, contract `InitDataBotResolver` (`name`, `allows(tenantId, botId)`): the bots other than the brand bot whose Mini App signs in through `telegram-initdata`. A second resolver of one name throws `auth.initdata_bots.duplicate`. |
| New users | token `USER_CREATED_HOOKS`, `UserCreatedHookRegistry`, contract `UserCreatedHook`: a sign-in that creates a user runs each hook in the transaction of the user row, with the visitor of the sign-up; a failed hook rolls the user back. `resolve` takes the same step as `opts.created`. |
| Account state | binds `ACCOUNTS` of the kernel: `blocked` for a blocked user, `deleted` for a missing or merged one, else `active`. The `api` module reads it. |
| Devices | token `DEVICES`, `DeviceService`: `seen`, `list`, `rename`, `forget`, `timezoneOf` |
| Visitors | token `VISITORS`, `VisitorService`: `ensure`, `find`, `touch`, `attach`, `claimFor`, `redeemClaim`, `setPending`, `takePending`, `takeJoin` (the pending user with the continuation of the join), `purge` |
| Link tokens | token `LINK_TOKENS`, `LinkTokenService`: `mint`, `peek`, `spend`, `list`, `revoke`, `purge` |
| Console kinds | token `CONSOLE_KINDS`, `ConsoleKindRegistry` (`register`, `get`, `ofAudience`, `linkKind`, `principalOf`), `OPERATOR_KIND`; token `CONSOLE_LINKS`, `ConsoleLinkService` (`mint`, `spend`, `revokeOf`); token `CONSOLE_SESSIONS`, `ConsoleSessionService` (`enter`, `list`, `endAccess`); `consoleKindRoutes(app, kind)`. See [Console kinds](#console-kinds). |
| Account ledger | token `ACCOUNT_LINKER`, `AccountLinker` (`plan`, `planUsers`, `claim`); token `ACCOUNT_MERGER`, `AccountMerger` (`decide`, `merge`, `resume`, `list`, `get`); token `AUTH_FOLD_HOOKS`, `FoldHookRegistry`, contract `AccountFoldHook`, `rbacFoldHook` |
| Events | `userCreated`, `signedIn`, `deviceNew`, `sessionEnded`, `identityLinked`, `identityUnlinked`, `accountMerged`, `visitorAttached`; token `AUTH_ACTIVITY` (`auth_events`), token `AUTH_EVENT_SINK` |
| Second factor | token `TOTP`, `TotpService`; token `AUTH_SECOND_FACTORS`, `SecondFactorManager`, contract `SecondFactorDriver`, drivers `TotpSecondFactor`, `FakeSecondFactor`; `requireStepUp` |
| TOTP helpers | `newTotpSecret()`, `base32Encode(bytes)`, `base32Decode(text)`, `codeAt(secret, step)`, `stepAt(ms)`, `matchTotp(secret, code, nowMs, lastStep)`, `otpauthUri(secret, issuer, account)`, `STEP_SECONDS` (30); `newRecoveryCode()`, `normalRecoveryCode(text)`, `recoveryCodeHash(normal)`, `RECOVERY_CODE_COUNT` (10); `TOTP_AAD_TEMPLATE` (`auth_totp:{id}`), the AAD of a sealed TOTP secret. An app or a driver that keeps TOTP in its own store uses them. |
| Place | `placeOf`, `parseUserAgent`, `deviceOf`, `decodeHeaderText`, `validTimezone`, `requestPlace`, `edgeTrusted` |
| Guards | `sessionGuard`, `permissionGuard`, bound in `HTTP_GUARDS` |
| Routes | `authRoutes(app)`, `authRouteTable`, `consoleKindRoutes(app, kind)`, `consoleKindRouteTable` |
| Tables | `users`, `identities`, `visitors`, `devices`, `sessions`, `magicLinks`, `emailCodes`, `totp`, `recoveryCodes`, `trustedBrowsers`, `linkTokens`, `merges`, `events`, `consoleLinks`, `authTables` (also from `@launchwrighthq/auth/schema`, with the migration SQL `DEVICE_IP_INDEXES_SQL` for the indexes on the IP of a device) |
| Leaves | `authPermissions`: `auth.impersonate`, `auth.revoke`, `auth.merge`, `auth.invite`; `authIdentityPermissions`: `auth.identities.write` |
| Jobs | `auth.purge`, daily at 03:17 when the app has the `queue` module: events, visitors, and sessions, trusted browsers, link tokens, magic links, email codes and console links one day after their end, 1,000 rows per statement |
| Testing | `@launchwrighthq/auth/testing`: `methodContract`, `methodHarness`, `secondFactorContract`, `secondFactorHarness`, `testMethodContext`, `MemoryChallengeStore`, `signInitData`, `FakeMethod`, `FakeSecondFactor`, `foldTwice`, `foldContext`, `recordingFoldHook` |

## Config keys

Section `auth`:

| Key | Default | Meaning |
|---|---|---|
| `secret` | none, required | 32 or more characters. It signs the trusted-browser, second-factor and OIDC cookies, and keys the email-code HMAC. |
| `methods.default`, `methods.drivers.<name>` | `magic-link`, `{}` | The sign-in methods. A method is on when it is the default or is in `drivers`. A method that is off gives 404 `auth.method.off`. |
| `sessions.cookie` | `__Host-lw_session` | The session cookie. |
| `sessions.idleMs`, `sessions.absoluteMs` | 7 days, 30 days | The idle and the absolute expiry of a user session. |
| `sessions.touchMs` | 60000 | `last_seen_at` is written at most once in this time. |
| `sessions.shortMs` | 24 hours | The absolute life of a session made with `remember: false` (`x-lw-remember: 0`). |
| `sessions.audiences.<name>` | `{}` | One more session audience: `cookie` (required), `idleMs`, `absoluteMs`, `touchMs`, `shortMs` (default: the values above) and `totpRequired` (`false`). See [Session audiences](#session-audiences). |
| `impersonation.idleMs`, `impersonation.absoluteMs` | 30 minutes, 8 hours | The expiry of an impersonation session. |
| `totp.issuer`, `totp.trustMs`, `totp.challengeMs` | `Launchwright`, 30 days, 5 minutes | The issuer in the authenticator app, the life of a trusted browser, the life of the second-factor step. |
| `totp.requiredFor` | `[]` | Role slugs whose holders must have the second factor on. Such a user without it gets 403 `auth.totp.required` on every session route but `totp.enroll`, `totp.verify`, `session.current` and `sign-out`. |
| `secondFactor.default`, `secondFactor.drivers` | `totp`, `{}` | The `SecondFactorDriver` of a sign-in and a step-up. A project adds one with `app.get(AUTH_SECOND_FACTORS).extend(name, factory)`. |
| `secondFactor.stepUpMs` | 5 minutes | How long a passed step-up holds for the session. 0 asks each time. |
| `identities.onePerProvider` | `true` | A user holds at most one identity of each provider. A second one gives 409 `auth.identity.provider`, and a link of two users that hold one provider gives `provider_conflict`. A link start of a provider that the user holds gives the 409 at once, before a code or a token goes out. An identity never moves to another user: `UserRepository.link` of an identity that another user holds gives 409 `auth.identity.taken`. |
| `identities.many` | `[]` | The providers of which a user may hold several while `onePerProvider` is `true`, such as `device`. A link, a link start and a merge then pass, and a merge moves every identity of the provider. |
| `devices.touchMs` | 1 day | A device report writes `last_seen_at` at most once in this time, unless a fact changes. |
| `devices.appVersionMax` | 40 | The longest `appVersion` of a device report, in characters. A longer body value is refused with 400 `auth.input.invalid`; a longer `x-lw-client` version is ignored. |
| `visitors.cookie`, `visitors.cookieMs`, `visitors.retentionDays`, `visitors.claimMs` | `__Host-lw_visitor`, 365 days, 30, 7 days | The visitor cookie, the life of a visitor row with no user, and the life of a PWA visitor claim. |
| `linkTokens.ttl.<kind>` | `connect`, `web-login`, `visitor-sign-in`, `app-link` 10 minutes; `pwa-claim` 7 days; `password-reset` 1 hour; `invite` 7 days | The life of each link token kind. |
| `handoff.web`, `handoff.pwa`, `handoff.telegram`, `handoff.app` | `<origin>/?lw_login={token}`, `<origin>/?lw_claim={token}`, none, none | The URL of each handoff target, with `{token}`, or a function `(ctx, target)` of the request that gives it, for example per brand. `handoff.start` and `link.start` share it. A function that gives nothing leaves the default. A target without a URL gives 400 `auth.handoff.target`, and mints no token. |
| `accounts.maxPerDevice` | 1 | Signed-in accounts per browser. 1 turns multi-account off. |
| `accounts.header` | none | The request header whose user id picks the acting account of one cookie request, for example `x-app-account`. None turns it off. See [Acting account per request](#acting-account-per-request). |
| `accounts.headerValue` | `id` | What the `accounts.header` value names: `id`, the user id, or `email`, the email of the user. |
| `edge.country`, `edge.city`, `edge.region`, `edge.timezone` | none | Header names of a trusted proxy for the place, for example `cf-ipcountry`, `cf-ipcity`, `cf-region`, `cf-timezone`. They count only after a trusted proxy. `country` falls back to `countryHeader`. |
| `timezone.default` | `UTC` | The zone of a user with no setting, no client report and no edge value. |
| `events.retentionDays` | 90 | `auth_events` rows are purged after this many days. |
| `invites`, `passwordReset` | on | `false` turns the feature off. The invite call answers 404 `auth.invite.off`, and both reset routes answer 404 `auth.password-reset.off`. An object turns it on: `url` is the page of the link, with `{token}` (default `<origin>/invite?token={token}` and `<origin>/reset-password?token={token}`), and `passwordReset.perEmail` (default `3/15m`) limits reset requests per email address. |
| `limits.failClosed` | `false` | `true` refuses a sign-in attempt while the rate store (the `ratelimit` store, else the cache) is down. |
| `mergeVerifiedEmail` | `true` | A new identity with a verified email joins the user with that email. `false` gives 409 `auth.email.taken`. |
| `signUp` | `true` | `false` gives 403 `auth.signup.closed` for an unknown person. |
| `baseUrl` | the request origin | The origin of links in emails and of the OIDC `redirect_uri`. |
| `countryHeader` | none | A header of a trusted proxy with the country code, for example `cf-ipcountry`. Since v0.2 it counts only after a trusted proxy, as `edge.country`. |
| `oidcCookieSeconds` | `600` | The life of the signed OIDC state cookie, from the start route to the callback. |
| `linkCsrfSeconds` | `3600` | The life of the CSRF cookie of the magic-link confirm page. |
| `redirects.afterSignIn`, `redirects.secondFactor` | `/`, `/?auth=totp` | The 303 targets of the link and OIDC routes. |
| `mail.passwordResetTemplate`, `mail.inviteTemplate` | none | `mail` templates of the reset link (`url`, `minutes`) and the invite (`url`). Without one, a plain text message goes out. |
| `mail.magicLinkTemplate`, `mail.emailOtpTemplate`, `mail.emailCodeLinkTemplate` | none | `mail` templates. The link template gets `url` and `minutes`, the code template `code` and `minutes`, and the template of a message with both `code`, `url` and `minutes`. Without one, a plain text message goes out. Auth ships `auth.magic-link`, `auth.email-otp` and `auth.email-code-link` in `ts/mail/`, a module template folder of `mail`; a project file or an override row of the same id wins. |
| `routes.prefix`, `routes.disable`, `routes.replace` | none | Spec 2.26.5: move the prefix, turn off route ids, replace handlers. |
| `routes.options.<id>` | none | The `admission`, `rateLimit`, `bodyLimit` and `timeout` of one route. See [Routes](#routes). |

A missing or bad key fails `app.boot()` with `BootError` that names it, for example
`auth.secret` or `auth.methods.drivers.telegram-initdata.botToken`, and the env file.
The provider requires `db`, `rbac`, `audit`, `secrets` (with `sealed` for TOTP) and `cache`.
`cache` stays required: the sign-in rate limit and the once keys need a store that every replica
shares. `queue` is an optional peer: with it, the events go to the outbox and job `auth.purge`
runs. A process with auth and no sealing key boots, and its first TOTP call throws
`secrets.sealed.key`.

### Auth without mail

Auth needs the `mail` module only for its mail features. With `mail`, boot adds the auth templates
to `MAIL`. Without it, boot fails with `auth.mail.missing` and the key of the first mail feature
that is on:

| Mail feature | Key in the error |
|---|---|
| `magic-link` or `email-otp` as `methods.default` | `auth.methods.default` |
| `magic-link` or `email-otp` in `methods.drivers` | `auth.methods.drivers.<name>` |
| `passwordReset` not `false` while the `password` method is on | `auth.passwordReset` |
| `invites` not `false` | `auth.invites` |

A password-only app sets `methods.default: 'password'`, `passwordReset: false` and
`invites: false`, and lists no `mail` module. `lw new` and `lw add auth` write these options in a
project without `mail`, and `lw add auth` prints the line `auth: the mail features need lw add mail`.

The optional peers `mail`, `queue`, `notify` and `telegram` load through `optionalPeer` of the kernel with
the literal specifiers of `src/services/peer-imports.mjs`, so the loader of a bundled app gives one
copy of each peer. `src/services/peers.mts` holds a local interface of each peer with only the
members that auth calls, so a consumer without a peer type-checks the auth sources. The
`TelegramMiniApp` type is that interface: a consumer that needs another member of
`@launchwrighthq/telegram/miniapp` imports it itself.

## Methods

Every method has `start(input, ctx)` and `verify(input, ctx)`. A refusal is an `HttpError` with
an `auth.*` code. A wrong credential always gives 401 `auth.credentials.invalid`; the reason
goes only into the error cause.

| Method | Config keys | Proof | Identity |
|---|---|---|---|
| `magic-link` | `ttlMs` (15 min), `perEmail` (`5/15m`), `perIp` (`20/15m`) | `{ token }` from the link. One use. A second use gives 410 `auth.link.used`, a late use 410 `auth.link.expired`. | `email` / address, verified |
| `email-otp` | `ttlMs` (10 min), `attempts` (5), `perEmail`, `perIp`, `link` (`false`) | `{ email, code }`, 6 digits. The fifth wrong code closes it: 429 `auth.code.locked`. A new code closes the old one. With `link`, also `{ token }`: see [A code and a link in one email](#a-code-and-a-link-in-one-email). | `email` / address, verified |
| `password` | `N` (16384), `r` (8), `p` (1), `keyLength` (64), `minLength` (10), `perEmail`, `perIp`, `nameDomain` (none) | `{ email, password }`. scrypt, constant-time compare. An unknown email costs the same time. With `nameDomain`, see [Sign-in by user name](#sign-in-by-user-name). | `password` / address, not verified |
| `telegram-initdata` | `botToken`, `maxAgeSeconds` (86400), `futureSkewSeconds` (60), `perIp`, `signatureKey` (`production`) | `{ initData, bot? }`. Without `bot`, or with the id of the brand bot, HMAC-SHA256 under `HMAC("WebAppData", botToken)` through the kernel check. Another `bot` is the Mini App of a bot such as a leased one: it passes only when a resolver of `INIT_DATA_BOTS` allows the bot for the tenant, and then by Telegram's Ed25519 `signature` (`verifySignedInitData`, see [Mini App of another bot](#mini-app-of-another-bot)). Both forms call the one check of `@launchwrighthq/kernel/crypto`, which `telegram` calls too. | `telegram` / user id |
| `telegram-oidc` | `clientId`, `jwksUrl`, `issuers`, optional `audiences`, `redirect`, `authorizeUrl`, `tokenUrl`, `clientSecret` | `{ idToken }` from the popup (once), or the code flow when both URLs are set. RS256 and ES256. | `telegram` / the `id` claim, never `sub` |
| `google` | `clientId`, `clientSecret` (not with `redirect: false`), optional `audiences`, and Google's URLs by default | The code flow with PKCE S256, state and nonce, or `{ idToken }` of a native app (once). | `google` / `sub`, email verified only with `email_verified` |
| `apple` | `clientId` (the bundle id, or the Services ID), optional `audiences`, and Apple's issuer and key URL by default | `{ idToken, nonce? }` (once). No redirect flow. RS256. See [Posted ID tokens](#posted-id-tokens). | `apple` / `sub`, email verified only with `email_verified` |
| `device` | `newPerIp` (`20/1h`) | `{ secret }`, 43 to 128 base64url characters. See [Device guests](#device-guests). | `device` / SHA-256 of the secret |
| `fake` | `provider` | `{ token }` from `issue()` | as issued |

### A code and a link in one email

With `link: true`, `email-otp` mails a 6-digit code and a link in one message. Both live `ttlMs`.

- Using one ends the other. The row of the code is the lock of the pair, so of two parallel
  requests on two replicas one signs in.
- A new message closes the code and the link of the older one.
- Five wrong codes close the code only. The link stays valid, so a stranger who guesses codes
  cannot stop the owner of the mailbox.
- `link: true` needs `auth.baseUrl`, else boot fails with `kernel.config.invalid`. The link never takes its
  origin from the `Host` header of the request.
- `POST /auth/magic-link/:token` spends the link. When `magic-link` is on too, that method spends it.
- `POST /auth/link/email-otp/start` mails a code without a link, because the signed-in browser
  must enter the proof.

`magic-link` without `auth.baseUrl` builds its link from the origin of the request. Set `auth.baseUrl`
when the edge passes any `Host` header to the app.

### Device guests

`device` gives a native install an account with no sign-up. The app makes 32 random bytes once, keeps
them as base64url in the key store of the system, and posts them to `POST /auth/device`. The first
post makes a guest, and a later one signs in the same user. The method is off by default.

- No table holds the secret. The identity subject is its SHA-256.
- A value of another form gives 400 `auth.input.invalid`. A value with fewer than 10 different
  characters gives 401 `auth.credentials.invalid`.
- `newPerIp` counts new secrets per client address, and an IPv6 address by its /64. Requests without
  an address share one count. A known install does not count.
- Set `identities.many: ['device']` when a person can use several installs. Without it, a merge of two
  users that each hold a `device` identity gives `provider_conflict`.
- After a merge, each install secret signs in to the kept user. `devices.forget` and a sign-out end
  sessions and do not remove the identity. For a lost phone, unlink `device`: the user's own unlink
  removes every install, and the console removes one identity.

### Posted ID tokens

A native app or a popup posts the ID token to `POST /auth/oidc/:method/id-token`.

- `audiences` lists more client ids whose posted token passes, such as the one of the iOS app. The
  code flow takes `clientId` only.
- `redirect: false` turns the redirect flow of an OIDC method off. `google` then needs no
  `clientSecret`.
- A posted token passes once. The replay check reads the signed part of the token, so the same token
  with another form of its signature is refused too.
- `nonce` is optional. A sent nonce must equal the `nonce` claim of the token, for `google` and
  `telegram-oidc` too, else 401 `auth.credentials.invalid`.
- For `apple`, the app makes a raw nonce, gives Apple its SHA-256 in hex, and posts the raw nonce.
  A token with a `nonce` claim passes only with that raw nonce. A sent nonce that the token does not
  hold fails when Apple says `nonce_supported`. A token without a nonce passes once.
- The `apple` email can be a relay address. Apple puts no name in the token.

### Facts of a sign-in

A method can give `facts` beside the identity: flat strings, numbers and booleans, at most 2048
bytes as JSON (else `auth.method.facts`). `AuthSignIn.signIn` gives them as `facts`, and no table
stores them. The person who signs in can read them, so a method puts no secret there.

| Method | Facts |
|---|---|
| `telegram-initdata` | `botId`, `isPremium`, and `startParam` and `username` when the launch has them |
| `apple` | `isPrivateEmail` and `realUserStatus`, when the token has them |

The JSON sign-in answers hold `facts`, also after a second factor. A redirect sign-in puts them in
the signed cookie `__Host-lw_facts` for 5 minutes, and `GET /auth/session` answers them for the
session that they came with. The redirect URL never holds them.

Without the `ratelimit` module, the rates count in the `cache` module. A cache outage lets the
attempt pass and `cache` logs a warning. With `auth.limits.failClosed: true`, a cache outage
refuses the attempt with 503 `auth.rate.unavailable`. The cache key holds a hash, never an email
or an address.

With the `ratelimit` module (it binds `RATE_POLICIES` of `http`), a named policy replaces the rate
of a bucket. For bucket `<method>.<dimension>` (for example `password.email`, `magic-link.ip`,
`totp.user`), auth uses the first policy of `auth.<method>.<dimension>` and
`auth.sign-in.<dimension>`. The subject holds a hash of the value under the dimension name, a hash
of `ip`, and `tenant`, so a policy keys `by: ['email']` or `by: ['ip']`. The hash of an email
includes the tenant, so `by: ['email']` counts one address per tenant. `by: ['ip']` counts an
address over all tenants. Over the limit, the answer
is the same 429 `auth.rate.limited` with `Retry-After`. The `auth.*` policies deny on a store
outage unless they set `onStoreError`. Without a matching policy, the bucket counts in the built-in
policy `auth:<bucket>:<rate>` in the default store of `ratelimit`, a fixed window keyed by the
dimension and `tenant`. It denies on a store outage when `auth.limits.failClosed` is true, else it
allows. OIDC calls use
`redirect: 'error'`. The JWKS is cached for `jwksCacheMs` and fetched again for an unknown key
id at most once per `jwksCooldownMs`.

A project adds a method with `app.get(AUTH_METHODS).extend(name, factory)` and an entry in
`auth.methods.drivers`. A method that checks the second factor itself, such as a mail server that
checks the code together with the password, gives `secondFactor: 'checked'` in its identity. The
sign-in then opens no second-factor challenge.

### Sign-in by user name

`auth.methods.drivers.password.nameDomain` is a lower-case domain such as `operators.invalid`.
With it set, the `email` field of a password sign-in takes a user name:

| Input `email` | Address that the method checks |
|---|---|
| A value with `@` | The value, as without `nameDomain`. |
| A value without `@` that matches `^[a-z0-9][a-z0-9._-]{0,63}$` after trim and lower case | `<value>@<nameDomain>` |
| Any other value | 400 `auth.input.invalid` |

The rate key, the identity subject, the `sign-in.failed` event and the password reset use the full
address. `PasswordMethod.addressOf(value)` gives that address. `GET /auth/options` adds
`password: { names: true }`, so the console sign-in field takes text. Without `nameDomain` nothing
changes. A user keeps one address: give an operator `admin@operators.invalid`, and the operator
types `admin`.

### Mini App of another bot

A Mini App can open from a bot other than the brand bot, such as a leased bot of `telegram`. That
bot signs `initData` with its own token, which the app does not hold. The app then posts
`{ initData, bot }` with the id of that bot, from the `?bot=<id>` query of the launch address.

1. `bot` absent or the id of the brand bot (the digits of `botToken` before the colon): the HMAC
   check under `botToken` runs, as before.
2. Another `bot`: a resolver of `INIT_DATA_BOTS` must allow it for the tenant of the request. With
   no resolver that allows it, the answer is 401 `auth.credentials.invalid`.
3. Then the method checks Telegram's Ed25519 `signature` field over `<bot id>:WebAppData`, a line
   feed and the fields without `hash` and `signature`, sorted (Telegram "Validating data for
   third-party use"). `auth_date` has the same window as the HMAC form.

`signatureKey` is Telegram's public key: `production` (default), `test` for the test environment of
Telegram, or a key as 64 hex digits for a test. With `telegram.managed.enabled`, `telegram` binds
`MINIAPP_BOTS` of `@launchwrighthq/telegram/miniapp`, and auth registers it at boot as the
resolver `telegram.managed`: the bot of an active lease of the tenant. A project adds its own
resolver with `app.get(INIT_DATA_BOTS).register({ name, allows })`. A resolver reads the database
on each call, so every replica gives the same answer. Both forms find one user: the identity is
`telegram` and the Telegram user id. `initDataKeyPair()` and `signInitDataForBot()` of
`@launchwrighthq/auth/testing` sign a launch in a test.

## Users and identities

`resolve(tenantId, identity, opts)` runs at each sign-in:

1. The identity row `(tenant, provider, subject)` exists: its user.
2. The email is verified, `mergeVerifiedEmail` is on, and a user has the email: that user gets
   the identity. This is the account merge.
3. Otherwise a new user. Only a verified email goes into `auth_users.email`.

Emails are stored in lower case. `auth_users.email` is unique per tenant. A user with
`status = 'blocked'` cannot sign in, and the guard refuses their sessions.

When `notify` is installed, `authProvider` joins `authRecipients(db)` to the `RECIPIENTS` binding
at boot (with `combineResolvers`, so a project resolver stays). For each user id of the tenant it
gives the locale, `email` (the user's email) and `telegram` (the subject of the `telegram`
identity, which is the chat id of the private chat with the bot). An id that is not an auth user
id is left out. `notify` is an optional peer.

It also binds `NOTIFY_ACCOUNTS` of notify: `timezoneOf` (the send window of automatic
notifications), the device list of `/v1/notifications/devices`, and the visitor of a request (the
push subscription of a visitor). Notify registers its fold hook in `ACCOUNT_FOLD_HOOKS` and sends
`auth.new-device` on the outbox event `auth.device_new`. The payload of `auth.session_ended` carries
the `deviceId` of the session, so notify drops the push rows of a device that the user signed out of.

## Sessions

- The cookie is `__Host-lw_session`: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no
  `Domain`. The token is 32 random bytes, base64url. The table holds its SHA-256 only.
- Native apps and Mini Apps send `x-lw-transport: bearer` at sign-in. The answer then holds
  `sessionToken` and sets no cookie, and the client sends `Authorization: Session <token>`. A
  bearer session never counts from the cookie, and a cookie session never from the header. A
  malformed token of the scheme `Session` gives no session, also beside a live cookie. Another
  scheme is for the guard of its method, and the cookie still counts beside it.
- The actor of a session has `surface`, the surface of its sign-in: `browser`, `pwa`, `miniapp`,
  `ios`, `android` or `console`.
- A session ends at `expires_at` or when it is not used for the idle TTL of its kind.
- `place` holds the place at sign-in: address, device label (`Chrome on macOS`), user agent, and
  the country, city, region, time zone and Tor flag of `auth.edge`. `last_place` holds the place
  of the last request from another address.
- A sign-in with `x-lw-device: <key>` gets a device row. A new sign-in on the same device ends
  the old session of that user as `replaced`. No device signs out another.
- `end(sessionId, reason, actor)` and `endAll(tenantId, userId, reason, actor, except?)` write
  `revoked_at`, `ended_reason`, an `auth_events` row and `auth.session_ended` in one transaction,
  and an audit row. They work on the actor's own sessions, or on any session with `auth.revoke`.
  Else 404, so ids do not leak. `endAll` also revokes the trusted browsers (of the other devices,
  with `except`). The reasons are `signed-out`, `revoked`, `signed-out-elsewhere`, `ended-all`,
  `replaced`, `password-changed`, `password-reset`, `operator`, `device-forgotten`,
  `impersonation-stopped` and `access-removed`. `revoke` and `revokeAll` stay as short forms.
- The session kinds are `user`, `impersonation` and `login-as`. A session with `idle_ms` set ends
  after that idle time, whatever its kind and audience. `list` and the device lists leave out a
  `login-as` session.

### Session audiences

`sessions.audiences.<name>` defines one more kind of session with its own cookie and lifetimes.
The top-level keys of `sessions` are the audience `default`.

```ts
auth: {
  sessions: {
    audiences: {
      operator: { cookie: '__Host-lw_operator', idleMs: 900_000, absoluteMs: 28_800_000, totpRequired: true },
    },
  },
}
```

| Rule | Behavior |
|---|---|
| Names | Lower-case letters, digits and `-`. An audience named `default` fails boot with `auth.config`. |
| Keys | `cookie` is required. `idleMs`, `absoluteMs`, `touchMs` and `shortMs` fall back to the top-level values. `totpRequired` defaults to `false`. |
| Cookie names | Two audiences with one cookie name fail boot with `auth.config`. |
| Session row | Column `auth_sessions.audience`, not null, default `default`. A row made before the column is in the audience `default`. |
| Route group | `r.group({ auth: 'session', middleware: [sessionAudience('operator')] }, ...)`. A group without it uses `default`. The inner group wins. An unknown name throws `auth.audience.unknown` when the routes are built. |
| Request | The session reader of a route reads only the cookie of its audience and accepts only a session row of that audience. A bearer token of another audience answers 401. |
| Sign-in | `authRoutes(app, { audience: 'operator', prefix: '/operator/auth' })` gives the table whose sign-in routes open a session of that audience. Mount one table for each audience. |
| Handoff | A link token keeps the audience of the session that mints it (`auth_link_tokens.audience`). A claim on the mount of another audience answers 410 `auth.handoff.invalid` and spends nothing. A token with no audience is claimable in `default` only. A Telegram confirm keeps the audience of the Mini App session (`auth_visitors.pending_audience`), and only a poll of that audience takes it. `authRoutes(app, { ..., handoff: false })` leaves the three handoff routes out of one mount. |
| Lifetimes | A user session ends at the idle and the absolute lifetime of its own audience. An impersonation keeps `impersonation.idleMs` and `impersonation.absoluteMs`. |
| Second factor | With `totpRequired: true`, a session of a user without a second factor reaches only `totp.enroll`, `totp.verify`, `session.current` and `sign-out`. Every other session route answers 403 `auth.totp.required`. `totp.requiredFor` still applies in every audience. |
| Sign-out | Ends the session of the audience of the route and clears its cookie. The cookies of the other audiences stay. |
| Same device | A sign-in ends the old session of the same user, device and audience as `replaced`. A user can hold one session of each audience in one browser. |
| Other cookies | Another audience than `default` keeps `__Host-lw_origin_<audience>` and `__Host-lw_accounts_<audience>`. |
| Console | Each row of `GET /v1/console/sessions` holds `audience`. Its `kind` is `user`, `impersonation` or `login-as`. |
| Service | `create({ audience })`, `verify(token, { audience })`, `cookie(token, session)`, `cookieName(audience)` and `clearCookie(audience)` of `SessionService`. `clearCookie` gives undefined for an audience that config no longer holds. `SessionInfo.audience` and `ctx.actor.audience` hold the name. |

`sessionGuardFor(audiences)` is the session guard that `authProvider` binds. `routeAudience(route)`
gives the audience of a route, for a project handler that reads a session cookie itself.

## Console kinds

A console kind is one door of the app: a session audience with its cookie, a host, the console
link kinds that its enter route spends, a principal resolver and its rate buckets. `authProvider`
registers `operator` on the audience `default`, with no host, no links and no resolver, so the
operator console works as before. A module registers its own kind in `register()`:

```ts
app.get(CONSOLE_KINDS).register({
  name: 'partner',
  session: { cookie: '__Host-lw_partner', idleMs: 86_400_000 },
  host: 'partners.example.com',
  links: {
    partner_login: { lifeMs: 300_000 },
    partner_login_as: { lifeMs: 60_000, loginAs: { idleMs: 3_600_000 } },
  },
  resolve: async ({ userId, principalId, actorId, loginAs }) => (await live(userId, principalId)) ? { id: principalId, leaves } : null,
  rates: { enter: '20/15m', mint: '10/15m' },
});
```

| Field | Rule |
|---|---|
| `name` | Lower-case letters, digits and `-`. A second kind of one name throws `auth.console.kind`. |
| `audience`, `session` | The audience defaults to the name. Config `auth.sessions.audiences.<audience>` wins; else `session` adds the audience, with the top-level lifetimes as fallbacks. Neither, a cookie of another audience, or two kinds on one audience throw `auth.console.kind`. |
| `host` | The enter route refuses another host. A host without a port matches every port. A mint gives `url`: `https://<host>/enter#t=<token>`, so the token never reaches a server log. |
| `links` | The console link kinds of the kind, each with `lifeMs`. `loginAs: { idleMs }` makes the link open a `login-as` session. One link kind belongs to one console kind. |
| `resolve` | Runs at the enter step and on each request of a session of the audience. Null refuses: the enter gives 410 `auth.link.expired`, a request gives the 401 `auth.unauthenticated` of a missing session. A principal goes into `ctx.actor.principal`. A session that another console kind opened in the audience never counts. |
| `rates` | `enter` per address (bucket `console-<kind>.enter.ip`, default `20/15m`), `mint` per `rateKey` of a mint (bucket `console-<kind>.mint.key`, default `10/15m`), by the rules of [Methods](#methods). |

`consoleKindRoutes(app, kind, { prefix })` gives the routes of a kind, in its audience. The prefix
defaults to `/auth/console/<kind>`.

| Id | Route | Auth |
|---|---|---|
| `console-kind.enter` | `POST /enter` `{ token }` | none: spends the link, sets the cookie of the audience, `{ userId, consoleKind, principalId, loginAs, expiresAt, principal? }` |
| `console-kind.session` | `GET /session` | session: `{ sessionId, userId, consoleKind, principalId, principal, loginAs, actorId, banner }` |
| `console-kind.sign-out` | `POST /sign-out` | session: ends the session as `signed-out`, 204 |

The table `auth_console_links` and the columns `console_kind`, `principal_id` and `idle_ms` of
`auth_sessions` are new. Each new column allows NULL. A project runs `lw db diff` and `lw db migrate`.

Console links (`auth_console_links`):

- A token is 16 random bytes, base64url. The table holds its SHA-256, the link kind, the console
  kind, the user, the principal, the intent (`mintedBy`, the minting operator), `expires_at` and
  `spent_at`.
- `mint(input, { tx })` takes the life of the link kind. An unknown link kind throws
  `auth.console-link.kind`, a `loginAs` link kind without `mintedBy` `auth.console-link.operator`.
- `spend(consoleKind, token)` is one UPDATE on hash, console kind, unspent and unexpired, so two
  parallel spends never both win. A link of another console kind stays unspent.
- Every refused enter answers 410 `auth.link.expired` with no detail: malformed, unknown, spent,
  expired, another kind or host, an inactive user, a resolver refusal. The reason is in the cause.
  The enter spends the link before the resolver runs, so a refused link stays spent.

Log in as: an operator mints a `loginAs` link of the owner with `mintedBy`. The enter opens a
`login-as` session of the owner with the operator in `impersonator_id` (`ctx.actor.impersonatorId`),
`banner: true` and `idle_ms` of the link kind, and writes `auth.login-as.start` as the operator. The
resolver gets `actorId` and `loginAs: true` on each request, so it can check that the operator still
holds the leaf. `ConsoleSessionService.list` and `SessionService.list` leave the session out. A
link with `mintedBy` that is not `loginAs` writes `auth.console-link.spent` as the operator.

`endAccess({ tenantId, consoleKind, userId?, principalId? }, actor, { tx })` ends every live session
of the filter as `access-removed`, spends its live console links and writes
`auth.console.access-end`. A module calls it when it removes a member or turns a principal off. A
filter with neither id throws `auth.console.filter`. OAuth grants and API keys end through the
services of `api`.

## Accounts across devices

The account machinery.

| Part | Rule |
|---|---|
| Place | `placeOf` reads the edge headers of `auth.edge` only when the request came through a trusted proxy: the peer address is in `http.trustedProxies`, or `clientIp` took the address from `X-Forwarded-For`. Each value is percent and latin1 decoded; a control character or more than 100 characters drops it. `XX` is unknown, `T1` sets `tor`. |
| Devices | `DeviceService.seen(owner, report, place)` upserts the device of a user or a visitor and a device key, at most once per `devices.touchMs`, and gives `isNew`. `forget` ends the device's sessions as `device-forgotten`, revokes its trust and runs the `forgetDevice` hooks. |
| Time zone | `timezoneOf(tenant, user)`: the user setting (`POST /auth/timezone`), then the newest client report of a device, then the newest edge value of a device or a session, then `timezone.default`. |
| Visitors | `__Host-lw_visitor` (365 days). The table holds its SHA-256. `POST /auth/visitor` writes the row with the first touch. A sign-in with the cookie attaches the visitor: each `adoptVisitor` hook runs, the visitor's devices move to the user (the user's own row of a key wins), and `auth.visitor_attached` goes out. Rows with no user are purged after `visitors.retentionDays`. |
| Visitor of a sign-up | A sign-up can end in another browser than it started in. An email code and a magic link store the visitor that asked for them (`visitor_id`), and a "Continue in Telegram" token holds its own. The order is the Telegram token, the visitor of the request, then the visitor that asked. The first one with a referral wins, else the first one that exists. |
| Link tokens | Hashed one-time tokens of the kinds `connect`, `web-login`, `pwa-claim`, `visitor-sign-in`, `app-link`, `password-reset` and `invite`. A spend is one UPDATE on hash, kind, unspent and unexpired. A peek gives one answer (404 `auth.link-token.invalid`) for unknown, expired and spent. Sign-out spends the user's `pwa-claim` and `web-login` tokens. |
| Linker | `plan` reads only and gives `attach`, `nothing`, `fold` or `refuse`. `peek` and `confirm` share it, so a peek never promises what a confirm does not do. A refusal gives 409 `auth.join.refused` and spends nothing. |
| Merger | `merge(from, into, origin, actor)` writes the `auth_merges` row, then runs each fold hook in `order`, each in its own transaction with its name added to `steps_done`. The last step `core` moves identities (the keeper wins per provider, except a provider of `identities.many`, which moves every identity), devices (the keeper wins per key), live sessions with their tokens, trusted browsers, visitors and live link tokens, and makes `from` a tombstone (`merged`, `merged_into_id`). On a device that both users share, one session stays: the caller's (`sessionId`, kept in the plan for a resume), else the moved one. A failed step marks the row `failed` and throws `auth.merge.step`; `resume` runs the rest and never runs a done hook again. `canonical(id)` follows a tombstone. |
| Keeper | `decide(a, b, tieKeeper)` refuses when a hook refuses or both users hold one provider with two subjects (a provider of `identities.many` never refuses). Else the higher sum of `rank` weights keeps; a tie keeps the holder of the identity or the link. |
| Events | `auth_events` holds `sign-in`, `sign-in.failed`, `locked`, `session.ended`, `device.new`, `identity.linked`, `identity.unlinked`, `merged`, `totp.on`, `totp.off`, `recovery.used` and `password.changed`, each with the user, session, device and place, purged after `events.retentionDays`. The kernel events go through `AUTH_EVENT_SINK`: the `queue` outbox in the transaction of the change when the app has it, else the kernel event bus. The outbox takes one dot, so the names are `auth.user_created`, `auth.signed_in`, `auth.device_new`, `auth.session_ended`, `auth.identity_linked`, `auth.identity_unlinked`, `auth.account_merged` and `auth.visitor_attached`. A new user's first device sends no `auth.device_new`. |
| Multi-account | With `accounts.maxPerDevice` above 1, a sign-in of another user keeps the earlier session in `__Host-lw_accounts`, and `accounts.use` switches the acting one. With `accounts.header` set, one request can act as another signed-in account. |

### Acting account per request

`accounts.use` moves the active account of the whole browser, so a switch in one tab changes the
other tabs too. With `accounts.header` set, each request can name its acting account. Two tabs then
act as two accounts at the same time.

```ts
auth: { accounts: { maxPerDevice: 5, header: 'x-app-account' } }
```

- A request with `x-app-account: <user id>` acts as that user, through the session of that user in
  the session cookie or in `__Host-lw_accounts`. Every guard, `ctx.actor`, `rbac` check, `audit`
  row and session touch sees that user.
- No live session of that user on this browser (never signed in, signed out, expired or revoked):
  401 `auth.unauthenticated`. An empty header names no user. The request never falls back to
  another account.
- With `accounts.headerValue: 'email'`, the header names the email of the user instead, in any
  letter case: `x-app-account: ada@example.com`.
- Without the header, the active account acts.
- The header never moves the active account. `accounts.use` still does.
- Only a cookie request reads the header. A request with an `Authorization` header (a bearer
  session or an API key) ignores it. The CSRF check of `http` runs unchanged. The header is not a
  CORS-safelisted header, so a cross-site page cannot send it without a CORS preflight.
- `GET /auth/accounts` lists the pinned account first and the active account after it.
- Sign-out, revoke of the own session, forget of the own device and end-all end the sessions of
  the pinned account and leave the session cookie alone.
- An impersonation from a pinned account gets 409 `auth.account.pinned`, because it swaps the
  session cookie.

A tab pins its account with `createAuthClient({ account: { header: 'x-app-account', userId: () =>
tabUserId } })`. With `headerValue: 'email'`, `userId` gives the email. For the other calls of the
app, pass the same header in the `headers` option of `createClientFetch` of `client`.

### Continuation

`handoff.start` and `link.start` take a `continuation`: a JSON object of at most 1024 bytes, such as
the page to open next. The claim, the confirm and the poll answer it, and the fold hooks of a merge
get it. A larger one gives 400 `auth.input.invalid`. So does one for a link that ends in the same
browser, and one for the target `pwa` of a visitor. The token row and `auth_visitors.pending_continuation`
hold it, and a finished merge keeps no copy.

The server does not read it. The person who opens the link can be another one than its starter, so
check the data before use, never redirect to it unchecked, and put no secret in it.

### Merge hooks

A module registers one `AccountFoldHook` at boot: `app.get(AUTH_FOLD_HOOKS).register(hook)`.

| Field | Rule |
|---|---|
| `module`, `order` | One hook per module (a second one throws `auth.fold.duplicate`). Lower `order` runs first: money and ledgers first. |
| `refuse({ db, tenantId, from, into })` | A reason code, or null. It reads only. |
| `rank({ db, tenantId, userId })` | A keeper weight, or null. It reads only. |
| `fold({ tx, tenantId, from, into, origin, now, mergeId, continuation? })` | Moves or merges the module's rows. Safe to run twice. `continuation` is the data of the link start ([Continuation](#continuation)); the types of `auth` hold it. |
| `adoptVisitor({ tx, tenantId, visitorId, userId, now })` | Optional: re-keys the rows of a visitor at sign-in. |
| `forgetDevice({ tx, tenantId, deviceId, userId, now })` | Optional: drops the rows bound to a forgotten device. |

`auth` registers the `rbac` hook (`order` 50): the role grants of both users as a union. Test a
hook with `foldTwice(hook, { db, tenantId, from, into, read })` of `@launchwrighthq/auth/testing`:
`once` and `twice` must be equal. `recordingFoldHook(module, order, opts)` records each call.

The contract and the token live in `db`: `AccountFoldHook<Tx>`, `FoldHookRegistry` and
token `ACCOUNT_FOLD_HOOKS`, which is `AUTH_FOLD_HOOKS`. A module that cannot depend on `auth`
registers in `boot()` when the app has the token:
`if (app.has(ACCOUNT_FOLD_HOOKS)) app.get(ACCOUNT_FOLD_HOOKS).register(hook)`. It tests with the
same helpers of `@launchwrighthq/db/testing`. `payments` (`order` 10) and `telegram`
(`order` 40) register their hooks this way.

## User data export and erasure

`USER_DATA_SERVICE` (`UserDataService`) exports and erases one user across every module, through
the `personal` and soft delete markers of `db`. A table holds user rows in a `user_id` column, in a
column with a foreign key to `auth_users`, or as the `auth_users` row. `eraseUser(userId)` runs in
one transaction: it reads the emails of the user (the email of the user and of each identity,
and the subject of an `email` identity), wipes the personal columns of those rows, soft-deletes
the rows of each soft-delete table, and runs each hook of `AUTH_USER_DATA_HOOKS` (token
`USER_DATA` of `db`) with the emails in `emails`. A hook reads them to reach rows keyed by an
address, such as the outbox rows of `mail`. The `auth` hook deletes the sessions and trusted
browsers and the magic links and email codes sent to the user's emails, sets the places of the
devices and the security events to `{}`, and sets the status `erased`. Its export gives the magic
links and the email codes without their hashes. The `audit` hook replaces the actor id of
each audit row with `erasedActor(userId)`, and clears `ip` and the `place` key of `before` and
`after` in the rows of requests that the user sent. `notify`, `telegram` and `mail` bind their own
hooks.
The personal columns of `auth` are the email, the display name and the time zone of a user, the
subject, the email and the secret of an identity, and the user agent, the name and the time zone
of a device. `exportUser` gives the rows by physical table name (the name under the table map)
without the columns that end in `secret`, `hash` or `password`. The erase report uses the same
names.
The export, the erasure and the restore run as the tenant of the user, their hooks too, so they
reach the project tables with `tenant: true`.
`restoreUser` undoes the soft delete within `db.softDelete.graceDays`. Job `auth.erasure_purge`
(daily, 03:47) hard-deletes the rows and the erased users of every tenant past the grace period. The commands are
`lw auth user export|erase|restore <user id>`. `auth.user.missing` names an unknown user.
An account that was merged into the user belongs to the same person. The export gives its rows, the
erasure wipes them and runs each hook for it too (with no emails), and the purge deletes it. A restore
keeps it `merged`. An export hook gets the kept user only.
The purge and a hard erasure also delete the `auth_visitors` rows of the user, so the next person on
that browser gets no first touch and no referral of the erased user. A device of another user on that
browser stays.
`eraseUser(userId, { hard: true })` has no grace period. After the wipe and the hooks, the same
transaction deletes the user's rows of each soft-delete table and the `auth_users` row, with the rows
that cascade from it. A row counts as the user's with any foreign key to the user, so a hard erasure
also deletes a row of another owner that names the user, for example as its assignee. The report then holds `deleted`, the row counts by physical table name. A
product table with neither marker belongs to a hook of `AUTH_USER_DATA_HOOKS`, which deletes its rows
in the given `tx`. A failed hook, or a row that still references the user, rolls everything back.

Event `auth.device_new` carries the place of the sign-in (address, user agent, time zone) in its
`queue_outbox` payload. Erasure does not change that row. The relay of `queue` delivers it within
seconds, and job `queue.retention` deletes it `queue.retention.outboxMs` (7 days) after its
delivery or its death. With `queue.outbox.relay` or `queue.retention.enabled` off, it stays longer.

## Guards

`authProvider` adds two guards to `HTTP_GUARDS`, after the guards of earlier providers:

- `sessionGuard` for `auth: 'session'`. It sets `ctx.actor` to `{ id, userId, tenantId,
  via: 'session', impersonatorId?, sessionId, kind, banner, pinned?, audience }`. Only a session
  of the audience of the route counts. A route whose `auth` is only
  `session` gets 401 `auth.unauthenticated` without a live session. For a list such as
  `['session', 'api-key']` it only sets the actor; the guard of the other method must refuse a
  request without an actor. A session of another tenant than the request scope does not count.
  Without a bound tenant, the guard binds the session's tenant as `TENANT_SCOPE` and as the ambient
  tenant of the request.
- `permissionGuard` for `permission`: `requirePermission` of `rbac` on that actor.

## Second factor

- `POST /auth/totp/enroll` gives a base32 secret and an `otpauth://` URI. The secret is sealed by
  `SEALED_BOX` with the AAD `auth_totp:<user id>` (`TOTP_AAD_TEMPLATE`, the `--aad` of `lw secrets reseal`).
- The first good code at `POST /auth/totp/verify` turns TOTP on and gives 10 recovery codes once.
  They are stored as SHA-256 of their normal form.
- TOTP is RFC 6238: SHA-1, 6 digits, 30 seconds, one step of drift each way. The last used step
  is stored, so a code never works twice.
- With the second factor on, a sign-in gives the `__Host-lw_2fa` cookie (signed, 5 minutes)
  instead of a session. `POST /auth/totp/verify` with `code` or `recoveryCode` ends it. Five
  attempts per user in 5 minutes; the limit writes `locked`, a wrong code `sign-in.failed`.
  `trust: true` sets `__Host-lw_trusted` (signed, 30 days, bound to the device), and that browser
  skips the code for that user.
- The check goes through the `SecondFactorDriver` of `secondFactor.default`:
  `enabled(userId)` and `verify(userId, { code } | { recoveryCode })`, which uses the proof up. The
  built-in `totp` driver reads the tables above; a project keeps the factor in its own store with
  its own driver. Every driver runs `secondFactorContract`. The proof of a step-up can also carry
  `password`, for a store that checks the code only together with the password.
- Step-up: `password.change`, `totp.disable` and `identities.unlink` call
  `requireStepUp`. A user with the factor on sends the code in `x-second-factor`. Without it the
  answer is 403 `auth.step-up.required` with `x-lw-step-up: <driver>`, for a client modal; a wrong
  code gives 403 `auth.step-up.invalid`. A passed step-up holds for `secondFactor.stepUpMs`.
- A project route calls `requireStepUp(ctx, actor, deps, opts)` with more options. Each is off by
  default.

  | Option | Effect |
  |---|---|
  | `proof(ctx)` | Reads more of the proof, such as `{ password }` from another header. The driver gets it with the code. Null gives `auth.step-up.required`. |
  | `fields` | More fields of the `auth.step-up.required` body, such as `{ password: true }`. |
  | `limit` | A rate such as `5/1h` of the attempts per user that carry a code. Past it: 429 `auth.rate.limited` with `Retry-After`, and `locked`. The bucket is `step-up.user`. |

## Passwords and invites

- The `password` method reads its own `scrypt$N$r$p$<salt>$<hash>` and the legacy
  `scrypt$<hex salt>$<hex hash>` (Node default cost). A good sign-in with a legacy hash
  stores a new hash in the current layout.
- `POST /auth/password/reset` `{ email }` always answers 202. For an active account with the
  email, it mints a `password-reset` token and mails the link. `POST /auth/password/reset/confirm`
  `{ token, password }` sets the password and ends every session as `password-reset`. A spent,
  expired or unknown token gives 410 `auth.reset.invalid`. When another user holds the password
  identity of that email, it gives 409 `auth.identity.taken` and does not spend the token. A merge
  can leave that state: the keeper takes the password identity of the merged user and can sign in
  with either address. An operator frees the address with an unlink of `password` from the keeper.
  With `passwordReset: false`, both
  routes answer 404 `auth.password-reset.off`.
- `POST /auth/password/change` `{ password }` asks for the step-up, sets the password and ends
  the other sessions as `password-changed`.
- An invite is an `invite` link token with the email and an optional role. The console makes it
  (`auth.invite`) and the mail carries the link. `GET /auth/invites/peek` gives the masked email.
  `POST /auth/invites/accept` `{ token }` needs a session of the invited email (else 409
  `auth.invite.email`) and assigns the role in the tenant. With `invites: false`, the invite call
  and the console invite answer 404 `auth.invite.off`.
- The inviter must hold every leaf of the invited role (`RbacService.assignCheck`), at the invite
  and again at the accept. Else 403 `auth.invite.not-held`, so an invite never grants more than the
  inviter holds. The audit row `auth.invite.assign` names the inviter as the actor.

## Impersonation

`impersonate(actor, userId, place)`:

- needs `auth.impersonate`;
- refuses an actor in an impersonation (403 `auth.impersonate.nested`);
- refuses a target who holds a leaf that the actor does not hold (403 `auth.impersonate.escalation`,
  whose message marks a leaf `(global)` or `(another tenant)` and names no tenant),
  compared per scope: global, the actor's tenant and each tenant where the target has a role;
- opens a session of kind `impersonation` with the real user in `impersonator_id`, the idle TTL
  `impersonation.idleMs`, `banner: true` and the audience of the actor's session;
- writes `auth.impersonate.start` as the real user.

A request that the account header pinned to another account gets 409 `auth.account.pinned`.

During the impersonation, `ctx.actor.impersonatorId` is the real user, so every `audit` row
stores both users. The route keeps the real session token in `__Host-lw_origin`.
`POST /auth/impersonate/stop` revokes the impersonation session, writes
`auth.impersonate.stop`, and puts the real session back.

## Routes

`authRoutes(app)` gives the table with config `auth.routes` applied.
`authRoutes(app, { audience, prefix })` gives it for one session audience under its own prefix.

`auth.routes.options` sets the limits of a route by id, for each mount of the table:

```ts
auth: { routes: { options: { 'session.current': { admission: 'critical' }, 'otp.request': { rateLimit: '30/min', bodyLimit: '4kb' } } } },
```

The keys are `admission`, `rateLimit` (a rate or a `ratelimit` policy), `bodyLimit` and `timeout`, as on
a route of `http`. Another key, such as `auth`, fails boot, so the auth of a route stays. An unknown
id throws `http.route.unknown`. The `perEmail` and `perIp` rates of the methods count beside the rate
of the route. The class `critical` has no cap, and admission runs before the session check. Give a
public route in that class a `rateLimit`.

Prefix `/auth`:

| Id | Route | Auth |
|---|---|---|
| `options` | `GET /options` | none: `{ default, methods, redirects }` for the sign-in screens, `password: { names: true }` with `nameDomain`, and `idTokenOnly` with the methods that have no redirect to start |
| `magic-link.request` | `POST /magic-link` `{ email }` | none, always 202 |
| `magic-link.csrf` | `GET /link-csrf` | none: `{ csrf }` and the cookie of the confirm page |
| `magic-link.consume` | `GET /magic-link/:token` | none, 200 confirm page |
| `magic-link.confirm` | `POST /magic-link/:token` `token, csrf` | none, 303, or JSON with `next` for `Accept: application/json` |
| `otp.request`, `otp.verify` | `POST /otp`, `POST /otp/verify` | none |
| `password.sign-in` | `POST /password` | none |
| `telegram.initdata` | `POST /telegram/initdata` `{ initData, bot? }` | none |
| `oidc.start`, `oidc.callback` | `GET /oidc/:method/start`, `GET /oidc/:method/callback` | none, 302 and 303 |
| `oidc.id-token` | `POST /oidc/:method/id-token` `{ idToken, nonce? }` | none |
| `device.sign-in` | `POST /device` `{ secret }` | none |
| `totp.verify` | `POST /totp/verify` | the second-factor cookie, or a session |
| `session.current`, `sessions.list` | `GET /session`, `GET /sessions` | session |
| `sessions.revoke`, `sign-out` | `POST /sessions/:id/revoke`, `POST /sign-out` | session |
| `sessions.revoke-others` | `POST /sessions/revoke-others` | session: `{ revoked }`, every live session of the user but this one |
| `totp.enroll` | `POST /totp/enroll` | session |
| `totp.recovery-codes` | `POST /totp/recovery-codes` `{ code }` | session: 10 new recovery codes after a good TOTP code |
| `impersonate.start`, `impersonate.stop` | `POST /impersonate` `{ userId }`, `POST /impersonate/stop` | session; start also `auth.impersonate` |
| `password.reset.request`, `password.reset.confirm` | `POST /password/reset` `{ email }`, `POST /password/reset/confirm` `{ token, password }` | none |
| `devices.seen` | `POST /devices/seen` `{ deviceKey, surface, timezone?, locale?, appVersion?, tgPlatform? }` | none: the user's device with a session, else the visitor's; `{ deviceId, isNew }`. With no `appVersion` in the body, the version of a valid `x-lw-client` header (`ios/1.4.0/1842-a1b2c3d` gives `1.4.0`); a malformed header is ignored |
| `link.peek` | `GET /link/peek?token=` | none or session: `{ action, reason?, target }` with a masked email |
| `handoff.start` | `POST /handoff` `{ target, continuation? }` (`web`, `telegram`, `pwa`, `app`) | session, or a visitor for `telegram` and `pwa`: `{ url }` |
| `handoff.claim` | `POST /handoff/claim` `{ token }` | none: spends a `web-login` or `pwa-claim` token of the audience of the route and opens a session here; the answer holds the `continuation` |
| `handoff.wait` | `GET /handoff/wait` | the visitor cookie: the session after a Telegram confirm of the audience of the route, else `{ waiting: true }`; the answer holds the `continuation` |
| `visitor.touch`, `visitor.claim` | `POST /visitor` `{ surface?, channel?, utm?, referrer?, clickId?, landing?, initData?, bot? }` (the server reads the user agent and a same-origin `Referer` path; `initData` needs the `telegram-initdata` method, and `bot` names the bot of the launch as for the sign-in), `POST /visitor/claim` `{ claim }` | none |
| `invites.peek` | `GET /invites/peek?token=` | none |
| `sessions.end-all` | `POST /sessions/end-all` | session: ends every session, this one too |
| `devices.list` | `GET /devices` | session: the devices with their sessions, the sessions of no device, and `timezone` |
| `devices.rename`, `devices.forget` | `POST /devices/:id/rename` `{ name }`, `POST /devices/:id/forget` | session |
| `timezone.set` | `POST /timezone` `{ timezone }` | session; null clears it |
| `identities.list`, `identities.unlink` | `GET /identities`, `POST /identities/:provider/unlink` | session; unlink asks for the step-up and never removes the last identity (409 `auth.identity.last`) |
| `link.start` | `POST /link/:method/start` `{ continuation? }` | session: `{ redirect }` for an OIDC method, `{ sent }` for a code method, `{ url }` for `telegram` and `app`, which alone take a `continuation`; 409 `auth.identity.provider` for a provider that the user holds |
| `link.confirm` | `POST /link/confirm` `{ token }` or `{ method, input }` | session: `{ action }` of `linked`, `nothing`, `merged`, `switched` or `handed-off`, and the `continuation` of the token |
| `accounts.list`, `accounts.use`, `accounts.sign-out` | `GET /accounts`, `POST /accounts/:userId/use`, `POST /accounts/:userId/sign-out` | session; 404 `auth.accounts.off` while `maxPerDevice` is 1 |
| `activity.list` | `GET /activity?limit&before` | session: the user's own `auth_events` and `timezone` |
| `password.change` | `POST /password/change` `{ password }` | session and step-up |
| `invites.accept` | `POST /invites/accept` `{ token }` | session |
| `totp.disable` | `POST /totp/disable` | session and step-up |

No end-user answer carries a provider subject, such as a Telegram id or a Google `sub`. The
session list adds `deviceId`, `surface` and `lastPlace`, and its `timezone`. `GET /oidc/:method/start?link=1`
with a session links the identity to the session user at the callback, then redirects with
`?linked=<action>`.

### Magic link confirm

A mail scanner opens the links in a message, so a GET never spends a link.

- `GET /magic-link/:token` gives a small HTML page with one form. It does not read the link, so
  the page is the same for a valid and an invalid token. The page loads nothing from another
  origin. Its headers are `Cache-Control: no-store`, `Referrer-Policy: no-referrer`,
  `X-Robots-Tag: noindex, nofollow` and a CSP with `default-src 'none'`, a hash for the inline
  style, `form-action 'self'`, `base-uri 'none'` and `frame-ancestors 'none'`. An absolute
  `redirects.*` target adds its origin to `form-action`, because that rule also applies to the 303.
- The page sets `__Host-lw_link` (`HttpOnly`, `SameSite=Strict`, 1 hour) with a random CSRF value.
  A live cookie is kept, so two open links both work.
- The form POSTs `token` and `csrf` to the same path. The route has its own CSRF check, so
  the `http` CSRF header is off on it. A `csrf` field that is not the cookie value gives 403
  `auth.csrf.invalid` and leaves the link unused. Else the POST spends the link (one use,
  15 minutes), sets the session cookie and gives 303. A used link gives 410 `auth.link.used`, a late
  one 410 `auth.link.expired`, an unknown one 401.
- A client page can replace the confirm page. `GET /link-csrf` sets the same cookie and gives
  `{ csrf }`. A POST with `Accept: application/json` gives the JSON outcome with `next`, the target
  of the 303, instead of the 303.

## Sign-in screens

The `ui` submodule gives the sign-in screens for Solid and React. They use the `ui` kit and
the `--lw-*` tokens, and they import nothing from the kernel or the server.

| Import | Content |
|---|---|
| `@launchwrighthq/auth/ui` | `createAuthClient`, `AuthClient`, `AuthUiError`, the English catalog `AUTH_MESSAGES_EN`, `catalogTranslator`, `qrSvg` and the shared screen logic |
| `@launchwrighthq/auth/ui/solid` | the same, and the Solid screens. Compile them with `vite-plugin-solid`. |
| `@launchwrighthq/auth/ui/react` | the same, and the React 19 screens |
| `@launchwrighthq/auth/ui/auth.css` | the layout of the screens on the `--lw-*` variables |

| Screen | Client calls | Does |
|---|---|---|
| `SignIn` | `options`, `requestMagicLink`, `requestCode`, `verifyCode`, `signInWithPassword`, `oidcStartUrl` | The email field sends a magic link or a 6-digit code, per `methods.default`. It shows the password form and the Google and Telegram links when those methods are on. The code step is `CodeEntry`. |
| `CodeEntry` | `requestCode`, `verifyCode` | Six inputs: a digit moves the focus on, Backspace goes back, a paste or an autofill fills all six. A full code is sent at once. Resend waits for a countdown. A wrong code clears the inputs; an expired or locked code closes them until a new code comes. |
| `MagicLinkConfirm` | `linkCsrf`, `confirmMagicLink` | The button takes the CSRF value and POSTs the token. A used, expired or unknown link shows its error and a link to sign in again. |
| `TotpSetup` | `enrollTotp`, `confirmTotp` | The QR code of the `otpauth://` URI (`qrcode-generator`, drawn as one SVG path), the secret in groups of four, a code to confirm, then the recovery codes. |
| `TotpChallenge` | `challengeTotp` | The code after the first factor, "trust this browser for 30 days", and a recovery code instead. An expired step links to the sign-in page. |
| `RecoveryCodes` | `regenerateRecoveryCodes` | Shows the codes once, with copy, download and "I saved the codes" before Done. New codes need a TOTP code in a dialog. |
| `Sessions` | `sessions`, `revokeSession`, `revokeOtherSessions` | The live sessions with device, address, city, country, the time zone of each session and the last activity in the user's time zone. Revoke one, or all others after a confirmation. |
| `ImpersonationBanner` | `currentSession`, `stopImpersonation` | A banner while an operator acts as a user, with Stop. Nothing for another session. |
| `Devices` | `devices`, `renameDevice`, `forgetDevice`, `endAllSessions`, `revokeSession` | The devices with their sessions (grouped by device), the time zone of each device and session, the last place and the last activity in the user's time zone. Rename, forget another device after a confirmation, sign out one session of another device, or sign out everywhere. |
| `ConnectedAccounts` | `identities`, `unlink`, `startLink` | The linked providers with their email. Remove one (never the last; the step-up code goes in a dialog), or connect a provider of the `connect` prop. |
| `LinkConfirm` | `peekLink`, `confirmLink` | What a link token joins, with the masked target account, then Confirm. |
| `AccountSwitcher` | `accounts`, `useAccount` | The signed-in accounts of this browser when several accounts are on; switch to another. |
| `SecurityActivity` | `activity` | The user's own `auth_events` with the kind, the time in the user's time zone (from the answer, or the `timezone` prop) and the place. |
| `PasswordReset`, `PasswordResetConfirm` | `requestPasswordReset`, `confirmPasswordReset` | Ask for a reset link (the answer never tells whether the account exists), then set a new password from the link. |
| `InviteAccept` | `peekInvite`, `acceptInvite` | The masked invited email and Accept. |

`AuthClient` also has `startHandoff(target)`, `claimHandoff(token)`, `waitHandoff()`,
`touchVisitor(touch?)`, `claimVisitor(claim)`, `setTimezone(zone | null)`, `signOutAccount(userId)`,
`signOut()`, `changePassword(password, code?)`, `disableTotp(code?)` and
`signInWithIdToken(method, idToken)`. `confirmLink` takes a link token, or `{ method, input }` with the
proof of a method, such as the code after `startLink('email-otp', { email })`. `sessions()` gives `{ sessions, timezone }` and `activity()` gives
`{ events, timezone }`, so the screens show times in the user's zone. The `client` module sends `devices.seen` and
`telegram.initdata`. Times show as
`formatWhen(iso, timezone, locale)`: the date and time in the zone, then the zone name.

- Each screen takes `client`, the part of `AuthClient` that it calls, so a test passes a fake.
  `createAuthClient({ fetch, baseUrl, prefix })` calls the routes above. Pass `createClientFetch()`
  of `@launchwrighthq/client` as `fetch`, so each call sends the CSRF header of `http`.
- Each screen takes `t`, the `t` of a page of `@launchwrighthq/client`. The keys are in the
  namespace `auth`, so a page exports `namespaces = ['auth']`. Without `t`, the screen uses the
  English catalog. A refusal shows the message of its `auth.*` code.
- Errors are in a `role="alert"` region that stays in the page; status text is in a `role="status"`
  region. Each field has a label, and each code input the label "Digit N of 6". A new step moves
  the focus to its heading or to its first input. A busy screen has `aria-busy` and a busy button.
- A 429 shows the seconds of `Retry-After`. A network failure and a failed load show a retry.
- After a sign-in, a screen calls `onSignedIn(result)`. Without it, the browser goes to `next` of
  the answer, else to `redirects.afterSignIn` or `redirects.secondFactor` of `GET /options`.

`lw add auth` writes these stubs into the project. A file that the project changed stays. The
pages match the client kind of the project: React pages (`stubs/@react/`, on
`@launchwrighthq/auth/ui/react` and `@launchwrighthq/client/react`) when `apps/client/package.json`
depends on `react`, else Solid pages (`stubs/@solid/`). `lw remove auth` removes the pages of the
same kind when the project did not change them.

| Stub | Route to add |
|---|---|
| `locales/en/auth.json` | none: the English catalog for `lw i18n translate` |
| `apps/client/src/auth/client.mts` | none: the shared `authClient` |
| `apps/client/src/pages/auth/sign-in.page.tsx` | `g.page('/sign-in', 'auth/sign-in')` |
| `apps/client/src/pages/auth/two-factor.page.tsx` | `g.page('/two-factor', 'auth/two-factor')`, with `auth.redirects.secondFactor: '/two-factor'` |
| `apps/client/src/pages/auth/magic-link.page.tsx` | `g.page('/auth/magic-link/:token', 'auth/magic-link')`, with `auth.routes.disable: ['magic-link.consume']` |
| `apps/client/src/pages/auth/security.page.tsx` | `g.page('/security', 'auth/security')` in a group with `auth: 'session'` |

Put `ImpersonationBanner` in the layout of the pages.

```tsx
import { createClientFetch } from '@launchwrighthq/client';
import type { PageProps } from '@launchwrighthq/client/solid';
import { createAuthClient, SignIn } from '@launchwrighthq/auth/ui/solid';
import '@launchwrighthq/auth/ui/auth.css';

const client = createAuthClient({ fetch: createClientFetch() });
export default (props: PageProps) => <SignIn client={client} t={props.t} />;
```

## Console

`@launchwrighthq/auth/console` gives the extension `authConsole` and the wire types `UserView`,
`UserDetailView`, `IdentityView`, `SessionView` and `StopImpersonationView` (each with its zod
`...Schema`). The extension registers the leaf `users.read`. The other leaves come from
`authProvider`.

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.auth.users.list` | GET | `/v1/console/users` | `users.read` |
| `console.auth.users.get` | GET | `/v1/console/users/:id` | `users.read` |
| `console.auth.sessions.list` | GET | `/v1/console/sessions` | `console.enter` |
| `console.auth.sessions.revoke` | POST | `/v1/console/sessions/:id/revoke` | `console.enter` |
| `console.auth.impersonate.start` | POST | `/v1/console/impersonate` | `auth.impersonate` |
| `console.auth.impersonate.stop` | POST | `/v1/console/impersonate/stop` | none |
| `console.auth.users.devices` | GET | `/v1/console/users/:id/devices` | `users.read` |
| `console.auth.users.events` | GET | `/v1/console/users/:id/events` | `users.read` |
| `console.auth.users.sign-out` | POST | `/v1/console/users/:id/sign-out` | `auth.revoke` |
| `console.auth.users.merge` | POST | `/v1/console/users/merge` `{ from, into, dryRun, reason? }` | `auth.merge` |
| `console.auth.merges.list`, `console.auth.merges.get` | GET | `/v1/console/merges`, `/v1/console/merges/:id` | `auth.merge` |
| `console.auth.merges.resume` | POST | `/v1/console/merges/:id/resume` `{ reason? }` | `auth.merge` |
| `console.auth.identities.unlink` | POST | `/v1/console/identities/:id/unlink` `{ reason? }` | `auth.identities.write` |
| `console.auth.invites.list`, `console.auth.invites.create` | GET, POST | `/v1/console/invites` `{ email, roleId? }` (a uuid or `OWNER_ROLE_ID`) | `auth.invite` |
| `console.auth.invites.revoke` | POST | `/v1/console/invites/:id/revoke` | `auth.invite` |

- Sign-out ends every session of the user with reason `operator`, by the rule of `endAll`.
- Merge with `dryRun` gives the plan of `AccountMerger.decide` (weights, hooks or the refusal) and
  writes nothing. Without it, the merge runs `from` into `into`, as the operator chose. A hook or
  provider refusal gives 409 `auth.merge.refused`.
- A merge, a resume and an unlink write an `audit` row (`auth.merge`, `auth.merge.resume`,
  `auth.identity.unlink`) with the operator and the `reason` when the operator gives one.

- The lists give `{ rows, total }` with `page` and `pageSize` (default 25, max 200). Each read is
  filtered to the tenant of the actor.
- The user list is newest first. `q` matches a part of the email, or the whole id
  (`UserRepository.page`).
- The user detail adds the identities (without the password hash) and a sessions summary:
  `{ live, lastSeenAt }`. A user of another tenant gives 404 `auth.user.unknown`.
- The session list follows the rule of `auth.revoke` (`SessionService.listFor`). An operator
  without `auth.revoke` sees only their own live sessions, and a `userId` filter for another user
  gives an empty page. With `auth.revoke`, the operator sees every live session of the tenant.
  The list is last active first.
- Revoke calls `SessionService.revoke`: the operator's own session, or any session of the tenant
  with `auth.revoke`. Else, and for a session of another tenant, it gives 404
  `auth.session.unknown`. A revoke of the request's session also clears the session cookie.
- Start calls `AuthService.impersonate` and sets the cookies as `POST /auth/impersonate` does
  (`impersonationCookies`). It needs a browser session: another actor gets 403
  `auth.impersonate.session`.
- Stop calls `AuthService.stopImpersonation` through `endImpersonation`, the handler of
  `POST /auth/impersonate/stop`. It has no leaf, because the actor is the impersonated user. It
  reads the session cookie: no live session gives 401, a session that is not an impersonation 409.
- The services write the audit rows (`auth.session.revoke`, `auth.impersonate.start`,
  `auth.impersonate.stop`), so the endpoints write no second row.

```ts
consoleRoutes(app, { extensions: [authConsole] });
```

## Example

```ts
import { auditProvider } from '@launchwrighthq/audit';
import { AUTH, authProvider, authRoutes } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { buildHonoApp, entries } from '@launchwrighthq/http';
import { createApp } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { rbacProvider } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';

const app = createApp({
  providers: [dbProvider, rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, authProvider],
  config: {
    db: { url, defaultTenant: true },
    secrets: { drivers: { file: { path: '.env.local' } }, sealed: { key: fieldKey, indexKey: fieldIndexKey } },
    mail: { default: 'resend', from: 'App <noreply@example.com>', drivers: { resend: { apiKey } } },
    cache: { default: 'redis', drivers: { redis: { url: redisUrl } } },
    auth: {
      secret: authSecret,
      baseUrl: 'https://app.example.com',
      methods: { default: 'magic-link', drivers: { 'magic-link': {}, 'telegram-initdata': { botToken } } },
    },
  },
});
await app.boot();
entries.node(buildHonoApp(app, [projectRoutes, authRoutes(app)]), 3000);

// A seed sets a password as the system actor.
await app.get(AUTH).setPassword({ userId: 'seed', tenantId, via: 'system' }, userId, 'a long password');
```

## Python

The Python package is the verify surface of auth: `verify_session` and `verify_api_key`, and
nothing else. TS owns every write. A Python process that must change a user sends a job or an
event to the TS app.

```py
from launchwright.auth import verify_api_key, verify_session
from launchwright.db import create_engine, session

engine = create_engine(url)
async with session(engine) as s:
    actor = await verify_session(s, cookie_token)                     # Actor | None
    holder = await verify_session(s, header_token, transport="bearer")
    caller = await verify_api_key(s, bearer_key)                       # actor with key_id | None
```

- `verify_session(session, token, *, transport="cookie", audience="default", config=None, tables=None, idle_ms=None, impersonation_idle_ms=None, now=None)`
  has the rules of the TS `verify`, but it never writes `last_seen_at`. A `bearer` session counts
  only with `transport="bearer"`. A session counts only in its own `audience`. The caller reads
  the token from `Authorization: Session <token>` or from the cookie.
- `config` is the `auth` config section. It gives the `idleMs` and `totpRequired` of the audience
  and `impersonation.idleMs`. An audience other than `default` needs it (else
  `auth.sessions.config`), and an audience that it does not hold raises `auth.audience.unknown`.
- With `totpRequired`, a user session of a user without a confirmed row in the `totp` table raises
  `auth.totp.required`, as the TS session guard answers 403. An impersonation is not checked.
  Python does not read `totp.requiredFor` or a project second-factor driver.
- `tables` is the `db.tables.auth` map (table key to physical name), else `auth_<key>`. An
  unknown key raises `auth.tables.unknown`.
- `idle_ms` and `impersonation_idle_ms` override the config. Without both, the defaults are those
  of TS: 7 days and 30 minutes. A value of 0 or less raises `auth.sessions.idle`.
- The actor is the `Actor` of `launchwright.kernel`: `user_id`, `tenant_id`, `via='session'`
  and `impersonator_id`.
- `verify_api_key(session, key, *, table="api_keys", now=None)` has the rules of the TS
  `ApiKeyService.verify` of `api`, but it never writes `last_used_at`. It finds the row by the
  `lw_` prefix and compares the SHA-256 hex of the key with `safe_equal`. A malformed, unknown,
  revoked or expired key gives None.
- `table` is `db.tables.api.keys` of the config. The actor is an `Actor` with `via='api-key'`,
  `scopes` (a tuple of leaves) and `key_id`.

## Tests

```bash
pnpm --filter @launchwrighthq/auth test
pnpm lw-test auth
```

- `ts/tests/contract/method.test.mts` runs the method contract on every method. The OIDC
  methods run against `ts/tests/support/oidc-emulator.mts`, which signs tokens with a key made per
  run and answers the token endpoint with the shape of `fixtures/oidc/google-token.json`.
- `ts/tests/unit/` runs on PGlite through the real routes. `ts/tests/unit/ui/index.test.mts`
  checks the catalog against the stub, the screen logic, the client and the QR code.
  `ts/tests/guards/ui-sources.test.mts` checks the screen keys, and that the `ui` entries import
  only `solid-js`, `react`, the `ui` kits, `intl-messageformat` and `qrcode-generator`.
- `ts/tests/support/screen-specs.mts` holds the DOM specs of every screen against a fake client.
  `ts/tests/support/e2e-specs.mts` runs the screens against the real routes through `buildHonoApp`, with the
  mail `fake` driver that captures the code: email code sign-in, TOTP setup, TOTP challenge, and
  the magic link confirm POST. `ts/tests/unit/ui/services/solid/screens.dom.test.tsx` (Solid
  Testing Library) and `ts/tests/unit/ui/services/react/screens.dom.test.tsx` (React Testing
  Library) run both on their library. They run in `ts/tests/support/jsdom-ssr.mts`, jsdom with the `ssr` transform of Vite, so the server modules load.
- `py/tests/integration/test_cross_language.py` runs `ts/tests/support/cross-writer.mts` with
  Node against the Postgres of `lw test`: TS writes sessions in eight states, and
  `verify_session` must give the same actor or None for each token. It also checks a bearer
  session.
- `py/tests/integration/services/test_api_keys.py` runs `ts/tests/support/api-key-writer.mts`
  the same way: TS creates keys through `ApiKeyService` of `api` and revokes one, and
  `verify_api_key` must give the same actor and scopes, or None for the revoked, expired, wrong
  and malformed keys.
- `ts/tests/unit/services/console-kinds.test.mts`, `console-links.test.mts` and
  `console-sessions.test.mts` cover the console kinds on PGlite through the real routes:
  registration, mint, spend once, life, kind and host refusals, the resolver 401, Log in as with its
  audit row, its hiding and its 1 hour idle end, and `endAccess`.
  `ts/tests/integration/services/console-links.test.mts` races eight spends of one link on the
  Postgres of `lw test`: exactly one wins.
- `ts/tests/contract/second-factor.test.mts` runs `secondFactorContract` on the `totp` driver and
  the fake (cases in `fixtures/contract/second-factor.cases.json`).
- The synthetic checks: "Second device" is `ts/tests/unit/http/devices.test.mts`,
  the visitor part of "Visitor to user" is `ts/tests/unit/services/visitors.test.mts` (a recording
  fold hook stands for `abtests` and `modals`), and "Merge" is
  `ts/tests/unit/services/merger.test.mts`.

## Migration from v0.1

The schema moves to `ts/src/schema/` and gains the tables `auth_visitors`, `auth_devices`,
`auth_link_tokens`, `auth_merges` and `auth_events`, and new columns on `auth_users`,
`auth_sessions` and `auth_trusted_browsers`. Every new column has a default or allows NULL, and
no column with data is dropped. A project runs `lw db diff auth_accounts` and `lw db migrate`.
Old sessions read as `cookie` sessions with no device. `countryHeader` now counts only after a
trusted proxy, so a project behind a proxy lists it in `http.trustedProxies`.

## Links

- Reference: [auth](../../docs/site/reference/modules/auth.md).
- Guide: [Authentication](../../docs/site/security/authentication.md).
