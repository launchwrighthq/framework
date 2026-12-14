import { describe, expect, it } from 'vitest';
import { analyzeTable, defaultSelection } from '../../../../../src/partner/console/spend-import/analyze.mts';
import { contentMapping } from '../../../../../src/partner/console/spend-import/columns.mts';
import { SpendImportError } from '../../../../../src/partner/console/spend-import/errors.mts';
import { readReport } from '../../../../../src/partner/console/spend-import/read-report.mts';
import { readSelection } from '../../../../../src/partner/console/spend-import/review.mts';
import type { AnalyzeStage } from '../../../../../src/partner/console/spend-import/types.mts';
import { EXPECTED, spendFile } from '../../../../support/spend-import.mts';

const FILES = Object.keys(EXPECTED);

async function refusal(files: File[]): Promise<SpendImportError> {
  const error = await readReport(files).then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof SpendImportError)) throw new TypeError(`expected a SpendImportError, got ${String(error)}`);
  return error;
}

describe('readReport', () => {
  it.each(FILES)('reads %s to the days and amounts of its fixture', async (name) => {
    const want = EXPECTED[name];
    if (want === undefined) throw new RangeError(name);
    const table = await readReport([spendFile(name)]);
    const mapping = contentMapping(table);
    const analysis = analyzeTable(table, mapping);
    const reading = readSelection(table, mapping, defaultSelection(analysis, want.pick), null);
    expect({
      network: analysis.network,
      mapping,
      campaigns: analysis.campaigns,
      currency: reading.detected,
      days: Object.fromEntries(reading.days.map((d) => [d.day, d.amount])),
    }).toEqual({ network: want.network, mapping: want.mapping, campaigns: want.campaigns, currency: want.currency, days: want.days });
  });

  it('keeps the period end that the Google title line names', async () => {
    const table = await readReport([spendFile('google-ads.csv')]);
    expect(table.periodEnd).toBe(EXPECTED['google-ads.csv']?.periodEnd);
  });

  it('picks the sheet with spend and keeps its sheet row numbers', async () => {
    // The first tab is a summary, and the table of the second tab starts under a title and a blank row.
    const table = await readReport([spendFile('hand-kept.xlsx')]);
    expect(table.rowNumbers).toEqual(EXPECTED['hand-kept.xlsx']?.rowNumbers);
  });

  it('reports each stage of a spreadsheet read in order', async () => {
    const stages: AnalyzeStage[] = [];
    await readReport([spendFile('meta.csv')], { onProgress: (stage) => stages.push(stage) });
    expect(stages).toEqual(['read', 'columns']);
  });

  it('refuses a quoted cell that never closes with its row', async () => {
    const error = await refusal([spendFile('malformed.csv')]);
    expect({ reason: error.reason, row: error.row, code: error.code }).toEqual({ reason: 'malformed', row: 4, code: 'partners.spend_import.malformed' });
  });

  it('refuses a table with days and no amount column', async () => {
    const text = 'Date,Campaign\n2026-11-02,Podcasts\n2026-11-03,Podcasts\n';
    const error = await refusal([new File([text], 'days.csv', { type: 'text/csv' })]);
    expect(error.reason).toBe('no_amounts');
  });

  it('refuses a workbook whose zip is broken', async () => {
    // An XLSX file is a zip, and these bytes start one that never completes.
    const error = await refusal([new File(['PK\u0003\u0004garbage'], 'broken.xlsx')]);
    expect(error.reason).toBe('unreadable');
  });

  it('refuses two spreadsheets dropped at once', async () => {
    const error = await refusal([spendFile('meta.csv'), spendFile('exoclick.csv')]);
    expect(error.reason).toBe('too_many_files');
  });

  it('refuses a file type that the import does not read', async () => {
    const error = await refusal([new File(['%PDF'], 'report.pdf')]);
    expect(error.reason).toBe('bad_type');
  });

  it('stops before reading when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('closed'));
    await expect(readReport([spendFile('meta.csv')], { signal: controller.signal })).rejects.toThrow('closed');
  });
});
