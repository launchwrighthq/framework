import { runContract } from '@launchwrighthq/kernel/testing';
import { FakePaymentDriver, money, StripePaymentDriver, WhopPaymentDriver } from '@launchwrighthq/payments';
import { recordedFetch } from '@launchwrighthq/testing';
import { FakeStorefrontPayment } from '../../src/drivers/storefront-payment/fake.mts';
import { StripeStorefrontPayment } from '../../src/drivers/storefront-payment/storefront-stripe.mts';
import { WhopStorefrontPayment } from '../../src/drivers/storefront-payment/storefront-whop.mts';
import { storefrontPaymentContract } from '../../src/testing/storefront-payment-contract.mts';

const offer = { productKey: 'sample', revision: 'v1', title: 'Sample', amount: money('USD', 1200), billing: { kind: 'one_time' as const } };
const scope = { account: 'biz_fixture', environment: 'sandbox' as const, installation: 'demo' };
const suite = storefrontPaymentContract({
  offer,
  input: {
    orderId: 'order', planRef: 'plan_v1', amount: offer.amount, title: offer.title, idempotencyKey: 'operation',
    customer: {}, metadata: { relay_installation_id: 'demo', relay_checkout_id: 'checkout' },
    returnUrls: { success: 'https://store.test/return', cancel: 'https://store.test/return' },
  },
});

runContract(suite, () => new FakeStorefrontPayment(new FakePaymentDriver(), scope));
runContract(suite, () => new StripeStorefrontPayment(new StripePaymentDriver({
  secretKey: 'sk_test_fixture', webhookSecret: 'whsec_fixture',
}, { fetch: recordedFetch(new URL('../../../fixtures/stripe/hosted.json', import.meta.url)) }), scope));
runContract(suite, () => new WhopStorefrontPayment(new WhopPaymentDriver({
  apiKey: 'fixture', webhookSecret: 'ws_fixture', environment: scope.environment, accountId: scope.account,
}, { fetch: recordedFetch(new URL('../../../fixtures/whop/hosted.json', import.meta.url)) }), scope));
