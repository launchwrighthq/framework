// The heights of a DataGrid: `fill` takes the rest of the viewport, and a refetch holds the height
// of the last rows, so the page does not jump.
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

/** The space between a grid that fills the window and the edge of the window, in pixels. */
export const FILL_GAP = 24;
/** The least height of a grid that fills the window. Under it the page scrolls too. */
export const FILL_MIN = 360;
/** Under this window width the page scrolls, and `fill` does nothing: a phone has no room for a second scroll box. */
export const FILL_FROM_WIDTH = 640;

/** The height of a grid whose top edge is `top` pixels under the start of the page. Null: the grid keeps its own height. */
export function fillHeight(top: number, windowWidth: number, windowHeight: number): number | null {
  return windowWidth < FILL_FROM_WIDTH ? null : Math.max(FILL_MIN, Math.floor(windowHeight - top - FILL_GAP));
}

/** The height of the element of `ref` with `on`. It follows the window and the content above the element. */
export function useFillHeight(on: boolean): { ref: RefObject<HTMLDivElement | null>; height: number | null } {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || el === null) {
      setHeight(null);
      return undefined;
    }
    const read = (): void => setHeight(fillHeight(el.getBoundingClientRect().top + window.scrollY, window.innerWidth, window.innerHeight));
    read();
    window.addEventListener('resize', read);
    // The body grows and shrinks with the content above the grid, for example a card that loads.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(document.body);
    return () => {
      window.removeEventListener('resize', read);
      observer?.disconnect();
    };
  }, [on]);
  return { ref, height };
}

/** Holds the last height of the element of `ref` as its least height while `busy`. */
export function useHeldHeight(busy: boolean): { ref: RefObject<HTMLDivElement | null>; minHeight: number | undefined } {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(0);
  useLayoutEffect(() => {
    if (!busy && ref.current !== null) last.current = ref.current.offsetHeight;
  });
  return { ref, minHeight: busy && last.current > 0 ? last.current : undefined };
}
