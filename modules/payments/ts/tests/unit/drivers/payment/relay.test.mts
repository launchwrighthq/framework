// The Relay quote, its error answer, the status map and the deprecation warning, over recorded
// answers. The quote fixtures are a real v3 answer with the deposit address and amounts replaced.
import { jsonLogger, LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { FakeChainReader, money, RelayPaymentDriver } from '../../../../src/index.mts';
import { CHAIN_ID, CHAIN_PAYER, CHAIN_TOKEN, CHAIN_TREASURY, seedChain } from '../../../../src/testing/index.mts';
import { clock, fixture, jsonOf } from '../../../support/http.mts';
import { DEPOSIT, FILL, RELAY, RELAY_QUOTE_URL, relayDriver, relayHttp, relayKit } from '../../../support/kits.mts';

const REQUEST_FIELDS = [
  'amount',
  'destinationChainId',
  'destinationCurrency',
  'originChainId',
  'originCurrency',
  'recipient',
  'recoveryAddress',
  'refundTo',
  'strict',
  'tradeType',
  'useDepositAddress',
  'user',
];

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LaunchwrightError);
  return error as LaunchwrightError;
}

describe('RelayPaymentDriver', () => {
  it('posts the quote to /quote/v3 with the 12 request fields and no other', async () => {
    const http = relayHttp();
    const result = await relayDriver(http).createCheckout(relayKit.checkout);
    expect(http.calls).toHaveLength(1);
    expect(http.calls[0]).toMatchObject({ method: 'POST', url: RELAY_QUOTE_URL });
    expect(Object.keys(jsonOf(http.calls[0])).sort()).toEqual(REQUEST_FIELDS);
    expect(result).toMatchObject({ kind: 'deposit', providerRef: DEPOSIT, address: DEPOSIT });
  });

  it('keeps the request id of the quote in the checkout', async () => {
    const result = await relayDriver().createCheckout(relayKit.checkout);
    expect(result.quoteRequestId).toBe(fixture('relay/quote.json').requestId);
  });

  it('refuses a quote whose deposit address is open', async () => {
    const driver = relayDriver(relayHttp(undefined, { file: 'relay/quote.open.json' }));
    const error = await failure(driver.createCheckout(relayKit.checkout));
    expect(error.code).toBe('payments.provider.answer');
    expect(error.message).toContain('no strict deposit address');
  });

  it('refuses a quote that names another recovery address than the treasury', async () => {
    const driver = relayDriver(relayHttp(undefined, { file: 'relay/quote.recovery.json' }));
    const error = await failure(driver.createCheckout(relayKit.checkout));
    expect(error.code).toBe('payments.provider.answer');
    expect(error.message).toContain('another recovery address');
  });

  it('puts the error code and the request id of an error answer into the error context', async () => {
    const answer = fixture('relay/error.invalid-params.json');
    const driver = relayDriver(relayHttp(undefined, { file: 'relay/error.invalid-params.json', status: 400 }));
    const error = await failure(driver.createCheckout(relayKit.checkout));
    expect(error.code).toBe('payments.provider.answer');
    expect(error.context).toEqual({ driver: 'relay', operation: 'quote', status: 400, errorCode: answer.errorCode, requestId: answer.requestId });
  });

  it('reports a failure as confirming, because Relay can still retry it', async () => {
    const event = await relayDriver(relayHttp('relay/requests.failure.json')).fetchStatus(DEPOSIT);
    expect(event).toMatchObject({ providerRef: DEPOSIT, status: 'confirming' });
  });

  it('reports a refund as failed', async () => {
    const event = await relayDriver(relayHttp('relay/requests.refund.json')).fetchStatus(DEPOSIT);
    expect(event).toMatchObject({ providerRef: DEPOSIT, status: 'failed' });
    expect(event.chain).toBeUndefined();
  });

  it('reports the fill of a deposit address that an earlier request refunded, with its proof', async () => {
    const driver = relayDriver(relayHttp('relay/requests.refund-then-fill.json'));
    const event = await driver.fetchStatus(DEPOSIT);
    expect(event).toMatchObject({ providerRef: DEPOSIT, status: 'succeeded', chain: { chainId: CHAIN_ID, txHashes: [FILL] } });
    expect(await driver.verifySettlement(event)).toEqual({ received: money('USD', 999), proof: `${CHAIN_ID}:${FILL}`, parts: [{ ref: `${CHAIN_ID}:${FILL}`, received: money('USD', 999) }] });
  });

  it('gives one proof part per fill transaction with what that transaction carried', async () => {
    const second = `0x${'d'.repeat(64)}`;
    const chain = seedChain(new FakeChainReader());
    chain.set(CHAIN_ID, second, [{ token: CHAIN_TOKEN, from: CHAIN_PAYER, to: CHAIN_TREASURY, value: 5_000_000n, logIndex: 1 }]);
    const event = { providerRef: DEPOSIT, status: 'succeeded' as const, chain: { chainId: CHAIN_ID, txHashes: [second, FILL] }, occurredAt: clock.date(), raw: {} };
    // 9_990_000 and 5_000_000 USDC base units (6 decimals) are 999 and 500 US cents.
    expect(await relayDriver(relayHttp(), chain).verifySettlement(event)).toEqual({
      received: money('USD', 1499),
      proof: `${CHAIN_ID}:${FILL},${second}`,
      parts: [
        { ref: `${CHAIN_ID}:${FILL}`, received: money('USD', 999) },
        { ref: `${CHAIN_ID}:${second}`, received: money('USD', 500) },
      ],
    });
  });

  it('logs payments.relay.deprecated once for two answers of one path that carry a Deprecation header', async () => {
    const sunset = 'Tue, 23 Feb 2027 00:00:00 GMT';
    const lines: Array<Record<string, unknown>> = [];
    const log = jsonLogger({ clock, write: (line) => void lines.push(JSON.parse(line) as Record<string, unknown>) });
    const http = relayHttp(undefined, { headers: { deprecation: '@1795564800', sunset } });
    const driver = new RelayPaymentDriver(RELAY, { fetch: http.fetch, clock, chain: seedChain(new FakeChainReader()), log });
    await driver.createCheckout(relayKit.checkout);
    await driver.createCheckout(relayKit.checkout);
    expect(http.calls).toHaveLength(2);
    const warnings = lines.filter((line) => line.msg === 'payments.relay.deprecated');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ level: 'warn', driver: 'relay', path: '/quote/v3', sunset });
  });
});
