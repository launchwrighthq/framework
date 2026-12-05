// Stops the page scroller behind a modal overlay. It needs the DOM, so only the kits import it.
// The lock is reference counted: when one sheet opens another, two holders are live for a moment,
// and the page stays still until the last holder releases.

/** The attribute that marks the element that scrolls the page. Without one, the root element scrolls. */
export const SCROLL_ROOT_ATTRIBUTE = 'data-lw-scroll-root';

let depth = 0;
let locked: HTMLElement | null = null;
let previous = '';

function scroller(doc: Document): HTMLElement {
  return doc.querySelector<HTMLElement>(`[${SCROLL_ROOT_ATTRIBUTE}]`) ?? doc.documentElement;
}

/**
 * Sets `overflow-y: hidden` on the page scroller and returns the release of this holder. The last
 * release puts back the exact inline value it found, on the element it locked. Only the y axis
 * changes, and no scroll offset is read or written. A second call of one release does nothing.
 */
export function lockScroll(doc: Document = document): () => void {
  if (depth === 0) {
    locked = scroller(doc);
    previous = locked.style.overflowY;
    locked.style.overflowY = 'hidden';
  }
  depth += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    depth -= 1;
    if (depth > 0) return;
    depth = 0;
    if (locked) locked.style.overflowY = previous;
    locked = null;
    previous = '';
  };
}

/** True while one or more holders keep the page still. */
export function isScrollLocked(): boolean {
  return depth > 0;
}
