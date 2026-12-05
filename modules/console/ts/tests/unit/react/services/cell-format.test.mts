import { describe, expect, it } from 'vitest';
import { formatCell } from '../../../../src/react/index.mts';

describe('formatCell', () => {
  it.each([
    ['number', 1234.5, {}, '1,234.5'],
    ['number', 3, { digits: 2 }, '3.00'],
    ['percent', 0.256, {}, '25.6%'],
    ['money', '12.5', { currency: 'EUR' }, '€12.50'],
    ['money', 12.5, {}, '12.50'],
    ['date', '2026-11-13T23:30:00Z', {}, 'Nov 13, 2026'],
    ['datetime', '2026-11-13T23:30:00Z', { timeZone: 'Europe/Berlin' }, 'Nov 14, 2026, 12:30 AM'],
    ['id', '0190f0f0-0000-7000', {}, '0190…7000'],
    ['boolean', false, { no: 'Nein' }, 'Nein'],
    ['json', { a: 1 }, {}, '{"a":1}'],
    ['text', null, {}, '-'],
  ] as const)('writes a %s cell of %j', (kind, value, opts, text) => {
    expect(formatCell(kind, value, { locale: 'en-US', ...opts })).toBe(text);
  });

  it('gives the own text of a value that the kind cannot read', () => {
    expect(formatCell('number', 'n/a', { locale: 'en-US' })).toBe('n/a');
    expect(formatCell('date', 'soon', { locale: 'en-US' })).toBe('soon');
  });
});
