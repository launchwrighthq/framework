// The review step without React: the chosen rows per day with the corrections of the partner, their
// currency, and each day against the days of the campaign.
import { type DecimalMark, nanoOf, parseAmount, sumAmounts } from './amount.mts';
import { spendMark, sumDays, sumNames } from './analyze.mts';
import { detectCurrency } from './currency.mts';
import type { AnalyzeStage, ColumnMapping, DetectedCurrency, ReportDayRow, ReportSelection, ReportTable } from './types.mts';

/** A file that names no currency reads as USD. */
export const DEFAULT_CURRENCY = 'USD';

/** A day against the days of the campaign: `before` and `after` extend it when chosen, `future` never saves. */
export type SpendDayState = 'inside' | 'before' | 'after' | 'future';

/** The campaign that an import lands in. `id` is null for a new campaign that is not created yet. */
export interface SpendImportTarget {
  id: string | null;
  name: string;
  startsOn: string;
  endsOn: string | null;
}

/** One row of the file behind a day, after the correction of the partner. */
export interface ImportRow {
  index: number;
  row: number;
  /** An exact decimal in the currency of the file, or null while its text does not read. */
  amount: string | null;
  /** The text of the field: the correction, else the amount as read, else the cell as the file holds it. */
  text: string;
  lowConfidence: boolean;
  /** The cell of the file did not read, so the partner fills the row in. */
  unread: boolean;
}

export interface ReadingGroup {
  rows: ImportRow[];
  /** The sum of the rows, or null while one of them does not read. */
  amount: string | null;
}

export interface ImportReading {
  /** The file has no Day column: `names` and `total` stand for `days`. */
  noDays: boolean;
  detected: DetectedCurrency;
  /** Null while the rows name several currencies, or name a word that the partner has not answered. */
  currency: string | null;
  days: (ReadingGroup & { day: string })[];
  names: (ReadingGroup & { name: string })[];
  total: string | null;
}

/** The stages of reading, a screenshot adding OCR. */
export const stagesOf = (screenshot: boolean): AnalyzeStage[] =>
  screenshot ? ['read', 'ocr', 'columns', 'group', 'convert'] : ['read', 'columns', 'group', 'convert'];

/** The percent of the whole bar from the stage and the own percent of the stage. */
export function overallPercent(stages: readonly AnalyzeStage[], stage: AnalyzeStage, percent: number): number {
  const at = Math.max(0, stages.indexOf(stage));
  return Math.round(((at + Math.min(100, Math.max(0, percent)) / 100) / stages.length) * 100);
}

/** A day against the days of the target, before the server answers. The answer of the server wins. */
export function localState(day: string, target: SpendImportTarget, today: string): SpendDayState {
  if (day > today) return 'future';
  if (day < target.startsOn) return 'before';
  if (target.endsOn !== null && day > target.endsOn) return 'after';
  return 'inside';
}

const isZero = (amount: string | null): boolean => amount !== null && nanoOf(amount) === 0n;

const sumRows = (rows: readonly ImportRow[]): string | null =>
  rows.some((row) => row.amount === null) ? null : sumAmounts(rows.map((row) => row.amount ?? '0'));

function rowsOf(rows: readonly ReportDayRow[], edits: Readonly<Record<number, string>>, mark: DecimalMark | null): ImportRow[] {
  return rows.map((row) => {
    const edit = edits[row.index];
    return {
      index: row.index,
      row: row.row,
      amount: edit === undefined ? row.amount : (parseAmount(edit, mark)?.amount ?? null),
      text: edit ?? row.amount ?? row.cell,
      lowConfidence: row.lowConfidence,
      unread: row.amount === null,
    };
  });
}

/**
 * The chosen rows per day, or per name in a report with no days, with the corrections applied, and
 * their currency. Several currencies leave it null, and a pick of the partner never relabels them.
 * A day whose every row reads zero is left out.
 */
export function readSelection(
  table: ReportTable,
  mapping: ColumnMapping,
  selection: ReportSelection,
  asked: string | null,
  edits: Readonly<Record<number, string>> = {},
): ImportReading {
  const noDays = mapping.day === undefined;
  const mark = spendMark(table, mapping);
  const grouped = noDays ? [] : sumDays(table, mapping, selection).filter((d) => !d.rows.every((row) => isZero(row.amount)));
  const named = noDays ? sumNames(table, mapping, selection) : [];
  const indices = [...grouped, ...named].flatMap((group) => group.rows.map((row) => row.index));
  const detected = detectCurrency(table, mapping, indices);
  const fallback = detected.word === null ? DEFAULT_CURRENCY : null;
  const currency = detected.currencies.length > 1 ? null : (asked ?? detected.currencies[0] ?? fallback);
  const days = grouped.map((d) => {
    const rows = rowsOf(d.rows, edits, mark);
    return { day: d.day, rows, amount: sumRows(rows) };
  });
  const names = named.map((n) => {
    const rows = rowsOf(n.rows, edits, mark);
    return { name: n.name, rows, amount: sumRows(rows) };
  });
  const total = noDays && names.length > 0 && names.every((n) => n.amount !== null) ? sumAmounts(names.map((n) => n.amount ?? '0')) : null;
  return { noDays, detected, currency, days, names, total };
}
