// Sparkline: one series as a bare line over the range of its own data, for a stat card, with a
// tooltip and a cursor so a point still reads one by one.
import type { ReactNode } from 'react';
import { ComposedChart, Line, Tooltip, XAxis, YAxis } from 'recharts';
import { seriesColor } from './chart-colors.mts';
import { defaultValue, type TimeFormat, useTimeFormat, type ValueFormat } from './chart-format.mts';
import { ChartFrame, type ChartSeries } from './chart-frame.tsx';
import { type ChartRow, valueOf } from './chart-geometry.mts';
import { ChartTooltipBox, tooltipReadings } from './chart-tooltip.tsx';

export interface SparklineProps {
  rows: readonly ChartRow[];
  series: ChartSeries;
  label: string;
  formatValue?: ValueFormat;
  /** The tooltip head of a point. Default: the time in the console time zone. */
  formatTime?: TimeFormat;
  height?: number;
  loading?: boolean;
  emptyText?: string;
}

const MARGIN = { top: 4, right: 4, bottom: 4, left: 4 };

/** One series as a bare line. The axes are hidden, and the y domain is the data's own. */
export function Sparkline({ rows, series, label, formatValue, formatTime, height, loading, emptyText }: SparklineProps): ReactNode {
  const fv = formatValue ?? defaultValue;
  const ft = useTimeFormat(formatTime);
  const h = height ?? 48;
  const color = seriesColor(series.color, 0);
  const empty = rows.every((row) => valueOf(row, series.key) === null);
  return (
    <ChartFrame label={label} height={h} loading={loading ?? false} shape="spark" empty={empty} {...(emptyText === undefined ? {} : { emptyText })} kind="spark">
      {(width) => (
        <ComposedChart width={width} height={h} data={rows as ChartRow[]} margin={MARGIN} accessibilityLayer aria-label={label}>
          <XAxis dataKey="at" hide />
          <YAxis hide domain={['dataMin', 'dataMax']} />
          <Tooltip
            cursor={{ stroke: 'var(--lw-color-outline)', strokeWidth: 1 }}
            isAnimationActive={false}
            content={(props) => <ChartTooltipBox head={props.label === undefined ? '' : ft(props.label)} readings={tooltipReadings(props.payload, [series], [series], fv)} />}
          />
          <Line type="monotone" dataKey={series.key} name={series.label} stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 3 }} isAnimationActive={false} className="lw-console-chart-line" />
        </ComposedChart>
      )}
    </ChartFrame>
  );
}
