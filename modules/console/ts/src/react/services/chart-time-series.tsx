// TimeSeries: several series over one time axis, one monotone line each, with the prior period as
// dashed lines under them.
import type { ReactNode } from 'react';
import { Line } from 'recharts';
import { CartesianChart, type ChartMark } from './chart-cartesian.tsx';
import { seriesColor } from './chart-colors.mts';
import { defaultValue, type TimeFormat, useTickFormat, useTimeFormat, type ValueFormat, wholeValued } from './chart-format.mts';
import { ChartLegend, type ChartSeries, useSeriesToggle } from './chart-frame.tsx';
import { type ChartRow, valueOf } from './chart-geometry.mts';
import { type ChartSpan, fillSpan } from './chart-span.mts';
import type { TooltipNote } from './chart-tooltip.tsx';

export interface TimeSeriesProps {
  rows: readonly ChartRow[];
  series: readonly ChartSeries[];
  label: string;
  formatValue?: ValueFormat;
  /** The tooltip head of a point. Default: the time in the console time zone. */
  formatTime?: TimeFormat;
  /** The axis words of a point, where they differ from the tooltip head. */
  formatTick?: TimeFormat;
  height?: number;
  loading?: boolean;
  /** The text of the empty state. */
  emptyText?: string;
  /** The rows of the prior period, drawn as dashed lines point by point. */
  prior?: readonly ChartRow[];
  /** The name of the prior period in the legend and the tooltip. Default "Prior period". */
  priorLabel?: string;
  /** With two or more series, the legend items hide and show a series. Default true. */
  toggleable?: boolean;
  /** A dashed rule at one point, such as where backfilled points end. */
  mark?: ChartMark;
  /** The rule sits after its point, not on it. */
  markAtEnd?: boolean;
  /** A dot on every point, for a few points read one by one. */
  dots?: boolean;
  /** Figures of a point that are no drawn series, such as a count under money lines. */
  tooltipNotes?: (at: string | number) => readonly TooltipNote[];
  /** The value axis takes whole steps only. Default: true when every value is whole. */
  wholeValued?: boolean;
  /** Every slot of the span is on the axis, and a slot with no row draws as 0. */
  span?: ChartSpan;
}

/** The prior value of a series sits under this key of the row of the same index. */
const priorKey = (key: string): string => `prior:${key}`;

function withPrior(rows: readonly ChartRow[], prior: readonly ChartRow[] | undefined, keys: readonly string[]): ChartRow[] {
  if (prior === undefined) return [...rows];
  return rows.map((row, i) => {
    const before = prior[i];
    return before === undefined ? row : { ...row, ...Object.fromEntries(keys.map((key) => [priorKey(key), valueOf(before, key)])) };
  });
}

/** The prior value of each drawn series at `at`, as tooltip rows. One series needs no name of its own. */
function priorNotes(data: readonly ChartRow[], drawn: readonly ChartSeries[], at: string | number, name: string, format: ValueFormat): TooltipNote[] {
  const row = data.find((r) => r.at === at);
  return drawn.flatMap((s) => {
    const value = row === undefined ? null : valueOf(row, priorKey(s.key));
    return value === null ? [] : [{ label: drawn.length === 1 ? name : `${s.label} (${name})`, value: (s.formatValue ?? format)(value) }];
  });
}

/** Several series over one time axis, one line each. A prior period draws dashed under them. */
export function TimeSeries(props: TimeSeriesProps): ReactNode {
  const { rows, series, label, prior } = props;
  const fv = props.formatValue ?? defaultValue;
  const ft = useTimeFormat(props.formatTime);
  const tick = useTickFormat(props.formatTick, props.formatTime);
  const { drawn, hidden, toggle } = useSeriesToggle(series);
  const keys = series.map((s) => s.key);
  const data = withPrior(props.span === undefined ? rows : fillSpan(rows, keys, props.span), prior, keys);
  const drawnKeys = drawn.map((s) => s.key);
  const empty = data.length === 0 || data.every((row) => drawnKeys.every((key) => valueOf(row, key) === null));
  const priorName = props.priorLabel ?? 'Prior period';
  const legend = <ChartLegend series={series} hidden={hidden} onToggle={toggle} mark="line" {...(prior === undefined ? {} : { dashed: priorName })} toggleable={props.toggleable ?? true} />;
  return (
    <CartesianChart
      rows={data}
      series={series}
      drawn={drawn}
      formatValue={fv}
      formatTime={ft}
      formatTick={tick}
      label={label}
      height={props.height ?? 240}
      loading={props.loading ?? false}
      empty={empty}
      emptyText={props.emptyText}
      shape="line"
      legend={series.length === 0 ? undefined : legend}
      cursor="line"
      whole={props.wholeValued ?? wholeValued(data, drawnKeys)}
      mark={props.mark}
      markAtEnd={props.markAtEnd}
      tooltipNotes={(at) => [...priorNotes(data, drawn, at, priorName, fv), ...(props.tooltipNotes?.(at) ?? [])]}
    >
      {drawn.flatMap((s) => {
        const color = seriesColor(s.color, series.indexOf(s));
        const lines = [
          <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={color} strokeWidth={2} dot={props.dots ? { r: 3, fill: color } : false} activeDot={{ r: 4 }} isAnimationActive={false} className="lw-console-chart-line" />,
        ];
        if (prior === undefined) return lines;
        const dashed = <Line key={priorKey(s.key)} type="monotone" dataKey={priorKey(s.key)} name={s.label} stroke={color} strokeWidth={2} strokeDasharray="4 4" strokeOpacity={0.6} dot={false} activeDot={false} isAnimationActive={false} className="lw-console-chart-prior" />;
        return [dashed, ...lines];
      })}
    </CartesianChart>
  );
}
