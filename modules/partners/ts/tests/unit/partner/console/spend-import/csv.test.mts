import { describe, expect, it } from 'vitest';
import { decodeText, parseCsv } from '../../../../../src/partner/console/spend-import/csv.mts';
import { SpendImportError } from '../../../../../src/partner/console/spend-import/errors.mts';
import { spendBytes } from '../../../../support/spend-import.mts';

describe('decodeText', () => {
  it('reads the UTF-16 LE text of Google Ads without a BOM', () => {
    expect(decodeText(spendBytes('google-ads.csv')).split('\r\n')[0]).toBe('Campaign report');
  });

  it('drops the UTF-8 BOM of a Meta export', () => {
    expect(decodeText(spendBytes('meta.csv')).startsWith('"Reporting starts"')).toBe(true);
  });
});

describe('parseCsv', () => {
  it('keeps a delimiter and a doubled quote inside a quoted cell', () => {
    expect(parseCsv('Campaign,Spend\n"Autumn, ""Teaser""",3.00\n')).toEqual([
      ['Campaign', 'Spend'],
      ['Autumn, "Teaser"', '3.00'],
    ]);
  });

  it('splits on semicolons when a decimal comma fills the cells', () => {
    expect(parseCsv('Fecha;Gasto\n19/09/2026;12,50\n21/09/2026;7,50\n')).toEqual([
      ['Fecha', 'Gasto'],
      ['19/09/2026', '12,50'],
      ['21/09/2026', '7,50'],
    ]);
  });

  it('refuses a quoted cell that never closes and names its row', () => {
    const read = (): string[][] => parseCsv('Day,Spend\n2026-11-02,1.00\n"2026-11-03,2.00\n');
    expect(read).toThrow(SpendImportError);
    expect(read).toThrow('Row 3.');
  });
});
