import { describe, expect, it } from 'vitest';
import { minorOf, moneyText } from '../../../src/services/money-text.mts';

describe('moneyText', () => {
  it('uses the decimals of the currency', () => {
    expect([moneyText(8340, 'USD'), moneyText(500, 'JPY')]).toEqual(['$83.40', '¥500']);
  });
});

describe('minorOf', () => {
  it('reads an amount with and without decimals', () => {
    expect([minorOf('40.5', 'USD'), minorOf('40', 'USD'), minorOf('500', 'JPY')]).toEqual([4050, 4000, 500]);
  });

  it('refuses a sign, a word and more decimals than the currency has', () => {
    expect([minorOf('-1', 'USD'), minorOf('ten', 'USD'), minorOf('1.234', 'USD'), minorOf('', 'USD'), minorOf('1.5', 'JPY')]).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});
