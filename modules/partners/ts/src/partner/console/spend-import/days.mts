// The day reader: the text of a cell to a UTC day `YYYY-MM-DD`, and the period that a title names.

const DAY_MS = 86_400_000;

export type DayOrder = 'dmy' | 'mdy';

const MONTH_NAMES = 'january february march april may june july august september october november december'.split(' ');
const MONTHS = MONTH_NAMES.map((name) => name.slice(0, 3));
const SLASHED = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T,].*)?$/;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

function isoDay(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function monthOf(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
}

/** Decided over the whole column: a first part over 12 anywhere means day first, else month first. */
export function dayOrderOf(values: readonly string[]): DayOrder {
  return values.some((value) => Number(SLASHED.exec(value.trim())?.[1] ?? 0) > 12) ? 'dmy' : 'mdy';
}

export function parseDay(text: string, order: DayOrder = 'mdy'): string | null {
  const s = text.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(s);
  if (m !== null) return isoDay(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T,].*)?$/.exec(s);
  if (m !== null) return isoDay(Number(m[3]), Number(m[2]), Number(m[1]));
  m = SLASHED.exec(s);
  if (m !== null) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return order === 'dmy' ? isoDay(Number(m[3]), b, a) : isoDay(Number(m[3]), a, b);
  }
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(s);
  if (m !== null && monthOf(m[1] ?? '') > 0) return isoDay(Number(m[3]), monthOf(m[1] ?? ''), Number(m[2]));
  m = /^(\d{1,2}) ([A-Za-z]{3,9})\.?,? (\d{4})$/.exec(s);
  if (m !== null && monthOf(m[2] ?? '') > 0) return isoDay(Number(m[3]), monthOf(m[2] ?? ''), Number(m[1]));
  // An Excel serial day number between 1982 and 2119.
  if (/^\d{5}$/.test(s) && Number(s) >= 30000 && Number(s) <= 80000) {
    return new Date(EXCEL_EPOCH_MS + Number(s) * DAY_MS).toISOString().slice(0, 10);
  }
  return null;
}

const FULL_DATE = /\b\d{4}-\d{2}-\d{2}\b|\b[A-Za-z]{3,9}\.? \d{1,2}, \d{4}\b|\b\d{1,2} [A-Za-z]{3,9}\.?,? \d{4}\b/g;

/** The latest full date of a line, else the last day of the latest month that it names alone. */
function lineEnd(line: string): string | null {
  const days = [...line.matchAll(FULL_DATE)].map(([found]) => parseDay(found)).filter((day) => day !== null);
  if (days.length === 0) {
    for (const [, name = '', year = ''] of line.matchAll(/\b([A-Za-z]{3,9})\.? (\d{4})\b/g)) {
      const month = monthOf(name);
      if (month > 0 && MONTH_NAMES[month - 1]?.startsWith(name.toLowerCase())) {
        days.push(new Date(Date.UTC(Number(year), month, 0)).toISOString().slice(0, 10));
      }
    }
  }
  return days.sort().at(-1) ?? null;
}

/**
 * The last day of the period that a title or a total line names: the last day of the month for
 * `Total in Oct 2026`, the later day for `01 Sep 2026 - 15 Sep 2026`. Null when no line names one.
 */
export function periodEndOf(lines: readonly string[]): string | null {
  const ends = lines.map(lineEnd).filter((end) => end !== null);
  return ends.sort().at(-1) ?? null;
}
