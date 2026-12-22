// The box of every console chart: its name, its height, the loading and empty states, the plot
// width that recharts draws at, and the legend centred under the plot.
import { ChartSkeleton, type ChartSkeletonKind } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { seriesColor } from './chart-colors.mts';
import type { ValueFormat } from './chart-format.mts';
import { ConsoleContext } from './context.tsx';
import { english, type Translate } from './i18n.mts';
import './css/chart.css';

/** One drawn series: the row key it reads, its legend label, its colour (1 to 8) and its own value format. */
export interface ChartSeries {
  key: string;
  label: string;
  /** 1 to 8. Default: the position of the series. */
  color?: number;
  /** The value format of this series in the tooltip, over the chart's. */
  formatValue?: ValueFormat;
}

/** The words of the console, or English outside a `ConsoleApp`. */
export function useT(): Translate {
  return useContext(ConsoleContext)?.t ?? english;
}

/** The plot width before the first measure, and where nothing measures (a server render, jsdom). */
export const FALLBACK_WIDTH = 600;

/** The content width of the element of `ref`, kept current by a ResizeObserver. */
export function useWidth(): [(node: HTMLElement | null) => void, number] {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => setNode(el), []);
  useLayoutEffect(() => {
    if (node === null) return undefined;
    setWidth(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [ref, width];
}

/** The hidden element that recharts adds to the page body to measure its labels, and never removes. */
const MEASURE_SPAN = 'recharts_measurement_span';

/** Takes the measuring element away with the chart. recharts makes a new one when a chart still needs it. */
function useMeasureSpanRemoval(): void {
  useEffect(() => () => document.getElementById(MEASURE_SPAN)?.remove(), []);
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
  /** The text of the empty state. Default "No data in this range." */
  emptyText?: string;
  /** The y axis text of a hand-drawn chart: the top and the bottom value, the first and the last time. */
  axis?: { top: string; bottom: string; first: string; last: string };
  legend?: ReactNode;
  /** The chart kind as `data-kind` on the frame. */
  kind?: string;
  /** The marks, or a function of the plot width in pixels for a chart that draws at a set size. */
  children?: ReactNode | ((width: number) => ReactNode);
}

function AxisText({ axis }: { axis: NonNullable<ChartFrameProps['axis']> }): ReactNode {
  return (
    <>
      <span className="lw-console-chart-axis lw-console-chart-top">{axis.top}</span>
      <span className="lw-console-chart-axis lw-console-chart-bottom">{axis.bottom}</span>
      <span className="lw-console-chart-axis lw-console-chart-first">{axis.first}</span>
      <span className="lw-console-chart-axis lw-console-chart-last">{axis.last}</span>
    </>
  );
}

/**
 * The box of every chart: its height, its name (`role="img"`), and the loading and empty states.
 * The legend sits under the plot, outside the image, so its buttons stay reachable.
 */
export function ChartFrame({ label, height, loading, shape, legendCount, empty, emptyText, axis, legend, kind, children }: ChartFrameProps): ReactNode {
  const t = useT();
  const [ref, measured] = useWidth();
  useMeasureSpanRemoval();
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
  const marks = typeof children === 'function' ? children(measured > 0 ? measured : FALLBACK_WIDTH) : children;
  return (
    <figure className="lw-console-chart" data-state={state} data-kind={kind}>
      <div ref={ref} role="img" aria-label={name} className="lw-console-chart-plot" data-axis={axis ? 'text' : undefined} style={{ height: height ?? 240 }}>
        {state === 'ready' ? (
          <>
            {marks}
            {axis ? <AxisText axis={axis} /> : null}
          </>
        ) : (
          <span className="lw-console-chart-note">{emptyText ?? t('console.chart.emptyShort')}</span>
        )}
      </div>
      {legend && state === 'ready' ? <figcaption className="lw-console-chart-legend">{legend}</figcaption> : null}
    </figure>
  );
}

/** The series a legend leaves drawn, and its toggle. The last shown series does not hide. */
export function useSeriesToggle(series: readonly ChartSeries[]): { drawn: readonly ChartSeries[]; hidden: ReadonlySet<string>; toggle: (key: string) => void } {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const shown = series.filter((s) => !hidden.has(s.key));
  const drawn = shown.length === 0 ? series : shown;
  const toggle = (key: string): void => {
    if (hidden.has(key)) setHidden(new Set([...hidden].filter((k) => k !== key)));
    else if (drawn.length > 1) setHidden(new Set([...hidden, key]));
  };
  return { drawn, hidden, toggle };
}

export interface ChartLegendProps {
  series: readonly ChartSeries[];
  hidden: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** The swatch: a short line for a line series, a square for a bar, or a choice per series. */
  mark: 'line' | 'square' | ((series: ChartSeries) => 'line' | 'square');
  /** Off: the legend only names the series. Default true. */
  toggleable?: boolean;
  /** The name of the dashed lines, such as the prior period: a plain last item. */
  dashed?: string;
}

/**
 * One item per series. With two or more series and `toggleable`, each item is a button that hides
 * and shows its series; the last shown one is `aria-disabled`. One series is a plain label.
 */
export function ChartLegend({ series, hidden, onToggle, mark, toggleable, dashed }: ChartLegendProps): ReactNode {
  const buttons = (toggleable ?? true) && series.length > 1;
  const shownCount = series.filter((s) => !hidden.has(s.key)).length;
  return (
    <ul className="lw-console-legend">
      {series.map((s, i) => {
        const on = !hidden.has(s.key);
        const swatch = <span className="lw-console-swatch" data-mark={typeof mark === 'function' ? mark(s) : mark} style={{ background: seriesColor(s.color, i) }} aria-hidden="true" />;
        return (
          <li key={s.key}>
            {buttons ? (
              <button type="button" aria-pressed={on ? 'true' : 'false'} aria-disabled={on && shownCount === 1 ? 'true' : undefined} onClick={() => onToggle(s.key)}>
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
      {dashed === undefined ? null : (
        <li>
          <span>
            <span className="lw-console-swatch" data-mark="dashed" aria-hidden="true" />
            {dashed}
          </span>
        </li>
      )}
    </ul>
  );
}
