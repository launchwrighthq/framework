// The check of a least viewport width in the browser, for a layout choice that changes the markup.
import type { ViewportWindow } from './live-facts.mts';

/** The width in CSS pixels from which a calendar shows two months and a date range filter opens a popover. */
export const TWO_MONTHS_FROM = 640;

/** Calls `onChange` with whether the viewport is at least `width` wide, now and on each change. */
export function watchMinWidth(win: ViewportWindow, width: number, onChange: (wide: boolean) => void): () => void {
  if (typeof win.matchMedia !== 'function') {
    onChange(win.innerWidth >= width);
    return () => undefined;
  }
  const query = win.matchMedia(`(min-width: ${width}px)`);
  const read = (): void => onChange(query.matches);
  query.addEventListener('change', read);
  read();
  return () => query.removeEventListener('change', read);
}
