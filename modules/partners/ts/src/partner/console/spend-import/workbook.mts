// An XLSX or XLS workbook as the rows of each sheet. SheetJS loads only when a workbook arrives.

export interface SheetCells {
  name: string;
  cells: string[][];
  /** The 1-based sheet row of `cells[0]`. */
  firstRow: number;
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

/** Values only: a formula gives its cached result, and nothing is evaluated. */
export async function readWorkbook(bytes: ArrayBuffer): Promise<SheetCells[]> {
  const XLSX = await import('xlsx');
  const book = XLSX.read(bytes, { type: 'array', cellFormula: false, cellHTML: false, cellDates: true, UTC: true });
  return book.SheetNames.map((name) => {
    const sheet = book.Sheets[name];
    const ref = sheet?.['!ref'];
    if (sheet === undefined || ref === undefined) return { name, cells: [], firstRow: 1 };
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '', blankrows: true, UTC: true });
    return { name, cells: rows.map((row) => row.map(cellText)), firstRow: XLSX.utils.decode_range(ref).s.r + 1 };
  });
}
