// The DOM work of an open option list that both kits share.

/** Sets the value of a native select as a choice of the user does: `input` and `change` fire only when it changes. */
export function pickNative(select: HTMLSelectElement, value: string): void {
  if (select.value === value) return;
  select.value = value;
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Scrolls `list`, and only `list`, so that all of `row` shows. With `top` the list goes to its start, so the heading of the first row shows too. */
export function revealRow(list: HTMLElement, row: HTMLElement | null, { top }: { top: boolean }): void {
  if (row === null) return;
  if (top) {
    list.scrollTop = 0;
    return;
  }
  const box = list.getBoundingClientRect();
  const at = row.getBoundingClientRect();
  if (at.top < box.top) list.scrollTop -= box.top - at.top;
  else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom;
}

/** A row with a note and a part of the loading row, so the next page loads before the last row shows whole. */
const END_SLACK_PX = 72;

/** True when the end of `list` shows or nearly shows. A list without a layout is never at its end. */
export function atListEnd(list: HTMLElement): boolean {
  return list.clientHeight > 0 && list.scrollHeight - list.scrollTop - list.clientHeight < END_SLACK_PX;
}

/** Calls `close` on a pointer press outside `root`. Returns the stop call. */
export function onPressOutside(root: Element, close: () => void): () => void {
  const press = (event: Event): void => {
    if (event.target instanceof Node && !root.contains(event.target)) close();
  };
  document.addEventListener('pointerdown', press);
  return () => document.removeEventListener('pointerdown', press);
}

/** Keeps the focus where it is on a press inside an option list, except on a text field in it. */
export function keepFocus(event: { target: EventTarget | null; preventDefault(): void }): void {
  if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
}
