import { boolean, defineStory, json, number, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { CHART_COLORS } from '../chart-colors.mts';
import { ChartFrame, type ChartFrameProps } from '../chart-frame.tsx';
import { withoutEmpty } from './chart-samples.mts';

const BARS = [0.42, 0.5, 0.46, 0.61, 0.78, 0.9, 0.7];
const AXIS = { top: '1,200', bottom: '0', first: 'Dec 1', last: 'Dec 7' };
/** The rows over and under the plot that the axis text takes, in pixels. */
const AXIS_ROWS = 36;
/** The share of its slot that a bar fills. */
const BAR_SHARE = 0.6;

function sampleBars(width: number, height: number): ReactNode {
  const slot = width / BARS.length;
  return (
    <svg width={width} height={height} aria-hidden="true">
      {BARS.map((share, i) => (
        <rect key={i} x={i * slot + (slot * (1 - BAR_SHARE)) / 2} y={height * (1 - share)} width={slot * BAR_SHARE} height={height * share} fill={CHART_COLORS[0]} />
      ))}
    </svg>
  );
}

function ChartFrameStory({ height, ...props }: Omit<ChartFrameProps, 'children' | 'height'> & { height: number }): ReactNode {
  return (
    <ChartFrame {...withoutEmpty(props)} height={height}>
      {(width) => sampleBars(width, props.axis ? height - AXIS_ROWS : height)}
    </ChartFrame>
  );
}

export const chartFrameStories: Story[] = [
  defineStory<unknown>({
    id: 'chart-frame',
    group: 'Charts',
    component: ChartFrame,
    render: ChartFrameStory,
    from: '@launchwrighthq/console/react/charts',
    layout: 'fill',
    about: 'The box of every console chart: its name, its height, the loading and empty states and the legend. Use it for a chart that you draw by hand. The children are the marks, or a function of the plot width in pixels. This story draws seven bars.',
    controls: {
      label: text('Orders per day', { about: 'The name of the chart. Assistive technology reads it in place of the marks.' }),
      height: number(240, { min: 40, max: 480, about: 'The height of the plot in pixels.' }),
      axis: json(null, { type: '{ top, bottom, first, last }', about: 'The y axis text of a hand-drawn chart: the top and the bottom value, the first and the last time.' }),
      legend: text('Orders', { type: 'ReactNode', about: 'The legend under the plot, outside the image.' }),
      loading: boolean(false, { about: 'The read has not answered: the frame draws a placeholder.' }),
      shape: select(['bars', 'line', 'funnel', 'spark'], 'bars', { type: 'ChartSkeletonKind', about: 'The placeholder of the loading state.' }),
      legendCount: number(3, { min: 0, max: 8, about: 'The legend chips of the placeholder.' }),
      empty: boolean(false, { about: 'The read has no data: the frame shows a text in place of the marks.' }),
      emptyText: text('No data in this range.', { about: 'The text of the empty state.' }),
      kind: text('', { about: 'The chart kind as data-kind on the frame.' }),
    },
    presets: {
      'axis text': { axis: AXIS },
      'no legend': { legend: '' },
      loading: { loading: true, legendCount: 1 },
      'loading line': { loading: true, shape: 'line' },
      'loading funnel': { loading: true, shape: 'funnel' },
      'loading spark': { loading: true, shape: 'spark', height: 48 },
      empty: { empty: true },
      'empty with its own text': { empty: true, emptyText: 'No order in the first week of December.' },
    },
  }),
];
