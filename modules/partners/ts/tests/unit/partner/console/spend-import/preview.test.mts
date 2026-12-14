import { describe, expect, it } from 'vitest';
import { analyzeTable, defaultSelection } from '../../../../../src/partner/console/spend-import/analyze.mts';
import { contentMapping } from '../../../../../src/partner/console/spend-import/columns.mts';
import { evenResult, importDays, importResult, rateDayOf, spendPreviewInput, type SpendPreview } from '../../../../../src/partner/console/spend-import/preview.mts';
import { readReport } from '../../../../../src/partner/console/spend-import/read-report.mts';
import { type ImportReading, readSelection, type SpendImportTarget } from '../../../../../src/partner/console/spend-import/review.mts';
import { fixtureDigits, spendFile } from '../../../../support/spend-import.mts';

/** The Meta fixture spends on Nov 2, 3 and 4 of 2026. */
async function metaReading(): Promise<ImportReading> {
  const table = await readReport([spendFile('meta.csv')]);
  const mapping = contentMapping(table);
  return readSelection(table, mapping, defaultSelection(analyzeTable(table, mapping), 'Autumn podcasts'), null);
}

const TARGET: SpendImportTarget = { id: 'c1', name: 'Autumn podcasts', startsOn: '2026-11-03', endsOn: '2026-11-03' };

describe('importDays', () => {
  it('flags the days outside the campaign and leaves them unticked', async () => {
    const days = importDays(await metaReading(), { target: TARGET, today: '2026-11-03', digitsOf: fixtureDigits, ticks: {}, answer: null });
    expect(days.map((d) => [d.day, d.state, d.ticked])).toEqual([
      ['2026-11-02', 'before', false],
      ['2026-11-03', 'inside', true],
      ['2026-11-04', 'future', null],
    ]);
  });

  it('takes the state, the USD and the rate from the answer of the server', async () => {
    const answer: SpendPreview = {
      days: [
        { day: '2026-11-02', currency: 'EUR', amountMinor: 2000, state: 'before', usdMinor: 2160, rate: '1.08', rateDay: '2026-11-02' },
        { day: '2026-11-03', currency: 'EUR', amountMinor: 2335, state: 'inside', usdMinor: null, rate: null, rateDay: null },
      ],
    };
    const days = importDays(await metaReading(), { target: TARGET, today: '2026-11-05', digitsOf: fixtureDigits, ticks: { '2026-11-02': true }, answer });
    expect(days.slice(0, 2).map((d) => [d.day, d.usdMinor, d.rateDay, d.refusal, d.ticked])).toEqual([
      ['2026-11-02', 2160, '2026-11-02', null, true],
      ['2026-11-03', null, null, 'no_rate', true],
    ]);
  });
});

describe('spendPreviewInput', () => {
  it('sends each readable day in minor units of the file currency', async () => {
    expect(spendPreviewInput(await metaReading(), TARGET, '2026-11-05', fixtureDigits)).toEqual({
      days: [
        { day: '2026-11-02', currency: 'EUR', amountMinor: 2000 },
        { day: '2026-11-03', currency: 'EUR', amountMinor: 2335 },
        { day: '2026-11-04', currency: 'EUR', amountMinor: 2115 },
      ],
    });
  });

  it('names the days of a campaign that is not created yet', async () => {
    const input = spendPreviewInput(await metaReading(), { ...TARGET, id: null, endsOn: null }, '2026-11-05', fixtureDigits);
    expect({ startsOn: input?.startsOn, endsOn: input?.endsOn }).toEqual({ startsOn: '2026-11-03', endsOn: null });
  });

  it('holds a day whose corrected amount does not read', async () => {
    const table = await readReport([spendFile('meta.csv')]);
    const mapping = contentMapping(table);
    const selection = defaultSelection(analyzeTable(table, mapping), 'Autumn podcasts');
    // Row index 0 is the Nov 2 row of the Broad ad set; the partner types text that is no number.
    const reading = readSelection(table, mapping, selection, null, { 0: 'twelve' });
    expect(spendPreviewInput(reading, TARGET, '2026-11-05', fixtureDigits)?.days.map((d) => d.day)).toEqual(['2026-11-03', '2026-11-04']);
  });

  it('sends nothing while the rows name two currencies', () => {
    const reading: ImportReading = {
      noDays: false,
      detected: { currencies: ['EUR', 'USD'], source: 'column', word: null },
      currency: null,
      days: [{ day: '2026-11-02', rows: [], amount: '1.00' }],
      names: [],
      total: null,
    };
    expect(spendPreviewInput(reading, TARGET, '2026-11-05', fixtureDigits)).toBeNull();
  });
});

describe('importResult', () => {
  it('saves only the ticked days, oldest first', async () => {
    const days = importDays(await metaReading(), { target: TARGET, today: '2026-11-05', digitsOf: fixtureDigits, ticks: { '2026-11-04': true }, answer: null });
    expect(importResult(days, 'EUR')).toEqual({
      kind: 'daily',
      days: [
        { day: '2026-11-03', currency: 'EUR', amountMinor: 2335 },
        { day: '2026-11-04', currency: 'EUR', amountMinor: 2115 },
      ],
    });
  });
});

describe('evenResult', () => {
  it('turns the total of a report with no days into an even figure', () => {
    const reading: ImportReading = { noDays: true, detected: { currencies: ['TON'], source: 'column', word: null }, currency: 'TON', days: [], names: [], total: '464.13499' };
    expect(evenResult(reading, fixtureDigits)).toEqual({ kind: 'even', currency: 'TON', amountMinor: 464_134_990_000 });
  });
});

describe('rateDayOf', () => {
  it('converts a past period at its last day and a running one at today', async () => {
    const table = await readReport([spendFile('google-ads.csv')]);
    expect([rateDayOf(table, '2026-12-01'), rateDayOf(table, '2026-11-05')]).toEqual(['2026-11-08', '2026-11-05']);
  });
});
