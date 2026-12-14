// An XLSX or XLS workbook as the rows of each sheet. SheetJS loads only when a workbook arrives.
import { SpendImportError } from './errors.mts';

/** The SheetJS tarball that a console app installs as `xlsx`. The npm registry holds only an older release. */
export const XLSX_TARBALL = 'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz';

export interface SheetCells {
  name: string;
  cells: string[][];
  /** The 1-based sheet row of `cells[0]`. */
  firstRow: number;
}

interface XlsxSheet {
  '!ref'?: string;
}

/** The part of SheetJS that the reader calls. */
export interface XlsxModule {
  read(data: ArrayBuffer, options: { type: 'array'; cellFormula: boolean; cellHTML: boolean; cellDates: boolean; UTC: boolean }): { SheetNames: string[]; Sheets: Record<string, XlsxSheet | undefined> };
  utils: {
    sheet_to_json<T>(sheet: XlsxSheet, options: { header: 1; raw: boolean; defval: string; blankrows: boolean; UTC: boolean }): T[];
    decode_range(ref: string): { s: { r: number } };
  };
}

const defaultLoad = async (): Promise<XlsxModule> => (await import('./peer-imports.mjs')).importXlsx();

/** SheetJS, the optional peer `xlsx`. A console app without it gets `missing_package`. */
export async function loadXlsx(load: () => Promise<XlsxModule> = defaultLoad): Promise<XlsxModule> {
  try {
    return await load();
  } catch (cause) {
    throw new SpendImportError('missing_package', { what: `Install xlsx from ${XLSX_TARBALL} in the console app to read Excel files.`, cause });
  }
}

/**
 * A date cell is the day that the sheet shows: `UTC` reads its wall clock as UTC, so the zone of
 * the browser cannot move it. Excel keeps 15 significant digits, and past that a double is noise.
 */
function cellText(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'number') return String(Number.parseFloat(value.toPrecision(15)));
  if (typeof value === 'string') return value;
  return typeof value === 'boolean' ? String(value) : '';
}

/** Values only: a formula gives its cached result, and nothing is evaluated. `load` replaces the import of SheetJS. */
export async function readWorkbook(bytes: ArrayBuffer, load?: () => Promise<XlsxModule>): Promise<SheetCells[]> {
  const XLSX = await loadXlsx(load);
  const book = XLSX.read(bytes, { type: 'array', cellFormula: false, cellHTML: false, cellDates: true, UTC: true });
  return book.SheetNames.map((name) => {
    const sheet = book.Sheets[name];
    const ref = sheet?.['!ref'];
    if (sheet === undefined || ref === undefined) return { name, cells: [], firstRow: 1 };
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '', blankrows: true, UTC: true });
    return { name, cells: rows.map((row) => row.map(cellText)), firstRow: XLSX.utils.decode_range(ref).s.r + 1 };
  });
}
