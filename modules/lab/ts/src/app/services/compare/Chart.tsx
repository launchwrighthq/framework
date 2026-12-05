import type { ReactNode } from 'react';
import { formatNumber } from '../format.mts';
import { CHART, chartCategories, chartRange, type ChartSeries, scaleY, slotWidth, slotX } from './chart-geometry.mts';

export interface ChartProps {
  kind: 'bar' | 'line';
  title: string;
  series: readonly ChartSeries[];
}

/** A bar or line chart of one or more series, drawn as SVG with the theme colours. */
export function Chart({ kind, title, series }: ChartProps): ReactNode {
  const categories = chartCategories(series);
  const range = chartRange(series);
  const zero = scaleY(0, range);
  const slot = slotWidth(Math.max(categories.length, 1));
  const bar = (slot * 0.7) / Math.max(series.length, 1);
  return (
    <figure className="lab-chart">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${CHART.width} ${CHART.height}`} role="img" aria-label={title}>
        <line x1={CHART.left} x2={CHART.width - CHART.right} y1={zero} y2={zero} className="lab-chart-axis" />
        <text x={CHART.left - 6} y={scaleY(range.max, range) + 4} textAnchor="end" className="lab-chart-tick">
          {formatNumber(range.max)}
        </text>
        {series.map((s, si) => {
          const at = (x: string | number): number => slotX(categories.indexOf(x), categories.length);
          if (kind === 'line') {
            const points = [...s.points].sort((a, b) => categories.indexOf(a.x) - categories.indexOf(b.x));
            return <polyline key={s.name} className={`lab-chart-line lab-series-${si % 6}`} points={points.map((p) => `${at(p.x)},${scaleY(p.y, range)}`).join(' ')} />;
          }
          return s.points.map((p) => {
            const x = at(p.x) - (slot * 0.35) + bar * si;
            const y = scaleY(p.y, range);
            return (
              <g key={`${s.name}:${p.x}`}>
                <rect x={x} y={Math.min(y, zero)} width={bar - 2} height={Math.abs(zero - y)} className={`lab-chart-bar lab-series-${si % 6}`} />
                <text x={x + bar / 2} y={Math.min(y, zero) - 4} textAnchor="middle" className="lab-chart-value">
                  {formatNumber(p.y)}
                </text>
              </g>
            );
          });
        })}
        {categories.map((c, i) => (
          <text key={String(c)} x={slotX(i, categories.length)} y={CHART.height - 8} textAnchor="middle" className="lab-chart-tick">
            {String(c)}
          </text>
        ))}
      </svg>
      {series.length > 1 ? (
        <ul className="lab-legend">
          {series.map((s, si) => (
            <li key={s.name}>
              <span className={`lab-swatch lab-series-${si % 6}`} aria-hidden="true" />
              {s.name}
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
