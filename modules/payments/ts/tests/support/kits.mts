// The drivers of the tests over recorded answers, the provider signers (written apart from the
// drivers, from the provider documents), and one contract kit per driver.
import { createHmac } from 'node:crypto';
import {
  type CheckoutInput,
  FakeChainReader,
  FakePaymentDriver,
  money,
  RelayPaymentDriver,
  type SignedWebhook,
  StripePaymentDriver,
  TelegramStarsPaymentDriver,
  WhopPaymentDriver,
} from '../../src/index.mts';
import { CHAIN_ID, CHAIN_TOKEN, CHAIN_TREASURY, type PaymentContractKit, seedChain } from '../../src/testing/index.mts';
import { clock, type Exchange, fixture, NOW, rawFixture, recordedFetch } from './http.mts';

export const ORDER = '0190f0f0-0000-7000-8000-00000000a001';
export const SUB_ORDER = '0190f0f0-0000-7000-8000-00000000a002';
export const PAYMENT = '0190f0f0-0000-7000-8000-00000000b001';
export const USDC_ARB = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
export const DEPOSIT = '0x9b1c4e0f3a2d5b6c7e8f9a0b1c2d3e4f5a6b7c8d';
export const FILL = `0x${'a'.repeat(64)}`;

const SECONDS = Math.floor(NOW.getTime() / 1000);
/** Ten seconds before the test clock: inside every tolerance. */
const RECENT = SECONDS - 10;
/** Ten minutes before the test clock: outside the 5 minute tolerance. */
const OLD = SECONDS - 600;

const checkout = (amount = money('USD', 999)): CheckoutInput => ({
  orderId: ORDER,
  idempotencyKey: PAYMENT,
  amount,
  title: 'Pro pack',
  description: 'Every pack, one time',
  customer: { email: 'buyer@example.com' },
  returnUrls: { success: 'https://app.example.com/paid', cancel: 'https://app.example.com/cart' },
});

// ---- Stripe: Stripe-Signature t=<t>,v1=<hex HMAC-SHA256 of "<t>.<body>"> ----

export const STRIPE = { secretKey: 'sk_test_key', webhookSecret: 'whsec_test_secret' };

export function stripeSign(raw: Uint8Array, t = RECENT, secret = STRIPE.webhookSecret): SignedWebhook {
  const v1 = createHmac('sha256', secret).update(`${t}.`).update(raw).digest('hex');
  return { raw, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` } };
}

export function stripeHttp() {
  const base = 'https://api.stripe.com';
  return recordedFetch([
    { method: 'POST', url: `${base}/v1/checkout/sessions`, file: 'stripe/checkout.session.created.json' },
    { method: 'GET', url: `${base}/v1/checkout/sessions/cs_test_a1B2c3D4e5`, file: 'stripe/checkout.session.complete.json' },
    { method: 'POST', url: `${base}/v1/refunds`, file: 'stripe/refund.created.json' },
    { method: 'POST', url: `${base}/v1/subscriptions/sub_1QxyzABC`, file: 'stripe/subscription.updated.json' },
    { method: 'DELETE', url: `${base}/v1/subscriptions/sub_1QxyzABC`, file: 'stripe/subscription.updated.json' },
    { method: 'POST', url: `${base}/v1/billing_portal/sessions`, file: 'stripe/portal.session.json' },
  ]);
}

export function stripeDriver(http = stripeHttp()): StripePaymentDriver {
  return new StripePaymentDriver(STRIPE, { fetch: http.fetch, clock });
}

export const stripeKit: PaymentContractKit = {
  checkout: checkout(),
  providerRef: 'cs_test_a1B2c3D4e5',
  succeeded: stripeSign(rawFixture('stripe/event.checkout.session.completed.json')),
  signsBody: true,
  stale: stripeSign(rawFixture('stripe/event.checkout.session.completed.json'), OLD),
  ignored: stripeSign(rawFixture('stripe/event.customer.created.json')),
  subscription: { ...checkout(money('USD', 1500)), orderId: SUB_ORDER, periodDays: 30 },
  cancelRef: 'sub_1QxyzABC',
  refund: { providerRef: 'cs_test_a1B2c3D4e5', chargeRef: 'pi_3QabcDEF', idempotencyKey: 'refund:1' },
};

// ---- Whop: Standard Webhooks, key = UTF-8 bytes of the whole ws_ secret ----

export const WHOP = { apiKey: 'whop_test_key', webhookSecret: 'ws_test_0123456789abcdef', accountId: 'biz_T3stAcc0unt' };

export function whopSign(raw: Uint8Array, t = RECENT, secret = WHOP.webhookSecret): SignedWebhook {
  const id = String(JSON.parse(Buffer.from(raw).toString('utf8')).id);
  const sig = createHmac('sha256', Buffer.from(secret, 'utf8')).update(`${id}.${t}.`).update(raw).digest('base64');
  return { raw, headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': String(t), 'webhook-signature': `v1,${sig}` } };
}

export function whopHttp() {
  const base = 'https://api.whop.com/api/v1';
  return recordedFetch([
    { method: 'POST', url: `${base}/checkout_configurations`, file: 'whop/checkout_configuration.created.json' },
    { method: 'GET', url: `${base}/checkout_configurations/ch_T3stC0nf1g`, file: 'whop/checkout_configuration.created.json' },
    { method: 'GET', url: /^https:\/\/api\.whop\.com\/api\/v1\/payments\?/, file: 'whop/payments.list.json' },
    { method: 'POST', url: `${base}/payments/pay_T3stPaym3nt/refund`, file: 'whop/payment.refunded.json' },
    { method: 'POST', url: `${base}/memberships/mem_T3stM3mb3r/cancel`, file: 'whop/membership.canceled.json' },
    { method: 'GET', url: `${base}/memberships/mem_T3stM3mb3r`, file: 'whop/membership.json' },
  ]);
}

export function whopDriver(http = whopHttp()): WhopPaymentDriver {
  return new WhopPaymentDriver(WHOP, { fetch: http.fetch, clock });
}

export const whopKit: PaymentContractKit = {
  checkout: checkout(),
  providerRef: 'ch_T3stC0nf1g',
  succeeded: whopSign(rawFixture('whop/webhook.payment.succeeded.json')),
  signsBody: true,
  stale: whopSign(rawFixture('whop/webhook.payment.succeeded.json'), OLD),
  ignored: whopSign(rawFixture('whop/webhook.invoice.created.json')),
  embedParams: { checkoutConfigurationId: 'ch_T3stC0nf1g', environment: 'production' },
  subscription: { ...checkout(money('USD', 1500)), orderId: SUB_ORDER, periodDays: 30 },
  cancelRef: 'mem_T3stM3mb3r',
  refund: { providerRef: 'ch_T3stC0nf1g', chargeRef: 'pay_T3stPaym3nt', idempotencyKey: 'refund:1' },
};

// ---- Relay: X-Signature-SHA256 = hex HMAC-SHA256 of "<timestamp>.<body>" keyed with the API key ----

export const RELAY_KEYS = ['relay_key_retired', 'relay_key_active'];

export const RELAY = {
  apiKeys: RELAY_KEYS,
  treasury: CHAIN_TREASURY,
  settlement: { chainId: CHAIN_ID, token: CHAIN_TOKEN, decimals: 6 },
  methods: [{ chainId: 42161, asset: USDC_ARB, label: 'USDC on Arbitrum' }],
};

export function relaySign(raw: Uint8Array, t = RECENT, key = RELAY_KEYS[1] as string): SignedWebhook {
  const sig = createHmac('sha256', key).update(`${t}.`).update(raw).digest('hex');
  return { raw, headers: { 'content-type': 'application/json', 'x-signature-timestamp': String(t), 'x-signature-sha256': sig } };
}

export const RELAY_QUOTE_URL = 'https://api.relay.link/quote/v3';

/** The recorded Relay answers. `quote` overrides the answer of the quote call. */
export function relayHttp(requests = 'relay/requests.success.json', quote: Partial<Exchange> = {}) {
  return recordedFetch([
    { method: 'POST', url: RELAY_QUOTE_URL, file: 'relay/quote.json', ...quote },
    { method: 'GET', url: /^https:\/\/api\.relay\.link\/requests\/v3\?/, file: requests },
  ]);
}

export function relayDriver(http = relayHttp(), chain = seedChain(new FakeChainReader())): RelayPaymentDriver {
  return new RelayPaymentDriver(RELAY, { fetch: http.fetch, clock, chain });
}

export const relayKit: PaymentContractKit = {
  checkout: { ...checkout(), method: `42161:${USDC_ARB}` },
  providerRef: DEPOSIT,
  succeeded: relaySign(rawFixture('relay/webhook.status-updated.json')),
  signsBody: true,
  stale: relaySign(rawFixture('relay/webhook.status-updated.json'), OLD),
  ignored: relaySign(rawFixture('relay/webhook.other.json')),
};

// ---- Telegram Stars: X-Telegram-Bot-Api-Secret-Token, no body signature ----

export const TELEGRAM = { botToken: '123456:TEST-token', webhookSecret: 'tg-secret_1' };

export function telegramSign(raw: Uint8Array, secret = TELEGRAM.webhookSecret): SignedWebhook {
  return { raw, headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret } };
}

export function telegramHttp() {
  const bot = `https://api.telegram.org/bot${TELEGRAM.botToken}`;
  return recordedFetch([
    { method: 'POST', url: `${bot}/createInvoiceLink`, file: 'telegram/createInvoiceLink.json' },
    { method: 'POST', url: `${bot}/getStarTransactions`, file: 'telegram/getStarTransactions.json' },
    { method: 'POST', url: `${bot}/refundStarPayment`, file: 'telegram/true.json' },
    { method: 'POST', url: `${bot}/editUserStarSubscription`, file: 'telegram/true.json' },
    { method: 'POST', url: `${bot}/answerPreCheckoutQuery`, file: 'telegram/true.json' },
  ]);
}

export function telegramDriver(http = telegramHttp()): TelegramStarsPaymentDriver {
  return new TelegramStarsPaymentDriver(TELEGRAM, { fetch: http.fetch, clock });
}

export const telegramKit: PaymentContractKit = {
  checkout: checkout(money('XTR', 250)),
  providerRef: PAYMENT,
  succeeded: telegramSign(rawFixture('telegram/update.successful_payment.json')),
  signsBody: false,
  ignored: telegramSign(rawFixture('telegram/update.message.json')),
  subscription: { ...checkout(money('XTR', 500)), periodDays: 30 },
  cancelRef: '7001:stxSubF1rst',
  refund: { providerRef: PAYMENT, chargeRef: '7001:stxT3stCharg3', idempotencyKey: 'refund:1' },
};

// ---- fake ----

const fakeSigner = new FakePaymentDriver({}, { clock });

export function fakeDriver(cfg: Record<string, unknown> = {}): FakePaymentDriver {
  return new FakePaymentDriver(cfg, { clock });
}

export const fakeKit: PaymentContractKit = {
  checkout: checkout(),
  providerRef: `fake_${PAYMENT}`,
  succeeded: fakeSigner.sign({ id: 'evt_fake_1', type: 'payment.updated', providerRef: `fake_${PAYMENT}`, status: 'succeeded', amount: { currency: 'USD', minor: '999' }, fee: { currency: 'USD', minor: '59' } }),
  signsBody: true,
  stale: fakeSigner.sign({ id: 'evt_fake_1', type: 'payment.updated', providerRef: `fake_${PAYMENT}`, status: 'succeeded' }, new Date(OLD * 1000)),
  ignored: fakeSigner.sign({ id: 'evt_fake_2', type: 'ping' }),
  subscription: { ...checkout(), periodDays: 30 },
  cancelRef: 'fake_sub_1',
  refund: { providerRef: `fake_${PAYMENT}`, idempotencyKey: 'refund:1' },
};

export { fixture };
