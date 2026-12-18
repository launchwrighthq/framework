import { describe, expect, it } from 'vitest';
import { covers, DAY_MS, formatMinor, netBy, netOf, type PaymentFigureRow, windows } from '../../../../src/console/platform/payment-figures.mts';

const NOW = Date.parse('2026-12-18T00:00:00.000Z');
const at = (daysAgo: number): string => new Date(NOW - daysAgo * DAY_MS).toISOString();
const row = (over: Partial<PaymentFigureRow>): PaymentFigureRow => ({ driver: 'card', state: 'succeeded', amount: '1000', refunded: '0', currency: 'USD', createdAt: at(1), ...over });

describe('netOf', () => {
  it('keeps the amount less the refund of a kept state only', () => {
    expect(netOf(row({ amount: '1000', refunded: '250', state: 'partially_refunded' }))).toBe(750);
    expect(netOf(row({ state: 'failed' }))).toBe(0);
  });
});

describe('netBy', () => {
  it('sums the net per key inside the window, largest first', () => {
    const span = windows(NOW, 30);
    const rows = [row({ driver: 'card', amount: '500' }), row({ driver: 'stars', amount: '900' }), row({ driver: 'card', amount: '700' }), row({ driver: 'card', createdAt: at(40) })];
    expect(netBy(rows, span.current, (r) => r.driver)).toEqual([
      { key: 'card', value: 1200 },
      { key: 'stars', value: 900 },
    ]);
    expect(netBy(rows, span.prior, (r) => r.driver)).toEqual([{ key: 'card', value: 1000 }]);
  });
});

describe('covers', () => {
  it('trusts a page that is not full and a full page that reaches past the window', () => {
    const span = windows(NOW, 30);
    expect(covers({ rows: [row({ createdAt: at(2) })], total: 1 }, span.prior)).toBe(true);
    expect(covers({ rows: [row({ createdAt: at(2) })], total: 5 }, span.current)).toBe(false);
    expect(covers({ rows: [row({ createdAt: at(31) })], total: 5 }, span.current)).toBe(true);
  });
});

describe('formatMinor', () => {
  it('turns minor units into money of the currency', () => {
    expect(formatMinor(1999, 'USD')).toBe('$19.99');
    expect(formatMinor(1500, 'JPY')).toBe('¥1,500');
    // Intl puts a no-break space between an unknown code and the number.
    expect(formatMinor(250, 'XTR')).toMatch(/^XTR\s250$/);
  });
});
