// The App Store driver: notifications signed by the pinned test chain, renewals, refunds and
// renewal state, and the purchase check against the recorded App Store Server API.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { APPLE_ROOT_G3_SHA256, AppStorePaymentDriver, decodeJws, money } from '../../../../src/index.mts';
import { APP_STORE, appleJws, appleNotification, appStoreDriver, appStoreHttp, clientTransaction, STORE_PAYMENT, STORE_SUB_PAYMENT, storeClock } from '../../../support/store-kits.mts';

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LaunchwrightError);
  return error as LaunchwrightError;
}

describe('AppStorePaymentDriver', () => {
  it('reads a one-time charge as the settlement of its appAccountToken with the price', async () => {
    const signed = appleNotification('app-store/notification.one-time-charge.json', 'app-store/transaction.one-time.json');
    expect(await appStoreDriver().verifyWebhook(signed.raw, signed.headers)).toMatchObject({
      eventId: '7c2f5b1a-0000-4000-8000-000000000001',
      providerRef: STORE_PAYMENT,
      chargeRef: '2000000000000001',
      status: 'succeeded',
      amount: money('USD', 999),
    });
  });

  it('refuses a notification whose chain ends on a root that is not pinned', async () => {
    const driver = new AppStorePaymentDriver({ ...APP_STORE, roots: [APPLE_ROOT_G3_SHA256] }, { fetch: appStoreHttp().fetch, clock: storeClock });
    const signed = appleNotification('app-store/notification.one-time-charge.json', 'app-store/transaction.one-time.json');
    const error = await failure(driver.verifyWebhook(signed.raw, signed.headers));
    expect(error.code).toBe('payments.webhook.signature');
    expect(error.context?.reason).toBe('the chain does not end on a pinned root');
  });

  it('reads DID_RENEW as a renewal charge of the original transaction', async () => {
    const signed = appleNotification('app-store/notification.did-renew.json', 'app-store/transaction.renewal.json');
    const event = await appStoreDriver().verifyWebhook(signed.raw, signed.headers);
    expect(event).toMatchObject({ providerRef: STORE_SUB_PAYMENT, chargeRef: '2000000000000011', status: 'succeeded', renewal: true, amount: money('USD', 1499) });
    expect(event?.subscription).toEqual({ ref: '2000000000000010', state: 'active', periodEnd: new Date(1830000000000) });
  });

  it('reads REFUND as a refund of the transaction', async () => {
    const signed = appleNotification('app-store/notification.refund.json', 'app-store/transaction.renewal.json');
    expect(await appStoreDriver().verifyWebhook(signed.raw, signed.headers)).toMatchObject({ chargeRef: '2000000000000011', status: 'refunded' });
  });

  it('reads AUTO_RENEW_DISABLED as a subscription that ends at its period end', async () => {
    const signed = appleNotification('app-store/notification.auto-renew-disabled.json', 'app-store/transaction.subscription.json');
    const event = await appStoreDriver().verifyWebhook(signed.raw, signed.headers);
    expect(event?.subscription).toEqual({ ref: '2000000000000010', state: 'canceled', periodEnd: new Date(1830000000000), cancelAtPeriodEnd: true });
  });

  it('asks the sandbox after a 404 of production and signs the call with an ES256 token', async () => {
    const http = appStoreHttp();
    const driver = appStoreDriver(http);
    const error = await failure(driver.verifyPurchase({ providerRef: STORE_PAYMENT, productId: 'credits.pack_100', token: appleJws({ transactionId: '2999999999999999' }) }));
    expect(error.code).toBe('payments.purchase.unverified');
    expect(http.calls.map((c) => c.url)).toEqual([
      'https://api.storekit.itunes.apple.com/inApps/v1/transactions/2999999999999999',
      'https://api.storekit-sandbox.itunes.apple.com/inApps/v1/transactions/2999999999999999',
    ]);
    const bearer = (http.calls[0]?.headers.authorization ?? '').replace('Bearer ', '');
    expect(decodeJws(bearer)).toMatchObject({ header: { alg: 'ES256', kid: 'KEY1' }, payload: { aud: 'appstoreconnect-v1', bid: 'com.example.shop', iss: 'issuer-1' } });
  });

  it('refuses a purchase that pays another payment', async () => {
    const error = await failure(
      appStoreDriver().verifyPurchase({ providerRef: STORE_SUB_PAYMENT, productId: 'credits.pack_100', token: clientTransaction('app-store/transaction.one-time.json') }),
    );
    expect(error.code).toBe('payments.purchase.unverified');
  });
});
