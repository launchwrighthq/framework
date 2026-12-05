import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { checkLimits, currencyDecimals, FakePaymentDriver, money, moneyJson, TelegramStarsPaymentDriver, toMajor, toMinor } from '../../../src/index.mts';

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(LaunchwrightError);
    return (error as LaunchwrightError).code;
  }
  return undefined;
}

describe('money', () => {
  it('reads major units into minor units without float rounding', () => {
    expect(toMinor('9.99', 2)).toBe(999n);
    expect(toMinor(9.99, 2)).toBe(999n);
    expect(toMinor('10', 2)).toBe(1000n);
    expect(toMinor('0.1', 2)).toBe(10n);
    expect(toMinor('12345678901234.123456789012345678', 18)).toBe(12345678901234123456789012345678n);
    expect(toMinor('1.50', 1)).toBe(15n);
  });

  it('refuses more decimals than the currency has, and a value that is not a number', () => {
    expect(codeOf(() => toMinor('9.999', 2))).toBe('payments.money.invalid');
    expect(codeOf(() => toMinor('abc', 2))).toBe('payments.money.invalid');
  });

  it('writes minor units as major units', () => {
    expect(toMajor(999n, 2)).toBe('9.99');
    expect(toMajor(5n, 2)).toBe('0.05');
    expect(toMajor(250n, 0)).toBe('250');
    expect(toMajor(-1050n, 2)).toBe('-10.50');
  });

  it('knows zero-decimal currencies and Stars', () => {
    expect(currencyDecimals('USD')).toBe(2);
    expect(currencyDecimals('jpy')).toBe(0);
    expect(currencyDecimals('XTR')).toBe(0);
    expect(currencyDecimals('KWD')).toBe(3);
  });

  it('makes Money from an integer, and refuses a float or a bad code', () => {
    expect(money('usd', 999)).toEqual({ currency: 'USD', minor: 999n });
    expect(moneyJson(money('USD', 999n))).toEqual({ currency: 'USD', minor: '999' });
    expect(codeOf(() => money('USD', 9.5))).toBe('payments.money.invalid');
    expect(codeOf(() => money('US', 1))).toBe('payments.money.invalid');
  });
});

describe('checkLimits', () => {
  it('declares the Stars limits: XTR only, 30 day periods, at most 10,000 Stars per period', () => {
    const stars = new TelegramStarsPaymentDriver({ botToken: '1:x', webhookSecret: 's' });
    expect(stars.limits.subscriptionPeriodDays).toEqual([30]);
    expect(stars.limits.maxSubscriptionAmount).toEqual({ currency: 'XTR', minor: 10_000n });
    expect(codeOf(() => checkLimits(stars, money('XTR', 10_000), 30))).toBeUndefined();
    expect(codeOf(() => checkLimits(stars, money('XTR', 10_001), 30))).toBe('payments.limit');
    expect(codeOf(() => checkLimits(stars, money('XTR', 500), 31))).toBe('payments.limit');
    expect(codeOf(() => checkLimits(stars, money('USD', 500)))).toBe('payments.limit');
  });

  it('refuses an amount of zero', () => {
    expect(codeOf(() => checkLimits(new FakePaymentDriver(), money('USD', 0)))).toBe('payments.limit');
  });
});
