// The grid of the dashboard board. The saved board has four columns of 80 px tiles, 16 px apart.
// The drawn board has rows of 8 px, twelve to a tile and its gap, so a widget that follows its
// content ends within 8 px of it. Each drawn widget carries its gap below its frame. Pure
// functions: the same input gives the same board.
import { type Compactor, type Layout, type LayoutItem, verticalCompactor } from 'react-grid-layout';
import { type BoardItem, WIDGET_TILES, type WidgetDef } from './widgets.tsx';

/** The most widgets on one board. */
export const MAX_WIDGETS = 24;
export const BOARD_COLS = 4;
export const TILE_PX = 80;
export const GAP_PX = 16;
export const ROW_PX = 8;
export const ROWS_PER_TILE = (TILE_PX + GAP_PX) / ROW_PX;
export const MIN_ROWS = WIDGET_TILES.min * ROWS_PER_TILE;
export const MAX_ROWS = WIDGET_TILES.max * ROWS_PER_TILE;
const MAX_Y = MAX_WIDGETS * WIDGET_TILES.max;

/** The measured height in rows of each widget that follows its content, by key. */
export type Fitted = ReadonlyMap<string, number>;
const NOT_FITTED: Fitted = new Map();

type Size = Pick<BoardItem, 'w' | 'h'>;
export type BoardRef = Pick<BoardItem, 'id' | 'entity'>;

/** The key of a widget on the board: a widget is there once, an entity widget once per entity. */
export const itemKey = (item: BoardRef): string => (item.entity === undefined ? item.id : `${item.id}#${item.entity}`);

export const bareRef = (item: BoardRef): BoardRef => (item.entity === undefined ? { id: item.id } : { id: item.id, entity: item.entity });

/** True for a widget that follows the height of its content. */
export const followsContent = (widget: Pick<WidgetDef, 'fit' | 'h'>): boolean => widget.fit === true || widget.h === undefined;

/** The size of a widget before the operator sizes it. */
export const sizeOf = (widget: Pick<WidgetDef, 'span' | 'h'>): Size => ({ w: widget.span, h: widget.h ?? WIDGET_TILES.min });

/** Four, two or one columns by the width of the board, not of the window. */
export const boardCols = (px: number): 1 | 2 | 4 => (px >= 900 ? 4 : px >= 600 ? 2 : 1);

const clamp = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, Math.round(n)));
const clampTiles = (h: number): number => clamp(h, WIDGET_TILES.min, WIDGET_TILES.max);

/** `h`, and the mark that the operator chose it only when they did. */
const heightOf = (h: number, sized: boolean): Pick<BoardItem, 'h' | 'sized'> => (sized ? { h, sized: true } : { h });

/** The place of an item held inside the board. */
export function clampItem(item: BoardItem): BoardItem {
  const w = clamp(item.w, 1, BOARD_COLS);
  return { ...bareRef(item), x: clamp(item.x, 0, BOARD_COLS - w), y: clamp(item.y, 0, MAX_Y), w, ...heightOf(clampTiles(item.h), item.sized === true) };
}

/** Left to right from row `top`. A widget that does not fit starts the next row. */
export function flow<T extends Size>(items: readonly T[], cols: number, top = 0): Array<T & { x: number; y: number }> {
  let x = 0;
  let y = top;
  let rowHeight = 0;
  return items.map((item) => {
    const w = Math.min(item.w, cols);
    if (x + w > cols) {
      y += rowHeight;
      x = 0;
      rowHeight = 0;
    }
    const placed = { ...item, x, y, w };
    x += w;
    rowHeight = Math.max(rowHeight, item.h);
    return placed;
  });
}

/** The first row below every item. */
export const bottomOf = (items: ReadonlyArray<Pick<BoardItem, 'y' | 'h'>>): number => Math.max(0, ...items.map((item) => item.y + item.h));

/** Reading order: top down, then left to right. */
const readingOrder = <T extends Pick<LayoutItem, 'x' | 'y'>>(items: readonly T[]): T[] => [...items].sort((a, b) => a.y - b.y || a.x - b.x);

const toTiles = (items: readonly BoardItem[]): LayoutItem[] => items.map((item) => ({ i: itemKey(item), x: item.x, y: item.y, w: item.w, h: item.h }));

/** The items floated up on the four columns, in tiles. */
export function floatItems(items: readonly BoardItem[]): BoardItem[] {
  const cells = new Map(verticalCompactor.compact(toTiles(items), BOARD_COLS).map((cell) => [cell.i, cell]));
  return items.map((item) => {
    const cell = cells.get(itemKey(item));
    return cell === undefined ? item : { ...item, x: cell.x, y: cell.y };
  });
}

/** The drawn rows of an item: whole tiles, or the measured content of a widget that follows it, or the taller height the operator set. */
export function drawnRows(item: BoardItem, fitted: Fitted): number {
  const tiles = item.h * ROWS_PER_TILE;
  const content = fitted.get(itemKey(item));
  if (content === undefined) return tiles;
  return item.sized === true ? Math.max(tiles, content) : content;
}

/** A drawn cell in whole tiles, as the tile layer and the size label count. */
export const inTiles = (cell: LayoutItem): LayoutItem => ({
  ...cell,
  y: Math.round(cell.y / ROWS_PER_TILE),
  h: Math.max(1, Math.round(cell.h / ROWS_PER_TILE)),
});

/** Holds a pointer resize to whole tiles, never under `minH`. Within half a tile of it, the height snaps to `minH`. */
export const TILE_STEPS: NonNullable<LayoutItem['constraints']>[number] = {
  name: 'tileSteps',
  constrainSize: (item, w, h) => {
    const floor = item.minH ?? MIN_ROWS;
    return { w, h: h < floor + ROWS_PER_TILE / 2 ? floor : Math.max(floor, Math.round(h / ROWS_PER_TILE) * ROWS_PER_TILE) };
  },
};

/** The next whole tile above `rows` (`down`) or below it (`up`): one keyboard step of a resize. */
export const tileStep = (rows: number, step: 'up' | 'down'): number =>
  step === 'down' ? (Math.floor(rows / ROWS_PER_TILE) + 1) * ROWS_PER_TILE : (Math.ceil(rows / ROWS_PER_TILE) - 1) * ROWS_PER_TILE;

/**
 * The board in rows, as `cols` columns draw it. Four columns draw the saved places. A narrower
 * board takes the widgets in reading order, each as wide as fits, at its own height.
 */
export function boardLayout(items: readonly BoardItem[], cols: number, fitted: Fitted = NOT_FITTED): LayoutItem[] {
  const rows = items.map((item) => ({ i: itemKey(item), x: item.x, y: item.y * ROWS_PER_TILE, w: item.w, h: drawnRows(item, fitted) }));
  const four = [...verticalCompactor.compact(rows, BOARD_COLS)];
  if (cols >= BOARD_COLS) return four;
  return [...verticalCompactor.compact(flow(readingOrder(four), cols), cols)];
}

/** The tiles that a drawn height saves. A widget that follows its content is `sized` only after a change to more than its content. */
function committedHeight(item: BoardItem, rows: number, rowsBefore: number | undefined, content: number | undefined): Pick<BoardItem, 'h' | 'sized'> {
  if (content === undefined) return heightOf(clampTiles(rows / ROWS_PER_TILE), item.sized === true);
  if (rows === rowsBefore) return heightOf(item.h, item.sized === true);
  return rows > content ? heightOf(clampTiles(rows / ROWS_PER_TILE), true) : heightOf(tilesOfRows(content), false);
}

/**
 * A layout that the board drew in rows at `cols` columns, back in the four columns and tiles that
 * the preference saves. On a narrower board, a change that keeps the reading order keeps every
 * place and takes the new sizes. A change of the order packs the four columns again in the new
 * order, so the order survives every width.
 */
export function commitLayout(items: readonly BoardItem[], layout: Layout, cols: number, fitted: Fitted = NOT_FITTED): BoardItem[] {
  const byKey = new Map(items.map((item) => [itemKey(item), item]));
  const drawnBefore = new Map(boardLayout(items, cols, fitted).map((cell) => [cell.i, cell]));
  const wide = cols >= BOARD_COLS;
  const next: BoardItem[] = [];
  for (const cell of readingOrder(layout)) {
    const item = byKey.get(cell.i);
    if (item === undefined) continue;
    const before = drawnBefore.get(cell.i);
    const size = { ...bareRef(item), ...committedHeight(item, cell.h, before?.h, fitted.get(cell.i)) };
    if (wide) {
      // Its rank as its row: floating up in tiles keeps each widget below the ones above it.
      next.push({ ...size, x: cell.x, y: next.length, w: cell.w });
      continue;
    }
    const w = before !== undefined && before.w !== cell.w ? clamp((cell.w * BOARD_COLS) / cols, 1, BOARD_COLS) : item.w;
    next.push({ ...size, w, x: Math.min(item.x, BOARD_COLS - w), y: item.y });
  }
  const orderBefore = readingOrder(boardLayout(items, BOARD_COLS, fitted)).map((cell) => cell.i);
  const kept = wide || next.every((item, at) => itemKey(item) === orderBefore[at]);
  return floatItems(kept ? readingOrder(next) : flow(next, BOARD_COLS));
}

/** One more widget, below every other. */
export function appendItem(items: readonly BoardItem[], ref: BoardRef, size: Size): BoardItem[] {
  return [...items, { ...bareRef(ref), x: 0, y: bottomOf(items), w: clamp(size.w, 1, BOARD_COLS), h: clampTiles(size.h) }];
}

/** Puts `placed` before the first of `items` at its row or below, with the rank of each as its row. Floating up then keeps the order. */
function ranked<T extends Pick<LayoutItem, 'x' | 'y'>>(items: readonly T[], placed: T): T[] {
  const order = readingOrder(items);
  const at = order.findIndex((one) => one.y >= placed.y);
  order.splice(at < 0 ? order.length : at, 0, placed);
  return order.map((one, rank) => ({ ...one, y: rank }));
}

/** `item` back at its own place. The widgets that took the place move below it. */
export const insertItem = (items: readonly BoardItem[], item: BoardItem): BoardItem[] => floatItems(ranked(items, item));

/** `cell` at its place in a drawn layout. The widgets at that place move below it. */
export const insertCell = (layout: Layout, cell: LayoutItem, cols: number): LayoutItem[] => floatCells(ranked(layout, cell), cols);

export type Step = 'up' | 'down' | 'left' | 'right';

const overlapsColumns = (a: LayoutItem, b: LayoutItem): boolean => a.i !== b.i && a.x < b.x + b.w && b.x < a.x + a.w;
const overlaps = (a: LayoutItem, b: LayoutItem): boolean => overlapsColumns(a, b) && a.y < b.y + b.h && b.y < a.y + a.h;

/** Every cell floated up in a new array. The compactor of the library writes into the array that it gets. */
const floatCells = (layout: Layout, cols: number): LayoutItem[] => [
  ...verticalCompactor.compact(
    layout.map((cell) => ({ ...cell, moved: false })),
    cols,
  ),
];

const floatWithout = (layout: Layout, key: string, cols: number): LayoutItem[] =>
  floatCells(
    layout.filter((cell) => cell.i !== key),
    cols,
  );

/**
 * The board while `key` moves from its place in `start` to the cell `x, y`. A widget that it lands
 * on moves below it. On the way down, a widget rises above it once the moving one covers its top
 * or passes its middle. The path of the pointer changes nothing.
 */
export function dragLayout(start: Layout, key: string, x: number, y: number, cols: number): LayoutItem[] {
  const from = start.find((cell) => cell.i === key);
  if (from === undefined) return floatCells(start, cols);
  const startY = new Map(start.map((cell) => [cell.i, cell.y]));
  const others = floatWithout(start, key, cols);
  const at: LayoutItem = { ...from, x: clamp(x, 0, cols - from.w), y: Math.max(0, Math.round(y)), moved: false };
  const passed = (cell: LayoutItem): boolean => {
    const top = startY.get(cell.i) ?? 0;
    return top > from.y && (at.y >= top || at.y + at.h > top + cell.h / 2);
  };
  const risers = at.y > from.y ? others.filter((cell) => overlaps(cell, at) && passed(cell)) : [];
  at.y = Math.max(at.y, ...risers.map((cell) => cell.y + cell.h));
  // Pinned, the moving widget pushes each widget it overlaps below it. Then it floats up too.
  const pushed = verticalCompactor.compact([...others, { ...at, static: true }], cols);
  const placed = floatCells(
    pushed.map((cell) => (cell.i === key ? { ...cell, static: false } : cell)),
    cols,
  );
  const order = new Map(start.map((cell, index) => [cell.i, index]));
  return placed.sort((a, b) => (order.get(a.i) ?? 0) - (order.get(b.i) ?? 0));
}

/** One keyboard step of a move. Left and right move one column. Up and down change places with the nearest widget above or below. */
export function stepCell(layout: Layout, key: string, step: Step, cols: number): LayoutItem[] {
  const unmoved = (): LayoutItem[] => layout.map((one) => ({ ...one }));
  const cell = layout.find((one) => one.i === key);
  if (cell === undefined) return unmoved();
  if (step === 'left' || step === 'right') return dragLayout(layout, key, cell.x + (step === 'left' ? -1 : 1), cell.y, cols);
  if (step === 'up') {
    const above = layout.filter((one) => overlapsColumns(one, cell) && one.y + one.h <= cell.y).sort((a, b) => b.y + b.h - (a.y + a.h) || b.y - a.y)[0];
    return above === undefined ? unmoved() : dragLayout(layout, key, cell.x, above.y, cols);
  }
  const below = readingOrder(layout.filter((one) => overlapsColumns(one, cell) && one.y >= cell.y + cell.h))[0];
  // Where the widget below ends once the moving one leaves its place.
  const landed = floatWithout(layout, key, cols).find((one) => one.i === below?.i);
  return landed === undefined ? unmoved() : dragLayout(layout, key, cell.x, landed.y + landed.h, cols);
}

/**
 * The compactor of the board. While `dragging()` names a drag, the board is `dragLayout` from the
 * start of the drag to the cell under the pointer, else each widget floats up. A card that comes in
 * from the drawer is the cell `incoming`, which takes its place before its drag starts. It allows
 * an overlap, so the library only places the moving widget and pushes no other.
 */
export function boardCompactor(dragging: () => { key: string; start: Layout } | null, incoming: string): Compactor {
  return {
    type: 'vertical',
    allowOverlap: true,
    compact: (layout, cols) => {
      const drag = dragging() ?? { key: incoming, start: layout };
      const cell = layout.find((one) => one.i === drag.key);
      return cell === undefined ? floatCells(layout, cols) : dragLayout(drag.start, drag.key, cell.x, cell.y, cols);
    },
  };
}

/** One cell at `w` columns and `h` rows inside the board, never under `floor` rows. A height that did not change stays. */
export function resizeCell(layout: Layout, key: string, size: Size, cols: number, floor = MIN_ROWS): LayoutItem[] {
  return floatCells(
    layout.map((cell) => (cell.i === key ? { ...cell, w: clamp(size.w, 1, cols - cell.x), h: size.h === cell.h ? cell.h : clamp(size.h, floor, MAX_ROWS) } : cell)),
    cols,
  );
}

/** The fewest rows whose frame holds `px` of content above the gap, 24 tiles at most. */
export const fitRows = (px: number): number => clamp(Math.ceil((px + GAP_PX) / ROW_PX), 1, MAX_ROWS);

/** The whole tiles that `rows` round up to. */
export const tilesOfRows = (rows: number): number => clampTiles(Math.ceil(rows / ROWS_PER_TILE));

/** Each measured item that the operator did not size, at the tiles of its content. The others stay. */
export const withFit = (items: readonly BoardItem[], fitted: Fitted): BoardItem[] =>
  items.map((item) => {
    const rows = fitted.get(itemKey(item));
    const h = rows === undefined || item.sized === true ? item.h : tilesOfRows(rows);
    return h === item.h ? item : { ...item, h };
  });
