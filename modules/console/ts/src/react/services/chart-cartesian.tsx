// The frame that `TimeSeries` and `StackedBars` share: one time axis, one value axis, the dashed
// grid, the tooltip box with a crosshair or a hover band, and an optional reference rule. recharts
// reads its parts as direct children of the chart, so `rightAxis` is an element and never a wrapper.
import type { ChartSkeletonKind } from '@launchwrighthq/ui/react';
import type { ReactElement, ReactNode } from 'react';
import { BarChart, CartesianGrid, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from 'recharts';
import type { TimeFormat, ValueFormat } from './chart-format.mts';
import { ChartFrame, type ChartSeries } from './chart-frame.tsx';
import type { ChartRow } from './chart-geometry.mts';
import { ChartTooltipBox, type TooltipNote, type TooltipReading, tooltipReadings } from './chart-tooltip.tsx';
import './css/chart.css';

/** The width the value axis keeps for its labels, in pixels. A format may write "6,086 s" there. */
export const VALUE_AXIS_WIDTH = 56;

/** A dashed rule at one point of the time axis, with the words of what changes there. */
export interface ChartMark {
  at: string | number;
  label: string;
}

const MARGIN = { top: 8, right: 8, bottom: 0, left: 0 };
/** The top margin of a chart with a mark: the label of the mark sits over the plot, clear of the bars. */
const MARK_LABEL_HEIGHT = 20;
const GRID = 'var(--lw-console-line, var(--lw-color-outline-variant))';
const INK = 'var(--lw-color-on-surface-variant)';

interface TickProps {
  x?: number | string;
  y?: number | string;
  textAnchor?: 'start' | 'middle' | 'end' | 'inherit';
  payload?: { value?: unknown };
}

/** An axis label as SVG text with the kit class, so a test and a theme find it on every chart. */
export function axisTick(axis: 'x' | 'y' | 'right', format: (value: never) => string) {
  return function AxisTick(props: unknown): ReactElement {
    const p = props as TickProps;
    const value = p.payload?.value;
    return (
      <text x={p.x} y={p.y} dy={axis === 'x' ? 12 : 4} textAnchor={p.textAnchor} className="lw-console-chart-tick" data-axis={axis} fill={INK}>
        {format(value as never)}
      </text>
    );
  };
}

export interface CartesianChartProps {
  rows: readonly ChartRow[];
  /** Every series of the chart, for the colour of each. */
  series: readonly ChartSeries[];
  /** The series on screen: the tooltip reads them. */
  drawn: readonly ChartSeries[];
  formatValue: ValueFormat;
  formatTime: TimeFormat;
  /** The words of a point on the axis, where they differ from the tooltip head. */
  formatTick?: TimeFormat | undefined;
  label: string;
  height: number;
  loading: boolean;
  empty: boolean;
  emptyText?: string | undefined;
  shape: ChartSkeletonKind;
  legend?: ReactNode;
  /** `line`: a vertical crosshair. `band`: a shaded column under the pointer. */
  cursor: 'line' | 'band';
  /** The value axis takes no half steps. */
  whole: boolean;
  /** Fixed grid values of the value axis, from 0. */
  yTicks?: readonly number[] | undefined;
  /** Fixed points of the time axis. */
  xTicks?: ReadonlyArray<string | number> | undefined;
  mark?: ChartMark | undefined;
  /** The rule sits at the end of the band of its point: a boundary after that point. */
  markAtEnd?: boolean | undefined;
  tooltipNotes?: ((at: string | number) => readonly TooltipNote[]) | undefined;
  /** The sum row of the tooltip: its label and the series it adds up. Absent: no sum row. */
  total?: { label: string; keys: readonly string[] } | undefined;
  rightAxis?: ReactElement | null;
  children: ReactNode;
}

function cursorOf(kind: CartesianChartProps['cursor']) {
  return kind === 'line' ? { stroke: 'var(--lw-color-outline)', strokeWidth: 1 } : { fill: 'var(--lw-color-on-surface)', fillOpacity: 0.06, stroke: 'none' };
}

/** The sum row over the readings of `total.keys`, when two or more of them have a value. */
function totalOf(readings: readonly TooltipReading[], total: CartesianChartProps['total'], format: ValueFormat): TooltipNote | undefined {
  if (total === undefined) return undefined;
  const parts = readings.filter((reading) => total.keys.includes(reading.key));
  return parts.length < 2 ? undefined : { label: total.label, value: format(parts.reduce((sum, reading) => sum + reading.value, 0)) };
}

/** The tooltip of the chart: the time head, the shown series, the sum and the notes. */
function tooltipOf(p: CartesianChartProps): ReactElement {
  return (
    <Tooltip
      cursor={cursorOf(p.cursor)}
      isAnimationActive={false}
      content={(props) => {
        const readings = tooltipReadings(props.payload, p.drawn, p.series, p.formatValue);
        const total = totalOf(readings, p.total, p.formatValue);
        return (
          <ChartTooltipBox
            head={props.label === undefined ? '' : p.formatTime(props.label)}
            readings={readings}
            {...(total === undefined ? {} : { total })}
            notes={props.label === undefined || p.tooltipNotes === undefined ? [] : p.tooltipNotes(props.label)}
          />
        );
      }}
    />
  );
}

/** One time axis, one value axis, the grid, the tooltip and the rule, around the marks of `children`. */
export function CartesianChart(p: CartesianChartProps): ReactNode {
  const tick = p.formatTick ?? p.formatTime;
  const top = p.yTicks?.at(-1);
  // recharts draws the band cursor in a BarChart only. A Line still draws inside one.
  const Chart = p.cursor === 'band' ? BarChart : LineChart;
  return (
    <ChartFrame label={p.label} height={p.height} loading={p.loading} shape={p.shape} legendCount={p.series.length} empty={p.empty} {...(p.emptyText === undefined ? {} : { emptyText: p.emptyText })} legend={p.legend} kind="cartesian">
      {(width) => (
        <Chart width={width} height={p.height} data={p.rows as ChartRow[]} margin={p.mark === undefined ? MARGIN : { ...MARGIN, top: MARK_LABEL_HEIGHT }} accessibilityLayer aria-label={p.label}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={GRID} />
          <XAxis dataKey="at" tickLine={false} axisLine={false} tick={axisTick('x', tick)} {...(p.xTicks ? { ticks: [...p.xTicks], interval: 0 } : { minTickGap: 16 })} />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={VALUE_AXIS_WIDTH}
            tick={axisTick('y', p.formatValue)}
            allowDecimals={!p.whole}
            {...(p.yTicks && top !== undefined ? { ticks: [...p.yTicks], domain: [0, top], interval: 0 } : {})}
          />
          {p.rightAxis ?? null}
          {tooltipOf(p)}
          {p.mark === undefined ? null : (
            <ReferenceLine
              x={p.mark.at}
              {...(p.markAtEnd ? { position: 'end' as const } : {})}
              stroke={INK}
              strokeDasharray="4 4"
              label={{ value: p.mark.label, position: 'top', fill: INK, fontSize: 11 }}
            />
          )}
          {p.children}
        </Chart>
      )}
    </ChartFrame>
  );
}
