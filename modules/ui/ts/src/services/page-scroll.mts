// The scroll of the page for the top bar and the scroll-to-top button. The page scrolls in the
// window or in an element of the app, so both read the scroller that holds them.
import { scrollMotion } from './motion.mts';
import { SCROLL_ROOT_ATTRIBUTE } from './scroll-lock.mts';

const SCROLLS = /^(auto|scroll|overlay)$/;

/** The nearest ancestor of `el` that scrolls down, then the marked scroll root, then the window. */
export function pageScroller(el: HTMLElement): HTMLElement | Window {
  const doc = el.ownerDocument;
  for (let up = el.parentElement; up !== null && up !== doc.body; up = up.parentElement) {
    if (SCROLLS.test(getComputedStyle(up).overflowY)) return up;
  }
  return doc.querySelector<HTMLElement>(`[${SCROLL_ROOT_ATTRIBUTE}]`) ?? doc.defaultView ?? window;
}

const topOf = (scroller: HTMLElement | Window): number => ('scrollY' in scroller ? scroller.scrollY : scroller.scrollTop);

/** Calls `onChange` when the scroll of `scroller` passes `px`, and once now. Returns the stop call. */
export function watchPassed(scroller: HTMLElement | Window, px: number, onChange: (passed: boolean) => void): () => void {
  let passed: boolean | undefined;
  const read = (): void => {
    const next = topOf(scroller) > px;
    if (next === passed) return;
    passed = next;
    onChange(next);
  };
  read();
  scroller.addEventListener('scroll', read, { passive: true });
  return () => scroller.removeEventListener('scroll', read);
}

/** Scrolls `scroller` to its start, at once under reduced motion. */
export function scrollToStart(scroller: HTMLElement | Window): void {
  scroller.scrollTo({ top: 0, behavior: scrollMotion() });
}
