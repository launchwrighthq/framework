// The scroll of the sidebar nav. The nav scrolls between the brand row and the operator footer, in
// full and in rail mode. In rail mode a tooltip or a parent menu is fixed to the viewport, so the
// scroll box does not cut it. It reads the place of its entry from two variables on the entry.

/** The space between the lit entry and the edge of the nav after a scroll, in CSS pixels. */
const LIT_SPACE = 16;
const LIT = '[aria-current="page"], [data-active="true"]';

/** Writes the viewport top and middle of the entry, for the fixed tooltip or menu inside it. */
export function placeEntry(entry: HTMLElement): void {
  const box = entry.getBoundingClientRect();
  entry.style.setProperty('--lw-console-pop-top', `${box.top}px`);
  entry.style.setProperty('--lw-console-pop-middle', `${box.top + box.height / 2}px`);
}

/** Places the entry (`li`) that holds the event target. An item of a parent menu places its parent. Returns that entry, or null outside one. */
export function placeEntryOf(target: EventTarget | null): HTMLElement | null {
  const entry = target instanceof Element ? target.closest<HTMLElement>('li:not([role="none"])') : null;
  if (entry !== null) placeEntry(entry);
  return entry;
}

/** Scrolls the nav the least that shows the lit entry. A nav with no lit entry stays. */
export function showLitEntry(nav: HTMLElement): void {
  const item = nav.querySelector<HTMLElement>(LIT);
  if (item === null) return;
  const view = nav.getBoundingClientRect();
  const entry = item.getBoundingClientRect();
  if (entry.bottom > view.bottom) nav.scrollTop += entry.bottom - view.bottom + LIT_SPACE;
  else if (entry.top < view.top) nav.scrollTop -= view.top - entry.top + LIT_SPACE;
}
