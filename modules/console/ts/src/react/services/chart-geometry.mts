// The pure geometry of the console charts: the value domain, the line path, the stacked bars, the
// funnel shapes, a share of a whole and the change against a prior figure. No React and no DOM,
// so each rule has its own unit test.

/** One point on the time axis: `at`, and a number per series key. A missing or null value draws nothing. */
export interface ChartRow {
  at: string | number;
  [key: string]: string | number | null | undefined;
}

/** The value range of the y axis. */
export interface Domain {
  min: number;
  max: number;
}

/** The number of `row[key]`, or null when it is not a finite number. */
export function valueOf(row: ChartRow, key: string): number | null {
  const v = row[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * The y domain of `keys` over `rows`. `zero` (default true) keeps 0 in the domain, as a bar or a
 * count chart needs; a sparkline passes false to show the shape of the data. A flat series gets a
 * domain of 1 around its value, so its line sits in the middle.
 */
export function domainOf(rows: readonly ChartRow[], keys: readonly string[], zero = true): Domain {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    for (const key of keys) {
      const v = valueOf(row, key);
      if (v === null) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (min === Number.POSITIVE_INFINITY) return { min: 0, max: 1 };
  if (zero) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  if (min === max) return { min: min - 0.5, max: max + 0.5 };
  return { min, max };
}

/** The y of a value in a box of `height`, with `max` at the top. */
export function yOf(value: number, domain: Domain, height: number): number {
  return height - ((value - domain.min) / (domain.max - domain.min)) * height;
}

/** The x of point `index` of `count` in a box of `width`. One point sits in the middle. */
export function xOf(index: number, count: number, width: number): number {
  return count <= 1 ? width / 2 : (index / (count - 1)) * width;
}

/**
 * The SVG path of one series: `M` at the first point and `L` to each next one. A missing value
 * breaks the line, and the next point starts a new `M`. Coordinates have two decimals.
 */
export function linePath(rows: readonly ChartRow[], key: string, domain: Domain, width: number, height: number): string {
  const parts: string[] = [];
  let open = false;
  rows.forEach((row, i) => {
    const v = valueOf(row, key);
    if (v === null) {
      open = false;
      return;
    }
    parts.push(`${open ? 'L' : 'M'}${round(xOf(i, rows.length, width))} ${round(yOf(v, domain, height))}`);
    open = true;
  });
  return parts.join(' ');
}

/** One drawn bar segment. */
export interface BarSegment {
  key: string;
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  value: number;
}

/**
 * The stacked bars of `keys`: one column per row, segments in the order of `keys` from the bottom.
 * A negative value counts as 0. The domain runs from 0 to the largest column total.
 */
export function stackedBars(rows: readonly ChartRow[], keys: readonly string[], width: number, height: number, gap = 0.2): BarSegment[] {
  const totals = rows.map((row) => keys.reduce((sum, key) => sum + Math.max(0, valueOf(row, key) ?? 0), 0));
  const top = Math.max(1, ...totals);
  const slot = rows.length === 0 ? 0 : width / rows.length;
  const bar = slot * (1 - gap);
  const out: BarSegment[] = [];
  rows.forEach((row, index) => {
    let base = 0;
    for (const key of keys) {
      const value = Math.max(0, valueOf(row, key) ?? 0);
      if (value === 0) continue;
      const h = (value / top) * height;
      out.push({ key, index, x: round(index * slot + (slot - bar) / 2), y: round(height - base - h), width: round(bar), height: round(h), value });
      base += h;
    }
  });
  return out;
}

/** A signed change against a prior figure. */
export interface Change {
  /** `+12.5%`, `-3.0%`, or for points `+0.8 pt`. */
  text: string;
  trend: 'up' | 'down';
}

/**
 * The change of `current` against `prior`: a percent of the prior's size, or with `points` the
 * difference of two shares (0 to 1) in percentage points. Null against a prior of 0, and null
 * when the change rounds to 0 at one decimal.
 */
export function changeOf(current: number, prior: number, opts: { points?: boolean; locale?: string } = {}): Change | null {
  if (prior === 0) return null;
  const delta = opts.points ? (current - prior) * 100 : ((current - prior) / Math.abs(prior)) * 100;
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0) return null;
  const digits = new Intl.NumberFormat(opts.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.abs(rounded));
  const sign = rounded < 0 ? '-' : '+';
  return { text: opts.points ? `${sign}${digits} pt` : `${sign}${digits}%`, trend: rounded < 0 ? 'down' : 'up' };
}

/**
 * A part as a share of a whole: no decimals from 10%, one from 1%, two significant digits below
 * 1%, cut and never rounded up. A nonzero part never reads `0%`: below 0.01% it reads `<0.01%`.
 * Null when the whole is 0.
 */
export function shareText(part: number, whole: number, locale?: string): string | null {
  if (whole === 0) return null;
  const percent = (part / whole) * 100;
  if (percent === 0) return '0%';
  if (percent < 0.01) return `<${new Intl.NumberFormat(locale).format(0.01)}%`;
  const digits = percent >= 10 ? 0 : percent >= 1 ? 1 : 1 - Math.floor(Math.log10(percent));
  // The 1e-9 keeps a binary fraction such as 0.29 * 100 = 28.999999999999996 at 29.
  const cut = Math.floor(percent * 10 ** digits + 1e-9) / 10 ** digits;
  return `${new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(cut)}%`;
}

/** The drawn shape of one funnel step. */
export interface FunnelShape {
  key: string;
  value: number;
  /** The SVG polygon points of the step in its slot: from the edge of the step before to its own edge. */
  points: string;
}

/** The thinnest edge of a nonzero step, and the rule of a zero step, in viewBox units. */
export const FUNNEL_MIN_EDGE = 8;
export const FUNNEL_ZERO_EDGE = 2;

function funnelEdge(value: number, first: number, height: number): number {
  if (value <= 0 || first <= 0) return FUNNEL_ZERO_EDGE;
  return Math.max(FUNNEL_MIN_EDGE, (value / first) * height);
}

/** True when no step counts more than the step before it. A funnel that grows is a data error, never clamped. */
export function funnelNarrows(values: readonly number[]): boolean {
  return values.every((value, i) => i === 0 || value <= (values[i - 1] ?? 0));
}

/**
 * The shapes of a funnel in a box of `width` by `height`: one slot per step, left to right. The
 * first step fills its slot. Each later step narrows from the edge of the step before to its own
 * edge, both centred on the middle line. An edge is the share of the first step, at least
 * FUNNEL_MIN_EDGE for a nonzero step, and FUNNEL_ZERO_EDGE for a step of 0.
 */
export function funnelShapes(steps: readonly { key: string; value: number }[], width: number, height: number): FunnelShape[] {
  const first = steps[0]?.value ?? 0;
  const slot = steps.length === 0 ? 0 : width / steps.length;
  return steps.map((step, i) => {
    const before = i === 0 ? step.value : (steps[i - 1]?.value ?? 0);
    const a = funnelEdge(before, first, height);
    const b = funnelEdge(step.value, first, height);
    const x0 = round(i * slot);
    const x1 = round((i + 1) * slot);
    const mid = height / 2;
    const points = `${x0},${round(mid - a / 2)} ${x1},${round(mid - b / 2)} ${x1},${round(mid + b / 2)} ${x0},${round(mid + a / 2)}`;
    return { key: step.key, value: step.value, points };
  });
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
