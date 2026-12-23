// The contract suites of the payments driver kinds `payment` and `chain`. The case names are in
// fixtures/contract/payment.cases.json and fixtures/contract/chain.cases.json.
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { type ContractCase, defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import {
  type CheckoutInput,
  PAYMENT_CAPABILITIES,
  PAYMENT_EVENT_STATUSES,
  PAYMENT_SPEC_VERSION,
  type PaymentDriver,
  type RefundRequest,
  type StorePurchase,
  type SubscriptionInput,
} from '../drivers/payment/contract.mts';
import type { SignedWebhook } from '../drivers/payment/fake.mts';
import { CHAIN_SPEC_VERSION, type ChainReader } from '../drivers/chain/contract.mts';
import type { FakeChainReader } from '../drivers/chain/fake.mts';

/**
 * The world of one driver for the contract suite: a checkout that the recorded answers serve,
 * and webhooks signed as the provider signs them. A project runs the suite on its own driver with
 * `runContract(paymentContract(kit), () => new MyDriver(...))`.
 */
export interface PaymentContractKit {
  checkout: CheckoutInput;
  /** The ref that `createCheckout(checkout)` gives, and that the `succeeded` webhook and `fetchStatus` name. */
  providerRef: string;
  /** A webhook that reports the payment of `providerRef` as succeeded, or a hint about it (Relay). */
  succeeded: SignedWebhook;
  /** True when the provider signs the body. Then a changed or re-serialised body must fail. */
  signsBody: boolean;
  /**
   * True when the signature travels inside the body (an App Store JWS), not in a header. Then
   * `forged` must fail in place of a request without the check headers.
   */
  signedInBody?: boolean;
  /** For a driver with `signedInBody`: the success, signed by a key that the driver does not trust. */
  forged?: SignedWebhook;
  /** A signed webhook with a timestamp outside the tolerance, for a driver that checks time. */
  stale?: SignedWebhook;
  /** A signed event that the driver ignores. */
  ignored?: SignedWebhook;
  /** For a driver with `subscriptions`. */
  subscription?: SubscriptionInput;
  /** The subscription ref that `cancelSubscription` takes. */
  cancelRef?: string;
  /** For a driver with `refunds`. */
  refund?: RefundRequest;
  /** For a driver with `embeddedCheckout`: what `createCheckout({ ...checkout, ui: 'embed' })` gives in `params`. */
  embedParams?: Record<string, string>;
  /** For a driver with `storePurchase`: a purchase the recorded store holds for `providerRef`. */
  purchase?: StorePurchase;
  /** For a driver with `storePurchase`: a purchase the recorded store does not hold. */
  unknownPurchase?: StorePurchase;
}

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LaunchwrightError);
  return error as LaunchwrightError;
}

/** A copy of the body with one byte changed in the middle. */
function tampered(raw: Uint8Array): Uint8Array {
  const copy = new Uint8Array(raw);
  const i = Math.floor(copy.length / 2);
  copy[i] = (copy[i] ?? 0) === 0x20 ? 0x21 : 0x20;
  return copy;
}

/** The same JSON value, serialised again in another form than the raw bytes. */
function reserialised(raw: Uint8Array): Uint8Array {
  const value: unknown = JSON.parse(Buffer.from(raw).toString('utf8'));
  const text = Buffer.from(raw).toString('utf8');
  const compact = JSON.stringify(value);
  return new Uint8Array(Buffer.from(compact === text ? JSON.stringify(value, null, 2) : compact));
}

/** The cases of the capabilities, the methods and the checkout. */
function checkoutCases(kit: PaymentContractKit): ContractCase<PaymentDriver>[] {
  return [
    {
      name: 'capabilities are known names, and a driver has a checkout kind',
      run(d) {
        for (const cap of d.capabilities) expect(PAYMENT_CAPABILITIES).toContain(cap);
        expect(d.supports('hostedCheckout') || d.supports('depositAddress') || d.supports('storePurchase')).toBe(true);
        if (d.supports('subscriptions')) {
          expect(typeof d.createSubscription).toBe('function');
          expect(typeof d.cancelSubscription).toBe('function');
        }
        if (d.supports('refunds')) expect(typeof d.refund).toBe('function');
      },
    },
    {
      name: 'listMethods gives at least one method with an id',
      async run(d) {
        const methods = await d.listMethods();
        expect(methods.length).toBeGreaterThan(0);
        for (const m of methods) expect(m.id).not.toBe('');
      },
    },
    {
      name: 'createCheckout gives the checkout kind of the capabilities and the provider ref',
      async run(d) {
        const result = await d.createCheckout(kit.checkout);
        expect(result.providerRef).toBe(kit.providerRef);
        if (result.kind === 'redirect') {
          expect(d.supports('hostedCheckout')).toBe(true);
          expect(result.url).toMatch(/^https:\/\//);
        } else if (result.kind === 'store') {
          expect(d.supports('storePurchase')).toBe(true);
          expect(result.productId).toBe(kit.checkout.planRef);
          expect(result.accountToken).toBe(kit.checkout.idempotencyKey);
        } else if (result.kind === 'embed') {
          expect(d.supports('embeddedCheckout')).toBe(true);
        } else {
          expect(d.supports('depositAddress')).toBe(true);
          expect(result.exactAmount).toMatch(/^\d+$/);
          expect(result.paymentUri).toMatch(/^ethereum:/);
          expect(result.expiresAt.getTime()).toBeGreaterThan(0);
        }
      },
    },
  ];
}

/** The cases of `verifyWebhook`: the signed success and each forged, changed or stale form of it. */
function webhookCases(kit: PaymentContractKit): ContractCase<PaymentDriver>[] {
  return [
    {
      name: 'verifyWebhook accepts the signed success, and names the provider ref',
      async run(d) {
        const event = await d.verifyWebhook(kit.succeeded.raw, kit.succeeded.headers);
        expect(event).not.toBeNull();
        expect(event?.providerRef).toBe(kit.providerRef);
        if (event?.hint) {
          expect(d.supports('needsPolling')).toBe(true);
        } else {
          expect(event?.status).toBe('succeeded');
          if (event?.amount) expect(event.amount.currency).toBe(kit.checkout.amount.currency);
          if (event?.fee) {
            expect(event.fee.currency).toBe(kit.checkout.amount.currency);
            expect(event.fee.minor >= 0n && event.fee.minor <= BigInt(kit.checkout.amount.minor)).toBe(true);
          }
        }
      },
    },
    {
      name: 'verifyWebhook refuses a request without the check headers',
      async run(d) {
        if (kit.signedInBody) return;
        const error = await failure(d.verifyWebhook(kit.succeeded.raw, { 'content-type': 'application/json' }));
        expect(error.code).toBe('payments.webhook.signature');
      },
    },
    {
      name: 'verifyWebhook refuses a body signed by a key that the driver does not trust, when the signature is in the body',
      async run(d) {
        if (!kit.signedInBody) return;
        const forged = kit.forged as SignedWebhook;
        const error = await failure(d.verifyWebhook(forged.raw, forged.headers));
        expect(error.code).toBe('payments.webhook.signature');
      },
    },
    {
      name: 'verifyWebhook refuses a body with one changed byte, when the provider signs the body',
      async run(d) {
        if (!kit.signsBody) return;
        const error = await failure(d.verifyWebhook(tampered(kit.succeeded.raw), kit.succeeded.headers));
        expect(error.code).toBe('payments.webhook.signature');
      },
    },
    {
      name: 'verifyWebhook refuses the same JSON serialised again (not the raw bytes), when the provider signs the body',
      async run(d) {
        if (!kit.signsBody) return;
        const error = await failure(d.verifyWebhook(reserialised(kit.succeeded.raw), kit.succeeded.headers));
        expect(error.code).toBe('payments.webhook.signature');
      },
    },
    {
      name: 'verifyWebhook refuses a timestamp outside the tolerance',
      async run(d) {
        if (!kit.stale) return;
        const error = await failure(d.verifyWebhook(kit.stale.raw, kit.stale.headers));
        expect(error.code).toBe('payments.webhook.signature');
      },
    },
    {
      name: 'verifyWebhook gives null for a signed event that the driver does not read',
      async run(d) {
        if (!kit.ignored) return;
        expect(await d.verifyWebhook(kit.ignored.raw, kit.ignored.headers)).toBeNull();
      },
    },
  ];
}

/** The cases of `fetchStatus` and of the optional capabilities. */
function capabilityCases(kit: PaymentContractKit): ContractCase<PaymentDriver>[] {
  return [
    {
      name: 'fetchStatus names the provider ref and a known status',
      async run(d) {
        const event = await d.fetchStatus(kit.providerRef);
        expect(event.providerRef).toBe(kit.providerRef);
        expect(PAYMENT_EVENT_STATUSES).toContain(event.status);
      },
    },
    {
      name: 'refund resolves for a driver with refunds',
      async run(d) {
        if (!d.supports('refunds') || !kit.refund) return;
        const result = await (d.refund as NonNullable<PaymentDriver['refund']>)(kit.refund);
        expect(['succeeded', 'pending']).toContain(result.status);
      },
    },
    {
      name: 'createSubscription gives a redirect, and cancelSubscription resolves, for a driver with subscriptions',
      async run(d) {
        if (!d.supports('subscriptions') || !kit.subscription) return;
        const result = await (d.createSubscription as NonNullable<PaymentDriver['createSubscription']>)(kit.subscription);
        if (result.kind === 'store') expect(result.productId).toBe(kit.subscription.planRef);
        else {
          expect(result.kind).toBe('redirect');
          if (result.kind === 'redirect') expect(result.url).toMatch(/^https:\/\//);
        }
        if (kit.cancelRef) await (d.cancelSubscription as NonNullable<PaymentDriver['cancelSubscription']>)(kit.cancelRef, { atPeriodEnd: true });
      },
    },
    {
      name: 'createCheckout with ui embed gives the widget parameters, for a driver with embeddedCheckout',
      async run(d) {
        if (!d.supports('embeddedCheckout')) return;
        const result = await d.createCheckout({ ...kit.checkout, ui: 'embed' });
        expect(result.kind).toBe('embed');
        if (result.kind === 'embed') expect(result.params).toEqual(kit.embedParams);
      },
    },
    {
      name: 'verifyPurchase gives a succeeded event for the provider ref, for a driver with storePurchase',
      async run(d) {
        if (!d.supports('storePurchase')) return;
        expect(typeof d.verifyPurchase).toBe('function');
        const purchase = kit.purchase as StorePurchase;
        const event = await (d.verifyPurchase as NonNullable<PaymentDriver['verifyPurchase']>)(purchase);
        expect(event.providerRef).toBe(purchase.providerRef);
        expect(event.status).toBe('succeeded');
        expect(event.chargeRef).toMatch(/.+/);
      },
    },
    {
      name: 'verifyPurchase refuses a purchase that the store does not hold',
      async run(d) {
        if (!d.supports('storePurchase') || !kit.unknownPurchase) return;
        const error = await failure((d.verifyPurchase as NonNullable<PaymentDriver['verifyPurchase']>)(kit.unknownPurchase));
        expect(error.code).toBe('payments.purchase.unverified');
      },
    },
    {
      name: 'createSubscription refuses a period outside the declared limit',
      async run(d) {
        const periods = d.limits.subscriptionPeriodDays;
        if (!d.supports('subscriptions') || !kit.subscription || !periods) return;
        const error = await failure((d.createSubscription as NonNullable<PaymentDriver['createSubscription']>)({ ...kit.subscription, periodDays: Math.max(...periods) + 1 }));
        expect(error.code).toBe('payments.limit');
      },
    },
  ];
}

/** The contract suite of the `payment` driver kind. Every payment driver runs it. */
export function paymentContract(kit: PaymentContractKit) {
  return defineContract<PaymentDriver>('payment', PAYMENT_SPEC_VERSION, [...checkoutCases(kit), ...webhookCases(kit), ...capabilityCases(kit)], {
    casesFile: moduleFixture(import.meta.url, 'contract/payment.cases.json'),
  });
}

/** The chain of the contract world. */
export const CHAIN_ID = 8453;
/** USDC on Base. */
export const CHAIN_TOKEN = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
export const CHAIN_TREASURY = '0x1111111111111111111111111111111111111111';
export const CHAIN_PAYER = '0x2222222222222222222222222222222222222222';

/**
 * The transactions of the contract world. A real reader runs the suite against recorded receipts
 * of the same hashes.
 * - `paid`: one transfer of 9.99 USDC to the treasury.
 * - `reverted`: a receipt with status 0x0.
 * - `missing`: no receipt yet.
 */
export const CHAIN_TX = {
  paid: `0x${'a'.repeat(64)}`,
  reverted: `0x${'b'.repeat(64)}`,
  missing: `0x${'c'.repeat(64)}`,
};

/** Puts the contract world into a fake reader. */
export function seedChain(reader: FakeChainReader): FakeChainReader {
  reader.set(CHAIN_ID, CHAIN_TX.paid, [{ token: CHAIN_TOKEN, from: CHAIN_PAYER, to: CHAIN_TREASURY, value: 9_990_000n, logIndex: 3 }]);
  reader.set(CHAIN_ID, CHAIN_TX.reverted, []);
  return reader;
}

/** The contract suite of the `chain` driver kind. */
export const chainContract = defineContract<ChainReader>('chain', CHAIN_SPEC_VERSION, [
  {
    name: 'readTransfers gives the ERC-20 transfers of a mined transaction, addresses in lower case',
    async run(d) {
      expect(await d.readTransfers(CHAIN_ID, CHAIN_TX.paid)).toEqual([{ token: CHAIN_TOKEN, from: CHAIN_PAYER, to: CHAIN_TREASURY, value: 9_990_000n, logIndex: 3 }]);
    },
  },
  {
    name: 'readTransfers gives [] for a reverted transaction',
    async run(d) {
      expect(await d.readTransfers(CHAIN_ID, CHAIN_TX.reverted)).toEqual([]);
    },
  },
  {
    name: 'readTransfers gives null for a transaction without a receipt',
    async run(d) {
      expect(await d.readTransfers(CHAIN_ID, CHAIN_TX.missing)).toBeNull();
    },
  },
  {
    name: 'readTransfers rejects with payments.chain.read for a chain it cannot read',
    async run(d) {
      const error = await d.readTransfers(999_999, CHAIN_TX.paid).then(
        () => undefined,
        (e: unknown) => e,
      );
      if (error === undefined) return;
      expect(error).toBeInstanceOf(LaunchwrightError);
      expect((error as LaunchwrightError).code).toBe('payments.chain.read');
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/chain.cases.json') });
