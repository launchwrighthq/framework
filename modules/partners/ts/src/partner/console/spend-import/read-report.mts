// From the dropped files to a report table, with the progress of each stage. Reading writes
// nothing: the table stays in the browser until the review sends its days to the preview.
import { acceptFiles, type ImportFile } from './accept.mts';
import { parseAmount } from './amount.mts';
import { autoMapping, contentMapping, toReportTable } from './columns.mts';
import { decodeText, parseCsv } from './csv.mts';
import { dayOrderOf, parseDay } from './days.mts';
import { SpendImportError } from './errors.mts';
import { type OcrOptions, readScreenshots } from './ocr.mts';
import type { AnalyzeStage, ReportTable } from './types.mts';
import { readWorkbook, type SheetCells } from './workbook.mts';

export interface ReadOptions {
  onProgress?: (stage: AnalyzeStage, percent: number) => void;
  signal?: AbortSignal;
  /** Required for screenshots: where the OCR engine loads from. */
  ocr?: Omit<OcrOptions, 'onProgress' | 'signal'>;
}

const isAbort = (e: unknown): boolean => e instanceof Error && e.name === 'AbortError';

/** A failure of a reader becomes one sentence. A refusal or an abort passes through as it is. */
async function reading<T>(what: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if (e instanceof SpendImportError || isAbort(e)) throw e;
    throw new SpendImportError('unreadable', { what, cause: e });
  }
}

/** A Spend column found by its contents, or a Day and a Spend column found by their headers. */
function hasSpend(sheet: SheetCells): boolean {
  if (sheet.cells.every((row) => row.every((cell) => cell.trim() === ''))) return false;
  const table = toReportTable(sheet.cells, { firstRow: sheet.firstRow });
  const mapping = autoMapping(table.headers);
  return contentMapping(table).spend !== undefined || (mapping.day !== undefined && mapping.spend !== undefined);
}

/** The first sheet that holds a Spend column, else the first sheet. */
function pickSheet(sheets: readonly SheetCells[]): SheetCells {
  return sheets.find(hasSpend) ?? sheets[0] ?? { name: '', cells: [], firstRow: 1 };
}

/**
 * A table opens only with a column of days and another of amounts, each read in most rows, whatever
 * the headers say. A blank cell is no amount. A table without days needs a Spend column found by its
 * contents.
 */
export function refuseUnreadable(table: ReportTable): void {
  const columns = table.headers.map((_, at) => table.rows.map((row) => (row[at] ?? '').trim()));
  const most = (cells: string[], reads: (cell: string) => boolean): boolean => cells.filter(reads).length * 2 > table.rows.length;
  const days = columns.flatMap((cells, at) => {
    const order = dayOrderOf(cells);
    return most(cells, (cell) => parseDay(cell, order) !== null) ? [at] : [];
  });
  if (days.length === 0) {
    if (contentMapping(table).spend === undefined) throw new SpendImportError('no_days');
    return;
  }
  const amounts = columns.some((cells, at) => !days.includes(at) && most(cells, (cell) => cell !== '' && parseAmount(cell) !== null));
  if (!amounts) throw new SpendImportError('no_amounts');
}

export async function readReport(files: readonly ImportFile[], options: ReadOptions = {}): Promise<ReportTable> {
  const { signal, onProgress = () => undefined } = options;
  const accepted = acceptFiles(files);
  signal?.throwIfAborted();
  onProgress('read', 0);
  let table: ReportTable;
  if (accepted.kind === 'images') {
    const ocr = options.ocr;
    if (ocr === undefined) throw new SpendImportError('unreadable', { what: 'the console gives no OCR assets for screenshots' });
    onProgress('ocr', 0);
    const blobs = await Promise.all(accepted.files.map(async (file) => new Blob([await file.arrayBuffer()], { type: file.type })));
    const { cells, confidence } = await reading('the screenshot could not be read', () =>
      readScreenshots(blobs, { ...ocr, onProgress: (percent) => onProgress('ocr', percent), ...(signal === undefined ? {} : { signal }) }),
    );
    table = toReportTable(cells, { confidence });
  } else if (accepted.format === 'excel') {
    const { file } = accepted;
    const sheet = pickSheet(await reading('it is not a valid Excel workbook', async () => readWorkbook(await file.arrayBuffer())));
    table = toReportTable(sheet.cells, { firstRow: sheet.firstRow });
  } else {
    const { file } = accepted;
    const cells = await reading('it is not readable text', async () => parseCsv(decodeText(new Uint8Array(await file.arrayBuffer()))));
    table = toReportTable(cells);
  }
  signal?.throwIfAborted();
  onProgress('columns', 0);
  refuseUnreadable(table);
  return table;
}
