import { describe, expect, it } from 'vitest';
import { OpenErApiFxSource } from '../../../../src/index.mts';
import { fixture, recordedFetch } from '../../../support/http.mts';
import { failure } from '../../../support/service.mts';

const LATEST = fixture('fx/open-er-api/latest.json');

function driverOf(file: string) {
  return new OpenErApiFxSource({}, { fetch: recordedFetch([{ method: 'GET', url: 'https://open.er-api.com/v6/latest/USD', file }]).fetch });
}

describe('OpenErApiFxSource', () => {
  it('dates each rate by the UTC day of the update time of the answer', async () => {
    const day = new Date(LATEST.time_last_update_unix * 1000).toISOString().slice(0, 10);
    expect(await driverOf('fx/open-er-api/latest.json').latest(['RUB', 'USD', 'TON'])).toEqual([{ currency: 'RUB', day, value: String(LATEST.rates.RUB), quoted: 'per_usd' }]);
  });

  it('refuses an answer whose result is an error', async () => {
    // The open endpoint answers an error with HTTP 200 and `result: "error"`.
    const error = await failure(driverOf('fx/open-er-api/error.unsupported-code.json').latest(['RUB']));
    expect(error).toMatchObject({ code: 'payments.fx.fetch', context: { driver: 'open-er-api' } });
  });

  it('rejects a history request with payments.fx.unsupported', async () => {
    const driver = driverOf('fx/open-er-api/latest.json');
    expect(driver.supports('history')).toBe(false);
    expect((await failure(driver.history(['RUB'], '2026-12-01', '2026-12-02'))).code).toBe('payments.fx.unsupported');
  });
});
