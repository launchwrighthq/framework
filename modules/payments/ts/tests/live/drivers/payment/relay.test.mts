// Live check for the `relay` driver on the real Relay API. Each case makes a real order and a
// strict deposit quote, then reads the deposit status through the reconcile pass. No case sends a
// payment, so the order stays pending and nothing settles.
// `relay` quotes USDC from Base to Arbitrum on the production API with `RELAY_API_KEY`.
// `relay-testnets` sends OMI from Sepolia to Base Sepolia with `RELAY_TESTNETS_API_KEY`: the
// testnets API answers 401 to a production key.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLOCK, createContainer, systemClock } from '@launchwrighthq/kernel';
import { live, liveEnv } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { EntitlementService, PaymentManager, PaymentService, type Subject } from '../../../../src/index.mts';
import { createPaymentsTestDb } from '../../../../src/testing/index.mts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', '..');
/** A treasury nobody holds a key for: no money is meant to arrive in this run. */
const TREASURY = '0x000000000000000000000000000000000000dead';
const BUYER: Subject = { tenantId: '0190f0f0-0000-7000-8000-0000000002a0', type: 'user', id: 'lw-live' };

interface Network {
  apiUrl: string;
  keyName: 'RELAY_API_KEY' | 'RELAY_TESTNETS_API_KEY';
  origin: { chainId: number; asset: string; label: string };
  settlement: { chainId: number; token: string; decimals: number; rpcUrl: string };
  evidence: string;
}

const TESTNETS: Network = {
  apiUrl: 'https://api.testnets.relay.link',
  keyName: 'RELAY_TESTNETS_API_KEY',
  origin: { chainId: 11155111, asset: '0xff36224b9cf97e7791d99fe19281ff78b0b24208', label: 'OMI on Sepolia' },
  settlement: { chainId: 84532, token: '0x7b7aa5dbd3c4df9f64871470a8585b80986c8c48', decimals: 18, rpcUrl: 'https://sepolia.base.org' },
  evidence: 'relay.json',
};

const PRODUCTION: Network = {
  apiUrl: 'https://api.relay.link',
  keyName: 'RELAY_API_KEY',
  origin: { chainId: 8453, asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', label: 'USDC on Base' },
  settlement: { chainId: 42161, token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', decimals: 6, rpcUrl: 'https://arb1.arbitrum.io/rpc' },
  evidence: 'relay-production.json',
};

/** The states after one checkout and one reconcile pass on `net`. */
async function quoteAndRead(net: Network): Promise<{ chainId: number | undefined; order: string | undefined; payment: string | undefined }> {
  const apiKey = liveEnv([net.keyName])[net.keyName];
  const db = await createPaymentsTestDb();
  try {
    const container = createContainer();
    container.instance(CLOCK, systemClock);
    const drivers = new PaymentManager(
      {
        default: 'relay',
        drivers: {
          relay: {
            apiKeys: [apiKey],
            apiUrl: net.apiUrl,
            treasury: TREASURY,
            settlement: { chainId: net.settlement.chainId, token: net.settlement.token, decimals: net.settlement.decimals, currency: 'USD' },
            methods: [net.origin],
            rpcUrls: { [String(net.settlement.chainId)]: net.settlement.rpcUrl },
          },
        },
      },
      container,
    );
    const service = new PaymentService({ db, drivers, entitlements: new EntitlementService({ db }) }, { reconcile: { maxAgeMs: 3_600_000, batch: 100 }, orderTtlMs: 3_600_000 });
    const started = await service.checkout({ subject: BUYER, price: { currency: 'USD', minor: 100 }, title: 'Launchwright live check', features: [{ feature: 'lw-live', days: 1 }] });
    expect(started.checkout.kind).toBe('deposit');
    if (started.checkout.kind !== 'deposit') return { chainId: undefined, order: undefined, payment: undefined };
    expect(started.checkout.chainId).toBe(net.origin.chainId);
    expect(started.checkout.address).toMatch(/^0x[0-9a-f]{40}$/);
    expect(started.checkout.quoteRequestId).toMatch(/^0x[0-9a-f]{64}$/);

    const pass = await service.reconcile();
    expect(pass.errors).toBe(0);
    const order = await service.getOrder(BUYER.tenantId, started.order.id);
    const payment = await service.getPayment(BUYER.tenantId, started.payment.id);

    mkdirSync(join(ROOT, '.lw', 'live-evidence'), { recursive: true });
    const evidence = {
      provider: 'relay',
      at: new Date().toISOString(),
      apiUrl: net.apiUrl,
      order: { id: order?.id, state: order?.state, amount: String(order?.amount), currency: order?.currency },
      payment: { id: payment?.id, state: payment?.state, driver: payment?.driver, providerRef: payment?.providerRef },
      deposit: {
        address: started.checkout.address,
        chainId: started.checkout.chainId,
        asset: started.checkout.asset,
        exactAmount: started.checkout.exactAmount,
        quoteRequestId: started.checkout.quoteRequestId,
      },
      reconcile: pass,
    };
    writeFileSync(join(ROOT, '.lw', 'live-evidence', net.evidence), `${JSON.stringify(evidence, null, 2)}\n`);
    return { chainId: started.checkout.chainId, order: order?.state, payment: payment?.state };
  } finally {
    await db.close();
  }
}

live('relay-testnets')('relay driver on the testnets API', () => {
  it('quotes a strict testnet deposit address for a real order and reads its status', { timeout: 120_000 }, async () => {
    expect(await quoteAndRead(TESTNETS)).toEqual({ chainId: TESTNETS.origin.chainId, order: 'pending', payment: 'pending' });
  });
});

live('relay')('relay driver on the production API', () => {
  it('quotes a strict production deposit address for a real order and reads its status', { timeout: 120_000 }, async () => {
    expect(await quoteAndRead(PRODUCTION)).toEqual({ chainId: PRODUCTION.origin.chainId, order: 'pending', payment: 'pending' });
  });
});
