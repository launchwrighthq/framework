// The drag of a row of the column menu by its grip. The rows of the menu have one height, so the
// place under the pointer follows from the distance of the drag.
import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useRef, useState } from 'react';

/** The part of the list at its top and its foot where a drag scrolls it, in pixels. */
const EDGE = 24;
/** The scroll of one pointer move at an edge, in pixels. */
const EDGE_STEP = 12;

/** The held row: where it started, where it lands, and how far it stands from that place. */
export interface HeldRow {
  from: number;
  to: number;
  /** The distance of the row from its new place, in pixels. */
  offset: number;
}

/** The place of a row that a drag of `distance` pixels moved, among `count` rows of `height` pixels. */
export function heldRow(from: number, distance: number, height: number, count: number): HeldRow {
  const to = height > 0 ? Math.min(count - 1, Math.max(0, from + Math.round(distance / height))) : from;
  return { from, to, offset: distance - (to - from) * height };
}

export interface ColumnDrag {
  held: HeldRow | null;
  /** Starts the drag of the row at `index` from a press on its grip. */
  start(index: number, event: ReactPointerEvent<HTMLElement>): void;
}

/** The drag of the rows of `list`. A release calls `onMove`, and Escape puts the row back. */
export function useColumnDrag(list: RefObject<HTMLElement | null>, count: number, onMove: (from: number, to: number) => void): ColumnDrag {
  const [held, setHeld] = useState<HeldRow | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const move = useRef(onMove);
  move.current = onMove;
  useEffect(() => () => stop.current?.(), []);
  const start = (index: number, event: ReactPointerEvent<HTMLElement>): void => {
    const box = list.current;
    const row = event.currentTarget.closest('li');
    if (box === null || row === null || event.button !== 0 || stop.current !== null) return;
    const doc = box.ownerDocument;
    const height = row.offsetHeight;
    const from = event.clientY + box.scrollTop;
    let last = heldRow(index, 0, height, count);
    const onPointerMove = (e: PointerEvent): void => {
      const frame = box.getBoundingClientRect();
      if (e.clientY < frame.top + EDGE) box.scrollTop -= EDGE_STEP;
      else if (e.clientY > frame.bottom - EDGE) box.scrollTop += EDGE_STEP;
      last = heldRow(index, e.clientY + box.scrollTop - from, height, count);
      setHeld(last);
    };
    const end = (): void => {
      doc.removeEventListener('pointermove', onPointerMove);
      doc.removeEventListener('pointerup', drop);
      doc.removeEventListener('pointercancel', end);
      doc.removeEventListener('keydown', onKeyDown, true);
      stop.current = null;
      setHeld(null);
    };
    const drop = (): void => {
      end();
      if (last.to !== last.from) move.current(last.from, last.to);
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      // The menu stays open: this Escape belongs to the drag.
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    doc.addEventListener('pointermove', onPointerMove);
    doc.addEventListener('pointerup', drop);
    doc.addEventListener('pointercancel', end);
    doc.addEventListener('keydown', onKeyDown, true);
    stop.current = end;
    setHeld(last);
  };
  return { held, start };
}
