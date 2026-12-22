// The overflow of a tab list in both kits: which side holds hidden tabs, the scroll buttons and
// the scroll that shows the selected tab. The root of the tabs carries the side in `data-overflow`.

/** The side of the list that holds hidden tabs. */
export type TabOverflow = 'start' | 'end' | 'both';

/** Sub-pixel widths make an exact end position differ by up to 1 px. */
const EDGE_TOLERANCE = 1;
/** The space that the scroll to the selected tab keeps for the fade and the scroll button, in px. */
export const REVEAL_SPACE = 40;

export interface ScrollMetrics {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

/** The side that holds hidden content, or null when all of it shows. A right-to-left list has a negative `scrollLeft`. */
export function overflowSide(m: ScrollMetrics): TabOverflow | null {
  const hidden = m.scrollWidth - m.clientWidth;
  if (hidden <= EDGE_TOLERANCE) return null;
  const before = Math.abs(m.scrollLeft);
  const start = before > EDGE_TOLERANCE;
  const end = hidden - before > EDGE_TOLERANCE;
  if (start && end) return 'both';
  return start ? 'start' : end ? 'end' : null;
}

/** The `scrollLeft` change of one press on the scroll button of `side`: 80% of the visible width, 80 px at least. */
export function scrollStep(side: 'start' | 'end', clientWidth: number, direction: 'ltr' | 'rtl'): number {
  const step = Math.max(Math.round(clientWidth * 0.8), 80);
  return step * (side === 'end' ? 1 : -1) * (direction === 'rtl' ? -1 : 1);
}

/** The `scrollLeft` that shows all of `tab` in `list`, both as viewport boxes, or null when it shows already. */
export function revealScroll(list: { left: number; right: number }, tab: { left: number; right: number }, scrollLeft: number, space = REVEAL_SPACE): number | null {
  if (tab.left < list.left) return scrollLeft - (list.left - tab.left) - space;
  if (tab.right > list.right) return scrollLeft + (tab.right - list.right) + space;
  return null;
}

/** The fields of a wheel event that `wheelShift` reads. */
export interface WheelTurn {
  deltaX: number;
  deltaY: number;
  /** 0 pixels, 1 lines, 2 pages, as in `WheelEvent.deltaMode`. */
  deltaMode: number;
  ctrlKey: boolean;
}

/** The pixels of one wheel line. Browsers that report lines use about this height. */
const WHEEL_LINE = 16;

/**
 * The `scrollLeft` change of a vertical wheel turn over the list, or 0 to leave the turn to the page:
 * a list that cannot move that way, a sideways swipe and a pinch zoom (`ctrlKey`) stay with the browser.
 */
export function wheelShift(turn: WheelTurn, m: ScrollMetrics, direction: 'ltr' | 'rtl'): number {
  if (turn.ctrlKey || Math.abs(turn.deltaX) >= Math.abs(turn.deltaY)) return 0;
  const unit = turn.deltaMode === 1 ? WHEEL_LINE : turn.deltaMode === 2 ? m.clientWidth : 1;
  const forward = turn.deltaY > 0;
  const side = overflowSide(m);
  const free = side === 'both' || side === (forward ? 'end' : 'start');
  return free ? turn.deltaY * unit * (direction === 'rtl' ? -1 : 1) : 0;
}

/**
 * Calls `onChange` with the overflow side of `list` now, after each scroll and after each resize.
 * A resize calls `onResize` first, which can show the selected tab again. Returns the stop call.
 */
export function watchOverflow(list: HTMLElement, onChange: (side: TabOverflow | null) => void, onResize?: () => void): () => void {
  const measure = (): void => onChange(overflowSide(list));
  measure();
  list.addEventListener('scroll', measure, { passive: true });
  // Not passive: a turn that moves the list must not also scroll the page.
  const onWheel = (event: WheelEvent): void => {
    const shift = wheelShift(event, list, getComputedStyle(list).direction === 'rtl' ? 'rtl' : 'ltr');
    if (shift === 0) return;
    event.preventDefault();
    // Instant: a smooth scroll per wheel event lags behind a fast wheel.
    if (typeof list.scrollTo === 'function') list.scrollTo({ left: list.scrollLeft + shift, behavior: 'instant' });
    else list.scrollLeft += shift;
  };
  list.addEventListener('wheel', onWheel, { passive: false });
  const resized = (): void => {
    onResize?.();
    measure();
  };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : undefined;
  observer?.observe(list);
  return () => {
    list.removeEventListener('scroll', measure);
    list.removeEventListener('wheel', onWheel);
    observer?.disconnect();
  };
}

/** Scrolls `list` by one step towards `side`. */
export function scrollTabs(list: HTMLElement, side: 'start' | 'end'): void {
  const delta = scrollStep(side, list.clientWidth, getComputedStyle(list).direction === 'rtl' ? 'rtl' : 'ltr');
  if (typeof list.scrollBy === 'function') list.scrollBy({ left: delta });
  else list.scrollLeft += delta;
}

/** The box of `list` without the sides that fade over hidden tabs. */
function clearBox(list: HTMLElement): { left: number; right: number } {
  const { left, right } = list.getBoundingClientRect();
  const side = overflowSide(list);
  const start = side === 'start' || side === 'both' ? REVEAL_SPACE : 0;
  const end = side === 'end' || side === 'both' ? REVEAL_SPACE : 0;
  const rtl = getComputedStyle(list).direction === 'rtl';
  return { left: left + (rtl ? end : start), right: right - (rtl ? start : end) };
}

/** Scrolls `list`, and only `list`, so that all of `tab` shows clear of the fades. */
export function revealTab(list: HTMLElement, tab: HTMLElement): void {
  const next = revealScroll(clearBox(list), tab.getBoundingClientRect(), list.scrollLeft, 0);
  if (next !== null) list.scrollLeft = next;
}

/** Shows the selected tab of `list`. */
export function revealSelected(list: HTMLElement): void {
  const tab = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  if (tab) revealTab(list, tab);
}
