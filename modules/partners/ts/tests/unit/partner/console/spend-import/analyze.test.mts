import { describe, expect, it } from 'vitest';
import { analyzeTable, defaultSelection, rowsAreAds, selectionInFile, sumDays, sumNames } from '../../../../../src/partner/console/spend-import/analyze.mts';
import { autoMapping, contentMapping, toReportTable } from '../../../../../src/partner/console/spend-import/columns.mts';
import { readReport } from '../../../../../src/partner/console/spend-import/read-report.mts';
import { spendFile } from '../../../../support/spend-import.mts';

describe('analyzeTable', () => {
  it('lists the file rows whose day does not read', () => {
    const table = toReportTable([
      ['Day', 'Campaign', 'Cost'],
      ['2026-11-02', 'A', '1.00'],
      ['yesterday', 'A', '2.00'],
      ['2026-11-04', 'A', '3.00'],
    ]);
    expect(analyzeTable(table, autoMapping(table.headers)).unreadRows).toEqual([3]);
  });
});

describe('defaultSelection', () => {
  it('picks the campaign of the file named like ours, ignoring case and punctuation', async () => {
    const table = await readReport([spendFile('meta.csv')]);
    const analysis = analyzeTable(table, contentMapping(table));
    expect(defaultSelection(analysis, 'brand search test').campaigns).toEqual(['Brand search, test']);
  });

  it('picks nothing when several campaigns match no name', async () => {
    const table = await readReport([spendFile('meta.csv')]);
    expect(defaultSelection(analyzeTable(table, contentMapping(table)), 'Winter').campaigns).toEqual([]);
  });
});

describe('sumDays', () => {
  it('leaves out the rows of an ad set that the partner unticks', async () => {
    const table = await readReport([spendFile('meta.csv')]);
    const mapping = contentMapping(table);
    const days = sumDays(table, mapping, { campaigns: ['Autumn podcasts'], adSets: { 'Autumn podcasts': ['Lookalike 1%'] } });
    expect(days.map((d) => [d.day, d.rows.map((r) => r.amount)])).toEqual([
      ['2026-11-02', ['7.60']],
      ['2026-11-03', ['8.25']],
      ['2026-11-04', ['11.30']],
      ['2026-11-05', ['0.00']],
    ]);
  });
});

describe('selectionInFile', () => {
  it('keeps a remembered choice cut to the ad sets of this file', async () => {
    const table = await readReport([spendFile('meta.csv')]);
    const analysis = analyzeTable(table, contentMapping(table));
    const remembered = { campaigns: ['Autumn podcasts', 'Gone'], adSets: { 'Autumn podcasts': ['Broad 25-44', 'Old set'] } };
    expect(selectionInFile(analysis, remembered)).toEqual({ campaigns: ['Autumn podcasts'], adSets: { 'Autumn podcasts': ['Broad 25-44'] } });
  });
});

describe('sumNames', () => {
  it('groups a report of ads with no days by the ad title', () => {
    const table = toReportTable([
      ['Ad ID', 'Ad Title', 'Views', 'Amount, Gram'],
      ['101', 'Listen free', '1200', '29.2408'],
      ['102', 'Listen free', '600', '13.4516'],
      ['103', 'New episode', '300', '7.2325'],
    ]);
    const mapping = contentMapping(table);
    expect({
      ads: rowsAreAds(table, mapping),
      names: sumNames(table, mapping, { campaigns: ['Listen free', 'New episode'], adSets: {} }).map((n) => [n.name, n.rows.map((r) => r.amount)]),
    }).toEqual({
      ads: true,
      names: [
        ['Listen free', ['29.2408', '13.4516']],
        ['New episode', ['7.2325']],
      ],
    });
  });
});
