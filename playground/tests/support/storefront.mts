import { StripeStorefrontPayment, WhopStorefrontPayment } from '@launchwrighthq/payment-relay';
import { StripePaymentDriver, WhopPaymentDriver } from '@launchwrighthq/payments';
import { fakeClock, recordedFetch } from '@launchwrighthq/testing';

export function recordedStorefront(provider: 'stripe' | 'whop') {
  const scope = { account: 'biz_fixture', environment: 'sandbox' as const, installation: 'fake' };
  const path = '../../../modules/payment-relay/fixtures/' + provider + '/recurring.json';
  const fetch = recordedFetch(new URL(path, import.meta.url));
  const deps = { fetch, clock: fakeClock('2026-12-22T00:00:00Z') };
  const stripe = { secretKey: 'fixture', webhookSecret: 'whsec_fixture' };
  const whop = { apiKey: 'fixture', webhookSecret: 'ws_fixture', accountId: scope.account, environment: scope.environment };
  const adapter = provider === 'stripe'
    ? new StripeStorefrontPayment(new StripePaymentDriver(stripe, deps), scope)
    : new WhopStorefrontPayment(new WhopPaymentDriver(whop, deps), scope);
  return { adapter, id: '11111111-2222-4333-a444-555555555555', receipt: 'https://store.test/return', remaining: fetch.remaining };
}
