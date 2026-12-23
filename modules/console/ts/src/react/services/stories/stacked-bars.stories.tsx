import { boolean, defineStory, json, number, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { type ChartLine, StackedBars, type StackedBarsProps } from '../chart-stacked-bars.tsx';
import { FORMAT_CONTROL, type FormatName, formatOf, LONG_SERIES, MANY_ROWS, MANY_SERIES, ORDER_ROWS, ORDER_SERIES, SPARSE_ROWS, TWO_WEEKS, withoutEmpty } from './chart-samples.mts';

const NOTES = [{ label: 'Open carts', value: '86' }];

type StackedBarsStoryProps = Omit<StackedBarsProps, 'formatValue' | 'tooltipNotes' | 'line'> & {
  formatValue: FormatName;
  tooltipNotes: boolean;
  line: Omit<ChartLine, 'formatValue'> | null;
};

function StackedBarsStory({ formatValue, tooltipNotes, line, ...props }: StackedBarsStoryProps): ReactNode {
  return (
    <StackedBars
      {...withoutEmpty(props)}
      formatValue={formatOf(formatValue)}
      {...(line === null ? {} : { line: { ...line, formatValue: formatOf(line.sharedAxis ? formatValue : 'percent') } })}
      {...(tooltipNotes ? { tooltipNotes: () => NOTES } : {})}
    />
  );
}

export const stackedBarsStories: Story[] = [
  defineStory<unknown>({
    id: 'stacked-bars',
    group: 'Charts',
    component: StackedBars,
    render: StackedBarsStory,
    from: '@launchwrighthq/console/react/charts',
    layout: 'fill',
    about: 'One column per row with the series stacked from the bottom, or side by side. A line can show one more figure over the bars. With two or more series, a click on a legend item hides or shows its series, and the last shown series stays.',
    controls: {
      rows: json(ORDER_ROWS, { type: 'ChartRow[]', about: 'The columns: the time in at, and a number per series key.' }),
      series: json(ORDER_SERIES, { type: 'ChartSeries[]', about: 'The bars from the bottom up: key, label, color from 1 to 8 and formatValue.' }),
      label: text('Orders per day', { about: 'The name of the chart for assistive technology.' }),
      formatValue: FORMAT_CONTROL,
      height: number(240, { min: 120, max: 480, about: 'The height of the plot in pixels.' }),
      grouped: boolean(false, { about: 'One bar per series side by side, for counts that nest and do not add up.' }),
      line: json(null, {
        type: 'ChartLine',
        about: 'A line over the bars: series, formatValue and sharedAxis. It has a right axis of its own without sharedAxis. This story formats a line on the right axis as a percentage.',
      }),
      toggleable: boolean(true, { about: 'The legend items hide and show a series when there are two or more.' }),
      totalLabel: text('Total', { about: 'The label of the sum row in the tooltip of stacked bars.' }),
      mark: json(null, { type: 'ChartMark', about: 'A dashed rule at one column: the time in at, and a label.' }),
      markAtEnd: boolean(true, { about: 'The rule sits after its column.' }),
      ticks: json(null, { type: '{ y: number; x: number }', about: 'Fixed axis values: about y round steps from 0, and x time labels spread over the columns.' }),
      tooltipNotes: boolean(false, { type: '(at: string | number) => TooltipNote[]', about: 'Figures in the tooltip that are no drawn series. This story adds one note to every column.' }),
      wholeValued: json(null, { type: 'boolean', about: 'The value axis takes whole steps only. Null leaves the default: true when every value is whole.' }),
      span: json(null, { type: 'ChartSpan', about: 'Puts every hour or day from from to to on the axis. A slot with no row draws as 0.' }),
      loading: boolean(false, { about: 'The read has not answered: a bar placeholder takes the place of the chart.' }),
      emptyText: text('No data in this range.', { about: 'The text of the empty state.' }),
    },
    presets: {
      'one series': { series: ORDER_SERIES.slice(0, 1) },
      'eight series': { rows: MANY_ROWS, series: MANY_SERIES },
      grouped: { grouped: true },
      'line on a right axis': { line: { series: { key: 'rate', label: 'Conversion', color: 5 } } },
      'line on the same axis': { line: { series: { key: 'visits', label: 'Visits', color: 5 }, sharedAxis: true } },
      'legend with no toggle': { toggleable: false },
      'marked column': { mark: { at: '2026-12-04', label: 'New price' } },
      'fixed ticks': { ticks: { y: 4, x: 3 } },
      'every day of the span': { rows: SPARSE_ROWS, span: TWO_WEEKS },
      'tooltip note': { tooltipNotes: true },
      'long labels': { series: LONG_SERIES },
      loading: { loading: true },
      empty: { rows: [] },
    },
  }),
];
