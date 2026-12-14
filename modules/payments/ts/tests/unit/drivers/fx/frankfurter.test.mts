import { describe, expect, it } from 'vitest';
import { FrankfurterFxSource } from '../../../../src/index.mts';
import { fixture, recordedFetch } from '../../../support/http.mts';
import { failure } from '../../../support/service.mts';

const LATEST = fixture('fx/frankfurter/latest.json');
const HISTORY = fixture('fx/frankfurter/history.json');

function source(file: string, status = 200) {
  const recorded = recordedFetch([{ method: 'GET', url: /^https:\/\/api\.frankfurter\.dev\/v1\//, file, status }]);
  return { recorded, driver: new FrankfurterFxSource({}, { fetch: recorded.fetch }) };
}

describe('FrankfurterFxSource', () => {
  it('dates each asked rate by the publication day of the answer', async () => {
    const { driver, recorded } = source('fx/frankfurter/latest.json');
    expect(await driver.latest(['EUR', 'RUB'])).toEqual([{ currency: 'EUR', day: LATEST.date, value: String(LATEST.rates.EUR), quoted: 'per_usd' }]);
    // RUB is not an ECB rate: asking for it answers 404, so the URL leaves it out.
    expect(recorded.calls.map((c) => c.url)).toEqual(['https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR']);
  });

  it('makes no call when no asked code is an ECB rate', async () => {
    const { driver, recorded } = source('fx/frankfurter/latest.json');
    expect(await driver.latest(['RUB', 'TON'])).toEqual([]);
    expect(recorded.calls).toEqual([]);
  });

  it('gives each published day of a history range', async () => {
    const { driver, recorded } = source('fx/frankfurter/history.json');
    const quotes = await driver.history(['EUR', 'GBP', 'JPY'], '2026-12-04', '2026-12-09');
    expect([...new Set(quotes.map((q) => q.day))]).toEqual(Object.keys(HISTORY.rates));
    expect(quotes.find((q) => q.currency === 'JPY' && q.day === '2026-12-07')?.value).toBe(String(HISTORY.rates['2026-12-07'].JPY));
    expect(recorded.calls[0]?.url).toBe('https://api.frankfurter.dev/v1/2026-12-04..2026-12-09?base=USD&symbols=EUR,GBP,JPY');
  });

  it('wraps a refused call as payments.fx.fetch with the provider error as its cause', async () => {
    const { driver } = source('fx/frankfurter/error.not-found.json', 404);
    const error = await failure(driver.latest(['EUR']));
    expect(error).toMatchObject({ code: 'payments.fx.fetch', context: { driver: 'frankfurter', operation: 'latest' } });
    expect(error.cause).toMatchObject({ code: 'payments.provider.status' });
  });
});
