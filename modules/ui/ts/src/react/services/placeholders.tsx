/** @jsxImportSource react */
// The loading placeholders of the React kit, one per content shape: a list, a chart, a map, a
// table body and a plain block. Each one is the size of the content it stands for. The root is
// `aria-busy`, and the grey marks are hidden from assistive technology.
import type { ReactNode } from 'react';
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
import type { PartOf } from '../../services/classes.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/skeleton.css';
import '../../services/kit-css/placeholders.css';

type ChartClass = (part: PartOf<'chart-skeleton'>) => string;

const count = (n: number): number[] => Array.from({ length: Math.max(0, Math.floor(n)) }, (_, i) => i);

export interface ListSkeletonProps {
  /** The rows the loaded list shows. Default 6. */
  rows?: number;
  className?: string;
}

/** Ranked list rows at the pitch of a bar list: a label bar, a value bar and the 6 px track. */
export function ListSkeleton({ rows, className }: ListSkeletonProps): ReactNode {
  const k = useKitClass('list-skeleton');
  const bar = useKitClass('skeleton');
  return (
    <div className={cx(k('root'), className)} aria-busy="true">
      {count(rows ?? LIST_SKELETON_ROWS).map((i) => (
        <div key={i} className={k('row')} aria-hidden="true">
          <span className={cx(bar('root'), k('label'))} style={{ width: `${listLabelWidth(i)}%` }} />
          <span className={cx(bar('root'), k('value'))} />
          <span className={k('track')} />
        </div>
      ))}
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
  className?: string;
}

function GhostMarks({ kind, k }: { kind: ChartSkeletonKind; k: ChartClass }): ReactNode {
  const box = `0 0 ${GHOST_BOX.width} ${GHOST_BOX.height}`;
  if (kind === 'bars') {
    return (
      <span className={k('marks')}>
        {ghostBars().map((h, i) => (
          <span key={i} className={k('ghost')} style={{ height: `${(h * 100).toFixed(1)}%` }} />
        ))}
      </span>
    );
  }
  return (
    <svg className={k('marks')} viewBox={box} preserveAspectRatio="none" focusable="false">
      {kind === 'funnel' ? (
        ghostFunnel().map((points, i) => <polygon key={i} className={k('ghost')} points={points} />)
      ) : (
        <path className={k('ghost')} d={ghostLine()} fill="none" vectorEffect="non-scaling-stroke" />
      )}
    </svg>
  );
}

/** A chart before its data: the axis, ghost bars or a ghost line, the tick labels and the legend chips. No text. */
export function ChartSkeleton({ kind, height, legend, className }: ChartSkeletonProps): ReactNode {
  const k = useKitClass('chart-skeleton');
  const bar = useKitClass('skeleton');
  const shape = kind ?? 'bars';
  const axes = shape === 'bars' || shape === 'line';
  const chips = shape === 'spark' ? 0 : (legend ?? LEGEND_CHIPS);
  return (
    <div className={cx(k('root', shape), className)} aria-busy="true">
      <div className={k('plot')} style={{ height: `${height ?? CHART_SKELETON_HEIGHT}px` }} aria-hidden="true">
        {axes ? (
          <span className={k('grid')}>
            {count(Y_TICKS).map((i) => (
              <span key={i} className={k('line')}>
                <span className={cx(bar('root'), k('tick'))} />
              </span>
            ))}
          </span>
        ) : null}
        <GhostMarks kind={shape} k={k} />
        {axes ? (
          <span className={k('ticks')}>
            {count(X_TICKS).map((i) => (
              <span key={i} className={cx(bar('root'), k('tick'))} />
            ))}
          </span>
        ) : null}
      </div>
      {chips > 0 ? (
        <div className={k('legend')} aria-hidden="true">
          {count(chips).map((i) => (
            <span key={i} className={k('chip')}>
              <span className={k('swatch')} />
              <span className={bar('root')} />
            </span>
          ))}
        </div>
      ) : null}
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
  children?: ReactNode;
  className?: string;
}

/** A map before its data: the land in the track colour, at the size of the map. */
export function MapSkeleton({ width, height, paths, children, className }: MapSkeletonProps): ReactNode {
  const k = useKitClass('map-skeleton');
  const land = paths !== undefined && paths.length > 0;
  return (
    <div className={cx(k('root'), className)} aria-busy="true">
      <svg className={k('svg')} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
        {land ? paths?.map((d, i) => <path key={i} className={k('land')} d={d} />) : null}
        {children}
        {!land && children === undefined ? <rect className={k('land')} width={width} height={height} rx={12} /> : null}
      </svg>
    </div>
  );
}

export interface BlockSkeletonProps {
  /** The height of the loaded content: pixels, or a CSS length. */
  height: number | string;
  className?: string;
}

/** One block at the height of the loaded content, for a shape that no other placeholder draws. */
export function BlockSkeleton({ height, className }: BlockSkeletonProps): ReactNode {
  const k = useKitClass('block-skeleton');
  const bar = useKitClass('skeleton');
  return (
    <div className={cx(k('root'), className)} aria-busy="true">
      <span className={cx(bar('root', 'rect'), k('block'))} style={{ height: typeof height === 'number' ? `${height}px` : height }} aria-hidden="true" />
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
  className?: string;
}

/** The body of a table before its rows: `rows` rows inside `<tbody>`, one bar per column at 60 % of the cell. */
export function TableSkeleton({ rows, columns, className }: TableSkeletonProps): ReactNode {
  const k = useKitClass('table-skeleton');
  const bar = useKitClass('skeleton');
  const cols: readonly TableSkeletonColumn[] = typeof columns === 'object' ? columns : count(columns ?? 4).map(() => ({}));
  return (
    <tbody className={cx(k('root'), className)} aria-hidden="true">
      {count(rows ?? TABLE_SKELETON_ROWS).map((r) => (
        <tr key={r} className={k('row')}>
          {cols.map((c, i) => (
            <td key={i} className={k('cell', c.align === 'end' && 'end')} style={c.width === undefined ? undefined : { width: typeof c.width === 'number' ? `${c.width}px` : c.width }}>
              {c.blank ? null : <span className={cx(bar('root'), k('bar'))} />}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}
