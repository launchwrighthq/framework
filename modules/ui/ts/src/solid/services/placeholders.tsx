/** @jsxImportSource solid-js */
// The loading placeholders of the Solid kit, one per content shape: a list, a chart, a map, a
// table body and a plain block. Each one is the size of the content it stands for. The root is
// `aria-busy`, and the grey marks are hidden from assistive technology.
import { For, type JSX, Show } from 'solid-js';
import type { PartOf } from '../../services/classes.mts';
import {
  CHART_SKELETON_HEIGHT,
  type ChartSkeletonKind,
  GHOST_BOX,
  ghostBars,
  ghostFunnel,
  ghostLine,
  LEGEND_CHIPS,
  LIST_SKELETON_ROWS,
  listLabelWidth,
  TABLE_SKELETON_ROWS,
  X_TICKS,
  Y_TICKS,
} from '../../services/placeholders.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/skeleton.css';
import '../../services/kit-css/placeholders.css';

type ChartClass = (part: PartOf<'chart-skeleton'>) => string;

const count = (n: number): number[] => Array.from({ length: Math.max(0, Math.floor(n)) }, (_, i) => i);

export interface ListSkeletonProps {
  /** The rows the loaded list shows. Default 6. */
  rows?: number;
  class?: string;
}

/** Ranked list rows at the pitch of a bar list: a label bar, a value bar and the 6 px track. */
export function ListSkeleton(props: ListSkeletonProps): JSX.Element {
  const k = useKitClass('list-skeleton');
  const bar = useKitClass('skeleton');
  return (
    <div class={cx(k('root'), props.class)} aria-busy="true">
      <For each={count(props.rows ?? LIST_SKELETON_ROWS)}>
        {(i) => (
          <div class={k('row')} aria-hidden="true">
            <span class={cx(bar('root'), k('label'))} style={{ width: `${listLabelWidth(i)}%` }} />
            <span class={cx(bar('root'), k('value'))} />
            <span class={k('track')} />
          </div>
        )}
      </For>
    </div>
  );
}

export interface ChartSkeletonProps {
  /** `bars` (default), `line`, `funnel` or `spark`. */
  kind?: ChartSkeletonKind;
  /** The plot height in pixels, as the loaded chart. Default 240. */
  height?: number;
  /** The legend chips under the plot. Default 3; 0 for a chart with no legend, and for a spark. */
  legend?: number;
  class?: string;
}

function GhostMarks(props: { kind: ChartSkeletonKind; k: ChartClass }): JSX.Element {
  return (
    <Show
      when={props.kind !== 'bars'}
      fallback={
        <span class={props.k('marks')}>
          <For each={ghostBars()}>{(h) => <span class={props.k('ghost')} style={{ height: `${(h * 100).toFixed(1)}%` }} />}</For>
        </span>
      }
    >
      <svg class={props.k('marks')} viewBox={`0 0 ${GHOST_BOX.width} ${GHOST_BOX.height}`} preserveAspectRatio="none">
        <Show when={props.kind === 'funnel'} fallback={<path class={props.k('ghost')} d={ghostLine()} fill="none" vector-effect="non-scaling-stroke" />}>
          <For each={ghostFunnel()}>{(points) => <polygon class={props.k('ghost')} points={points} />}</For>
        </Show>
      </svg>
    </Show>
  );
}

/** A chart before its data: the axis, ghost bars or a ghost line, the tick labels and the legend chips. No text. */
export function ChartSkeleton(props: ChartSkeletonProps): JSX.Element {
  const k = useKitClass('chart-skeleton');
  const bar = useKitClass('skeleton');
  const shape = (): ChartSkeletonKind => props.kind ?? 'bars';
  const axes = (): boolean => shape() === 'bars' || shape() === 'line';
  const chips = (): number => (shape() === 'spark' ? 0 : (props.legend ?? LEGEND_CHIPS));
  return (
    <div class={cx(k('root', shape()), props.class)} aria-busy="true">
      <div class={k('plot')} style={{ height: `${props.height ?? CHART_SKELETON_HEIGHT}px` }} aria-hidden="true">
        <Show when={axes()}>
          <span class={k('grid')}>
            <For each={count(Y_TICKS)}>
              {() => (
                <span class={k('line')}>
                  <span class={cx(bar('root'), k('tick'))} />
                </span>
              )}
            </For>
          </span>
        </Show>
        <GhostMarks kind={shape()} k={k} />
        <Show when={axes()}>
          <span class={k('ticks')}>
            <For each={count(X_TICKS)}>{() => <span class={cx(bar('root'), k('tick'))} />}</For>
          </span>
        </Show>
      </div>
      <Show when={chips() > 0}>
        <div class={k('legend')} aria-hidden="true">
          <For each={count(chips())}>
            {() => (
              <span class={k('chip')}>
                <span class={k('swatch')} />
                <span class={bar('root')} />
              </span>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

export interface MapSkeletonProps {
  /** The width of the map's view box. */
  width: number;
  /** The height of the map's view box. */
  height: number;
  /** The land shapes as SVG paths in the view box. Without them, and without `children`, the map is one block. */
  paths?: readonly string[];
  /** More SVG content in the view box, for example the land of an atlas that the caller draws. */
  children?: JSX.Element;
  class?: string;
}

/** A map before its data: the land in the track colour, at the size of the map. */
export function MapSkeleton(props: MapSkeletonProps): JSX.Element {
  const k = useKitClass('map-skeleton');
  const land = (): readonly string[] => props.paths ?? [];
  return (
    <div class={cx(k('root'), props.class)} aria-busy="true">
      <svg class={k('svg')} viewBox={`0 0 ${props.width} ${props.height}`} aria-hidden="true">
        <For each={land()}>{(d) => <path class={k('land')} d={d} />}</For>
        {props.children}
        <Show when={land().length === 0 && props.children === undefined}>
          <rect class={k('land')} width={props.width} height={props.height} rx={12} />
        </Show>
      </svg>
    </div>
  );
}

export interface BlockSkeletonProps {
  /** The height of the loaded content: pixels, or a CSS length. */
  height: number | string;
  class?: string;
}

/** One block at the height of the loaded content, for a shape that no other placeholder draws. */
export function BlockSkeleton(props: BlockSkeletonProps): JSX.Element {
  const k = useKitClass('block-skeleton');
  const bar = useKitClass('skeleton');
  return (
    <div class={cx(k('root'), props.class)} aria-busy="true">
      <span class={cx(bar('root', 'rect'), k('block'))} style={{ height: typeof props.height === 'number' ? `${props.height}px` : props.height }} aria-hidden="true" />
    </div>
  );
}

/** One column of a table placeholder. */
export interface TableSkeletonColumn {
  /** The cell width, for a table with no `colgroup`: pixels, or a CSS length. */
  width?: number | string;
  /** `end` puts the bar at the right, as a number column. */
  align?: 'start' | 'end';
  /** An empty cell, for example a check box or a row menu column. */
  blank?: boolean;
}

export interface TableSkeletonProps {
  /** The rows the loaded page shows: the page size. Default 8. */
  rows?: number;
  /** The column count, or one entry per column. Default 4. */
  columns?: number | readonly TableSkeletonColumn[];
  class?: string;
}

/** The body of a table before its rows: `rows` rows inside `<tbody>`, one bar per column at 60 % of the cell. */
export function TableSkeleton(props: TableSkeletonProps): JSX.Element {
  const k = useKitClass('table-skeleton');
  const bar = useKitClass('skeleton');
  const cols = (): readonly TableSkeletonColumn[] => (typeof props.columns === 'object' ? props.columns : count(props.columns ?? 4).map(() => ({})));
  const width = (c: TableSkeletonColumn): string | undefined => (c.width === undefined ? undefined : typeof c.width === 'number' ? `${c.width}px` : c.width);
  return (
    <tbody class={cx(k('root'), props.class)} aria-hidden="true">
      <For each={count(props.rows ?? TABLE_SKELETON_ROWS)}>
        {() => (
          <tr class={k('row')}>
            <For each={cols()}>
              {(c) => (
                <td class={k('cell', c.align === 'end' && 'end')} style={{ width: width(c) }}>
                  <Show when={!c.blank}>
                    <span class={cx(bar('root'), k('bar'))} />
                  </Show>
                </td>
              )}
            </For>
          </tr>
        )}
      </For>
    </tbody>
  );
}
