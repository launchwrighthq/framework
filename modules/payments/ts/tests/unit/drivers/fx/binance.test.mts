import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { BinanceFxSource } from '../../../../src/index.mts';
import { fixture, recordedFetch } from '../../../support/http.mts';
import { failure } from '../../../support/service.mts';

const clock = fakeClock('2026-12-14T12:00:00Z');
const HISTORY = fixture('fx/binance/history.btc.json') as Array<[number, string, string, string, string]>;

function source() {
  const recorded = recordedFetch([
    { method: 'GET', url: /symbol=BTCUSDT&interval=1d&startTime=1797206400000&/, file: 'fx/binance/latest.btc.json' },
    { method: 'GET', url: /symbol=TONUSDT&interval=1d&startTime=1797206400000&/, file: 'fx/binance/latest.ton.json' },
    { method: 'GET', url: /symbol=BTCUSDT&interval=1d&startTime=1796601600000&/, file: 'fx/binance/history.btc.json' },
    { method: 'GET', url: /symbol=LTCUSDT/, file: 'fx/binance/error.invalid-symbol.json', status: 400 },
  ]);
  return { recorded, driver: new BinanceFxSource({}, { clock, fetch: recorded.fetch }) };
}

describe('BinanceFxSource', () => {
  it('leaves out a pair that answers no candle for today', async () => {
    // Binance stopped trading TONUSDT in mid 2026: its klines answer is an empty list.
    const { driver } = source();
    const btc = fixture('fx/binance/latest.btc.json') as Array<[number, string, string, string, string]>;
    expect(await driver.latest(['BTC', 'TON'])).toEqual([{ currency: 'BTC', day: '2026-12-14', value: btc[0]?.[4], quoted: 'usd_per_unit' }]);
  });

  it('gives the daily close of each day of a range', async () => {
    const { driver, recorded } = source();
    const quotes = await driver.history(['BTC'], '2026-12-07', '2026-12-09');
    expect(quotes.map((q) => [q.day, q.value])).toEqual(HISTORY.map((row) => [new Date(row[0]).toISOString().slice(0, 10), row[4]]));
    expect(recorded.calls[0]?.url).toBe('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&startTime=1796601600000&endTime=1796860799999&limit=1000');
  });

  it('keeps the pairs that answer when another pair is refused', async () => {
    const { driver } = source();
    expect((await driver.latest(['BTC', 'LTC'])).map((q) => q.currency)).toEqual(['BTC']);
  });

  it('rejects with payments.fx.fetch when every pair is refused', async () => {
    const { driver } = source();
    expect((await failure(driver.latest(['LTC']))).code).toBe('payments.fx.fetch');
  });
});
