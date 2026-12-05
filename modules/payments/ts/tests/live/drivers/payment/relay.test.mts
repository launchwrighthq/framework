// Live check for the `relay` driver on the Relay testnets API, testnet chains only:
// the payer sends OMI on Sepolia, and the treasury receives OMI on Base Sepolia. The test makes a
// real order and a strict deposit quote, then reads the deposit status through the reconcile pass.
// The pay step needs a Sepolia wallet that holds testnet OMI. The test sends no payment, so the
// order stays pending and nothing settles.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContainer } from '@launchwrighthq/kernel';
import { live, liveEnv } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { EntitlementService, PaymentManager, PaymentService, type Subject } from '../../../../src/index.mts';
import { createPaymentsTestDb } from '../../../../src/testing/index.mts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', '..');
const TESTNETS = 'https://api.testnets.relay.link';
const SEPOLIA = 11155111;
const BASE_SEPOLIA = 84532;
const OMI_SEPOLIA = '0xff36224b9cf97e7791d99fe19281ff78b0b24208';
const OMI_BASE_SEPOLIA = '0x7b7aa5dbd3c4df9f64871470a8585b80986c8c48';
/** A treasury nobody holds a key for: no testnet money is meant to arrive in this run. */
const TREASURY = '0x000000000000000000000000000000000000dead';
const BUYER: Subject = { tenantId: '0190f0f0-0000-7000-8000-0000000002a0', type: 'user', id: 'lw-live' };

live('relay')('relay driver on testnets', () => {
  it('quotes a strict testnet deposit address for a real order and reads its status', { timeout: 120_000 }, async () => {
    const { RELAY_API_KEY: apiKey } = liveEnv(['RELAY_API_KEY']);
    const db = await createPaymentsTestDb();
    try {
      const drivers = new PaymentManager(
        {
          default: 'relay',
          drivers: {
            relay: {
              apiKeys: [apiKey],
              apiUrl: TESTNETS,
              treasury: TREASURY,
              settlement: { chainId: BASE_SEPOLIA, token: OMI_BASE_SEPOLIA, decimals: 18, currency: 'USD' },
              methods: [{ chainId: SEPOLIA, asset: OMI_SEPOLIA, label: 'OMI on Sepolia' }],
              rpcUrls: { [String(BASE_SEPOLIA)]: 'https://sepolia.base.org' },
            },
          },
        },
        createContainer(),
      );
      const service = new PaymentService({ db, drivers, entitlements: new EntitlementService({ db }) }, { reconcile: { maxAgeMs: 3_600_000, batch: 100 }, orderTtlMs: 3_600_000 });
      const started = await service.checkout({ subject: BUYER, price: { currency: 'USD', minor: 100 }, title: 'Launchwright live check', features: [{ feature: 'lw-live', days: 1 }] });
      expect(started.checkout.kind).toBe('deposit');
      if (started.checkout.kind !== 'deposit') return;
      expect(started.checkout.chainId).toBe(SEPOLIA);
      expect(started.checkout.address).toMatch(/^0x[0-9a-f]{40}$/);

      const pass = await service.reconcile();
      expect(pass.errors).toBe(0);
      const order = await service.getOrder(BUYER.tenantId, started.order.id);
      const payment = await service.getPayment(BUYER.tenantId, started.payment.id);
      expect(order?.state).toBe('pending');
      expect(payment?.state).toBe('pending');

      mkdirSync(join(ROOT, '.lw', 'live-evidence'), { recursive: true });
      const evidence = {
        provider: 'relay',
        at: new Date().toISOString(),
        apiUrl: TESTNETS,
        order: { id: order?.id, state: order?.state, amount: String(order?.amount), currency: order?.currency },
        payment: { id: payment?.id, state: payment?.state, driver: payment?.driver, providerRef: payment?.providerRef },
        deposit: { address: started.checkout.address, chainId: started.checkout.chainId, asset: started.checkout.asset, exactAmount: started.checkout.exactAmount },
        reconcile: pass,
      };
      writeFileSync(join(ROOT, '.lw', 'live-evidence', 'relay.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    } finally {
      await db.close();
    }
  });
});
