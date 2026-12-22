// The values of the grid filters: the URL keys of each type, the text of a set filter and the
// count of the changed filters. Pure functions, so each rule has a unit test.
import type { GridFilter } from './grid-types.mts';
import type { Translate } from './i18n.mts';

/** The filter values by URL key. An absent key is no filter. */
export type FilterValues = Readonly<Record<string, string>>;
/** The keys to write. An empty text takes the key away. */
export type FilterPatch = Readonly<Record<string, string>>;

type FilterKey = Pick<GridFilter, 'key' | 'type'>;

/** The two URL keys of a range filter. */
export const rangeKeysOf = (key: string): { from: string; to: string } => ({ from: `${key}From`, to: `${key}To` });

const isRange = (filter: FilterKey): boolean => filter.type === 'date-range' || filter.type === 'number-range';

/** The URL keys of a filter: two for a range, else its own key. */
export function filterKeysOf(filter: FilterKey): string[] {
  if (!isRange(filter)) return [filter.key];
  const { from, to } = rangeKeysOf(filter.key);
  return [from, to];
}

/** The chosen values of a `multi` filter. */
export const multiValues = (text: string | undefined): string[] => (text ?? '').split(',').filter((value) => value !== '');

/** The patch that takes a filter away. */
export const clearFilter = (filter: FilterKey): FilterPatch => Object.fromEntries(filterKeysOf(filter).map((key) => [key, '']));

/** The values after a patch, with no empty value. */
export function patched(values: FilterValues, patch: FilterPatch): Record<string, string> {
  return Object.fromEntries(Object.entries({ ...values, ...patch }).filter(([, value]) => value !== ''));
}

/** The count of the filters whose value differs between two sets. A range counts once. */
export function changedFilters(filters: readonly FilterKey[], before: FilterValues, after: FilterValues): number {
  return filters.filter((filter) => filterKeysOf(filter).some((key) => (before[key] ?? '') !== (after[key] ?? ''))).length;
}

/** A number in the locale. A text that is no number stays as it is. */
export function numberText(value: string, locale: string | undefined): string {
  const n = Number(value);
  return value.trim() === '' || !Number.isFinite(n) ? value : new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(n);
}

/** One end of a typed range: a number inside the bounds, or an empty text for no limit. */
function boundedEnd(text: string, bounds: Pick<GridFilter, 'min' | 'max'>): string {
  const n = Number(text);
  if (text.trim() === '' || !Number.isFinite(n)) return '';
  return String(Math.min(bounds.max ?? n, Math.max(bounds.min ?? n, n)));
}

/** The patch of two typed ends, or null when the first end is above the last. */
export function numberRangePatch(filter: Pick<GridFilter, 'key' | 'min' | 'max'>, from: string, to: string): FilterPatch | null {
  const first = boundedEnd(from, filter);
  const last = boundedEnd(to, filter);
  if (first !== '' && last !== '' && Number(first) > Number(last)) return null;
  const keys = rangeKeysOf(filter.key);
  return { [keys.from]: first, [keys.to]: last };
}

/** One set filter, as a chip shows it. A `multi` filter gives one per value. */
export interface ActiveFilter {
  id: string;
  label: string;
  value: string;
  /** What takes the filter, or the one value, away. */
  remove: FilterPatch;
}

/** How a chip words the values that need the locale or the clock. */
export interface FilterWords {
  t: Translate;
  locale: string | undefined;
  /** The text of a `date-range` filter. */
  dates: (filter: GridFilter, from: string | undefined, to: string | undefined) => string | null;
}

/** The text of a number range with one or two ends, such as "10 or more". Null with no end. */
function numberRangeText(from: string | undefined, to: string | undefined, { t, locale }: FilterWords): string | null {
  if (from !== undefined && to !== undefined) return t('console.grid.between', { from: numberText(from, locale), to: numberText(to, locale) });
  if (from !== undefined) return t('console.grid.atLeast', { from: numberText(from, locale) });
  return to === undefined ? null : t('console.grid.atMost', { to: numberText(to, locale) });
}

const optionLabel = (filter: GridFilter, value: string): string => filter.options?.find((option) => option.value === value)?.label ?? value;

function wordOf(filter: GridFilter, values: FilterValues, words: FilterWords): string | null {
  const { from, to } = rangeKeysOf(filter.key);
  if (filter.type === 'date-range') return words.dates(filter, values[from], values[to]);
  if (filter.type === 'number-range') return numberRangeText(values[from], values[to], words);
  const value = values[filter.key];
  if (value === undefined) return null;
  if (filter.type === 'boolean') return words.t(value === 'true' ? 'console.cell.yes' : 'console.cell.no');
  return optionLabel(filter, value);
}

/** The text of one filter on its trigger. A `multi` filter shows its one value, or the count of them. Null: not set. */
export function filterWord(filter: GridFilter, values: FilterValues, words: FilterWords): string | null {
  if (filter.type !== 'multi') return wordOf(filter, values, words);
  const [first, ...rest] = multiValues(values[filter.key]);
  if (first === undefined) return null;
  return rest.length === 0 ? optionLabel(filter, first) : numberText(String(rest.length + 1), words.locale);
}

/** The set filters in the order of the toolbar. */
export function activeFilters(filters: readonly GridFilter[], values: FilterValues, words: FilterWords): ActiveFilter[] {
  return filters.flatMap((filter): ActiveFilter[] => {
    if (filter.type === 'multi') {
      const chosen = multiValues(values[filter.key]);
      return chosen.map((value) => ({
        id: `${filter.key}:${value}`,
        label: filter.label,
        value: optionLabel(filter, value),
        remove: { [filter.key]: chosen.filter((other) => other !== value).join(',') },
      }));
    }
    const value = wordOf(filter, values, words);
    return value === null ? [] : [{ id: filter.key, label: filter.label, value, remove: clearFilter(filter) }];
  });
}
