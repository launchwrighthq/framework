// The snap row of both kits: the sides with hidden items and the page step of the rail pager.
import { bindDragScroll } from './gestures/drag-scroll.mts';
import { overflowSide, type TabOverflow } from './tab-scroll.mts';

/** Calls `onChange` with the side of `row` that hides items, now and after each scroll and resize. Returns the stop call. */
function watchRow(row: HTMLElement, onChange: (side: TabOverflow | null) => void): () => void {
  const measure = (): void => onChange(overflowSide(row));
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
  const observe = (): void => {
    sizes?.disconnect();
    sizes?.observe(row);
    for (const child of row.children) sizes?.observe(child);
    measure();
  };
  observe();
  row.addEventListener('scroll', measure, { passive: true });
  // Items that load later change the overflow and no size of the row.
  const items = typeof MutationObserver === 'function' ? new MutationObserver(observe) : undefined;
  items?.observe(row, { childList: true });
  return () => {
    row.removeEventListener('scroll', measure);
    sizes?.disconnect();
    items?.disconnect();
  };
}

/** The `scrollLeft` that puts the item nearest to `left` on its snap point, or `left` for a row with no snap. */
export function restOf(row: HTMLElement, left: number): number {
  const box = row.getBoundingClientRect();
  const style = getComputedStyle(row);
  const rtl = style.direction === 'rtl';
  const pad = Number.parseFloat(rtl ? style.paddingRight : style.paddingLeft) || 0;
  const stops = [...row.children].flatMap((child) => {
    const align = getComputedStyle(child).scrollSnapAlign;
    const item = child.getBoundingClientRect();
    if (align.startsWith('center')) return [row.scrollLeft + (item.left + item.right - box.left - box.right) / 2];
    if (!align.startsWith('start')) return [];
    return [row.scrollLeft + (rtl ? item.right - box.right + pad : item.left - box.left - pad)];
  });
  // The last items cannot reach the start of the row, so their stop is the end of the scroll.
  const hidden = Math.max(0, row.scrollWidth - row.clientWidth);
  const inRange = (stop: number): number => Math.min(Math.max(stop, rtl ? -hidden : 0), rtl ? 0 : hidden);
  return stops.map(inRange).reduce((best, stop) => (Math.abs(stop - left) < Math.abs(best - left) ? stop : best), inRange(stops[0] ?? left));
}

/** Follows the overflow of `row` and lets the mouse drag it. Returns the stop call. */
export function bindRow(row: HTMLElement, onChange: (side: TabOverflow | null) => void): () => void {
  const unwatch = watchRow(row, onChange);
  const undrag = bindDragScroll(row, { snapTo: (left) => restOf(row, left) });
  return () => {
    unwatch();
    undrag();
  };
}

/** The pixels of one page: the whole items that fit in `width`, one at least. `pitch` is an item with its gap. */
export function rowPage(width: number, item: number, pitch: number): number {
  if (item <= 0 || pitch <= 0) return width;
  return Math.max(1, Math.floor((width + pitch - item) / pitch)) * pitch;
}

/** Scrolls `row` by one page towards `side`. The CSS of the row says if the scroll is smooth. */
export function pageRow(row: HTMLElement, side: 'start' | 'end'): void {
  const [first, second] = row.children;
  const item = first?.getBoundingClientRect();
  const next = second?.getBoundingClientRect();
  const pitch = item && next ? Math.abs(next.left - item.left) : 0;
  const style = getComputedStyle(row);
  const width = row.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0);
  const sign = (side === 'end' ? 1 : -1) * (style.direction === 'rtl' ? -1 : 1);
  row.scrollBy({ left: rowPage(width, item?.width ?? 0, pitch) * sign });
}
