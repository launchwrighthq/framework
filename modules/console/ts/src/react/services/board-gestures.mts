// The moves and the resizes of the dashboard board, by pointer and by keyboard. A gesture draws a
// live layout, and only its end changes the items. Escape puts every widget back.
import { type FocusEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Compactor, EventCallback, Layout, LayoutItem } from 'react-grid-layout';
import {
  BOARD_COLS,
  boardCompactor,
  boardLayout,
  commitLayout,
  type Fitted,
  inTiles,
  MIN_ROWS,
  resizeCell,
  ROW_PX,
  ROWS_PER_TILE,
  type Step,
  stepCell,
  tileStep,
} from './board-layout.mts';
import type { Translate } from './i18n.mts';
import type { BoardItem } from './widgets.tsx';

/** The key that the grid library gives the cell of a card dragged from the drawer. */
export const DROP_KEY = '__dropping-elem__';

const ARROWS: Readonly<Record<string, Step>> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** Under half a tile the corner moved sideways only, so the height of a widget that follows its content stays free. */
const SIDEWAYS_PX = (ROWS_PER_TILE * ROW_PX) / 2;

export type GestureKind = 'move' | 'resize';

/** A gesture that runs: the widget it holds, and the board around it. */
export interface LiveGesture {
  kind: GestureKind;
  key: string;
  layout: Layout;
  /** By keyboard: the board before the first key. */
  original?: Layout;
  /** By pointer on a corner: where the press started, in px from the top of the window. */
  fromY?: number;
}

export interface GestureOptions {
  items: readonly BoardItem[];
  cols: number;
  fitted: Fitted;
  /** The layout at rest. */
  drawn: LayoutItem[];
  titleOf: (key: string) => string;
  onChange: (items: BoardItem[]) => void;
  t: Translate;
}

export interface Gestures {
  live: LiveGesture | null;
  /** The keyboard holds a widget, so the pointer starts nothing. */
  byKeyboard: boolean;
  /** The last sentence for the live region. */
  announcement: string;
  /** It changes when a gesture is cancelled: the grid mounts again at the saved places. */
  epoch: number;
  compactor: Compactor;
  begin: (kind: GestureKind) => EventCallback;
  follow: EventCallback;
  stop: EventCallback;
  /** Ends the drag of a drawer card that dropped or left the board. */
  endDrop: () => void;
  onKey: (kind: GestureKind, key: string) => (event: KeyboardEvent<HTMLElement>) => void;
  /** The focus went to another control: a widget that the keyboard holds goes back. */
  onBlur: (event: FocusEvent<HTMLElement>) => void;
}

export const cellOf = (layout: Layout, key: string): LayoutItem | undefined => layout.find((cell) => cell.i === key);

export const sizeText = (cell: LayoutItem, t: Translate): string => t('console.board.size', { w: cell.w, h: inTiles(cell).h });

const pointerY = (event: Event): number | undefined => ('clientY' in event && typeof event.clientY === 'number' ? event.clientY : undefined);

const isPress = (key: string): boolean => key === 'Enter' || key === ' ';

/** The places and sizes of a board as one text, to tell a change from a press with no move. */
const shapeOf = (items: readonly BoardItem[], fitted: Fitted): string =>
  boardLayout(items, BOARD_COLS, fitted)
    .map((c) => `${c.i} ${c.x},${c.y} ${c.w}x${c.h}`)
    .sort()
    .join('|');

/** One arrow key of a gesture. */
function stepLayout(live: LiveGesture, cell: LayoutItem, step: Step, { cols, fitted }: Pick<GestureOptions, 'cols' | 'fitted'>): LayoutItem[] {
  if (live.kind === 'move') return stepCell(live.layout, live.key, step, cols);
  const w = cell.w + (step === 'right' ? 1 : step === 'left' ? -1 : 0);
  const h = step === 'up' || step === 'down' ? tileStep(cell.h, step) : cell.h;
  return resizeCell(live.layout, live.key, { w, h }, cols, fitted.get(live.key) ?? MIN_ROWS);
}

/** Escape during a pointer gesture: a synthetic release ends it, and `cancelled` tells its stop to put everything back. */
function useEscape(active: boolean, cancel: () => void): void {
  const latest = useRef(cancel);
  useEffect(() => {
    latest.current = cancel;
  });
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      latest.current();
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active]);
}

export function useGestures(opts: GestureOptions): Gestures {
  const { items, cols, fitted, drawn, titleOf, onChange, t } = opts;
  const [live, setLive] = useState<LiveGesture | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [epoch, setEpoch] = useState(0);
  const cancelled = useRef(false);
  const drag = useRef<{ key: string; start: Layout } | null>(null);
  const compactor = useMemo(() => boardCompactor(() => drag.current, DROP_KEY), []);
  const keyboard = live?.original === undefined ? null : live;

  useEscape(live !== null && keyboard === null, () => {
    cancelled.current = true;
  });

  /** `layout` with `key` at its drawn height, when the gesture did not size a widget that follows its content. */
  const heightKept = (layout: Layout, key: string): Layout => {
    const now = cellOf(drawn, key);
    return !fitted.has(key) || now === undefined ? layout : layout.map((cell) => (cell.i === key ? { ...cell, h: now.h } : cell));
  };
  const commit = (layout: Layout): void => {
    setLive(null);
    const next = commitLayout(items, layout, cols, fitted);
    if (shapeOf(next, fitted) !== shapeOf(items, fitted)) onChange(next);
  };

  const begin =
    (kind: GestureKind): EventCallback =>
    (layout, oldItem, _newItem, _placeholder, event) => {
      cancelled.current = false;
      if (oldItem === null) return;
      if (kind === 'move') drag.current = { key: oldItem.i, start: layout };
      const fromY = kind === 'resize' ? pointerY(event) : undefined;
      setLive({ kind, key: oldItem.i, layout, ...(fromY === undefined ? {} : { fromY }) });
    };
  const follow: EventCallback = (layout) => setLive((was) => (was === null ? null : { ...was, layout: compactor.compact(layout, cols) }));
  const stop: EventCallback = (layout, _oldItem, _newItem, _placeholder, event) => {
    drag.current = null;
    if (cancelled.current) {
      cancelled.current = false;
      if (live !== null) setAnnouncement(t('console.board.cancelled', { title: titleOf(live.key) }));
      setLive(null);
      setEpoch((n) => n + 1);
      return;
    }
    const toY = pointerY(event);
    const sideways = live?.kind === 'resize' && live.fromY !== undefined && toY !== undefined && Math.abs(toY - live.fromY) < SIDEWAYS_PX;
    commit(sideways ? heightKept(layout, live.key) : layout);
  };
  const endDrop = useCallback(() => {
    if (drag.current?.key === DROP_KEY) drag.current = null;
    setLive((was) => (was?.key === DROP_KEY ? null : was));
  }, []);

  const onKey = (kind: GestureKind, key: string) => (event: KeyboardEvent<HTMLElement>) => {
    const title = titleOf(key);
    const press = isPress(event.key);
    if (keyboard === null || keyboard.key !== key || keyboard.kind !== kind) {
      if (!press) return;
      event.preventDefault();
      setLive({ kind, key, layout: drawn, original: drawn });
      setAnnouncement(t(kind === 'move' ? 'console.board.lifted' : 'console.board.resizing', { title }));
      return;
    }
    const cell = cellOf(keyboard.layout, key);
    const step = ARROWS[event.key];
    if (cell === undefined || (!press && event.key !== 'Escape' && step === undefined)) return;
    event.preventDefault();
    if (press) {
      const sideways = kind === 'resize' && cell.h === cellOf(keyboard.original ?? [], key)?.h;
      commit(sideways ? heightKept(keyboard.layout, key) : keyboard.layout);
      setAnnouncement(t('console.board.dropped', { title }));
    } else if (step === undefined) {
      setLive(null);
      setAnnouncement(t('console.board.cancelled', { title }));
    } else {
      const layout = stepLayout(keyboard, cell, step, opts);
      const moved = cellOf(layout, key) ?? cell;
      setLive({ ...keyboard, layout });
      setAnnouncement(
        kind === 'move' ? t('console.board.position', { title, x: moved.x + 1, y: inTiles(moved).y + 1 }) : t('console.board.sized', { title, size: sizeText(moved, t) }),
      );
    }
  };
  const onBlur = (event: FocusEvent<HTMLElement>): void => {
    if (keyboard === null || event.relatedTarget === null) return;
    setLive(null);
    setAnnouncement(t('console.board.cancelled', { title: titleOf(keyboard.key) }));
  };
  return { live, byKeyboard: keyboard !== null, announcement, epoch, compactor, begin, follow, stop, endDrop, onKey, onBlur };
}
