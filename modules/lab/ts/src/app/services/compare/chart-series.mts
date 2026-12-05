import type { RunDetail } from '../types.mts';
import type { ChartSeries } from './chart-geometry.mts';
import { asRow } from './row-record.mts';

export interface ChartSpec {
  kind: 'bar' | 'line';
  x: string;
  y: string;
}

/**
 * The series of one chart of `meta.json`. With `x` set to `variant`, one series holds metric `y`
 * of each variant. Otherwise each variant is a series of its rows, `x` against `y`.
 */
export function chartSeries(chart: ChartSpec, detail: RunDetail): ChartSeries[] {
  const variants = detail.run.variants;
  if (chart.x === 'variant') {
    const points = variants.flatMap((v) => {
      const y = detail.run.result.variants[v]?.[chart.y];
      return typeof y === 'number' ? [{ x: v, y }] : [];
    });
    return [{ name: chart.y, points }];
  }
  return variants.map((v) => ({
    name: v,
    points: (detail.rows?.[v] ?? []).map(asRow).flatMap((row) => {
      const x = row[chart.x];
      const y = row[chart.y];
      return (typeof x === 'number' || typeof x === 'string') && typeof y === 'number' ? [{ x, y }] : [];
    }),
  }));
}
