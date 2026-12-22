// The chart kit of the console in one import: the frame, time series, stacked bars, a sparkline, a
// change badge, a stat strip, a range select with a period compare, and a range poll. The charts
// draw with recharts on the `--lw-data-*` series colours of the theme.
export { CartesianChart, type CartesianChartProps, type ChartMark, VALUE_AXIS_WIDTH } from './chart-cartesian.tsx';
export { CHART_COLORS, seriesColor } from './chart-colors.mts';
export { Compare, type CompareProps, compareSentence } from './chart-compare.tsx';
export { axisTicks, defaultValue, type TimeFormat, tickText, timeText, useTimeFormat, type ValueFormat, wholeValued } from './chart-format.mts';
export { ChartFrame, type ChartFrameProps, ChartLegend, type ChartLegendProps, type ChartSeries, useSeriesToggle, useT } from './chart-frame.tsx';
export { type RangePollOptions, RangeSelect, type RangeSelectProps, useRangePoll } from './chart-range.tsx';
export { type ChartSpan, fillSpan } from './chart-span.mts';
export { Sparkline, type SparklineProps } from './chart-sparkline.tsx';
export { type ChartLine, MAX_BAR_PX, StackedBars, type StackedBarsProps } from './chart-stacked-bars.tsx';
export { ShareFigure, type ShareFigureProps } from './chart-share-figure.tsx';
export { StatStrip, type StatStripCell, type StatStripProps } from './chart-stat-strip.tsx';
export { TimeSeries, type TimeSeriesProps } from './chart-time-series.tsx';
export { ChartTooltipBox, type ChartTooltipBoxProps, type TooltipNote, type TooltipReading, tooltipReadings } from './chart-tooltip.tsx';
