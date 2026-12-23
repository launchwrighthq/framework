// Reads the rows of a menu from its markup. The document is the source: a page can change a row
// between two opens, and the machine then sees the new row.
import type { MenuEntryOf, MenuRowOf } from '../../services/menu-entries.mts';
import { type MenuPath, menuPathKey } from '../../services/machines/menu.mts';
import { icon } from './icons.mts';
import { classesOf, KitMarkupError } from './markup.mts';
import { h, patch, render, setAttributes } from './view.mts';

const k = classesOf('menu');

/** A row and where it stands. */
export interface MenuDomRow {
  element: HTMLElement;
  path: MenuPath;
  /** The menu that the row opens beside it. */
  sub: HTMLElement | null;
}

export type Activate = (row: HTMLElement) => void;

/** The `<li>` elements of one level in document order, with the ones of a group after the group itself. */
function levelItems(list: Element): HTMLElement[] {
  return [...list.children].flatMap((item) => {
    if (!(item instanceof HTMLElement)) return [];
    const group = item.querySelector(':scope > .lw-menu__group');
    return group === null ? [item] : [item, ...levelItems(group)];
  });
}

const isSeparator = (item: Element): boolean => item.matches('.lw-menu__separator');
const isGroup = (item: Element): boolean => item.querySelector(':scope > .lw-menu__group') !== null;

function rowOf(item: Element): HTMLElement {
  const row = item.querySelector<HTMLElement>(':scope > .lw-menu__item, :scope > .lw-tooltip > .lw-menu__item');
  if (row === null) throw new KitMarkupError(item, 'the row needs a .lw-menu__item, a .lw-menu__group or the class lw-menu__separator');
  return row;
}

const subOf = (item: Element): HTMLElement | null => item.querySelector<HTMLElement>(':scope > .lw-menu__list');

/** Every row of `list` and of its sub-menus. */
export function menuRows(list: Element, at: MenuPath = []): MenuDomRow[] {
  return levelItems(list).flatMap((item, index) => {
    if (isSeparator(item) || isGroup(item)) return [];
    const path = [...at, index];
    const sub = subOf(item);
    return [{ element: rowOf(item), path, sub }, ...(sub === null ? [] : menuRows(sub, path))];
  });
}

/** Marks a check row, or one radio row of its level. */
function mark(row: HTMLElement, checked: boolean): void {
  row.setAttribute('aria-checked', String(checked));
  const holder = row.querySelector('.lw-menu__mark');
  const drawn = row.getAttribute('role') === 'menuitemradio' ? h('span', { class: k('dot') }) : icon('check');
  if (holder !== null) patch(holder, [checked ? drawn : null]);
}

function pickRadio(row: HTMLElement): void {
  const level = row.closest('.lw-menu__group, .lw-menu__list');
  for (const item of level === null ? [] : levelItems(level)) {
    if (isSeparator(item) || isGroup(item)) continue;
    const other = rowOf(item);
    if (other.getAttribute('role') === 'menuitemradio') mark(other, other === row);
  }
}

/** The entry of the machine for one row. */
function entryOf(item: Element, activate: Activate): MenuRowOf<unknown> {
  const row = rowOf(item);
  const sub = subOf(item);
  const role = row.getAttribute('role');
  const off = row.hasAttribute('disabled') || row.getAttribute('aria-disabled') === 'true';
  const reason = row.parentElement?.querySelector(':scope > .lw-tooltip__bubble')?.textContent ?? undefined;
  const base = { id: '', label: null, disabled: off && !reason, unavailable: off ? reason : undefined };
  if (sub !== null) return { ...base, kind: 'sub', items: menuEntries(sub, activate) };
  const checked = row.getAttribute('aria-checked') === 'true';
  if (role === 'menuitemcheckbox') {
    return {
      ...base,
      kind: 'check',
      checked,
      onChange: (next) => {
        mark(row, next);
        activate(row);
      },
    };
  }
  if (role === 'menuitemradio') {
    return {
      ...base,
      kind: 'radio',
      checked,
      onSelect: () => {
        pickRadio(row);
        activate(row);
      },
    };
  }
  return { ...base, onSelect: () => activate(row) };
}

/** The entries of one level, for the machine. */
export function menuEntries(list: Element, activate: Activate): Array<MenuEntryOf<unknown>> {
  return levelItems(list).map((item) => {
    if (isSeparator(item)) return { kind: 'separator' };
    return isGroup(item) ? { kind: 'group', label: null } : entryOf(item, activate);
  });
}

/** Gives a label its group: the name of a group is the text over its rows. */
function linkGroups(list: Element, base: string): void {
  list.querySelectorAll('.lw-menu__group').forEach((group, index) => {
    const label = group.parentElement?.querySelector(':scope > .lw-menu__group-label');
    if (label) label.id ||= `${base}-label-${index}`;
    setAttributes(group, { role: 'group', 'aria-labelledby': label?.id });
  });
  for (const item of list.querySelectorAll('li')) item.setAttribute('role', isSeparator(item) ? 'separator' : 'none');
}

/** Writes the roles, the ids and the drawn marks that the markup can leave out. */
export function linkRows(list: Element, base: string): MenuDomRow[] {
  const rows = menuRows(list);
  linkGroups(list, base);
  for (const { element, path, sub } of rows) {
    const key = menuPathKey(path);
    element.id ||= `${base}-${key}`;
    setAttributes(element, { role: element.getAttribute('role') ?? 'menuitem', 'data-path': key, tabindex: -1, 'aria-haspopup': sub === null ? undefined : 'menu' });
    const shortcut = element.querySelector('.lw-menu__shortcut')?.textContent;
    if (shortcut) element.setAttribute('aria-keyshortcuts', shortcut);
    if (element.hasAttribute('aria-checked')) {
      if (element.querySelector('.lw-menu__mark') === null) element.prepend(render(h('span', { class: k('mark'), 'aria-hidden': 'true' })));
      mark(element, element.getAttribute('aria-checked') === 'true');
    }
    if (sub === null) continue;
    setAttributes(sub, { role: 'menu', 'aria-labelledby': element.id });
    if (element.querySelector('.lw-menu__chevron') === null) element.append(render(h('span', { class: k('chevron'), 'aria-hidden': 'true' }, [icon('chevron-right')])));
  }
  return rows;
}
