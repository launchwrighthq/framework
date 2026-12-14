import { describe, expect, it } from 'vitest';
import { autoMapping, contentMapping, detectNetwork, toReportTable, withField } from '../../../../../src/partner/console/spend-import/columns.mts';
import { SpendImportError } from '../../../../../src/partner/console/spend-import/errors.mts';

describe('autoMapping', () => {
  it('maps the headers of each language to their fields', () => {
    expect([
      autoMapping(['Fecha', 'Campaña', 'Gasto', 'Moneda']),
      autoMapping(['Datum', 'Kampagnenname', 'Anzeigengruppe', 'Ausgegebener Betrag (EUR)']),
      autoMapping(['Tarih', 'Kampanya adı', 'Harcanan tutar']),
    ]).toEqual([
      { day: 0, campaign: 1, spend: 2, currency: 3 },
      { day: 0, campaign: 1, adSet: 2, spend: 3 },
      { day: 0, campaign: 1, spend: 2 },
    ]);
  });

  it('prefers the campaign name over the campaign id', () => {
    expect(autoMapping(['Campaign ID', 'Campaign name', 'Date', 'Cost']).campaign).toBe(1);
  });
});

describe('withField', () => {
  it('moves a column to a new field and frees its old field', () => {
    expect(withField({ day: 0, spend: 3, campaign: 1 }, 'adSet', 1)).toEqual({ day: 0, spend: 3, adSet: 1 });
  });

  it('clears a field when the partner picks no column', () => {
    expect(withField({ day: 0, spend: 3, currency: 4 }, 'currency', null)).toEqual({ day: 0, spend: 3 });
  });
});

describe('contentMapping', () => {
  it('finds Day and Spend by their cells when the headers name neither', () => {
    // A report of an unknown network: the headers are free text, the cells decide.
    const table = toReportTable([
      ['When', 'Channel', 'Views', 'Paid, Gram'],
      ['2026-11-02', 'A', '1200', '3.81361'],
      ['2026-11-03', 'A', '1310', '32.68735'],
    ]);
    expect(contentMapping(table)).toEqual({ day: 0, spend: 3 });
  });
});

describe('detectNetwork', () => {
  it('names no network for headers without a signature column', () => {
    expect(detectNetwork(['Date', 'Spend', 'Currency'])).toBe('unknown');
  });
});

describe('toReportTable', () => {
  it('drops title and total rows and keeps the row of each day', () => {
    const table = toReportTable([['Weekly report'], ['Day', 'Campaign', 'Cost'], ['2026-11-02', 'A', '1.00'], [''], ['2026-11-03', 'A', '2.00'], ['Total', '', '3.00']]);
    expect({ rows: table.rows, rowNumbers: table.rowNumbers }).toEqual({
      rows: [
        ['2026-11-02', 'A', '1.00'],
        ['2026-11-03', 'A', '2.00'],
      ],
      rowNumbers: [3, 5],
    });
  });

  it('refuses cells that hold no row at all', () => {
    expect(() => toReportTable([[''], ['']])).toThrow(SpendImportError);
  });
});
