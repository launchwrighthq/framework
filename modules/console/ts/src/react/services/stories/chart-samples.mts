// The sample data and the wrapper parts that the chart, figure and map stories share.
import { select } from '@launchwrighthq/ui/stories';
import type { ValueFormat } from '../chart-format.mts';
import type { ChartSeries } from '../chart-frame.tsx';
import type { ChartRow } from '../chart-geometry.mts';
import { type ConsoleRange, RANGES } from '../ranges.mts';

const FORMATS = {
  count: (value) => new Intl.NumberFormat('en-US').format(value),
  percent: (value) => new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(value),
  money: (value) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value),
} satisfies Record<string, ValueFormat>;

export type FormatName = keyof typeof FORMATS;

export const formatOf = (name: FormatName): ValueFormat => FORMATS[name];

/** The control of a `formatValue` prop: a panel edits no function, so the wrapper finds it by name. */
export const FORMAT_CONTROL = select(Object.keys(FORMATS), 'count', { type: '(value: number) => string', about: 'The value format. This story picks a function by its name.' });

/** The function of a `sentence` prop from a text that holds `{change}`. An empty text gives none. */
export function sentenceOf(template: string): ((change: string) => string) | undefined {
  return template === '' ? undefined : (change) => template.replace('{change}', () => change);
}

/** The props without the empty texts and the nulls, which stand for an absent prop in the panel. */
export function withoutEmpty<T extends object>(props: T): T {
  return Object.fromEntries(Object.entries(props).filter(([, value]) => value !== '' && value !== null && value !== undefined)) as T;
}

/** 1 to 14 December 2026 in UTC. The end is outside the range. */
export const CUSTOM_RANGE: ConsoleRange = '2026-12-01T00:00:00.000Z/2026-12-15T00:00:00.000Z';
export const RANGE_OPTIONS: readonly ConsoleRange[] = [...RANGES, CUSTOM_RANGE];

const DAY = 24 * 3600_000;
const FIRST_DAY = Date.UTC(2026, 11, 1);

/** One row per day from 1 December 2026, with the value of each column at that day. */
function dayRows(columns: Record<string, readonly (number | null)[]>, first = FIRST_DAY): ChartRow[] {
  const length = Math.max(...Object.values(columns).map((values) => values.length));
  return Array.from({ length }, (_, i) => ({
    at: new Date(first + i * DAY).toISOString().slice(0, 10),
    ...Object.fromEntries(Object.entries(columns).map(([key, values]) => [key, values[i] ?? null])),
  }));
}

export const ORDER_SERIES: ChartSeries[] = [
  { key: 'web', label: 'Web' },
  { key: 'mobile', label: 'Mobile' },
  { key: 'store', label: 'Store' },
];

/** `rate` and `visits` are for the line over the bars. */
export const ORDER_ROWS = dayRows({
  web: [420, 465, 438, 512, 548, 390, 362],
  mobile: [310, 298, 342, 365, 401, 455, 472],
  store: [120, 134, 128, 141, 176, 240, 212],
  rate: [0.031, 0.034, 0.032, 0.037, 0.041, 0.044, 0.039],
  visits: [980, 1010, 1040, 1120, 1260, 1190, 1150],
});

export const PRIOR_ROWS = dayRows(
  {
    web: [388, 402, 415, 470, 495, 371, 340],
    mobile: [262, 275, 281, 320, 352, 398, 420],
    store: [131, 126, 139, 133, 160, 221, 205],
  },
  FIRST_DAY - 7 * DAY,
);

/** The third and the fourth day have no answer. */
export const GAP_ROWS = dayRows({ web: [420, 465, null, null, 548, 390, 362] });

/** Three days of a range of two weeks. */
export const SPARSE_ROWS: ChartRow[] = [
  { at: '2026-12-03', web: 12, mobile: 5, store: 2 },
  { at: '2026-12-04', web: 18, mobile: 9, store: 4 },
  { at: '2026-12-10', web: 7, mobile: 11, store: 3 },
];
export const TWO_WEEKS = { from: FIRST_DAY, to: FIRST_DAY + 14 * DAY, unit: 'day' };

export const MANY_SERIES: ChartSeries[] = ['North', 'South', 'East', 'West', 'Centre', 'Islands', 'Coast', 'Hills'].map((label) => ({ key: label.toLowerCase(), label }));
export const MANY_ROWS = dayRows({
  north: [210, 225, 218, 240, 262, 251, 248],
  south: [180, 176, 190, 201, 196, 214, 220],
  east: [150, 162, 158, 149, 171, 183, 177],
  west: [132, 128, 141, 150, 147, 139, 152],
  centre: [96, 104, 99, 112, 120, 117, 109],
  islands: [71, 68, 80, 77, 85, 94, 90],
  coast: [44, 52, 49, 58, 61, 73, 70],
  hills: [20, 24, 31, 27, 35, 33, 38],
});

export const LONG_SERIES: ChartSeries[] = [
  { key: 'web', label: 'Orders from the web store with a saved address' },
  { key: 'mobile', label: 'Orders from the mobile app after a reminder' },
  { key: 'store', label: 'Orders that a customer collects in a store' },
];
