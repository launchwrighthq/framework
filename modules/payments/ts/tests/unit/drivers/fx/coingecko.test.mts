import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { CoingeckoFxSource } from '../../../../src/index.mts';
import { fixture, recordedFetch } from '../../../support/http.mts';

const LATEST = fixture('fx/coingecko/latest.json');
const TON_RANGE = fixture('fx/coingecko/history.ton.json') as { prices: Array<[number, number]> };
const clock = fakeClock('2026-12-14T12:00:00Z');

function source(cfg: Record<string, unknown> = {}) {
  const recorded = recordedFetch([
    { method: 'GET', url: /\/simple\/price\?/, file: 'fx/coingecko/latest.json' },
    { method: 'GET', url: /\/coins\/the-open-network\/market_chart\/range\?/, file: 'fx/coingecko/history.ton.json' },
  ]);
  return { recorded, driver: new CoingeckoFxSource(cfg, { clock, fetch: recorded.fetch }) };
}

describe('CoingeckoFxSource', () => {
  it('gives the full USD price of each coin, dated by its update time', async () => {
    const { driver, recorded } = source();
    const day = new Date(LATEST['the-open-network'].last_updated_at * 1000).toISOString().slice(0, 10);
    expect(await driver.latest(['TON', 'EUR'])).toEqual([{ currency: 'TON', day, value: String(LATEST['the-open-network'].usd), quoted: 'usd_per_unit' }]);
    expect(recorded.calls[0]?.url).toBe('https://api.coingecko.com/api/v3/simple/price?ids=the-open-network&vs_currencies=usd&precision=full&include_last_updated_at=true');
  });

  it('sends the demo key header only when the config sets a key', async () => {
    const keyless = source();
    await keyless.driver.latest(['BTC']);
    expect(keyless.recorded.calls[0]?.headers['x-cg-demo-api-key']).toBeUndefined();
    const keyed = source({ apiKey: 'cg-demo-test' });
    await keyed.driver.latest(['BTC']);
    expect(keyed.recorded.calls[0]?.headers['x-cg-demo-api-key']).toBe('cg-demo-test');
  });

  it('takes the last point of each UTC day of a range as its rate', async () => {
    const { driver } = source();
    const last = new Map<string, number>();
    for (const [ms, usd] of TON_RANGE.prices) last.set(new Date(ms).toISOString().slice(0, 10), usd);
    const quotes = await driver.history(['TON'], '2026-12-07', '2026-12-09');
    expect(quotes.map((q) => [q.day, q.value])).toEqual([...last].filter(([day]) => day <= '2026-12-09').map(([day, usd]) => [day, String(usd)]));
  });

  it('makes no call for a range that ends more than 365 days back', async () => {
    const { driver, recorded } = source();
    expect(await driver.history(['TON'], '2025-01-01', '2025-01-31')).toEqual([]);
    expect(recorded.calls).toEqual([]);
  });
});
