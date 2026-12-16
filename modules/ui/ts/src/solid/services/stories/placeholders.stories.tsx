/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { defineStory, json, number, select, type Story } from '../../../stories/index.mts';
import { BlockSkeleton, ChartSkeleton, ListSkeleton, MapSkeleton, TableSkeleton, type TableSkeletonProps } from '../placeholders.tsx';

/** Two land shapes in an 800 x 400 view box. */
const LAND = ['M80 120 L260 80 L340 180 L280 300 L120 280 Z', 'M440 100 L680 90 L720 220 L600 330 L460 260 Z'];

const COLUMNS = [{ width: 40, blank: true }, {}, {}, { width: 120, align: 'end' }];

/** A table body is valid only inside a table. */
function TableSkeletonStory(props: TableSkeletonProps): JSX.Element {
  return (
    <table style={{ width: '100%' }}>
      <TableSkeleton {...props} />
    </table>
  );
}

export const placeholderStories: Story[] = [
  defineStory({
    id: 'block-skeleton',
    layout: 'fill',
    group: 'Feedback',
    component: BlockSkeleton,
    about: 'One placeholder block at the height of the loaded content, for a shape that no other placeholder draws.',
    controls: { height: number(160, { min: 16, max: 800, type: 'number | string', about: 'The height of the loaded content in pixels.' }) },
    presets: { short: { height: 48 }, tall: { height: 400 } },
  }),
  defineStory({
    id: 'chart-skeleton',
    layout: 'fill',
    group: 'Feedback',
    component: ChartSkeleton,
    about: 'A chart before its data: the axis, ghost marks, the tick labels and the legend chips, at the size of the loaded chart.',
    controls: {
      kind: select(['bars', 'line', 'funnel', 'spark'], 'bars', { type: 'ChartSkeletonKind', about: 'The chart shape.' }),
      height: number(240, { min: 32, max: 600, about: 'The plot height in pixels.' }),
      legend: number(3, { min: 0, max: 8, about: 'The legend chips under the plot. A spark has none.' }),
    },
    presets: { line: { kind: 'line' }, funnel: { kind: 'funnel', legend: 0 }, spark: { kind: 'spark', height: 48 } },
  }),
  defineStory({
    id: 'list-skeleton',
    layout: 'fill',
    group: 'Feedback',
    component: ListSkeleton,
    about: 'Ranked list rows before their data, at the pitch of a bar list.',
    controls: { rows: number(6, { min: 1, max: 20, about: 'The rows that the loaded list shows.' }) },
    presets: { 'three rows': { rows: 3 } },
  }),
  defineStory({
    id: 'map-skeleton',
    layout: 'fill',
    group: 'Feedback',
    component: MapSkeleton,
    about: 'A map before its data: the land in the track colour, at the size of the map. Without land shapes it is one block.',
    controls: {
      width: number(800, { min: 100, max: 2000, about: 'The width of the view box of the map.' }),
      height: number(400, { min: 100, max: 2000, about: 'The height of the view box of the map.' }),
      paths: json(LAND, { type: 'string[]', about: 'The land shapes as SVG paths in the view box.' }),
    },
    presets: { block: { paths: [] } },
  }),
  defineStory<unknown>({
    id: 'table-skeleton',
    layout: 'fill',
    group: 'Feedback',
    component: TableSkeleton,
    render: TableSkeletonStory,
    about: 'The body of a table before its rows: one bar per column in each row. The story puts it in a table.',
    controls: {
      rows: number(8, { min: 1, max: 30, about: 'The rows of the loaded page: the page size.' }),
      columns: json(COLUMNS, { type: 'number | TableSkeletonColumn[]', about: 'The column count, or one entry per column: width, align and blank.' }),
    },
    presets: { 'plain columns': { columns: 3 }, 'one row': { rows: 1 } },
  }),
];
