---
title: Payment relay
sources:
  - modules/payment-relay/README.md
  - modules/payment-relay/env.toml
  - modules/payment-relay/module.toml
  - modules/payment-relay/ts/src/commands/payment-relay.command.mts
  - modules/payment-relay/ts/src/config.mts
  - modules/payment-relay/ts/src/drivers/storefront-payment/contract.mts
  - modules/payment-relay/ts/src/drivers/storefront-payment/fake.mts
  - modules/payment-relay/ts/src/drivers/storefront-payment/storefront-stripe.mts
  - modules/payment-relay/ts/src/drivers/storefront-payment/storefront-whop.mts
  - modules/payment-relay/ts/src/drivers/storefront-product/catalogue.mts
  - modules/payment-relay/ts/src/drivers/storefront-product/consumer.mts
  - modules/payment-relay/ts/src/drivers/storefront-product/contract.mts
  - modules/payment-relay/ts/src/drivers/storefront-product/fake.mts
  - modules/payment-relay/ts/src/http/server.mts
  - modules/payment-relay/ts/src/http/store.mts
  - modules/payment-relay/ts/src/index.mts
  - modules/payment-relay/ts/src/jobs/process.job.mts
  - modules/payment-relay/ts/src/provider.mts
  - modules/payment-relay/ts/src/routes.mts
  - modules/payment-relay/ts/src/schema.mts
  - modules/payment-relay/ts/src/services/after-sale.mts
  - modules/payment-relay/ts/src/services/browser.mts
  - modules/payment-relay/ts/src/services/browser/checkout.mts
  - modules/payment-relay/ts/src/services/browser/storefront-css.mts
  - modules/payment-relay/ts/src/services/catalogue.mts
  - modules/payment-relay/ts/src/services/checkout.mts
  - modules/payment-relay/ts/src/services/common.mts
  - modules/payment-relay/ts/src/services/effects.mts
  - modules/payment-relay/ts/src/services/history.mts
  - modules/payment-relay/ts/src/services/operation.mts
  - modules/payment-relay/ts/src/services/operator.mts
  - modules/payment-relay/ts/src/services/provider-adapter.mts
  - modules/payment-relay/ts/src/services/registry.mts
  - modules/payment-relay/ts/src/services/relay.mts
  - modules/payment-relay/ts/src/services/remote-callback.mts
  - modules/payment-relay/ts/src/services/remote-payment.mts
  - modules/payment-relay/ts/src/services/storefront-copy.mts
  - modules/payment-relay/ts/src/services/storefront-products.mts
  - modules/payment-relay/ts/src/services/storefront.mts
  - modules/payment-relay/ts/src/services/worker.mts
  - modules/payment-relay/ts/src/tokens.mts
synced:
  commit: 3327316ce
  hash: sha256:517a0f9237faf97933d273c07d3cb75d68f8cb7f978a2c9ebf1b6268e22b0671
---

# Payment relay

- [Introduction](#introduction)
- [Choose the drivers](#choose-drivers)
- [Configure Product X](#configure-product)
- [Register and route an offer](#route-offer)
- [Connect another project](#connect-project)
- [Recover a checkout](#recover-checkout)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

You can sell Product X on a single page. The catalogue reads its title, image and price from configuration.
The storefront needs no product tables. The relay and [payments](./payments.md) keep the records needed
for settlement, refunds and delivery.

## Choose the drivers {#choose-drivers}

Use `paymentsProvider` alone for direct Whop or Stripe payments. Add `paymentRelayProvider`
and mount `paymentRelayRoutes` on your store host for the relay. Register the session guard
for local buyers. Run the queue worker for receipts and delivery. Apply the database migrations
for payments and the relay before opening sales.

A connection names one merchant account. Choose the same name under `payments.drivers`
and `paymentRelay.connections`. Give each account separate credentials and one webhook endpoint.
The example uses a fake driver. For a real connection, set the payment driver to `whop` or
`stripe` and the matching adapter to `storefront-whop` or `storefront-stripe`.
Set `accountId` and `environment` on the payment driver.
Send signed events to `/payment-relay/webhooks/north_card` on the store host.

## Configure Product X {#configure-product}

Supply `tenantId`, `operatorId` and a private signing key through project configuration.
Serve the image at `/product-x.svg` on the same host. The price uses minor currency units.

```ts
const billing = { kind: 'recurring', unit: 'day', count: 30 } as const;
const product = {
  key: 'offer', title: 'Product X', artwork: 'product-x.svg', returnPath: '/',
  plans: [{ key: 'standard', title: 'Standard', currency: 'USD', minor: '1200', billing }],
};
const payments = { default: 'north_card', drivers: { north_card: { driver: 'fake' } } };
const paymentRelay = {
  installation: 'sample', environment: 'sandbox', operators: { alice: operatorId },
  stores: {
    north: {
      tenantId, host: 'shop.example.test', displayName: 'Sample Store', linkSecret,
      productDriver: 'catalogue', catalogue: [product],
    },
  },
  connections: {
    north_card: { store: 'north', driver: 'fake', account: 'fake', endpoint: 'north_card', mode: 'active' },
  },
  policy: {
    version: 1,
    active: [{ store: 'north', consumer: 'north', connection: 'north_card', product: 'offer', billing, currency: 'USD' }],
  },
};
```

Change the catalogue to replace Product X. To add stock or fulfillment tables, register a
project driver with `app.get(STOREFRONT_PRODUCTS).extend` during provider registration.
Select its name in `productDriver`. Use the transaction passed to `claim` and `deliver`.
Keep the schema and migrations for those tables in the project.

## Register and route an offer {#route-offer}

Map your local login to a user in the store tenant. Grant `payment-relay.catalogue` for plans
and `payment-relay.routes` for promotion. Check the preview and use its hash for the write.

```bash
lw payment-relay plans --store north --product offer
lw payment-relay plans --store north --product offer --apply --expected <hash> --reason "Open sales"
lw payment-relay routes --store north
```

Register a new destination in `policy.staged` before you move it into `policy.active`.
An exact plan takes priority over a general route. The relay refuses a tie.
Increase the version when you change the policy. Promote each tenant separately.
A buyer needs a new review after a change. Existing payments keep their merchant. Preview the routes and repeat the command
with `--apply --expected <hash> --reason "Switch account"`. Keep the old merchant in
`recovery` mode for existing orders. To roll back, promote the previous routes at a higher version.
Keep the database and all historical merchants.

For example, the following project has two stores. Each store has a Whop account and
a Stripe account. Here `merchant` holds the account IDs, environment and separate
credentials from project configuration. Give the second store its own host and link key.

```ts
const merchants = [
  ['north_whop', 'north', 'whop'],
  ['north_card', 'north', 'stripe'],
  ['west_whop', 'west', 'whop'],
  ['west_card', 'west', 'stripe'],
] as const;
const drivers = Object.fromEntries(merchants.map(([name, , driver]) => [
  name, { driver, ...merchant[name] },
]));
const connections = Object.fromEntries(merchants.map(([name, store, provider]) => [
  name, {
    driver: 'storefront-' + provider, store, account: merchant[name].accountId,
    endpoint: name, mode: 'active',
  },
]));
const route = (store: string, connection: string) => ({
  store, connection, consumer: store, product: product.key, billing, currency: 'USD',
});
const policy = {
  version: 2,
  active: [route('north', 'north_whop'), route('west', 'west_card')],
  staged: [route('north', 'north_card'), route('west', 'west_whop')],
};
```

Whop accepts USD and recurring periods of 1 to 365 days. Stripe also accepts weeks,
months and years. Register a deal under a separate plan key. Supply a reference,
the active base revision and a lower price. Use `renewal: 'same_price'` for recurring
plans or `'none'` for one charge. Grant `deals` only to a trusted registration server.

Give each merchant its own endpoint. Subscribe to Whop payment, refund, dispute
and membership events. For Stripe include Checkout Session completion and asynchronous
payment results, paid invoices, subscription changes, refunds and disputes.
The endpoint verifies the signature on the raw bytes before recording a receipt.
To rotate keys, set `previousWebhook` on a merchant or `previous` on a store.
Each takes the old `secret` and an ISO timestamp in `expires`. Keep the account ID
and endpoint name stable. Remove the old key after the overlap ends.

## Connect another project {#connect-project}

Set the store driver to `consumer`. Add a consumer name to the store and register that name
in `paymentRelay.consumers`. Set its tenant, product keys, return URLs and callback URL.
Give the registration server the plan token. Keep the same tenant and callback URL for each consumer.
Use a new name to change the destination. Keep the old consumer until its deliveries finish. Use `registerOffer` to preview a product.
Pass its preview hash to apply it.

In the buyer project register `remotePaymentProvider` with payments.
Set the callback URL to the buyer project's `/payments/webhooks/shop` endpoint.
Set `webhookSecret` to the consumer's callback signing secret.
Keep the runtime token and the signing secret on the server.

```ts
const shop = {
  driver: 'payment-relay', consumer: 'sample', environment: 'sandbox',
  origin: 'https://shop.example.test', storeOrigins: ['https://shop.example.test'],
  runtimeKey, webhookSecret,
};
const drivers = { shop };
```

Use a logical offer with the product and plan keys at checkout. Open the review URL the relay returns.
Only a verified event can settle the payment. The existing `relay` driver still handles crypto deposits.

The server API uses the prefix `/v1/payment-relay`. Send a bearer token in the
Authorization header. Each POST includes the configured consumer name.

| Method and path | Request | Result |
|---|---|---|
| `POST /products/register` | Product and optional expected preview hash, with the plan token | Actions by target and the preview hash |
| `POST /intents` | Consumer payment ID, product key, exact plan, buyer, method, attempt and return URL | Checkout ID, signed form action and expiry |
| `POST /checkouts` | Intent fields with immediate reservation | Checkout ID and review URL |
| `GET /checkouts/:id` | Owner token | Payment and delivery states and opaque references |
| `POST /refunds` | Payment ID, charge ID, amount, reason and request ID | Request status |
| `POST /subscriptions/cancel` | Payment ID and subscription ID | Cancellation status and effective time |

Use `checkoutAttributes` from `@launchwrighthq/payment-relay/browser` on a form.
Set the page referrer policy to `strict-origin-when-cross-origin`.
If the app hides its origin, open the signed review URL first.
Set `returnLabel` on the consumer. Set `copy` on the store to translate labels by locale.

The client checks the callback signature and matches the payment ID to the checkout.
A valid acknowledgement carries the same event ID. A callback retry keeps that ID.

## Recover a checkout {#recover-checkout}

Grant `payment-relay.read` for status and `payment-relay.recover` for recovery.
Use the original checkout ID and the provider reference if a response was lost.

```bash
lw payment-relay status --store north
lw payment-relay recover --store north --id <checkout> --candidate <reference>
lw payment-relay replay --store north --kind delivery --id <delivery>
```

For a missing operation record, add `--request-key <original-key>` to the recovery command.
The relay checks the original merchant, payment, order, binding and provider session.
Keep unresolved records for review. A restore makes no new charge.
Use the same request ID when you repeat a refund.

Inspect the preview. Add `--apply --expected <hash> --reason "<reason>"` to adopt a match
or retry a delivery. Use `--kind receipt` for a stored webhook. A replay keeps the event ID.

## Testing {#testing}

Run the sample in the playground directory. It uses a fake checkout on the local machine.

```bash
node --import tsx examples/storefront.mts
```

To try the operator commands and worker, run the following example in the playground.
It starts the relay with a temporary database and fake merchant. It previews and applies
the sample plan and route. It prints merchant readiness and pending work.

```bash
node --import tsx examples/relay-operator.mts
```

Use `storefrontProductContract` and `storefrontPaymentContract` from
`@launchwrighthq/payment-relay/testing` to test a project driver.

## Reference {#reference}

- [Payment relay module](../reference/modules/payment-relay.md)
- [Storefront product drivers](../reference/drivers/payment-relay-storefront-product.md)
- [Storefront payment drivers](../reference/drivers/payment-relay-storefront-payment.md)
