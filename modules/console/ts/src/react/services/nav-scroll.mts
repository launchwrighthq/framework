// The scroll of the sidebar nav. The nav scrolls between the brand row and the operator footer, in
// full and in rail mode.

/** The space between the lit entry and the edge of the nav after a scroll, in CSS pixels. */
const LIT_SPACE = 16;
const LIT = '[aria-current="page"], [data-active="true"]';

/** Scrolls the nav the least that shows the lit entry. A nav with no lit entry stays. */
export function showLitEntry(nav: HTMLElement): void {
  const item = nav.querySelector<HTMLElement>(LIT);
  if (item === null) return;
  const view = nav.getBoundingClientRect();
  const entry = item.getBoundingClientRect();
  if (entry.bottom > view.bottom) nav.scrollTop += entry.bottom - view.bottom + LIT_SPACE;
  else if (entry.top < view.top) nav.scrollTop -= view.top - entry.top + LIT_SPACE;
}
