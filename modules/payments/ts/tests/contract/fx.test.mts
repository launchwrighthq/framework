// Every fx driver runs the contract suite: the fake, and each real source on the answers recorded
// from its public API. The clock stands on the day of the recording.
import { fakeClock } from '@launchwrighthq/testing';
import { runContract } from '@launchwrighthq/kernel/testing';
import { BinanceFxSource, CoingeckoFxSource, FakeFxSource, FRANKFURTER_CURRENCIES, FrankfurterFxSource, FX_BASE, FX_FIAT_CODES, OpenErApiFxSource } from '../../src/index.mts';
import { fxContract } from '../../src/testing/index.mts';
import { type Exchange, recordedFetch } from '../support/http.mts';

/** The day the answers were recorded: Binance's daily candle of "today" starts at its midnight. */
const clock = fakeClock('2026-12-14T12:00:00Z');
const COINS = ['BTC', 'ETH', 'SOL', 'LTC'];

/** A fetch that answers every GET with `file` and `status`. */
const failingFetch = (file: string, status: number) => recordedFetch([{ method: 'GET', url: /.*/, file, status }]).fetch;
const fetchOf = (exchanges: Exchange[]) => recordedFetch(exchanges).fetch;

runContract(
  fxContract({
    priced: ['EUR', 'GBP', 'JPY', 'BTC', 'TON'],
    history: { currencies: ['EUR', 'TON'], from: '2026-12-07', to: '2026-12-09' },
    failing: () => {
      const fake = new FakeFxSource({}, { clock });
      fake.fail();
      return fake;
    },
  }),
  () => new FakeFxSource({}, { clock }),
);

runContract(
  fxContract({
    priced: [...FRANKFURTER_CURRENCIES],
    history: { currencies: ['EUR', 'GBP', 'JPY'], from: '2026-12-04', to: '2026-12-09' },
    failing: () => new FrankfurterFxSource({}, { fetch: failingFetch('fx/frankfurter/error.not-found.json', 404) }),
  }),
  () =>
    new FrankfurterFxSource(
      {},
      {
        fetch: fetchOf([
          { method: 'GET', url: /^https:\/\/api\.frankfurter\.dev\/v1\/latest\?base=USD&symbols=/, file: 'fx/frankfurter/latest.json' },
          { method: 'GET', url: /^https:\/\/api\.frankfurter\.dev\/v1\/2026-12-04\.\.2026-12-09\?base=USD&symbols=EUR,GBP,JPY$/, file: 'fx/frankfurter/history.json' },
        ]),
      },
    ),
);

runContract(
  fxContract({
    priced: FX_FIAT_CODES.filter((c) => c !== FX_BASE),
    failing: () => new OpenErApiFxSource({}, { fetch: failingFetch('fx/open-er-api/error.unsupported-code.json', 200) }),
  }),
  () => new OpenErApiFxSource({}, { fetch: fetchOf([{ method: 'GET', url: 'https://open.er-api.com/v6/latest/USD', file: 'fx/open-er-api/latest.json' }]) }),
);

runContract(
  fxContract({
    priced: ['BTC', 'ETH', 'TON', 'SOL', 'LTC'],
    history: { currencies: ['TON'], from: '2026-12-07', to: '2026-12-09' },
    failing: () => new CoingeckoFxSource({}, { clock, fetch: failingFetch('fx/coingecko/error.not-found.json', 404) }),
  }),
  () =>
    new CoingeckoFxSource(
      {},
      {
        clock,
        fetch: fetchOf([
          { method: 'GET', url: /^https:\/\/api\.coingecko\.com\/api\/v3\/simple\/price\?/, file: 'fx/coingecko/latest.json' },
          { method: 'GET', url: /\/coins\/the-open-network\/market_chart\/range\?vs_currency=usd&from=1796601600&to=1796860799$/, file: 'fx/coingecko/history.ton.json' },
        ]),
      },
    ),
);

runContract(
  fxContract({
    priced: COINS,
    history: { currencies: ['BTC'], from: '2026-12-07', to: '2026-12-09' },
    failing: () => new BinanceFxSource({}, { clock, fetch: failingFetch('fx/binance/error.invalid-symbol.json', 400) }),
  }),
  () =>
    new BinanceFxSource(
      {},
      {
        clock,
        fetch: fetchOf([
          ...COINS.map((coin): Exchange => ({ method: 'GET', url: new RegExp(`symbol=${coin}USDT&interval=1d&startTime=1797206400000&`), file: `fx/binance/latest.${coin.toLowerCase()}.json` })),
          { method: 'GET', url: /symbol=BTCUSDT&interval=1d&startTime=1796601600000&endTime=1796860799999&/, file: 'fx/binance/history.btc.json' },
        ]),
      },
    ),
);
