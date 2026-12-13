---
title: Partners
sources:
  - modules/partners/README.md
  - modules/partners/module.toml
  - modules/partners/ts/src/config.mts
  - modules/partners/ts/src/provider.mts
  - modules/partners/ts/src/tokens.mts
  - modules/partners/ts/src/permissions.mts
  - modules/partners/ts/src/events.mts
  - modules/partners/ts/src/routes.mts
  - modules/partners/ts/src/schema.mts
  - modules/partners/ts/src/http/console-link.mts
  - modules/partners/ts/src/services/access.mts
  - modules/partners/ts/src/services/access-hooks.mts
  - modules/partners/ts/src/services/leaves.mts
  - modules/partners/ts/src/services/members.mts
  - modules/partners/ts/src/services/partners.mts
  - modules/partners/ts/src/services/sign-in.mts
  - modules/partners/ts/src/partner/index.mts
  - modules/partners/ts/src/partner/services/kind.mts
  - modules/partners/ts/src/partner/console/pages.mts
  - modules/partners/ts/src/console/index.mts
  - modules/partners/ts/src/console/services/pages.mts
  - modules/partners/ts/src/client/index.mts
  - modules/partners/ts/src/telegram/index.mts
  - modules/partners/ts/src/telegram/services/feature.mts
synced:
  commit: dc0b0b610
  hash: sha256:55cc1b3c5b6c6dc0390bab927e2d5a3385c95b46f7b8010b544e757dcdea0f7b
---

# Partners

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Partners and Members](#partners-and-members)
  - [Leaves](#leaves)
  - [Access Hooks](#access-hooks)
- [Signing In to the Partner Console](#signing-in)
  - [Link Kinds](#link-kinds)
  - [Log In As](#log-in-as)
- [Mounting the Routes](#mounting-the-routes)
  - [Twin Routes](#twin-routes)
- [The Partner Console Bundle and Host](#bundle-and-host)
- [Operator Pages](#operator-pages)
- [Bot Commands](#bot-commands)
- [App Routes and Client Queries](#app-routes-and-client-queries)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `partners` module runs a partner program. A partner is an organisation with one owner and
members. Each member holds a set of leaves of the partner console, and the owner holds every leaf.
The partner console is the console of the `console` module, built a second time for the console
kind `partner` and served on its own host. People sign in only through one-time links. This page
gives the `podcasts` project a partner program for the networks that bring it listeners.

## Adding the Module {#adding-the-module}

The module needs `referrals`, so add both:

```bash
lw add referrals
lw add partners
```

The provider requires `db`, `rbac`, `audit`, `cache`, `auth`, `console` and `referrals`. An app
without `referrals` fails at boot with `kernel.provider.missing`. Set the host of the partner
console in the config section:

```ts
modules: {
  // ...
  partners: { host: 'partners.podcasts.example' },
},
```

| Key | Default | Meaning |
|---|---|---|
| `host` | none | The host of the partner console. Without it, a sign-in link has no address. |
| `session.cookie` | `__Host-lw_partner` | The session cookie of the partner console. |
| `session.idleMs`, `session.absoluteMs` | 7 days, 30 days | The lifetimes of a partner session. |
| `rates.enter`, `rates.mint` | `20/15m`, `5/15m` | The enter rate per address and the mint rate per rate key. |
| `defaults.switches` | all off | The switches of a new partner: `broadcasts`, `paymentsVisible`, `api`, `landingBuilder`, `bots`. |

A host equal to `console.host` fails boot with `console.kind.host`. The module adds the tables
`partners_partners` and `partners_members`, and `auth` adds `auth_console_links` and three columns
of `auth_sessions`. Run `lw db diff` for the migration, as [Migrations](../database/migrations.md)
shows. With a tenancy resolver of the `host` driver, map the partner host to its tenant in
`tenancy.resolve.drivers.host.hosts`.

## Partners and Members {#partners-and-members}

`PARTNERS` creates a partner. A slug has 2 to 31 lower-case letters, digits or `-`, and never
changes:

```ts
import { PARTNERS } from '@launchwrighthq/partners';

const network = await app.get(PARTNERS).create({ tenantId, ownerId: ada.id, slug: 'north-audio', name: 'North Audio' }, operator);
```

- One person belongs to one partner, as the owner or as a live member. A second claim answers 409
  `partners.owner.taken` or `partners.member.taken`.
- `setActive`, `rename`, `setOwner` and `remove` write an audit row each. Turning a partner off,
  removing it or moving its owner ends the console sessions and the live links of the people who
  lose it, in the same transaction.

`PARTNER_MEMBERS` adds a member with a set of leaves. The add also mints the 4 h sign-in link of the
new member, in the same transaction:

```ts
const { row, link } = await app.get(PARTNER_MEMBERS).add(network, { account: 'ben@example.com', permissions: ['members.read'] }, granter);
```

The account is an email, an app user id, a Telegram id or a Telegram handle. A removal ends the
sessions and the live links of the member at once.

### Leaves {#leaves}

The module has 21 leaves, from `overview.read` to `members.write`. A granter grants only the leaves
that it holds, else 403 `partners.leaf.not_grantable`. A product adds the leaves of its own partner
pages:

```ts
import { PARTNER_LEAVES } from '@launchwrighthq/partners';

app.get(PARTNER_LEAVES).register('episodes.read');
```

### Access Hooks {#access-hooks}

A module that keeps partner credentials, such as API keys, adds a hook to `PARTNER_ACCESS_HOOKS`.
The hook runs in the transaction of the loss:

```ts
app.get(PARTNER_ACCESS_HOOKS).add(async (tx, loss) => revokeKeysOf(tx, loss.partnerId, loss.userId));
```

`loss.userId` is null when every person of the partner loses it.

## Signing In to the Partner Console {#signing-in}

`partnersProvider` registers the console kind `partner` in `auth` and in `console`. See [Console
Kinds and Console Links](../security/authentication.md#console-kinds) for the mechanism. A link is
`https://<partners.host>/enter#t=<token>`. The resolver of the kind reads the partner and the member
again on each request: an inactive partner or a removed member gets a bare 401.

### Link Kinds {#link-kinds}

| Link kind | Minted by | Life |
|---|---|---|
| `partner_login` | `/partner_login` in the bot, `POST /v1/partners/console-link` | 5 min |
| `partner_welcome` | `/partner_add` | 4 h |
| `partner_member_invite` | a member add | 4 h |
| `partner_operator_link` | the operator's "Sign-in link" (`partners.login_as`) | 4 h |
| `partner_login_as` | the operator's "Log in as" (`partners.login_as`) | 60 s |

### Log In As {#log-in-as}

An operator with `partners.login_as` opens a partner console as its owner from the Settings tab of
the partner. The session acts as the owner and names the operator as the actor of each write. It
shows a banner, ends after 1 hour idle, and is not in the sessions list of the owner. The mint
writes `partners.login-as`, and the audit row holds no token.

## Mounting the Routes {#mounting-the-routes}

Mount the app routes, the partner console routes and the operator endpoints:

```ts
import { partnersProvider, partnersRoutes } from '@launchwrighthq/partners';
import { partnersConsole } from '@launchwrighthq/partners/console';
import { partnerConsoleRoutes } from '@launchwrighthq/partners/partner';

const providers = [/* ... */ referralsProvider, partnersProvider];
const tables = [/* ... */ partnersRoutes, ...partnerConsoleRoutes(app), consoleRoutes(app, { extensions: [partnersConsole] })];
```

Call `partnerConsoleRoutes(app)` after boot. It gives the twin routes, the routes of a partner
session (`/me`, the sessions and the preferences under `/v1/partner-console`), and the enter,
session and sign-out routes of `auth` under `/auth/console/partner`.

### Twin Routes {#twin-routes}

Each partner page reads one handler through two routes. A member reads the roster at
`GET /v1/partner-console/members` with `members.read`. An operator reads the same answer at
`GET /v1/console/partners/:slug/members` with `partners.read`. See [Twin
Routes](../basics/console-pages.md#twin-routes) for the rules.

## The Partner Console Bundle and Host {#bundle-and-host}

The partner console is a second bundle of the console app. Name the folder of the partner pages in
`console-kinds.json` beside the Vite config:

```json
{ "partner": ["/partners/ts/src/partner/"] }
```

Give the partner console its own entry, and load it by the kind flag (see [The Bundle of a
Kind](../basics/console-pages.md#the-bundle-of-a-kind)):

```tsx
// apps/console/src/partner.tsx
import { ConsoleApp } from '@launchwrighthq/console/react';
import { partnerConsoleProps } from '@launchwrighthq/partners/partner/react';
import { createRoot } from 'react-dom/client';

export function renderPartnerConsole(root: HTMLElement): void {
  createRoot(root).render(<ConsoleApp {...partnerConsoleProps()} brand="Podcasts partners" />);
}
```

Build it with `lw console build --kind partner`, and serve `dist-partner` on `partners.host`. The
build fails when the bundle holds an operator page. With `partners.host` set, the partner routes
answer only on that host, and that host answers no other route.

## Operator Pages {#operator-pages}

Add the operator pages and the Partner tab of the user page to the operator console:

```tsx
import { PARTNERS_PAGES, partnerUserTab } from '@launchwrighthq/partners/console/react';

const pages = [...(await genericPages()), ...PARTNERS_PAGES];
const userTabs = [partnerUserTab];
```

The Partners page lists the partners with a state filter and a search, and has New partner. The
page of one partner has the active switch, the Members tab through the twin routes, and Settings
with the sign-in link, Log in as and Remove.

## Bot Commands {#bot-commands}

Add the commands after boot:

```ts
import { botDeps, partnersFeature } from '@launchwrighthq/partners/telegram';

app.get(TELEGRAM_FEATURES).add(partnersFeature(botDeps(app)));
```

`/partners`, `/partner_add`, `/partner_remove`, `/partner_on`, `/partner_off` and
`/partner_status` need the bot permissions `partners.read` or `partners.write` of config
`telegram.access`. `/partner_login` answers an owner or a live member with a 5 min link, and says
nothing to anyone else.

## App Routes and Client Queries {#app-routes-and-client-queries}

The app shows a "Partner console" row to an owner or a member:

```ts
import { createPartnersClient } from '@launchwrighthq/partners/client';

const partners = createPartnersClient();
const me = await partners.me();
if (me.partnerConsole) window.location.assign((await partners.consoleLink()).url);
```

`me()` reads `GET /v1/partners/me`. `consoleLink()` posts `POST /v1/partners/console-link`, which
answers 404 `partners.partner.none` for a user of no active partner.

## Testing {#testing}

The playground test signs in a Telegram user, creates a partner for it, and spends the link of
`/partner_login` on the partner host. Spend a link in a test with a request to the partner host:

```ts
const link = await app.get(PARTNER_SIGN_IN).forUser(tenantId, ada.id);
const token = /#t=(.+)$/.exec(link.url ?? '')?.[1];
const res = await hono.request('https://partners.podcasts.example/auth/console/partner/enter', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token }),
});
expect(res.headers.getSetCookie()[0]).toMatch(/^__Host-lw_partner=/);
```

## Reference {#reference}

- [Module partners](../reference/modules/partners.md): the config keys, the tables and the routes.
- [Referrals](referrals.md): the module that `partners` needs.
- [Authentication](../security/authentication.md#console-kinds): console kinds and console links.
- [Console Pages](../basics/console-pages.md#console-kinds): twin routes, the host rule and the kind
  bundle.
