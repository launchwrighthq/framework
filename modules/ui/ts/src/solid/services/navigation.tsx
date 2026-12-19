/** @jsxImportSource solid-js */
import ChevronLeft from 'lucide-solid/icons/chevron-left';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { createEffect, createSignal, createUniqueId, For, on, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { applyKey } from '../../services/machines/machine.mts';
import { MenuMachine } from '../../services/machines/menu.mts';
import { TabsMachine } from '../../services/machines/tabs.mts';
import { NO_EDGES, type ScrollEdges, type ScrollSide, type TabScrollWatch, watchTabScroll } from '../../services/tab-scroll.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';

export interface TabItem {
  id: string;
  label: JSX.Element;
  /** The panel content. Only the selected panel renders it. */
  content: () => JSX.Element;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  /** The name of the tab list for assistive technology. */
  label: string;
  /** The selected tab when the parent owns it. */
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  class?: string;
}

/**
 * The tab list scroll of one Tabs: the edges for the arrows and the fade, and the watch that moves
 * the list. `bind` takes the list element.
 */
function createTabScroll(selectedTab: () => HTMLButtonElement | undefined, items: () => unknown) {
  const [edges, setEdges] = createSignal<ScrollEdges>(NO_EDGES);
  let list: HTMLDivElement | undefined;
  let watch: TabScrollWatch | undefined;
  onMount(() => {
    if (list === undefined) return;
    const w = watchTabScroll(list, setEdges);
    watch = w;
    onCleanup(() => {
      w.stop();
      watch = undefined;
    });
  });
  createEffect(on(items, () => watch?.update(), { defer: true }));
  createEffect(() => {
    const tab = selectedTab();
    if (tab) watch?.reveal(tab);
  });
  return { bind: (el: HTMLDivElement) => (list = el), edges, step: (side: ScrollSide) => watch?.step(side) };
}

/**
 * Tabs with automatic activation: the arrow keys, Home and End move the focus and select the tab.
 * Only the selected tab is in the Tab order (roving `tabindex`). The list keeps one row and scrolls
 * sideways: the wheel scrolls it, a side with hidden tabs fades, and a fine pointer gets arrows.
 */
export function Tabs(props: TabsProps): JSX.Element {
  const k = useKitClass('tabs');
  const base = createUniqueId();
  const m = new TabsMachine(() => props);
  const state = bindKitMachine(m);
  const selected = () => {
    state();
    return m.selected();
  };
  const tabs: HTMLButtonElement[] = [];
  const scroll = createTabScroll(
    () => tabs[props.items.findIndex((item) => item.id === selected())],
    () => props.items.map((item) => item.id).join('\n'),
  );

  const onKeyDown = (event: KeyboardEvent) => {
    const next = m.key(event.key);
    if (next === null) return;
    event.preventDefault();
    tabs[next]?.focus();
  };
  // The arrows are no tabs: the keyboard reaches every tab, so an arrow takes no focus.
  const arrow = (side: ScrollSide, icon: JSX.Element) => (
    <button type="button" tabIndex={-1} aria-hidden="true" class={k('scroll', side)} onMouseDown={(event) => event.preventDefault()} onClick={() => scroll.step(side)}>
      {icon}
    </button>
  );

  return (
    <div class={cx(k('root'), props.class)}>
      <div class={k('bar', scroll.edges().start && 'start', scroll.edges().end && 'end')}>
        <div ref={scroll.bind} role="tablist" aria-label={props.label} class={k('list')} onKeyDown={onKeyDown}>
          <For each={props.items}>
            {(item, index) => (
              <button
                ref={(el) => (tabs[index()] = el)}
                type="button"
                role="tab"
                id={`${base}-tab-${item.id}`}
                aria-selected={selected() === item.id ? 'true' : 'false'}
                aria-controls={`${base}-panel-${item.id}`}
                tabIndex={selected() === item.id ? 0 : -1}
                disabled={item.disabled}
                class={k('tab')}
                onClick={() => m.select(item.id)}
              >
                {item.label}
              </button>
            )}
          </For>
        </div>
        <Show when={scroll.edges().start}>{arrow('start', <ChevronLeft aria-hidden="true" />)}</Show>
        <Show when={scroll.edges().end}>{arrow('end', <ChevronRight aria-hidden="true" />)}</Show>
      </div>
      <For each={props.items}>
        {(item) => (
          <div
            role="tabpanel"
            id={`${base}-panel-${item.id}`}
            aria-labelledby={`${base}-tab-${item.id}`}
            tabIndex={0}
            hidden={selected() !== item.id}
            class={k('panel')}
          >
            {selected() === item.id ? item.content() : null}
          </div>
        )}
      </For>
    </div>
  );
}

export interface MenuItem {
  id: string;
  label: JSX.Element;
  onSelect: () => void;
  disabled?: boolean;
}

export interface MenuProps {
  /** The trigger button's content. */
  label: JSX.Element;
  items: MenuItem[];
  class?: string;
}

/**
 * A menu button. Enter, Space and ArrowDown open the menu on the first item, ArrowUp on the last.
 * In the menu the arrow keys, Home and End move, Enter and Space choose, Escape closes and returns
 * the focus to the trigger, Tab closes.
 */
export function Menu(props: MenuProps): JSX.Element {
  const k = useKitClass('menu');
  const base = createUniqueId();
  const items: HTMLButtonElement[] = [];
  let root: HTMLDivElement | undefined;
  let trigger: HTMLButtonElement | undefined;
  const m = new MenuMachine(
    () => props.items,
    () => trigger?.focus(),
  );
  const state = bindKitMachine(m);
  const open = () => state().open;

  createEffect(() => {
    if (open()) items[state().active]?.focus();
  });
  createEffect(() => {
    if (!open()) return;
    const onPointerDown = (event: PointerEvent) => {
      if (root && event.target instanceof Node && !root.contains(event.target)) m.close(false);
    };
    // The list handles Escape when an item has the focus. With every item disabled no item takes it.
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
    <div ref={root} class={cx(k('root'), props.class)}>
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
      <ul role="menu" id={`${base}-menu`} aria-labelledby={`${base}-trigger`} class={k('list')} hidden={!open()} onKeyDown={(event) => applyKey(event, m.listKey(event.key))}>
        <For each={props.items}>
          {(item, index) => (
            <li role="none">
              <button
                ref={(el) => (items[index()] = el)}
                type="button"
                role="menuitem"
                tabIndex={-1}
                aria-disabled={item.disabled ? 'true' : undefined}
                class={k('item')}
                onClick={() => m.choose(index())}
              >
                {item.label}
              </button>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}
