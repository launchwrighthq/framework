// The text of a grid cell per kind: numbers, percents, money and times on `Intl`. Pure functions,
// so each rule has a unit test. The React cells of `cells.tsx` call them.

/** The kinds of a grid cell. `text` is the default. */
export const CELL_KINDS = ['text', 'number', 'percent', 'money', 'date', 'datetime', 'relative', 'id', 'copy', 'link', 'status', 'tag', 'boolean', 'json'] as const;
export type CellKind = (typeof CELL_KINDS)[number];

/** A long opaque id as its two ends, `0193…4f2a`. A time-ordered id shares its head with its neighbours, so the tail stays. */
export function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 4)}…${id.slice(-4)}`;
}

/** The kinds whose cell aligns to the end, so the digits of a column line up. */
export const NUMERIC_KINDS: ReadonlySet<CellKind> = new Set(['number', 'percent', 'money']);

export interface CellFormat {
  locale?: string;
  /** The time zone of `date` and `datetime`. Default UTC, as the server stores times. */
  timeZone?: string;
  /** Fraction digits of `number` (default 0 to 2) and `percent` (default 1). */
  digits?: number;
  /** The ISO 4217 code of `money`. */
  currency?: string;
  /** The words of `boolean`. Default "Yes" and "No". */
  yes?: string;
  no?: string;
}

/** An empty value: null, undefined, an empty text or an empty list. Its cell shows a dash. */
export function isBlank(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

/** The number of a value: a number, or a text that holds one (a decimal amount). Null otherwise. */
export function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/**
 * The text of `value` for a kind that is plain text: `number`, `percent` (a ratio, 0.25 is 25%),
 * `money`, `date`, `datetime`, `id` (the first 8 characters), `boolean`, `json` and `text`. A
 * blank value gives `-`. A value that the kind cannot read gives its own text.
 */
export function formatCell(kind: CellKind, value: unknown, opts: CellFormat = {}): string {
  if (isBlank(value)) return '-';
  const n = numberOf(value);
  switch (kind) {
    case 'number':
      return n === null ? String(value) : new Intl.NumberFormat(opts.locale, { maximumFractionDigits: opts.digits ?? 2, minimumFractionDigits: opts.digits ?? 0 }).format(n);
    case 'percent': {
      const digits = opts.digits ?? 1;
      return n === null ? String(value) : new Intl.NumberFormat(opts.locale, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
    }
    case 'money':
      if (n === null) return String(value);
      return opts.currency
        ? new Intl.NumberFormat(opts.locale, { style: 'currency', currency: opts.currency }).format(n)
        : new Intl.NumberFormat(opts.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
    case 'date':
    case 'datetime': {
      const ms = typeof value === 'number' ? value : value instanceof Date ? value.getTime() : Date.parse(String(value));
      if (Number.isNaN(ms)) return String(value);
      const style: Intl.DateTimeFormatOptions =
        kind === 'date' ? { dateStyle: 'medium', timeZone: opts.timeZone ?? 'UTC' } : { dateStyle: 'medium', timeStyle: 'short', timeZone: opts.timeZone ?? 'UTC' };
      return new Intl.DateTimeFormat(opts.locale, style).format(ms);
    }
    case 'id':
      return shortId(String(value));
    case 'boolean':
      return value === true ? (opts.yes ?? 'Yes') : value === false ? (opts.no ?? 'No') : String(value);
    case 'json':
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
    default:
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}
