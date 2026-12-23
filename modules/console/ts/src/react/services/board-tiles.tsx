// The tiles behind the widgets while a move, a resize or a drop runs: the tiles that the held
// widget takes in the primary tint, and the free ones in grey.
import type { ReactNode } from 'react';
import type { Layout, LayoutItem } from 'react-grid-layout';
import { GAP_PX, inTiles, TILE_PX } from './board-layout.mts';
import './css/board.css';

/** Free rows under the lowest widget, so a widget has somewhere to go. */
const SPARE_ROWS = 3;

export interface BoardTilesProps {
  cols: number;
  /** The width of the board in px. */
  width: number;
  /** The drawn layout in rows. The tiles round it to whole tiles. */
  layout: Layout;
  taken: LayoutItem;
  /** The size of a widget that has no frame yet, at the bottom right of its tiles. */
  label: string | null;
}

export function BoardTiles({ cols, width, layout, taken: takenRows, label }: BoardTilesProps): ReactNode {
  const taken = inTiles(takenRows);
  const rows = Math.max(taken.y + taken.h, ...layout.map(inTiles).map((cell) => cell.y + cell.h)) + SPARE_ROWS;
  const colPx = (width - GAP_PX * (cols - 1)) / cols;
  const left = (x: number): number => x * (colPx + GAP_PX);
  const top = (y: number): number => y * (TILE_PX + GAP_PX);
  const covers = (x: number, y: number): boolean => x >= taken.x && x < taken.x + taken.w && y >= taken.y && y < taken.y + taken.h;
  const cells = Array.from({ length: rows * cols }, (_, at) => ({ x: at % cols, y: Math.floor(at / cols) }));
  return (
    <div className="lw-console-board-tiles" aria-hidden="true" style={{ height: top(rows) - GAP_PX }}>
      {cells.map(({ x, y }) => (
        <div key={`${x}:${y}`} data-tile={covers(x, y) ? 'taken' : 'free'} style={{ left: left(x), top: top(y), width: colPx, height: TILE_PX }} />
      ))}
      {label === null ? null : (
        <span className="lw-console-board-size" style={{ left: left(taken.x + taken.w) - GAP_PX - 8, top: top(taken.y + taken.h) - GAP_PX - 8 }}>
          {label}
        </span>
      )}
    </div>
  );
}
