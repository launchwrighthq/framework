// The grid of the dashboard board. react-grid-layout places the frames; the grip of a frame moves
// it and its corner button sizes it, by pointer and by keyboard. A board under 900 px draws the
// saved four columns as two or one, and a change there saves as four.
import MoveDiagonal2 from 'lucide-react/icons/move-diagonal-2';
import MoveVertical from 'lucide-react/icons/move-vertical';
import { type ComponentProps, type ReactElement, type ReactNode, type Ref, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GridLayout, type Layout, type LayoutItem, type ResizeHandleAxis } from 'react-grid-layout';
import { cellOf, DROP_KEY, type Gestures, sizeText, useGestures } from './board-gestures.mts';
import {
  boardCols,
  boardLayout,
  type BoardRef,
  commitLayout,
  fitRows,
  type Fitted,
  followsContent,
  GAP_PX,
  insertCell,
  inTiles,
  itemKey,
  MAX_ROWS,
  MIN_ROWS,
  ROW_PX,
  ROWS_PER_TILE,
  sizeOf,
  TILE_STEPS,
  withFit,
} from './board-layout.mts';
import { BoardTiles } from './board-tiles.tsx';
import { useT } from './chart-frame.tsx';
import { WidgetFrame } from './widget-frame.tsx';
import { type BoardItem, type WidgetChoice, widgetChoice, type WidgetDef, type WidgetProps } from './widgets.tsx';
import './css/board.css';
import './css/widget.css';

/** A board that measures nothing, such as a hidden one, draws four columns until a width arrives. */
const UNMEASURED_PX = 1280;

/** The width of the board element, never the width of the window. */
function useBoardWidth(): [number, Ref<HTMLDivElement>] {
  const [width, setWidth] = useState(UNMEASURED_PX);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (node === null) return;
    const read = (): void => setWidth(Math.round(node.getBoundingClientRect().width) || UNMEASURED_PX);
    read();
    if (typeof ResizeObserver !== 'function') return;
    observer.current = new ResizeObserver(read);
    observer.current.observe(node);
  }, []);
  return [width, ref];
}

/** The measured rows of each widget that follows its content. */
function useFitted(): [Fitted, (key: string, px: number) => void] {
  const [fitted, setFitted] = useState<Fitted>(() => new Map());
  const report = useCallback((key: string, px: number) => {
    const rows = fitRows(px);
    setFitted((was) => (was.get(key) === rows ? was : new Map(was).set(key, rows)));
  }, []);
  return [fitted, report];
}

export interface BoardGridProps {
  items: readonly BoardItem[];
  widgets: ReadonlyMap<string, WidgetDef>;
  choices: Readonly<Record<string, WidgetChoice>>;
  /** The saved choices are read, so the bodies may read their data. */
  ready: boolean;
  /** Edit mode: the grips, the menus and the corners show. */
  editing: boolean;
  /** The widget of the drawer row that the operator drags. */
  dropping: WidgetDef | null;
  onChange: (items: BoardItem[]) => void;
  onChoose: (key: string, choice: WidgetProps) => void;
  onRemove: (item: BoardItem) => void;
  /** A drawer row dropped on the board. `place` gives the board with one widget where it fell. */
  onDrop: (widget: WidgetDef, place: (ref: BoardRef) => BoardItem[]) => void;
}

interface CornerProps extends Omit<ComponentProps<'button'>, 'ref' | 'onKeyDown'> {
  cols: number;
  /** The ref of the grid library, which starts a resize on this button. */
  handle: Ref<HTMLElement>;
  titleOf: (key: string) => string;
  onKey: Gestures['onKey'];
}

/**
 * The corner button of a frame. One column sizes the height alone, and its icon says so. The grid
 * library adds one handle to each cell without its key, so the button reads the key from the cell.
 * The library adds the listeners of its resize as props, which `button` holds.
 */
function Corner({ cols, handle, titleOf, onKey, ...button }: CornerProps): ReactElement {
  const t = useT();
  const [key, setKey] = useState('');
  const attach = useCallback(
    (node: HTMLButtonElement | null) => {
      if (typeof handle === 'function') handle(node);
      else if (handle !== null) handle.current = node;
      if (node !== null) setKey(node.closest('[data-widget]')?.getAttribute('data-widget') ?? '');
    },
    [handle],
  );
  const Glyph = cols === 1 ? MoveVertical : MoveDiagonal2;
  return (
    <button
      {...button}
      ref={attach}
      type="button"
      className="lw-console-board-corner"
      data-cols={cols}
      aria-label={t('console.board.resize', { title: titleOf(key) })}
      onKeyDown={onKey('resize', key)}
    >
      <Glyph size={14} aria-hidden="true" />
    </button>
  );
}

/** The widget that a drop leaves on the board: a drawer row has no cell of its own, so it takes the one under the pointer. */
function droppedItems(props: BoardGridProps, widget: WidgetDef, dropped: Layout, cols: number, fitted: Fitted): (ref: BoardRef) => BoardItem[] {
  return (ref) => {
    const key = itemKey(ref);
    const { w, h } = sizeOf(widget);
    const at = cellOf(dropped, DROP_KEY);
    const cell = { i: key, x: at?.x ?? 0, y: at?.y ?? 0, w: Math.min(w, cols), h: h * ROWS_PER_TILE };
    const others = dropped.filter((one) => one.i !== key && one.i !== DROP_KEY);
    const items = props.items.filter((item) => itemKey(item) !== key);
    return commitLayout([...items, { ...ref, x: 0, y: 0, w, h }], insertCell(others, cell, cols), cols, fitted);
  };
}

interface CellProps extends Pick<BoardGridProps, 'ready' | 'editing' | 'onRemove' | 'onChoose'> {
  item: BoardItem;
  widget: WidgetDef;
  choice: WidgetProps;
  gestures: Gestures;
  /** The size of the widget while the operator holds it. */
  size: string | null;
  lifted: boolean;
  onFit: (key: string, px: number) => void;
}

function BoardCell({ item, widget, choice, gestures, size, lifted, onFit, ready, editing, onRemove, onChoose }: CellProps): ReactNode {
  const key = itemKey(item);
  const fit = followsContent(widget);
  const edit = { lifted, onGripKeyDown: gestures.onKey('move', key), onRemove: () => onRemove(item) };
  return (
    <>
      <WidgetFrame
        widget={{ ...widget, fit }}
        choice={choice}
        ready={ready}
        onChange={(next) => onChoose(key, next)}
        edit={editing ? edit : undefined}
        onFit={fit ? (px) => onFit(key, px) : undefined}
      />
      {size === null ? null : (
        <span className="lw-console-board-size" aria-hidden="true">
          {size}
        </span>
      )}
    </>
  );
}

export function BoardGrid(props: BoardGridProps): ReactNode {
  const { items: saved, widgets, choices, editing, dropping, onChange, onDrop } = props;
  const t = useT();
  const [width, measure] = useBoardWidth();
  const cols = boardCols(width);
  const [fitted, onFit] = useFitted();
  const items = useMemo(() => withFit(saved, fitted), [saved, fitted]);
  const drawn = useMemo(() => boardLayout(items, cols, fitted), [items, cols, fitted]);
  const byKey = useMemo(() => new Map(items.map((item) => [itemKey(item), item])), [items]);
  const titleOf = (key: string): string => widgets.get(byKey.get(key)?.id ?? '')?.title ?? '';
  const gestures = useGestures({ items, cols, fitted, drawn, titleOf, onChange, t });
  const { live, byKeyboard, endDrop } = gestures;
  useEffect(() => {
    if (dropping === null) endDrop();
  }, [dropping, endDrop]);

  const shown = byKeyboard && live !== null ? live.layout : drawn;
  const held = live === null ? undefined : cellOf(live.layout, live.key);
  const size = held === undefined ? null : sizeText(held, t);
  const byPointer = editing && !byKeyboard;
  const layout = shown.map((cell: LayoutItem) => ({ ...cell, minW: 1, maxW: cols, minH: fitted.get(cell.i) ?? MIN_ROWS, maxH: MAX_ROWS, constraints: [TILE_STEPS] }));
  const dropSize = dropping === null ? { w: 1, h: 1 } : sizeOf(dropping);
  const corner = (_axis: ResizeHandleAxis, handle: Ref<HTMLElement>): ReactElement => <Corner cols={cols} handle={handle} titleOf={titleOf} onKey={gestures.onKey} />;
  return (
    <div
      ref={measure}
      className="lw-console-board-grid"
      data-cols={cols}
      data-editing={editing ? 'true' : undefined}
      onBlur={gestures.onBlur}
      // The grid library stops the leave that it handles. A leave into a child of the board is none.
      onDragLeaveCapture={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) endDrop();
      }}
    >
      {live !== null && held !== undefined ? <BoardTiles cols={cols} width={width} layout={live.layout} taken={held} label={live.key === DROP_KEY ? size : null} /> : null}
      <GridLayout
        key={gestures.epoch}
        width={width}
        layout={layout}
        compactor={gestures.compactor}
        gridConfig={{ cols, rowHeight: ROW_PX, margin: [GAP_PX, 0], containerPadding: [0, 0] }}
        dragConfig={{ enabled: byPointer, handle: '.lw-console-widget-grip' }}
        resizeConfig={{ enabled: byPointer, handles: editing ? ['se'] : [], handleComponent: corner }}
        dropConfig={{ enabled: editing && dropping !== null, defaultItem: { w: Math.min(dropSize.w, cols), h: dropSize.h * ROWS_PER_TILE } }}
        onDragStart={gestures.begin('move')}
        onDrag={gestures.follow}
        onDragStop={gestures.stop}
        onResizeStart={gestures.begin('resize')}
        onResize={gestures.follow}
        onResizeStop={gestures.stop}
        onDrop={(dropped) => {
          endDrop();
          if (dropping !== null) onDrop(dropping, droppedItems({ ...props, items }, dropping, dropped, cols, fitted));
        }}
      >
        {shown.map((cell) => {
          const item = byKey.get(cell.i);
          const widget = item === undefined ? undefined : widgets.get(item.id);
          if (item === undefined || widget === undefined) return null;
          const { x, y, w, h } = inTiles(cell);
          const choice = { ...widgetChoice(widget, choices[cell.i]), ...(item.entity === undefined ? {} : { entity: item.entity }) };
          const holds = live?.key === cell.i;
          return (
            <div key={cell.i} className="lw-console-board-item" data-widget={cell.i} data-cell={`${x},${y} ${w}x${h}`} data-held={holds ? live.kind : undefined}>
              <BoardCell {...props} item={item} widget={widget} choice={choice} gestures={gestures} size={holds ? size : null} lifted={holds && live.kind === 'move'} onFit={onFit} />
            </div>
          );
        })}
      </GridLayout>
      <div role="status" aria-live="polite" className="lw-console-sr-only">
        {gestures.announcement}
      </div>
    </div>
  );
}
