/** @jsxImportSource solid-js */
import ChevronLeft from 'lucide-solid/icons/chevron-left';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { createEffect, createSignal, createUniqueId, For, on, onCleanup, onMount, type JSX } from 'solid-js';
import { anchorPanel } from '../../services/anchor.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { MenuMachine } from '../../services/machines/menu.mts';
import { TabsMachine } from '../../services/machines/tabs.mts';
import { overflowSide, revealTab, scrollTabs, watchOverflow, type TabOverflow } from '../../services/tab-scroll.mts';
import { cx, useKitClass } from './context.tsx';
import { Count } from './display.tsx';
import { bindKitMachine } from './machine.mts';
import '../../services/kit-css/navigation.css';

export interface TabItem {
  id: string;
  label: JSX.Element;
  /** The panel content. Only the selected panel renders it. */
  content: () => JSX.Element;
  disabled?: boolean;
  /** A count after the label. Null draws a placeholder until the first answer. */
  count?: number | null | undefined;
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
 * Tabs with automatic activation: the arrow keys, Home and End move the focus and select the tab.
 * Only the selected tab is in the Tab order (roving `tabindex`). A list wider than its box scrolls:
 * the root gets `data-overflow`, the hidden side fades and shows a scroll button.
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
  let list: HTMLDivElement | undefined;
  const [overflow, setOverflow] = createSignal<TabOverflow | null>(null);

  onMount(() => {
    if (list) onCleanup(watchOverflow(list, setOverflow));
  });
  createEffect(
    on([selected, () => props.items.length], ([id]) => {
      const tab = tabs[props.items.findIndex((item) => item.id === id)];
      if (!list) return;
      if (tab) revealTab(list, tab);
      setOverflow(overflowSide(list));
    }),
  );

  const onKeyDown = (event: KeyboardEvent) => {
    const next = m.key(event.key);
    if (next === null) return;
    event.preventDefault();
    tabs[next]?.focus();
  };

  return (
    <div class={cx(k('root'), props.class)} data-overflow={overflow() ?? undefined}>
      <div ref={list} role="tablist" aria-label={props.label} class={k('list')} onKeyDown={onKeyDown}>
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
              {typeof item.count === 'number' ? ' ' : null}
              <Count value={item.count} />
            </button>
          )}
        </For>
      </div>
      <For each={['start', 'end'] as const}>
        {(side) => (
          <button type="button" class={k('scroll')} data-side={side} aria-hidden="true" tabIndex={-1} onClick={() => list && scrollTabs(list, side)}>
            {side === 'start' ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
          </button>
        )}
      </For>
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
 * the focus to the trigger, Tab closes. The open list shows in the top layer at the trigger.
 */
export function Menu(props: MenuProps): JSX.Element {
  const k = useKitClass('menu');
  const base = createUniqueId();
  const items: HTMLButtonElement[] = [];
  let root: HTMLDivElement | undefined;
  let trigger: HTMLButtonElement | undefined;
  let list: HTMLUListElement | undefined;
  const m = new MenuMachine(
    () => props.items,
    () => trigger?.focus(),
  );
  const state = bindKitMachine(m);
  const open = () => state().open;

  // Made before the focus effect, so the list is in the top layer before the focus moves into it.
  createEffect(() => {
    if (open() && trigger && list) onCleanup(anchorPanel(trigger, list));
  });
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
      <ul ref={list} role="menu" id={`${base}-menu`} aria-labelledby={`${base}-trigger`} class={k('list')} hidden={!open()} onKeyDown={(event) => applyKey(event, m.listKey(event.key))}>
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
