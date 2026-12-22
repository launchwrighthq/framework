// Pure rules of the kit parts that both kits share: the page window of the pager, the count and
// relative time text, the option filter of the searchable select and the status tones. No DOM, no import.

/** One entry of a page window: a page number or a gap between two runs of pages. */
export type PageWindowEntry = number | 'gap';

/**
 * The pages that a numbered pager shows: the first, the last, and `siblings` pages on each side of
 * `page`. A gap of one page shows the page, not a gap.
 */
export function pageWindow(page: number, pages: number, siblings = 1): PageWindowEntry[] {
  if (pages <= 0) return [];
  const current = Math.min(Math.max(page, 1), pages);
  const shown = new Set<number>([1, pages]);
  for (let p = current - siblings; p <= current + siblings; p += 1) if (p >= 1 && p <= pages) shown.add(p);
  const sorted = [...shown].sort((a, b) => a - b);
  const out: PageWindowEntry[] = [];
  let last = 0;
  for (const p of sorted) {
    if (p - last === 2) out.push(p - 1);
    else if (p - last > 2) out.push('gap');
    out.push(p);
    last = p;
  }
  return out;
}

/** A count with digit grouping, "1,284" in `en-US`. */
export function formatCount(value: number, locale = 'en-US'): string {
  return new Intl.NumberFormat(locale).format(value);
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 24 * 3600_000],
  ['month', 30 * 24 * 3600_000],
  ['week', 7 * 24 * 3600_000],
  ['day', 24 * 3600_000],
  ['hour', 3600_000],
  ['minute', 60_000],
  ['second', 1000],
];

/**
 * The time from `now` to `at` in words, for example "5 minutes ago" or "in 2 days". The largest
 * whole unit applies. Below 45 seconds the text is the `numeric: 'auto'` word for 0 seconds ("now").
 */
export function relativeTime(at: number, now: number, locale?: string): string {
  const diff = at - now;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (Math.abs(diff) < 45_000) return format.format(0, 'second');
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms) return format.format(Math.trunc(diff / ms), unit);
  }
  return format.format(0, 'second');
}

/** The milliseconds of an ISO text, a `Date` or a number. NaN for a text that is not a date. */
export function timeOf(value: string | number | Date): number {
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  return Date.parse(value);
}

/** Lower case without accents, so "Zürich" matches "zur". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/** The options whose label holds every word of `query`, in their order. An empty query keeps all. */
export function filterOptions<O extends { label: string; keywords?: readonly string[] }>(options: readonly O[], query: string): O[] {
  const words = fold(query).split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return [...options];
  return options.filter((o) => {
    const text = fold([o.label, ...(o.keywords ?? [])].join(' '));
    return words.every((w) => text.includes(w));
  });
}

/** The tones of a status badge and an alert. */
export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'error';

/** The level of a section head: 1 for a page, 2 for a card, 3 for a widget or a form section. */
export type SectionHeadLevel = 1 | 2 | 3 | 'h1' | 'h2' | 'h3';

const HEADING_TAGS = { 1: 'h1', 2: 'h2', 3: 'h3', h1: 'h1', h2: 'h2', h3: 'h3' } as const;

/** The heading element of a section head. A head without a level is a card head, `h2`. */
export function headingTag(level: SectionHeadLevel | undefined): 'h1' | 'h2' | 'h3' {
  return HEADING_TAGS[level ?? 2];
}
