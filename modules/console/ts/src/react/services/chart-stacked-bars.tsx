// StackedBars: one column per row with the series stacked from the bottom, or side by side with
// `grouped`, and an optional line series on the value axis of the bars or on a right axis.
import type { ReactElement, ReactNode } from 'react';
import { Bar, Line, YAxis } from 'recharts';
import { axisTick, CartesianChart, type ChartMark, VALUE_AXIS_WIDTH } from './chart-cartesian.tsx';
import { seriesColor } from './chart-colors.mts';
import { axisTicks, defaultValue, spread, type TimeFormat, useTickFormat, useTimeFormat, type ValueFormat, wholeValued } from './chart-format.mts';
import { ChartLegend, type ChartSeries, useSeriesToggle } from './chart-frame.tsx';
import { type ChartRow, valueOf } from './chart-geometry.mts';
import { type ChartSpan, fillSpan } from './chart-span.mts';
import type { TooltipNote } from './chart-tooltip.tsx';

/** The widest a bar grows, in pixels, so one day of a sparse range reads as a day. */
export const MAX_BAR_PX = 48;

const STACK = 'stack';
const RIGHT_AXIS = 'right';

/** A line over the bars in its own unit: on a right axis, or with `sharedAxis` on the axis of the bars. */
export interface ChartLine {
  series: ChartSeries;
  formatValue: ValueFormat;
  /** On the value axis of the bars, for a count beside counts. */
  sharedAxis?: boolean;
}

export interface StackedBarsProps {
  rows: readonly ChartRow[];
  series: readonly ChartSeries[];
  label: string;
  formatValue?: ValueFormat;
  /** The tooltip head of a column. Default: the time in the console time zone. */
  formatTime?: TimeFormat;
  /** The axis words of a column, where they differ from the tooltip head. */
  formatTick?: TimeFormat;
  height?: number;
  loading?: boolean;
  emptyText?: string;
  /** With two or more series, the legend items hide and show a series. Default true. */
  toggleable?: boolean;
  /** Fixed axis values: `y` round grid values from 0 in about that many steps, `x` that many time labels spread over the rows. */
  ticks?: { y: number; x: number };
  /** One bar per series side by side, for counts that nest and do not add up. */
  grouped?: boolean;
  /** A dashed rule at one column. */
  mark?: ChartMark;
  /** The rule sits after its column. Default true. */
  markAtEnd?: boolean;
  line?: ChartLine;
  tooltipNotes?: (at: string | number) => readonly TooltipNote[];
  /** The label of the sum row of the tooltip of stacked bars. Default "Total". */
  totalLabel?: string;
  /** The value axis takes whole steps only. Default: true when every value is whole. */
  wholeValued?: boolean;
  /** Every slot of the span is on the axis, and a slot with no row draws as 0. */
  span?: ChartSpan;
}

/** The top of the value axis: the largest column total, or with `grouped` the largest bar. */
function topOf(rows: readonly ChartRow[], keys: readonly string[], grouped: boolean): number {
  const columns = rows.map((row) => keys.map((key) => Math.max(0, valueOf(row, key) ?? 0)));
  return Math.max(0, ...columns.map((values) => (grouped ? Math.max(0, ...values) : values.reduce((a, b) => a + b, 0))));
}

function rightAxisOf(line: ChartLine | undefined, shown: boolean): ReactElement | null {
  if (line === undefined || !shown || line.sharedAxis === true) return null;
  return <YAxis yAxisId={RIGHT_AXIS} orientation="right" tickLine={false} axisLine={false} width={VALUE_AXIS_WIDTH} tick={axisTick('right', line.formatValue)} />;
}

function lineOf(line: ChartLine, color: string): ReactElement {
  return (
    <Line
      key={line.series.key}
      {...(line.sharedAxis === true ? {} : { yAxisId: RIGHT_AXIS })}
      type="monotone"
      dataKey={line.series.key}
      name={line.series.label}
      stroke={color}
      strokeWidth={2}
      dot={false}
      isAnimationActive={false}
      className="lw-console-chart-line"
    />
  );
}

/** One column per row with the series stacked from the bottom, in the order of `series`. */
export function StackedBars(props: StackedBarsProps): ReactNode {
  const { series, line, ticks } = props;
  const grouped = props.grouped ?? false;
  const fv = props.formatValue ?? defaultValue;
  const ft = useTimeFormat(props.formatTime);
  const tick = useTickFormat(props.formatTick, props.formatTime);
  const all = line === undefined ? series : [...series, { ...line.series, formatValue: line.series.formatValue ?? line.formatValue }];
  const { drawn: shown, hidden, toggle } = useSeriesToggle(all);
  const drawn = shown.filter((s) => s.key !== line?.series.key);
  const lineShown = line !== undefined && shown.some((s) => s.key === line.series.key);
  const rows = props.span === undefined ? props.rows : fillSpan(props.rows, (line?.sharedAxis === true ? all : series).map((s) => s.key), props.span);
  const keys = drawn.map((s) => s.key);
  const top = topOf(rows, keys, grouped);
  const empty = rows.length === 0 || (top === 0 && rows.every((row) => all.every((s) => valueOf(row, s.key) === null)));
  const legend = <ChartLegend series={all} hidden={hidden} onToggle={toggle} mark={(s) => (s.key === line?.series.key ? 'line' : 'square')} toggleable={props.toggleable ?? true} />;
  return (
    <CartesianChart
      rows={rows}
      series={all}
      drawn={shown}
      formatValue={fv}
      formatTime={ft}
      formatTick={tick}
      label={props.label}
      height={props.height ?? 240}
      loading={props.loading ?? false}
      empty={empty}
      emptyText={props.emptyText}
      shape="bars"
      legend={all.length === 0 ? undefined : legend}
      cursor="band"
      whole={props.wholeValued ?? wholeValued(rows, keys)}
      yTicks={ticks ? axisTicks(top, ticks.y) : undefined}
      xTicks={ticks ? spread(rows.length, ticks.x).map((i) => rows[i]?.at ?? '') : undefined}
      mark={props.mark}
      markAtEnd={props.markAtEnd ?? true}
      tooltipNotes={props.tooltipNotes}
      total={grouped ? undefined : { label: props.totalLabel ?? 'Total', keys }}
      rightAxis={rightAxisOf(line, lineShown)}
    >
      {drawn.map((s) => (
        <Bar key={s.key} dataKey={s.key} name={s.label} {...(grouped ? {} : { stackId: STACK })} fill={seriesColor(s.color, all.indexOf(s))} maxBarSize={MAX_BAR_PX} isAnimationActive={false} className="lw-console-chart-bar" />
      ))}
      {line !== undefined && lineShown ? lineOf(line, seriesColor(line.series.color, series.length)) : null}
    </CartesianChart>
  );
}
