// What each real driver sends and how it reads the provider's answers and events.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { FakeChainReader, money, RelayPaymentDriver, StripePaymentDriver, TelegramStarsPaymentDriver, WhopPaymentDriver, whopMoney } from '../../../../src/index.mts';
import { CHAIN_ID, CHAIN_TOKEN, CHAIN_TREASURY, seedChain } from '../../../../src/testing/index.mts';
import { clock, fixture, formOf, jsonOf, now, rawFixture, recordedFetch } from '../../../support/http.mts';
import {
  DEPOSIT,
  FILL,
  ORDER,
  PAYMENT,
  RELAY,
  RELAY_KEYS,
  RELAY_QUOTE_URL,
  relayDriver,
  relayHttp,
  relayKit,
  relaySign,
  stripeDriver,
  stripeHttp,
  stripeKit,
  stripeSign,
  SUB_ORDER,
  TELEGRAM,
  telegramDriver,
  telegramHttp,
  telegramKit,
  telegramSign,
  whopDriver,
  whopHttp,
  whopKit,
  whopSign,
} from '../../../support/kits.mts';

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LaunchwrightError);
  return error as LaunchwrightError;
}

describe('stripe', () => {
  it.each(['http://api.stripe.com', 'https://other.example.test', 'https://api.stripe.com@other.example.test', 'https://api.stripe.com/path'])(
    'rejects an unsafe Stripe API destination before sending credentials to %s', apiUrl => {
      const http = stripeHttp();
      expect(() => new StripePaymentDriver({ secretKey: 'fixture', webhookSecret: 'fixture', apiUrl }, { fetch: http.fetch })).toThrow();
      expect(http.calls).toHaveLength(0);
    },
  );

  function notice(type: string, object: unknown) {
    const raw = Buffer.from(JSON.stringify({ id: 'evt_' + type, type, data: { object } }));
    return stripeSign(raw);
  }

  it('joins the first subscription invoice and session to one payment intent', async () => {
    const http = recordedFetch([
      { method: 'GET', url: /invoices\/in_1Qsub\?/, file: 'stripe/invoice-paid.json' },
      { method: 'GET', url: /sessions\?subscription=sub_1QxyzABC/, file: 'stripe/subscription-sessions.json' },
    ]);
    const driver = stripeDriver(http);
    const invoice = notice('invoice.paid', fixture('stripe/invoice-paid.json'));
    const session = notice('checkout.session.completed', fixture('stripe/subscription-sessions.json').data[0]);
    for (const signed of [invoice, session]) {
      const event = await driver.verifyWebhook(signed.raw, signed.headers);
      expect(event).toMatchObject({
        chargeRef: 'pi_1Qpaid', providerRef: 'cs_sub', status: 'succeeded', orderId: SUB_ORDER,
        subscription: { ref: 'sub_1QxyzABC', planRef: 'price_1Monthly', periodEnd: new Date(1797076800 * 1000) },
      });
      expect(event?.renewal).toBeUndefined();
    }
  });

  it('maps a later paid cycle to a distinct renewal and refuses a split payment', async () => {
    const invoice = fixture('stripe/invoice-paid.json');
    invoice.billing_reason = 'subscription_cycle';
    invoice.payments.data[0].payment.payment_intent = 'pi_cycle';
    const paid = notice('invoice.paid', invoice);
    expect(await stripeDriver().verifyWebhook(paid.raw, paid.headers)).toMatchObject({
      renewal: true, chargeRef: 'pi_cycle', amount: money('USD', 1500), subscription: { ref: 'sub_1QxyzABC' },
    });
    invoice.payments.data.push(invoice.payments.data[0]);
    const split = notice('invoice.paid', invoice);
    await expect(stripeDriver().verifyWebhook(split.raw, split.headers)).rejects.toMatchObject({ code: 'payments.provider.answer' });
  });

  it.each(['open', 'won', 'lost'])('matches a dispute to its original payment intent when %s', async state => {
    const signed = notice('charge.dispute.' + (state === 'open' ? 'created' : 'closed'), { id: 'dp_1', payment_intent: 'pi_1', status: state });
    expect(await stripeDriver().verifyWebhook(signed.raw, signed.headers)).toMatchObject({ status: 'disputed', chargeRef: 'pi_1', dispute: { ref: 'dp_1', state } });
  });

  it('creates a Checkout Session with an inline price, the order id and the idempotency key', async () => {
    const http = stripeHttp();
    const result = await stripeDriver(http).createCheckout(stripeKit.checkout);
    expect(result).toMatchObject({ kind: 'redirect', providerRef: 'cs_test_a1B2c3D4e5', url: 'https://checkout.stripe.com/c/pay/cs_test_a1B2c3D4e5' });
    const call = http.calls[0];
    expect(call?.headers).toMatchObject({ authorization: 'Bearer sk_test_key', 'stripe-version': '2026-10-28.endive', 'idempotency-key': PAYMENT });
    expect(formOf(call)).toMatchObject({
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': '999',
      'line_items[0][price_data][product_data][name]': 'Pro pack',
      client_reference_id: ORDER,
      'metadata[order_id]': ORDER,
      'payment_intent_data[metadata][order_id]': ORDER,
      customer_email: 'buyer@example.com',
      success_url: 'https://app.example.com/paid',
    });
  });

  it('creates a subscription session with a day interval and the order id on the subscription', async () => {
    const http = stripeHttp();
    await stripeDriver(http).createSubscription(stripeKit.subscription as NonNullable<typeof stripeKit.subscription>);
    expect(formOf(http.calls[0])).toMatchObject({
      mode: 'subscription',
      'line_items[0][price_data][recurring][interval]': 'day',
      'line_items[0][price_data][recurring][interval_count]': '30',
      'subscription_data[metadata][order_id]': SUB_ORDER,
    });
  });

  it('reads a completed session as succeeded with the amount, the payment intent and the order id', async () => {
    const event = await stripeDriver().verifyWebhook(stripeKit.succeeded.raw, stripeKit.succeeded.headers);
    expect(event).toMatchObject({ eventId: 'evt_1QcompletedA', providerRef: 'cs_test_a1B2c3D4e5', chargeRef: 'pi_3QabcDEF', orderId: ORDER, status: 'succeeded', amount: money('USD', 999) });
  });

  it('accepts any of several v1 signatures, as during a secret roll', async () => {
    const signed = stripeSign(rawFixture('stripe/event.checkout.session.completed.json'));
    const header = signed.headers['stripe-signature'] as string;
    const rolled = { ...signed.headers, 'stripe-signature': `${header.replace('v1=', 'v1=00ff,v1=')}` };
    expect(await stripeDriver().verifyWebhook(signed.raw, rolled)).not.toBeNull();
  });

  it('refuses a signature made with another secret', async () => {
    const signed = stripeSign(rawFixture('stripe/event.checkout.session.completed.json'), undefined, 'whsec_other');
    expect((await failure(stripeDriver().verifyWebhook(signed.raw, signed.headers))).code).toBe('payments.webhook.signature');
  });

  it('reads a subscription update with the period end of its item, and a delete as canceled', async () => {
    const updated = stripeSign(rawFixture('stripe/event.customer.subscription.updated.json'));
    expect(await stripeDriver().verifyWebhook(updated.raw, updated.headers)).toMatchObject({
      orderId: SUB_ORDER,
      subscription: { ref: 'sub_1QxyzABC', state: 'active', planRef: 'price_1Monthly', periodEnd: new Date(1797076800 * 1000), cancelAtPeriodEnd: false },
    });
    const deleted = stripeSign(rawFixture('stripe/event.customer.subscription.deleted.json'));
    expect((await stripeDriver().verifyWebhook(deleted.raw, deleted.headers))?.subscription?.state).toBe('canceled');
  });

  it('reads a succeeded refund with its id, amount and payment intent', async () => {
    const signed = stripeSign(rawFixture('stripe/event.refund.created.json'));
    expect(await stripeDriver().verifyWebhook(signed.raw, signed.headers)).toMatchObject({ status: 'refunded', chargeRef: 'pi_3QabcDEF', refund: { ref: 're_3QrefXYZ', amount: money('USD', 400) } });
  });

  it.each([['refund.failed', 'failed'], ['refund.updated', 'canceled']] as const)('reads a rejected %s refund', async (type, status) => {
    const signed = notice(type, { id: 're_1', payment_intent: 'pi_1', amount: 400, currency: 'usd', status });
    expect(await stripeDriver().verifyWebhook(signed.raw, signed.headers)).toMatchObject({
      status: 'refund_failed', chargeRef: 'pi_1', refund: { ref: 're_1', amount: money('USD', 400) },
    });
  });

  it('refunds by payment intent, cancels at period end, and gives a portal URL', async () => {
    const http = stripeHttp();
    const driver = stripeDriver(http);
    expect(await driver.refund({ providerRef: 'cs_test_a1B2c3D4e5', chargeRef: 'pi_3QabcDEF', amount: money('USD', 400), idempotencyKey: 'refund:x' })).toMatchObject({ status: 'succeeded', ref: 're_3QrefXYZ' });
    expect(formOf(http.calls[0])).toMatchObject({ payment_intent: 'pi_3QabcDEF', amount: '400' });
    await driver.cancelSubscription('sub_1QxyzABC', { atPeriodEnd: true });
    expect(formOf(http.calls[1])).toEqual({ cancel_at_period_end: 'true' });
    await driver.cancelSubscription('sub_1QxyzABC', { atPeriodEnd: false });
    expect(http.calls[2]?.method).toBe('DELETE');
    expect(await driver.customerPortalUrl('cus_Q1', 'https://app.example.com/account')).toBe('https://billing.stripe.com/p/session/test_YWNjdF8x');
  });

  it('reads the payment intent from the session when a refund has no charge ref', async () => {
    const http = stripeHttp();
    await stripeDriver(http).refund({ providerRef: 'cs_test_a1B2c3D4e5', idempotencyKey: 'refund:y' });
    expect(http.calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET https://api.stripe.com/v1/checkout/sessions/cs_test_a1B2c3D4e5', 'POST https://api.stripe.com/v1/refunds']);
  });

  it('names the provider error and never the key when Stripe refuses a call', async () => {
    const driver = stripeDriver({
      calls: [],
      fetch: async () => Response.json({ error: { code: 'parameter_missing', message: 'Missing required param: currency.' } }, { status: 400 }),
    });
    const error = await failure(driver.createCheckout(stripeKit.checkout));
    expect(error.code).toBe('payments.provider.status');
    expect(error.message).toContain('HTTP 400 parameter_missing: Missing required param: currency.');
    expect(error.message).not.toContain('sk_test_key');
  });
});

describe('whop', () => {
  it('accepts a former webhook key only during the configured overlap', async () => {
    const driver = new WhopPaymentDriver({
      apiKey: 'fixture', webhookSecret: 'ws_new', accountId: 'biz_T3stAcc0unt',
      previousWebhook: { secret: 'ws_previous', expires: '2026-11-11T12:00:01Z' },
    }, { clock, fetch: whopHttp().fetch });
    const { raw, headers } = whopSign(rawFixture('whop/webhook.payment.succeeded.json'), undefined, 'ws_previous');
    expect(await driver.verifyWebhook(raw, headers)).toMatchObject({ status: 'succeeded' });
    await expect(driver.verifyWebhook(raw, headers, new Date('2026-11-11T12:00:01Z'))).rejects.toMatchObject({ code: 'payments.webhook.signature' });
  });

  it('rejects conflicting checkout references and refuses a rounded amount', async () => {
    const page = fixture('whop/payments.list.json');
    page.data[0].checkout_configuration = { id: 'foreign' };
    const http = recordedFetch([
      { method: 'GET', url: /checkout_configurations/, file: 'whop/checkout_configuration.created.json' },
      { method: 'GET', url: /payments\?/, body: page },
    ]);
    await expect(whopDriver(http).fetchStatus(whopKit.providerRef)).rejects.toMatchObject({ code: 'payments.provider.answer' });
    expect(http.calls[0]?.headers['api-version-date']).toBe('2026-11-10-1');
    expect(() => whopMoney(1.001, 'USD')).toThrow(LaunchwrightError);
  });

  it('leaves a shared variant unpaid when only a different checkout paid', async () => {
    const page = fixture('whop/payments.list.json');
    page.data[0].checkout_configuration_id = 'ch_other';
    const http = recordedFetch([
      { method: 'GET', url: /checkout_configurations/, file: 'whop/checkout_configuration.created.json' },
      { method: 'GET', url: /payments\?/, body: page },
    ]);
    const driver = whopDriver(http);
    expect(await driver.fetchStatus(whopKit.providerRef)).toMatchObject({ status: 'pending' });
    await expect(driver.refund({ providerRef: whopKit.providerRef, idempotencyKey: PAYMENT })).rejects.toMatchObject({ code: 'payments.refund.unpaid' });
    expect(http.calls.map((call) => call.method)).toEqual(['GET', 'GET', 'GET', 'GET']);
  });

  it('follows opaque page cursors until the checkout matches', async () => {
    const page = fixture('whop/payments.list.json');
    page.data[0].checkout_configuration_id = 'ch_other';
    page.page_info = { has_next_page: true, end_cursor: 'cursor/+=' };
    const http = recordedFetch([
      { method: 'GET', url: /checkout_configurations/, file: 'whop/checkout_configuration.created.json' },
      { method: 'GET', url: /after=cursor%2F%2B%3D/, file: 'whop/payments.list.json' },
      { method: 'GET', url: /payments\?/, body: page },
    ]);
    expect(await whopDriver(http).fetchStatus(whopKit.providerRef)).toMatchObject({ status: 'succeeded', chargeRef: 'pay_T3stPaym3nt' });
    expect(http.calls).toHaveLength(3);
  });

  it('creates a checkout configuration with a hidden inline one-time variant in major units', async () => {
    const http = whopHttp();
    const result = await whopDriver(http).createCheckout(whopKit.checkout);
    expect(result).toEqual({ kind: 'redirect', providerRef: 'ch_T3stC0nf1g', url: 'https://whop.com/checkout/ch_T3stC0nf1g' });
    expect(http.calls[0]?.headers).toMatchObject({ authorization: 'Bearer whop_test_key', 'idempotency-key': PAYMENT });
    expect(jsonOf(http.calls[0])).toEqual({
      account_id: 'biz_T3stAcc0unt',
      mode: 'payment',
      metadata: { order_id: ORDER },
      redirect_url: 'https://app.example.com/paid',
      variant: {
        account_id: 'biz_T3stAcc0unt',
        currency: 'usd',
        title: 'Pro pack',
        description: 'Every pack, one time',
        visibility: 'hidden',
        force_create_new_plan: true,
        billing_type: 'one_time',
        initial_price: 9.99,
      },
    });
  });

  it('creates a renewal variant for a subscription, billed each period', async () => {
    const http = whopHttp();
    await whopDriver(http).createSubscription(whopKit.subscription as NonNullable<typeof whopKit.subscription>);
    expect(jsonOf(http.calls[0]).variant).toMatchObject({ billing_type: 'renewal', initial_price: 0, renewal_price: 15, billing_period: 30 });
  });

  it('keys the Standard Webhooks HMAC with the bytes of the whole ws_ secret', async () => {
    const event = await whopDriver().verifyWebhook(whopKit.succeeded.raw, whopKit.succeeded.headers);
    expect(event).toMatchObject({ eventId: 'msg_T3stPaym3ntSucc33d', providerRef: 'ch_T3stC0nf1g', chargeRef: 'pay_T3stPaym3nt', orderId: ORDER, status: 'succeeded', amount: money('USD', 999) });
    // A generic Standard Webhooks library base64-decodes the part after the prefix. That key fails here.
    const raw = whopKit.succeeded.raw;
    const { createHmac } = await import('node:crypto');
    const headers = whopKit.succeeded.headers as Record<string, string>;
    const generic = createHmac('sha256', Buffer.from('test_0123456789abcdef', 'base64'))
      .update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.`)
      .update(raw)
      .digest('base64');
    expect((await failure(whopDriver().verifyWebhook(raw, { ...headers, 'webhook-signature': `v1,${generic}` }))).code).toBe('payments.webhook.signature');
  });

  it('reads the number total of a sandbox payment and the membership of a first subscription payment', async () => {
    const signed = whopSign(rawFixture('whop/webhook.payment.succeeded.sandbox.json'));
    expect(await whopDriver().verifyWebhook(signed.raw, signed.headers)).toMatchObject({
      providerRef: 'ch_T3stSubC0nf',
      amount: money('USD', 1500),
      subscription: { ref: 'mem_T3stM3mb3r', state: 'active' },
    });
    expect(whopMoney({ amount: '10.00', currency: 'usd', decimals: 2 }, undefined)).toEqual(money('USD', 1000));
  });

  it('reads a renewal payment as a renewal charge of its membership', async () => {
    const signed = whopSign(rawFixture('whop/webhook.payment.renewal.json'));
    const event = await whopDriver().verifyWebhook(signed.raw, signed.headers);
    expect(event).toMatchObject({ status: 'succeeded', renewal: true, chargeRef: 'pay_T3stR3n3wal', amount: money('USD', 1500) });
    expect(event?.providerRef).toBeUndefined();
    expect(event?.subscription).toEqual({ ref: 'mem_T3stM3mb3r', state: 'active' });
  });

  it('reads the subtotal before the total, so an exclusive tax is not revenue', async () => {
    const signed = whopSign(rawFixture('whop/webhook.payment.succeeded.tax.json'));
    const event = await whopDriver().verifyWebhook(signed.raw, signed.headers);
    expect(event).toMatchObject({ status: 'succeeded', amount: money('USD', 999) });
  });

  it('reads dispute.created as a disputed payment', async () => {
    const signed = whopSign(rawFixture('whop/webhook.dispute.created.json'));
    const event = await whopDriver().verifyWebhook(signed.raw, signed.headers);
    expect(event).toMatchObject({ status: 'disputed', chargeRef: 'pay_T3stPaym3nt', dispute: { ref: 'dspt_1', state: 'open' } });
  });

  it('reads a membership update and a succeeded refund', async () => {
    const membership = whopSign(rawFixture('whop/webhook.membership.updated.json'));
    expect(await whopDriver().verifyWebhook(membership.raw, membership.headers)).toMatchObject({
      orderId: SUB_ORDER,
      subscription: { ref: 'mem_T3stM3mb3r', state: 'canceled', planRef: 'plan_Inl1neSub', periodEnd: new Date('2026-11-11T11:00:00.000Z') },
    });
    const refund = whopSign(rawFixture('whop/webhook.refund.created.json'));
    expect(await whopDriver().verifyWebhook(refund.raw, refund.headers)).toMatchObject({ status: 'refunded', chargeRef: 'pay_T3stPaym3nt', refund: { ref: 'rf_T3stR3fund', amount: money('USD', 999) } });
  });

  it('reads the status through the variant of the checkout, refunds the payment, and cancels a membership', async () => {
    const http = whopHttp();
    const driver = whopDriver(http);
    expect(await driver.fetchStatus('ch_T3stC0nf1g')).toMatchObject({ providerRef: 'ch_T3stC0nf1g', chargeRef: 'pay_T3stPaym3nt', status: 'succeeded', amount: money('USD', 999) });
    expect(http.calls[1]?.url).toBe('https://api.whop.com/api/v1/payments?account_id=biz_T3stAcc0unt&variant_id=plan_Inl1neVar&first=10');
    expect(await driver.refund({ providerRef: 'ch_T3stC0nf1g', chargeRef: 'pay_T3stPaym3nt', amount: money('USD', 400), idempotencyKey: 'r' })).toMatchObject({ status: 'pending' });
    expect(jsonOf(http.calls[2])).toEqual({ partial_amount: 4 });
    await driver.cancelSubscription('mem_T3stM3mb3r', { atPeriodEnd: true });
    expect(jsonOf(http.calls[3])).toEqual({ cancel_at_period_end: true });
    expect(await driver.customerPortalUrl('mem_T3stM3mb3r')).toContain('mem_T3stM3mb3r');
  });

  it('refuses a config whose webhook secret is not a ws_ secret', () => {
    let error: unknown;
    try {
      new WhopPaymentDriver({ apiKey: 'k', webhookSecret: 'whsec_x', accountId: 'biz_1' });
    } catch (e) {
      error = e;
    }
    expect((error as { issues?: Array<{ path: unknown[] }> }).issues?.[0]?.path).toEqual(['webhookSecret']);
  });
});

describe('relay', () => {
  it('quotes a strict EXACT_OUTPUT deposit in settlement units and gives an EIP-681 URI', async () => {
    const http = relayHttp();
    const result = await relayDriver(http).createCheckout(relayKit.checkout);
    expect(result).toMatchObject({
      kind: 'deposit',
      providerRef: DEPOSIT,
      address: DEPOSIT,
      chainId: 42161,
      exactAmount: '10004120',
      paymentUri: `ethereum:0xaf88d065e77c8cc2239327c5edb3a432268e5831@42161/transfer?address=${DEPOSIT}&uint256=10004120`,
      expiresAt: new Date(now().getTime() + 30 * 60_000),
    });
    expect(http.calls[0]).toMatchObject({ method: 'POST', url: RELAY_QUOTE_URL });
    expect(http.calls[0]?.headers['x-api-key']).toBe(RELAY_KEYS[0]);
    expect(jsonOf(http.calls[0])).toEqual({
      user: CHAIN_TREASURY,
      originChainId: 42161,
      originCurrency: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
      destinationChainId: CHAIN_ID,
      destinationCurrency: CHAIN_TOKEN,
      tradeType: 'EXACT_OUTPUT',
      amount: '9990000',
      recipient: CHAIN_TREASURY,
      useDepositAddress: true,
      strict: true,
      refundTo: '0x0000000000000000000000000000000000000000',
      recoveryAddress: CHAIN_TREASURY,
    });
  });

  it('refuses a quote for another amount than the order', async () => {
    const driver = new RelayPaymentDriver(RELAY, {
      clock,
      chain: new FakeChainReader(),
      fetch: async () => Response.json({ ...JSON.parse(Buffer.from(rawFixture('relay/quote.json')).toString()), details: { currencyIn: { currency: { chainId: 42161, address: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' }, amount: '1' }, currencyOut: { currency: { chainId: CHAIN_ID, address: CHAIN_TOKEN }, amount: '1' } } }),
    });
    expect((await failure(driver.createCheckout(relayKit.checkout))).code).toBe('payments.provider.answer');
  });

  it('checks the webhook with each active key, and refuses a key that is not configured', async () => {
    const raw = rawFixture('relay/webhook.status-updated.json');
    expect(await relayDriver().verifyWebhook(raw, relaySign(raw, undefined, RELAY_KEYS[0]).headers)).toMatchObject({ providerRef: DEPOSIT, hint: true });
    expect(await relayDriver().verifyWebhook(raw, relaySign(raw, undefined, RELAY_KEYS[1]).headers)).toMatchObject({ providerRef: DEPOSIT, hint: true });
    expect((await failure(relayDriver().verifyWebhook(raw, relaySign(raw, undefined, 'relay_key_unknown').headers))).code).toBe('payments.webhook.signature');
  });

  it('reads the status from the request of this deposit address only, with the fill on the settlement chain', async () => {
    expect(await relayDriver().fetchStatus(DEPOSIT)).toMatchObject({ providerRef: DEPOSIT, status: 'succeeded', chain: { chainId: CHAIN_ID, txHashes: [FILL] } });
    expect(await relayDriver(relayHttp('relay/requests.empty.json')).fetchStatus(DEPOSIT)).toMatchObject({ status: 'pending' });
  });

  it('proves the settlement from the ERC-20 transfers to the treasury, in minor units of USD', async () => {
    const event = await relayDriver().fetchStatus(DEPOSIT);
    expect(await relayDriver().verifySettlement(event)).toEqual({
      received: money('USD', 999),
      proof: `${CHAIN_ID}:${FILL}`,
      parts: [{ ref: `${CHAIN_ID}:${FILL}`, received: money('USD', 999) }],
    });
    const empty = new FakeChainReader();
    expect(await relayDriver(relayHttp(), empty).verifySettlement(event)).toBeNull();
    expect(await relayDriver(relayHttp(), seedChain(new FakeChainReader())).verifySettlement({ ...event, chain: { chainId: 1, txHashes: [FILL] } })).toBeNull();
  });

  it('fails to build without an on-chain reader, naming key rpcUrls', () => {
    let error: unknown;
    try {
      new RelayPaymentDriver(RELAY);
    } catch (e) {
      error = e;
    }
    expect(error).toMatchObject({ code: 'payments.config', context: { key: 'rpcUrls' } });
    expect(() => new RelayPaymentDriver({ ...RELAY, rpcUrls: { [String(CHAIN_ID)]: 'https://base.rpc.test/' } })).not.toThrow();
  });
});

describe('telegram-stars', () => {
  it('sells, refunds and cancels as the seller bot of the checkout', async () => {
    const seller = '654321:SELLER-token';
    const http = recordedFetch([
      { method: 'POST', url: `https://api.telegram.org/bot${seller}/createInvoiceLink`, file: 'telegram/createInvoiceLink.json' },
      { method: 'POST', url: `https://api.telegram.org/bot${seller}/refundStarPayment`, file: 'telegram/true.json' },
      { method: 'POST', url: `https://api.telegram.org/bot${seller}/editUserStarSubscription`, file: 'telegram/true.json' },
    ]);
    const driver = new TelegramStarsPaymentDriver({ webhookSecret: TELEGRAM.webhookSecret }, { fetch: http.fetch, clock });
    driver.sellerTokens = async (botId) => (botId === '654321' ? seller : '');
    await driver.createCheckout({ ...telegramKit.checkout, seller: '654321' });
    await driver.refund({ providerRef: PAYMENT, chargeRef: '7001:stxT3stCharg3', seller: '654321', idempotencyKey: 'refund:1' });
    await driver.cancelSubscription('7001:stxSubF1rst', { atPeriodEnd: true, seller: '654321' });
    expect(http.calls.map((c) => c.url.split('/').at(-1))).toEqual(['createInvoiceLink', 'refundStarPayment', 'editUserStarSubscription']);
  });

  it('refuses a call that names no seller when config has no botToken', async () => {
    const driver = new TelegramStarsPaymentDriver({ webhookSecret: TELEGRAM.webhookSecret }, { fetch: telegramHttp().fetch, clock });
    const error = await driver.createCheckout(telegramKit.checkout).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: 'payments.stars.seller' });
  });

  it('creates an invoice link in XTR with the payment id as payload and an empty provider token', async () => {
    const http = telegramHttp();
    expect(await telegramDriver(http).createCheckout(telegramKit.checkout)).toEqual({ kind: 'redirect', providerRef: PAYMENT, url: 'https://t.me/$AbCdEfGhIjKlMnOp' });
    expect(jsonOf(http.calls[0])).toEqual({
      title: 'Pro pack',
      description: 'Every pack, one time',
      payload: PAYMENT,
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: 'Pro pack', amount: 250 }],
    });
  });

  it('sells a subscription of 30 days (2592000 s) and refuses another period or more than 10,000 Stars', async () => {
    const http = telegramHttp();
    const driver = telegramDriver(http);
    const sub = telegramKit.subscription as NonNullable<typeof telegramKit.subscription>;
    await driver.createSubscription(sub);
    expect(jsonOf(http.calls[0]).subscription_period).toBe(2_592_000);
    expect((await failure(driver.createSubscription({ ...sub, periodDays: 7 }))).code).toBe('payments.limit');
    expect((await failure(driver.createSubscription({ ...sub, amount: money('XTR', 10_001) }))).code).toBe('payments.limit');
  });

  it('refuses a wrong secret token with safeEqual, and reads a payment, a refund and a renewal', async () => {
    const paid = rawFixture('telegram/update.successful_payment.json');
    expect((await failure(telegramDriver().verifyWebhook(paid, telegramSign(paid, 'tg-secret_2').headers))).code).toBe('payments.webhook.signature');
    expect(await telegramDriver().verifyWebhook(paid, telegramSign(paid).headers)).toMatchObject({
      eventId: 'update:900001',
      providerRef: PAYMENT,
      chargeRef: '7001:stxT3stCharg3',
      status: 'succeeded',
      amount: money('XTR', 250),
    });
    const refunded = rawFixture('telegram/update.refunded_payment.json');
    expect(await telegramDriver().verifyWebhook(refunded, telegramSign(refunded).headers)).toMatchObject({ status: 'refunded', refund: { ref: 'stxT3stCharg3', amount: money('XTR', 250) } });
    const first = rawFixture('telegram/update.subscription.first.json');
    expect(await telegramDriver().verifyWebhook(first, telegramSign(first).headers)).toMatchObject({
      status: 'succeeded',
      subscription: { ref: '7001:stxSubF1rst', state: 'active', periodEnd: new Date(1796990400 * 1000) },
    });
    const renewal = rawFixture('telegram/update.subscription.renewal.json');
    const event = await telegramDriver().verifyWebhook(renewal, telegramSign(renewal).headers);
    expect(event).toMatchObject({ status: 'succeeded', renewal: true, chargeRef: '7001:stxSubR3new', amount: money('XTR', 500) });
    expect(event?.subscription).toMatchObject({ state: 'active', periodEnd: new Date(1799582400 * 1000) });
  });

  it('answers a pre-checkout query through answerPreCheckoutQuery', async () => {
    const http = telegramHttp();
    const raw = rawFixture('telegram/update.pre_checkout_query.json');
    const event = await telegramDriver(http).verifyWebhook(raw, telegramSign(raw).headers);
    expect(event).toMatchObject({ providerRef: PAYMENT, status: 'pending', amount: money('XTR', 250) });
    await event?.precheck?.reject('sold out');
    expect(jsonOf(http.calls[0])).toEqual({ pre_checkout_query_id: 'pcq_T3st', ok: false, error_message: 'sold out' });
  });

  it('refunds and cancels with the user id and the charge id, and refuses a partial refund', async () => {
    const http = telegramHttp();
    const driver = telegramDriver(http);
    await driver.refund({ providerRef: PAYMENT, chargeRef: '7001:stxT3stCharg3', idempotencyKey: 'r' });
    expect(jsonOf(http.calls[0])).toEqual({ user_id: 7001, telegram_payment_charge_id: 'stxT3stCharg3' });
    await driver.cancelSubscription('7001:stxSubF1rst', { atPeriodEnd: true });
    expect(jsonOf(http.calls[1])).toEqual({ user_id: 7001, telegram_payment_charge_id: 'stxSubF1rst', is_canceled: true });
    expect((await failure(driver.refund({ providerRef: PAYMENT, chargeRef: '7001:x', amount: money('XTR', 1), idempotencyKey: 'r' }))).code).toBe('payments.capability');
    expect((await failure(driver.cancelSubscription('7001:stxSubF1rst', { atPeriodEnd: false }))).code).toBe('payments.capability');
  });

  it('never puts the bot token in an error', async () => {
    const driver = telegramDriver({ calls: [], fetch: async () => Response.json({ ok: false, error_code: 400, description: 'Bad Request: CHARGE_ALREADY_REFUNDED' }, { status: 400 }) });
    const error = await failure(driver.refund({ providerRef: PAYMENT, chargeRef: '7001:stxT3stCharg3', idempotencyKey: 'r' }));
    expect(error.message).toContain('CHARGE_ALREADY_REFUNDED');
    expect(error.message).not.toContain(TELEGRAM.botToken);
    const offline = telegramDriver({
      calls: [],
      fetch: async (url) => {
        throw new TypeError(`fetch failed for ${url}`);
      },
    });
    const network = await failure(offline.createCheckout(telegramKit.checkout));
    expect(network.code).toBe('payments.provider.request');
    expect(network.message).not.toContain(TELEGRAM.botToken);
  });
});
