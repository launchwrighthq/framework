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
export function revealScroll(list: { left: number; right: number }, tab: { left: number; right: number }, scrollLeft: number): number | null {
  if (tab.left < list.left) return scrollLeft - (list.left - tab.left) - REVEAL_SPACE;
  if (tab.right > list.right) return scrollLeft + (tab.right - list.right) + REVEAL_SPACE;
  return null;
}

/** Calls `onChange` with the overflow side of `list` now, after each scroll and after each resize. Returns the stop call. */
export function watchOverflow(list: HTMLElement, onChange: (side: TabOverflow | null) => void): () => void {
  const measure = (): void => onChange(overflowSide(list));
  measure();
  list.addEventListener('scroll', measure, { passive: true });
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
  observer?.observe(list);
  return () => {
    list.removeEventListener('scroll', measure);
    observer?.disconnect();
  };
}

/** Scrolls `list` by one step towards `side`. */
export function scrollTabs(list: HTMLElement, side: 'start' | 'end'): void {
  const delta = scrollStep(side, list.clientWidth, getComputedStyle(list).direction === 'rtl' ? 'rtl' : 'ltr');
  if (typeof list.scrollBy === 'function') list.scrollBy({ left: delta });
  else list.scrollLeft += delta;
}

/** Scrolls `list`, and only `list`, so that all of `tab` shows. */
export function revealTab(list: HTMLElement, tab: HTMLElement): void {
  const next = revealScroll(list.getBoundingClientRect(), tab.getBoundingClientRect(), list.scrollLeft);
  if (next !== null) list.scrollLeft = next;
}
