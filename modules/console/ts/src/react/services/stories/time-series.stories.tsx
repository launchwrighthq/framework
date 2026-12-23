import { boolean, defineStory, json, number, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { Sparkline, type SparklineProps } from '../chart-sparkline.tsx';
import { TimeSeries, type TimeSeriesProps } from '../chart-time-series.tsx';
import { FORMAT_CONTROL, type FormatName, formatOf, GAP_ROWS, LONG_SERIES, MANY_ROWS, MANY_SERIES, ORDER_ROWS, ORDER_SERIES, PRIOR_ROWS, SPARSE_ROWS, TWO_WEEKS, withoutEmpty } from './chart-samples.mts';

const ONE_SERIES = ORDER_SERIES.slice(0, 1);
const NOTES = [{ label: 'Open carts', value: '86' }];

type TimeSeriesStoryProps = Omit<TimeSeriesProps, 'formatValue' | 'tooltipNotes'> & { formatValue: FormatName; tooltipNotes: boolean };

function TimeSeriesStory({ formatValue, tooltipNotes, ...props }: TimeSeriesStoryProps): ReactNode {
  return <TimeSeries {...withoutEmpty(props)} formatValue={formatOf(formatValue)} {...(tooltipNotes ? { tooltipNotes: () => NOTES } : {})} />;
}

function SparklineStory({ formatValue, ...props }: Omit<SparklineProps, 'formatValue'> & { formatValue: FormatName }): ReactNode {
  return <Sparkline {...withoutEmpty(props)} formatValue={formatOf(formatValue)} />;
}

export const timeSeriesStories: Story[] = [
  defineStory<unknown>({
    id: 'time-series',
    group: 'Charts',
    component: TimeSeries,
    render: TimeSeriesStory,
    from: '@launchwrighthq/console/react/charts',
    layout: 'fill',
    about: 'One line per series over one time axis. The prior period draws as dashed lines. With two or more series, a click on a legend item hides or shows its series, and the last shown series stays.',
    controls: {
      rows: json(ORDER_ROWS, { type: 'ChartRow[]', about: 'The points: the time in at, and a number per series key. A null draws a gap.' }),
      series: json(ORDER_SERIES, { type: 'ChartSeries[]', about: 'The lines: key, label, color from 1 to 8 and formatValue.' }),
      label: text('Orders per day', { about: 'The name of the chart for assistive technology.' }),
      formatValue: FORMAT_CONTROL,
      height: number(240, { min: 120, max: 480, about: 'The height of the plot in pixels.' }),
      prior: json(null, { type: 'ChartRow[]', about: 'The rows of the prior period, matched to the rows by position.' }),
      priorLabel: text('Prior period', { about: 'The name of the prior period in the legend and the tooltip.' }),
      toggleable: boolean(true, { about: 'The legend items hide and show a series when there are two or more.' }),
      mark: json(null, { type: 'ChartMark', about: 'A dashed rule at one point: the time in at, and a label.' }),
      markAtEnd: boolean(false, { about: 'The rule sits after its point.' }),
      dots: boolean(false, { about: 'A dot on every point, for a few points read one by one.' }),
      tooltipNotes: boolean(false, { type: '(at: string | number) => TooltipNote[]', about: 'Figures in the tooltip that are no drawn series. This story adds one note to every point.' }),
      wholeValued: json(null, { type: 'boolean', about: 'The value axis takes whole steps only. Null leaves the default: true when every value is whole.' }),
      span: json(null, { type: 'ChartSpan', about: 'Puts every hour or day from from to to on the axis. A slot with no row draws as 0.' }),
      loading: boolean(false, { about: 'The read has not answered: a line placeholder takes the place of the chart.' }),
      emptyText: text('No data in this range.', { about: 'The text of the empty state.' }),
    },
    presets: {
      'one series': { series: ONE_SERIES },
      'eight series': { rows: MANY_ROWS, series: MANY_SERIES },
      'prior period': { series: ONE_SERIES, prior: PRIOR_ROWS, priorLabel: 'Prior 7 days' },
      'legend with no toggle': { toggleable: false },
      'dots and a gap': { rows: GAP_ROWS, series: ONE_SERIES, dots: true },
      'marked point': { mark: { at: '2026-12-04', label: 'New price' } },
      'every day of the span': { rows: SPARSE_ROWS, span: TWO_WEEKS },
      'tooltip note': { tooltipNotes: true },
      'long labels': { series: LONG_SERIES },
      loading: { loading: true },
      empty: { rows: [] },
    },
  }),
  defineStory<unknown>({
    id: 'sparkline',
    group: 'Charts',
    component: Sparkline,
    render: SparklineStory,
    from: '@launchwrighthq/console/react/charts',
    layout: 'fill',
    about: 'One series as a bare line, for a stat card. It has no axis, and its height covers the lowest to the highest value of the data. The tooltip gives each point.',
    controls: {
      rows: json(ORDER_ROWS, { type: 'ChartRow[]', about: 'The points: the time in at, and the number of the series. A null draws a gap.' }),
      series: json(ONE_SERIES[0], { type: 'ChartSeries', about: 'The line: key, label and color from 1 to 8.' }),
      label: text('Orders per day', { about: 'The name of the chart for assistive technology.' }),
      formatValue: FORMAT_CONTROL,
      height: number(48, { min: 24, max: 200, about: 'The height in pixels.' }),
      loading: boolean(false, { about: 'The read has not answered: a placeholder takes the place of the line.' }),
      emptyText: text('No data in this range.', { about: 'The text of the empty state.' }),
    },
    presets: {
      'other color': { series: { key: 'store', label: 'Store', color: 3 } },
      'with a gap': { rows: GAP_ROWS },
      tall: { height: 120 },
      loading: { loading: true },
      empty: { rows: [] },
    },
  }),
];
