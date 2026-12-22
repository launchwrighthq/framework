// `data-lw="menu"`: a trigger button and a list of rows. A row is a button or a link, and choosing it
// with a key presses it, so a submit button, a link and a click handler of the page work.
import { applyKey } from '../../services/machines/machine.mts';
import { menuExpanded, menuFocusKey, MenuMachine, menuPathKey } from '../../services/machines/menu.mts';
import { focusMenuRow, menuRowPath, subMenuPlacement } from '../../services/menu-dom.mts';
import { type PlacementOptions, placePanel } from '../../services/placement.mts';
import { ALIGNS, type Binder, choice, idOf, part, SIDES, uniqueId } from './markup.mts';
import { linkRows, type MenuDomRow, menuEntries } from './menu-rows.mts';
import { bindTooltip } from './tooltip.mts';
import { setAttributes } from './view.mts';

/** The detail of `lw:select`: the `data-lw-value` of the row, and the new state of a check or radio row. */
export interface MenuSelect {
  value: string | null;
  checked: boolean | null;
}

/** The open lists of one menu, each with the call that takes it out of the top layer. */
class OpenLists {
  private readonly open = new Map<HTMLElement, () => void>();

  show(list: HTMLElement, anchor: Element, placement: () => PlacementOptions): void {
    if (this.open.has(list)) return;
    list.hidden = false;
    this.open.set(list, placePanel(anchor, list, placement()));
  }

  hide(list: HTMLElement): void {
    this.open.get(list)?.();
    this.open.delete(list);
    list.hidden = true;
  }
}

function announce(row: HTMLElement): void {
  const checked = row.getAttribute('aria-checked');
  const detail: MenuSelect = { value: row.dataset['lwValue'] ?? null, checked: checked === null ? null : checked === 'true' };
  row.dispatchEvent(new CustomEvent('lw:select', { bubbles: true, detail }));
}

const labelOf = (row: HTMLElement | undefined): string => (row?.querySelector('.lw-menu__label') ?? row)?.textContent ?? '';

/** The listeners of the whole list. Each one finds its row, so a row that comes later works too. */
function listenList(list: HTMLElement, m: MenuMachine, press: (row: HTMLElement) => void, signal: AbortSignal): void {
  const rowAt = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>('[data-path]') : null);
  list.addEventListener('focusin', (event) => m.focusAt(menuRowPath(event.target)), { signal });
  list.addEventListener('keydown', (event) => applyKey(event, m.listKey(event)), { signal });
  list.addEventListener(
    'click',
    (event) => {
      const row = rowAt(event.target);
      if (row === null) return;
      if (row.getAttribute('aria-disabled') === 'true') event.preventDefault();
      press(row);
    },
    { signal },
  );
  list.addEventListener(
    'pointermove',
    (event) => {
      const path = menuRowPath(rowAt(event.target));
      if (path !== null && event.pointerType !== 'touch') m.hover(path);
    },
    { signal },
  );
  // The two events do not bubble, so the capture phase brings the ones of the sub-menus.
  const isList = (target: EventTarget | null): boolean => target instanceof Element && target.matches('.lw-menu__list');
  list.addEventListener('pointerleave', (event) => isList(event.target) && m.hold(), { capture: true, signal });
  list.addEventListener('pointerenter', (event) => event.target !== list && isList(event.target) && m.hold(), { capture: true, signal });
}

/** What an open menu hears from the page: a press outside, and Escape when no row has the focus. */
function listenPage(root: Element, m: MenuMachine): () => void {
  const onPointerDown = (event: Event): void => {
    if (event.target instanceof Node && !root.contains(event.target)) m.close(false);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !event.defaultPrevented) m.close(true);
  };
  document.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('keydown', onKeyDown);
  return () => {
    document.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('keydown', onKeyDown);
  };
}

export const bindMenu: Binder = (root, context) => {
  const trigger = part(root, '.lw-menu__trigger');
  const list = part(root, '.lw-menu__list');
  const placement = { side: choice(root, 'side', SIDES), align: choice(root, 'align', ALIGNS) };
  const base = uniqueId();
  const lists = new OpenLists();
  let rows: MenuDomRow[] = [];
  let unlisten: (() => void) | null = null;
  /** True while a click runs: of the reader, or of `activate` after a key. */
  let clicking = false;

  const activate = (row: HTMLElement): void => {
    if (!clicking) {
      clicking = true;
      row.click();
      clicking = false;
    }
    announce(row);
  };
  const rowAt = (key: string): HTMLElement | undefined => rows.find(({ path }) => menuPathKey(path) === key)?.element;
  const m = new MenuMachine(() => menuEntries(list, activate), () => trigger.focus(), (path) => labelOf(rowAt(menuPathKey(path))));
  const press = (row: HTMLElement): void => {
    const path = menuRowPath(row);
    if (clicking || path === null) return;
    clicking = true;
    m.choose(path, 'click');
    clicking = false;
  };

  const draw = (): void => {
    const { open, pointer } = m.state();
    trigger.setAttribute('aria-expanded', String(open));
    if (open && unlisten === null) {
      rows = linkRows(list, base);
      unlisten = listenPage(root, m);
      lists.show(list, trigger, () => placement);
    }
    for (const { element, path, sub } of rows) {
      if (sub === null) continue;
      const expanded = open && menuExpanded(m.state(), menuPathKey(path));
      element.setAttribute('aria-expanded', String(expanded));
      if (expanded) lists.show(sub, element, () => subMenuPlacement(sub));
      else lists.hide(sub);
    }
    if (open) focusMenuRow(rowAt(menuFocusKey(m.state())), { pointer });
    else {
      unlisten?.();
      unlisten = null;
      lists.hide(list);
    }
  };

  rows = linkRows(list, base);
  setAttributes(trigger, { 'aria-haspopup': 'menu', 'aria-controls': idOf(list, `${base}-menu`) });
  setAttributes(list, { role: 'menu', 'aria-labelledby': idOf(trigger, `${base}-trigger`) });
  draw();
  const tips = [...list.querySelectorAll<HTMLElement>('.lw-tooltip:not([data-lw])')].map((tip) => bindTooltip(tip, context));
  const unsubscribe = m.subscribe(draw);
  const off = new AbortController();
  trigger.addEventListener('click', () => m.toggle(), { signal: off.signal });
  trigger.addEventListener('keydown', (event) => applyKey(event, m.triggerKey(event.key)), { signal: off.signal });
  listenList(list, m, press, off.signal);
  return () => {
    m.close(false);
    unsubscribe();
    off.abort();
    for (const stop of tips) stop();
  };
};
