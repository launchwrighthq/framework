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
  - modules/partners/ts/src/services/links.mts
  - modules/partners/ts/src/services/facts.mts
  - modules/partners/ts/src/services/facts-hooks.mts
  - modules/partners/ts/src/services/facts-kinds.mts
  - modules/partners/ts/src/services/goals.mts
  - modules/partners/ts/src/services/goals-conditions.mts
  - modules/partners/ts/src/services/goals-evaluator.mts
  - modules/partners/ts/src/services/funnels.mts
  - modules/partners/ts/src/services/registries.mts
  - modules/partners/ts/src/services/registries-tokens.mts
  - modules/partners/ts/src/services/registries-provider.mts
  - modules/partners/ts/src/services/registries-audience.mts
  - modules/partners/ts/src/services/terms.mts
  - modules/partners/ts/src/services/ledger.mts
  - modules/partners/ts/src/services/ledger-job.mts
  - modules/partners/ts/src/services/payouts.mts
  - modules/partners/ts/src/services/payouts-setup.mts
  - modules/partners/ts/src/services/rails.mts
  - modules/partners/ts/src/services/requests.mts
  - modules/partners/ts/src/partner/console/overview-catalogue.tsx
  - modules/partners/ts/src/partner/console/overview-board.tsx
  - modules/partners/ts/src/partner/index.mts
  - modules/partners/ts/src/partner/services/kind.mts
  - modules/partners/ts/src/partner/console/pages.mts
  - modules/partners/ts/src/console/index.mts
  - modules/partners/ts/src/console/services/pages.mts
  - modules/partners/ts/src/client/index.mts
  - modules/partners/ts/src/telegram/index.mts
  - modules/partners/ts/src/telegram/services/feature.mts
synced:
  commit: 530c14a74
  hash: sha256:88fb0c4b852a2953e968baa22be2c6335787dbd5f7d9a19c8df8e5e3365c431c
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
- [Partner Links](#partner-links)
- [Facts and Goals](#facts-and-goals)
  - [Fact Kinds](#fact-kinds)
  - [Goals](#goals)
- [Product Registries](#product-registries)
- [Terms and the Ledger](#terms-and-ledger)
- [Payouts and the Request Queue](#payouts)
- [The Overview Dashboard](#dashboard)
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
kind `partner` and served on its own host. People sign in only through one-time links. A partner
shares links, earns under its payout terms when the users of its links pay or meet its goals, and
asks for payouts that an operator approves. This page gives the `podcasts` project a partner
program for the networks that bring it listeners.

## Adding the Module {#adding-the-module}

The module needs `referrals` and `approvals`, so add them first:

```bash
lw add referrals
lw add approvals
lw add partners
```

The provider requires `db`, `queue`, `rbac`, `audit`, `cache`, `auth`, `console`, `referrals` and
`approvals`. An app without one of them fails at boot with `kernel.provider.missing`. Set the host of the partner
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
| `money.minRequestMinor` | `5000` | The smallest payout request in minor units, when the terms of a partner name none. |
| `money.usualWaitHours` | `48` | The usual wait for a decision that the Settlements page shows. |
| `money.ledgerEveryMs` | `60000` | How often the ledger job runs. `null` runs no job. |
| `money.ledgerLookbackMs` | 2 days | How far back the ledger job reads payments. |

A host equal to `console.host` fails boot with `console.kind.host`. The module adds the tables
`partners_partners`, `partners_members`, `partners_links`, `partners_events`, `partners_goals`,
`partners_terms_history`, `partners_ledger` and `partners_payouts`. `approvals` adds two columns
of `approvals_requests`, and `auth` adds `auth_console_links` and three columns of
`auth_sessions`. Run `lw db diff` for the migration, as [Migrations](../database/migrations.md)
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

Call `partnerConsoleRoutes(app)` after boot. It gives the twin routes of every partner page, the
routes of a partner session (`/me`, the sessions and the preferences under `/v1/partner-console`),
and the enter, session and sign-out routes of `auth` under `/auth/console/partner`.
`partnersConsole` also gives the terms, the wallet and the request queue of the operator.

### Twin Routes {#twin-routes}

Each partner page reads one handler through two routes. A member reads the roster at
`GET /v1/partner-console/members` with `members.read`. An operator reads the same answer at
`GET /v1/console/partners/:slug/members` with `partners.read`. See [Twin
Routes](../basics/console-pages.md#twin-routes) for the rules.

## Partner Links {#partner-links}

A partner shares direct links. `PARTNER_TRACKING_LINKS` makes one, with a referral link of kind
`partner` of `referrals` in the same transaction. A partner has 100 links at most. A link can open
a content target of the product, carry an offer, ask a goal prompt, and pass on up to 13
parameters, such as `click_id`:

```ts
import { PARTNER_TRACKING_LINKS } from '@launchwrighthq/partners';

const link = await app.get(PARTNER_TRACKING_LINKS).create(network, { name: 'Show notes', target: { kind: 'podcast', key: 'p1' } }, owner);
```

The link answers with its addresses (web, Mini App and bot) and its counts in a range: opens, new
users, users who met a goal, revenue and the last event. Delete moves a link to the archive, and
restore brings it back. Delete for good refuses a link with a fact or a claim. A landing link and a
bot link answer 400 `partners.link.kind` until landings and custom bots come.

## Facts and Goals {#facts-and-goals}

A fact is one thing that a user of a partner did, in table `partners_events`. The module writes
the facts from the hooks and the events of other modules. You add no code for them:

| Fact | Written by |
|---|---|
| `link.clicked` | the capture hook of `referrals`, once per click id, else once per person and link |
| `user.registered` | the user-created hook of `auth`, for a claim through a partner link |
| `user.paid`, `user.paid_first` | the outbox event `payments.settled` |
| `user.returning` | the outbox event `auth.user_active`, on a day after the claim |
| `content.started_first`, `content.completed` | `FactHooks.content`, which the product calls |
| `goal.<number>` | the goal evaluator |

A unique key holds one fact per kind, user and subject. Two replicas that write one fact at the
same time write one row. Call `content` when a user of your product starts or finishes an item:

```ts
import { PARTNER_FACT_HOOKS } from '@launchwrighthq/partners';

await app.get(PARTNER_FACT_HOOKS).content({ tenantId, userId, event: 'completed', target: { kind: 'podcast', key: episode.showId } });
```

### Fact Kinds {#fact-kinds}

`FACT_KINDS` holds the kinds that the Events page names. A kind with `once` holds one fact per
user. Add a kind of the product, then write its facts with `PARTNER_FACTS.record`:

```ts
import { FACT_KINDS } from '@launchwrighthq/partners';

app.get(FACT_KINDS).register({ name: 'podcast.followed', label: 'Followed a show', once: true });
```

`FACT_HOOKS` runs a hook in the transaction of each new fact. The money part adds the hook that
writes the CPA line of a goal fact.

### Goals {#goals}

A partner has up to 20 goals. Each goal holds one condition of `GOAL_CONDITIONS`: `paid`,
`paid_amount`, `content_consumed`, `content_completed`, `pwa_installed`, `email_added` or
`telegram_linked`. When the condition holds for a user, the evaluator writes `goal.<number>` and
locks the goal. After the first fact, only the name changes, else 409 `partners.goal.locked`. The
first goal that a user meets confirms the pending claim of the user.

A removal runs each guard of `GOAL_GUARDS`. A guard that answers no gives 409
`partners.goal.needed`. The interval task `partners.goals` checks the users with a fact of the last
10 minutes every minute, under its leader lock, so a missed hook catches up.

## Product Registries {#product-registries}

The module has no product words. Register the entries of your product in `register()`, after
`partnersProvider`. A second entry of one name throws `partners.<registry>.duplicate`:

```ts
import { CONTENT_TARGETS, FUNNELS, OFFER_KINDS, USER_COLUMNS } from '@launchwrighthq/partners';

app.get(CONTENT_TARGETS).register({
  name: 'podcast',
  label: 'Podcast',
  search: async ({ db, tenantId }, q, limit) => findShows(db, tenantId, q, limit),
  describe: async ({ db, tenantId }, key) => showView(db, tenantId, key),
  completed: async (ctx) => completedShows(ctx),
});
app.get(OFFER_KINDS).register({ name: 'free_month', label: 'Free month', fields: z.object({ days: z.number().int().min(1).max(31) }), claim: async (c) => grantFreeDays(c) });
app.get(FUNNELS).register({ name: 'listening', label: 'Listening', steps: [{ key: 'started', label: 'Started', kinds: ['content.started_first'] }] });
app.get(USER_COLUMNS).register({ name: 'episodes', label: 'Episodes', read: async (ctx, ids) => episodeCounts(ctx, ids) });
```

| Registry | An entry gives |
|---|---|
| `CONTENT_TARGETS` | What a link opens: search, describe, and the counts of the content goal conditions. |
| `OFFER_KINDS` | An offer of a link, its fields, and the claim that gives it to the user. |
| `GOAL_CONDITIONS` | A condition of a goal, its parameters and `met`. |
| `FACT_KINDS` | A kind of fact with its label. |
| `FUNNELS` | The steps of a funnel of the Overview, each a set of fact kinds. |
| `USER_COLUMNS` | A column of the Users page. |
| `PAYMENT_LABELS` | The name of a payment on the Payments page, such as the name of the thing sold. |

With `audience` installed, boot adds the Partner source rule of the audience page. It classifies a
user who came through a partner link as `partner`.

## Terms and the Ledger {#terms-and-ledger}

The terms of a partner set its payout model: `off`, `share` (a share of each payment in basis
points) or `cpa` (a price per goal). An operator sets them on the Terms tab, or you set them with
`PARTNER_TERMS`. Each change writes a dated version with the actor and the reason:

```ts
import { PARTNER_TERMS } from '@launchwrighthq/partners';

await app.get(PARTNER_TERMS).set(network, { model: 'cpa', cpaRule: 'each', goalPrices: { '1': 2500 }, cpaHoldDays: 0, currency: 'USD' }, operator, { reason: 'Launch deal' });
```

The ledger holds signed amounts in minor units of the terms currency. A line is never changed or
deleted. Each line uses the terms version in force when the payment or the goal happened, so a
change of terms never moves a past line:

| Line | Written by | Available |
|---|---|---|
| `share` | `payments.settled` of a user of the partner | after `payoutDays` (7 or more) |
| `refund` | `payments.refunded` in full, or `payments.disputed` lost | at once |
| `cpa` | a goal fact, under `cpaRule` (`each`, `first` or `highest`) | after `cpaHoldDays` |
| `settlement`, `settlement_return` | a payout request, and its rejection | at once |

The balance is the sum of the lines. A line before its date counts as pending. A unique key stops
a second line of one payment or goal. The interval task `partners.ledger` runs every minute under
its leader lock and writes the lines that a lost event missed. It reads `PARTNER_PAYMENT_FEED`,
which your app binds from the tables of `payments`. Without the binding, the task does nothing.

## Payouts and the Request Queue {#payouts}

A partner asks for a payout on the Settlements page. The request takes the whole available
balance, at or above the minimum, to the wallet of the terms. One transaction writes the payout
row, a negative `settlement` line and the request `partners.payout` of `APPROVALS`. A partner has
one open request at most.

The operator reviews the request on the Partner requests page (`/partner-requests`), with
`approvals.review` and `partners.settlement`. Approve records the transaction hash. The rail of the
wallet checks it, and one hash pays one payout only. Reject writes a `settlement_return` line, so
the amount is available again. A partner cannot withdraw a payout request.

`PARTNER_RAILS` holds `manual` and six stablecoin rails: USDT on TRC-20, ERC-20 and Arbitrum, and
USDC on Solana, ERC-20 and Arbitrum. Each rail checks a wallet address and a transaction hash of its
network. A product adds a rail in `register()`:

```ts
import { PARTNER_RAILS } from '@launchwrighthq/partners';

app.get(PARTNER_RAILS).register({ name: 'bank', label: 'Bank transfer', asset: null, txRequired: false, validAddress: isIban, validTx: (tx) => tx.length > 0, explorer: () => null });
```

## The Overview Dashboard {#dashboard}

The Overview page of the partner console is a board of widgets: Payouts, Overview, Conversion,
Conversions per UTC day, Users per UTC day, Payments, Geo, By link, Payment totals and Link. Each
widget has its own range (all time, today, yesterday, 7 days, 30 days) and reads its part of
`GET /overview`. A person adds, removes with Undo, drags and resizes the widgets. The board saves
the layout in the preference `partner.dashboard` of the person. Reset to default layout clears it.

The operator sees the default board of a partner, read only, on the Overview tab of the partner.
The operator dashboard gets the partner summary widget from `PARTNERS_WIDGETS`.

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
import { PARTNERS_CSS, partnerConsoleProps } from '@launchwrighthq/partners/partner/react';
import { createRoot } from 'react-dom/client';

export function renderPartnerConsole(root: HTMLElement): void {
  document.head.append(Object.assign(document.createElement('style'), { textContent: PARTNERS_CSS }));
  createRoot(root).render(<ConsoleApp {...partnerConsoleProps()} brand="Podcasts partners" />);
}
```

Build it with `lw console build --kind partner`, and serve `dist-partner` on `partners.host`. The
build fails when the bundle holds an operator page. With `partners.host` set, the partner routes
answer only on that host, and that host answers no other route.

## Operator Pages {#operator-pages}

Add the operator pages and the Partner tab of the user page to the operator console:

```tsx
import { PARTNERS_PAGES, PARTNERS_WIDGETS, partnerUserTab } from '@launchwrighthq/partners/console/react';

const pages = [...(await genericPages()), ...PARTNERS_PAGES];
const userTabs = [partnerUserTab];
const widgets = [...PARTNERS_WIDGETS];
```

Load `PARTNERS_CSS` of `@launchwrighthq/partners/partner/react` after `CONSOLE_CSS`, because the
partner tabs draw the partner pages. The Partners page lists the partners with a state filter and a
search, and has New partner. Partner requests lists the payout requests. The page of one partner
has the active switch, a tab for each partner page through the twin routes, Terms with the Payouts
card, and Settings with the sign-in link, Log in as and Remove.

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

The playground integration test `partners-program.test.mts` walks the program end to end. A
visitor captures a link, signs up, and pays through the outbox event `payments.settled`. The
payment meets goal 1, the goal earns a CPA line, and the operator approves the payout request
through `POST /v1/console/partner-requests/:id/approve`. Write a payment in a test the same way:

```ts
await app.get(OUTBOX).write(app.get(DB), { name: 'payments.settled', payload: settled, tenantId });
while ((await app.get(OUTBOX).relay()) > 0);
```

## Reference {#reference}

- [Module partners](../reference/modules/partners.md): the config keys, the tables and the routes.
- [Referrals](referrals.md): the module that `partners` needs.
- [Approvals](../security/approvals.md): the queue of the payout requests.
- [Authentication](../security/authentication.md#console-kinds): console kinds and console links.
- [Console Pages](../basics/console-pages.md#console-kinds): twin routes, the host rule and the kind
  bundle.
