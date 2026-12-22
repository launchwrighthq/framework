// The mouse drag of a row that scrolls sideways. A finger scrolls the row with no code.
import { advanceAxisLock, type AxisLock, beginAxisLock, smoothSpeed } from './axis-lock.mts';
import { FLICK_MS } from './directed-drag.mts';
import { type PointerSample, trackPointer } from './pointer-track.mts';

export interface DragScroll {
  readonly lock: AxisLock;
  readonly startLeft: number;
  /** The `scrollLeft` of the row. It is right in both reading directions: a right-to-left row counts it down from 0. */
  readonly left: number;
  /** The speed of `left`, in px per ms. */
  readonly velocity: number;
  readonly time: number;
}

export function beginDragScroll(sample: PointerSample, scrollLeft: number): DragScroll {
  return { lock: beginAxisLock(sample), startLeft: scrollLeft, left: scrollLeft, velocity: 0, time: sample.time };
}

export function advanceDragScroll(drag: DragScroll, sample: PointerSample): DragScroll {
  const lock = advanceAxisLock(drag.lock, sample);
  if (lock.axis !== 'horizontal') return { ...drag, lock, time: sample.time };
  const left = drag.startLeft - (sample.x - lock.start.x);
  return { ...drag, lock, left, velocity: smoothSpeed(drag.velocity, left - drag.left, sample.time - drag.time), time: sample.time };
}

/** The `scrollLeft` where a release comes to rest with no snap point. */
export function dragScrollRest(drag: DragScroll): number {
  return drag.left + drag.velocity * FLICK_MS;
}

export interface DragScrollOptions {
  enabled?: (() => boolean) | undefined;
  /** The `scrollLeft` of the snap point for a release that would rest at `left`. Default `left`. */
  snapTo?: ((left: number) => number) | undefined;
}

/** The time after which a row with no `scrollend` event snaps again, in ms. */
const SETTLE_MS = 500;

/** Turns the scroll snap of `row` off for a drag, and on again after the glide. */
function snapSwitch(row: HTMLElement): { off: () => void; onAfterGlide: () => void; on: () => void } {
  let before: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = (): void => {
    clearTimeout(timer);
    row.removeEventListener('scrollend', on);
  };
  function on(): void {
    wait();
    if (before !== null) row.style.scrollSnapType = before;
    before = null;
  }
  return {
    on,
    off: () => {
      wait();
      before ??= row.style.scrollSnapType;
      row.style.scrollSnapType = 'none';
    },
    onAfterGlide: () => {
      row.addEventListener('scrollend', on);
      timer = setTimeout(on, SETTLE_MS);
    },
  };
}

function scrollRow(row: HTMLElement, left: number, behavior: ScrollBehavior): void {
  if (typeof row.scrollTo === 'function') row.scrollTo({ left, behavior });
  else row.scrollLeft = left;
}

/** Lets the mouse drag `row`. A release glides on, to the snap point of `snapTo`. Returns the stop call. */
export function bindDragScroll(row: HTMLElement, options: DragScrollOptions = {}): () => void {
  let drag: DragScroll | null = null;
  const snap = snapSwitch(row);
  const stop = trackPointer(row, {
    press: (sample, event) => {
      if (event.pointerType === 'touch' || options.enabled?.() === false) return false;
      drag = beginDragScroll(sample, row.scrollLeft);
      return true;
    },
    move: (sample) => {
      if (drag === null) return 'drop';
      drag = advanceDragScroll(drag, sample);
      if (drag.lock.axis !== 'horizontal') return drag.lock.axis === 'undecided' ? 'watch' : 'drop';
      snap.off();
      scrollRow(row, drag.left, 'instant');
      return 'claim';
    },
    release: () => {
      if (drag === null) return;
      const rest = dragScrollRest(drag);
      const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      snap.onAfterGlide();
      scrollRow(row, options.snapTo?.(rest) ?? rest, still ? 'instant' : 'smooth');
    },
    cancel: snap.on,
  });
  // The browser would lift an image or a link out of the row.
  const noDrag = (event: Event): void => event.preventDefault();
  row.addEventListener('dragstart', noDrag);
  return () => {
    stop();
    snap.on();
    row.removeEventListener('dragstart', noDrag);
  };
}
