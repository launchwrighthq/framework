/** @jsxImportSource react */
import { type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useRef } from 'react';
import Check from 'lucide-react/icons/check';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { applyKey } from '../../services/machines/machine.mts';
import { menuExpanded, menuFocusKey, MenuMachine, type MenuPath, menuPathKey } from '../../services/machines/menu.mts';
import type { GesturePoint } from '../../services/gestures/axis-lock.mts';
import { bindContextMenu, focusMenuRow, MENU_TIP_GAP, menuRowPath, menuRowText, subMenuPlacement } from '../../services/menu-dom.mts';
import {
  menuBlocks,
  menuChecked,
  type MenuCheckOf,
  type MenuEntryOf,
  type MenuGroupOf,
  type MenuItemOf,
  type MenuPlacedRow,
  type MenuRadioOf,
  menuRole,
  type MenuRowOf,
  type MenuSubOf,
} from '../../services/menu-entries.mts';
import { type PlacementAlign, type PlacementSide, placePanel, pointAnchor } from '../../services/placement.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import { Tooltip, type TooltipTriggerProps } from './tooltip.tsx';
import '../../services/kit-css/menu.css';

export type MenuItem = MenuItemOf<ReactNode>;
export type MenuCheckItem = MenuCheckOf<ReactNode>;
export type MenuRadioItem = MenuRadioOf<ReactNode>;
export type MenuSubItem = MenuSubOf<ReactNode>;
export type MenuGroupLabel = MenuGroupOf<ReactNode>;
export type MenuEntry = MenuEntryOf<ReactNode>;

export interface MenuProps {
  /** The trigger button's content. With `children`, a text that names the menu. */
  label: ReactNode;
  /** The area of a context menu. A right click, the menu key and a long press on it open the menu at that point, and no trigger button shows. */
  children?: ReactNode;
  /** The rows, group labels and separators, in order. */
  items: readonly MenuEntry[];
  /** The side of the trigger to try first. The menu flips when the side has no room. Default `bottom`. */
  side?: PlacementSide | undefined;
  /** The edge of the trigger that the menu lines up with. Default `start`. */
  align?: PlacementAlign | undefined;
  className?: string;
}

/** What each level of an open menu shares. */
interface MenuParts {
  m: MenuMachine;
  k: ReturnType<typeof useKitClass<'menu'>>;
  /** The id of the menu, which prefixes the id of each row. */
  base: string;
}

/** The entries of one level. `at` is the path of the row that opens it, empty for the first level. */
function MenuEntries({ items, at, parts }: { items: readonly MenuEntry[]; at: MenuPath; parts: MenuParts }): ReactNode {
  const { k, base } = parts;
  const row = (placed: MenuPlacedRow<ReactNode>): ReactNode => <MenuRow key={placed.entry.id} entry={placed.entry} path={[...at, placed.index]} parts={parts} />;
  return menuBlocks(items).map((block) => {
    if (block.kind === 'row') return row(block.row);
    if (block.kind === 'separator') return <li key={`separator-${block.index}`} role="separator" className={k('separator')} />;
    const label = `${base}-label-${menuPathKey([...at, block.index])}`;
    return (
      <li key={`group-${block.index}`} role="none">
        <div id={label} className={k('group-label')}>
          {block.label}
        </div>
        <ul role="group" aria-labelledby={label} className={k('group')}>
          {block.rows.map(row)}
        </ul>
      </li>
    );
  });
}

/** What stands in a row: the mark, the icon, the label, the key hint and the arrow of a sub-menu. */
function RowContent({ entry, k }: { entry: MenuRowOf<ReactNode>; k: MenuParts['k'] }): ReactNode {
  const checked = menuChecked(entry);
  return (
    <>
      {checked === undefined ? null : (
        <span className={k('mark')} aria-hidden="true">
          {checked ? entry.kind === 'check' ? <Check /> : <span className={k('dot')} /> : null}
        </span>
      )}
      {entry.icon ? (
        <span className={k('icon')} aria-hidden="true">
          {entry.icon}
        </span>
      ) : null}
      <span className={k('label')} data-label="">
        {entry.label}
      </span>
      {entry.shortcut ? (
        <span className={k('shortcut')} aria-hidden="true">
          {entry.shortcut}
        </span>
      ) : null}
      {entry.kind === 'sub' ? (
        <span className={k('chevron')} aria-hidden="true">
          <ChevronRight />
        </span>
      ) : null}
    </>
  );
}

function MenuRow({ entry, path, parts }: { entry: MenuRowOf<ReactNode>; path: MenuPath; parts: MenuParts }): ReactNode {
  const { m, k, base } = parts;
  const button = useRef<HTMLButtonElement>(null);
  const key = menuPathKey(path);
  const focused = menuFocusKey(m.state()) === key;
  const { pointer } = m.state();
  const expanded = entry.kind === 'sub' && menuExpanded(m.state(), key);
  useEffect(() => {
    if (focused) focusMenuRow(button.current, { pointer });
  }, [focused, pointer]);

  const draw = (tip?: TooltipTriggerProps): ReactNode => (
    <button
      {...tip}
      ref={button}
      type="button"
      role={menuRole(entry)}
      id={`${base}-${key}`}
      data-path={key}
      tabIndex={-1}
      aria-disabled={entry.disabled || entry.unavailable ? 'true' : undefined}
      aria-checked={menuChecked(entry)}
      aria-haspopup={entry.kind === 'sub' ? 'menu' : undefined}
      aria-expanded={entry.kind === 'sub' ? expanded : undefined}
      aria-keyshortcuts={entry.shortcut}
      className={k('item', entry.tone)}
      onClick={() => m.choose(path, 'click')}
      onPointerMove={(event) => {
        if (event.pointerType !== 'touch') m.hover(path);
      }}
    >
      <RowContent entry={entry} k={k} />
    </button>
  );
  return (
    <li role="none">
      {entry.unavailable ? (
        <Tooltip content={entry.unavailable} side="right" gap={MENU_TIP_GAP}>
          {draw}
        </Tooltip>
      ) : (
        draw()
      )}
      {expanded ? <SubMenu items={entry.items} path={path} parts={parts} /> : null}
    </li>
  );
}

function SubMenu({ items, path, parts }: { items: readonly MenuEntry[]; path: MenuPath; parts: MenuParts }): ReactNode {
  const { m, k, base } = parts;
  const list = useRef<HTMLUListElement>(null);
  const opener = `${base}-${menuPathKey(path)}`;
  useLayoutEffect(() => {
    const row = document.getElementById(opener);
    return row && list.current ? placePanel(row, list.current, subMenuPlacement(list.current)) : undefined;
  }, [opener]);
  return (
    <ul ref={list} role="menu" aria-labelledby={opener} className={k('list')} onPointerEnter={m.hold} onPointerLeave={m.hold}>
      <MenuEntries items={items} at={path} parts={parts} />
    </ul>
  );
}

/** Where a context menu opened, and the element that takes the focus back. */
interface ContextOpening {
  area: HTMLElement | null;
  point: GesturePoint | null;
  returnTo: HTMLElement | null;
}

/** Opens the menu at the point of a right click or a long press on the area. */
function useContextOpening(context: RefObject<ContextOpening>, m: MenuMachine, isContext: boolean): void {
  useEffect(() => {
    const { area } = context.current;
    if (!isContext || area === null) return undefined;
    return bindContextMenu(area, (point) => {
      if (m.state().open) return;
      const { activeElement } = document;
      Object.assign(context.current, { point, returnTo: activeElement instanceof HTMLElement ? activeElement : null });
      m.openAt('Home');
    });
  }, [context, m, isContext]);
}

/**
 * A menu button. Enter, Space and ArrowDown open the menu on the first row, ArrowUp on the last.
 * In the menu the arrow keys, Home, End and typed letters move, Enter and Space choose, ArrowRight
 * opens a sub-menu, Escape closes one level and gives the focus back, and Tab closes the menu. The
 * open list shows in the top layer at the trigger. With `children` it is the context menu of them.
 */
export function Menu({ label, items, side, align, className, children }: MenuProps): ReactNode {
  const k = useKitClass('menu');
  const base = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const context = useRef<ContextOpening>({ area: null, point: null, returnTo: null });
  const isContext = children !== undefined;
  const refocus = (): void => (trigger.current ?? context.current.returnTo)?.focus({ preventScroll: true });
  const m = useKitMachine(items, (p) => new MenuMachine(p, refocus, (path) => menuRowText(list.current, path)));
  const { open } = m.state();

  // A layout effect, so the list is in the top layer before the focus effect of a row moves into it.
  useLayoutEffect(
    () => {
      const { area, point } = context.current;
      const anchor = trigger.current ?? (area && point ? pointAnchor(area, point) : null);
      return open && anchor && list.current ? placePanel(anchor, list.current, { side, align }) : undefined;
    },
    [open, side, align],
  );
  useContextOpening(context, m, isContext);
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const own = isContext ? list.current : root.current;
      if (own && event.target instanceof Node && !own.contains(event.target)) m.close(false);
    };
    // The list handles Escape when a row has the focus. With every row disabled no row takes it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) m.close(true);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, m, isContext]);

  return (
    <div ref={root} className={cx(k('root', isContext && 'context'), className)}>
      {isContext ? (
        <div ref={(el) => void (context.current.area = el)} className={k('area')}>
          {children}
        </div>
      ) : (
        <button
          ref={trigger}
          type="button"
          id={`${base}-trigger`}
          className={k('trigger')}
          aria-haspopup="menu"
          aria-expanded={open ? 'true' : 'false'}
          aria-controls={`${base}-menu`}
          onClick={() => m.toggle()}
          onKeyDown={(event) => applyKey(event, m.triggerKey(event.key))}
        >
          {label}
        </button>
      )}
      <ul
        ref={list}
        role="menu"
        id={`${base}-menu`}
        aria-labelledby={isContext ? undefined : `${base}-trigger`}
        aria-label={isContext && typeof label === 'string' ? label : undefined}
        className={k('list')}
        hidden={!open}
        onPointerLeave={m.hold}
        onFocus={(event) => m.focusAt(menuRowPath(event.target))}
        onKeyDown={(event) => applyKey(event, m.listKey(event))}
      >
        <MenuEntries items={items} at={[]} parts={{ m, k, base }} />
      </ul>
    </div>
  );
}
