import { describe, expect, it } from 'vitest';
import { minorOf } from '../../../../src/partner/console/figures.tsx';

describe('minorOf', () => {
  it('reads a sum with the decimals of its currency', () => {
    expect([minorOf(' 6 ', 'USD'), minorOf('6.5', 'USD'), minorOf('1,15', 'EUR'), minorOf('600', 'JPY'), minorOf('1.234', 'KWD')]).toEqual([600, 650, 115, 600, 1234]);
  });

  it('gives null for more decimals than the currency has', () => {
    expect([minorOf('6.005', 'USD'), minorOf('6.5', 'JPY')]).toEqual([null, null]);
  });

  it('gives null for a comma that can mean a thousand', () => {
    expect([minorOf('1,000', 'USD'), minorOf('1,000', 'JPY'), minorOf('1,000', 'KWD')]).toEqual([null, null, null]);
  });

  it('gives null for a sum past the safe whole numbers', () => {
    expect(minorOf('99999999999999999', 'USD')).toBeNull();
  });
});
