// The App Store and Google Play drivers over recorded answers, the store signers, and one contract
// kit per driver. The App Store signer uses the test chain of `fixtures/app-store/test-chain.json`,
// which carries Apple's marker extensions and is pinned in place of Apple's root. The Google signer
// makes its RSA key at load time and serves its public part as the JWKS.
import { createPrivateKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { fakeClock } from '@launchwrighthq/testing';
import { AppStorePaymentDriver, type CheckoutInput, GOOGLE_JWKS_URL, GooglePlayPaymentDriver, money, PLAY_API_URL, type SignedWebhook, signJwt } from '../../src/index.mts';
import type { PaymentContractKit } from '../../src/testing/index.mts';
import { fixture, recordedFetch } from './http.mts';

/** The store clock: inside the validity of the test chain. */
export const STORE_NOW = new Date('2026-12-01T00:00:00Z');
export const storeClock = fakeClock(STORE_NOW.toISOString());

export const STORE_PAYMENT = '0190f0f0-0000-7000-8000-00000000b001';
export const STORE_SUB_PAYMENT = '0190f0f0-0000-7000-8000-00000000b002';
const BUNDLE = 'com.example.shop';

const checkout = (planRef: string, payment = STORE_PAYMENT): CheckoutInput => ({
  orderId: '0190f0f0-0000-7000-8000-00000000a001',
  idempotencyKey: payment,
  amount: money('USD', 999),
  title: 'Credits',
  customer: {},
  planRef,
});

// ---- App Store: JWS with an x5c chain of three, ES256 ----

const chain = fixture('app-store/test-chain.json') as { x5c: string[]; leafKeyPkcs8: string; rootSha256: string };
const leafKey = createPrivateKey(chain.leafKeyPkcs8);
const strangerKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
const apiKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

export const APP_STORE = { issuerId: 'issuer-1', keyId: 'KEY1', privateKey: apiKey, bundleId: BUNDLE, roots: [chain.rootSha256] };

/** A JWS signed by the test chain (or by `key`, to forge one). */
export function appleJws(payload: unknown, key: KeyObject = leafKey): string {
  return signJwt('ES256', { x5c: chain.x5c }, payload as Record<string, unknown>, key);
}

/** A notification body: the notification with `tx` as its signed transaction. */
export function appleNotification(notificationFile: string, txFile: string | undefined, key: KeyObject = leafKey): SignedWebhook {
  const n = fixture(notificationFile);
  const data = { ...n.data, ...(txFile ? { signedTransactionInfo: appleJws(fixture(txFile), key) } : {}) };
  const raw = new Uint8Array(Buffer.from(JSON.stringify({ signedPayload: appleJws({ ...n, data }, key) })));
  return { raw, headers: { 'content-type': 'application/json' } };
}

/** The JWS that the app posts: Apple's signed transaction. The driver reads only its id, then asks Apple. */
export function clientTransaction(txFile: string): string {
  return appleJws(fixture(txFile));
}

export function appStoreHttp() {
  const answer = (txFile: string) => ({ signedTransactionInfo: appleJws(fixture(txFile)) });
  return recordedFetch([
    { method: 'GET', url: 'https://api.storekit.itunes.apple.com/inApps/v1/transactions/2000000000000001', body: answer('app-store/transaction.one-time.json') },
    { method: 'GET', url: 'https://api.storekit.itunes.apple.com/inApps/v1/transactions/2000000000000002', body: answer('app-store/transaction.storefront.json') },
    { method: 'GET', url: 'https://api.storekit.itunes.apple.com/inApps/v1/transactions/2000000000000010', body: answer('app-store/transaction.subscription.json') },
    { method: 'GET', url: 'https://api.storekit.itunes.apple.com/inApps/v1/transactions/2000000000000020', body: answer('app-store/transaction.trial.json') },
    { method: 'GET', url: /^https:\/\/api\.storekit(-sandbox)?\.itunes\.apple\.com\/inApps\/v1\/transactions\//, file: 'app-store/error.not-found.json', status: 404 },
  ]);
}

export function appStoreDriver(http = appStoreHttp()): AppStorePaymentDriver {
  return new AppStorePaymentDriver(APP_STORE, { fetch: http.fetch, clock: storeClock });
}

export const appStoreKit: PaymentContractKit = {
  checkout: checkout('credits.pack_100'),
  providerRef: STORE_PAYMENT,
  succeeded: appleNotification('app-store/notification.one-time-charge.json', 'app-store/transaction.one-time.json'),
  signsBody: false,
  signedInBody: true,
  forged: appleNotification('app-store/notification.one-time-charge.json', 'app-store/transaction.one-time.json', strangerKey),
  ignored: appleNotification('app-store/notification.test.json', undefined),
  subscription: { ...checkout('premium.monthly', STORE_SUB_PAYMENT), periodDays: 30 },
  purchase: { providerRef: STORE_PAYMENT, productId: 'credits.pack_100', token: clientTransaction('app-store/transaction.one-time.json') },
  unknownPurchase: { providerRef: STORE_PAYMENT, productId: 'credits.pack_100', token: appleJws({ transactionId: '2999999999999999' }) },
};

// ---- Google Play: Pub/Sub push with a Google RS256 token, Play Developer API ----

const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUSH_EMAIL = 'play-rtdn@example-project.iam.gserviceaccount.com';
const AUDIENCE = 'https://api.example.com/payments/webhooks/google-play';

export const GOOGLE_PLAY = {
  packageName: BUNDLE,
  serviceAccount: { client_email: PUSH_EMAIL, private_key: serviceKey },
  pushAudience: AUDIENCE,
};

/** A push token as Google signs it, `seconds` after the store clock until it expires. */
export function pushToken(claims: Record<string, unknown> = {}, key: KeyObject = google.privateKey): string {
  const nowS = Math.floor(STORE_NOW.getTime() / 1000);
  return signJwt('RS256', { kid: 'google-test-1', typ: 'JWT' }, { iss: 'https://accounts.google.com', aud: AUDIENCE, email: PUSH_EMAIL, email_verified: true, iat: nowS - 10, exp: nowS + 3590, ...claims }, key);
}

/** A Pub/Sub push of one decoded developer notification. */
export function playPush(notificationFile: string, token = pushToken(), messageId = '13000000000001'): SignedWebhook {
  const data = Buffer.from(JSON.stringify(fixture(notificationFile))).toString('base64');
  const body = { message: { data, messageId, message_id: messageId, publishTime: '2026-12-01T00:00:00.000Z' }, subscription: 'projects/example-project/subscriptions/play-rtdn' };
  return { raw: new Uint8Array(Buffer.from(JSON.stringify(body))), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } };
}

export function googlePlayHttp() {
  const app = `${PLAY_API_URL}/${BUNDLE}`;
  const jwk = { ...google.publicKey.export({ format: 'jwk' }), kid: 'google-test-1', alg: 'RS256', use: 'sig' };
  return recordedFetch([
    { method: 'GET', url: GOOGLE_JWKS_URL, body: { keys: [jwk] } },
    { method: 'POST', url: 'https://oauth2.googleapis.com/token', file: 'google-play/token.json' },
    { method: 'GET', url: `${app}/purchases/subscriptionsv2/tokens/tok-sub-1`, file: 'google-play/subscription.active.json' },
    { method: 'GET', url: `${app}/purchases/subscriptionsv2/tokens/tok-sub-trial`, file: 'google-play/subscription.trial.json' },
    { method: 'GET', url: /\/purchases\/subscriptionsv2\/tokens\//, file: 'google-play/error.not-found.json', status: 404 },
    { method: 'GET', url: `${app}/purchases/products/credits.pack_100/tokens/tok-product-1`, file: 'google-play/product.purchased.json' },
    { method: 'GET', url: /\/purchases\/products\//, file: 'google-play/error.not-found.json', status: 404 },
    { method: 'POST', url: /:acknowledge$/, body: {} },
    { method: 'POST', url: `${app}/purchases/subscriptions/premium.monthly/tokens/tok-sub-1:cancel`, body: {} },
    { method: 'GET', url: /\/purchases\/voidedpurchases\?/, file: 'google-play/voided.list.json' },
  ]);
}

export function googlePlayDriver(http = googlePlayHttp()): GooglePlayPaymentDriver {
  return new GooglePlayPaymentDriver(GOOGLE_PLAY, { fetch: http.fetch, clock: storeClock });
}

export const googlePlayKit: PaymentContractKit = {
  checkout: checkout('credits.pack_100'),
  providerRef: STORE_PAYMENT,
  succeeded: playPush('google-play/notification.one-time.json'),
  signsBody: false,
  stale: playPush('google-play/notification.one-time.json', pushToken({ exp: Math.floor(STORE_NOW.getTime() / 1000) - 600 })),
  ignored: playPush('google-play/notification.test.json'),
  subscription: { ...checkout('premium.monthly', STORE_SUB_PAYMENT), periodDays: 30 },
  cancelRef: 'premium.monthly:tok-sub-1',
  purchase: { providerRef: STORE_PAYMENT, productId: 'credits.pack_100', token: 'tok-product-1' },
  unknownPurchase: { providerRef: STORE_PAYMENT, productId: 'credits.pack_100', token: 'tok-unknown' },
};
