// The series colours of the console charts. Each one names a `--lw-data-N` variable of the theme,
// never a colour, so a theme sets the palette for light and dark.

/** The eight series colours, in the order a chart gives them out. A ninth series takes the first again. */
export const CHART_COLORS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `var(--lw-data-${n})`) as readonly string[];

/** The colour of a series: its own `color` (1 to 8), else its position in the chart. */
export function seriesColor(color: number | undefined, index: number): string {
  const n = Math.max(1, Math.trunc(color ?? index + 1));
  return CHART_COLORS[(n - 1) % CHART_COLORS.length] as string;
}
