# Payment relay

Use the payment relay to sell a configured product on a storefront with Whop or Stripe. A project can also receive signed payment events from a remote store. The catalogue driver reads the product from configuration and needs no product tables.

## Config keys

Set these keys in the `paymentRelay` section. Keep merchant keys under
`payments.drivers.<connection>`. Use one connection name for one account.

| Key | Default | Meaning |
|---|---|---|
| `installation` | Required | Stable name of this deployment. |
| `environment` | Required | Use `sandbox` or `production` for every merchant in this database. |
| `operators.<name>` | `{}` | Map a local login to a user ID. |
| `stores.<name>` | Required | Set the host, tenant, display name, product driver, catalogue, consumers and link key. |
| `stores.<name>.copy` | English | Set labels by locale, for example `{ fr: { once: 'Paiement unique', backStore: 'Retour à la boutique' } }`. |
| `consumers.<name>` | `{}` | Set the tenant, products, credentials, return URLs, callback URL and refund permission. |
| `consumers.<name>.returnLabel` | Return to app | Set the label of the link back to the buyer's app. |
| `connections.<name>` | Required | Select the store, payment adapter, account ID, endpoint name and sale mode. |
| `policy.version` | Required | Increase the version for each route change. |
| `policy.active` | Required | Routes that may sell a registered plan. |
| `policy.staged` | `[]` | Routes that may register offers before sales open. |
| `cron` | `* * * * *` | Schedule for receipt processing, polling and delivery. |

## Drivers

Choose `catalogue` for a configured offer. Choose `consumer` for offers registered by
an authorized server. Use `STOREFRONT_PRODUCTS.extend` to provide a project driver.
The driver can check the tenant, buyer, return URL, attempt and consent terms in `quote`.
The consent phase is `review` when the relay prepares a quote. A signed submission calls
`claim` with the phase `accepted`. The driver can write its own tables in the transaction
of `claim` or `deliver`.
Choose `storefront-whop` or `storefront-stripe` for each connection.
Use `fake` for an offline test.

## Data

The relay stores checkout snapshots, account identities, plan bindings, provider
references, operations, receipts and deliveries. The payments module owns orders
and settlements. A completed receipt drops its raw body and signature headers.
Restrict database access to the application and its operators. Treat hosted links
and callback payloads as private data.

## Operate a store

The HTTP server limits requests per client IP and route. The default is 60 requests per
minute. Offer and checkout submissions allow 20, status and checkout reads allow 120,
and webhooks allow 600. Use a shared rate store in a deployment with multiple replicas.

Map each operator's operating system login to a user ID in `paymentRelay.operators`.
For example, set `operators: { alice: '974207e9-50c0-4af4-b649-10c76452235f' }` for the
local login `alice`. Grant the user the required permission in the store's tenant.
The command reads the login from the operating system. It takes no actor flag.

Each command requires `--store`. It prints a JSON report. Start with a preview.

| Command | Purpose |
|---|---|
| `lw payment-relay status --store north` | Inspect the store and check for work that needs recovery. |
| `lw payment-relay plans --store north --product offer` | Check the product against the provider plans. |
| `lw payment-relay routes --store north` | Inspect the routing policy before promotion. |
| `lw payment-relay recover --store north --id <id> --candidate <reference>` | Check the provider reference for an unresolved checkout. |
| `lw payment-relay replay --store north --kind delivery --id <id>` | Retry a saved delivery. Use `--kind receipt` for a verified receipt. |

Use `--consumer`, `--plan` and `--connection` to narrow a plan preview.
To apply a change, repeat the command with the same options and add
`--apply --expected <preview-hash> --reason "<reason>"`. Use the hash from the preview.
If the preview changes, check the new report before you apply it.
Keep customer details and credentials out of the reason.

Use `payment-relay.read` for inspection, `payment-relay.catalogue` for plan changes,
`payment-relay.routes` for route changes and `payment-relay.recover` for recovery and replay.
