import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import type { CheckoutInput } from '@launchwrighthq/payments';
import { expect } from 'vitest';
import { type ProviderOffer, STOREFRONT_PAYMENT_SPEC_VERSION, type StorefrontPayment } from '../drivers/storefront-payment/contract.mts';

export function storefrontPaymentContract(kit: { offer: ProviderOffer; input: CheckoutInput }) {
  const { offer, input } = kit;
  return defineContract<StorefrontPayment>('storefront-payment', STOREFRONT_PAYMENT_SPEC_VERSION, [
    {
      name: 'checks the configured merchant and mode',
      async run(driver) {
        expect(driver.supports('card')).toBe(true);
        await driver.checkAccount();
      },
    },
    {
      name: 'blocks nonpositive offers before registration',
      async run(driver) {
        const invalid = { ...offer, amount: { ...offer.amount, minor: 0n } };
        expect(await driver.inspectOffer(invalid)).toBe('blocked');
        await expect(driver.ensureBinding(invalid, 'blocked')).rejects.toMatchObject({ code: 'payment-relay.evidence' });
      },
    },
    {
      name: 'reuses an exact provider binding',
      async run(driver) {
        expect(await driver.inspectOffer(offer)).toBe('create');
        const binding = await driver.ensureBinding(offer, 'create');
        expect(binding.productRef).toBeTruthy();
        expect(binding.planRef).toBeTruthy();
        expect(await driver.ensureBinding(offer, 'repeat', binding)).toEqual(binding);
        expect(await driver.lookupBinding(offer)).toEqual(binding);
      },
    },
    {
      name: 'recovers only a checkout that matches the saved attempt',
      async run(driver) {
        expect(await driver.lookupOperation(input)).toBeNull();
        const result = await driver.checkout(input, offer.billing);
        expect(result.url).toMatch(/^https:\/\//);
        expect(await driver.lookupOperation(input, result.providerRef)).toMatchObject({ providerRef: result.providerRef, url: result.url });
        const other = { ...input, idempotencyKey: input.idempotencyKey + '-other' };
        await expect(driver.lookupOperation(other, result.providerRef)).rejects.toMatchObject({ code: 'payment-relay.evidence' });
      },
    },
    {
      name: 'rejects unsigned receipts before resolving evidence',
      async run(driver) {
        await expect(driver.resolveReceipt(new Uint8Array(), {})).rejects.toMatchObject({ code: 'payments.webhook.signature' });
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/storefront-payment.cases.json') });
}
