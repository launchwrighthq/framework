// The currency codes that a spend report may name: fiat, then the five crypto tickers that the fx
// driver prices.

export const FIAT_CODES: readonly string[] = (
  'USD EUR GBP RUB UAH KZT BYN INR TRY BRL MXN ARS CLP COP PEN IDR PHP THB VND MYR SGD JPY CNY HKD ' +
  'TWD KRW AUD NZD CAD CHF SEK NOK DKK PLN CZK HUF RON BGN ILS AED SAR EGP NGN ZAR KES PKR BDT GEL AZN UZS'
).split(' ');

export const CRYPTO_CODES: readonly string[] = ['BTC', 'ETH', 'TON', 'SOL', 'LTC'];

export const CURRENCY_CODES: ReadonlySet<string> = new Set([...FIAT_CODES, ...CRYPTO_CODES]);
