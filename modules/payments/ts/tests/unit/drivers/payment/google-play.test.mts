// The Google Play driver: the Pub/Sub push token, renewals and voided purchases read back from the
// recorded Play Developer API, and the purchase check of the app.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { money } from '../../../../src/index.mts';
import { googlePlayDriver, googlePlayHttp, playPush, pushToken, STORE_PAYMENT, STORE_SUB_PAYMENT } from '../../../support/store-kits.mts';

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LaunchwrightError);
  return error as LaunchwrightError;
}

describe('GooglePlayPaymentDriver', () => {
  it('reads a renewed subscription as a renewal charge with the recurring price', async () => {
    const signed = playPush('google-play/notification.renewed.json');
    const event = await googlePlayDriver().verifyWebhook(signed.raw, signed.headers);
    expect(event).toMatchObject({ providerRef: STORE_SUB_PAYMENT, chargeRef: 'GPA.3300-0000-0000-00010..0', status: 'succeeded', renewal: true, amount: money('USD', 1499) });
    expect(event?.subscription).toEqual({ ref: 'premium.monthly:tok-sub-1', state: 'active', periodEnd: new Date('2027-12-11T11:00:00.000Z') });
  });

  it('reads a voided purchase that the voided list confirms as a refund', async () => {
    const signed = playPush('google-play/notification.voided.json');
    expect(await googlePlayDriver().verifyWebhook(signed.raw, signed.headers)).toMatchObject({ chargeRef: 'GPA.3300-0000-0000-00001', status: 'refunded' });
  });

  it('refuses a push token from another account', async () => {
    const signed = playPush('google-play/notification.one-time.json', pushToken({ email: 'someone@example.com' }));
    expect((await failure(googlePlayDriver().verifyWebhook(signed.raw, signed.headers))).code).toBe('payments.webhook.signature');
  });

  it('refuses a push token for another audience', async () => {
    const signed = playPush('google-play/notification.one-time.json', pushToken({ aud: 'https://other.example.com' }));
    expect((await failure(googlePlayDriver().verifyWebhook(signed.raw, signed.headers))).code).toBe('payments.webhook.signature');
  });

  it('acknowledges a one-time purchase that Google waits to see acknowledged', async () => {
    const http = googlePlayHttp();
    const event = await googlePlayDriver(http).verifyPurchase({ providerRef: STORE_PAYMENT, productId: 'credits.pack_100', token: 'tok-product-1' });
    expect(event).toMatchObject({ providerRef: STORE_PAYMENT, chargeRef: 'GPA.3300-0000-0000-00001', status: 'succeeded' });
    expect(http.calls.filter((c) => c.method === 'POST' && c.url.endsWith(':acknowledge')).map((c) => c.url)).toEqual([
      'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.example.shop/purchases/products/credits.pack_100/tokens/tok-product-1:acknowledge',
    ]);
  });

  it('refuses a purchase that pays another payment', async () => {
    const error = await failure(googlePlayDriver().verifyPurchase({ providerRef: STORE_SUB_PAYMENT, productId: 'credits.pack_100', token: 'tok-product-1' }));
    expect(error.code).toBe('payments.purchase.unverified');
  });
});
