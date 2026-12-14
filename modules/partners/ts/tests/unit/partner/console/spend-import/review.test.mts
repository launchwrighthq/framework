import { describe, expect, it } from 'vitest';
import { autoMapping, toReportTable } from '../../../../../src/partner/console/spend-import/columns.mts';
import { localState, overallPercent, readSelection, stagesOf } from '../../../../../src/partner/console/spend-import/review.mts';
import type { ColumnMapping } from '../../../../../src/partner/console/spend-import/types.mts';

const WHOLE = { campaigns: [''], adSets: {} };

function reading(rows: string[][], asked: string | null = null, edits: Record<number, string> = {}, mapping?: ColumnMapping) {
  const table = toReportTable(rows);
  return readSelection(table, mapping ?? autoMapping(table.headers), WHOLE, asked, edits);
}

describe('readSelection', () => {
  it('holds the currency open while the rows name two of them', () => {
    const read = reading([
      ['Day', 'Spend', 'Currency'],
      ['2026-11-02', '1.00', 'EUR'],
      ['2026-11-03', '2.00', 'USD'],
    ]);
    expect({ currency: read.currency, currencies: read.detected.currencies }).toEqual({ currency: null, currencies: ['EUR', 'USD'] });
  });

  it('asks about a currency word of the header until the partner answers', () => {
    const rows = [
      ['date', 'Spent budget, Gram'],
      ['2026-11-02', '3.81361'],
    ];
    // The header names no field alias, so the mapping is the one the content gives.
    const mapping = { day: 0, spend: 1 };
    const open = reading(rows, null, {}, mapping);
    expect([open.currency, open.detected.word, reading(rows, 'TON', {}, mapping).currency]).toEqual([null, 'Gram', 'TON']);
  });

  it('applies the correction of an unread amount to its day', () => {
    const read = reading(
      [
        ['Day', 'Spend'],
        ['2026-11-02', '1O.00'],
        ['2026-11-02', '2.50'],
      ],
      null,
      { 0: '10.00' },
    );
    expect(read.days.map((d) => [d.day, d.amount, d.rows.map((r) => r.unread)])).toEqual([['2026-11-02', '12.50', [true, false]]]);
  });

  it('leaves out a day whose every row reads zero', () => {
    const read = reading([
      ['Day', 'Spend'],
      ['2026-11-02', '0'],
      ['2026-11-03', '4.00'],
    ]);
    expect(read.days.map((d) => d.day)).toEqual(['2026-11-03']);
  });
});

describe('localState', () => {
  it('places a day before, inside, after or past today', () => {
    const target = { id: 'c1', name: 'A', startsOn: '2026-11-03', endsOn: '2026-11-05' };
    expect(['2026-11-02', '2026-11-04', '2026-11-06', '2026-11-08'].map((day) => localState(day, target, '2026-11-07'))).toEqual(['before', 'inside', 'after', 'future']);
  });
});

describe('overallPercent', () => {
  it('counts the OCR stage of a screenshot into the whole bar', () => {
    expect([overallPercent(stagesOf(true), 'ocr', 50), overallPercent(stagesOf(false), 'convert', 100)]).toEqual([30, 100]);
  });
});
