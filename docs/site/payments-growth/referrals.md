---
title: Referrals
sources:
  - modules/referrals/README.md
  - modules/referrals/module.toml
  - modules/referrals/ts/src/config.mts
  - modules/referrals/ts/src/provider.mts
  - modules/referrals/ts/src/tokens.mts
  - modules/referrals/ts/src/permissions.mts
  - modules/referrals/ts/src/events.mts
  - modules/referrals/ts/src/routes.mts
  - modules/referrals/ts/src/schema.mts
  - modules/referrals/ts/src/services/adapters.mts
  - modules/referrals/ts/src/services/capture.mts
  - modules/referrals/ts/src/services/claims.mts
  - modules/referrals/ts/src/services/link-details.mts
  - modules/referrals/ts/src/services/link-params.mts
  - modules/referrals/ts/src/services/start-payload.mts
  - modules/referrals/ts/src/telegram/services/start.mts
  - modules/referrals/ts/src/services/states.mts
  - modules/referrals/ts/src/services/signals.mts
  - modules/referrals/ts/src/services/qualifiers.mts
  - modules/referrals/ts/src/services/network.mts
  - modules/referrals/ts/src/services/reward-kinds.mts
  - modules/referrals/ts/src/services/payment-recovery.mts
  - modules/referrals/ts/src/services/share-sources.mts
  - modules/referrals/ts/src/services/rewards.mts
  - modules/referrals/ts/src/services/rewards-fold.mts
  - modules/referrals/ts/src/services/rewards-claim.mts
  - modules/referrals/ts/src/services/rewards-rates.mts
  - modules/referrals/ts/src/services/rewards-fold-hook.mts
  - modules/referrals/ts/src/jobs/sweep.job.mts
  - modules/referrals/ts/src/jobs/fold.job.mts
  - modules/referrals/ts/src/client/index.mts
  - modules/referrals/ts/src/client/services/queries.mts
  - modules/referrals/ts/src/http/invite.mts
  - modules/referrals/ts/src/client/services/capture.mts
  - modules/referrals/ts/src/client/services/share.mts
  - modules/referrals/ts/src/client/services/react.mts
  - modules/referrals/ts/src/console/index.mts
  - modules/referrals/ts/src/console/services/pages.mts
  - modules/referrals/ts/src/testing/index.mts
synced:
  commit: "33e923755"
  hash: sha256:e2ee0a6be280b816d2b03c9a555c6ee3c64117c8f37fea7d4ac894f42350986d
---

# Referrals

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Capturing a Referral](#capturing-a-referral)
  - [The Start of Your Bot](#bot-start)
- [Claims and States](#claims-and-states)
  - [Fraud Signals](#fraud-signals)
  - [Qualifiers and the Sweep](#qualifiers-and-the-sweep)
- [The Network and Its Rates](#the-network-and-its-rates)
- [Reward Kinds and Share Sources](#reward-kinds-and-share-sources)
  - [Money That Goes Back](#money-that-goes-back)
  - [Registering a Reward Kind](#registering-a-reward-kind)
  - [Registering a Share Source](#registering-a-share-source)
  - [Folding and Claiming](#folding-and-claiming)
- [App Routes and Client Queries](#app-routes-and-client-queries)
  - [React Hooks](#react-hooks)
- [Console Pages](#console-pages)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `referrals` module runs a friend referral program. Each user has one permanent link. When a
new user arrives through a link, the module writes one claim in the transaction that creates the
user. Confirmed claims form a network with the depth that you set. A share source, such as a
payment, gives each inviter up the network a reward at the rate of its level. This page builds the
program of the `podcasts` project: a listener earns 10 % of each payment of a friend, and 5 % of
each payment of a friend of a friend.

## Adding the Module {#adding-the-module}

Add the module to the project:

```bash
lw add referrals
```

The module requires `db`, `http`, `queue`, `rbac` and `auth`. Set the network in the config
section. A rate is in basis points, so 1000 is 10 %:

```ts
modules: {
  // ...
  referrals: {
    network: { depth: 2, rates: [1000, 500] },
    share: { bot: 'podcasts_bot' },
  },
},
```

Boot fails with `referrals.network.rates` when the count of rates differs from `depth`. The module
adds seven tables, so run `lw db diff` for the migration, as
[Migrations](../database/migrations.md) shows. Then mount the routes and register the provider:

```ts
import { referralsProvider, referralsRoutes } from '@launchwrighthq/referrals';

const providers = [/* ... */ referralsProvider];
const tables = [/* ... */ referralsRoutes];
```

The common case needs config only: depth 1, one rate, and a reward kind with a payout writer give
"invite a friend, earn 10 %".

## Capturing a Referral {#capturing-a-referral}

A capture adapter reads a referral from an arrival into the visitor row of `auth`. The first touch
wins: a second arrival with another link changes nothing. A token with no link is not captured.

| Adapter | Arrival | Grammar |
|---|---|---|
| `web` | A page URL | `?ref=<token>[&click_id=<click>][&landing=<id>&variant=<v>][&hold=<id>]`, and each other key is a parameter |
| `telegram` | A Mini App start parameter | `<token>` or `c<code>__<token>`, then groups split by `__` |
| `bot` | A bot message | `/start <payload>` with the Telegram grammar |
| `landing` | A landing visit | The token, landing id, variant, language and click id |

The landing group of a web or Telegram arrival names the landing page that the visitor came
through: the landing id (32 hex digits in a payload) and a variant letter. The claim keeps both. The
`web` adapter never takes `ref`, `c`, `landing`, `variant` or `hold` as a link parameter.

A click id has 1 to 1,024 letters, digits and `. _ ~ + / = -`. The key `c` is its short name. A
parameter name has 1 to 32 letters, digits or `_`, and a value 200 characters at most. A placeholder
that no ad network filled in, such as `{click_id}`, counts as no value.

These are the groups of a start payload:

| Group | Holds |
|---|---|
| `ce_<value>` | The click id. Each character outside letters, digits and `-` is `_` and two hex digits. |
| `p_<name>-<value>`, `pe_<name>-<value>` | A parameter, as it is or escaped as the click id is. |
| `l_<landing><v>`, `h_<hold>` | The landing with its variant, and the hold of its offer. |
| `c_<click>` | A click id as the ad network filled it in. It takes the rest of the payload. |

`writeStartPayload` of `@launchwrighthq/referrals/client` writes a payload of 512 characters at most, and
`readStartPayload` reads one. The click id takes its room before the parameters.

A token is `referrals.link.prefix` (default `r_`) and 10 base62 characters. Set
`referrals.capture.<adapter>` to `false` to turn a framework adapter off. A product adapter goes
into the `CAPTURE_ADAPTERS` registry, and an arrival names it by `kind`.

The client posts the arrival of the page once:

```ts
import { captureReferral, createReferralsClient } from '@launchwrighthq/referrals/client';

const referrals = createReferralsClient();
const { target } = await captureReferral(referrals);
```

`target` is the item that the link opens, with its `kind`, `key` and `position`, or null for the main
page. A visitor who holds a referral already gets the target too. Wait for this call before you sign
the visitor in.

On the server, call `CaptureService.capture(tenantId, visitorId, arrival)` through the token
`REFERRAL_CAPTURE`.

The held referral names `linkKind`, the kind of the link of its token. After each arrival with a
known link, first touch or not, each hook of `CAPTURE_HOOKS` runs with the link, the held referral
and the outcome. The `partners` module records the click of a partner link there:

```ts
import { CAPTURE_HOOKS } from '@launchwrighthq/referrals';

app.get(CAPTURE_HOOKS).register({ name: 'podcasts.arrival', arrived: async (ctx) => countArrival(ctx.link.id) });
```

### The Start of Your Bot {#bot-start}

A `/start <token>` in the chat of your own bot reaches no page, so nothing captures it. Add
`referralStartFeature` to the bot after boot. It answers with a button that opens the Mini App with the
same payload, and the Mini App captures it:

```ts
import { referralStartDeps, referralStartFeature } from '@launchwrighthq/referrals/telegram';

app.get(TELEGRAM_FEATURES).add(referralStartFeature(referralStartDeps(app), { bots: ['brand'] }));
```

A `/start` with no referral token goes on to your own command. `text` and `button` name the i18n keys
of the message.

## Claims and States {#claims-and-states}

When a sign-in creates a user, `auth` runs the hooks of `USER_CREATED_HOOKS` in the transaction of
the user row. The `referrals` hook reads the referral of the visitor and writes the claim. A failed
claim rolls the new user back.

A sign-up can end in another browser than it started in. An email code, a magic link and "Continue in
Telegram" keep the visitor that asked for them, and the claim takes the referral of that visitor when
the browser that signs up holds none.

A claim of a partner link keeps the click id and the parameters that the table of the link names. It
lists each required one that came empty in `params_missing`. The `partners` module binds the table as
`LINK_DETAILS`. A refusal writes no row:

| Refusal | When |
|---|---|
| `unknown_link` | No link has the token. |
| `not_new_user` | The invitee was not created in this transaction. |
| `self_referral` | The link belongs to the invitee. |
| `already_claimed` | The invitee has a claim already. |

A claim moves only along these steps. Any other move answers 409 `referrals.claim.transition`.

| State | Entered by | Leaves to |
|---|---|---|
| `pending` | A claim with no fired signal, or a release of a held claim. | `confirmed`, or `rejected` by an operator |
| `confirmed` | The qualifier of a user link, or `ClaimService.confirm` for a partner link. | `rejected` by an operator |
| `held` | A fired fraud signal. | `pending` or `rejected` by an operator |
| `rejected` | An operator, with a reason, or an account merge (`merged`). A rejection cancels each unclaimed reward that came through the claim. | none |

Each change emits `referrals.claimed`, `referrals.confirmed` or `referrals.rejected` in the
transaction of the change.

### Fraud Signals {#fraud-signals}

A fired signal makes the claim `held`. `fresh_account` fires when the invitee's identity of
`signals.freshAccount.provider` has a numeric subject above `signals.freshAccount.idAbove`. It is
off at 0, the default. `linked_account` fires when the invitee shares a device key with the inviter, or
an IP that at most `signals.linkedIpMaxAccounts` accounts use (10). An office or a mobile network with
more accounts links nobody. Register a product signal in `FRAUD_SIGNALS`.

### Qualifiers and the Sweep {#qualifiers-and-the-sweep}

A qualifier confirms a pending claim of a user link. The default qualifier `signed_in` holds when
the invitee has a session of its own. Job `referrals.sweep` runs on `referrals.sweepCron`, every
minute by default, from one leader. It asks the qualifier about each pending claim that is at most
`referrals.claimWindow` days old (30). The window of a held claim counts again from its release. A
payment asks the qualifier too, so a purchase in the first minute earns. Register a product qualifier in `QUALIFIERS` and name it in
`referrals.qualifier`.

## The Network and Its Rates {#the-network-and-its-rates}

The network walks confirmed claims up from a user, at most `network.depth` levels. In `podcasts`,
Ada invites Ben and Ben invites Cy. A payment of Cy pays Ben at level 1 and Ada at level 2.

These ancestors do not earn, and each one keeps its level:

- a partner, which is a user that owns a link of kind `partner`, unless `network.partnersEarn` is on;
- an account that a merge folded into another account;
- an account that shares a device or an IP with the payer, while `signals.linkedAccount` is on.

An operator changes the rates on the Rates tab of the console, or you call `RateService.set`
through `REFERRAL_RATES`. Each change appends a row to `rate_history`, and a reward takes the rates
in force at the time of its fact. Without a row, the config rates apply.

## Reward Kinds and Share Sources {#reward-kinds-and-share-sources}

A reward kind says what a reward is in. A share source is a fact that gives a base, such as a
payment. For each earner, a base gives `floor(base × rate(level) / 10000)` of the kind.

The framework ships the kind `money`, in minor units of `referrals.rewards.currency` (USD). It has
no payout writer, so nobody can claim it until a product registers a kind that pays. The framework
source `payment` reads `payments.settled`. A payment of a user in that currency gives its amount
as the base of `money`.

### Money That Goes Back {#money-that-goes-back}

A change of a payment changes the rewards that came from it:

| Event | Rewards of the payment |
|---|---|
| Full refund, or a lost dispute | Cancelled. |
| Partial refund | Each reward loses the same part. |
| Dispute opened | They count as held, and nobody can claim them. |
| Dispute won | Free again. |

The result is the same in every order of the events. A claimed amount stays paid. The totals do not
link a claim to a reward, so a refund of a claimed reward can lower a newer unclaimed one of the
same kind.

Boot adds the interval task `referrals.recover` when the app runs `payments`. Every minute it
replays the payments of the last 2 days that miss a reward, a refund or a dispute. The keys
`rewards.recoverEveryMs` (`null` runs none) and `rewards.recoverLookbackMs` set both times.

### Registering a Reward Kind {#registering-a-reward-kind}

`podcasts` pays rewards as listening credits. The payout writer runs in the transaction of the
claim and writes through `ctx.tx`:

```ts
import type { RewardKind } from '@launchwrighthq/referrals';
import { creditGrants } from './schema/credits.mts';

export const creditsKind: RewardKind = {
  name: 'credits',
  unit: 'credit',
  scale: 2, // A stored amount holds hundredths of a credit.
  display: (amount) => `${(amount / 100).toFixed(2)} credits`,
  payout: async (ctx) => {
    await ctx.tx.insert(creditGrants).values({ userId: ctx.userId, claimId: ctx.claimId, credits: ctx.units });
  },
};
```

The payout runs as the tenant of the claim, so the insert into `creditGrants`, a table with
`tenant: true`, names no tenant. A capture hook, a fraud signal and a qualifier run as their tenant
too.

A claim pays whole units (`ctx.units`). The rest stays to claim. Boot refuses a scale outside 0 to
9.

### Registering a Share Source {#registering-a-share-source}

A product source names the kinds it gives. It can subscribe to the outbox at boot, or the product
calls `RewardService.accrue` in its own transaction. `podcasts` gives credits for each credit pack
that a listener buys:

```ts
import { provider } from '@launchwrighthq/kernel';
import { REFERRAL_REWARDS, REWARD_KINDS, SHARE_SOURCES } from '@launchwrighthq/referrals';

export const podcastsProvider = provider({
  name: 'podcasts',
  requires: ['referrals'],
  register(app) {
    app.get(REWARD_KINDS).register(creditsKind);
    app.get(SHARE_SOURCES).register({ name: 'credit_pack', kinds: ['credits'] });
  },
});

await app.get(REFERRAL_REWARDS).accrue(
  { tenantId, sourceKind: 'credit_pack', sourceId: pack.id, sourceUserId: buyerId, bases: [{ kind: 'credits', amount: 10_000 }] },
  { tx },
);
```

Boot refuses a source that names a kind that `REWARD_KINDS` does not hold. A second accrue of one
source writes nothing.

A merge of two accounts keeps the network. The claim that brought the closed account and the claims
of its friends move to the kept account, and its invite link still resolves. Its unclaimed rewards
are cancelled. A claim between the two accounts becomes `rejected` with the reason `merged`.

### Folding and Claiming {#folding-and-claiming}

The fold task `referrals.fold` adds new rewards to the totals every `referrals.rewards.foldEveryMs`
(2000 ms), under a leader lock. It is the only writer of `earned`, `cancelled` and `held`.
`RewardClaimService.claim(tenantId, userId, key)` pays each kind with a payout writer in one
transaction. A retry with the same key gives the first claim back and pays nothing.

## App Routes and Client Queries {#app-routes-and-client-queries}

Every route sits under `/v1/referrals` and needs a session, except capture and rates.

| Route | Client query | Answer |
|---|---|---|
| `POST /capture` | `capture(arrival)` | The capture outcome. 30 a minute per address. |
| `GET /invite` | `invite()` | The token, the share URLs, the offer that the user took, level 1 joined and waiting, the counters. |
| `POST /invite/opened`, `/invite/shared` | `inviteOpened()`, `inviteShared()` | The counters. 100 an hour per user. |
| `GET /rates` | `rates()` | The rates of the levels in basis points. Guests too, 60 a minute per address. |
| `GET /?depth=&cursor=` | `referrals({ depth, cursor })` | 20 people of one level, or of every level with `depth: 'all'`, with the parent and the earnings of each. |
| `GET /tree?people=` | `tree({ people })` | Each level with its rate, people, pending people and earnings. `people` adds the persons in columns. |
| `GET /people/:id` | `person(id)` | One person and the rewards from that person. |
| `GET /rewards?cursor=` | `rewards({ cursor })` | Totals by kind and the history. |
| `POST /rewards/claim` | `claimRewards(key)` | What the claim paid, and the totals. 10 a minute per user. |

The `offer` of the invite answer is the offer that the claim of the user stores, as
`{ kind, label, fields }`, or null. The `partners` module stores it when the user joins through a
partner link with an offer.

The invite answer builds the share URLs from the request origin and `referrals.share`:

```ts
import { shareLinks } from '@launchwrighthq/referrals/client';

shareLinks('r_aB3dE5gH7j', { origin: 'https://podcasts.example', bot: 'podcasts_bot' });
// { web: 'https://podcasts.example/?ref=r_aB3dE5gH7j',
//   telegram: 'https://t.me/podcasts_bot?startapp=r_aB3dE5gH7j',
//   bot: 'https://t.me/podcasts_bot?start=r_aB3dE5gH7j' }
```

A `ratelimit` policy named `referrals.invite`, `referrals.tree` or `referrals.claim` replaces the
built-in rate.

### React Hooks {#react-hooks}

The hooks are in `@launchwrighthq/referrals/client/react`, so the client entry does not load React:

```ts
import { useClaimRewards, useInvite, useRewards } from '@launchwrighthq/referrals/client/react';

const invite = useInvite(referrals);
const rewards = useRewards(referrals);
const claim = useClaimRewards(referrals);
```

`useClaimRewards` keeps its key after a failure, so a retry pays once. The other hooks are
`useReferrals`, `useReferralPerson`, `useReferralTree` and `useReferralRates`. `useRewards`,
`useReferrals` and `useReferralPerson` load page after page: they give `items`, `more` and `loadMore()`.
Each one gives the `currency` of its values, and `useRewards` also gives `valueMinor`.

## Console Pages {#console-pages}

Pass `referralsConsole` to `consoleRoutes` and add `REFERRALS_PAGES` to the console page list. The
Referrals page is the first tab of the Growth entry of the sidebar, and it has three tabs of its
own:

- Claims lists the claims with a state filter and a search. A writer releases a held claim or
  rejects a claim with a reason.
- Rates shows the depth and edits the rate of each level, with a reason.
- Network shows the inviter of one user, the people and earnings of each level, and the balances.

```ts
import { referralsConsole } from '@launchwrighthq/referrals/console';
import { REFERRALS_PAGES } from '@launchwrighthq/referrals/console/react';

consoleRoutes(app, { extensions: [referralsConsole] });
const pages = [...(await genericPages()), ...REFERRALS_PAGES];
```

A read needs the leaf `referrals.read`. A release, a reject and a rate change need
`referrals.write`, and each one writes an audit row.

## Testing {#testing}

`@launchwrighthq/referrals/testing` writes links and claims. `insertChain(db, length)` writes a
chain of users, each invited by the one before through a confirmed claim:

```ts
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { REFERRAL_REWARDS } from '@launchwrighthq/referrals';
import { insertChain } from '@launchwrighthq/referrals/testing';

it('pays the two levels above the buyer', async () => {
  const [ada, ben, cy] = await insertChain(app.get(DB), 3);
  const rows = await app.get(REFERRAL_REWARDS).accrue({
    tenantId: DEFAULT_TENANT_ID,
    sourceKind: 'credit_pack',
    sourceId: 'pack-1',
    sourceUserId: cy as string,
    bases: [{ kind: 'credits', amount: 10_000 }],
  });
  expect(rows.map((r) => [r.earnerId, r.amount])).toEqual([[ben, 1000], [ada, 500]]);
});
```

`makeLink`, `insertLink`, `makeClaim` and `insertClaim` write one row with overrides. Set
`referrals.sweepCron` to `null` and `referrals.rewards.foldEveryMs` to `null` in a test, and call
`REWARD_FOLDER` `fold()` yourself.

## Reference {#reference}

- [Module referrals](../reference/modules/referrals.md): the config keys, the tables and the routes.
- [Payments](payments.md): the `payments.settled` and `payments.refunded` events.
- [Authorization](../security/authorization.md): the leaves `referrals.read` and `referrals.write`.
- [Console Pages](../basics/console-pages.md#parents-and-tab-entries): the Growth entry of the sidebar.
