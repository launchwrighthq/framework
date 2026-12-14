import { describe, expect, it } from 'vitest';
import { decimalMarkOf, minorOf, parseAmount, sumAmounts } from '../../../../../src/partner/console/spend-import/amount.mts';

describe('parseAmount', () => {
  it('reads grouped thousands with the decimal mark of the column', () => {
    expect([parseAmount('1.234,56', ','), parseAmount('1,234.56', '.'), parseAmount('1 234,56', ',')].map((p) => p?.amount)).toEqual([
      '1234.56',
      '1234.56',
      '1234.56',
    ]);
  });

  it('names the currency of a symbol on the amount', () => {
    expect(parseAmount('R$ 12,00', ',')).toEqual({ amount: '12.00', symbolCurrency: 'BRL' });
  });

  it('gives no amount for text that is not a number', () => {
    expect(parseAmount('n/a')).toBeNull();
  });
});

describe('decimalMarkOf', () => {
  it('lets three digits after a separator decide nothing', () => {
    expect([decimalMarkOf(['1,234', '5,678']), decimalMarkOf(['1,234', '3,5'])]).toEqual([null, ',']);
  });
});

describe('sumAmounts', () => {
  it('adds amounts with nine places without float error', () => {
    expect(sumAmounts(['0.1', '0.2', '3.81361'])).toBe('4.11361');
  });
});

describe('minorOf', () => {
  it('converts to whole minor units of the currency digits', () => {
    // 2 digits for EUR cents, 9 for nanotons, 0 for yen rounded half away from zero.
    expect([minorOf('12.345', 2), minorOf('3.81361', 9), minorOf('1234.5', 0), minorOf('-0.125', 2)]).toEqual([1235, 3_813_610_000, 1235, -13]);
  });

  it('gives null for a figure past the safe integer range', () => {
    // 10000 ETH in wei is 1e22, far past 2^53.
    expect(minorOf('10000.00', 18)).toBeNull();
  });
});
