import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { usdMinorAt, usdPerUnit } from '../../../src/services/fx-convert.mts';

describe('usdMinorAt', () => {
  it('rounds a half cent away from zero for both signs', () => {
    // 3 cents at 2 units per USD is 1.5 cents.
    expect(usdMinorAt(3n, 2, '2', 'per_usd')).toBe(2n);
    expect(usdMinorAt(-3n, 2, '2', 'per_usd')).toBe(-2n);
  });

  it('keeps every digit of a long USD price', () => {
    // 1 BTC (10^8 satoshi) at the recorded CoinGecko price 46804.472830154664 is 4680447.28... cents.
    expect(usdMinorAt(100_000_000n, 8, '46804.472830154664', 'usd_per_unit')).toBe(4_680_447n);
  });

  it('reads a rate written with an exponent', () => {
    // 1000 TON at 1e-3 USD per TON is 1.00 USD.
    expect(usdMinorAt(1000n * 10n ** 9n, 9, '1e-3', 'usd_per_unit')).toBe(100n);
  });

  it('refuses a zero rate with payments.fx.rate', () => {
    expect(() => usdMinorAt(100n, 2, '0.000', 'per_usd')).toThrow(LaunchwrightError);
    expect(() => usdMinorAt(100n, 2, 'abc', 'per_usd')).toThrow(/not a decimal/);
  });
});

describe('usdPerUnit', () => {
  it('inverts a per-USD rate and keeps a USD-per-unit rate', () => {
    expect(usdPerUnit('4', 'per_usd')).toBe(0.25);
    expect(usdPerUnit('2.5', 'usd_per_unit')).toBe(2.5);
  });
});
