// The DOM reads of the menu that both kits share.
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
