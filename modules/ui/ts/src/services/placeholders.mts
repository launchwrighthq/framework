// The shapes of the loading placeholders of both kits. A placeholder takes the size of the content
// it stands for, so a card keeps its height when the data arrives.

/** The chart shape that a chart placeholder draws. */
export type ChartSkeletonKind = 'bars' | 'line' | 'funnel' | 'spark';

/** The rows of a list placeholder with no row count: the row limit of a bar list. */
export const LIST_SKELETON_ROWS = 6;
/** The rows of a table placeholder with no row count. */
export const TABLE_SKELETON_ROWS = 8;
/** The plot height of a chart placeholder with no height, in pixels: the chart default. */
export const CHART_SKELETON_HEIGHT = 240;
/** The legend chips of a chart placeholder with no count. */
export const LEGEND_CHIPS = 3;
/** The grid lines of the y axis and the tick labels of the x axis. */
export const Y_TICKS = 5;
export const X_TICKS = 6;
/** The box of the ghost line, the spark and the funnel: the placeholder stretches it to the plot. */
export const GHOST_BOX = { width: 600, height: 100 } as const;
const GHOST_BARS = 30;
const LINE_POINTS = 24;
const FUNNEL_STEPS = 4;

/** The label bar of list row `i`, in percent of the row: 34, 30, 26, then again. */
export function listLabelWidth(i: number): number {
  return 34 - 4 * (i % 3);
}

/** The ghost bars of a bar chart, each a share of the plot height from 0.25 to 0.75, in an uneven fixed order. */
export function ghostBars(count: number = GHOST_BARS): number[] {
  return Array.from({ length: count }, (_, i) => 0.25 + 0.5 * (((i * 7) % 11) / 11));
}

/** The ghost line: a slow wave through the middle of the ghost box, as an SVG path. */
export function ghostLine(): string {
  const { width, height } = GHOST_BOX;
  const points = Array.from({ length: LINE_POINTS + 1 }, (_, i) => {
    const x = (i / LINE_POINTS) * width;
    const y = height * (0.55 - 0.2 * Math.sin(i / 3) - 0.1 * Math.sin(i / 1.7));
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return `M${points.join('L')}`;
}

/** The ghost funnel: `steps` blocks side by side, each lower than the one before, as SVG polygon points. */
export function ghostFunnel(steps: number = FUNNEL_STEPS): string[] {
  const { width, height } = GHOST_BOX;
  const n = Math.max(1, steps);
  const step = width / n;
  const half = (i: number): number => (height / 2) * (1 - (0.7 * i) / n);
  return Array.from({ length: n }, (_, i) => {
    const x0 = i * step;
    const x1 = x0 + step - 2;
    const a = half(i);
    const b = half(i + 1);
    const mid = height / 2;
    return `${x0},${mid - a} ${x1},${mid - b} ${x1},${mid + b} ${x0},${mid + a}`;
  });
}
