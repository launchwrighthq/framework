// Exercise the operator commands against a disposable relay database and a fake merchant.
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { createApp, jsonLogger, LaunchwrightError } from '@launchwrighthq/kernel';
import { PAYMENT_RELAY, paymentRelayProvider, type RelayCommand } from '@launchwrighthq/payment-relay';
import { relayTables } from '@launchwrighthq/payment-relay/schema';
import { paymentsProvider } from '@launchwrighthq/payments';
import { settlementTables } from '@launchwrighthq/payments/testing';
import { queueProvider } from '@launchwrighthq/queue';
import { rbacProvider } from '@launchwrighthq/rbac';
import { productX } from './storefront.mts';

export async function operatorExample() {
  const tenantId = randomUUID();
  const actor = { userId: randomUUID(), tenantId, via: 'system' as const };
  const store = 'sample';
  const plan = productX.plans[0]!;
  const app = createApp({
    providers: [dbProvider, rbacProvider, auditProvider, queueProvider, httpProvider, fixedSizingProvider, paymentsProvider, paymentRelayProvider],
    logger: jsonLogger({ write: () => undefined }),
    config: {
      db: { driver: 'pglite' },
      payments: { default: 'merchant', drivers: { merchant: { driver: 'fake' } } },
      paymentRelay: {
        installation: 'sample',
        environment: 'sandbox',
        stores: {
          sample: {
            tenantId,
            host: 'sample.example.test',
            displayName: 'Sample Store',
            productDriver: 'catalogue',
            catalogue: [productX],
            linkSecret: randomBytes(32).toString('hex'),
          },
        },
        connections: { merchant: { store, driver: 'fake', account: 'fake', endpoint: 'merchant', mode: 'active' } },
        policy: { version: 1, active: [{ store, consumer: store, connection: 'merchant', product: productX.key, currency: plan.currency, billing: plan.billing }] },
      },
    },
  });
  await app.boot();
  try {
    await createTables(app.get(DB), [...settlementTables, ...relayTables, auditLog]);
    const relay = app.get(PAYMENT_RELAY);
    const apply = async (input: RelayCommand) => {
      const result = await relay.command(actor, input);
      if (!('preview' in result)) throw new LaunchwrightError('sample.preview', 'A preview is required.');
      return relay.command(actor, { ...input, apply: true, expected: result.preview, reason: 'Open sample sales' });
    };
    const plans = await apply({ action: 'plans', store, product: productX.key });
    const routes = await apply({ action: 'routes', store });
    const work = await relay.process();
    const status = await relay.command(actor, { action: 'status', store });
    return { plans, routes, work, status };
  } finally {
    await app.shutdown();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await operatorExample(), null, 2));
