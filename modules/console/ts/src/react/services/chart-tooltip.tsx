// The tooltip box of the console charts: the time of the point, one row per shown series with its
// swatch and its value through the series format, a total for stacked bars, and the notes.
import type { ReactNode } from 'react';
import { seriesColor } from './chart-colors.mts';
import type { ValueFormat } from './chart-format.mts';
import type { ChartSeries } from './chart-frame.tsx';
import './css/chart.css';

/** A figure of the point that is no drawn series, already formatted: it shows with no swatch. */
export interface TooltipNote {
  label: string;
  value: string;
}

/** One row of the tooltip: a series and its value at the point. */
export interface TooltipReading {
  key: string;
  label: string;
  color: string;
  value: number;
  format: ValueFormat;
}

/**
 * The readings that recharts gives a tooltip, narrowed to the drawn series in their order. A value
 * that is no number, such as the null of a missing point, gives no row.
 */
export function tooltipReadings(
  payload: ReadonlyArray<{ dataKey?: unknown; value?: unknown }> | undefined,
  drawn: readonly ChartSeries[],
  all: readonly ChartSeries[],
  formatValue: ValueFormat,
): TooltipReading[] {
  const values = new Map((payload ?? []).map((entry) => [entry.dataKey, entry.value]));
  return drawn.flatMap((s) => {
    const value = values.get(s.key);
    if (typeof value !== 'number' || !Number.isFinite(value)) return [];
    return [{ key: s.key, label: s.label, color: seriesColor(s.color, all.indexOf(s)), value, format: s.formatValue ?? formatValue }];
  });
}

export interface ChartTooltipBoxProps {
  head: string;
  readings: readonly TooltipReading[];
  /** The sum row, already formatted. Absent: no sum row. */
  total?: TooltipNote;
  notes?: readonly TooltipNote[];
}

/** The box. Nothing when the point has no reading and no note. */
export function ChartTooltipBox({ head, readings, total, notes }: ChartTooltipBoxProps): ReactNode {
  if (readings.length === 0 && (notes ?? []).length === 0) return null;
  return (
    <div className="lw-console-chart-tooltip">
      <p className="lw-console-chart-tooltip-head">{head}</p>
      {readings.map((r) => (
        <p key={r.key} className="lw-console-chart-tooltip-row" data-series={r.key}>
          <span className="lw-console-swatch" data-mark="dot" style={{ background: r.color }} aria-hidden="true" />
          <span>{r.label}</span>
          <span className="lw-console-chart-tooltip-value">{r.format(r.value)}</span>
        </p>
      ))}
      {total ? (
        <p className="lw-console-chart-tooltip-row" data-total="true">
          <span>{total.label}</span>
          <span className="lw-console-chart-tooltip-value">{total.value}</span>
        </p>
      ) : null}
      {(notes ?? []).map((note) => (
        <p key={note.label} className="lw-console-chart-tooltip-row" data-note="true">
          <span>{note.label}</span>
          <span className="lw-console-chart-tooltip-value">{note.value}</span>
        </p>
      ))}
    </div>
  );
}
