/** @jsxImportSource solid-js */
import Check from 'lucide-solid/icons/check';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { type Accessor, createEffect, createMemo, createUniqueId, Index, type JSX, onCleanup, onMount, Show } from 'solid-js';
import { applyKey } from '../../services/machines/machine.mts';
import { menuExpanded, menuFocusKey, MenuMachine, type MenuPath, menuPathKey, type MenuState } from '../../services/machines/menu.mts';
import type { GesturePoint } from '../../services/gestures/axis-lock.mts';
import { bindContextMenu, focusMenuRow, MENU_TIP_GAP, menuRowPath, menuRowText, subMenuPlacement } from '../../services/menu-dom.mts';
import {
  type MenuBlock,
  menuBlocks,
  menuChecked,
  type MenuCheckOf,
  type MenuEntryOf,
  type MenuGroupOf,
  type MenuItemOf,
  type MenuRadioOf,
  menuRole,
  type MenuRowOf,
  type MenuSubOf,
} from '../../services/menu-entries.mts';
import { type PlacementAlign, type PlacementSide, placePanel, pointAnchor } from '../../services/placement.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import { Tooltip, type TooltipTriggerProps } from './tooltip.tsx';
import '../../services/kit-css/menu.css';

export type MenuItem = MenuItemOf<JSX.Element>;
export type MenuCheckItem = MenuCheckOf<JSX.Element>;
export type MenuRadioItem = MenuRadioOf<JSX.Element>;
export type MenuSubItem = MenuSubOf<JSX.Element>;
export type MenuGroupLabel = MenuGroupOf<JSX.Element>;
export type MenuEntry = MenuEntryOf<JSX.Element>;

export interface MenuProps {
  /** The trigger button's content. With `children`, a text that names the menu. */
  label: JSX.Element;
  /** The area of a context menu. A right click, the menu key and a long press on it open the menu at that point, and no trigger button shows. */
  children?: JSX.Element;
  /** The rows, group labels and separators, in order. */
  items: readonly MenuEntry[];
  /** The side of the trigger to try first. The menu flips when the side has no room. Default `bottom`. */
  side?: PlacementSide | undefined;
  /** The edge of the trigger that the menu lines up with. Default `start`. */
  align?: PlacementAlign | undefined;
  class?: string;
}

/** What each level of an open menu shares. */
interface MenuParts {
  m: MenuMachine;
  state: Accessor<MenuState>;
  k: ReturnType<typeof useKitClass<'menu'>>;
  /** The id of the menu, which prefixes the id of each row. */
  base: string;
}

type GroupBlock = Extract<MenuBlock<JSX.Element>, { kind: 'group' }>;

/**
 * The entries of one level. `at` is the path of the row that opens it, empty for the first level.
 * `Index` keeps the element of a row when the parent gives new entries, so a check row that
 * changes while the menu is open keeps the focus.
 */
function MenuEntries(props: { items: readonly MenuEntry[]; at: MenuPath; parts: MenuParts }): JSX.Element {
  const { parts, at } = props;
  const blocks = createMemo(() => menuBlocks(props.items));
  return (
    <Index each={blocks()}>
      {(block) => {
        const row = () => {
          const b = block();
          return b.kind === 'row' ? b.row : undefined;
        };
        const group = () => {
          const b = block();
          return b.kind === 'group' ? b : undefined;
        };
        return (
          <>
            <Show when={block().kind === 'separator'}>
              <li role="separator" class={parts.k('separator')} />
            </Show>
            <Show when={row()}>{(placed) => <MenuRow entry={placed().entry} index={placed().index} at={at} parts={parts} />}</Show>
            <Show when={group()}>{(g) => <MenuGroup group={g()} at={at} parts={parts} />}</Show>
          </>
        );
      }}
    </Index>
  );
}

function MenuGroup(props: { group: GroupBlock; at: MenuPath; parts: MenuParts }): JSX.Element {
  const { parts, at } = props;
  const label = (): string => `${parts.base}-label-${menuPathKey([...at, props.group.index])}`;
  return (
    <li role="none">
      <div id={label()} class={parts.k('group-label')}>
        {props.group.label}
      </div>
      <ul role="group" aria-labelledby={label()} class={parts.k('group')}>
        <Index each={props.group.rows}>{(placed) => <MenuRow entry={placed().entry} index={placed().index} at={at} parts={parts} />}</Index>
      </ul>
    </li>
  );
}

/** What stands in a row: the mark, the icon, the label, the key hint and the arrow of a sub-menu. */
function RowContent(props: { entry: MenuRowOf<JSX.Element>; k: MenuParts['k'] }): JSX.Element {
  const { k } = props;
  const checked = () => menuChecked(props.entry);
  return (
    <>
      <Show when={checked() !== undefined}>
        <span class={k('mark')} aria-hidden="true">
          <Show when={checked()}>
            <Show when={props.entry.kind === 'check'} fallback={<span class={k('dot')} />}>
              <Check />
            </Show>
          </Show>
        </span>
      </Show>
      <Show when={props.entry.icon}>
        {(icon) => (
          <span class={k('icon')} aria-hidden="true">
            {icon()}
          </span>
        )}
      </Show>
      <span class={k('label')} data-label="">
        {props.entry.label}
      </span>
      <Show when={props.entry.shortcut}>
        <span class={k('shortcut')} aria-hidden="true">
          {props.entry.shortcut}
        </span>
      </Show>
      <Show when={props.entry.kind === 'sub'}>
        <span class={k('chevron')} aria-hidden="true">
          <ChevronRight />
        </span>
      </Show>
    </>
  );
}

function MenuRow(props: { entry: MenuRowOf<JSX.Element>; index: number; at: MenuPath; parts: MenuParts }): JSX.Element {
  const { m, state, k, base } = props.parts;
  let button: HTMLButtonElement | undefined;
  const path = createMemo<MenuPath>(() => [...props.at, props.index]);
  const key = (): string => menuPathKey(path());
  const focused = createMemo(() => menuFocusKey(state()) === key());
  const sub = () => (props.entry.kind === 'sub' ? props.entry : undefined);
  const expanded = createMemo(() => sub() !== undefined && menuExpanded(state(), key()));
  createEffect(() => {
    if (focused()) focusMenuRow(button, { pointer: m.state().pointer });
  });

  const draw = (tip?: TooltipTriggerProps): JSX.Element => (
    <button
      {...tip}
      ref={(el) => (button = el)}
      type="button"
      role={menuRole(props.entry)}
      id={`${base}-${key()}`}
      data-path={key()}
      tabIndex={-1}
      aria-disabled={props.entry.disabled || props.entry.unavailable ? 'true' : undefined}
      aria-checked={menuChecked(props.entry)}
      aria-haspopup={sub() ? 'menu' : undefined}
      aria-expanded={sub() ? expanded() : undefined}
      aria-keyshortcuts={props.entry.shortcut}
      class={k('item', props.entry.tone)}
      onClick={() => m.choose(path(), 'click')}
      onPointerMove={(event) => {
        if (event.pointerType !== 'touch') m.hover(path());
      }}
    >
      <RowContent entry={props.entry} k={k} />
    </button>
  );
  return (
    <li role="none">
      <Show when={props.entry.unavailable} fallback={draw()}>
        <Tooltip content={props.entry.unavailable ?? ''} side="right" gap={MENU_TIP_GAP}>
          {draw}
        </Tooltip>
      </Show>
      <Show when={expanded()}>
        <SubMenu items={sub()?.items ?? []} path={path()} parts={props.parts} />
      </Show>
    </li>
  );
}

function SubMenu(props: { items: readonly MenuEntry[]; path: MenuPath; parts: MenuParts }): JSX.Element {
  const { m, k, base } = props.parts;
  let list: HTMLUListElement | undefined;
  const opener = (): string => `${base}-${menuPathKey(props.path)}`;
  // Made before the rows, so the list is in the top layer before a row takes the focus.
  createEffect(() => {
    const row = document.getElementById(opener());
    if (row && list) onCleanup(placePanel(row, list, subMenuPlacement(list)));
  });
  return (
    <ul ref={list} role="menu" aria-labelledby={opener()} class={k('list')} onPointerEnter={m.hold} onPointerLeave={m.hold}>
      <MenuEntries items={props.items} at={props.path} parts={props.parts} />
    </ul>
  );
}

/**
 * A menu button. Enter, Space and ArrowDown open the menu on the first row, ArrowUp on the last.
 * In the menu the arrow keys, Home, End and typed letters move, Enter and Space choose, ArrowRight
 * opens a sub-menu, Escape closes one level and gives the focus back, and Tab closes the menu. The
 * open list shows in the top layer at the trigger. With `children` it is the context menu of them.
 */
export function Menu(props: MenuProps): JSX.Element {
  const k = useKitClass('menu');
  const base = createUniqueId();
  let root: HTMLDivElement | undefined;
  let trigger: HTMLButtonElement | undefined;
  let list: HTMLUListElement | undefined;
  let area: HTMLDivElement | undefined;
  let point: GesturePoint = { x: 0, y: 0 };
  let returnTo: HTMLElement | null = null;
  const isContext = 'children' in props;
  // One read for each change: a read of the prop makes the icons and the labels again.
  const items = createMemo(() => props.items);
  const m = new MenuMachine(
    items,
    () => (trigger ?? returnTo)?.focus({ preventScroll: true }),
    (path) => menuRowText(list, path),
  );
  const state = bindKitMachine(m);
  const open = createMemo(() => state().open);

  // Made before the rows, so the list is in the top layer before a row takes the focus.
  createEffect(() => {
    if (!open() || !list) return;
    const anchor = trigger ?? (area && pointAnchor(area, point));
    if (anchor) onCleanup(placePanel(anchor, list, { side: props.side, align: props.align }));
  });
  onMount(() => {
    if (!area) return;
    const stop = bindContextMenu(area, (at) => {
      if (m.state().open) return;
      point = at;
      returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      m.openAt('Home');
    });
    onCleanup(stop);
  });
  createEffect(() => {
    if (!open()) return;
    const onPointerDown = (event: PointerEvent) => {
      const own = isContext ? list : root;
      if (own && event.target instanceof Node && !own.contains(event.target)) m.close(false);
    };
    // The list handles Escape when a row has the focus. With every row disabled no row takes it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) m.close(true);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    onCleanup(() => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    });
  });

  return (
    <div ref={root} class={cx(k('root', isContext && 'context'), props.class)}>
      <Show
        when={isContext}
        fallback={
          <button
            ref={trigger}
            type="button"
            id={`${base}-trigger`}
            class={k('trigger')}
            aria-haspopup="menu"
            aria-expanded={open() ? 'true' : 'false'}
            aria-controls={`${base}-menu`}
            onClick={() => m.toggle()}
            onKeyDown={(event) => applyKey(event, m.triggerKey(event.key))}
          >
            {props.label}
          </button>
        }
      >
        <div ref={area} class={k('area')}>
          {props.children}
        </div>
      </Show>
      <ul
        ref={list}
        role="menu"
        id={`${base}-menu`}
        aria-labelledby={isContext ? undefined : `${base}-trigger`}
        aria-label={isContext && typeof props.label === 'string' ? props.label : undefined}
        class={k('list')}
        hidden={!open()}
        onPointerLeave={m.hold}
        onFocusIn={(event) => m.focusAt(menuRowPath(event.target))}
        onKeyDown={(event) => applyKey(event, m.listKey(event))}
      >
        <MenuEntries items={items()} at={[]} parts={{ m, state, k, base }} />
      </ul>
    </div>
  );
}
