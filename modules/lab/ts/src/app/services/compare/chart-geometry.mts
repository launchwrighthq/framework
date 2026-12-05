export interface ChartPoint {
  x: string | number;
  y: number;
}

export interface ChartSeries {
  name: string;
  points: ChartPoint[];
}

export const CHART = { width: 480, height: 220, left: 44, right: 8, top: 16, bottom: 28 } as const;

/** The x values in order: numbers ascending when every x is a number, else the order they first appear. */
export function chartCategories(series: readonly ChartSeries[]): Array<string | number> {
  const all = series.flatMap((s) => s.points.map((p) => p.x));
  const unique = [...new Set(all)];
  return unique.every((x) => typeof x === 'number') ? (unique as number[]).sort((a, b) => a - b) : unique;
}

/** The y range of the plot. It always holds 0, so a bar starts at the axis. */
export function chartRange(series: readonly ChartSeries[]): { min: number; max: number } {
  const ys = series.flatMap((s) => s.points.map((p) => p.y));
  const min = Math.min(0, ...ys);
  const max = Math.max(0, ...ys);
  return { min, max: max === min ? min + 1 : max };
}

export function scaleY(y: number, range: { min: number; max: number }): number {
  const plot = CHART.height - CHART.top - CHART.bottom;
  return CHART.top + plot - ((y - range.min) / (range.max - range.min)) * plot;
}

/** The middle of the slot of category `index` of `count`. */
export function slotX(index: number, count: number): number {
  const plot = CHART.width - CHART.left - CHART.right;
  return CHART.left + (plot / count) * (index + 0.5);
}

export function slotWidth(count: number): number {
  return (CHART.width - CHART.left - CHART.right) / count;
}
