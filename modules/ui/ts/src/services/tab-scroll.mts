// The sideways scroll of a tab list, for the Solid and the React kit. It needs the DOM, so only the
// kits import it. The kits render the arrows and the fade from the edges that it reports.

/** The sides of the list where more tabs hide. */
export interface ScrollEdges {
  start: boolean;
  end: boolean;
}

export type ScrollSide = keyof ScrollEdges;

/** The scroll state of one tab list. Stop it when the list leaves the page. */
export interface TabScrollWatch {
  /** Reads the edges again after a change of the tabs. */
  update(): void;
  /** Scrolls the tab into view. The first call jumps, a later call moves smoothly. */
  reveal(tab: HTMLElement): void;
  /** Scrolls by a step toward one side. */
  step(side: ScrollSide): void;
  stop(): void;
}

export const NO_EDGES: ScrollEdges = { start: false, end: false };

/** Sub-pixel layout leaves a remainder of less than one pixel at an end. */
const SLACK = 1;
/** A step is this share of the visible width, so one tab of the old view stays in sight. */
export const STEP_SHARE = 0.8;
/** The room beside a revealed tab: the arrow (32 px) and the fade (24 px) of the kit CSS. */
export const REVEAL_MARGIN = 56;
/** The pixels of one wheel line, when the browser counts the wheel in lines (`deltaMode` 1). */
export const WHEEL_LINE = 40;

type ScrollBox = Pick<HTMLElement, 'scrollLeft' | 'scrollWidth' | 'clientWidth'>;
type WheelInput = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey'>;

/** The sides where the list can still scroll. A list without overflow has none. */
export function scrollEdges(list: ScrollBox): ScrollEdges {
  const max = list.scrollWidth - list.clientWidth;
  if (max <= SLACK) return NO_EDGES;
  return { start: list.scrollLeft > SLACK, end: list.scrollLeft < max - SLACK };
}

/**
 * The sideways pixels for a vertical wheel turn over the list, or 0 when the page keeps the event:
 * a sideways swipe, a pinch zoom (`ctrlKey`), or a turn toward an end that the list has reached.
 */
export function wheelShift(list: ScrollBox, event: WheelInput): number {
  if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return 0;
  const unit = event.deltaMode === 1 ? WHEEL_LINE : event.deltaMode === 2 ? list.clientWidth : 1;
  const shift = event.deltaY * unit;
  const edges = scrollEdges(list);
  return (shift > 0 ? edges.end : edges.start) ? shift : 0;
}

/** The signed distance of one step toward `side`. */
export function stepShift(list: ScrollBox, side: ScrollSide): number {
  const distance = Math.round(list.clientWidth * STEP_SHARE);
  return side === 'end' ? distance : -distance;
}

/** The shift that brings the tab into the list with REVEAL_MARGIN beside it, held inside the scroll range. */
export function revealShift(list: ScrollBox & Pick<HTMLElement, 'getBoundingClientRect'>, tab: Pick<HTMLElement, 'getBoundingClientRect'>): number {
  const max = list.scrollWidth - list.clientWidth;
  if (max <= SLACK) return 0;
  const view = list.getBoundingClientRect();
  const box = tab.getBoundingClientRect();
  const before = box.left - REVEAL_MARGIN - view.left;
  const after = box.right + REVEAL_MARGIN - view.right;
  const shift = before < 0 ? before : after > 0 ? after : 0;
  return Math.min(Math.max(list.scrollLeft + shift, 0), max) - list.scrollLeft;
}

/** Smooth, unless the reader asks for reduced motion. */
export function scrollMotion(): ScrollBehavior {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return reduced ? 'auto' : 'smooth';
}

/**
 * Watches the list: scroll, resize of the list and its tabs, the wheel and the focus. Calls
 * `onEdges` each time the edges change. Without overflow the edges stay NO_EDGES.
 */
export function watchTabScroll(list: HTMLElement, onEdges: (edges: ScrollEdges) => void): TabScrollWatch {
  let last = NO_EDGES;
  let revealed = false;
  const report = (): void => {
    const next = scrollEdges(list);
    if (next.start === last.start && next.end === last.end) return;
    last = next;
    onEdges(next);
  };
  const shiftBy = (left: number, behavior: ScrollBehavior): void => {
    if (Math.abs(left) > SLACK) list.scrollBy({ left, behavior });
  };
  const reveal = (tab: HTMLElement): void => {
    shiftBy(revealShift(list, tab), revealed ? scrollMotion() : 'auto');
    revealed = true;
  };
  const onWheel = (event: WheelEvent): void => {
    const left = wheelShift(list, event);
    if (left === 0) return;
    event.preventDefault();
    shiftBy(left, 'auto');
  };
  const onFocus = (event: FocusEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target !== null && target !== list) reveal(target);
  };
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(report);
  const observe = (): void => {
    if (resize === undefined) return;
    resize.disconnect();
    resize.observe(list);
    for (const child of Array.from(list.children)) resize.observe(child);
  };
  list.addEventListener('scroll', report, { passive: true });
  list.addEventListener('wheel', onWheel, { passive: false });
  list.addEventListener('focusin', onFocus);
  observe();
  report();
  return {
    update: () => {
      observe();
      report();
    },
    reveal,
    step: (side) => shiftBy(stepShift(list, side), scrollMotion()),
    stop: () => {
      list.removeEventListener('scroll', report);
      list.removeEventListener('wheel', onWheel);
      list.removeEventListener('focusin', onFocus);
      resize?.disconnect();
    },
  };
}
