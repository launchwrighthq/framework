// The DOM reads of the menu that both kits share.
import type { GesturePoint } from './gestures/axis-lock.mts';
import { bindLongPress } from './gestures/long-press.mts';
import { type MenuPath, menuPathKey } from './machines/menu.mts';
import type { PlacementOptions } from './placement.mts';

/** From the edge of a row to 2 px past the edge of its menu, which has a 4 px padding and a 1 px border. */
const SUB_GAP = 7;
/** From the edge of a row to 6 px past the edge of its menu, for the tooltip of an unavailable row. */
export const MENU_TIP_GAP = 11;

/** The label text of the row at `path`, for the type-ahead. */
export function menuRowText(list: Element | null | undefined, path: MenuPath): string {
  return list?.querySelector(`[data-path="${menuPathKey(path)}"] [data-label]`)?.textContent ?? '';
}

/** The path of the row at `target`. Null when `target` is no row. */
export function menuRowPath(target: EventTarget | null): MenuPath | null {
  const key = target instanceof HTMLElement ? target.dataset['path'] : undefined;
  return key === undefined ? null : key.split('.').map(Number);
}

/**
 * Calls `open` with the point of a right click, of the menu key and of a long press on `area`, in
 * place of the menu of the browser. Android sends a `contextmenu` event for a long press too, so
 * `open` can come twice for one press. Returns the stop call.
 */
export function bindContextMenu(area: HTMLElement, open: (point: GesturePoint) => void): () => void {
  const onContextMenu = (event: MouseEvent): void => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    open({ x: event.clientX, y: event.clientY });
  };
  area.addEventListener('contextmenu', onContextMenu);
  const stop = bindLongPress(area, open);
  return () => {
    stop();
    area.removeEventListener('contextmenu', onContextMenu);
  };
}

/** Focuses a row. A pointer move keeps the scroll position, or the next row slides under the pointer. */
export function focusMenuRow(row: HTMLElement | null | undefined, { pointer }: { pointer: boolean }): void {
  if (row && row.ownerDocument.activeElement !== row) row.focus({ preventScroll: pointer });
}

/** The place of a sub-menu: beside its row, with the first row of the sub-menu on the line of that row. */
export function subMenuPlacement(list: HTMLElement): PlacementOptions {
  const first = list.querySelector('[data-path]');
  const drop = first === null ? 0 : first.getBoundingClientRect().top - list.getBoundingClientRect().top;
  return { side: 'right', align: 'start', gap: SUB_GAP, alignOffset: -drop };
}
