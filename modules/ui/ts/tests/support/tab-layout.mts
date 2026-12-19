// A laid-out tab list in jsdom. jsdom lays nothing out, so a test sets the sizes that a browser reads.
import { type Mock, vi } from 'vitest';

export interface ScrollLayout {
  scrollWidth: number;
  clientWidth: number;
  scrollLeft: number;
}

/** Gives the element the scroll sizes of `layout` and returns the record of its scrollBy calls. */
export function fakeScroll(el: HTMLElement, layout: ScrollLayout): Mock {
  for (const [key, value] of Object.entries(layout)) Object.defineProperty(el, key, { value, configurable: true, writable: true });
  const scrollBy = vi.fn();
  el.scrollBy = scrollBy as unknown as HTMLElement['scrollBy'];
  return scrollBy;
}

/** Places the element from `left` to `right` on the x axis of the viewport. */
export function place(el: Element, left: number, right: number): void {
  const box = { left, right, x: left, width: right - left, top: 0, bottom: 0, y: 0, height: 0 };
  el.getBoundingClientRect = () => ({ ...box, toJSON: () => box });
}
