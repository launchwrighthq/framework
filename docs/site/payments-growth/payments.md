---
title: Payments
sources:
  - modules/payments/README.md
  - modules/payments/env.toml
  - modules/payments/module.toml
  - modules/payments/ts/src/config.mts
  - modules/payments/ts/src/provider.mts
  - modules/payments/ts/src/tokens.mts
  - modules/payments/ts/src/events.mts
  - modules/payments/ts/src/routes.mts
  - modules/payments/ts/src/http/webhooks.mts
  - modules/payments/ts/src/permissions.mts
  - modules/payments/ts/src/schema.mts
  - modules/payments/ts/src/services/payments.mts
  - modules/payments/ts/src/services/payment-checkout.mts
  - modules/payments/ts/src/services/payment-events.mts
  - modules/payments/ts/src/services/payment-lookups.mts
  - modules/payments/ts/src/services/payment-settlement.mts
  - modules/payments/ts/src/services/payment-writes.mts
  - modules/payments/ts/src/services/payment-types.mts
  - modules/payments/ts/src/services/payment-rules.mts
  - modules/payments/ts/src/services/stored-events.mts
  - modules/payments/ts/src/console/http/orders.mts
  - modules/payments/ts/src/services/managers.mts
  - modules/payments/ts/src/services/merchant-migration.mts
  - modules/payments/ts/src/services/stripe-invoices.mts
  - modules/payments/ts/src/services/payment-webhooks.mts
  - modules/payments/ts/src/services/payment-reconcile.mts
  - modules/payments/ts/src/services/proof-credits.mts
  - modules/payments/ts/src/services/credit-backfill.mts
  - modules/payments/ts/src/services/entitlements.mts
  - modules/payments/ts/src/services/entitlement-window.mts
  - modules/payments/ts/src/services/transition.mts
  - modules/payments/ts/src/services/money.mts
  - modules/payments/ts/src/services/fold.mts
  - modules/payments/ts/src/jobs/reconcile.job.mts
  - modules/payments/ts/src/jobs/events-retry.job.mts
  - modules/payments/ts/src/console/index.mts
  - modules/payments/ts/src/drivers/payment/contract.mts
  - modules/payments/ts/src/drivers/payment/fake.mts
  - modules/payments/ts/src/drivers/payment/stripe.mts
  - modules/payments/ts/src/drivers/payment/whop.mts
  - modules/payments/ts/src/testing/index.mts
  - modules/payments/ts/src/testing/contract.mts
  - modules/payments/ts/src/services/fx.mts
  - modules/payments/ts/src/services/fx-sources.mts
  - modules/payments/ts/src/services/fx-currencies.mts
  - modules/payments/ts/src/drivers/fx/contract.mts
  - modules/payments/ts/src/drivers/fx/fake.mts
  - modules/payments/ts/src/jobs/fx-refresh.job.mts
  - modules/payments/ts/src/testing/fx-contract.mts
synced:
  commit: 459ec3e3f
  hash: sha256:ce39b608307ded6c897f765f603681238c984c134ed426a4762a5783d2947ac5
---

# Payments

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
  - [Choosing a Driver](#choosing-a-driver)
  - [Choosing a Merchant](#choosing-a-merchant)
  - [Creating the Tables](#creating-the-tables)
- [Receiving Webhooks](#receiving-webhooks)
- [Taking a Payment](#taking-a-payment)
  - [Amounts](#amounts)
  - [The Checkout Result](#the-checkout-result)
  - [Retrying a Payment](#retrying-a-payment)
- [Selling a Subscription](#selling-a-subscription)
- [How Settlement Works](#how-settlement-works)
  - [States](#states)
  - [Replays and Early Events](#replays-and-early-events)
  - [Polling and Crypto Proof](#polling-and-crypto-proof)
- [Entitlements](#entitlements)
- [Reacting to Events](#reacting-to-events)
- [Refunds and Disputes](#refunds-and-disputes)
  - [Payment Fees](#payment-fees)
  - [Reading Settled Payments](#reading-settled-payments)
- [In-App Store Purchases](#in-app-store-purchases)
- [Console Pages](#console-pages)
- [Account Merges](#account-merges)
- [Exchange Rates](#exchange-rates)
  - [Rate Sources](#rate-sources)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `payments` module takes money and tells your code that a person paid. A payment driver talks to
one provider: Stripe, Whop, Relay, Telegram Stars, the App Store, Google Play or a fake. The module
owns the orders, the payments, the entitlements and the webhook route. Each state change is one
guarded update, and a replayed webhook settles nothing twice. This page sells the Pro plan of the
`podcasts` project: a listener pays 9.99 USD and gets the feature `pro` for 30 days.

## Adding the Module {#adding-the-module}

Add the module to the project:

```bash
lw add payments
```

`lw add` also adds the modules that `payments` requires: `db`, `rbac`, `audit`, `queue` and `http`.
For each added module it writes an entry in `modules` of `launchwright.config.ts`, adds the packages
to `package.json`, merges the env keys into `env.toml` and `.env.example`, and runs the package
install. It prints `updated  env.toml` and a last line `added <modules>`, so the output depends on the
modules that the project already has. With no setting, the default driver is `fake`, so a checkout works on a laptop at once.

The module reads these env keys. All of them are optional, and each one goes to the `api` app.
Keep the keys of the drivers that you use and remove the others. [Environment](../getting-started/environment.md)
shows how:

```text
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
WHOP_API_KEY
WHOP_WEBHOOK_SECRET
WHOP_ACCOUNT_ID
TELEGRAM_BOT_TOKEN
TELEGRAM_WEBHOOK_SECRET
RELAY_API_KEY
EVM_RPC_URL
APP_STORE_ISSUER_ID
APP_STORE_KEY_ID
APP_STORE_PRIVATE_KEY
GOOGLE_PLAY_SERVICE_ACCOUNT_JSON
GOOGLE_PLAY_PUSH_AUDIENCE
```

### Choosing a Driver {#choosing-a-driver}

`podcasts` takes cards through Stripe. Set `default` and give the driver its two keys. Boot builds
the default driver and every driver that `drivers` names. A missing key fails the boot with a
`BootError` that names it, for example `payments.drivers.stripe.secretKey`:

```ts
modules: {
  // ...
  payments: {
    default: 'stripe',
    drivers: {
      stripe: {
        secretKey: process.env['STRIPE_SECRET_KEY'] ?? '',
        webhookSecret: process.env['STRIPE_WEBHOOK_SECRET'] ?? '',
      },
    },
  },
},
```

Only the default driver and the drivers in `drivers` take checkouts and webhooks. A request for any
other driver gets 404 or the error `payments.driver.unknown`. The module has these drivers:

| Driver | Capabilities | Sells |
|---|---|---|
| `stripe` | `hostedCheckout`, `subscriptions`, `refunds`, `webhooks` | Cards through Stripe Checkout. |
| `whop` | `hostedCheckout`, `subscriptions`, `refunds`, `webhooks` | Checkout and memberships of Whop. It also gives an embedded checkout. |
| `relay` | `depositAddress`, `webhooks`, `needsPolling` | Crypto to a deposit address, with an on-chain proof. |
| `telegram-stars` | `hostedCheckout`, `subscriptions`, `refunds`, `webhooks` | Telegram Stars invoices. |
| `app-store` | `storePurchase`, `subscriptions`, `webhooks` | In-app purchases of Apple. |
| `google-play` | `storePurchase`, `subscriptions`, `webhooks` | In-app purchases of Google Play. |
| `fake` | all but `needsPolling`, `embeddedCheckout` and `storePurchase` by default | Tests and a laptop. |

The [driver reference](../reference/drivers/payments-payment.md) lists the keys of each driver.

### Choosing a Merchant {#choosing-a-merchant}

Use an alias for each account. For example, `podcasts` can offer Stripe in one region and Whop
in another. You can also give two aliases the same driver. Set the provider account ID and
environment on every connection when you use several merchants. Give each alias separate
credentials and a separate webhook secret. Use separate databases for sandbox and production.
The manager rejects mixed environments. A new alias must also match the environment of the
saved merchants, even after a restart.

```ts
const payments = {
  default: 'east',
  drivers: {
    east: {
      driver: 'stripe', accountId: 'acct_east', environment: 'sandbox',
      secretKey: eastSecret, webhookSecret: eastWebhook,
    },
    west: {
      driver: 'whop', accountId: 'biz_west', environment: 'sandbox',
      apiKey: westKey, webhookSecret: westWebhook,
    },
  },
};
```

Pass `driver: 'west'` to `checkout` or `subscribe` and give Whop the path
`/payments/webhooks/west`. The service verifies the provider account and saves the association.
Refunds, cancellations and retries use the original alias even after you change the default.
Use `customerPortalUrl(actor, order.id, customerRef, returnUrl)` with a trusted customer reference
and return URL. It requires `payments.refund` and verifies the merchant of the order.

Single-account projects can keep the names `stripe` and `whop`. After the schema migration,
pause writes from old replicas. Use a system actor to preview each direct alias. The preview
checks the account, checkout, charge and subscription references with the provider.
It returns the payment IDs of missing or conflicting records.

```ts
const service = app.get(PAYMENTS);
const merchant = { account: 'acct_east', environment: 'sandbox' };
const preview = await service.migrateMerchant(systemActor, 'stripe', merchant);
```

Compare the preview with the original merchant records. Review `preview.quarantined` for attempts
in `created` or `failed` without a checkout or charge reference. The migration isolates those
attempts so verified sales can continue. Resolve all entries in `preview.conflicts` before you
apply the assignment. A change to the records requires a new preview. The migration preserves
the old request keys and event history.

```ts
await service.migrateMerchant(systemActor, 'stripe', merchant, {
  expected: preview.digest,
  reason: 'Reviewed the original Stripe transactions',
});
```

An unverified alias with earlier orders throws `payments.merchant.unverified`. A changed account
can cause `payments.merchant.conflict`. A different database environment throws
`payments.merchant.environment`. Keep the old alias available for earlier orders.
The optional payment relay owns its own aliases. Direct checkout, retry and webhook calls cannot
use those aliases. The `relay` driver still takes crypto deposits.

### Creating the Tables {#creating-the-tables}

The module stores orders, payment attempts, credits, entitlements, events, reversals and exchange rates.
`payments_merchant_pins` saves merchant identities. `payments_write_claims` tracks refunds and cancellations.
`payments_merchant_quarantine` lists historical attempts with no provider reference.
`payments_refund_requests` keeps the status of direct refunds after confirmation.
Generate the migration with
the schema merge of the project, then apply it. [Migrations](../database/migrations.md) shows both steps:

```bash
lw db diff payments
lw db migrate
```

The backfill of payments 0.24.0 writes one row of `payments_credits` per fill transaction of each
payment that settled before. It needs the table, so an upgrade from an older release runs
`lw upgrade --no-backfill`, then the two commands above, then
`lw upgrade --backfills-from <old version>`.
Without the table the backfill stops with `payments.credits.missing` and writes nothing.

## Receiving Webhooks {#receiving-webhooks}

For Stripe subscriptions, enable `invoice.paid` for the first invoice and each renewal.
The driver checks one complete PaymentIntent and the paid period on one subscription line.
For Whop, the driver uses a known charge or searches the payment pages for the exact checkout.
Several buyers can use the same variant.

A provider tells you that a payment succeeded with a webhook. `paymentsRoutes` is the route table
that receives it. Mount it next to the routes of the project:

```ts
import { buildHonoApp } from '@launchwrighthq/http';
import { paymentsRoutes } from '@launchwrighthq/payments';
import table from './routes.mts';

const hono = buildHonoApp(app, [table, paymentsRoutes]);
```

The route is `POST /payments/webhooks/:driver`, with the route id `payments.webhook`. Give Stripe
the URL `https://api.podcasts.example.com/payments/webhooks/stripe`. The route reads the raw body
and passes the bytes to the driver, which checks the signature of its provider. The route has no
CSRF check, because the signature is the check. The answer depends on the result:

| Status | When |
|---|---|
| 200 with `{ ok: true, outcome }` | The event is applied, or it is a replay. A replay has the outcome `duplicate`. |
| 401 | The signature check fails. A provider that retries a 5xx never sees a 5xx for a bad signature. |
| 400 | The body is signed but is not JSON. |
| 404 | The driver is not configured. |
| 409 | The event needs a payment that is not paid yet (`payments.not_settled`). The provider sends it again. |

`webhookRoutes(bodyLimit)` builds the same table with another body limit. The config key
`webhookBodyLimit` (default `256kb`) sets the limit of `paymentsRoutes`. See
[Routing](../basics/routing.md#moving-and-turning-off-routes) to move the route or to turn it off.

> [!WARNING]
> Never parse and re-serialize the body before the driver sees it. Each driver signs the exact
> bytes, so one changed byte fails the check. The module reads the bytes for you.

## Taking a Payment {#taking-a-payment}

`paymentsProvider` binds the token `PAYMENTS`, the `PaymentService`. `checkout` creates an order
and a payment, then asks the driver for a checkout. The listener of `podcasts` buys the Pro plan:

```ts
import { PAYMENTS } from '@launchwrighthq/payments';

const listener = { tenantId, type: 'user' as const, id: userId };

const { order, payment, checkout } = await app.get(PAYMENTS).checkout({
  subject: listener,
  price: { currency: 'USD', minor: 999 },
  title: 'Podcasts Pro',
  features: [{ feature: 'pro', days: 30 }],
  returnUrls: { success: 'https://podcasts.example.com/paid', cancel: 'https://podcasts.example.com/pricing' },
});
```

The subject is the user or the org that pays and receives the features. The price is copied onto
the order, so a later price change does not touch it. `features` lists what a paid order grants,
and `days` sets how long. A feature with no `days` has no end.

The call throws a `LaunchwrightError` for a bad request:

| Code | When |
|---|---|
| `payments.driver.unknown` | The driver is not configured. |
| `payments.feature.invalid` | A feature name has an upper case letter or a space, or `days` is not a positive integer. |
| `payments.money.invalid` | The currency is not three letters, or the amount is not an integer. |
| `payments.capability` | The driver has no checkout. |
| `payments.checkout.failed` | The provider refused. The payment is `failed` and keeps `last_error`. |

### Amounts {#amounts}

Every amount is an integer of minor units with its currency, so `999` USD is 9.99 USD. The
service stores amounts as `bigint`. The module exports `money(currency, minor)`,
`toMinor(value, decimals)` and `toMajor(minor, decimals)` for the conversions. A float never
enters an order.

### The Checkout Result {#the-checkout-result}

`checkout.kind` tells your app what to show. The same value stays on the payment row in `checkout`:

| Kind | Fields | What your app does |
|---|---|---|
| `redirect` | `url` | Send the buyer to the URL. |
| `deposit` | `address`, `chainId`, `asset`, `exactAmount`, `paymentUri`, and `quoteRequestId` from `relay` | Show the address and the exact amount. |
| `embed` | `params` | Mount the widget of the provider in the page. Pass `ui: 'embed'` to `checkout`. |
| `store` | `productId`, `accountToken` | Start the purchase in the mobile app. See [In-App Store Purchases](#in-app-store-purchases). |

### Retrying a Payment {#retrying-a-payment}

`retry(orderId, method, options)` adds a payment attempt to a `pending` or `expired` order. A
buyer who picked the wrong chain uses it. An open payment of the same method that is younger than
`quotes.reuseMs` (25 minutes) comes back with `reused: true` and no call to the provider:

```ts
const { payment: attempt, reused } = await app.get(PAYMENTS).retry(order.id, methodId);
```

An order takes at most `quotes.perOrderPerHour` attempts in one hour (default 10). More throw
`payments.quote.limit`. A paid order throws `payments.order.not_payable`. In the request or job of
a tenant, an order of another tenant throws `payments.not-found`. An earlier payment of the order still
settles it.

If a checkout request times out, the payment stays in `created`. A retry throws
`payments.checkout.uncertain`. Check the original operation with the merchant before you try again.

## Selling a Subscription {#selling-a-subscription}

`subscribe` takes the same request as `checkout` plus `periodDays`, the length of one period. It
makes an order with `mode: 'subscription'`. With Stripe, `planRef` names a price of your Stripe
account. Without it, the driver sends the price inline:

```ts
const { checkout } = await app.get(PAYMENTS).subscribe({
  subject: listener,
  price: { currency: 'USD', minor: 999 },
  title: 'Podcasts Pro',
  periodDays: 30,
  features: [{ feature: 'pro' }],
  returnUrls: { success: 'https://podcasts.example.com/paid', cancel: 'https://podcasts.example.com/pricing' },
});
```

`periodDays` is an integer from 1 to 3650, else the call throws `payments.period.invalid`. A driver
can declare limits that the service checks first. Telegram Stars sells 30 days only and at most
10,000 Stars per period. Another request throws `payments.limit`.

The provider sends the renewals. Each renewal adds a `succeeded` payment to the paid order and moves
the end of the entitlements later. A listener cancels with `cancelSubscription`. It stops the next
charge, at the end of the period by default:

```ts
await app.get(PAYMENTS).cancelSubscription({ userId, tenantId }, order.id);
await app.get(PAYMENTS).cancelSubscription({ userId, tenantId }, order.id, { atPeriodEnd: false });
```

The second call stops the subscription at once. Stripe allows it after the first call succeeds.
Wait for confirmation if the first request times out. A driver of your own implements
`cancelSubscription(ref, { atPeriodEnd, seller })` (type `CancelOptions`).

The listener can cancel their own order. Anyone else needs the permission `payments.refund`. The
order must hold a subscription ref from the provider, else the call throws
`payments.subscription.none`. The state change arrives later as a webhook event.

## How Settlement Works {#how-settlement-works}

Settlement is the step where a successful provider event turns an order into a paid order. It runs
in one transaction: the state changes, the dedupe row and the outbox rows commit together, with the
payment row locked.

### States {#states}

An order is `pending`, `paid`, `expired`, `canceled` or `refunded`. A payment is `created`,
`pending`, `confirming`, `succeeded`, `failed`, `expired`, `disputed`, `partially_refunded` or
`refunded`. Both change only through `transition()`: one `UPDATE` with `WHERE state IN (from)`. The
constants `ORDER_TRANSITIONS` and `PAYMENT_TRANSITIONS` list the allowed moves, and
`canTransition` tests one.

A move outside the table throws `payments.transition.invalid`. A row that another writer moved
first throws `payments.transition.conflict`. An expired order or payment can still be paid, because
a late crypto payment is real money.

A `failed` payment can move to `succeeded` in one case. Its driver has `depositAddress`, and
`verifySettlement` gives a proof that covers the price. A deposit address still takes money after
the provider refunds one deposit. The order then becomes `paid`. Any other success for a `failed`
payment changes nothing, and the service logs `payments.event.refused`.

### Replays and Early Events {#replays-and-early-events}

The pair `(driver, provider_ref)` is unique in `payments_payments`. The webhook path passes the event
id of the provider to the dedupe table of the `queue` module, so a replay returns `duplicate`. A
webhook and a poll that arrive together settle once and the second one returns `already`.
`handleWebhook` returns one of these outcomes:

| Outcome | Meaning |
|---|---|
| `settled`, `refunded`, `updated` | The event changed the state and wrote its outbox row. |
| `already` | The state was already there. |
| `duplicate` | The route saw this event id before. |
| `unknown` | No payment or order matches. |
| `underpaid` | Less money arrived than the price, or another currency. Nothing settles, and `last_error` says why. |
| `mismatch` | A store purchase names another product than the store checkout. Nothing settles. |
| `unconfirmed` | The independent proof is not final yet. The poll tries again. |
| `stored` | The event waits for its payment in `payments_events`. |
| `ignored` | The event changes nothing here. |

A refund, a dispute or a renewal can arrive before its payment is paid. By default that throws
`payments.not_settled`, the route answers 409, and the provider sends the event again. For a
provider that gives up early, turn on stored events:

```ts
payments: { events: { store: true } },
```

With `events.store`, the module saves each checked event in `payments_events` and answers 200
`stored`. The job `payments.events.retry` applies it again after `events.backoffMs` (1, 5, 15 and
60 minutes, the last value repeats). After `events.maxAttempts` tries (default 12) the event is
`unmatched` or `failed`. A refund that waits also leaves a row in `payments_reversals`, so the
payment still settles when it arrives but grants nothing.

A second payment of a paid order succeeds. The order stays paid by the first one, and the event has
`duplicate: true`, so the console can flag it for a refund.

### Polling and Crypto Proof {#polling-and-crypto-proof}

A driver with `needsPolling` treats a webhook as a hint. The service reads the real state with
`fetchStatus` before it acts. The job `payments.reconcile` polls every open payment that is younger
than `reconcile.maxAgeMs` (48 hours), under the leader lock `payments.reconcile`, so one replica
polls. For a driver that also has `depositAddress`, the pass also reads the `failed` and `expired`
payments that changed within `reconcile.lateFillMaxAgeMs` (48 hours), so a fill with a lost webhook
still pays its order. The window counts from `updated_at`, the last change of the payment, so a
payment that expired after 48 hours is still read for 48 more. Each set reads up to
`reconcile.batch` payments. The closed set reads the payments that were never checked first, newest
first, then the one checked least recently (`checked_at`), so each pass reads other rows. A check
leaves `updated_at` as it is.

The same pass expires old open payments and orders that stay `pending` after `orderTtlMs`. For a
driver with `depositAddress`, a `confirming` payment older than `reconcile.maxAgeMs` expires too.
Its late fill still settles it. `reconcile.cron` sets the schedule, and `reconcile.enabled: false`
turns the job off.

The `relay` driver takes crypto. Its word alone never pays an order: `verifySettlement` reads the
token transfers to your treasury on the chain. The proof needs a `CHAIN_READER` binding or the key
`rpcUrls` of the driver, else boot fails with `payments.drivers.relay.rpcUrls`. One fill pays one
price. The service records what each settled payment took from each fill transaction in
`payments_credits`, and locks each transaction while it settles. A second payment whose proof names
the same transaction gets only the rest, also when it names one more transaction.

A crypto driver of your own gives this split in `SettlementProof.parts`: one entry per transaction,
with a `ref` such as `<chain id>:<hash>` and what that transaction carried. A proof without `parts`
counts as one part, with `proof` as its ref and `received` as its amount.

The driver quotes through `POST /quote/v3` of Relay, and takes a deposit address of type `strict`
only. A quote with another address type, another recovery address or another order throws
`payments.provider.answer`. An error answer of Relay throws the same code with `errorCode` and
`requestId` in the context. The checkout keeps the request id of the quote as `quoteRequestId`.
Use it for a trace at Relay, never as a lookup key.

| Relay request status | Payment event status |
|---|---|
| `waiting` | `pending` |
| `depositing`, `pending`, `submitted` | `confirming` |
| `success` with a fill on the settlement chain | `succeeded` |
| `success` with no fill yet | `confirming` |
| `failure` | `confirming` |
| `refund` | `failed` |

Relay can retry a `failure`, so it is not an end state. A payment that stays `confirming` past
`reconcile.maxAgeMs` expires, and a late fill still settles it. The driver logs the warning
`payments.relay.deprecated` once per process and path when a Relay answer has a `Deprecation`
header. The line names the path and the `Sunset` value.

## Entitlements {#entitlements}

An entitlement says that a subject holds a feature for a time. The token `ENTITLEMENTS` gives the
`EntitlementService`. A paid order grants its features, so the `podcasts` app asks one question:

```ts
import { ENTITLEMENTS } from '@launchwrighthq/payments';

if (await app.get(ENTITLEMENTS).has(listener, 'pro')) {
  // Serve the private feed.
}
```

`has(subject, feature)` is true while a row is in force. `list(subject)` returns every row in force.
A feature name is lower case and starts with a letter. It may hold digits, `.`, `_`, `:` and `-`.

You can also grant and revoke a feature by hand, for example a free month for a reviewer:

```ts
await app.get(ENTITLEMENTS).grant({ subject: listener, feature: 'pro', validUntil: new Date('2026-12-31T00:00:00Z') });
await app.get(ENTITLEMENTS).revoke({ subject: listener, feature: 'pro' });
```

A manual grant has the source `manual`. Pass `actor` to `grant` or `revoke` to write an audit row.
The change and its audit row commit in one transaction. A failed audit row throws
`payments.audit.failed` and rolls the change back. The rules for the other sources:

- A paid one-time order grants each feature for its `days`, or with no end. A second purchase of a
  feature starts when the first one ends, so the buyer keeps all the days of both.
- A paid subscription grants until the period end of the event, else for `periodDays`.
- An `active` or `trialing` event moves the end later and never earlier, so a late event cannot
  shorten a period.
- `past_due` keeps the paid period, and `canceled` ends the rows at the period end.
- A full refund revokes the rows of the order. The later rows of the feature keep their start.

A row that waits for its start is not in `list`. Read it with `page(tenantId, { subject, feature })`,
for example to show the last day that a buyer has paid for. `revoke` also ends the waiting rows.

Three options of `grant` help with grants of your own. The next call adds 7 days after the days that
the listener has, and only once for the promotion:

```ts
const now = new Date();
await app.get(ENTITLEMENTS).grant({
  subject: listener,
  feature: 'pro',
  validFrom: now,
  validUntil: new Date(now.getTime() + 7 * 86_400_000),
  after: 'running',
  once: true,
  sourceRef: `spring-promo:${listener.id}`,
  metadata: { campaign: 'spring' },
});
```

- `after: 'running'` moves the start to the end of the rows that have not ended, and keeps the
  length. When one of those rows has no end, the grant starts at `validFrom`.
- `once: true` returns the first row of the same tenant, feature, source and `sourceRef`, also when
  that row is revoked. A call with no `sourceRef` throws `payments.entitlement.once`.
- `metadata` stores facts of your product as JSON. The framework does not read them.

## Reacting to Events {#reacting-to-events}

The service writes an event to the outbox in the transaction of the change. Listen with
`outbox.on` of the `queue` module. The relay runs the listener after the commit, at least once, so
drop a repeat by the event id. [Events](../digging-deeper/events.md#delivery-and-failures)
describes delivery:

```ts
import { paymentSettled } from '@launchwrighthq/payments';
import { outbox } from '@launchwrighthq/queue';

outbox.on(paymentSettled, async (event) => {
  await sendProWelcome(event.payload.subject.id, event.payload.orderId);
}, { name: 'podcasts.pro-welcome' });
```

| Event | Export | When |
|---|---|---|
| `payments.checkout_started` | `checkoutStarted` | A user starts the checkout of a new order. A retry of the order writes none. |
| `payments.settled` | `paymentSettled` | A payment succeeds. The payload has `renewal`, `trial` and `duplicate` flags. |
| `payments.refunded` | `paymentRefunded` | A payment is refunded. `full` is true for a whole refund. |
| `payments.subscription_updated` | `subscriptionUpdated` | A subscription changes state or period. |
| `payments.disputed` | `paymentDisputed` | A dispute opens, is won or is lost. |

## Refunds and Disputes {#refunds-and-disputes}

The service reserves the amount before it contacts the merchant. A different refund for the same
payment throws `payments.write.pending` until the first refund has a confirmed result.
For `payments.write.uncertain`, check the original request with the merchant.

`refund(actor, paymentId, amount?, reason?, requestId?)` refunds the rest of a payment, or `amount` minor
units. It needs the permission `payments.refund`. A refund that the provider confirms at once is
applied at once, in one transaction with its audit row. A failed audit row throws
`payments.audit.failed` and rolls the local change back. A pending refund arrives as a webhook. The
reason goes to the audit row:

```ts
const { status, payment } = await app.get(PAYMENTS).refund(admin, paymentId, 300, 'Duplicate charge', 'case-204');
```

Give each refund a unique request ID in the tenant. The console API requires `requestId`.
Use 1 to 128 letters, digits or characters from `._:-`. Retry with the same ID and terms if a
response is lost. A direct retry returns the saved status and current payment. Changing the terms
gives `payments.refund.conflict`. If a service call omits the ID, identical requests for the same
payment count as one refund. Pass a new ID to issue another refund of the same amount.

Only a paid payment can be refunded (`payments.refund.state`). The amount is 1 to the rest of the
payment (`payments.refund.amount`). A driver without `refunds` throws `payments.capability`. Relay
refunds the payer itself, and the stores own their refunds. A refund of the whole payment sets the
order to `refunded` and ends its entitlements.

A dispute event moves a paid payment to `disputed`. A won dispute moves it back. A lost dispute sets
the payment and the order to `refunded` and ends the entitlements. Each step writes
`payments.disputed`.

A payment keeps each refund with its amount in `refund_log`, and the newest dispute in `dispute`.
`payments.refunded` gives the `refundedTotal` so far and the price in `paymentAmount`, so a handler
can compute a part. A payment that settles after its whole refund has `reversed: true` in
`payments.settled`.

### Payment Fees {#payment-fees}

A payment keeps the fee of its provider in minor units of its own currency, and `payments.settled`
carries it. A partner share counts from the price less this fee. No real driver of the framework
names a fee, so bind `PAYMENT_FEE` when you know the rate of your provider:

```ts
import { PAYMENT_FEE } from '@launchwrighthq/payments';

app.instance(PAYMENT_FEE, ({ driver, amount }) => (driver === 'stripe' ? { currency: amount.currency, minor: (amount.minor * 29n) / 1000n + 30n } : null));
```

A fee in another currency, below 0 or above the price is left out, and the service logs
`payments.fee.refused`.

### Reading Settled Payments {#reading-settled-payments}

`settledAfter({ after, from, to, limit })` gives the settled payments that changed in a time range,
with their refunds and their dispute. A recovery job reads it to replay an event that got lost.
`partners` and `referrals` both do.

## In-App Store Purchases {#in-app-store-purchases}

The `app-store` and `google-play` drivers sell in a mobile app. `checkout` needs `planRef`, the
store product id, and gives `{ kind: 'store', productId, accountToken }`. The app buys the product
with `accountToken` and posts the purchase to your route. The route confirms it:

```ts
const outcome = await app.get(PAYMENTS).confirmPurchase('app-store', { providerRef, productId, token });
```

The driver reads the purchase from the store API. It throws `payments.purchase.unverified` unless
the purchase names this app, this product and this payment. A store sells at its own price in the
buyer's currency, so the service compares no amount. A free trial settles with an amount of 0 and
grants the entitlements until the trial ends.

## Console Pages {#console-pages}

`paymentsConsole` of `@launchwrighthq/payments/console` adds the payment endpoints to the console.
The page `/payments` reads them. The same export folder gives the wire types `OrderView`, `OrderDetailView`, `PaymentView`, `RefundResultView` and `EntitlementView`. See [Console Pages](../basics/console-pages.md) for the shell:

```ts
import { consoleRoutes } from '@launchwrighthq/console';
import { paymentsConsole } from '@launchwrighthq/payments/console';

const consoleTable = consoleRoutes(app, { extensions: [paymentsConsole] });
```

| Route id | Method and path | Permission |
|---|---|---|
| `console.payments.orders.list` | `GET /v1/console/payments/orders` | `payments.read` |
| `console.payments.orders.get` | `GET /v1/console/payments/orders/:id` | `payments.read` |
| `console.payments.list` | `GET /v1/console/payments` | `payments.read` |
| `console.payments.refund` | `POST /v1/console/payments/:id/refund` | `payments.refund` |
| `console.payments.entitlements.list` | `GET /v1/console/payments/entitlements` | `payments.read` |

For a relay order, the order detail includes `relay.store`, `relay.connection` and `relay.delivery`.
The endpoint only returns orders from the tenant of the actor.

Send `{ requestId, amount?, reason? }` for a refund. Keep the ID and body for retries.
The refund goes through `PaymentService.refund`, so the audit row and the outbox event stay in the
service. Give the two permissions to a role as [Authorization](../security/authorization.md)
shows.

## Account Merges {#account-merges}

When the app has the `auth` module, boot registers the fold hook of `payments` before every other
hook. A merge of two users moves the orders and the entitlements of the folded user to the kept
user. It refuses with `payments.both_subscribed` when both users hold a paid subscription to one
product. A user with a settled payment gets the keeper weight `accounts.settledWeight` (default
100), so the paying account is the one that stays.

## Exchange Rates {#exchange-rates}

`FxService` (token `FX`) converts an amount in minor units to USD cents at the rate of one UTC
day. The table `payments.fx_rates` holds one rate per currency and day for every tenant. A day
with no rate takes the nearest earlier day that has one. A currency with no rate on or before the
day throws `payments.fx.no_rate`. The service never converts a missing rate at 1:1. The campaign
spend of [partners](partners.md#campaigns) converts through it.

```ts
import { FX } from '@launchwrighthq/payments';

const { usdMinor, rate } = await app.get(FX).convert(70_000n, 'EUR', '2026-12-14');
// rate.day is the day of the rate used, rate.usdPerUnit is for display.
```

`convert` takes a `number` or a `bigint`, so 18 decimals of ETH fit. It rounds once, half away
from zero. `rateOn(currency, day)` gives the rate alone. `FX_CURRENCIES` lists 50 fiat currencies
and BTC, ETH, TON, SOL and LTC, each with the digits of one minor unit. `toMinor(text, digits)`
turns a typed amount into minor units.

Turn the refresh on with the sources of config `payments.fx`:

```ts
payments: { fx: { sources: ['frankfurter', 'open-er-api', 'coingecko', 'binance'], drivers: { coingecko: { apiKey: env('COINGECKO_API_KEY') } } } }
```

Job `payments.fx.refresh` stores the newest rates on `fx.refresh.cron` (default every hour)
under a leader lock, so one replica calls the sources. `refresh()` stores today only. Call
`backfill(currencies, from, to)` before a conversion of past days, such as a spend import.
`backfillGaps(currencies, from, to)` asks the sources only for the days of the range without a
stored rate, and asks nothing when every day has one. The campaigns of `partners` call it before
each preview and write. An empty `sources` list, the default, schedules no job and reads the stored
rates only.

### Rate Sources {#rate-sources}

The `fx` driver kind gives the rates. A currency goes to the first source in `fx.sources` that
prices it, and to the next one when that call fails or leaves the code out.

| Driver | Prices | Past days |
|---|---|---|
| `frankfurter` | 28 fiat codes of the ECB, working days only | yes |
| `open-er-api` | every fiat code, the latest day only | no |
| `coingecko` | the five coins, up to 365 days back; `apiKey` is an optional demo key | yes |
| `binance` | the daily USDT close of the coins; TON is not traded there | yes |
| `fake` | the `rates` of its config on every day, and `set(code, value, day?)` in a test | yes |

A fiat source quotes units per USD (`per_usd`), and a coin source USD per unit (`usd_per_unit`).
The stored rate keeps every digit that the source sent. Add a source of your own with
`app.get(FX_SOURCES).extend(name, factory)` in `register()`, and run `fxContract(kit)` of
`@launchwrighthq/payments/testing` on it.

## Testing {#testing}

The `fake` driver keeps every checkout in memory and signs its webhooks as Stripe does, so a test
runs the real webhook path. `fake.sign(body)` gives the raw bytes and the headers. This test sells
the Pro plan of `podcasts`, settles it, replays the webhook and refunds it:

```ts
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { ENTITLEMENTS, type FakePaymentDriver, PAYMENT_DRIVERS, PAYMENTS, paymentSettled, paymentsProvider } from '@launchwrighthq/payments';
import { settlementTables } from '@launchwrighthq/payments/testing';
import { outbox, outboxDeliveries, queueProvider } from '@launchwrighthq/queue';
import { rbacProvider } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const listener = { tenantId: TENANT, type: 'user' as const, id: 'listener-1' };
const admin = { userId: 'admin-1', tenantId: TENANT, via: 'system' as const };

describe('podcasts pro plan', () => {
  let app: App;
  let fake: FakePaymentDriver;

  beforeEach(async () => {
    app = createApp({
      providers: [dbProvider, rbacProvider, auditProvider, queueProvider, paymentsProvider],
      config: { db: { driver: 'pglite' }, payments: { default: 'fake' } },
    });
    await app.boot();
    await createTables(app.get(DB), [...settlementTables, outboxDeliveries, auditLog]);
    fake = app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
  });

  afterEach(async () => {
    await app.shutdown();
  });

  async function buyPro() {
    const started = await app.get(PAYMENTS).checkout({
      subject: listener,
      price: { currency: 'USD', minor: 999 },
      title: 'Podcasts Pro',
      features: [{ feature: 'pro', days: 30 }],
    });
    const paid = fake.sign({
      id: 'evt_1',
      type: 'payment.updated',
      providerRef: started.payment.providerRef as string,
      status: 'succeeded',
      amount: { currency: 'USD', minor: '999' },
    });
    return { ...started, paid };
  }

  it('grants pro once when the provider repeats a webhook', async () => {
    const seen: string[] = [];
    outbox.on(paymentSettled, async (event) => {
      seen.push(event.payload.orderId);
    }, { name: 'podcasts.pro-welcome' });
    const { order, paid } = await buyPro();

    expect(await app.get(PAYMENTS).handleWebhook('fake', paid.raw, paid.headers)).toBe('settled');
    expect(await app.get(PAYMENTS).handleWebhook('fake', paid.raw, paid.headers)).toBe('duplicate');
    await outbox.relay();

    expect(await app.get(ENTITLEMENTS).has(listener, 'pro')).toBe(true);
    expect(seen).toEqual([order.id]);
  });

  it('takes pro back after a full refund', async () => {
    const { order, payment, paid } = await buyPro();
    await app.get(PAYMENTS).handleWebhook('fake', paid.raw, paid.headers);

    const refund = await app.get(PAYMENTS).refund(admin, payment.id, undefined, 'asked by the listener');

    expect(refund.status).toBe('succeeded');
    expect((await app.get(PAYMENTS).getOrder(TENANT, order.id))?.state).toBe('refunded');
    expect(await app.get(ENTITLEMENTS).has(listener, 'pro')).toBe(false);
  });
});
```

`settlementTables` holds the tables that settlement writes: the payment tables and the `queue`
inbound and outbox tables. `createPaymentsTestDb()` gives a ready PGlite database with them. The
actor `via: 'system'` passes the permission check. `fake.setStatus(ref, status)` sets what a poll
reads, and `fake.setProof(ref, proof)` sets what the crypto proof reads.

`@launchwrighthq/payments/testing` also gives `paymentContract(kit)` and `chainContract`. A driver
of your own runs them with `runContract`. Every driver of the module passes the suite, and the
real providers replay recorded HTTP fixtures, so no test calls a live provider.

The `fake` fx source prices a day that a test sets. Store the rates, then convert:

```ts
import { FX, FX_SOURCES, type FakeFxSource } from '@launchwrighthq/payments';

(app.get(FX_SOURCES).driver('fake') as FakeFxSource).set('EUR', '0.92', '2026-12-08');
await app.get(FX).backfill(['EUR'], '2026-12-08', '2026-12-14');
```

`PaymentEvents.apply` takes an optional `{ tx }` and then applies the event in the transaction of
the caller. See [Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module payments](../reference/modules/payments.md): the config keys, the env keys and the tables.
- [Driver kind payment](../reference/drivers/payments-payment.md): the payment driver contract.
- [Driver kind chain](../reference/drivers/payments-chain.md): the on-chain reader contract.
- [Driver kind fx](../reference/drivers/payments-fx.md): the exchange rate source contract.
- [Events](../digging-deeper/events.md): the outbox and its delivery.
- [Authorization](../security/authorization.md): the leaves `payments.read` and `payments.refund`.
