# payments

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/payments` takes payments for a Launchwright project. It gives payment drivers
(`stripe`, `whop`, `relay`, `telegram-stars`, `app-store`, `google-play`, `fake`), orders and payments with one guarded state
change, a raw-body webhook route per driver, idempotent settlement, an on-chain proof for crypto,
a reconcile poller, entitlements, and outbox events. Spec sections 2.11.6 and 2.22 describe it.
The module is TS only.

## What it gives

| Part | Exports |
|---|---|
| Service | token `PAYMENTS`, `PaymentService`: `checkout`, `subscribe`, `retry`, `confirmPurchase`, `handleWebhook`, `apply`, `refund`, `cancelSubscription`, `reconcile`, `retryEvents`, `settledAfter`, `getOrder`, `getPayment`, `paymentsOf`, `listOrders` |
| Fees | token `PAYMENT_FEE`, `PaymentFeeHook`. See "Fees". |
| Entitlements | token `ENTITLEMENTS`, `EntitlementService`: `grant`, `revoke`, `has(subject, feature)`, `list(subject)` |
| Drivers | token `PAYMENT_DRIVERS`, `PaymentManager`, `PaymentDriver`, `StripePaymentDriver`, `WhopPaymentDriver`, `RelayPaymentDriver`, `TelegramStarsPaymentDriver`, `AppStorePaymentDriver`, `GooglePlayPaymentDriver`, `FakePaymentDriver` |
| Chain readers | token `CHAIN_READER`, `ChainReader`, `EvmRpcChainReader`, `FakeChainReader` |
| Exchange rates | token `FX`, `FxService`: `rateOn`, `convert`, `exchange`, `refresh`, `backfill`, `backfillGaps`; token `FX_SOURCES`, `FxSourceManager`, `FxSource`, `FrankfurterFxSource`, `OpenErApiFxSource`, `CoingeckoFxSource`, `BinanceFxSource`, `FakeFxSource`; `FX_CURRENCIES`, `fxCurrency`, `findFxCurrency`, `FX_BASE`. See "Exchange rates". |
| State changes | `transition`, `canTransition`, `ORDER_TRANSITIONS`, `PAYMENT_TRANSITIONS` |
| Money | `Money` (`{ currency, minor: bigint }`), `money`, `toMinor`, `toMajor`, `currencyDecimals`, `moneyJson` |
| Routes | `paymentsRoutes` (default export of `routes.mts`), `webhookRoutes(bodyLimit)`, `receiveWebhook` |
| Jobs | `reconcileJob` (`payments.reconcile`), `RECONCILE_LOCK`, `eventsRetryJob` (`payments.events.retry`), `EVENTS_RETRY_LOCK`, `fxRefreshJob` (`payments.fx.refresh`), `FX_REFRESH_LOCK` |
| Events | `paymentSettled`, `paymentRefunded`, `subscriptionUpdated`, `paymentDisputed` |
| Tables | `orders`, `payments`, `credits`, `entitlements`, `providerEvents`, `reversals`, `fxRates` (also from `@launchwrighthq/payments/schema`) |
| Leaves | `paymentsPermissions`: `payments.read`, `payments.refund` |
| Account merge | `paymentsFoldHook({ settledWeight })`, `BOTH_SUBSCRIBED`, `LIVE_SUBSCRIPTION_STATES`, `SETTLED_PAYMENT_STATES`. See "Account merge". |
| Provider | `paymentsProvider`, config schema `paymentsConfig` |
| Testing | `@launchwrighthq/payments/testing`: `paymentContract(kit)`, `chainContract`, `fxContract(kit)`, `createPaymentsTestDb`, `settlementTables` |

The provider requires `db`, `rbac`, `audit` and `queue`. The routes use `http`.

## Config keys

Section `payments`:

| Key | Default | Meaning |
|---|---|---|
| `default` | `fake` | The driver of a checkout that names none. |
| `drivers.<name>` | `{}` | The config of each driver. Only the default driver and the drivers named here take checkouts and webhooks. |
| `reconcile.enabled` | `true` | Schedules job `payments.reconcile`. |
| `reconcile.cron` | `* * * * *` | The cron of the job, in UTC. |
| `reconcile.maxAgeMs` | 48 h | An open payment older than this is not polled, and it expires. |
| `reconcile.lateFillMaxAgeMs` | 48 h | A `failed` or `expired` payment of a deposit-address driver is polled for a late fill until this time after its last change (`updated_at`). |
| `reconcile.batch` | `100` | The most open payments that one pass reads per driver, and the most closed payments too. |
| `orderTtlMs` | 48 h | A pending order expires after this time. A late payment still pays it. |
| `webhookBodyLimit` | `256kb` | The body limit for `webhookRoutes(cfg.webhookBodyLimit)`. |
| `quotes.reuseMs` | 25 min | `retry` gives back an open payment of the same method younger than this. `0` turns reuse off. |
| `quotes.perOrderPerHour` | `10` | The most payment attempts of one order in one hour. More throw `payments.quote.limit`. |
| `events.store` | `false` | Stores each checked webhook event in `payments_events`. See "Stored events". |
| `events.cron` | `* * * * *` | The cron of job `payments.events.retry`, in UTC. |
| `events.maxAttempts` | `12` | The tries of one stored event. Then it is `unmatched` (it still waits) or `failed`. |
| `events.backoffMs` | 1, 5, 15, 60 min | The wait before each next try. The last value repeats. |
| `events.batch` | `100` | The most stored events that one pass reads. |
| `accounts.settledWeight` | `100` | The keeper weight of a user with a settled payment when two users merge. `0` gives none. |
| `fx.sources` | `[]` | The fx drivers in the order `FxService` asks them. Empty: no refresh, and conversions read the stored rates only. |
| `fx.drivers.<name>` | `{}` | The config of each fx driver. |
| `fx.refresh.enabled` | `true` | Schedules job `payments.fx.refresh` when `fx.sources` names a source. |
| `fx.refresh.cron` | `0 * * * *` | The cron of the job, in UTC: once an hour. |
| `fx.currencies` | every code of `FX_CURRENCIES` but USD | The codes that the refresh asks for. A code outside the list fails the config parse. |
| `fx.fixed` | `{}` | USD for one unit of a currency without a market rate, as a decimal string, for example `{ XTR: '0.013' }`. A code of `FX_CURRENCIES` fails the config parse. |

Boot builds the default driver and each configured driver. A missing or bad key fails boot with
`BootError` that names the key, for example `payments.drivers.stripe.secretKey`, and the env file.

## Drivers

| Driver | Config (required in bold) | Capabilities |
|---|---|---|
| `stripe` | **`secretKey`**, **`webhookSecret`** (`whsec_`), `accountId`, `environment` (`production` or `sandbox`), `apiVersion` (`2026-10-28.endive`), `apiUrl`, `toleranceSec` (300), `methods` | `hostedCheckout`, `subscriptions`, `refunds`, `webhooks` |
| `whop` | **`apiKey`**, **`webhookSecret`** (`ws_`), **`accountId`** (`biz_`), `productId`, `environment` (`production` or `sandbox`), `apiVersionDate`, `toleranceSec` | `hostedCheckout`, `subscriptions`, `refunds`, `webhooks` |
| `relay` | **`apiKeys`** (one or more), **`treasury`**, **`settlement`** (`chainId`, `token`, `decimals`, `currency` `USD`), **`methods`**, `rpcUrls`, `apiUrl`, `quoteTtlMs` (30 min) | `depositAddress`, `webhooks`, `needsPolling` |
| `telegram-stars` | `botToken`, **`webhookSecret`**, `apiUrl` | `hostedCheckout`, `subscriptions`, `refunds`, `webhooks` |
| `app-store` | **`issuerId`**, **`keyId`**, **`privateKey`** (the `.p8` PEM), **`bundleId`**, `environment` (`both`, `production` or `sandbox`), `roots` (Apple Root CA - G3) | `storePurchase`, `subscriptions`, `webhooks` |
| `google-play` | **`packageName`**, **`serviceAccount`** (`client_email`, `private_key`, `token_uri`), **`pushAudience`**, `pushEmail`, `jwksUrl`, `voidLookbackMs` (`86400000`) | `storePurchase`, `subscriptions`, `webhooks` |
| `fake` | `secret`, `checkout` (`redirect` or `deposit`), `polling`, `proofs`, `embed`, `currencies`, `subscriptionPeriodDays` | all but `needsPolling`, `embeddedCheckout` and `storePurchase` by default |

The `whop` driver also has `embeddedCheckout`: a checkout with `ui: 'embed'` gives `{ kind: 'embed',
params: { checkoutConfigurationId, environment } }` for the Whop embed in the page, and the stored
checkout keeps the same parameters.

Each driver owns its webhook check, because the providers differ. Every compare uses `safeEqual`
over the raw body bytes.

| Driver | Check |
|---|---|
| `stripe` | `Stripe-Signature: t=<t>,v1=<hex>`: HMAC-SHA256 of `<t>.<raw body>` with the `whsec_` secret. Any `v1` entry can match. `t` must be within 300 s. |
| `whop` | Standard Webhooks: `webhook-signature` holds `v1,<base64>` entries of HMAC-SHA256 over `<webhook-id>.<webhook-timestamp>.<raw body>`. The key is the UTF-8 bytes of the whole `ws_` secret, prefix included, as the Whop SDK `unwrapWebhook` does it. A generic Standard Webhooks library base64-decodes the key, so it fails. The timestamp must be within 300 s. |
| `relay` | `X-Signature-SHA256`: hex HMAC-SHA256 of `<X-Signature-Timestamp>.<raw body>` keyed with the API key. The driver tries each key of `apiKeys`. The timestamp (seconds or milliseconds) must be within 300 s. |
| `telegram-stars` | Telegram signs no payload. `X-Telegram-Bot-Api-Secret-Token` must equal `webhookSecret` (the `secret_token` of `setWebhook`). |
| `app-store` | App Store Server Notifications v2: the body is `{ signedPayload }`, a JWS (ES256) whose `x5c` chain must end on a root of `roots`, with Apple's marker extensions on the leaf and the intermediate. The signed transaction inside is checked the same way. |
| `google-play` | A Pub/Sub push: `Authorization: Bearer` holds an RS256 token of Google, checked against Google's JWKS (read again once for an unknown `kid`), with `aud` equal to `pushAudience` and a verified `email` equal to `pushEmail`. |

Driver notes:

- `stripe` uses Checkout Sessions (`mode: payment` or `subscription`, inline `price_data` or a
  `planRef` price), Refunds by payment intent, `cancel_at_period_end` or `DELETE` for a cancel, and
  the Billing portal. It reads `checkout.session.*`, `refund.created`, `refund.updated`, `refund.failed`,
  `charge.dispute.created`, `charge.dispute.closed`, `customer.subscription.*` and `invoice.paid`.
  For subscription charges it checks the first invoice or renewal against one complete PaymentIntent
  and one subscription line. Stripe's invoice supplies the paid period.
- `whop` creates a checkout configuration with a hidden inline variant per order
  (`force_create_new_plan`), or uses `variant_id` when the checkout has a `planRef`. Prices go to
  Whop in major units. A renewal names the membership and the new charge. Status reads and refunds
  use the saved charge or search the payment pages for the exact checkout configuration.
  A shared variant alone cannot identify the payment.
- `relay` quotes a strict `EXACT_OUTPUT` deposit address per payment (`POST /quote/v3`) and sends
  12 request fields only, because Relay answers 400 for an unknown field. It throws
  `payments.provider.answer` for an answer with no `strict` deposit address, with a recovery
  address other than the treasury, or for another amount or asset. An error answer of Relay throws
  `payments.provider.answer` with `status`, `errorCode` and `requestId` in the context. The stored
  checkout keeps the request id of the quote as `quoteRequestId`, for a trace at Relay. Relay
  `failure` reads as `confirming`, because Relay can still retry it, and Relay `refund` reads as
  `failed`. A `confirming` payment older than `reconcile.maxAgeMs` expires, and a late fill still
  settles it. The driver logs the warning `payments.relay.deprecated` once per process and path
  when an answer has a `Deprecation` header. The webhook is a hint: the service reads
  `GET /requests/v3` for the deposit address, and `verifySettlement` sums the ERC-20 transfers of
  the settlement token to the treasury in the fill transactions on chain, with one proof part per
  transaction (`<chain id>:<hash>`). Relay's word alone never pays an order. The proof needs a `CHAIN_READER` binding or `rpcUrls` for the settlement chain,
  else boot fails with key `payments.drivers.relay.rpcUrls`. Relay refunds the payer itself, so
  the driver has no `refunds`.
- `telegram-stars` sells through `createInvoiceLink` in `XTR` with the payment id as the invoice
  payload. A Stars subscription is fixed at 30 days (`subscription_period` 2592000) and at most
  10,000 Stars per period. The driver declares both in `limits`, so `subscribe` refuses another
  period or a higher price with `payments.limit`. A `pre_checkout_query` gets its answer from the
  service (`answerPreCheckoutQuery`) after it checks the payment and the amount. Refunds are whole
  (`refundStarPayment`). A cancel stops the next charge only (`editUserStarSubscription`). Stars
  go to the bot that made the invoice: a checkout with `seller` (a bot id) creates the invoice with
  that bot's token, the payment keeps `seller`, and its refund and cancel go through the same bot.
  The `telegram` stars submodule sets `sellerTokens` from the bot registry. Without a seller, the
  driver uses `botToken`, and a call with neither throws `payments.stars.seller`. A renewal
  (`is_recurring` and not `is_first_recurring`) is a renewal charge.
- `whop` reads revenue from `subtotal` before `total`, because an exclusive tax is not the
  seller's. A paid renewal (no checkout configuration, a membership) is a renewal charge.
  `dispute.created` opens a dispute; `dispute.updated` with status `won` or `lost` ends it.
- `app-store` and `google-play` sell in the app. `checkout` needs `planRef`, the store product id,
  and gives `{ kind: 'store', productId, accountToken }`. The app buys the product with
  `accountToken` (the payment id) as the App Store `appAccountToken` or the Play
  `obfuscatedAccountId`, then posts the purchase. The project's route calls
  `PaymentService.confirmPurchase(driver, { providerRef, productId, token })` with the signed
  transaction (App Store) or the purchase token (Play). The driver reads the purchase from the
  store API and refuses it with `payments.purchase.unverified` unless it names this app, this
  product and this payment, and a subscription entitles now. A purchase that another payment
  holds settles nothing (`already`). Play acknowledges the purchase in this check. Notifications
  bring the same settlement, renewals (a new transaction of the same original transaction, or
  Play `SUBSCRIPTION_RENEWED`), refunds (`REFUND`, `REVOKE`, a voided Play order that the voided
  list confirms) and renewal states. A Play subscription ref is `<product id>:<purchase token>`,
  and `cancelSubscription` stops its next charge. An App Store subscription is canceled on the
  device only. Neither driver refunds: the store owns refunds.

  A store sells at its own price in the buyer's currency, so a store payment settles on the
  product and the period that the store verified, and the service compares no amount. The event
  must name the product of the store checkout (`productId`), else the outcome is `mismatch`, the
  payment stays open with `last_error`, and nothing is granted. The payment records the order
  price as `received`. A free trial (App Store `offerDiscountType` `FREE_TRIAL`, Play
  `offerPhase.freeTrial`) settles with `received` 0 and grants the entitlements until the trial
  ends. The order's subscription state is then `trialing`, and `payments.settled` has `trial: true`
  and an amount of 0. The first paid period after the trial arrives as a renewal.

## Merchant accounts

Use one alias per merchant in `payments.drivers`. Set `driver` to `whop` or `stripe`.
Pass the alias as `driver` to `checkout` or `subscribe` and use it in
`POST /payments/webhooks/:driver`. Each alias needs separate credentials and a separate webhook
secret. For several merchants set `accountId` and `environment` on each alias.
Use separate databases for sandbox and production. The manager rejects a mix of environments.
The first saved connection sets the environment for all future connections in the database.
During webhook key rotation you can set `previousWebhook: { secret, expires }` with a UTC expiry.

The service checks the credentials with the provider before a direct operation. It saves the first
verified account, environment and provider for each alias. After a key rotation the account must
still match. A previous order without a saved merchant blocks use with `payments.merchant.unverified`.
Use a system actor and call `payments.migrateMerchant(actor, alias, { account, environment })`.
The preview checks the current account and each saved checkout, charge and subscription with
provider reads. It lists payment IDs with conflicting evidence. A failed or newly created attempt
without a checkout or charge reference appears in `quarantined`. It keeps its original state and
cannot bind a new checkout. These attempts do not block other sales. Resolve all conflicts
before you repeat the call with `{ expected: preview.digest, reason }` as its fourth argument.
The migration saves the assignment and its audit row in one transaction. Repeating the same
request preserves the original rows, request keys and event history.

The optional payment relay calls `registerRelay` when the app boots. The relay owns its aliases.
Generic checkout, retry and webhook requests cannot use them. The relay calls `reserveCheckout` and
`completeCheckout` in its own transactions. The order and payment stay in the payments ledger.
On the consumer, pass `offer: { product, plan }` to the `payment-relay` driver. The service checks
the signed payment and checkout identifiers together before it acknowledges a delivery.

## Rules

- **Minor units.** Every amount is a `bigint` of minor units with its currency. A price is copied
  onto the order at order time.
- **One guarded change.** Orders (`pending`, `paid`, `expired`, `canceled`, `refunded`) and payments
  (`created`, `pending`, `confirming`, `succeeded`, `failed`, `expired`, `disputed`,
  `partially_refunded`, `refunded`) change state only through `transition()`: one `UPDATE ... WHERE state IN (from)`. A
  change outside the rules throws `payments.transition.invalid`. A row that another writer moved
  first throws `payments.transition.conflict`. An expired order or payment can still be paid,
  because a late crypto payment is real money.
- **A fill after a refund.** A `failed` payment moves to `succeeded` only when its driver has
  `depositAddress` and `verifySettlement` gives a proof that covers the price. Its `pending` or
  `expired` order then becomes `paid`. Any other success for a `failed` payment changes nothing,
  and the service logs `payments.event.refused` with the payment id and the driver.
- **Idempotent settlement.** `(driver, provider_ref)` is a unique key of the payments table. The
  route passes the provider's event id to `dedupeInbound` of `queue`, in the same transaction as the
  state change, so a replayed webhook answers `duplicate`. The service locks the payment row, so a
  webhook and a poll that come together settle once (`already`).
- **Outbox.** `payments.settled`, `payments.refunded` and `payments.subscription_updated` are
  written with `writeOutbox` in the transaction of the change. `payments.checkout_started` is
  written in the transaction of a new order, once per order. Listen with `outbox.on(...)`. The
  settled, refunded and disputed events of one payment share the ordering key `payment:<payment
  id>`, so they arrive in the order of the changes. An event that was written before an upgrade
  can lack `fee`, `reversed`, `paymentAmount` and the `refundedTotal` of a dispute.
- **Reversals.** `payments.refunded` names the refund (`refundRef`), its `amount`, the
  `refundedTotal` so far and the `paymentAmount`. `payments.disputed` names the `state` (`open`,
  `won`, `lost`), the same two totals and the `disputeRef`. A payment that settles after its whole
  refund or its lost dispute has `reversed: true` in `payments.settled`.
- **Proof.** For a driver with `verifySettlement`, the proof is read before the transaction. One
  fill pays one price. A settled payment records what it took from each part of its proof
  (`SettlementProof.parts`, else the whole proof) in `payments_credits`, and the service locks each
  part (advisory lock `PROOF_LOCK` per part ref). A later payment whose proof names the same part
  gets only what the settled payments left of it, also when its proof names more parts.
- **Underpaid.** Less money than the price, or another currency, leaves the payment open with
  `last_error`, and settles nothing. A store payment has no amount check (see the store drivers).
- **Duplicate payment.** A second payment of a paid order succeeds, the order stays paid by the
  first, and the event has `duplicate: true` for the console.
- **Order of events.** A refund, a dispute or a renewal that names a payment or an order that is
  not paid yet throws `payments.not_settled`. The webhook route answers 409, the event id stays
  unused, and the provider delivers it again later. With `events.store`, the event is stored and
  the route answers 200 `stored` (see "Stored events").
- **Renewals.** An event with `renewal` (a Stars or Whop renewal, an App Store `DID_RENEW`, a Play
  `SUBSCRIPTION_RENEWED`) writes a new `succeeded` payment row for its charge ref on the paid
  order, extends the entitlements, and writes `payments.settled` with `renewal: true`. One charge
  ref writes one row. A refund of the renewal finds that row by its charge ref.
- **Disputes.** An event with `dispute` moves a paid payment to `disputed` (`open`), back to the
  state it had before the dispute (`won`: `succeeded`, or `partially_refunded` after a partial
  refund), or to `refunded` (`lost`: the order is `refunded` and its entitlements end).
  Each step writes `payments.disputed`. A refund during an open dispute counts too, and a whole
  refund ends in `refunded`.
- **Retry.** `retry(orderId, method, { customer, returnUrls, ui })` adds a payment attempt to a
  `pending` or `expired` order, for example with another chain or asset. An open payment of the same
  method younger than `quotes.reuseMs` comes back with `reused: true` and no provider call. Past
  `quotes.perOrderPerHour` attempts in one hour it throws `payments.quote.limit`. A paid order
  throws `payments.order.not_payable`. An earlier payment of the order still settles it. In the
  frame of a tenant, an order of another tenant throws `payments.not-found`.
- **Webhook lookups.** A webhook names no tenant, so the lookup by `(driver, provider_ref)` reads
  across tenants. Each write after it is scoped to the payment's tenant.
- **Unresolved writes.** A timeout can follow a successful checkout. The payment stays in
  `created` and a retry throws `payments.checkout.uncertain`. Resolve the original payment first.
  A direct refund reserves the requested amount under a payment lock. Another refund waits for
  confirmation. A second cancellation with the same terms returns after the first one succeeds.
  Once Stripe confirms a scheduled cancellation, you can still cancel the subscription at once.

## Fees

A payment keeps the `fee` of its provider in minor units of its own currency, and
`payments.settled` carries it. The fee comes from `PaymentEvent.fee` of the driver, else from the
hook that a project binds to `PAYMENT_FEE`:

```ts
app.instance(PAYMENT_FEE, ({ driver, amount }) => (driver === 'stripe' ? { currency: amount.currency, minor: (amount.minor * 29n) / 1000n + 30n } : null));
```

The hook runs in the transaction of the settlement (`tx`), so it makes no network call. Without a
fee, `fee` is null and the payment counts by its price. A fee in another currency, below 0 or
above the price is left out, and the service logs `payments.fee.refused`. A trial has no fee.
Of the shipped drivers, only `fake` names a fee.

## Reading settled payments again

`settledAfter({ after, from, to, limit, where })` gives the settled payments of every tenant by
their last change, with the payloads that their events carried:
`{ payments: [{ tenantId, paymentId, settledAt, changedAt, settled, refunds, dispute }], next }`.
`next` is the cursor of the next page, or null. `where` adds a condition on the tables `payments`
and `orders`, such as `not exists` over a table of the caller. A payment that changes comes again,
so a consumer writes on its own key. The method checks no actor: call it from a job only.

## Entitlements

A subject is `{ tenantId, type: 'user' | 'org', id }`. A row holds one feature, its source
(`order`, `subscription` or `manual`), the source ref (the order id), `valid_from`, `valid_until`
(null: no end), `revoked_at` and `metadata` (null, or facts of the product that the module never
reads).

- A paid one-time order grants each feature of `features` for its `days`, or with no end. With
  `days`, the grant uses `after: 'running'`, so a second purchase adds its full days to the first.
- `grant({ after: 'running' })` starts after the rows of the subject and feature that have not ended,
  and keeps its length. It takes an earlier gap only when all of it fits there. With no such row, or
  with a row that has no end, it starts at `validFrom`. Two grants at once wait for each other.
- `grant({ once: true, sourceRef })` adds one row per tenant, feature, source and source ref. A second
  call returns the first row, also a revoked one, and changes nothing. Without `sourceRef` it throws
  `payments.entitlement.once`.
- A paid subscription grants its features until the period end of the event, else for
  `periodDays`. `active` and `trialing` events move the end later and never earlier, so an old
  event that arrives late cannot shorten a period. `past_due` keeps the paid period. `canceled`
  ends the rows at the period end.
- A full refund revokes the rows of the order. The later rows of the feature keep their start.
- `has` and `list` read the rows in force. A row that waits for its start is in `page` only.
- `revoke` ends the active rows of the feature and the rows that wait for their start.
- `grant` and `revoke` with `actor` write an audit row.

## Routes and permissions

`POST /payments/webhooks/:driver` (route id `payments.webhook`) reads the raw body, lets the
driver check it, and answers `200 { ok: true, outcome }`, also for a replay. A failed check gives
401, a signed body that is not JSON gives 400, and a driver that is not configured gives 404. The
route has no CSRF check: the provider's signature is the check.

`refund` needs `payments.refund`. `cancelSubscription(actor, orderId, { atPeriodEnd })` stops at the
end of the period unless `atPeriodEnd` is false. It is open to the subject's own user, and needs
`payments.refund` for anyone else. `listOrders` needs `payments.read`, except for the actor's own
orders. An actor with `via: 'system'` passes.

The console reads go through `pageOrders`, `pagePayments` (both need `payments.read`) and
`EntitlementService.page`. Each gives `{ rows, total }` for one tenant, newest first, with a page
limit of 1 to 200. `refund` takes an optional `reason`, and the audit row keeps it in `meta`.

## Console

`@launchwrighthq/payments/console` gives the extension `paymentsConsole` and the wire types
`OrderView`, `OrderDetailView`, `PaymentView`, `RefundResultView` and `EntitlementView` (each
with its zod `...Schema`). The leaves come from `paymentsProvider`, so the extension adds no leaf.

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.payments.orders.list` | GET | `/v1/console/payments/orders` | `payments.read` |
| `console.payments.orders.get` | GET | `/v1/console/payments/orders/:id` | `payments.read` |
| `console.payments.list` | GET | `/v1/console/payments` | `payments.read` |
| `console.payments.refund` | POST | `/v1/console/payments/:id/refund` | `payments.refund` |
| `console.payments.entitlements.list` | GET | `/v1/console/payments/entitlements` | `payments.read` |

Each list gives `{ rows, total }`, newest first, with `page` and `pageSize` (default 25, max
200). The orders filter by `state`. The payments filter by `state` and `driver`. The
entitlements filter by `userId` and `feature`, and each row tells if it is `active` now. One
order comes with its payments. Amounts are minor units as decimal strings.

The refund body is `{ requestId, amount?, reason? }`. `amount` is minor units (a number or a decimal
string). Omit it to refund the rest of the payment. Assign one request ID per refund in a tenant.
Reuse that ID for retries. Changing the amount, payment or reason for a direct refund with that
ID gives HTTP 409 with `payments.refund.conflict`. The refund goes through
`PaymentService.refund`, so the guarded transition, the outbox event and the audit row stay in the
service, and the endpoint writes no second audit row. A refusal answers with its code: 403 for
`payments.denied`, 404 for `payments.not-found`, 409 for `payments.refund.state` and
`payments.capability`, 400 for `payments.refund.amount`.

```ts
consoleRoutes(app, { extensions: [paymentsConsole] });
```

## Reconcile

Job `payments.reconcile` runs `PaymentService.reconcile()` under leader lock `payments.reconcile`,
so one replica polls. For each configured driver with `needsPolling`, it reads `fetchStatus` of
each open payment younger than `reconcile.maxAgeMs` and applies it. For a driver that also has
`depositAddress`, it reads the `failed` and `expired` payments too, so a fill whose
webhook was lost still pays its order. That set holds the payments that changed within
`reconcile.lateFillMaxAgeMs`, measured from `updated_at`, and has a batch of its own of
`reconcile.batch`. It reads the payments that were never checked first, newest first, then the
ones checked least recently. Each read sets `checked_at` and leaves `updated_at` as it is.
`checked` and `changed` of the summary count both sets. A failed read is logged and counted, and
the pass goes on. It then expires the older open payments of those drivers (`confirming` too for a
driver with `depositAddress`) and the orders still pending after `orderTtlMs`.

## Stored events

With `events.store`, each checked webhook event (not a pre-checkout question) is a row of
`payments_events`, keyed by driver and event id, then applied. An event that waits for its payment
answers 200 `stored`: the row is `retry` with a next time from `events.backoffMs`, and job
`payments.events.retry` (leader lock `payments.events.retry`) applies it again. A refund or a
dispute that waits also leaves a tombstone in `payments_reversals`: its payment still settles when
it arrives, but it grants nothing, and the stored reversal then moves it on. After
`events.maxAttempts` tries, a waiting event is `unmatched` and an event that failed for another
cause is `failed`, each logged as `payments.event.unmatched`. A second delivery of a processed
event answers `duplicate`.

## Account merge

When the app has `auth`, `boot()` registers the fold hook of `payments` (`order` 10, before
every other hook) in the `db` token `ACCOUNT_FOLD_HOOKS`:

| Step | Rule |
|---|---|
| `refuse` | `payments.both_subscribed` when both users hold a paid subscription order of one product (`planRef`, else the title) whose `subscriptionState` is `active`, `trialing` or `past_due` (no state counts as `active`). |
| `rank` | `accounts.settledWeight` for a user with a `succeeded` or `partially_refunded` payment, else none. |
| `fold` | Moves the orders (their payments go with them) and the entitlements of the folded user to the kept user. Both sets of entitlements stay. A second run moves nothing. |

## Exchange rates

`FxService` (token `FX`) converts an amount to USD at the rate of a day. Campaign spend and other
reports use it. A project turns the refresh on with the four keyless sources:

```ts
payments: { fx: { sources: ['frankfurter', 'open-er-api', 'coingecko', 'binance'], drivers: { coingecko: { apiKey: env('COINGECKO_API_KEY') } } } }
```

| Method | What it does |
|---|---|
| `rateOn(currency, day, { tx }?)` | The stored rate of `day`, else of the nearest earlier day that has one: `{ currency, day, value, quoted, usdPerUnit, source }`. `day` in the answer is the day of the rate used. USD gives the rate 1. |
| `convert(amountMinor, currency, day, { tx }?)` | `{ usdMinor, rate }`: the amount in USD cents, rounded once, half away from zero, with exact decimals. `amountMinor` is a `number` or a `bigint` in the minor digits of `FX_CURRENCIES`. |
| `exchange(amountMinor, from, to, day, { tx }?)` | `{ minor, rate, day, source }`: the amount in the minor units of `to`, rounded once. `rate` is units of `to` for one unit of `from`, as a decimal string. One currency on both sides needs no rate. |
| `refresh()` | Stores the newest rate of each code from the sources. Job `payments.fx.refresh` calls it under leader lock `payments.fx.refresh`, so one replica calls the sources. |
| `backfill(currencies, from, to)` | Stores each day from `from` to `to` from the sources with the `history` capability. Call it before a conversion of past days, for example a spend import. A second run replaces the same rows. |
| `backfillGaps(currencies, from, to)` | `backfill` of the days from `from` to `to` that have no stored rate: only the codes with such a day, over the span of those days. It asks nothing when every day has a rate. The campaigns of `partners` call it before a conversion. |

A currency without a stored rate on or before the day is refused with `payments.fx.no_rate`. The
service never takes a missing rate as 1:1. A currency of `fx.fixed` has its rate on every day, with
the source `fixed`. Other errors: `payments.fx.currency` (a code outside
`FX_CURRENCIES`), `payments.fx.day` (not a `YYYY-MM-DD` day), `payments.fx.amount` (not a safe
integer). `refresh` and `backfill` log `payments.fx.source.failed` for a failed source and
`payments.fx.missing` for the codes that no source priced. Both return `{ written, sources, missing }`.

`FX_CURRENCIES` lists 50 fiat currencies and five coins, each with `kind` and `digits` (the decimals
of one minor unit): ISO 4217 for fiat (JPY, KRW, VND and CLP have 0), and the chain base unit for a
coin: BTC 8, ETH 18, TON 9, SOL 9, LTC 8. Convert a typed amount with `toMinor(text, digits)`.

A currency goes to the first source that prices it. When that call fails, or the answer leaves the
code out, the next source that prices it gets the code.

| fx driver | Prices | Config | `history` |
|---|---|---|---|
| `frankfurter` | 28 fiat codes of the ECB, working days only, dated by the publication day | `apiUrl`, `timeoutMs` | yes |
| `open-er-api` | every fiat code, dated by the UTC day of its daily update | `apiUrl`, `timeoutMs` | no |
| `coingecko` | the five coins; a past day at most 365 days back | `apiKey` (demo key, optional), `apiUrl`, `timeoutMs` | yes |
| `binance` | the `<CODE>USDT` daily close of the coins; TON is no longer traded there | `apiUrl`, `timeoutMs` | yes |
| `fake` | `rates` (one rate per code for every day; default EUR, GBP, JPY, BTC, TON) | `rates` | yes |

A fiat source quotes units per USD (`quoted: 'per_usd'`), a coin source USD per unit
(`'usd_per_unit'`). A project adds a source with `FX_SOURCES.extend(name, factory)` and runs
`fxContract(kit)` on it.

## Tables

`payments_orders`, `payments_payments`, `payments_credits`, `payments_entitlements`,
`payments_events` and `payments_reversals` (table keys `payments.orders`, `payments.payments`,
`payments.credits`, `payments.entitlements`, `payments.events`, `payments.reversals`). Orders, payments and entitlements have `tenant_id`. A
payment keeps `method` (the `PayMethod.id`), `seller`, `fee`, `refund_log` (each refund with its
amount and the total after it) and `dispute` (the newest one). Settlement also writes `queue_inbound`
and `queue_outbox`.

`payments_credits` holds one row per settled payment and proof part: the driver, the part ref, the
payment id and the amount in minor units. The backfill `ts/upgrades/0.24.0.mts` that `lw upgrade`
runs writes the rows of the payments that settled before the table, one per ref of each proof string,
and changes no payment row. A proof of several transactions gives each of them the whole amount,
because the share of each is not known. The backfill needs the table: run `lw upgrade --no-backfill`,
`lw db diff` and `lw db migrate`, then `lw upgrade --backfills-from <old version>`. Without the
table it stops with `payments.credits.missing`.

`payments_fx_rates` (table key `payments.fx_rates`) holds one rate per currency and UTC day, with
no tenant: `currency`, `day`, `value` (numeric, every digit the source sent), `quoted`, `source`
and `fetched_at`. The primary key is `(currency, day)`.

`payments_merchant_pins` binds a driver alias to one provider, account, environment and use.
`payments_merchant_quarantine` records unlinked historical attempts.
`payments_write_claims` holds direct refund and cancellation requests across restarts.
`payments_refund_requests` keeps the status and terms digest of each direct refund request.
`payments_orders.subscription_updated_at` records the time of the last subscription update.

## Example

```ts
import { buildHonoApp } from '@launchwrighthq/http';
import { outbox } from '@launchwrighthq/queue';
import { ENTITLEMENTS, PAYMENTS, paymentSettled, paymentsRoutes } from '@launchwrighthq/payments';

// launchwright.config.ts (part)
// payments: { default: 'stripe', drivers: { stripe: { secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET } } }

const subject = { tenantId, type: 'user' as const, id: userId };
const { checkout } = await app.get(PAYMENTS).checkout({
  subject,
  price: { currency: 'USD', minor: 999 },
  title: 'Pro pack',
  features: [{ feature: 'pro', days: 30 }],
  returnUrls: { success: 'https://app.example.com/paid', cancel: 'https://app.example.com/cart' },
});
// checkout.kind === 'redirect': send the buyer to checkout.url.

outbox.on(paymentSettled, async (event) => {
  // Runs after the commit, at least once. Drop a second delivery by event.id.
});

if (await app.get(ENTITLEMENTS).has(subject, 'pro')) {
  // The buyer holds the feature now.
}

const hono = buildHonoApp(app, [paymentsRoutes]); // POST /payments/webhooks/stripe
```

## User data

`payments_orders` and `payments_entitlements` name the buyer by `subject_type` and
`subject_id`, an id, and hold no personal column. Erasure keeps them as financial records.
`payments_events.event` holds each provider event in one shape (`eventJson`), never the raw
provider body: the refs, the status, the amounts, the product, the subscription and the dates. It
holds no email and no name. Some refs identify a person: the Telegram user id in the `chargeRef`
and the subscription ref of `telegram-stars` (`<user id>:<charge id>`), the deposit address in
the `providerRef` of `relay`, and the transaction hashes in `chain` and in the `ref` of
`payments_credits`. The table has no user id, so
erasure does not reach it.

## Tests

- `ts/tests/contract/payment.test.mts` runs `paymentContract` on each driver: the fake in
  memory, the real drivers against recorded HTTP answers in `fixtures/<provider>/`, with
  webhooks signed by signers in `ts/tests/support/kits.mts` that follow each provider document. A
  changed byte and re-serialised JSON fail every driver that signs the body.
- The fixtures follow the provider documents (Stripe API reference, Whop OpenAPI
  `2026-11-10-1`, docs.relay.link, the Telegram Bot API, Ethereum JSON-RPC, the App Store Server
  API and Notifications v2, the Play Developer API v3), with test ids. No sandbox recording exists
  yet. `fixtures/app-store/test-chain.json` is a test chain with Apple's marker extensions; the
  tests pin its root in `roots`. It is not Apple's, and its key signs nothing outside the tests.
- `ts/tests/live/` holds the live checks. The keys come from `.env.live`.
  `pnpm lw-test --live whop --direct` makes a sandbox order, prints the checkout URL, and
  waits 10 minutes for a payment with the card 4242 4242 4242 4242. It then reads the
  `payment.succeeded` delivery through `GET /webhooks/:id/deliveries` and applies it.
  `--live relay` quotes a deposit address on the Relay testnets API. Each run writes its ids to
  `.lw/live-evidence/<provider>.json`.
- `ts/tests/integration/services/payments.test.mts` replays one webhook four times at once, a
  webhook and two polls at once, and one refund twice at once on the Postgres of `lw test`. Each
  settles or refunds once.
- `ts/tests/contract/fx.test.mts` runs `fxContract` on the fake and on each fx driver against the
  answers recorded from its public API in `fixtures/fx/<driver>/`.
- `ts/tests/integration/jobs/fx-refresh.job.test.mts` runs the refresh job on two replicas at the
  same time on Postgres. The rate source is called once.
- The other unit tests run on PGlite.

## Links

- Reference: [payments](../../docs/site/reference/modules/payments.md).
- Guide: [Payments](../../docs/site/payments-growth/payments.md).
