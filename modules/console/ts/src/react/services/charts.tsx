// The chart kit of the console: a frame, time series, stacked bars, a sparkline, a change badge,
// a stat strip, a range select with a period compare, and a range poll. The charts are plain SVG
// on the `--lw-*` variables, so they follow the theme and need no chart library.
import { ChartSkeleton, type ChartSkeletonKind, Checkbox, Select, StatCard } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { type ChartRow, changeOf, domainOf, linePath, stackedBars, valueOf, xOf, yOf } from './chart-geometry.mts';
import { ConsoleContext } from './context.tsx';
import { type Poll, usePoll } from './data.mts';
import { english, type Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import { type ConsoleRange, RANGES, type RangeSpan, rangeSpan } from './ranges.mts';

/** The count of series colours. A seventh series takes the first colour again. */
export const CHART_COLORS = 6;

/** One drawn series: the row key it reads, its legend label and its colour (1 to 6). */
export interface ChartSeries {
  key: string;
  label: string;
  /** 1 to 6. Default: the position of the series. */
  color?: number;
}

export type ValueFormat = (value: number) => string;
export type TimeFormat = (at: string | number) => string;

const W = 600;
/** A count in the number format of the reader. */
export const defaultValue: ValueFormat = (v) => new Intl.NumberFormat().format(v);
const defaultTime: TimeFormat = (at) => String(at);

/** The words of the console, or English outside a `ConsoleApp`. */
export function useT(): Translate {
  return useContext(ConsoleContext)?.t ?? english;
}

function colorOf(series: ChartSeries, index: number): string {
  const n = (((series.color ?? index + 1) - 1) % CHART_COLORS) + 1;
  return `var(--lw-console-chart-${n})`;
}

export interface ChartFrameProps {
  /** The name of the chart. Assistive technology reads it in place of the marks. */
  label: string;
  height?: number;
  /** The read has not answered: the frame draws the chart placeholder of `shape` and never shows "no data". */
  loading?: boolean;
  /** The placeholder of the loading state: `bars` (default), `line`, `funnel` or `spark`. */
  shape?: ChartSkeletonKind;
  /** The legend chips of the placeholder: the series count of the loaded chart. */
  legendCount?: number;
  empty?: boolean;
  /** The y axis text: the top and the bottom value. */
  axis?: { top: string; bottom: string; first: string; last: string };
  legend?: ReactNode;
  /** The chart kind as `data-kind` on the frame. The CSS of a chart without axes keys on it. */
  kind?: string;
  children?: ReactNode;
}

/**
 * The box of every chart: its height, its name (`role="img"`), its axis text, and the loading and
 * empty states. While loading it draws the kit chart placeholder at the chart height, with no text.
 */
export function ChartFrame({ label, height, loading, shape, legendCount, empty, axis, legend, kind, children }: ChartFrameProps): ReactNode {
  const t = useT();
  const state = loading ? 'loading' : empty ? 'empty' : 'ready';
  const name = state === 'loading' ? t('console.chart.loading', { label }) : state === 'empty' ? t('console.chart.empty', { label }) : label;
  if (state === 'loading') {
    return (
      <figure className="lw-console-chart" data-state={state} data-kind={kind} aria-busy="true">
        <div role="img" aria-label={name} className="lw-console-chart-placeholder">
          <ChartSkeleton kind={shape ?? 'bars'} height={height ?? 240} {...(legendCount === undefined ? {} : { legend: legendCount })} />
        </div>
      </figure>
    );
  }
  return (
    <figure className="lw-console-chart" data-state={state} data-kind={kind}>
      <div role="img" aria-label={name} className="lw-console-chart-plot" style={{ height: height ?? 240 }}>
        {state === 'ready' ? (
          <>
            {children}
            {axis ? (
              <>
                <span className="lw-console-chart-axis lw-console-chart-top">{axis.top}</span>
                <span className="lw-console-chart-axis lw-console-chart-bottom">{axis.bottom}</span>
                <span className="lw-console-chart-axis lw-console-chart-first">{axis.first}</span>
                <span className="lw-console-chart-axis lw-console-chart-last">{axis.last}</span>
              </>
            ) : null}
          </>
        ) : (
          <span className="lw-console-chart-note">{t('console.chart.emptyShort')}</span>
        )}
      </div>
      {legend ? <figcaption className="lw-console-chart-legend">{legend}</figcaption> : null}
    </figure>
  );
}

/** The shown series and a legend whose buttons hide and show them. The last shown series stays. */
function useLegend(series: readonly ChartSeries[], toggleable: boolean) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const shown = series.filter((s) => !hidden.has(s.key));
  const legend = (
    <ul className="lw-console-legend">
      {series.map((s, i) => {
        const on = !hidden.has(s.key);
        const swatch = <span className="lw-console-swatch" style={{ background: colorOf(s, i) }} aria-hidden="true" />;
        return (
          <li key={s.key}>
            {toggleable ? (
              <button
                type="button"
                aria-pressed={on ? 'true' : 'false'}
                disabled={on && shown.length === 1}
                onClick={() =>
                  setHidden((was) => {
                    const next = new Set(was);
                    if (on) next.add(s.key);
                    else next.delete(s.key);
                    return next;
                  })
                }
              >
                {swatch}
                {s.label}
              </button>
            ) : (
              <span>
                {swatch}
                {s.label}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
  return { shown, legend };
}

export interface TimeSeriesProps {
  rows: readonly ChartRow[];
  series: readonly ChartSeries[];
  label: string;
  formatValue?: ValueFormat;
  formatTime?: TimeFormat;
  height?: number;
  loading?: boolean;
  /** The rows of the prior period, drawn as dashed lines point by point. */
  prior?: readonly ChartRow[];
  /** The legend buttons hide and show a series. Default true. */
  toggleable?: boolean;
}

/** Several series over one time axis, one line each. A prior period draws dashed under them. */
export function TimeSeries({ rows, series, label, formatValue, formatTime, height, loading, prior, toggleable }: TimeSeriesProps): ReactNode {
  const fv = formatValue ?? defaultValue;
  const ft = formatTime ?? defaultTime;
  const h = height ?? 240;
  const { shown, legend } = useLegend(series, toggleable ?? true);
  const keys = shown.map((s) => s.key);
  const domain = domainOf([...rows, ...(prior ?? [])], keys);
  const empty = rows.length === 0 || rows.every((row) => keys.every((key) => valueOf(row, key) === null));
  return (
    <ChartFrame
      label={label}
      height={h}
      loading={loading ?? false}
      shape="line"
      {...(series.length === 0 ? {} : { legendCount: series.length })}
      empty={empty}
      legend={legend}
      axis={{ top: fv(domain.max), bottom: fv(domain.min), first: ft(rows[0]?.at ?? ''), last: ft(rows.at(-1)?.at ?? '') }}
    >
      <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        {shown.map((s) => {
          const color = colorOf(s, series.indexOf(s));
          return (
            <g key={s.key} data-series={s.key}>
              {prior ? <path d={linePath(prior, s.key, domain, W, h)} stroke={color} strokeDasharray="4 4" fill="none" opacity={0.6} data-prior="true" /> : null}
              <path d={linePath(rows, s.key, domain, W, h)} stroke={color} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke" />
              {rows.map((row, i) => {
                const v = valueOf(row, s.key);
                if (v === null) return null;
                return (
                  <circle key={i} cx={xOf(i, rows.length, W)} cy={yOf(v, domain, h)} r={3} fill={color} opacity={0}>
                    <title>{`${ft(row.at)}: ${s.label} ${fv(v)}`}</title>
                  </circle>
                );
              })}
            </g>
          );
        })}
      </svg>
    </ChartFrame>
  );
}

export interface StackedBarsProps {
  rows: readonly ChartRow[];
  series: readonly ChartSeries[];
  label: string;
  formatValue?: ValueFormat;
  formatTime?: TimeFormat;
  height?: number;
  loading?: boolean;
  toggleable?: boolean;
  /**
   * Axis values: grid lines on `y` round values from 0, and `x` time labels spread over the rows.
   * Absent: the top, bottom, first and last value only.
   */
  ticks?: { y: number; x: number };
}

/** Round grid values from 0 that reach `top` in about `steps` steps: 0, 200, 400, 600 for 510 and 4. */
export function axisTicks(top: number, steps: number): number[] {
  if (top <= 0 || steps < 1) return [0, 1];
  const raw = top / steps;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((m) => raw <= m * mag) ?? 10) * mag;
  const out = [0];
  while ((out.at(-1) as number) < top) out.push(Math.round(out.length * step * 1e6) / 1e6);
  return out;
}

/** The indexes of `count` rows spread evenly from the first row to the last. */
function spread(length: number, count: number): number[] {
  if (length === 0) return [];
  const n = Math.min(length, Math.max(1, count));
  if (n === 1) return [0];
  return [...new Set(Array.from({ length: n }, (_, i) => Math.round((i * (length - 1)) / (n - 1))))];
}

interface AxisValuesProps {
  grid: readonly number[];
  labels: readonly string[];
  /** Each time label and the middle of its column, 0 to 1 across the plot. */
  times: ReadonlyArray<{ text: string; at: number }>;
}

/** One label per grid value on the left of the plot, and the time labels under it. */
function AxisValues({ grid, labels, times }: AxisValuesProps): ReactNode {
  const max = grid.at(-1) ?? 1;
  return (
    <>
      {grid.map((v, i) => (
        <span key={`y${v}`} className="lw-console-chart-tick" data-axis="y" style={{ bottom: `calc(20px + (100% - 36px) * ${v / max})` }}>
          {labels[i]}
        </span>
      ))}
      {times.map((t) => (
        <span key={`x${t.at}`} className="lw-console-chart-tick" data-axis="x" style={{ left: `calc(48px + (100% - 48px) * ${t.at})` }}>
          {t.text}
        </span>
      ))}
    </>
  );
}

/** One column per row with the series stacked from the bottom, in the order of `series`. */
export function StackedBars({ rows, series, label, formatValue, formatTime, height, loading, toggleable, ticks }: StackedBarsProps): ReactNode {
  const fv = formatValue ?? defaultValue;
  const ft = formatTime ?? defaultTime;
  const h = height ?? 240;
  const { shown, legend } = useLegend(series, toggleable ?? true);
  const keys = shown.map((s) => s.key);
  const top = Math.max(0, ...rows.map((row) => keys.reduce((sum, key) => sum + Math.max(0, valueOf(row, key) ?? 0), 0)));
  const grid = ticks ? axisTicks(top, ticks.y) : null;
  // With grid values the columns scale to the top grid value, so a column meets its label.
  const drawn = grid ? (h * Math.max(1, top)) / (grid.at(-1) ?? 1) : h;
  const segments = stackedBars(rows, keys, W, drawn).map((seg) => ({ ...seg, y: seg.y + h - drawn }));
  const times = ticks ? spread(rows.length, ticks.x).map((i) => ({ text: ft(rows[i]?.at ?? ''), at: (i + 0.5) / rows.length })) : [];
  return (
    <ChartFrame
      label={label}
      height={h}
      loading={loading ?? false}
      {...(series.length === 0 ? {} : { legendCount: series.length })}
      empty={segments.length === 0}
      legend={legend}
      {...(grid ? { kind: 'ticks' } : { axis: { top: fv(top), bottom: fv(0), first: ft(rows[0]?.at ?? ''), last: ft(rows.at(-1)?.at ?? '') } })}
    >
      {grid ? <AxisValues grid={grid} labels={grid.map(fv)} times={times} /> : null}
      <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        {grid?.map((v) => {
          const y = h - (v / (grid.at(-1) ?? 1)) * h;
          return <line key={v} className="lw-console-chart-grid" x1={0} x2={W} y1={y} y2={y} vectorEffect="non-scaling-stroke" />;
        })}
        {segments.map((seg) => {
          const s = series.find((x) => x.key === seg.key) as ChartSeries;
          return (
            <rect key={`${seg.index}-${seg.key}`} x={seg.x} y={seg.y} width={seg.width} height={seg.height} fill={colorOf(s, series.indexOf(s))} data-series={seg.key}>
              <title>{`${ft(rows[seg.index]?.at ?? '')}: ${s.label} ${fv(seg.value)}`}</title>
            </rect>
          );
        })}
      </svg>
    </ChartFrame>
  );
}

export interface SparklineProps {
  rows: readonly ChartRow[];
  series: ChartSeries;
  label: string;
  height?: number;
  loading?: boolean;
}

/** One series as a bare line over the data's own range, for a stat card. */
export function Sparkline({ rows, series, label, height, loading }: SparklineProps): ReactNode {
  const h = height ?? 48;
  const domain = domainOf(rows, [series.key], false);
  return (
    <ChartFrame label={label} height={h} loading={loading ?? false} shape="spark" empty={rows.every((row) => valueOf(row, series.key) === null)}>
      <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={linePath(rows, series.key, domain, W, h)} stroke={colorOf(series, 0)} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke" />
      </svg>
    </ChartFrame>
  );
}

export interface CompareProps {
  current: number;
  prior: number;
  /** The whole comparison in words, given the signed change, for example "+12.5% against the prior 7 days". */
  sentence?: (change: string) => string;
  /** A rise is bad news, for example refunds: up shows as bad. */
  inverse?: boolean;
  /** Both figures are shares (0 to 1): the change is in percentage points. */
  points?: boolean;
}

/** The signed change against a prior figure, with an arrow. Nothing against a prior of 0 or for no change. */
export function Compare({ current, prior, sentence, inverse, points }: CompareProps): ReactNode {
  const t = useT();
  const change = changeOf(current, prior, { points: points ?? false });
  if (change === null) return null;
  const good = (change.trend === 'up') !== (inverse ?? false);
  const words = sentence ? sentence(change.text) : t('console.compare.sentence', { change: change.text });
  return (
    <span className="lw-console-compare" data-trend={change.trend} data-good={good ? 'true' : 'false'} aria-label={words} title={words}>
      <span aria-hidden="true">{change.trend === 'up' ? '↑' : '↓'}</span>
      <span aria-hidden="true">{change.text}</span>
    </span>
  );
}

export interface StatStripCell {
  key: string;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** Level with the label on the right, for example a `Compare`. */
  corner?: ReactNode;
  /** The change against the prior period, drawn as a `Compare` in the corner when there is no `corner`. */
  delta?: Omit<CompareProps, 'sentence'>;
  /** This cell alone is still out. */
  loading?: boolean;
}

export interface StatStripProps {
  cells: readonly StatStripCell[];
  /** Every cell is still out: the labels stay and each value is a skeleton. */
  loading?: boolean;
  /** The name of the strip for assistive technology. */
  label?: string;
}

/** A row of stat cards, one column per card up to 6, that wraps on a narrow screen. A page strip holds 3 to 6 cards. */
export function StatStrip({ cells, loading, label }: StatStripProps): ReactNode {
  return (
    <div className="lw-console-stat-strip" role="group" aria-label={label} data-cells={cells.length}>
      {cells.map((cell) => (
        <StatCard
          key={cell.key}
          label={cell.label}
          value={cell.value}
          hint={cell.hint}
          corner={cell.corner ?? (cell.delta === undefined ? undefined : <Compare {...cell.delta} />)}
          loading={(loading ?? false) || (cell.loading ?? false)}
        />
      ))}
    </div>
  );
}

export interface RangeSelectProps {
  value: ConsoleRange;
  onChange: (range: ConsoleRange) => void;
  /** The ranges to offer. Default `RANGES`. */
  ranges?: readonly ConsoleRange[];
  /** The accessible name, when a page has two. Default "Range". */
  label?: string;
  /** With `onCompareChange`, a check box asks for the prior period too. The range `all` has no prior period. */
  compare?: boolean;
  onCompareChange?: (compare: boolean) => void;
  /** `ghost`: a borderless select with a calendar icon and no visible label, for a card or widget head. Default `field`. */
  variant?: 'field' | 'ghost';
}

/** The span a chart or a table counts over, and the check box of the period compare. */
export function RangeSelect({ value, onChange, ranges, label, compare, onCompareChange, variant }: RangeSelectProps): ReactNode {
  const t = useT();
  const list = ranges ?? RANGES;
  const ghost = variant === 'ghost';
  const select = (
    <Select
      label={label ?? t('console.range.label')}
      options={list.map((r) => ({ value: r, label: t(`console.range.${r}`) }))}
      value={value}
      onChange={(event) => onChange(event.target.value as ConsoleRange)}
    />
  );
  return (
    <div className="lw-console-range" data-variant={ghost ? 'ghost' : undefined}>
      {ghost ? (
        <span className="lw-console-range-field">
          <Icon name="calendar" size={16} />
          {select}
        </span>
      ) : (
        select
      )}
      {onCompareChange ? (
        <Checkbox label={t('console.range.compare')} checked={compare ?? false} disabled={value === 'all'} onChange={(event) => onCompareChange(event.target.checked)} />
      ) : null}
    </div>
  );
}

export interface RangePollOptions {
  /** Asks for the prior period too: the read gets `span.prior`. */
  compare?: boolean;
  intervalMs?: number | null;
  /** The poll cache name. The range and the compare flag are added to it. */
  cacheKey?: string;
  skip?: boolean;
  /** The clock in milliseconds. Default `Date.now`. */
  now?: () => number;
  /**
   * While the read of a new range runs, `data` keeps the answer of the range before and `loading`
   * is true, so a card dims the old figures under its progress bar. Default false: `data` is
   * undefined until the answer belongs to the range shown.
   */
  keep?: boolean;
}

/**
 * One card's read over its range. It reads again when the range or the compare flag changes.
 * `data` is undefined until the answer belongs to the range shown, so a card never draws one
 * range's figures under the label of another.
 */
export function useRangePoll<T>(read: (span: RangeSpan, compare: boolean, signal: AbortSignal) => Promise<T>, range: ConsoleRange, opts: RangePollOptions = {}): Poll<T> {
  const compare = (opts.compare ?? false) && range !== 'all';
  const clock = opts.now ?? Date.now;
  const question = `${range}:${compare ? 'compare' : 'plain'}`;
  const load = useCallback(
    (signal: AbortSignal) => read(rangeSpan(range, clock()), compare, signal).then((value) => ({ question, value })),
    [read, range, compare, clock, question],
  );
  const poll = usePoll(load, opts.intervalMs ?? null, {
    key: question,
    ...(opts.skip ? { skip: true } : {}),
    ...(opts.cacheKey === undefined ? {} : { cacheKey: `${opts.cacheKey}:${question}` }),
  });
  const answered = poll.data?.question === question || (opts.keep === true && poll.data !== undefined);
  return useMemo(
    () => ({
      data: answered ? poll.data?.value : undefined,
      error: poll.error,
      loading: poll.loading || (poll.data?.question !== question && poll.error === null && !opts.skip),
      refresh: poll.refresh,
      amend: (update: (was: T | undefined) => T) => poll.amend((was) => ({ question, value: update(was?.question === question ? was.value : undefined) })),
    }),
    [answered, poll, question, opts.skip],
  );
}
